import { describe, expect, it, vi } from 'vitest';

import { normalizeArchivedGeneral, type ArchivedJsonValue } from '@sammo-ts/common';
import { GamePrisma } from '@sammo-ts/infra';
import { LogCategory, LogScope, type City, type Nation } from '@sammo-ts/logic';

import { InMemoryTurnWorld } from '../src/turn/inMemoryWorld.js';
import { persistUnificationFinalization, resolveStoredInheritancePoint } from '../src/turn/unificationPersistence.js';
import type { TurnGeneral, TurnWorldSnapshot, TurnWorldState } from '../src/turn/types.js';

// This harness begins without the durable archive/point row.
const missingRecordUpdate = async (): Promise<never> => {
    throw new GamePrisma.PrismaClientKnownRequestError('fixture record missing', {
        code: 'P2025',
        clientVersion: 'fixture',
    });
};

const buildWorld = (): InMemoryTurnWorld => {
    const turnTime = new Date('0190-07-01T00:00:00.000Z');
    const general: TurnGeneral = {
        id: 1,
        userId: 'user-1',
        name: '통일장수',
        nationId: 1,
        cityId: 1,
        troopId: 0,
        stats: { leadership: 80, strength: 70, intelligence: 60 },
        turnTime,
        role: {
            items: { horse: null, weapon: null, book: null, item: null },
            personality: null,
            specialDomestic: null,
            specialWar: null,
        },
        triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
        meta: {
            killturn: 24,
            owner_name: '표시 이름',
            inherit_lived_month: 10,
            max_domestic_critical: 20,
            inherit_active_action: 3,
            rank_warnum: 4,
            firenum: 2,
            dex1: 100,
            event100_allstar: { granted: { dex1: 40 } },
        },
        officerLevel: 12,
        experience: 10,
        dedication: 5,
        injury: 0,
        gold: 100,
        rice: 100,
        crew: 100,
        crewTypeId: 0,
        train: 0,
        atmos: 0,
        age: 40,
        npcState: 0,
        picture: '1.png',
        imageServer: 0,
    };
    const nation: Nation = {
        id: 1,
        name: '통일국',
        color: '#ffffff',
        capitalCityId: 1,
        chiefGeneralId: 1,
        gold: 1000,
        rice: 2000,
        power: 3000,
        level: 1,
        typeCode: 'test',
        meta: { notice: '통일 공지', infoText: '통일 임관 안내' },
    };
    const city: City = {
        id: 1,
        name: '통일도시',
        nationId: 1,
        level: 1,
        state: 0,
        population: 1000,
        populationMax: 2000,
        agriculture: 0,
        agricultureMax: 0,
        commerce: 0,
        commerceMax: 0,
        security: 0,
        securityMax: 0,
        supplyState: 1,
        frontState: 0,
        defence: 0,
        defenceMax: 0,
        wall: 0,
        wallMax: 0,
        meta: {},
    };
    const state: TurnWorldState = {
        id: 1,
        currentYear: 190,
        currentMonth: 7,
        tickSeconds: 600,
        lastTurnTime: turnTime,
        meta: {
            killturn: 24,
            serverId: 'server-1',
            serverName: '테스트',
            season: 1,
            scenarioId: 2,
            scenarioMeta: { title: '테스트 시나리오' },
        },
    };
    const snapshot: TurnWorldSnapshot = {
        generals: [general],
        cities: [city],
        nations: [nation],
        troops: [],
        diplomacy: [],
        events: [],
        initialEvents: [],
        scenarioConfig: {
            stat: { total: 300, min: 10, max: 100, npcTotal: 150, npcMax: 50, npcMin: 10, chiefMin: 70 },
            iconPath: '',
            map: {},
            const: { minPushHallAge: 30 },
            environment: { mapName: 'test', unitSet: 'test' },
        },
        map: {
            id: 'test',
            name: 'test',
            cities: [],
            defaults: { trust: 50, trade: 100, supplyState: 1, frontState: 0 },
        },
    };
    return new InMemoryTurnWorld(state, snapshot, {
        schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
    });
};

const input = {
    generationKey: 'unification:server-1',
    serverId: 'server-1',
    profileName: 'che',
    winnerNationId: 1,
    year: 190,
    month: 7,
    completedAt: new Date('0190-07-01T00:00:00.000Z'),
    auctionCancellations: [],
} as const;

