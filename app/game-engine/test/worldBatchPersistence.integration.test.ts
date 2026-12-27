import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createGamePostgresConnector, type GamePrismaClient } from '@sammo-ts/infra';
import { persistWorldUpdates } from '../src/turn/worldBatchPersistence.js';

const databaseUrl = process.env.IMMEDIATE_ACTION_DATABASE_URL;
const city = {
    name: "성 ' 한글",
    nationId: 4,
    level: 6,
    population: 10001,
    populationMax: 20002,
    agriculture: 101,
    agricultureMax: 102,
    commerce: 201,
    commerceMax: 202,
    security: 301,
    securityMax: 302,
    supplyState: 1,
    frontState: 2,
    defence: 401,
    defenceMax: 402,
    wall: 501,
    wallMax: 502,
    trade: null,
    meta: { state: 2, values: ['값', 2.75, null] },
};
const nation = {
    name: '신규국가',
    color: '#123456',
    capitalCityId: null,
    chiefGeneralId: null,
    gold: 543,
    rice: 210,
    tech: 1234.5678,
    level: 2,
    typeCode: 'che_중립',
    meta: { power: 12 },
};

const mockWriter = () => ({
    $executeRaw: vi.fn(async () => 0),
    city: { update: vi.fn() },
    nation: { upsert: vi.fn() },
    troop: { update: vi.fn() },
    diplomacy: { update: vi.fn() },
});

it('does not execute empty batches and rejects duplicate directional keys before writing', async () => {
    const db = mockWriter();
    await persistWorldUpdates(db, {});
    const row = { srcNationId: 1, destNationId: 2, stateCode: 1, term: 0, meta: {} };
    await expect(persistWorldUpdates(db, { diplomacy: [row, { ...row, meta: { value: 0.1 + 0.2 } }] })).rejects.toThrow(
        'Duplicate diplomacy'
    );
    expect(db.$executeRaw).not.toHaveBeenCalled();
    expect(db.diplomacy.update).not.toHaveBeenCalled();
});

it('bounds statements to 500 rows and detects duplicate keys across chunks', async () => {
    const db = mockWriter();
    db.$executeRaw.mockResolvedValueOnce(500).mockResolvedValueOnce(1);
    const rows = Array.from({ length: 501 }, (_, id) => ({ ...nation, id }));
    await persistWorldUpdates(db, { nations: rows });
    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
    await expect(persistWorldUpdates(db, { nations: [...rows, rows[0]!] })).rejects.toThrow('Duplicate nation');
    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
});

it('isolates only rows whose decimal or nested JSON needs the original Prisma path', async () => {
    const db = mockWriter();
    db.$executeRaw.mockResolvedValue(1);
    await persistWorldUpdates(db, {
        cities: [
            { id: 1, ...city, trust: 55.125 },
            { id: 2, ...city, conflict: { nested: [0.1 + 0.2] } },
        ],
        nations: [
            { id: 1, ...nation },
            { id: 2, ...nation, tech: 30.400000000000002 },
            { id: 3, ...nation, meta: { ratio: 1e-9 } },
        ],
    });
    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
    expect(db.city.update).toHaveBeenCalledTimes(1);
    expect(db.nation.upsert).toHaveBeenCalledTimes(2);
});

