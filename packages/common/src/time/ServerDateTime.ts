const SERVER_UTC_OFFSET_MINUTES = 9 * 60;
/** 서버 벽시계는 호스트 시간대와 무관하게 UTC+9로 고정한다. */
export const SERVER_UTC_OFFSET_MS = SERVER_UTC_OFFSET_MINUTES * 60_000;

export type ServerDateTimeFormat =
    | 'dateTimeSeconds'
    | 'dateTimeMinutes'
    | 'date'
    | 'timeSeconds'
    | 'hourMinute'
    | 'minuteSecond'
    | 'monthDayTime'
    | 'monthDayTimeSeconds';

export type ServerDateTimeOptions = {
    format?: ServerDateTimeFormat;
    fallback?: string;
};

type DateTimeParts = {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
    millisecond: number;
};

/** 시간대가 없으면 서버 벽시계(UTC+9) 값이고, `Z`나 `+09:00`이 있으면 그 시간대의 값이다. */
const DATE_TIME_PATTERN =
    /^([+-]?\d{4,6})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/u;

const pad = (value: number, length = 2): string => String(value).padStart(length, '0');

const isValidParts = (parts: DateTimeParts): boolean => {
    const candidate = new Date(0);
    candidate.setUTCFullYear(parts.year, parts.month - 1, parts.day);
    candidate.setUTCHours(parts.hour, parts.minute, parts.second, parts.millisecond);
    return (
        candidate.getUTCFullYear() === parts.year &&
        candidate.getUTCMonth() + 1 === parts.month &&
        candidate.getUTCDate() === parts.day &&
        candidate.getUTCHours() === parts.hour &&
        candidate.getUTCMinutes() === parts.minute &&
        candidate.getUTCSeconds() === parts.second &&
        candidate.getUTCMilliseconds() === parts.millisecond
    );
};

const parseOffsetMs = (zone: string): number | null => {
    if (zone === 'Z') {
        return 0;
    }
    const hours = Number(zone.slice(1, 3));
    const minutes = Number(zone.slice(3).replace(':', '') || 0);
    if (hours > 23 || minutes > 59) {
        return null;
    }
    return (zone.startsWith('-') ? -1 : 1) * (hours * 60 + minutes) * 60_000;
};

/**
 * 문자열을 Date 생성자에 맡기면 없는 날짜가 다음 달로 밀리고 시간대 없는 값이 호스트 시간대로
 * 읽히므로 직접 해석한다.
 */
const parseDateTimeText = (value: string): { instant: Date; hasZone: boolean } | null => {
    const match = DATE_TIME_PATTERN.exec(value.trim());
    if (!match) {
        return null;
    }
    const parts: DateTimeParts = {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4] ?? 0),
        minute: Number(match[5] ?? 0),
        second: Number(match[6] ?? 0),
        millisecond: Number((match[7] ?? '').padEnd(3, '0')),
    };
    const zone = match[8];
    const offsetMs = zone === undefined ? SERVER_UTC_OFFSET_MS : parseOffsetMs(zone);
    if (offsetMs === null || !isValidParts(parts)) {
        return null;
    }
    const wallTime = new Date(0);
    wallTime.setUTCFullYear(parts.year, parts.month - 1, parts.day);
    wallTime.setUTCHours(parts.hour, parts.minute, parts.second, parts.millisecond);
    const instant = new Date(wallTime.getTime() - offsetMs);
    return Number.isNaN(instant.getTime()) ? null : { instant, hasZone: zone !== undefined };
};

const serverPartsFromInstant = (instant: Date): DateTimeParts => {
    const shifted = new Date(instant.getTime() + SERVER_UTC_OFFSET_MS);
    return {
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth() + 1,
        day: shifted.getUTCDate(),
        hour: shifted.getUTCHours(),
        minute: shifted.getUTCMinutes(),
        second: shifted.getUTCSeconds(),
        millisecond: shifted.getUTCMilliseconds(),
    };
};

const formatParts = (parts: DateTimeParts, format: ServerDateTimeFormat): string => {
    const year = pad(parts.year, 4);
    const month = pad(parts.month);
    const day = pad(parts.day);
    const hour = pad(parts.hour);
    const minute = pad(parts.minute);
    const second = pad(parts.second);

    switch (format) {
        case 'dateTimeMinutes':
            return `${year}-${month}-${day} ${hour}:${minute}`;
        case 'date':
            return `${year}-${month}-${day}`;
        case 'timeSeconds':
            return `${hour}:${minute}:${second}`;
        case 'hourMinute':
            return `${hour}:${minute}`;
        case 'minuteSecond':
            return `${minute}:${second}`;
        case 'monthDayTime':
            return `${month}-${day} ${hour}:${minute}`;
        case 'monthDayTimeSeconds':
            return `${month}-${day} ${hour}:${minute}:${second}`;
        case 'dateTimeSeconds':
        default:
            return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
    }
};

/**
 * Formats an instant in the service's fixed UTC+9 wall clock.
 *
 * Timezone-less legacy DATETIME strings are already server wall-clock values and
 * therefore keep their components. This deliberate fixed offset also avoids
 * historical IANA timezone rules changing ancient in-game years.
 */
export const formatServerDateTime = (
    value: string | Date | null | undefined,
    options: ServerDateTimeOptions = {}
): string => {
    if (value === null || value === undefined || value === '') {
        return options.fallback ?? '';
    }
    const instant = parseServerDateTime(value);
    if (!instant) {
        return options.fallback ?? String(value);
    }
    return formatParts(serverPartsFromInstant(instant), options.format ?? 'dateTimeSeconds');
};

export const toServerDateTimeInputValue = (value: string | Date | null | undefined): string => {
    const formatted = formatServerDateTime(value, { format: 'dateTimeMinutes', fallback: '' });
    return formatted ? formatted.replace(' ', 'T') : '';
};

/**
 * 저장·전송된 시각 문자열을 instant로 읽는다. 새 값은 UTC ISO로 저장한다. 이전 시즌과
 * 화면용 응답의 시간대 없는 값은 호스트나 브라우저의 시간대가 아니라 서버 벽시계(UTC+9)로
 * 해석한다. 없는 날짜이거나 시간대를 알 수 없는 값은 null이다.
 */
export const parseServerDateTime = (value: unknown): Date | null => {
    if (typeof value === 'string') {
        return parseDateTimeText(value)?.instant ?? null;
    }
    return value instanceof Date && !Number.isNaN(value.getTime()) ? new Date(value.getTime()) : null;
};

/** Converts an HTML datetime-local value, interpreted as UTC+9 server wall time, to ISO UTC. */
export const serverDateTimeInputToIso = (value: string): string | undefined => {
    const parsed = parseDateTimeText(value);
    return parsed && !parsed.hasZone ? parsed.instant.toISOString() : undefined;
};
