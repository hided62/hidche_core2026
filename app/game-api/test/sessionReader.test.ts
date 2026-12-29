import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import type { GameSessionTokenPayload } from '@sammo-ts/common/auth/gameToken';
import { createRealtimeTokenReader } from '../src/auth/accessTokenStore.js';
import { RedisFlushStore } from '../src/auth/flushStore.js';
import { createSessionReader } from '../src/auth/sessionReader.js';

const session: GameSessionTokenPayload = {
    version: 1,
    sessionId: 'one',
    profile: 'che:fixture',
    issuedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z',
    user: { id: 'owner', username: 'owner', displayName: '장수', roles: [] },
    sanctions: {},
};

describe('session authorization', () => {
    it('only uses the token owner of this profile for an initial HTTP or SSE check', async () => {
        const get = vi.fn(async () => session).mockResolvedValueOnce({ ...session, profile: 'other' });
        const getFlushedAt = vi.fn(async () => null);
        const read = createSessionReader(
            session.profile,
            { get },
            { getFlushedAt, getLocalFlushedAtMs: () => undefined }
        );
        expect(await read(null)).toBeNull();
        expect(await read('foreign')).toBeNull();
        expect(getFlushedAt).not.toHaveBeenCalled();
        expect(await read('valid')).toBe(session);
        expect(getFlushedAt.mock.calls).toEqual([[session.user.id]]);
    });

    it('dispatches both fresh Redis reads together for each authorization of 300 connected viewers', async () => {
        const users = Array.from({ length: 300 }, (_, i) => String(i));
        const raw = users.map((id) => JSON.stringify({ ...session, user: { ...session.user, id } }));
        let finishReading!: (rows: string[]) => void;
        const first = new Promise<string[]>((resolve) => {
            finishReading = resolve;
        });
        const mGetTokens = vi
            .fn(async (_keys: string[]): Promise<(string | null)[]> => raw)
            .mockImplementationOnce(() => first);
        const mGetFlush = vi.fn(async (_keys: string[]) => ['0', ...users.map(() => null)]);
        const store = new RedisFlushStore({ mGet: mGetFlush }, 'fixture:flush');
        const read = createSessionReader(
            session.profile,
            createRealtimeTokenReader({ mGet: mGetTokens }, session.profile),
            store.createBatchedReader()
        );
        const check = () => Promise.all(users.map((id) => read('ga_' + id, id)));
        const beforeWork = check();
        await setImmediate();
        expect(mGetTokens).toHaveBeenCalledOnce();
        expect(mGetFlush).toHaveBeenCalledOnce();
        expect(mGetTokens.mock.calls[0]![0]).toHaveLength(300);
        expect(mGetFlush.mock.calls[0]![0]).toHaveLength(301);
        finishReading(raw);
        expect((await beforeWork).map((value) => value?.user.id)).toEqual(users);

        store.applyFlush({ userId: '1', flushedAt: session.issuedAt });
        raw[2] = raw[0]!;
        raw[3] = JSON.stringify({ ...session, profile: 'other', user: { ...session.user, id: '3' } });
        const beforeWrite = await check();
        expect(beforeWrite.slice(1, 4)).toEqual([null, null, null]);
        expect(beforeWrite.filter(Boolean)).toHaveLength(297);
        expect(mGetTokens).toHaveBeenCalledTimes(2);
        expect(mGetFlush).toHaveBeenCalledTimes(2);
    });

    it('applies a local revocation after the Redis watermark arrives but before the token returns', async () => {
        const mGet = vi.fn(async () => ['0', null]);
        const store = new RedisFlushStore({ mGet }, 'fixture:flush');
        const reader = store.createBatchedReader();
        let finish!: (value: GameSessionTokenPayload) => void;
        const pending = new Promise<GameSessionTokenPayload>((resolve) => {
            finish = resolve;
        });
        const read = createSessionReader(session.profile, { get: () => pending }, reader);
        const check = read('token', session.user.id);
        await setImmediate();
        expect(mGet).toHaveBeenCalledOnce();
        store.applyFlush({ userId: session.user.id, flushedAt: session.issuedAt });
        finish(session);
        expect(await check).toBeNull();
        expect(mGet).toHaveBeenCalledOnce();

        const newer = { ...session, issuedAt: new Date(Date.parse(session.issuedAt) + 1).toISOString() };
        const fresh = createSessionReader(session.profile, { get: async () => newer }, reader);
        expect(await fresh('new', session.user.id)).toBe(newer);
    });

    it('keeps the revocation error contract and rejects invalid or changed sessions', async () => {
        const get = vi.fn(async (): Promise<GameSessionTokenPayload | null> => session);
        const getFlushedAt = vi.fn(async () => new Date(session.issuedAt));
        const read = createSessionReader(
            session.profile,
            { get },
            { getFlushedAt, getLocalFlushedAtMs: () => undefined }
        );
        for (const id of [undefined, session.user.id]) {
            expect(await read('token', id)).toBeNull();
            getFlushedAt.mockRejectedValueOnce(new Error('offline'));
            await expect(read('token', id)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        }
        get.mockResolvedValueOnce(null);
        getFlushedAt.mockResolvedValueOnce(new Date(0));
        expect(await read('token', session.user.id)).toBeNull();
        get.mockResolvedValueOnce({ ...session, issuedAt: 'invalid' });
        expect(await read('token', session.user.id)).toBeNull();
    });

    it('waits for both lookups before releasing a connection on a partial failure', async () => {
        let finish!: () => void;
        const token = new Promise<null>((resolve) => {
            finish = () => resolve(null);
        });
        const getFlushedAt = vi.fn().mockRejectedValue(new Error('offline'));
        const read = createSessionReader(
            session.profile,
            { get: () => token },
            { getFlushedAt, getLocalFlushedAtMs: () => undefined }
        );
        const released = vi.fn();
        const check = read('token', session.user.id).finally(released);
        await setImmediate();
        expect(getFlushedAt).toHaveBeenCalledOnce();
        expect(released).not.toHaveBeenCalled();
        finish();
        await expect(check).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        expect(released).toHaveBeenCalledOnce();
    });
});
