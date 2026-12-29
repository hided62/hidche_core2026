import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';

import { applyReadModelDelta } from '@sammo-ts/common';
import type { GameSessionTokenPayload } from '@sammo-ts/common/auth/gameToken';

import type { GameApiContext } from '../src/context.js';
import * as board from '../src/router/board/index.js';
import { dashboardRouter, requiresDashboardProjection } from '../src/router/dashboard/index.js';
import { generalRouter } from '../src/router/general/index.js';
import * as turns from '../src/router/turns/index.js';

const auth: GameSessionTokenPayload = {
    version: 1,
    profile: 'hwe:default',
    issuedAt: '2026-08-11T00:00:00.000Z',
    expiresAt: '2026-08-12T00:00:00.000Z',
    sessionId: 'dashboard-delta-session',
    user: {
        id: 'viewer-1',
        username: 'dashboard-viewer',
        displayName: '대시보드 사용자',
        roles: [],
    },
    sanctions: {},
};

const buildContext = (authenticated: boolean, generalAccessTracking = false) => {
    let generalName = '초기 장수';
    const redisValues = new Map<string, string>();
    const findGeneral = vi.fn(async () => ({
        id: 7,
        name: generalName,
        npcState: 0,
        nationId: 0,
        cityId: 0,
        troopId: 0,
        picture: null,
        imageServer: 0,
        leadership: 70,
        strength: 60,
        intel: 50,
        officerLevel: 0,
        gold: 1_000,
        rice: 2_000,
        crew: 300,
        train: 80,
        atmos: 90,
        injury: 0,
        experience: 100,
        dedication: 200,
        age: 20,
        turnTime: new Date('2026-08-11T00:10:00.000Z'),
        crewTypeId: 0,
        personalCode: 'None',
        specialCode: 'None',
        special2Code: 'None',
        weaponCode: 'None',
        horseCode: 'None',
        bookCode: 'None',
        itemCode: 'None',
        meta: {},
        penalty: {},
    }));
    const findCity = vi.fn(async () => null);
    const findMembership = vi.fn(async (): Promise<{ userId: string; nationId: number } | null> => ({
        userId: auth.user.id,
        nationId: 0,
    }));
    const findNation = vi.fn(async () => null);
    const findWorld = vi.fn(async () => ({
        scenarioCode: 'fixture',
        currentYear: 185,
        currentMonth: 1,
        tickSeconds: 600,
        config: { const: {}, environment: { mapName: 'che', unitSet: 'che' } },
        meta: { lastTurnTime: '2026-08-11T00:00:00.000Z' },
    }));
    const context = {
        auth: authenticated ? auth : null,
        profile: { id: 'hwe', scenario: 'default', name: 'hwe:default' },
        generalAccessTracking,
        redis: {
            get: async (key: string) => redisValues.get(key) ?? null,
            eval: async () => 1,
            set: async (key: string, value: string) => {
                redisValues.set(key, value);
                return 'OK';
            },
        },
        db: {
            general: {
                findFirst: findGeneral,
                findUnique: findMembership,
            },
            rankData: { findMany: async () => [] },
            city: { findUnique: findCity },
            nation: { findUnique: findNation },
            generalAccessLog: { findUnique: async () => null },
            worldState: { findFirst: findWorld },
        },
    } as unknown as GameApiContext;

    return {
        context,
        rename: (name: string) => {
            generalName = name;
        },
        findGeneral,
        findMembership,
        findCity,
        findNation,
        findWorld,
    };
};

const installSourceRevisionState = (
    context: GameApiContext,
    initial: Partial<{
        coverageVersion: number;
        generalRevision: bigint;
        cityRevision: bigint;
        nationRevision: bigint;
        worldRevision: bigint;
    }> = {}
) => {
    let row = {
        generalId: 7,
        cityId: 0,
        nationId: 0,
        coverageVersion: 1,
        activation: '9',
        globalRevision: 1n,
        generalRevision: 1n,
        cityRevision: 0n,
        nationRevision: 0n,
        worldRevision: 1n,
        ...initial,
    };
    const queryRaw = vi.fn(async () => [row]);
    Object.assign(context.db, { $queryRaw: queryRaw });
    return {
        queryRaw,
        update: (next: Partial<typeof row>) => {
            row = { ...row, ...next };
        },
    };
};

