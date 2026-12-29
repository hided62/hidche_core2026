import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { ChangeJournal } from '@sammo-ts/common';

import type { DatabaseClient } from '../src/context.js';
import { readCommandNationGenerals } from '../src/turns/commandGeneralRows.js';
import { loadCommandNationRows, loadCommandTableRows, loadCommandTargetRows } from '../src/turns/commandTargetRows.js';

const fixture = (head: () => Promise<unknown[]> = async () => []) => {
    const city = vi.fn(async (): Promise<{ id: number }[]> => [{ id: 1 }]);
    const nation = vi.fn(async ({ where }: { where: { id: number } }) => ({ id: where.id }));
    const generals = vi.fn(async () => [{ rows: '[]' }]);
    const fallback = vi.fn(async () => [{ id: 9 }]);
    const db = {
        city: { findMany: city },
        nation: { findUnique: nation, findMany: async () => [] },
        general: { findMany: fallback },
        $queryRaw: (query: { sql?: string }) => (query.sql?.includes('read_model_revision') ? head() : generals()),
        diplomacy: { findMany: async () => [] },
        troop: { findMany: async () => [] },
    } as unknown as DatabaseClient;
    const profile = { id: 'che', name: 'che:one', scenario: 'one' };
    return { ctx: { db, profile }, city, nation, generals, fallback };
};

it('reuses completed rows only for the current activation, revision, database and profile', async () => {
    const version = { revision: 7n, activation: '1' };
    const head = vi.fn(async () => [version]);
    const { ctx, city, nation } = fixture(head);
    const other = fixture(head);
    const first = await loadCommandTableRows(ctx, 1);
    const second = await loadCommandTableRows(ctx, 1);
    expect(second.targets).toBe(first.targets);
    expect(second.nation).toBe(first.nation);
    const foreign = await loadCommandTableRows(ctx, 2);
    expect(foreign.targets).toBe(first.targets);
    expect(foreign.nation.nation?.id).toBe(2);
    expect(city).toHaveBeenCalledOnce();
    expect(nation).toHaveBeenCalledTimes(2);
    version.revision++;
    await loadCommandTableRows(ctx, 1);
    version.activation = '2';
    await loadCommandTableRows(ctx, 1);
    await loadCommandTableRows({ ...ctx, profile: { ...ctx.profile, name: 'che:other' } }, 1);
    await loadCommandTableRows(other.ctx, 1);
    expect(head).toHaveBeenCalledTimes(7);
    expect(city).toHaveBeenCalledTimes(4);
    expect(other.city).toHaveBeenCalledOnce();
    expect(nation).toHaveBeenCalledTimes(5);
});

it('joins a running query only with a matching head and isolates its failure from the next revision', async () => {
    let revision = 7n;
    const { ctx, city } = fixture(async () => [{ revision, activation: '1' }]);
    let reject!: (e: Error) => void;
    city.mockReturnValueOnce(
        new Promise((_, fail) => {
            reject = fail;
        })
    );
    const rows = () => loadCommandTableRows(ctx, 1);
    const first = rows();
    await setImmediate();
    const second = rows();
    await setImmediate();
    revision++;
    const fresh = rows();
    await setImmediate();
    expect(city).toHaveBeenCalledOnce();
    const pending = Promise.allSettled([first, second]);
    reject(new Error('old list failed'));
    expect((await pending).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(await rows()).toBe(await fresh);
    expect(city).toHaveBeenCalledTimes(2);
});

it('bypasses the cache for a missing or failed head, uncommitted data and failed reads', async () => {
    const head = vi.fn(async () => [{ revision: 8n, activation: '1' }]);
    const { ctx, city } = fixture(head);
    const rows = () => loadCommandTableRows(ctx, 1);
    await rows();
    await loadCommandTableRows({ ...ctx, changeJournal: new ChangeJournal() }, 1);
    await rows();
    expect(city).toHaveBeenCalledTimes(2);
    head.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('unavailable'));
    await rows();
    await rows();
    city.mockRejectedValueOnce(new Error('offline'));
    await expect(rows()).rejects.toThrow('offline');
    await rows();
    await rows();
    expect(city).toHaveBeenCalledTimes(6);
});