describe.skipIf(!databaseUrl)('world flush PostgreSQL batches', () => {
    let db: GamePrismaClient;
    let close: () => Promise<void>;
    const first = 996_301;
    const second = first + 1;
    const ids = [first, second];
    const referenceId = first + 2;
    const precisionId = first + 3;
    const regularId = first + 4;
    beforeAll(async () => {
        if (!new URL(databaseUrl!).searchParams.get('schema')?.endsWith('immediate_action_integration')) {
            throw new Error('Refusing to write outside a dedicated world persistence fixture');
        }
        const connector = createGamePostgresConnector({ url: databaseUrl! });
        await connector.connect();
        db = connector.prisma;
        close = () => connector.disconnect();
        await db.city.createMany({
            data: ids.map((id) => ({
                id,
                name: '원본',
                nationId: 0,
                level: 1,
                population: 2,
                populationMax: 3,
                agriculture: 4,
                agricultureMax: 5,
                commerce: 6,
                commerceMax: 7,
                security: 8,
                securityMax: 9,
                supplyState: 0,
                frontState: 0,
                defence: 10,
                defenceMax: 11,
                wall: 12,
                wallMax: 13,
                trade: 88,
                region: 5,
                trust: 91.25,
                conflict: { saved: true },
                meta: {},
            })),
        });
    });

    afterAll(async () => {
        if (!db) return;
        await db.diplomacy.deleteMany({ where: { srcNationId: { in: ids } } });
        await db.troop.deleteMany({ where: { troopLeaderId: { in: ids } } });
        await db.nation.deleteMany({ where: { id: { in: [...ids, referenceId, precisionId, regularId] } } });
        await db.city.deleteMany({ where: { id: { in: ids } } });
        await close();
    });

    it('matches Prisma including missing optional columns, clearing a price and replacing JSON', async () => {
        for (const data of [
            city,
            { ...city, trade: 0, trust: 55.12345, region: 0, conflict: { updated: true } },
            { ...city, meta: 1.125, conflict: 2.75 },
            { ...city, population: 3.8, defence: 90.97, commerce: -4.65, trade: 94.75, conflict: { value: 3.14 } },
        ]) {
            await db.city.update({ where: { id: first }, data });
            await db.$transaction((tx) => persistWorldUpdates(tx, { cities: [{ id: second, ...data }] }));
            const expected = await db.city.findUniqueOrThrow({ where: { id: first } });
            expect(await db.city.findUniqueOrThrow({ where: { id: second } })).toEqual({ ...expected, id: second });
        }
    });

    it('upserts new and existing nations and preserves independent directional relations and troop keys', async () => {
        await db.nation.create({
            data: {
                id: first,
                name: '이전',
                color: '#ff0000',
                capitalCityId: 99,
                chiefGeneralId: 123,
                tech: 0,
                level: 0,
                typeCode: 'test',
            },
        });
        await db.troop.createMany({ data: ids.map((id) => ({ troopLeaderId: id, nationId: 1, name: '원본' })) });
        const directions = [
            { srcNationId: first, destNationId: second, stateCode: 0, term: 5, meta: { dead: 23 } },
            { srcNationId: second, destNationId: first, stateCode: 1, term: 9, meta: { dead: 42 } },
        ];
        await db.diplomacy.createMany({
            data: directions.map((row) => ({
                ...row,
                stateCode: 2,
                term: 0,
                meta: {},
                isDead: true,
                isShowing: false,
            })),
        });
        const troops = ids.map((id) => ({ troopLeaderId: id, nationId: id, name: '부대' + id }));
        const nations = ids.map((id) => ({ ...nation, id }));
        await db.$transaction((tx) => persistWorldUpdates(tx, { nations, troops, diplomacy: directions }));
        expect(await db.nation.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } })).toEqual(nations);
        expect(
            await db.troop.findMany({ where: { troopLeaderId: { in: ids } }, orderBy: { troopLeaderId: 'asc' } })
        ).toEqual(troops);
        expect(
            await db.diplomacy.findMany({ where: { srcNationId: { in: ids } }, orderBy: { srcNationId: 'asc' } })
        ).toMatchObject(directions.map((row) => ({ ...row, isDead: true, isShowing: false })));
    });

    it('stores precise fractions exactly like the old Prisma writes, with and without preceding general SQL', async () => {
        for (const tech of [30.400000000000002, 44.599999999999994, 16.599999999999998, 0.1 + 0.2]) {
            const data = { ...nation, tech, meta: { tech, nested: [tech] } };
            for (const withGeneral of [false, true]) {
                await db.$transaction(async (tx) => {
                    // 장수 저장은 같은 트랜잭션에서 다른 행보다 먼저 raw SQL을 시작한다.
                    const preceding = async () => {
                        if (withGeneral) await tx.$executeRaw`SELECT 1`;
                    };
                    await Promise.all([
                        preceding(),
                        tx.nation.upsert({
                            where: { id: referenceId },
                            update: data,
                            create: { id: referenceId, ...data },
                        }),
                    ]);
                    await Promise.all([
                        preceding(),
                        persistWorldUpdates(tx, {
                            nations: [
                                { id: regularId, ...nation },
                                { id: precisionId, ...data },
                            ],
                        }),
                    ]);
                    const expected = await tx.nation.findUniqueOrThrow({ where: { id: referenceId } });
                    expect(await tx.nation.findUniqueOrThrow({ where: { id: precisionId } })).toEqual({
                        ...expected,
                        id: precisionId,
                    });
                });
            }
        }
    });

    it('rolls the previous batch back when the final update cannot find its row', async () => {
        const rows = Array.from({ length: 501 }, (_, index) => ({ ...nation, id: first + 100 + index }));
        await expect(
            db.$transaction(async (tx) => {
                await persistWorldUpdates(tx, { nations: rows });
                await persistWorldUpdates(tx, {
                    cities: [
                        { ...city, id: first },
                        { ...city, id: first + 999 },
                    ],
                });
            })
        ).rejects.toThrow('city persistence expected 2 rows, wrote 1');
        expect(await db.nation.count({ where: { id: { in: rows.map(({ id }) => id) } } })).toBe(0);
    });
});
