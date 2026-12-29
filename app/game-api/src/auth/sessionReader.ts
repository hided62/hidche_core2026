import { TRPCError } from '@trpc/server';
import type { GameSessionTokenPayload } from '@sammo-ts/common/auth/gameToken';
import type { RedisAccessTokenStore } from './accessTokenStore.js';
import type { SessionRevocationReader } from './flushStore.js';

export const createSessionReader = (
    profileName: string,
    tokens: Pick<RedisAccessTokenStore, 'get'>,
    revocations: SessionRevocationReader
) => {
    const readFlush = async (userId: string) => {
        try {
            return await revocations.getFlushedAt(userId);
        } catch {
            throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'Authentication protection is unavailable.' });
        }
    };

    return async (token: string | null, connectedUserId?: string): Promise<GameSessionTokenPayload | null> => {
        if (!token) return null;

        let session: GameSessionTokenPayload | null;
        let flushedAt: Date | null;
        if (connectedUserId === undefined) {
            // HTTP와 최초 연결에서는 새로 읽은 토큰에서만 사용자를 결정한다.
            session = await tokens.get(token);
            if (!session || session.profile !== profileName) return null;
            flushedAt = await readFlush(session.user.id);
        } else {
            // 연결을 열 때 인증한 사용자로 두 조회를 같은 Redis 왕복에 보낸다.
            // 각 검사마다 둘 다 다시 읽고 토큰 소유자가 바뀌었으면 전송하지 않는다.
            // 한쪽이 먼저 실패해도 미완료 조회가 남은 동안 연결 용량을 반환하지 않는다.
            const [tokenResult, flushResult] = await Promise.allSettled([
                tokens.get(token),
                readFlush(connectedUserId),
            ]);
            if (tokenResult.status === 'rejected') throw tokenResult.reason;
            if (flushResult.status === 'rejected') throw flushResult.reason;
            session = tokenResult.value;
            flushedAt = flushResult.value;
            if (!session || session.profile !== profileName || session.user.id !== connectedUserId) return null;
        }
        // Redis 조회 후 토큰 응답을 기다리는 동안에도 회수 이벤트가 도착할 수 있다.
        // 최종 판정 직전에 로컬 시각을 다시 읽되 Redis에서 확인한 시각도 유지한다.
        const issuedAt = Date.parse(session.issuedAt);
        const local = revocations.getLocalFlushedAtMs(session.user.id);
        if (!Number.isFinite(issuedAt) || issuedAt <= Math.max(flushedAt?.getTime() ?? 0, local ?? 0)) return null;
        return session;
    };
};
