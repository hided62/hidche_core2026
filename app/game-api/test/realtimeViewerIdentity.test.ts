import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import type { RealtimeViewerIdentity } from '@sammo-ts/common';
import { createRealtimeViewerLoader } from '../src/realtime/viewerIdentity.js';

const viewer = (id: number): RealtimeViewerIdentity => ({
    generalId: id,
    cityId: id + 1,
    nationId: id + 2,
    canReadDiplomacy: id % 2 === 0,
});

it('batches concurrent viewers by authenticated user and maps unordered rows without crossing profiles', async () => {
    const ids = Array.from({ length: 300 }, (_, i) => String(i));
    const query = vi.fn(
        async (keys: readonly string[]) =>
            new Map(
                [...keys]
                    .reverse()
                    .filter((key) => key !== '0')
                    .map((key) => [key, viewer(Number(key))])
            )
    );
    const load = createRealtimeViewerLoader(query);
    const other = createRealtimeViewerLoader(async () => new Map([['5', viewer(999)]]));
    const results = await Promise.all([...ids.map(load), load('5'), other('5')]);
    expect(query.mock.calls).toEqual([[ids]]);
    expect(results[0]).toEqual({ generalId: null, cityId: null, nationId: null, canReadDiplomacy: false });
    expect(results.slice(1, 300)).toEqual(ids.slice(1).map((key) => viewer(Number(key))));
    expect(results.slice(300)).toEqual([viewer(5), viewer(999)]);
});

it('starts a fresh snapshot after dispatch even if the previous query has not settled', async () => {
    let finish!: (rows: Map<string, RealtimeViewerIdentity>) => void;
    const slow = new Promise<Map<string, RealtimeViewerIdentity>>((resolve) => {
        finish = resolve;
    });
    const query = vi.fn(async () => new Map([['a', viewer(2)]])).mockReturnValueOnce(slow);
    const load = createRealtimeViewerLoader(query);
    const first = load('a');
    await setImmediate();
    expect(await load('a')).toEqual(viewer(2));
    finish(new Map([['a', viewer(1)]]));
    expect(await first).toEqual(viewer(1));
    expect(query).toHaveBeenCalledTimes(2);
});

it('propagates a failed lookup to every waiting connection and allows a fresh reconnect', async () => {
    const query = vi.fn(async () => new Map([['a', viewer(1)]])).mockRejectedValueOnce(new Error('offline'));
    const load = createRealtimeViewerLoader(query);
    const results = await Promise.allSettled([load('a'), load('b')]);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect(await load('a')).toEqual(viewer(1));
});
