import { describe, expect, it, vi } from 'vitest';

import { createEmptyRealtimeReadModelChanges } from '@sammo-ts/common';
import type { RedisConnector } from '@sammo-ts/infra';
import type { ReadModelOutboxDatabase } from '@sammo-ts/infra';

import type { RealtimeListener } from '../src/realtime/eventHub.js';
import { ReadModelOutboxWorker } from '../src/realtime/outboxWorker.js';

const payload = (
    domain:
        | 'front.global'
        | 'front.general'
        | 'access.general'
        | 'dashboard.global'
        | 'messages.mailbox'
        | 'messages.diplomacyMailbox'
        | 'tournament'
        | 'betting'
) => ({
    version: 1,
    changes: [
        [
            domain,
            domain === 'front.general' || domain === 'access.general'
                ? 7
                : domain === 'messages.mailbox' || domain === 'messages.diplomacyMailbox'
                  ? 9999
                  : 0,
            '1',
        ],
    ],
});

const createFixture = (rows: readonly object[]) => {
    const queryRaw = vi.fn().mockResolvedValueOnce(rows).mockResolvedValue([]);
    const executeRaw = vi.fn().mockResolvedValue(1);
    const incr = vi.fn().mockResolvedValue(41);
    const publish = vi.fn().mockResolvedValue(1);
    const db = {
        $queryRaw: queryRaw,
        $executeRaw: executeRaw,
        readModelOutbox: {},
    } as unknown as ReadModelOutboxDatabase;
    const redis = { incr, publish } as unknown as RedisConnector['client'];
    return { db, redis, queryRaw, executeRaw, incr, publish };
};

