import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import type { ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameSessionTokenPayload } from '@sammo-ts/common/auth/gameToken';
import { AuthenticatedRealtimeConnection } from '../src/realtime/authenticatedConnection.js';
import { RedisFlushStore } from '../src/auth/flushStore.js';
import { createSessionReader } from '../src/auth/sessionReader.js';

const payload = (): GameSessionTokenPayload => ({
    version: 1,
    sessionId: 'test-session',
    profile: 'che:default',
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    user: {
        id: 'test-user',
        username: 'test',
        displayName: 'test',
        roles: ['user'],
        createdAt: new Date().toISOString(),
    },
    sanctions: {},
});
const fixture = (resolve: () => Promise<GameSessionTokenPayload | null>, auth = payload()) => {
    const response = new PassThrough();
    const frames: string[] = [];
    response.on('data', (chunk) => frames.push(String(chunk)));
    const connection = new AuthenticatedRealtimeConnection(auth, response as unknown as ServerResponse, resolve);
    return { response, frames, connection };
};
afterEach(() => vi.useRealTimers());

describe('authenticated realtime connection', () => {
    it('matches queued events against the new subscription and reauthorizes each matching frame twice', async () => {
        const auth = payload();
        const resolve = vi.fn(async () => auth);
        const { connection, frames } = fixture(resolve, auth);
        let nation = 1;
        connection.enqueue(async () => {
            nation = 2;
            return 'move';
        });
        const oldNation = vi.fn(async () => 'old');
        connection.enqueue(oldNation, () => nation === 1);
        connection.enqueue(
            async () => 'new',
            () => nation === 2
        );
        await connection.whenIdle();
        expect(oldNation).not.toHaveBeenCalled();
        expect(frames).toEqual(['move', 'new']);
        expect(resolve).toHaveBeenCalledTimes(4);
        connection.close();
    });

    it('still closes before any matching work when a token is revoked between queued events', async () => {
        const auth = payload();
        const { connection, frames } = fixture(async () => null, auth);
        const work = vi.fn(async () => 'private');
        connection.enqueue(work, () => false);
        connection.enqueue(work, () => true);
        await connection.whenIdle();
        expect(work).not.toHaveBeenCalled();
        expect(connection.closed).toBe(true);
        expect(frames).toEqual([]);
    });

    it('rejects a frame when a local flush arrives during the final token lookup', async () => {
        const auth = payload();
        const mGet = vi.fn(async () => ['0', null]);
        const store = new RedisFlushStore({ mGet }, 'fixture:flush');
        let release!: () => void;
        const delayed = new Promise<GameSessionTokenPayload>((resolve) => {
            release = () => resolve(auth);
        });
        const get = vi
            .fn(async () => auth)
            .mockResolvedValueOnce(auth)
            .mockReturnValueOnce(delayed);
        const read = createSessionReader(auth.profile, { get }, store.createBatchedReader());
        const { connection, frames } = fixture(() => read('token', auth.user.id), auth);
        const work = vi.fn(async () => 'private invalidation');
        connection.enqueue(work);
        try {
            await vi.waitFor(() => expect(mGet).toHaveBeenCalledTimes(2));
            await setImmediate();
            expect(work).toHaveBeenCalledOnce();
            expect(connection.closed).toBe(false);
            // 구독자의 강제 종료 콜백 없이 인증 판정만으로 이미 준비된 프레임을 차단해야 한다.
            store.applyFlush({ userId: auth.user.id, flushedAt: auth.issuedAt });
            release();
            await connection.whenIdle();
            expect(connection.closed).toBe(true);
            expect(frames).toEqual([]);
            expect(mGet).toHaveBeenCalledTimes(2);
        } finally {
            release();
            connection.close();
        }
    });

    it('does not forward an in-flight result after the token is revoked during its work', async () => {
        const auth = payload();
        let current: GameSessionTokenPayload | null = auth;
        const { connection, frames } = fixture(async () => current, auth);
        connection.enqueue(async () => {
            current = null;
            return 'private invalidation';
        });
        await vi.waitFor(() => expect(connection.closed).toBe(true));
        expect(frames).toEqual([]);
    });
    it.each(['sessionId', 'profile'] as const)('rejects a replacement %s even for the same user', async (field) => {
        const auth = payload();
        const { connection, frames } = fixture(async () => ({ ...auth, [field]: 'replacement' }), auth);
        connection.enqueue(async () => 'private invalidation');
        await vi.waitFor(() => expect(connection.closed).toBe(true));
        expect(frames).toEqual([]);
    });
    it('fails closed when authentication storage fails', async () => {
        const { connection, frames } = fixture(async () => {
            throw new Error('redis unavailable');
        });
        connection.enqueue(async () => 'private invalidation');
        await vi.waitFor(() => expect(connection.closed).toBe(true));
        expect(frames).toEqual([]);
    });
    it('ends an idle expired stream and releases subscriptions only once', async () => {
        vi.useFakeTimers();
        const auth = payload();
        const { connection } = fixture(async () => auth, auth);
        const cleanup = vi.fn();
        connection.onClose(cleanup);
        await vi.advanceTimersByTimeAsync(60_001);
        expect(connection.closed).toBe(true);
        expect(cleanup).toHaveBeenCalledTimes(1);
        connection.close();
        expect(cleanup).toHaveBeenCalledTimes(1);
    });
    it('bounds queued work while an earlier event is blocked', async () => {
        const auth = payload();
        const { connection, frames } = fixture(async () => auth, auth);
        let release!: () => void;
        const waiting = new Promise<void>((resolve) => {
            release = resolve;
        });
        connection.enqueue(async () => {
            await waiting;
            return 'private invalidation';
        });
        for (let i = 0; i < 100; i += 1) connection.enqueue(async () => 'private invalidation');
        expect(connection.closed).toBe(true);
        release();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(frames).toEqual([]);
    });
    it('ends a slow socket instead of retaining further frames', async () => {
        const auth = payload();
        const { connection, response } = fixture(async () => auth, auth);
        response.write = vi.fn(() => false);
        connection.enqueue(async () => 'event: ping\ndata: {}\n\n');
        await vi.waitFor(() => expect(connection.closed).toBe(true));
        expect(response.writableEnded).toBe(true);
    });
});