describe('persistUnificationFinalization', () => {
    it.each([
        { label: 'missing unifier row', rows: [], key: 'unifier' as const, expected: 0 },
        { label: 'missing resettable row', rows: [], key: 'tournament' as const, expected: 0 },
        { label: 'zero row', rows: [['unifier', 0] as const], key: 'unifier' as const, expected: 0 },
        { label: 'positive row', rows: [['unifier', 7] as const], key: 'unifier' as const, expected: 7 },
    ])('uses only transaction-visible inheritance storage for $label', ({ rows, key, expected }) => {
        expect(resolveStoredInheritancePoint(new Map<string, number>(rows), key)).toBe(expected);
    });

    it('does not write when the transaction-scoped generation was already applied', async () => {
        const transaction = Object.assign({} as GamePrisma.TransactionClient, {
            $executeRaw: vi.fn().mockResolvedValue(1),
            $queryRaw: vi.fn().mockResolvedValue([]),
            unificationFinalization: {
                findUnique: vi.fn().mockResolvedValue({
                    generationKey: input.generationKey,
                    serverId: input.serverId,
                    profileName: input.profileName,
                    winnerNation: input.winnerNationId,
                    year: input.year,
                    month: input.month,
                    completedAt: input.completedAt,
                }),
                create: vi.fn(),
            },
        });

        await expect(persistUnificationFinalization(transaction, input, buildWorld())).resolves.toEqual({
            status: 'ALREADY_APPLIED',
            generationKey: input.generationKey,
            messageMailboxes: [],
        });
        expect(transaction.unificationFinalization.create).not.toHaveBeenCalled();
    });

    it('does not reopen a completed imported season without a finalization generation', async () => {
        const transaction = Object.assign({} as GamePrisma.TransactionClient, {
            $executeRaw: vi.fn().mockResolvedValue(1),
            $queryRaw: vi.fn().mockResolvedValue([]),
            gameHistory: { findUnique: vi.fn().mockResolvedValue({ status: 'COMPLETED' }) },
            unificationFinalization: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
        });
        await expect(persistUnificationFinalization(transaction, input, buildWorld())).resolves.toMatchObject({
            status: 'ALREADY_APPLIED',
        });
        expect(transaction.unificationFinalization.create).not.toHaveBeenCalled();
    });

    it('uses one supplied transaction for absolute inheritance and archive writes', async () => {
        const world = buildWorld();
        const member = world.getGeneralById(1)!;
        const otherIds = [8, 7, 6, 5, 4, 3, 2];
        for (const id of otherIds) {
            world.addGeneral({ ...member, id, name: `장수${id}`, userId: null, npcState: 2, officerLevel: 1 });
        }
        const inheritanceUpsert = vi.fn().mockResolvedValue({});
        const inheritanceResultCreate = vi.fn().mockResolvedValue({});
        const inheritanceLogCreate = vi.fn().mockResolvedValue({});
        const hallCreate = vi.fn().mockResolvedValue({});
        const gameHistoryUpdate = vi.fn().mockResolvedValue({});
        const emperorCreate = vi.fn().mockResolvedValue({});
        const oldGeneralUpsert = vi.fn().mockResolvedValue({});
        const oldNationUpsert = vi.fn().mockResolvedValue({});
        const transaction = Object.assign({} as GamePrisma.TransactionClient, {
            $executeRaw: vi.fn().mockResolvedValue(1),
            $queryRaw: vi.fn().mockResolvedValue([]),
            unificationFinalization: {
                findUnique: vi.fn().mockResolvedValue(null),
                create: vi.fn().mockResolvedValue({}),
            },
            inheritancePoint: {
                update: missingRecordUpdate,
                findMany: vi.fn().mockResolvedValue([
                    { userId: 'user-1', key: 'previous', value: 100 },
                    { userId: 'user-1', key: 'unifier', value: 7 },
                ]),
                upsert: inheritanceUpsert,
                deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
            },
            inheritanceResult: { create: inheritanceResultCreate },
            inheritanceLog: { create: inheritanceLogCreate },
            rankData: {
                update: missingRecordUpdate,
                findMany: vi.fn().mockResolvedValue([
                    // DB가 동점자를 역순으로 돌려줘도 인사부의 오호장군·건안칠자 순서와 같아야 한다.
                    ...otherIds.flatMap((generalId) => [
                        { generalId, type: 'killnum', value: generalId === 8 ? 10 : 9 },
                        { generalId, type: 'firenum', value: 4 },
                    ]),
                    { generalId: 1, type: 'warnum', value: 15 },
                    { generalId: 1, type: 'killnum', value: 9 },
                    { generalId: 1, type: 'deathnum', value: 6 },
                    { generalId: 1, type: 'firenum', value: 4 },
                    { generalId: 1, type: 'killcrew', value: 1_200 },
                    { generalId: 1, type: 'deathcrew', value: 800 },
                    { generalId: 1, type: 'inherit_earned', value: 4_321 },
                    { generalId: 1, type: 'ttw', value: 3 },
                    { generalId: 1, type: 'ttd', value: 2 },
                    { generalId: 1, type: 'ttl', value: 1 },
                ]),
            },
            gameHistory: {
                findUnique: vi.fn().mockResolvedValue({ status: 'OPEN' }),
                count: vi.fn().mockResolvedValue(1),
                update: gameHistoryUpdate,
            },
            hallOfFame: {
                findMany: vi.fn().mockResolvedValue([]),
                create: hallCreate,
                update: vi.fn().mockResolvedValue({}),
            },
            logEntry: {
                findMany: vi.fn().mockImplementation(({ where }: { where: { scope: string } }) =>
                    where.scope === LogScope.GENERAL
                        ? [
                              { generalId: 1, category: LogCategory.BATTLE_BRIEF, text: '이전 전투 결과' },
                              { generalId: 1, category: LogCategory.HISTORY, text: '통일 장수 열전' },
                              { generalId: 1, category: LogCategory.BATTLE_BRIEF, text: '최신 전투 결과' },
                          ]
                        : []
                ),
            },
            oldNation: {
                update: missingRecordUpdate,
                upsert: oldNationUpsert,
                findMany: vi.fn().mockResolvedValue([]),
            },
            oldGeneral: { update: missingRecordUpdate, upsert: oldGeneralUpsert },
            emperor: { create: emperorCreate },
        });
        await expect(persistUnificationFinalization(transaction, input, world)).resolves.toEqual({
            status: 'APPLIED',
            generationKey: input.generationKey,
            messageMailboxes: [],
        });

        expect(inheritanceUpsert).toHaveBeenCalledWith(
            expect.objectContaining({
                update: { value: 2206 },
                create: { userId: 'user-1', key: 'previous', value: 2206 },
            })
        );
        expect(inheritanceResultCreate).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ serverId: 'server-1' }) })
        );
        expect(inheritanceLogCreate).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ serverId: 'server-1' }) })
        );
        expect(hallCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    aux: expect.objectContaining({
                        ownerDisplayName: '표시 이름',
                        fgColor: '#000000',
                        serverName: '테스트',
                        serverIdx: 2,
                    }),
                }),
            })
        );
        expect(hallCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ type: 'inherit_earned', value: 4_321 }),
            })
        );
        expect(hallCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ type: 'dex1', value: 60 }),
            })
        );
        expect(gameHistoryUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ winnerNation: 1 }) })
        );
        expect(oldNationUpsert).toHaveBeenCalledWith(
            expect.objectContaining({
                create: expect.objectContaining({
                    nation: 1,
                    data: expect.objectContaining({ msg: '통일 공지', scout_msg: '통일 임관 안내' }),
                }),
            })
        );
        expect(emperorCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    phase: '테스트2기',
                    tiger: '장수8【10】, 통일장수【9】, 장수2【9】, 장수3【9】, 장수4【9】',
                    eagle: '통일장수【4】, 장수2【4】, 장수3【4】, 장수4【4】, 장수5【4】, 장수6【4】, 장수7【4】',
                    aux: { winnerNationId: 1, generationKey: input.generationKey },
                }),
            })
        );
        const archiveWrite = oldGeneralUpsert.mock.calls[0]?.[0] as {
            create: { data: ArchivedJsonValue };
        };
        const snapshot = normalizeArchivedGeneral(archiveWrite.create.data, '통일장수').snapshot;
        expect(snapshot).toMatchObject({
            mastery: { infantry: 100 },
            battle: {
                battles: 15,
                wins: 9,
                losses: 6,
                fireSuccesses: 4,
                killedCrew: 1_200,
                lostCrew: 800,
                tactics: { total: { wins: 3, draws: 2, losses: 1 } },
            },
            records: { battleResult: ['최신 전투 결과', '이전 전투 결과'] },
            availability: {
                mastery: true,
                battleAggregates: true,
                battleResultLogs: true,
                battleDetailLogs: false,
            },
        });
    });
});
