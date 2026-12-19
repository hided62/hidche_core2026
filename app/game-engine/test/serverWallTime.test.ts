import { afterEach, describe, expect, it, vi } from 'vitest';

import { shiftMetaDate } from '../src/turn/clockReconciliation.js';
import { hasStartedForPrestartActions } from '../src/turn/prestartDeletion.js';

// 시즌 설치가 저장한 시간대 없는 문자열은 어느 호스트에서 읽어도 UTC+9 시각이다.
describe.each(['Asia/Seoul', 'UTC', 'America/New_York'])('stored server wall time on a %s host', (zone) => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('keeps the instant when a clock reconciliation shifts it', () => {
        vi.stubEnv('TZ', zone);
        expect(shiftMetaDate('2026-12-19 12:30:00', 600_000)).toBe('2026-12-19T03:40:00.000Z');
    });

    it('compares the legacy opening time with the executed turn', () => {
        vi.stubEnv('TZ', zone);
        const started = (lastTurnTime: string): boolean =>
            hasStartedForPrestartActions({
                lastTurnTime: new Date(lastTurnTime),
                meta: { opentime: '2026-12-19 12:30:00' },
            });
        expect(started('2026-12-19T03:30:00Z')).toBe(false);
        expect(started('2026-12-19T03:30:01Z')).toBe(true);
    });
});
