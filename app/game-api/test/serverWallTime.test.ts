import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createGamePostgresConnector } from '@sammo-ts/infra';

import { fetchMessagesFromMailbox } from '../src/messages/store.js';
import { formatDateTime } from '../src/router/nation/shared.js';
import { resolveAccessWindows } from '../src/services/generalAccess.js';

vi.mock('../src/services/gameClock.js', () => ({
    loadCurrentGameTime: vi.fn(async () => ({ tick: 100 })),
}));

// SQL은 mock이며 실제로 연결하지 않는다.
const connector = createGamePostgresConnector({ url: 'postgresql://localhost:1/server_wall_time_unit' });
const queryRaw = vi.spyOn(connector.prisma, '$queryRaw');
afterAll(() => connector.disconnect());

describe.each(['Asia/Seoul', 'UTC', 'America/New_York'])('server wall time on a %s host', (zone) => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('shows a message time on the UTC+9 server clock', async () => {
        vi.stubEnv('TZ', zone);
        const target = { generalId: 1, generalName: '장수', nationId: 1, nationName: '국가', color: '#000', icon: '' };
        queryRaw.mockResolvedValue([
            {
                id: 10,
                mailbox: 1,
                type: 'private',
                src: 2,
                dest: 1,
                time: new Date('0200-01-01T00:00:00Z'),
                created_at_wall: new Date('2026-12-19T15:30:45Z'),
                action_status: null,
                expires_game_tick: null,
                message: { src: target, dest: target, text: '안녕', option: {} },
            },
        ]);
        const [message] = await fetchMessagesFromMailbox({
            db: connector.prisma,
            mailbox: 1,
            msgType: 'private',
            limit: 20,
            fromSeq: 0,
        });
        expect(message?.time).toBe('2026-12-20 00:30:45');
    });

    it('formats battle center times on the UTC+9 server clock', () => {
        vi.stubEnv('TZ', zone);
        expect(formatDateTime(new Date('2026-12-19T15:30:45Z'))).toBe('2026-12-20 00:30:45');
        expect(formatDateTime(null)).toBe('');
    });

    it('reads a stored wall time back as the same instant', () => {
        vi.stubEnv('TZ', zone);
        expect(
            resolveAccessWindows(new Date('2026-12-19T03:34:00Z'), 600, { lastTurnTime: '2026-12-19 12:30:00' })
                .scoreStartedAt
        ).toEqual(new Date('2026-12-19T03:30:00Z'));
    });
});
