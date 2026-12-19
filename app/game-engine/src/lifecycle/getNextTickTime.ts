import { SERVER_UTC_OFFSET_MS } from '@sammo-ts/common';

const MINUTES_TO_MS = 60_000;

/**
 * 턴 그리드의 기준점인 서버 벽시계(UTC+9) 전날 01:00.
 * 호스트 시간대를 따르면 120분 턴의 월 경계와 시즌 시작 월이 서버마다 달라진다.
 */
export const getCutTurnBase = (time: Date): Date => {
    const serverTime = new Date(time.getTime() + SERVER_UTC_OFFSET_MS);
    return new Date(
        Date.UTC(serverTime.getUTCFullYear(), serverTime.getUTCMonth(), serverTime.getUTCDate() - 1, 1) -
            SERVER_UTC_OFFSET_MS
    );
};

export const getNextTickTime = (lastTurnTime: Date, turnTermMinutes: number): Date => {
    if (turnTermMinutes <= 0) {
        throw new Error('turnTermMinutes must be positive');
    }

    // 월 기준 턴 그리드에 맞춰 다음 틱 경계를 계산한다.
    const base = getCutTurnBase(lastTurnTime);
    const elapsedMinutes = Math.floor((lastTurnTime.getTime() - base.getTime()) / MINUTES_TO_MS);
    const alignedMinutes = elapsedMinutes - (elapsedMinutes % turnTermMinutes);
    return new Date(base.getTime() + (alignedMinutes + turnTermMinutes) * MINUTES_TO_MS);
};
