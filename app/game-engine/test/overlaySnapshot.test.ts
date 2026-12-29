import { expect, it, vi } from 'vitest';
import { snapshotWithOverrides } from '../src/turn/overlaySnapshot.js';

it('copies final values once in world order and appends only new keys in command order', () => {
    const base = new Map([
        [4, { id: 4, city: 1 }],
        [2, { id: 2, city: 1 }],
    ]);
    const patches = new Map([
        [7, { id: 7, city: 3 }],
        [4, { id: 4, city: 5 }],
        [1, { id: 1, city: 3 }],
    ]);
    const copy = vi.fn((row: { id: number; city: number }) => ({ ...row }));
    const result = snapshotWithOverrides(base, patches, copy);
    expect(result).toEqual([...new Map([...base, ...patches]).values()]);
    expect(copy).toHaveBeenCalledTimes(4);
    for (const row of result) row.city = 9;
    expect(base.get(2)?.city).toBe(1);
    expect(patches.get(4)?.city).toBe(5);
    expect(patches.get(7)?.city).toBe(3);
    patches.clear();
    const next = snapshotWithOverrides(base, patches, copy);
    expect(next).toEqual([...base.values()]);
    expect(next[0]).not.toBe(base.get(4));
});

it('filters the final overlay values before copying and keeps matches in scan order', () => {
    const base = new Map([
        [4, { id: 4, level: 12 }],
        [2, { id: 2, level: 5 }],
    ]);
    const updates = new Map([
        [8, { id: 8, level: 12 }],
        [4, { id: 4, level: 5 }],
        [2, { id: 2, level: 12 }],
    ]);
    const copy = vi.fn((entry: { id: number; level: number }) => ({ ...entry }));
    const rulers = (entry: { level: number }) => entry.level === 12;
    expect(snapshotWithOverrides(base, updates, copy, rulers)).toEqual([updates.get(2), updates.get(8)]);
    expect(snapshotWithOverrides(base, undefined, copy, rulers)).toEqual([base.get(4)]);
    expect(copy).toHaveBeenCalledTimes(3);
});