describe('ReadModelOutboxWorker', () => {
    it('wakes on committed engine changes without polling on its own publications or clock ticks', async () => {
        const listeners = new Set<RealtimeListener>();
        const events = {
            subscribe: (listener: RealtimeListener) => {
                listeners.add(listener);
                return () => listeners.delete(listener);
            },
        };
        const fixture = createFixture([]);
        const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
            intervalMs: 60_000,
        });
        const at = new Date(0).toISOString();
        const changes = createEmptyRealtimeReadModelChanges();
        worker.start(events);
        worker.start(events);
        try {
            expect(listeners.size).toBe(1);
            await vi.waitFor(() => expect(fixture.queryRaw).toHaveBeenCalledOnce());
            // 첫 실행이 끝난 뒤에만 동작을 검사한다.
            await new Promise<void>((resolve) => setImmediate(resolve));
            for (const listener of listeners) {
                listener({ type: 'readModelChanged', at, changes, revision: 1 });
                listener({ type: 'turnCompleted', at, lastTurnTime: at, changes });
                expect(fixture.queryRaw).toHaveBeenCalledOnce();
                fixture.queryRaw.mockResolvedValueOnce([{ id: 12n, payload: payload('front.general'), attempts: 1 }]);
                listener({ type: 'turnCompleted', at, lastTurnTime: at, changes, revision: 2 });
            }
            await vi.waitFor(() => expect(fixture.executeRaw).toHaveBeenCalledOnce());
            expect(fixture.publish).toHaveBeenCalledOnce();
            expect(fixture.queryRaw).toHaveBeenCalledTimes(2);
        } finally {
            await worker.stop();
        }
        expect(listeners.size).toBe(0);
    });

    it('drains more than one full retention batch rather than leaving a permanent 100-per-minute backlog', async () => {
        let now = new Date('2026-11-09T00:00:00Z');
        const fixture = createFixture([]);
        fixture.queryRaw
            .mockReset()
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ id: 1n }, { id: 2n }])
            .mockResolvedValueOnce([{ id: 3n }, { id: 4n }])
            .mockResolvedValueOnce([]);
        const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
            intervalMs: 60000,
            pruneLimit: 2,
            now: () => now,
        });
        now = new Date('2026-11-09T00:01:00Z');
        worker.start();
        await vi.waitFor(() => expect(fixture.queryRaw).toHaveBeenCalledTimes(4));
        await worker.stop();
        const query = fixture.queryRaw.mock.calls[1]?.[0] as { sql: string };
        expect(query.sql).toContain('FOR UPDATE SKIP LOCKED');
        expect(query.sql).toContain('ORDER BY "delivered_at", "available_at", "id"');
    });
    it('publishes a survey-style global front-status invalidation without a turn daemon', async () => {
        const fixture = createFixture([{ id: 10n, payload: payload('front.global'), attempts: 1 }]);
        const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
            owner: 'worker-test',
            intervalMs: 60_000,
        });

        worker.start();
        await vi.waitFor(() => expect(fixture.executeRaw).toHaveBeenCalledTimes(1));
        await worker.stop();

        expect(JSON.parse(String(fixture.publish.mock.calls[0]?.[1]))).toMatchObject({
            type: 'readModelChanged',
            changes: { frontStatusChanged: true },
        });
    });

    it('publishes a legacy internal readModelChanged event and acknowledges the durable row', async () => {
        const fixture = createFixture([{ id: 11n, payload: payload('front.general'), attempts: 1 }]);
        const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
            owner: 'worker-test',
            intervalMs: 60_000,
        });

        worker.start();
        await vi.waitFor(() => expect(fixture.executeRaw).toHaveBeenCalledTimes(1));
        await worker.stop();

        expect(fixture.incr).toHaveBeenCalledWith('sammo:che:default:read-model:revision');
        const event = JSON.parse(String(fixture.publish.mock.calls[0]?.[1]));
        expect(event).toMatchObject({
            type: 'readModelChanged',
            revision: 41,
            changes: { frontStatusActorIds: [7] },
        });
        expect((fixture.executeRaw.mock.calls[0]?.[0] as { sql: string }).sql).toContain('"delivered_at"');
    });

    it.each(['access.general', 'dashboard.global', 'tournament', 'betting'] as const)(
        'marks a %s-only envelope delivered without dashboard Redis publish',
        async (domain) => {
            const fixture = createFixture([{ id: 12n, payload: payload(domain), attempts: 1 }]);
            const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
                owner: 'worker-test',
                intervalMs: 60_000,
            });

            worker.start();
            await vi.waitFor(() => expect(fixture.executeRaw).toHaveBeenCalledTimes(1));
            await worker.stop();

            expect(fixture.incr).not.toHaveBeenCalled();
            expect(fixture.publish).not.toHaveBeenCalled();
        }
    );

    it('publishes a durable mailbox wake-up without the legacy dashboard revision', async () => {
        const fixture = createFixture([{ id: 14n, payload: payload('messages.mailbox'), attempts: 1 }]);
        const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
            owner: 'worker-test',
            intervalMs: 60_000,
        });

        worker.start();
        await vi.waitFor(() => expect(fixture.executeRaw).toHaveBeenCalledTimes(1));
        await worker.stop();

        expect(fixture.incr).not.toHaveBeenCalled();
        expect(JSON.parse(String(fixture.publish.mock.calls[0]?.[1]))).toEqual({
            type: 'messagesChanged',
            mailboxes: [9999],
        });
    });

    it('labels diplomacy-only mailbox wake-ups for viewer permission filtering', async () => {
        const fixture = createFixture([{ id: 15n, payload: payload('messages.diplomacyMailbox'), attempts: 1 }]);
        const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
            owner: 'worker-test',
            intervalMs: 60_000,
        });

        worker.start();
        await vi.waitFor(() => expect(fixture.executeRaw).toHaveBeenCalledTimes(1));
        await worker.stop();

        expect(fixture.incr).not.toHaveBeenCalled();
        expect(JSON.parse(String(fixture.publish.mock.calls[0]?.[1]))).toEqual({
            type: 'messagesChanged',
            mailboxes: [],
            diplomacyMailboxes: [9999],
        });
    });

    it('coalesces repeated wakeups into one trailing batch and waits for it on shutdown', async () => {
        let releaseFirst: (() => void) | undefined;
        const first = new Promise<readonly object[]>((resolve) => {
            releaseFirst = () => resolve([]);
        });
        const fixture = createFixture([]);
        fixture.queryRaw.mockReset();
        fixture.queryRaw.mockReturnValueOnce(first).mockResolvedValue([]);
        const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
            owner: 'worker-test',
            intervalMs: 60_000,
        });

        worker.start();
        worker.wake();
        worker.wake();
        expect(fixture.queryRaw).toHaveBeenCalledTimes(1);

        releaseFirst?.();
        await vi.waitFor(() => expect(fixture.queryRaw).toHaveBeenCalledTimes(2));
        await worker.stop();
        expect(fixture.queryRaw).toHaveBeenCalledTimes(2);
    });

    it('reports item failures while leaving the row released for dispatcher retry', async () => {
        const fixture = createFixture([{ id: 13n, payload: payload('front.general'), attempts: 1 }]);
        fixture.publish.mockRejectedValueOnce(new Error('redis unavailable'));
        const onError = vi.fn();
        const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
            owner: 'worker-test',
            intervalMs: 60_000,
            onError,
        });

        worker.start();
        await vi.waitFor(() => expect(fixture.executeRaw).toHaveBeenCalledTimes(1));
        await worker.stop();

        expect(onError).toHaveBeenCalledWith(
            expect.objectContaining({ message: '1 read-model outbox delivery attempt(s) failed.' })
        );
        const releaseQuery = fixture.executeRaw.mock.calls[0]?.[0] as { sql: string; values: unknown[] };
        expect(releaseQuery.sql).toContain('"available_at"');
        expect(releaseQuery.values).toContainEqual(expect.stringContaining('redis unavailable'));
    });

    it('prunes only a bounded retention batch on the lower-frequency cadence', async () => {
        let now = new Date('2026-08-16T00:00:00.000Z');
        const fixture = createFixture([]);
        const worker = new ReadModelOutboxWorker(fixture.db, fixture.redis, 'che:default', {
            owner: 'worker-test',
            intervalMs: 60_000,
            retentionMs: 24 * 60 * 60 * 1_000,
            pruneIntervalMs: 60_000,
            pruneLimit: 100,
            now: () => now,
        });
        now = new Date('2026-08-16T00:01:00.000Z');

        worker.start();
        await vi.waitFor(() => expect(fixture.queryRaw).toHaveBeenCalledTimes(2));
        await worker.stop();

        const pruneQuery = fixture.queryRaw.mock.calls[1]?.[0] as { sql: string; values: unknown[] };
        expect(pruneQuery.sql).toContain('DELETE FROM "read_model_outbox"');
        expect(pruneQuery.values).toContainEqual(new Date('2026-08-15T00:01:00.000Z'));
        expect(pruneQuery.values).toContain(100);
    });
});
