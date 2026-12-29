import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGamePostgresConnector, type GamePrismaClient } from '@sammo-ts/infra';

import { queryRealtimeViewers } from '../src/realtime/viewerIdentity.js';
import { loadOnlineStatus } from '../src/router/general/online.js';
import { loadLobbyCounts } from '../src/router/lobby/index.js';
import { loadMessageContacts } from '../src/router/messages/contacts.js';
import { loadCommandTableRows } from '../src/turns/commandTargetRows.js';
import { readCommandTableSource } from '../src/services/dashboardSourceRevision.js';
import { readCommandGenerals, readCommandNationGenerals } from '../src/turns/commandGeneralRows.js';

const databaseUrl = process.env.INPUT_EVENT_DATABASE_URL;
const start = new Date('2026-12-27T00:30:00.123Z');

describe.skipIf(!databaseUrl)('main screen directories on PostgreSQL', () => {
    let db: GamePrismaClient;
    let close: () => Promise<void>;

    beforeAll(async () => {
        const connector = createGamePostgresConnector({ url: databaseUrl! });
        await connector.connect();
        db = connector.prisma;
        close = () => connector.disconnect();
    });
    afterAll(async () => close?.());

    it('unpacks command fields, nation filters and the database npc/name/id ordering without leaking meta', async () => {
        await db.$transaction(async (tx) => {
            await tx.$executeRaw`CREATE TEMP TABLE general ON COMMIT DROP AS TABLE general WITH NO DATA`;
            expect(await readCommandGenerals(tx)).toEqual([]);
            expect(await readCommandNationGenerals(tx, 2)).toEqual([]);
            await tx.$executeRaw`
                INSERT INTO general (id, name, nation_id, city_id, npc_state, officer_level, gold, rice, leadership,
                    strength, intel, crew, train, atmos, troop_id, meta) VALUES
                (5, '가', 2, 12, 2, 4, 100, 201, 70, 51, 80, 500, 92, 86, 3, '{"private":321}'),
                (3, '동명', 2, 13, 0, 12, 1200, 12, 71, 52, 83, 600, 77, 87, 3, '{"killturn":8,"private":123}'),
                (2, '동명', 3, 31, 0, 6, 900, 433, 94, 77, 32, 200, 59, 15, 0, '{}'),
                (9, '재야 "1"', 0, 1, 1, 0, 0, 0, 30, 31, 32, 0, 0, 0, 0, '{}')
            `;
            const targets = await readCommandGenerals(tx);
            expect(targets.map((row) => row.id)).toEqual([2, 3, 9, 5]);
            expect(targets[1]).toEqual({
                id: 3,
                name: '동명',
                nationId: 2,
                cityId: 13,
                npcState: 0,
                officerLevel: 12,
                gold: 1200,
                rice: 12,
                leadership: 71,
                strength: 52,
                intel: 83,
                crew: 600,
                train: 77,
                atmos: 87,
                troopId: 3,
            });
            expect(targets[2]?.name).toBe('재야 "1"');
            const members = await readCommandNationGenerals(tx, 2);
            expect(members.sort((a, b) => a.id - b.id)).toEqual([
                { id: 3, nationId: 2, troopId: 3, officerLevel: 12, npcState: 0, meta: { killturn: 8 } },
                { id: 5, nationId: 2, troopId: 3, officerLevel: 4, npcState: 2, meta: { killturn: null } },
            ]);
        });
    });

    it('reuses command lists only with an active PostgreSQL head and discards them on downgrade', async () => {
        await db.$transaction(async (tx) => {
            await tx.$executeRaw`CREATE TEMP TABLE read_model_revision_meta (id integer, coverage_version integer) ON COMMIT DROP`;
            await tx.$executeRaw`CREATE TEMP TABLE read_model_revision (domain text, entity_id integer, revision bigint) ON COMMIT DROP`;
            const ctx = { db: tx, profile: { name: 'che:test', id: 'che', scenario: 'test' } };
            await tx.$executeRaw`CREATE TEMP TABLE general (LIKE general INCLUDING DEFAULTS) ON COMMIT DROP`;
            await tx.$executeRaw`INSERT INTO general (id, user_id, name, turn_time) VALUES (7, 'viewer', '시험 장수', now())`;
            await tx.$executeRaw`CREATE TEMP TABLE world_state (LIKE world_state INCLUDING DEFAULTS) ON COMMIT DROP`;
            const read = async () => {
                const source = await readCommandTableSource(tx, 7, 'viewer');
                if (!source) throw new Error('missing command source');
                return loadCommandTableRows(ctx, source.scope);
            };
            expect(await readCommandTableSource(tx, 7, 'viewer')).toBeUndefined();
            await tx.$executeRaw`
                INSERT INTO world_state (id, scenario_code, current_year, current_month, tick_seconds, updated_at, config, meta)
                VALUES (1, 'che', 185, 1, 600, now(), '{"environment":{"mapName":"che"}}', '{"develcost":13}')
            `;
            expect(await readCommandTableSource(tx, 7, 'other')).toBeUndefined();
            expect(await readCommandTableSource(tx, 8, 'viewer')).toBeUndefined();
            const source = await readCommandTableSource(tx, 7, 'viewer');
            expect(source?.scope).toEqual({ nationId: 0 });
            expect(source?.worldState).toEqual({
                id: 1,
                scenarioCode: 'che',
                currentYear: 185,
                currentMonth: 1,
                tickSeconds: 600,
                updatedAt: expect.any(Date),
                config: { environment: { mapName: 'che' } },
                meta: { develcost: 13 },
            });
            await tx.$executeRaw`INSERT INTO read_model_revision_meta VALUES (1,1)`;
            await tx.$executeRaw`INSERT INTO read_model_revision VALUES ('dashboard.global',1,2),('map.world',0,3)`;
            expect(await read()).not.toBe(await read());
            await tx.$executeRaw`INSERT INTO read_model_revision VALUES ('dashboard.global',0,7)`;
            const before = await read();
            expect(await read()).toBe(before);
            await tx.$executeRaw`UPDATE pg_temp.read_model_revision SET revision = 8 WHERE domain = 'dashboard.global' AND entity_id = 0`;
            const after = await read();
            expect(after).not.toBe(before);
            expect(await read()).toBe(after);
            await tx.$executeRaw`UPDATE pg_temp.read_model_revision_meta SET coverage_version = 0`;
            expect(await read()).not.toBe(after);
            expect(await read()).not.toBe(await read());
            await tx.$executeRaw`UPDATE pg_temp.read_model_revision_meta SET coverage_version = 1`;
            expect(await read()).not.toBe(after);
        });
    });

    it('rechecks diplomatic access for current members without sharing private general or nation metadata', async () => {
        await db.$transaction(async (tx) => {
            await tx.$executeRaw`CREATE TEMP TABLE general ON COMMIT DROP AS TABLE general WITH NO DATA`;
            await tx.$executeRaw`CREATE TEMP TABLE nation ON COMMIT DROP AS TABLE nation WITH NO DATA`;
            await tx.$executeRaw`INSERT INTO nation (id, meta) VALUES (2, '{"secretlimit":100}')`;
            await tx.$executeRaw`
                INSERT INTO general (id, user_id, city_id, nation_id, officer_level, npc_state, meta, penalty) VALUES
                    (1, 'audit', 7, 2, 1, 0, '{"permission":"auditor"}', '{}'),
                    (2, 'blocked', 8, 2, 12, 0, '{}', '{"noAmbassador":true}'),
                    (3, 'orphan', 7, 3, 12, 0, '{}', '{}'),
                    (4, 'possessed', 7, 2, 12, 1, '{}', '{}')
            `;
            const ids = ['orphan', 'audit', 'blocked', 'possessed', 'absent'];
            const viewers = await queryRealtimeViewers(tx, ids);
            expect(viewers).toEqual(
                new Map([
                    ['audit', { generalId: 1, cityId: 7, nationId: 2, canReadDiplomacy: true }],
                    ['blocked', { generalId: 2, cityId: 8, nationId: 2, canReadDiplomacy: false }],
                    ['orphan', { generalId: 3, cityId: 7, nationId: 3, canReadDiplomacy: false }],
                ])
            );
            await tx.$executeRaw`UPDATE pg_temp.general SET penalty = '{"noChief":true}' WHERE id = 1`;
            expect((await queryRealtimeViewers(tx, ids)).get('audit')?.canReadDiplomacy).toBe(false);
        });
    });

    it('preserves name order, the inclusive action boundary and private contact flags', async () => {
        await db.$transaction(async (tx) => {
            // Use the deployed column types without changing a persistent row or sequence.
            await tx.$executeRaw`CREATE TEMP TABLE general ON COMMIT DROP AS TABLE general WITH NO DATA`;
            await tx.$executeRaw`CREATE TEMP TABLE nation ON COMMIT DROP AS TABLE nation WITH NO DATA`;
            await tx.$executeRaw`CREATE TEMP TABLE general_access_log ON COMMIT DROP AS TABLE general_access_log WITH NO DATA`;
            expect(await loadOnlineStatus(tx, 2, start)).toEqual({
                onlineUserCount: 0,
                onlineNations: '',
                onlineGenerals: '',
            });
            const neutral = { nationId: 0, mailbox: 9000, name: '재야', color: '#000000', general: [] };
            expect(await loadMessageContacts(tx)).toEqual({ nation: [neutral] });
            expect(await loadLobbyCounts(tx)).toEqual({ userCnt: 0, npcCnt: 0, nationCnt: 0 });

            await tx.$executeRaw`
                INSERT INTO nation (id, name, color, level)
                VALUES (3, '위', 'red', 0), (0, '무소속', 'black', 0), (2, '촉', 'blue', 1), (4, '오', 'green', 2)
            `;
            await tx.$executeRaw`
                INSERT INTO general (id, name, nation_id, officer_level, npc_state, meta, penalty) VALUES
                    (9, '조조', 3, 12, 0, '{}', '{"noTopSecret":true}'),
                    (8, '관우', 2, 1, 1, '{"permission":"ambassador"}', '{}'),
                    (7, '유비', 2, 12, 0, '{}', '{}'),
                    (6, '조운', 2, 5, 2, '{}', '{}'),
                    (5, '재야장수', 0, 1, 0, '{}', '{}'),
                    (4, '제한', 2, 1, 0, '{"permission":"ambassador"}', '{"noAmbassador":true}'),
                    (3, '미등록', 5, 1, 0, '{}', '{}')
            `;
            await tx.$executeRaw`
                INSERT INTO general_access_log (general_id, last_action_at) VALUES
                    (9, '2026-12-27 00:30:00.124'), (8, '2026-12-27 00:30:00.123'),
                    (7, '2026-12-27 00:30:00.123'), (6, '2026-12-27 00:30:00.122'),
                    (5, '2026-12-27 00:30:00.125'), (4, NULL),
                    (3, '2026-12-27 00:30:00.125'), (42, '2026-12-27 00:30:00.125')
            `;

            expect(await loadLobbyCounts(tx)).toEqual({ userCnt: 6, npcCnt: 1, nationCnt: 2 });
            const online = { onlineUserCount: 5, onlineNations: '【촉】, 【위】, 【세력 5】' };
            await tx.$executeRaw`SET LOCAL TIME ZONE 'UTC'`;
            expect(await loadOnlineStatus(tx, 2, start)).toEqual({ ...online, onlineGenerals: '유비, 관우' });
            await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Seoul'`;
            expect(await loadOnlineStatus(tx, 0, start)).toEqual({ ...online, onlineGenerals: '재야장수' });
            expect(await loadOnlineStatus(tx, 4, start)).toEqual({ ...online, onlineGenerals: '' });

            expect((await loadMessageContacts(tx)).nation).toEqual([
                { ...neutral, general: [[5, '재야장수', 0]] },
                {
                    nationId: 2,
                    mailbox: 9002,
                    name: '촉',
                    color: 'blue',
                    general: [
                        [4, '제한', 0],
                        [7, '유비', 5],
                        [8, '관우', 6],
                    ],
                },
                { nationId: 3, mailbox: 9003, name: '위', color: 'red', general: [[9, '조조', 1]] },
                { nationId: 4, mailbox: 9004, name: '오', color: 'green', general: [] },
            ]);
            await tx.$executeRaw`UPDATE pg_temp.general
                SET name = '관우 "장군"', nation_id = 4, penalty = '{"noAmbassador":true}' WHERE id = 8`;
            const moved = (await loadMessageContacts(tx)).nation;
            expect(moved.find((entry) => entry.nationId === 2)?.general).toEqual([
                [4, '제한', 0],
                [7, '유비', 5],
            ]);
            expect(moved.find((entry) => entry.nationId === 4)?.general).toEqual([[8, '관우 "장군"', 2]]);
        });
    });
});
