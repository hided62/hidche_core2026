import { afterEach, describe, expect, it, vi } from 'vitest';

import { getNextTurnAt, type TurnSchedule } from '../src/turn/calendar.js';

describe('turn calendar', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('adds the active turn interval without cutting a general timestamp to a global boundary', () => {
        const schedule: TurnSchedule = { entries: [{ startMinute: 0, tickMinutes: 10 }] };
        const current = new Date('2026-07-26T13:38:45.123Z');

        expect(getNextTurnAt(current, schedule).toISOString()).toBe('2026-07-26T13:48:45.123Z');
    });

    // 시작 분은 호스트 시간대가 아니라 서버 벽시계(UTC+9) 기준이다. 14:00 KST = 05:00Z.
    it.each(['Asia/Seoul', 'UTC', 'America/New_York'])(
        'uses the interval active on the UTC+9 server clock on a %s host',
        (zone) => {
            vi.stubEnv('TZ', zone);
            const schedule: TurnSchedule = {
                entries: [
                    { startMinute: 0, tickMinutes: 10 },
                    { startMinute: 14 * 60, tickMinutes: 5 },
                ],
            };

            expect(getNextTurnAt(new Date('2026-07-26T04:58:45.000Z'), schedule).toISOString()).toBe(
                '2026-07-26T05:08:45.000Z'
            );
            expect(getNextTurnAt(new Date('2026-07-26T05:00:00.000Z'), schedule).toISOString()).toBe(
                '2026-07-26T05:05:00.000Z'
            );
        }
    );
});
