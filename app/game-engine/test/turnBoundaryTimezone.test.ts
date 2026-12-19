import { afterEach, describe, expect, it, vi } from 'vitest';

import { getNextTickTime } from '../src/lifecycle/getNextTickTime.js';
import { resolveStartState } from '../src/scenario/scenarioSeeder.js';
import { cutJoinTurnTime } from '../src/turn/joinCreateGeneralService.js';

// 월 경계와 시즌 시작은 daemon 호스트의 시간대와 무관하게 UTC+9 전날 01:00에 맞춘다.
describe.each([
    { zone: 'Asia/Seoul', januaryOffset: -540 },
    { zone: 'UTC', januaryOffset: 0 },
    { zone: 'America/New_York', januaryOffset: 300 },
])('turn boundaries on a $zone host', ({ zone, januaryOffset }) => {
    const useZone = (): void => {
        vi.stubEnv('TZ', zone);
        expect(new Date('2026-01-01T00:00:00Z').getTimezoneOffset()).toBe(januaryOffset);
    };

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it.each([
        [1, '2026-12-19T03:31:00.000Z'],
        [60, '2026-12-19T04:00:00.000Z'],
        [120, '2026-12-19T04:00:00.000Z'],
    ])('finds the next %i-minute boundary', (turnTermMinutes, expected) => {
        useZone();
        expect(getNextTickTime(new Date('2026-12-19T03:30:00Z'), turnTermMinutes).toISOString()).toBe(expected);
    });

    it('keeps every 120-minute month whole through daylight saving changes', () => {
        useZone();
        const lengths = new Set<number>();
        let cursor = new Date('2025-12-31T16:00:00Z');
        while (cursor.getTime() < Date.parse('2027-01-01T00:00:00Z')) {
            const next = getNextTickTime(cursor, 120);
            lengths.add((next.getTime() - cursor.getTime()) / 60_000);
            cursor = next;
        }
        expect([...lengths]).toEqual([120]);
    });

    it('shares the boundary that a joining general is aligned to', () => {
        useZone();
        const now = new Date('2026-12-19T03:30:00Z');
        expect(getNextTickTime(now, 120).getTime() - cutJoinTurnTime(now, 120 * 60).getTime()).toBe(120 * 60_000);
    });

    it.each([
        { turnTermMinutes: 10, currentYear: 179, currentMonth: 10, startTime: '2026-12-19T04:00:00.000Z' },
        { turnTermMinutes: 60, currentYear: 179, currentMonth: 12, startTime: '2026-12-19T04:00:00.000Z' },
        { turnTermMinutes: 120, currentYear: 179, currentMonth: 6, startTime: '2026-12-19T16:00:00.000Z' },
    ])('starts a synced $turnTermMinutes-minute season in the same month', ({ turnTermMinutes, ...expected }) => {
        useZone();
        const state = resolveStartState(180, new Date('2026-12-19T03:30:00Z'), turnTermMinutes, true);
        expect({ ...state, startTime: state.startTime.toISOString() }).toEqual(expected);
    });

    it('aligns an unsynced 120-minute season start', () => {
        useZone();
        const state = resolveStartState(180, new Date('2026-12-19T03:30:00Z'), 120, false);
        expect(state.startTime.toISOString()).toBe('2026-12-19T02:00:00.000Z');
    });
});