it('uses the original Prisma order for a missing lord killturn or multiple lords', async () => {
    const { ctx, generals, fallback } = fixture();
    const lord = [1, 2, 0, 12, 0, 4];
    for (const list of [[[1, 2, 0, 12, 0, null]], [[1, 2, 0, 12, 0, '']], [lord, [2, 2, 0, 12, 0, 3]]]) {
        generals.mockResolvedValueOnce([{ rows: JSON.stringify(list) }]);
        expect(await readCommandNationGenerals(ctx.db, 2)).toEqual([{ id: 9 }]);
    }
    generals.mockResolvedValueOnce([{ rows: JSON.stringify([lord]) }]);
    expect(await readCommandNationGenerals(ctx.db, 2)).toEqual([
        { id: 1, nationId: 2, troopId: 0, officerLevel: 12, npcState: 0, meta: { killturn: 4 } },
    ]);
    expect(fallback).toHaveBeenCalledTimes(3);
    expect(fallback).toHaveBeenCalledWith({
        where: { nationId: 2 },
        select: { id: true, nationId: true, troopId: true, officerLevel: true, npcState: true, meta: true },
    });
});

it('shares only identical reads, separating DB, profile, nation and mutation scopes', async () => {
    const { ctx, city, nation, generals } = fixture();
    const other = fixture();
    const second = { ...ctx, profile: { ...ctx.profile, name: 'che:two', scenario: 'two' } };
    const input = { ...ctx, changeJournal: new ChangeJournal() };
    await Promise.all([ctx, ctx, other.ctx, second, input, input].map(loadCommandTargetRows));
    expect(city).toHaveBeenCalledTimes(4);
    expect(other.city).toHaveBeenCalledOnce();
    const rows = await Promise.all([1, 1, 2, 0].map((id) => loadCommandNationRows(ctx, id)));
    expect(rows.map((row) => row.nation?.id)).toEqual([1, 1, 2, undefined]);
    expect(rows[3]).toEqual({ nation: null, nationGenerals: null, diplomacy: [], troops: [] });
    expect(nation).toHaveBeenCalledTimes(2);
    expect(generals).toHaveBeenCalledTimes(6);
});

it('starts a fresh read for requests arriving while an earlier SQL query is in flight', async () => {
    const { ctx, city } = fixture();
    let finish!: (rows: { id: number }[]) => void;
    city.mockReturnValueOnce(
        new Promise((resolve) => {
            finish = resolve;
        })
    );
    const first = loadCommandTargetRows(ctx);
    await setImmediate();
    const later = [loadCommandTargetRows(ctx), loadCommandTargetRows(ctx)];
    expect(city).toHaveBeenCalledOnce();
    finish([{ id: 9 }]);
    expect((await first).cities).toEqual([{ id: 9 }]);
    expect((await Promise.all(later)).map((rows) => rows.cities)).toEqual([[{ id: 1 }], [{ id: 1 }]]);
    expect(city).toHaveBeenCalledTimes(2);
    await loadCommandTargetRows(ctx);
    expect(city).toHaveBeenCalledTimes(3);
});

it('does not execute a lazy Prisma read again when a sibling fails', async () => {
    const { ctx, city } = fixture();
    const start = vi.fn((resolve: (rows: never[]) => void) => resolve([]));
    Object.assign(ctx.db.nation, { findMany: () => ({ then: start }) });
    city.mockRejectedValueOnce(new Error('city offline'));
    await expect(loadCommandTargetRows(ctx)).rejects.toThrow('city offline');
    expect(start).toHaveBeenCalledOnce();
});

it('holds the next nation batch until all pending reads settle and keeps the first error', async () => {
    const { ctx, nation, generals } = fixture();
    let fail!: (error: Error) => void;
    const pending = new Promise<never>((_, reject) => {
        fail = reject;
    });
    nation.mockRejectedValueOnce(new Error('nation offline'));
    generals.mockReturnValueOnce(pending);
    const first = expect(loadCommandNationRows(ctx, 1)).rejects.toThrow('nation offline');
    await setImmediate();
    const next = loadCommandNationRows(ctx, 1);
    await setImmediate();
    try {
        expect(nation).toHaveBeenCalledOnce();
        expect(generals).toHaveBeenCalledOnce();
    } finally {
        fail(new Error('later general failure'));
        await first;
    }
    await expect(next).resolves.toMatchObject({ nation: { id: 1 } });
    expect(nation).toHaveBeenCalledTimes(2);
});

it('keeps the next group runnable when the first query fails and bounds fan-out on a large burst', async () => {
    const { ctx, city } = fixture();
    city.mockRejectedValueOnce(new Error('offline'));
    const results = await Promise.allSettled(Array.from({ length: 17 }, () => loadCommandTargetRows(ctx)));
    expect(results.slice(0, 8).every((row) => row.status === 'rejected')).toBe(true);
    expect(results.slice(8).every((row) => row.status === 'fulfilled')).toBe(true);
    expect(city).toHaveBeenCalledTimes(3);
    await expect(loadCommandTargetRows(ctx)).resolves.toMatchObject({ cities: [{ id: 1 }] });
    expect(city).toHaveBeenCalledTimes(4);
});
