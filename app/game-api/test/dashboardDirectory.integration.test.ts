import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGamePostgresConnector, type GamePrismaClient } from '@sammo-ts/infra';

import { queryRealtimeViewers } from '../src/realtime/viewerIdentity.js';
import { loadOnlineStatus } from '../src/router/general/online.js';
import { loadMessageContacts } from '../src/router/messages/contacts.js';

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

            await tx.$executeRaw`
                INSERT INTO nation (id, name, color)
                VALUES (3, '위', 'red'), (0, '무소속', 'black'), (2, '촉', 'blue'), (4, '오', 'green')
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
        });
    });
});
