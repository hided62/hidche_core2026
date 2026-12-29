import { createHash } from 'node:crypto';
import { brotliCompressSync, constants } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { applyReadModelDelta } from '@sammo-ts/common';

import {
    buildReadModelDeltaCacheKey,
    createReadModelDelta,
    type ReadModelDeltaCacheStore,
} from '../src/services/readModelDeltaCache.js';

class MemoryStore implements ReadModelDeltaCacheStore {
    readonly values = new Map<string, string>();
    setCalls = 0;

    async get(key: string): Promise<string | null> {
        return this.values.get(key) ?? null;
    }

    async set(key: string, value: string): Promise<string> {
        this.setCalls += 1;
        this.values.set(key, value);
        return 'OK';
    }
}

const largeCommandTable = () => ({
    general: Array.from({ length: 48 }, (_, index) => ({
        key: `command-${index}`,
        name: `명령 ${index}`,
        reqArg: index % 2 === 0,
        possible: true,
        status: 'available',
        inputFields: [{ key: 'amount', label: '수량', type: 'number' }],
    })),
    nation: [],
    inputOptions: {
        cities: Array.from({ length: 20 }, (_, index) => ({ value: index + 1, label: `도시 ${index + 1}` })),
    },
});

describe('createReadModelDelta', () => {
    it('reduces unchanged and one-field updates below one kilobyte', async () => {
        const store = new MemoryStore();
        const initialValue = largeCommandTable();
        const initial = await createReadModelDelta({
            store,
            profile: 'hwe:default',
            viewerId: 'user-1',
            slice: 'command-table',
            value: initialValue,
            forceSnapshot: true,
        });
        expect(initial.kind).toBe('snapshot');
        expect(Buffer.byteLength(JSON.stringify(initial))).toBeGreaterThan(5_000);

        const unchanged = await createReadModelDelta({
            store,
            profile: 'hwe:default',
            viewerId: 'user-1',
            slice: 'command-table',
            value: initialValue,
            knownRevision: initial.revision,
        });
        expect(unchanged.kind).toBe('unchanged');
        expect(Buffer.byteLength(JSON.stringify(unchanged))).toBeLessThan(1_000);
        expect(store.setCalls).toBe(1);

        const nextValue = structuredClone(initialValue);
        const firstCommand = nextValue.general[0];
        if (!firstCommand) throw new Error('command fixture is empty');
        firstCommand.possible = false;
        firstCommand.status = 'blocked';
        const changed = await createReadModelDelta({
            store,
            profile: 'hwe:default',
            viewerId: 'user-1',
            slice: 'command-table',
            value: nextValue,
            knownRevision: initial.revision,
        });
        expect(changed.kind).toBe('patch');
        expect(Buffer.byteLength(JSON.stringify(changed))).toBeLessThan(1_000);
        expect(applyReadModelDelta(initialValue, initial.revision, changed).data).toEqual(nextValue);
    });

    it('retains sorted keys, literal prototype keys and ISO dates across unchanged requests', async () => {
        const request = { store: new MemoryStore(), profile: 'che', viewerId: 'a', slice: 'context' };
        const value = { z: [new Date(0)], ['__proto__']: { label: '유지' }, a: 0 };
        const initial = await createReadModelDelta({ ...request, value });
        expect(initial.kind).toBe('snapshot');
        if (initial.kind !== 'snapshot') throw new Error('missing snapshot');
        expect(Object.getPrototypeOf(initial.data)).toBe(Object.prototype);
        expect(Object.keys(initial.data)).toEqual(Object.keys(value).sort((a, b) => a.localeCompare(b)));
        expect(Object.hasOwn(initial.data, '__proto__')).toBe(true);
        expect(initial.data.z).toEqual([new Date(0).toISOString()]);
        const next = await createReadModelDelta({
            ...request,
            value: { a: 0, ['__proto__']: { label: '유지' }, z: [new Date(0)] },
            knownRevision: initial.revision,
        });
        expect(next).toEqual({ kind: 'unchanged', revision: initial.revision });
    });

    it.each([false, true])(
        'preserves locale ties and changing keys between command rows (nested %s)',
        async (nested) => {
            const rows = [
                { z: 0, é: 1, ['e\u0301']: 2 },
                { z: 3, é: 4, ['e\u0301']: 5 },
                { z: 6, ['e\u0301']: 7, é: 8 },
                { z: 9, ['__proto__']: 10, other: 11 },
                {},
            ];
            const pack = (values: unknown[]) =>
                nested ? values.map((row, id) => [id, null, '장수', true, row]) : values;
            const initial = await createReadModelDelta({
                store: new MemoryStore(),
                profile: 'che',
                viewerId: 'viewer',
                slice: 'commands',
                value: pack(rows),
            });
            if (initial.kind !== 'snapshot') throw new Error('initial snapshot missing');
            const expected = rows.map((row) =>
                Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)))
            );
            const json = JSON.stringify(pack(expected));
            expect(JSON.stringify(initial.data)).toBe(json);
            expect(initial.revision).toBe(createHash('sha256').update(json).digest('base64url').slice(0, 22));
        }
    );

    it('reads compressed and pre-upgrade JSON baselines with the same revision and patch', async () => {
        const store = new MemoryStore();
        const request = { store, profile: 'che', viewerId: 'viewer', slice: 'main-command-table:1' };
        const value = { label: '장수 목록 🐴'.repeat(10_000), turn: 1 };
        const initial = await createReadModelDelta({ ...request, value });
        const json = JSON.stringify(value);
        const revision = createHash('sha256').update(json).digest('base64url').slice(0, 22);
        expect(initial).toEqual({ kind: 'snapshot', revision, data: value });
        const key = buildReadModelDeltaCacheKey(request.profile, request.viewerId, request.slice, revision);
        const stored = store.values.get(key);
        expect(stored).toMatch(/^br1:/u);
        expect(stored?.length).toBeLessThan(Buffer.byteLength(json) / 10);

        const next = { ...request, value: { ...value, turn: 2 }, knownRevision: revision };
        const compressed = await createReadModelDelta(next);
        expect(compressed.kind).toBe('patch');
        expect(applyReadModelDelta(value, revision, compressed).data).toEqual(next.value);
        store.values.set(key, json);
        expect(await createReadModelDelta(next)).toEqual(compressed);
        expect((await createReadModelDelta({ ...next, viewerId: 'another' })).kind).toBe('snapshot');
    });

    it('never patches from corrupt, misaddressed or oversized compressed content', async () => {
        const store = new MemoryStore();
        const request = { store, profile: 'che', viewerId: 'viewer', slice: 'context' };
        const value = { label: 'x'.repeat(1_000), turn: 1 };
        const { revision } = await createReadModelDelta({ ...request, value });
        const key = buildReadModelDeltaCacheKey(request.profile, request.viewerId, request.slice, revision);
        const next = { ...request, value: { ...value, turn: 2 }, knownRevision: revision };
        const wrong = JSON.stringify({ ...value, turn: 100 });
        const oversized = brotliCompressSync(Buffer.alloc(8 * 1024 * 1024 + 1), {
            params: { [constants.BROTLI_PARAM_QUALITY]: 1 },
        });
        for (const bad of [
            wrong,
            'br1:bad',
            'br1:' + brotliCompressSync(wrong).toString('base64'),
            'br1:' + oversized.toString('base64'),
        ]) {
            store.values.set(key, bad);
            expect(await createReadModelDelta(next)).toMatchObject({ kind: 'snapshot', data: next.value });
        }
    });

    it('keeps private baselines in viewer-scoped keys', () => {
        expect(buildReadModelDeltaCacheKey('hwe:default', 'user-1', 'context', 'revision')).not.toBe(
            buildReadModelDeltaCacheKey('hwe:default', 'user-2', 'context', 'revision')
        );
    });

    it('keeps the snapshot fallback when a positional patch is larger', async () => {
        const store = new MemoryStore();
        const initialValue = { values: Array.from({ length: 24 }, () => 'old') };
        const initial = await createReadModelDelta({
            store,
            profile: 'hwe:default',
            viewerId: 'user-1',
            slice: 'context',
            value: initialValue,
            forceSnapshot: true,
        });
        const nextValue = { values: Array.from({ length: 24 }, () => 'new') };

        const changed = await createReadModelDelta({
            store,
            profile: 'hwe:default',
            viewerId: 'user-1',
            slice: 'context',
            value: nextValue,
            knownRevision: initial.revision,
        });

        expect(changed).toMatchObject({ kind: 'snapshot', data: nextValue });
    });

    it('falls back to a snapshot when Redis is unavailable', async () => {
        const store: ReadModelDeltaCacheStore = {
            get: async () => {
                throw new Error('redis unavailable');
            },
            set: async () => {
                throw new Error('redis unavailable');
            },
        };
        const delta = await createReadModelDelta({
            store,
            profile: 'hwe:default',
            viewerId: 'user-1',
            slice: 'context',
            value: { general: { id: 1 } },
            knownRevision: 'old-revision',
        });

        expect(delta).toMatchObject({ kind: 'snapshot', data: { general: { id: 1 } } });
    });
});
