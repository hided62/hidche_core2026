import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    formatServerDateTime,
    parseServerDateTime,
    serverDateTimeInputToIso,
    toServerDateTimeInputValue,
} from '../src/time/ServerDateTime.js';

describe('formatServerDateTime', () => {
    it('formats ISO instants with the fixed UTC+9 service offset', () => {
        expect(formatServerDateTime('2026-08-13T00:05:06.000Z')).toBe('2026-08-13 09:05:06');
        expect(formatServerDateTime('0185-01-02T00:04:05.000Z')).toBe('0185-01-02 09:04:05');
        expect(formatServerDateTime('2026-08-13T18:05:06.000Z', { format: 'date' })).toBe('2026-08-14');
        expect(formatServerDateTime('2026-08-13T18:05:06.000Z', { format: 'hourMinute' })).toBe('03:05');
    });

    it('preserves timezone-less legacy wall-clock values', () => {
        expect(formatServerDateTime('0185-01-02 03:04:05')).toBe('0185-01-02 03:04:05');
        expect(formatServerDateTime('0185-01-02T03:04:05', { format: 'monthDayTime' })).toBe('01-02 03:04');
        expect(formatServerDateTime('2026-08-13 09:05:06', { format: 'minuteSecond' })).toBe('05:06');
    });

    it('offers explicit shapes and predictable fallbacks', () => {
        const value = '2026-08-13T00:05:06.000Z';
        expect(formatServerDateTime(value, { format: 'dateTimeMinutes' })).toBe('2026-08-13 09:05');
        expect(formatServerDateTime(value, { format: 'timeSeconds' })).toBe('09:05:06');
        expect(formatServerDateTime(value, { format: 'monthDayTimeSeconds' })).toBe('08-13 09:05:06');
        expect(formatServerDateTime(undefined, { fallback: '-' })).toBe('-');
        expect(formatServerDateTime('not-a-date')).toBe('not-a-date');
    });
});

describe('parseServerDateTime', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it.each(['Asia/Seoul', 'UTC', 'America/New_York'])('reads timezone-less values as UTC+9 on a %s host', (zone) => {
        vi.stubEnv('TZ', zone);
        expect(parseServerDateTime('2026-12-19 12:30:15')?.toISOString()).toBe('2026-12-19T03:30:15.000Z');
        expect(parseServerDateTime('2026-12-19 12:30:15.123456')?.toISOString()).toBe('2026-12-19T03:30:15.123Z');
        expect(parseServerDateTime('2026-12-19T03:30:15.000Z')?.toISOString()).toBe('2026-12-19T03:30:15.000Z');
        const instant = new Date('2026-12-19T03:30:15.000Z');
        expect(parseServerDateTime(formatServerDateTime(instant))).toEqual(instant);
    });

    it.each(['Asia/Seoul', 'UTC', 'America/New_York'])('never falls back to the host timezone on a %s host', (zone) => {
        vi.stubEnv('TZ', zone);
        for (const value of [
            '2026-02-30T12:00:00',
            '2026-02-29',
            '2026-04-31 00:00:00',
            '2026-12-19 24:00:00',
            '2026/12/19 12:30:00',
            'Dec 19 2026 12:30',
            '2026-1-19',
            '1',
            '12:30 2026-12-19',
            '2026-02-30T12:00:00Z',
            '2026-04-31T00:00:00+09:00',
            '2026-12-19T12:30:00+25:00',
            '2026-12-19T12:30:00+09:60',
            '-271821-04-20 00:00:00',
        ]) {
            expect(parseServerDateTime(value), value).toBeNull();
            expect(formatServerDateTime(value), value).toBe(value);
        }
        for (const value of [
            '2026-12-19T03:30:00Z',
            '2026-12-19T12:30:00+09:00',
            '2026-12-19T12:30:00.000+0900',
            '2026-12-19 03:30:00+00',
            '2026-12-18T22:30:00-05:00',
            '2026-12-19T09:00:00+05:30',
        ]) {
            expect(parseServerDateTime(value)?.toISOString(), value).toBe('2026-12-19T03:30:00.000Z');
            expect(formatServerDateTime(value), value).toBe('2026-12-19 12:30:00');
        }
    });

    it('reads back every ISO instant that Date can write', () => {
        for (const instant of [new Date('0185-01-02T00:04:05.678Z'), new Date(Date.UTC(12026, 0, 1))]) {
            expect(parseServerDateTime(instant.toISOString())).toEqual(instant);
        }
    });

    it.each([undefined, null, '', 'invalid', 0, new Date(Number.NaN)])('rejects %s', (value) => {
        expect(parseServerDateTime(value)).toBeNull();
    });
});

describe('server datetime-local conversion', () => {
    it('does not depend on the browser or process timezone', () => {
        expect(serverDateTimeInputToIso('2026-08-13T09:05')).toBe('2026-08-13T00:05:00.000Z');
        expect(toServerDateTimeInputValue('2026-08-13T00:05:00.000Z')).toBe('2026-08-13T09:05');
    });

    it('rejects invalid local input', () => {
        expect(serverDateTimeInputToIso('2026-02-30T09:05')).toBeUndefined();
        expect(serverDateTimeInputToIso('')).toBeUndefined();
        expect(serverDateTimeInputToIso('2026-08-13T09:05Z')).toBeUndefined();
        expect(toServerDateTimeInputValue('not-a-date')).toBe('');
    });
});
