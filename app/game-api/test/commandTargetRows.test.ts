import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { ChangeJournal } from '@sammo-ts/common';

import type { DatabaseClient, GameApiContext } from '../src/context.js';
import { getOwnedCommandSource } from '../src/router/shared/general.js';
import { readCommandNationGenerals } from '../src/turns/commandGeneralRows.js';
import { loadCommandNationRows, loadCommandTableRows, loadCommandTargetRows } from '../src/turns/commandTargetRows.js';

const fixture = (head: () => Promise<object[]> = async () => []) => {
    const city = vi.fn(async (): Promise<{ id: number }[]> => [{ id: 1 }]);
    const nation = vi.fn(async ({ where }: { where: { id: number } }) => ({ id: where.id }));
    const generals = vi.fn(async () => [{ rows: '[]' }]);
    const fallback = vi.fn(async () => [{ id: 9 }]);
    const owner = vi.fn(async () => ({ userId: 'viewer', nationId: 1 }));
    const db = {
        worldState: { findFirst: vi.fn(async () => ({ id: 1 })) },
        city: { findMany: city },
        nation: { findUnique: nation, findMany: async () => [] },
        general: { findMany: fallback, findUnique: owner },
        $queryRaw: (query: { sql?: string }) =>
            query.sql?.includes('read_model_revision')
                ? head().then((rows) => rows.map((row) => ({ id: 1, scenarioCode: 'che', ...row })))
                : generals(),
        diplomacy: { findMany: async () => [] },
        troop: { findMany: async () => [] },
    } as unknown as DatabaseClient;
    const profile = { id: 'che', name: 'che:one', scenario: 'one' };
    const auth = { user: { id: 'viewer' } } as GameApiContext['auth'];
    return { ctx: { db, profile, auth }, city, nation, generals, fallback, owner };
};

const readTable = async (ctx: Pick<GameApiContext, 'db' | 'profile' | 'auth' | 'changeJournal'>) =>
    loadCommandTableRows(ctx, (await getOwnedCommandSource(ctx, 7)).scope);

it('reuses completed rows only for the current activation, revision, database and profile', async () => {
    const version = { actorNationId: 1, revision: 7n, activation: '1' };
    const head = vi.fn(async () => [version]);
    const { ctx, city, nation, owner } = fixture(head);
    const other = fixture(head);
    const first = await readTable(ctx);
    const second = await readTable(ctx);
    expect(second.targets).toBe(first.targets);
    expect(second.nation).toBe(first.nation);
    version.actorNationId = 2;
    const foreign = await readTable(ctx);
    version.actorNationId = 1;
    expect(foreign.targets).toBe(first.targets);
    expect(foreign.nation.nation?.id).toBe(2);
    expect(city).toHaveBeenCalledOnce();
    expect(nation).toHaveBeenCalledTimes(2);
    version.revision++;
    await readTable(ctx);
    version.activation = '2';
    await readTable(ctx);
    await readTable({ ...ctx, profile: { ...ctx.profile, name: 'che:other' } });
    await readTable(other.ctx);
    expect(head).toHaveBeenCalledTimes(7);
    expect(owner).not.toHaveBeenCalled();
    expect(ctx.db.worldState.findFirst).not.toHaveBeenCalled();
    expect(city).toHaveBeenCalledTimes(4);
    expect(other.city).toHaveBeenCalledOnce();
    expect(nation).toHaveBeenCalledTimes(5);
});

it('indexes cities and counts members once per target list, including unaffiliated rows', async () => {
    const { ctx, city, generals } = fixture();
    const cities = [
        { id: 3, nationId: 1 },
        { id: 5, nationId: 0 },
        { id: 6, nationId: 1 },
    ];
    city.mockResolvedValueOnce(cities);
    const rows = [2, 0, 1, 2].map((nationId, id) => [id + 1, '장수', nationId, 3, 0, 1]);
    generals.mockResolvedValueOnce([{ rows: JSON.stringify(rows) }]);
    const targets = await loadCommandTargetRows(ctx);
    expect(targets.generalCountByNation).toEqual(
        new Map([
            [2, 2],
            [0, 1],
            [1, 1],
        ])
    );
    expect(targets.cityCountByNation).toEqual(
        new Map([
            [1, 2],
            [0, 1],
        ])
    );
    expect(targets.cityById.get(5)).toBe(cities[1]);
    const next = await loadCommandTargetRows(ctx);
    expect(next.generalCountByNation.size).toBe(0);
    expect(next.cityById.has(5)).toBe(false);
});

it('checks ownership before reading lists when the combined lookup fails', async () => {
    const head = vi.fn(async () => [{ actorNationId: 1, revision: 1n, activation: '7' }]);
    const { ctx, owner, city } = fixture(head);
    await readTable(ctx);
    head.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce([]);
    owner.mockResolvedValue({ userId: 'other', nationId: 1 });
    await expect(readTable(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(readTable(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(owner).toHaveBeenCalledTimes(2);
    expect(ctx.db.worldState.findFirst).toHaveBeenCalledTimes(2);
    expect(city).toHaveBeenCalledOnce();
});

it('joins a running query only with a matching head and isolates its failure from the next revision', async () => {
    let revision = 7n;
    const { ctx, city } = fixture(async () => [{ actorNationId: 1, revision, activation: '1' }]);
    let reject!: (e: Error) => void;
    city.mockReturnValueOnce(
        new Promise((_, fail) => {
            reject = fail;
        })
    );
    const rows = () => readTable(ctx);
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
    const head = vi.fn(async () => [{ actorNationId: 1, revision: 8n, activation: '1' }]);
    const { ctx, city } = fixture(head);
    const rows = () => readTable(ctx);
    await rows();
    await readTable({ ...ctx, changeJournal: new ChangeJournal() });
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
