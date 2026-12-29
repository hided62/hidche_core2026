import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { ChangeJournal } from '@sammo-ts/common';

import type { DatabaseClient } from '../src/context.js';
import { loadCommandNationRows, loadCommandTargetRows } from '../src/turns/commandTargetRows.js';

const fixture = () => {
    const city = vi.fn(async (): Promise<{ id: number }[]> => [{ id: 1 }]);
    const nation = vi.fn(async ({ where }: { where: { id: number } }) => ({ id: where.id }));
    const generals = vi.fn(async () => []);
    const db = {
        city: { findMany: city },
        nation: { findUnique: nation, findMany: async () => [] },
        general: { findMany: generals },
        diplomacy: { findMany: async () => [] },
        troop: { findMany: async () => [] },
    } as unknown as DatabaseClient;
    const profile = { id: 'che', name: 'che:one', scenario: 'one' };
    return { ctx: { db, profile }, city, nation, generals };
};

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
    Object.assign(ctx.db.general, { findMany: () => ({ then: start }) });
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