const contextOnly = {
    include: { context: true, commandTable: false, boardAccess: false },
};

describe('dashboardRouter.getContextBundleDelta', () => {
    it.each([
        [' season-2 ', 'season-2'],
        [' ', 'hwe:default'],
    ])('provides the initial tab scope for server %j without a second world lookup', async (serverId, expected) => {
        const { context, findWorld } = buildContext(true);
        const world = await findWorld();
        Object.assign(world.meta, { serverId });
        findWorld.mockClear().mockResolvedValue(world);

        const initial = await dashboardRouter.createCaller(context).getContextBundleDelta(contextOnly);
        expect(initial.context).toMatchObject({ kind: 'snapshot', data: { serverId: expected } });
        expect(findWorld).toHaveBeenCalledTimes(1);
        expect(await generalRouter.createCaller(context).me()).not.toHaveProperty('serverId');
    });

    it('does not acknowledge or patch the other command format during a rolling upgrade or rollback', async () => {
        const { context } = buildContext(true);
        installSourceRevisionState(context);
        const caller = dashboardRouter.createCaller(context);
        const include = { context: false, commandTable: true, boardAccess: false };
        const load = vi.spyOn(turns, 'getTurnCommandTable').mockImplementation(async (_, actorId, compact) => ({
            general: [],
            nation: [],
            inputOptions: {
                cities: [],
                nations: [],
                generals: [],
                crewTypes: [],
                armTypes: [],
                nationTypes: [],
                colors: [],
                items: {},
                recruitment: null,
                ...(compact
                    ? {
                          targetRoster: {
                              generals: { actorId, candidates: [] },
                              nations: { relations: [], choices: {} },
                          },
                      }
                    : { generalTargets: {} }),
            },
        }));
        try {
            const legacy = (await caller.getContextBundleDelta({ include })).commandTable!;
            const known = (delta: typeof legacy) => ({
                known: { commandTable: delta.revision },
                knownSource: { commandTable: delta.sourceRevision },
            });
            const upgrade = (
                await caller.getContextBundleDelta({ include, compactCommandTargets: true, ...known(legacy) })
            ).commandTable!;
            expect(upgrade).toMatchObject({
                kind: 'snapshot',
                data: { inputOptions: { targetRoster: { generals: { actorId: 7 } } } },
            });
            expect(upgrade.sourceRevision).not.toBe(legacy.sourceRevision);
            const again = await caller.getContextBundleDelta({
                include,
                compactCommandTargets: true,
                ...known(upgrade),
            });
            expect(again.commandTable).toMatchObject({ kind: 'unchanged', revision: upgrade.revision });
            expect((await caller.getContextBundleDelta({ include, ...known(upgrade) })).commandTable).toEqual(legacy);
            expect(load).toHaveBeenCalledTimes(3);
        } finally {
            load.mockRestore();
        }
    });

    it('classifies revision-only checks separately from PostgreSQL projection rebuilds', () => {
        const sourceRevision = 'S'.repeat(22);
        const sourceState = {
            coverageVersion: 1,
            identity: { generalId: 7, cityId: 0, nationId: 0 },
            sourceRevisions: {
                context: sourceRevision,
                commandTable: 'T'.repeat(22),
                boardAccess: 'B'.repeat(22),
            },
        };

        expect(
            requiresDashboardProjection({
                included: true,
                sourceState,
                slice: 'context',
                knownContent: 'C'.repeat(22),
                knownSource: sourceRevision,
            })
        ).toBe(false);
        expect(
            requiresDashboardProjection({
                included: true,
                sourceState,
                slice: 'context',
                knownContent: 'C'.repeat(22),
                knownSource: 'X'.repeat(22),
            })
        ).toBe(true);
        expect(
            requiresDashboardProjection({
                included: true,
                sourceState,
                slice: 'context',
                knownContent: 'C'.repeat(22),
                knownSource: sourceRevision,
                forceSnapshot: true,
            })
        ).toBe(true);
        expect(
            requiresDashboardProjection({
                included: false,
                sourceState,
                slice: 'context',
            })
        ).toBe(false);
    });

    it('returns a snapshot, unchanged revision, and applicable patch for the authenticated viewer', async () => {
        const fixture = buildContext(true);
        const caller = dashboardRouter.createCaller(fixture.context);

        const initial = await caller.getContextBundleDelta({ ...contextOnly, forceSnapshot: true });
        expect(initial.context?.kind).toBe('snapshot');
        if (!initial.context || initial.context.kind !== 'snapshot') throw new Error('initial snapshot missing');
        if (!initial.context.data) throw new Error('initial general context missing');
        const initialData = initial.context.data;
        const initialRevision = initial.context.revision;

        const unchanged = await caller.getContextBundleDelta({
            ...contextOnly,
            known: { context: initialRevision },
        });
        expect(unchanged.context).toEqual({ kind: 'unchanged', revision: initialRevision });

        fixture.rename('갱신된 장수');
        const changed = await caller.getContextBundleDelta({
            ...contextOnly,
            known: { context: initialRevision },
        });
        expect(changed.context?.kind).toBe('patch');
        if (!changed.context) throw new Error('context delta missing');
        const applied = applyReadModelDelta(initialData, initialRevision, changed.context).data;
        if (!applied) throw new Error('patched general context missing');
        expect(applied.general.name).toBe('갱신된 장수');
        expect(Buffer.byteLength(JSON.stringify(changed))).toBeLessThan(1_000);
    });

    it('rejects anonymous requests before reading dashboard data', async () => {
        const fixture = buildContext(false);
        await expect(
            dashboardRouter.createCaller(fixture.context).getContextBundleDelta(contextOnly)
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });

    it('uses an all-false bundle as a Redis-only access gate without projecting dashboard context', async () => {
        const fixture = buildContext(true, true);
        const queryRaw = vi.fn(async (_query: unknown) => []);
        Object.assign(fixture.context.db, { $queryRaw: queryRaw });
        await expect(
            dashboardRouter.createCaller(fixture.context).getContextBundleDelta({
                include: { context: false, commandTable: false, boardAccess: false },
            })
        ).resolves.toEqual({ context: undefined, commandTable: undefined, boardAccess: undefined });
        expect(fixture.findGeneral).not.toHaveBeenCalled();
        expect(queryRaw).not.toHaveBeenCalled();
    });

    it('returns revision-first unchanged without running the projection loader', async () => {
        const fixture = buildContext(true);
        const source = installSourceRevisionState(fixture.context);
        const caller = dashboardRouter.createCaller(fixture.context);
        const initial = await caller.getContextBundleDelta({ ...contextOnly, forceSnapshot: true });
        if (!initial.context || initial.context.kind !== 'snapshot' || !initial.context.sourceRevision) {
            throw new Error('initial source revision missing');
        }

        fixture.findGeneral.mockClear();
        fixture.findMembership.mockClear();
        fixture.findCity.mockClear();
        fixture.findNation.mockClear();
        fixture.findWorld.mockClear();
        const unchanged = await caller.getContextBundleDelta({
            ...contextOnly,
            known: { context: initial.context.revision },
            knownSource: { context: initial.context.sourceRevision },
        });

        expect(unchanged.context).toEqual({
            kind: 'unchanged',
            revision: initial.context.revision,
            sourceRevision: initial.context.sourceRevision,
        });
        expect(source.queryRaw).toHaveBeenCalledTimes(2);
        expect(fixture.findGeneral).not.toHaveBeenCalled();
        expect(fixture.findMembership).not.toHaveBeenCalled();
        expect(fixture.findCity).not.toHaveBeenCalled();
        expect(fixture.findNation).not.toHaveBeenCalled();
        expect(fixture.findWorld).not.toHaveBeenCalled();
    });

    it.each([true, false])(
        'rebuilds even initially unchanged slices after a move with refresh grant %s',
        async (granted) => {
            const { context, findGeneral, findMembership } = buildContext(true, true);
            const source = installSourceRevisionState(context);
            const caller = dashboardRouter.createCaller(context);
            const include = { context: true, commandTable: false, boardAccess: true };
            const first = await caller.getContextBundleDelta({ include });
            if (!first.boardAccess?.sourceRevision) throw new Error('expected initial board revision');
            const general = await findGeneral();
            const score = vi.fn(async () => 1);
            Object.assign(context.redis, { eval: score });
            Object.assign(context, { realtimeAccessGranted: granted });
            source.queryRaw.mockClear();
            findMembership.mockImplementationOnce(async () => {
                source.update({ nationId: 2, generalRevision: 2n });
                findGeneral.mockResolvedValue({ ...general, nationId: 2, officerLevel: 1 });
                const member = { userId: auth.user.id, nationId: 2 };
                findMembership.mockResolvedValue(member);
                return member;
            });
            const moved = await caller.getContextBundleDelta({
                include,
                known: { boardAccess: first.boardAccess.revision },
                knownSource: { boardAccess: first.boardAccess.sourceRevision },
            });
            expect(moved.context).toMatchObject({ kind: 'snapshot', data: { general: { nationId: 2 } } });
            expect(moved.boardAccess).toMatchObject({ kind: 'snapshot', data: { canMeeting: true } });
            expect(moved.boardAccess?.sourceRevision).not.toBe(first.boardAccess.sourceRevision);
            expect(source.queryRaw).toHaveBeenCalledTimes(2);
            expect(score).toHaveBeenCalledTimes(granted ? 0 : 1);
            const fresh = await caller.getContextBundleDelta({ include, forceSnapshot: true });
            expect(moved.context?.sourceRevision).toBe(fresh.context?.sourceRevision);
            expect(moved.boardAccess?.sourceRevision).toBe(fresh.boardAccess?.sourceRevision);
        }
    );

    it('does not stamp a new membership with the source revision read before queueing', async () => {
        const { context, findGeneral, findMembership } = buildContext(true);
        const source = installSourceRevisionState(context);
        const general = await findGeneral();
        findGeneral.mockResolvedValue({ ...general, nationId: 3 });
        findMembership.mockImplementation(async () => {
            source.update({ nationId: 3 });
            return { userId: auth.user.id, nationId: 3 };
        });
        const caller = dashboardRouter.createCaller(context);
        const moved = await caller.getContextBundleDelta(contextOnly);
        expect(source.queryRaw).toHaveBeenCalledTimes(2);
        expect(moved.context).toMatchObject({ kind: 'snapshot', data: { general: { nationId: 3 } } });
        const fresh = await caller.getContextBundleDelta(contextOnly);
        expect(moved.context?.sourceRevision).toBe(fresh.context?.sourceRevision);
    });

    it.each([
        { member: { userId: 'other', nationId: 0 }, code: 'FORBIDDEN', attempts: 1 },
        { member: null, code: 'NOT_FOUND', attempts: 1 },
        { member: { userId: auth.user.id, nationId: 2 }, code: 'CONFLICT', attempts: 2 },
    ])('fails closed on $code without caching rejected data', async ({ member, code, attempts }) => {
        const { context, findMembership } = buildContext(true);
        const source = installSourceRevisionState(context);
        const save = vi.fn();
        Object.assign(context.redis, { set: save });
        findMembership.mockResolvedValue(member);
        await expect(dashboardRouter.createCaller(context).getContextBundleDelta(contextOnly)).rejects.toMatchObject({
            code,
        });
        expect(source.queryRaw).toHaveBeenCalledTimes(attempts);
        expect(findMembership).toHaveBeenCalledTimes(attempts);
        expect(save).not.toHaveBeenCalled();
    });

    it('bounds rebuilds, skips cancelled work, and allows a matching revision through the queue', async () => {
        const fixture = buildContext(true);
        const { queryRaw } = installSourceRevisionState(fixture.context);
        const caller = dashboardRouter.createCaller(fixture.context);
        const initial = await caller.getContextBundleDelta(contextOnly);
        if (!initial.context?.sourceRevision) throw new Error('initial source revision missing');
        queryRaw.mockClear();

        const row = await fixture.findGeneral();
        let release!: () => void;
        const stalled = new Promise<void>((resolve) => {
            release = resolve;
        });
        let started = 0;
        fixture.findGeneral.mockImplementation(async () => {
            const position = ++started;
            await stalled;
            if (position === 1) throw new Error('offline');
            return row;
        });
        const controller = new AbortController();
        const disconnecting = dashboardRouter.createCaller(fixture.context, { signal: controller.signal });
        const burst = Promise.allSettled([
            ...Array.from({ length: 24 }, () => caller.getContextBundleDelta({ ...contextOnly, forceSnapshot: true })),
            disconnecting.getContextBundleDelta({ ...contextOnly, forceSnapshot: true }),
        ]);
        try {
            await vi.waitFor(() => expect(started).toBe(4));
            expect(queryRaw).toHaveBeenCalledTimes(25);
            controller.abort(new Error('viewer disconnected'));
            const current = await caller.getContextBundleDelta({
                ...contextOnly,
                known: { context: initial.context.revision },
                knownSource: { context: initial.context.sourceRevision },
            });
            expect(current.context?.kind).toBe('unchanged');
            expect(started).toBe(4);
        } finally {
            release();
        }
        const results = await burst;
        expect(results.filter((entry) => entry.status === 'rejected')).toHaveLength(2);
        expect(results.at(-1)).toMatchObject({ status: 'rejected', reason: { message: 'viewer disconnected' } });
        expect(started).toBe(24);
    });

    it('keeps failed bundles in the four slots until command loading and Redis writes finish', async () => {
        const { context } = buildContext(true);
        const { queryRaw } = installSourceRevisionState(context);
        const caller = dashboardRouter.createCaller(context);
        let releaseCommands!: () => void;
        let releaseWrites!: () => void;
        const commands = new Promise<void>((resolve) => {
            releaseCommands = resolve;
        });
        const writes = new Promise<void>((resolve) => {
            releaseWrites = resolve;
        });
        const loadCommands = vi.spyOn(turns, 'getTurnCommandTable').mockImplementation(async () => {
            await commands;
            throw new Error('later command failure');
        });
        const loadBoard = vi.spyOn(board, 'getBoardAccess').mockRejectedValue(new Error('board unavailable'));
        const save = vi.fn(async () => {
            await writes;
            return 'OK';
        });
        Object.assign(context.redis, { set: save });
        const settled = vi.fn();
        const burst = Promise.allSettled(
            Array.from({ length: 12 }, () =>
                caller
                    .getContextBundleDelta({
                        include: { context: true, commandTable: true, boardAccess: true },
                        forceSnapshot: true,
                    })
                    .finally(settled)
            )
        );
        try {
            await setImmediate();
            expect(queryRaw).toHaveBeenCalledTimes(12);
            expect(loadCommands).toHaveBeenCalledTimes(4);
            expect(save).toHaveBeenCalledTimes(4);
            expect(settled).not.toHaveBeenCalled();

            releaseCommands();
            await setImmediate();
            expect(loadCommands).toHaveBeenCalledTimes(4);
            expect(settled).not.toHaveBeenCalled();

            releaseWrites();
            const results = await burst;
            expect(loadCommands).toHaveBeenCalledTimes(12);
            expect(save).toHaveBeenCalledTimes(12);
            for (const result of results) {
                expect(result).toMatchObject({ status: 'rejected', reason: { message: 'board unavailable' } });
            }
        } finally {
            releaseCommands();
            releaseWrites();
            await burst;
            loadCommands.mockRestore();
            loadBoard.mockRestore();
        }
    });

    it('keeps the slot until the world read finishes when ownership is denied', async () => {
        const { context, findWorld } = buildContext(true);
        installSourceRevisionState(context);
        const caller = dashboardRouter.createCaller(context);
        const foreign = vi.fn(async () => ({ id: 7, userId: 'other' }));
        Object.assign(context.db.general, { findUnique: foreign });
        const row = await findWorld();
        let release!: () => void;
        const world = new Promise<typeof row>((resolve) => {
            release = () => resolve(row);
        });
        findWorld.mockClear().mockReturnValue(world);
        const settled = vi.fn();
        const burst = Promise.allSettled(
            Array.from({ length: 5 }, () =>
                caller
                    .getContextBundleDelta({ include: { context: false, commandTable: true, boardAccess: false } })
                    .finally(settled)
            )
        );
        try {
            await setImmediate();
            expect(foreign).toHaveBeenCalledTimes(4);
            expect(findWorld).toHaveBeenCalledTimes(4);
            expect(settled).not.toHaveBeenCalled();
        } finally {
            release();
            await burst;
        }
        for (const result of await burst) {
            expect(result).toMatchObject({ status: 'rejected', reason: { code: 'FORBIDDEN' } });
        }
    });

    it.each(['global', 'nation'])(
        'drains the real command table after a city error with a slow %s list',
        async (scope) => {
            const { context, findWorld } = buildContext(true);
            const { queryRaw } = installSourceRevisionState(context);
            const caller = dashboardRouter.createCaller(context);
            let release!: () => void;
            const held = new Promise<never[]>((resolve) => {
                release = () => resolve([]);
            });
            const owner = vi.fn(async () => ({ id: 7, userId: auth.user.id, nationId: scope === 'nation' ? 1 : 0 }));
            const cities = vi.fn().mockRejectedValue(new Error('city offline'));
            const slow = vi.fn(() => held);
            Object.assign(context.db.city, { findMany: cities });
            Object.assign(context.db.general, { findUnique: owner });
            Object.assign(context.db.nation, { findMany: scope === 'global' ? slow : async () => [] });
            Object.assign(context.db, {
                $queryRaw: (query: { sql?: string }) =>
                    query.sql?.includes('read_model_revision') ? queryRaw() : Promise.resolve([{ rows: '[]' }]),
                diplomacy: { findMany: async () => [] },
                troop: { findMany: slow },
            });
            const settled = vi.fn();
            const burst = Promise.allSettled(
                Array.from({ length: 12 }, () =>
                    caller
                        .getContextBundleDelta({ include: { context: false, commandTable: true, boardAccess: false } })
                        .finally(settled)
                )
            );
            try {
                await setImmediate();
                // 12건의 접근 검사 뒤 실행 자리를 얻은 4건만 목록 revision을 다시 확인한다.
                expect(queryRaw).toHaveBeenCalledTimes(12 + 4);
                expect(owner).toHaveBeenCalledTimes(4);
                expect(findWorld).toHaveBeenCalledTimes(4);
                expect(cities).toHaveBeenCalledOnce();
                expect(slow).toHaveBeenCalledOnce();
                expect(settled).not.toHaveBeenCalled();
            } finally {
                release();
                await burst;
            }
            for (const result of await burst) {
                expect(result).toMatchObject({ status: 'rejected', reason: { message: 'city offline' } });
            }
            expect(owner).toHaveBeenCalledTimes(12);
            expect(cities.mock.calls.length).toBeGreaterThan(1);
        }
    );

    it('drains general context reads after a sibling access log query fails', async () => {
        const { context, findGeneral } = buildContext(true);
        installSourceRevisionState(context);
        const caller = dashboardRouter.createCaller(context);
        let release!: () => void;
        const held = new Promise<never[]>((resolve) => {
            release = () => resolve([]);
        });
        const ranks = vi.fn(() => held);
        Object.assign(context.db.rankData, { findMany: ranks });
        Object.assign(context.db.generalAccessLog, { findUnique: vi.fn().mockRejectedValue(new Error('log offline')) });
        const settled = vi.fn();
        const burst = Promise.allSettled(
            Array.from({ length: 8 }, () => caller.getContextBundleDelta(contextOnly).finally(settled))
        );
        try {
            await setImmediate();
            expect(findGeneral).toHaveBeenCalledTimes(4);
            expect(ranks).toHaveBeenCalledTimes(4);
            expect(settled).not.toHaveBeenCalled();
        } finally {
            release();
            await burst;
        }
        for (const result of await burst) {
            expect(result).toMatchObject({ status: 'rejected', reason: { message: 'log offline' } });
        }
        expect(ranks).toHaveBeenCalledTimes(8);
    });

    it('falls back to full computation while coverage is zero', async () => {
        const fixture = buildContext(true);
        installSourceRevisionState(fixture.context, { coverageVersion: 0 });
        const caller = dashboardRouter.createCaller(fixture.context);
        const initial = await caller.getContextBundleDelta({ ...contextOnly, forceSnapshot: true });
        if (!initial.context || initial.context.kind !== 'snapshot' || !initial.context.sourceRevision) {
            throw new Error('initial source revision missing');
        }

        fixture.findGeneral.mockClear();
        const unchanged = await caller.getContextBundleDelta({
            ...contextOnly,
            known: { context: initial.context.revision },
            knownSource: { context: initial.context.sourceRevision },
        });

        expect(unchanged.context).toMatchObject({ kind: 'unchanged', revision: initial.context.revision });
        expect(fixture.findGeneral).toHaveBeenCalledTimes(1);
    });

    it('advances source revision when source changes but canonical content does not', async () => {
        const fixture = buildContext(true);
        const source = installSourceRevisionState(fixture.context);
        const caller = dashboardRouter.createCaller(fixture.context);
        const initial = await caller.getContextBundleDelta({ ...contextOnly, forceSnapshot: true });
        if (!initial.context || initial.context.kind !== 'snapshot' || !initial.context.sourceRevision) {
            throw new Error('initial source revision missing');
        }

        source.update({ generalRevision: 2n });
        fixture.findGeneral.mockClear();
        const unchanged = await caller.getContextBundleDelta({
            ...contextOnly,
            known: { context: initial.context.revision },
            knownSource: { context: initial.context.sourceRevision },
        });

        expect(unchanged.context).toMatchObject({ kind: 'unchanged', revision: initial.context.revision });
        expect(unchanged.context?.sourceRevision).not.toBe(initial.context.sourceRevision);
        expect(fixture.findGeneral).toHaveBeenCalledTimes(1);
    });

    it('keeps old content-only clients on the existing full-computation path', async () => {
        const fixture = buildContext(true);
        installSourceRevisionState(fixture.context);
        const caller = dashboardRouter.createCaller(fixture.context);
        const initial = await caller.getContextBundleDelta({ ...contextOnly, forceSnapshot: true });
        if (!initial.context || initial.context.kind !== 'snapshot') throw new Error('initial snapshot missing');

        fixture.findGeneral.mockClear();
        const unchanged = await caller.getContextBundleDelta({
            ...contextOnly,
            known: { context: initial.context.revision },
        });

        expect(unchanged.context).toMatchObject({ kind: 'unchanged', revision: initial.context.revision });
        expect(fixture.findGeneral).toHaveBeenCalledTimes(1);
    });

    it('falls back to full computation when the revision-head query fails', async () => {
        const fixture = buildContext(true);
        Object.assign(fixture.context.db, {
            $queryRaw: vi.fn(async () => Promise.reject(new Error('revision table unavailable'))),
        });
        const result = await dashboardRouter.createCaller(fixture.context).getContextBundleDelta({
            ...contextOnly,
            known: { context: 'A'.repeat(22) },
            knownSource: { context: 'B'.repeat(22) },
        });

        expect(result.context?.kind).toBe('snapshot');
        expect(fixture.findGeneral).toHaveBeenCalledTimes(2);
    });
});
