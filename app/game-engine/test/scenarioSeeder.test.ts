import { GameClock, asRecord } from '@sammo-ts/common';
import { createGamePostgresConnector } from '@sammo-ts/infra';
import { describe, expect, test, vi } from 'vitest';
import {
    ActionDefinition as RandomAppointmentAction,
    actionContextBuilder,
    type RandomAppointmentResolveContext,
} from '@sammo-ts/logic/actions/turn/general/che_랜덤임관.js';
import type { ActionContextWorldRef } from '@sammo-ts/logic/actions/turn/actionContext.js';
import { createDatabaseTurnHooks } from '../src/turn/databaseHooks.js';
import { InMemoryTurnWorld } from '../src/turn/inMemoryWorld.js';
import { createMonthlyBoundaryPreHandler } from '../src/turn/monthlyBoundaryPreHandler.js';
import { InMemoryReservedTurnStore } from '../src/turn/reservedTurnStore.js';
import { createReservedTurnHandler } from '../src/turn/reservedTurnHandler.js';
import { buildCommandEnv } from '../src/turn/reservedTurnCommands.js';
import { loadTurnWorldFromDatabase } from '../src/turn/worldLoader.js';
import { resolveDatabaseUrl } from '../src/scenario/databaseUrl.js';
import { loadScenarioDefinitionById } from '../src/scenario/scenarioLoader.js';
import { seedScenarioToDatabase } from '../src/scenario/scenarioSeeder.js';

const scenarioId = 1010;
const schema = process.env.POSTGRES_SCHEMA ?? 'public';
process.env.POSTGRES_SCHEMA = schema;
const databaseUrl = await resolveDatabaseUrl({ schema });

type ScenarioSeederPrismaClient = {
    $queryRawUnsafe(query: string): Promise<unknown>;
    nation: {
        count(): Promise<number>;
    };
    city: {
        count(): Promise<number>;
        findUnique(args: { where: { id: number } }): Promise<{
            population: number;
            agriculture: number;
            commerce: number;
            security: number;
            trust: number;
            defence: number;
            wall: number;
        } | null>;
    };
    general: {
        count(): Promise<number>;
        findFirst(): Promise<{ age: number; startAge: number; meta: unknown } | null>;
    };
    selectPoolEntry: {
        count(): Promise<number>;
        findFirst(args: { orderBy: { id: 'asc' | 'desc' } }): Promise<{ uniqueName: string; info: unknown } | null>;
    };
    diplomacy: {
        count(): Promise<number>;
        findFirst(args: {
            where: { srcNationId: number; destNationId: number };
        }): Promise<{ stateCode: number; term: number } | null>;
    };
    event: {
        count(): Promise<number>;
    };
    worldState: {
        findFirst(): Promise<{
            config: unknown;
            meta: unknown;
            tickSeconds: number;
            currentYear: number;
            currentMonth: number;
            clockWallAnchor: Date | null;
        } | null>;
    };
    gameHistory: {
        findUnique(args: { where: { serverId: string } }): Promise<{ env: unknown } | null>;
        deleteMany(args: { where: { serverId: string } }): Promise<{ count: number }>;
    };
};

const requiredTables = ['world_state', 'nation', 'city', 'general', 'diplomacy', 'troop', 'event'];

// 개장 시각은 서버 벽시계(UTC+9) 2030-01-01 기준으로 적는다.
const serverTime = (hour: number, minute = 0, second = 0, millisecond = 0): Date =>
    new Date(Date.UTC(2030, 0, 1, hour - 9, minute, second, millisecond));

const hasRequiredTables = async (prisma: ScenarioSeederPrismaClient, schemaName: string): Promise<boolean> => {
    for (const table of requiredTables) {
        const result = (await prisma.$queryRawUnsafe(
            `SELECT to_regclass('${schemaName}.${table}')::text as regclass`
        )) as Array<{ regclass: string | null }>;
        if (!Array.isArray(result) || result.length === 0 || result[0]?.regclass === null) {
            return false;
        }
    }
    return true;
};

const canConnectToDatabase = async (url: string): Promise<boolean> => {
    const connector = createGamePostgresConnector({ url });
    try {
        await connector.connect();
        const prisma = connector.prisma as unknown as ScenarioSeederPrismaClient;
        await prisma.$queryRawUnsafe('SELECT 1');
        if (!(await hasRequiredTables(prisma, schema))) {
            return false;
        }
        return true;
    } catch {
        return false;
    } finally {
        await connector.disconnect();
    }
};

const canRun = await canConnectToDatabase(databaseUrl);
const describeDb = describe.runIf(canRun);

describeDb('scenario database seed', () => {
    test.each([2020, 1031])(
        'executes reserved neutral-city sortie only after scenario %i opening boundary',
        async (scenarioId) => {
            await seedScenarioToDatabase({
                scenarioId,
                databaseUrl,
                resetTables: true,
                now: new Date('2030-01-01T00:00:00Z'),
                installOptions: { sync: false, turnTermMinutes: 1 },
            });
            const connector = createGamePostgresConnector({ url: databaseUrl });
            try {
                await connector.connect();
                for (const allowed of [false, true]) {
                    // 매번 DB에서 재로드하여 이전 전투 결과나 생성 당시 객체를 재사용하지 않는다.
                    const loaded = await loadTurnWorldFromDatabase({ databaseUrl });
                    const snapshot = loaded.snapshot;
                    const startYear = snapshot.scenarioMeta!.startYear!;
                    const source = snapshot.cities.find(
                        (city) =>
                            city.nationId > 0 &&
                            snapshot.map.cities.find((entry) => entry.id === city.id)!.connections.length > 0
                    )!;
                    const destId = snapshot.map.cities.find((entry) => entry.id === source.id)!.connections[0]!;
                    const actor = {
                        ...snapshot.generals[0]!,
                        nationId: source.nationId,
                        cityId: source.id,
                        npcState: 0,
                        officerLevel: 1,
                        crew: 10000,
                        rice: 100000,
                        train: 100,
                        atmos: 100,
                        crewTypeId: snapshot.unitSet!.defaultCrewTypeId!,
                        stats: { leadership: 100, strength: 100, intelligence: 100 },
                        meta: { ...snapshot.generals[0]!.meta, killturn: 1000 },
                    };
                    snapshot.generals = [actor];
                    snapshot.cities = snapshot.cities.map((city) =>
                        city.id === destId ? { ...city, nationId: 0, defence: 0, wall: 0, population: 100 } : city
                    );
                    loaded.state.currentYear = startYear + (allowed ? 3 : 2);
                    loaded.state.currentMonth = allowed ? 1 : 12;
                    const store = new InMemoryReservedTurnStore(connector.prisma, {
                        maxGeneralTurns: 30,
                        maxNationTurns: 12,
                    });
                    await store.loadAll();
                    store.setGeneralTurn(actor.id, 0, { action: 'che_출병', args: { destCityId: destId } });
                    let world: InMemoryTurnWorld | null = null;
                    const handler = await createReservedTurnHandler({
                        reservedTurns: store,
                        scenarioConfig: snapshot.scenarioConfig,
                        scenarioMeta: snapshot.scenarioMeta,
                        map: snapshot.map,
                        unitSet: snapshot.unitSet,
                        getWorld: () => world,
                    });
                    world = new InMemoryTurnWorld(loaded.state, snapshot, {
                        schedule: { entries: [{ startMinute: 0, tickMinutes: 1 }] },
                        generalTurnHandler: handler,
                    });
                    world.executeGeneralTurn(actor);
                    const logs = world
                        .peekDirtyState()
                        .logs.map((entry) => entry.text)
                        .join('\n');
                    if (allowed) {
                        expect(logs).not.toContain('초반 제한');
                        expect(world.getCityById(destId)?.nationId).toBe(source.nationId);
                    } else {
                        expect(logs).toContain('초반 제한');
                        expect(world.getCityById(destId)?.nationId).toBe(0);
                    }
                }
            } finally {
                await connector.disconnect();
            }
        }
    );

    test.each([2020, 1031, 915])(
        'persists and reloads scenario %i calendar independently of the raw appearance year',
        async (scenarioId) => {
            const scenario = await loadScenarioDefinitionById(scenarioId);
            const baseYear = scenario.startYear ?? 180;
            for (const sync of [false, true]) {
                await seedScenarioToDatabase({
                    scenarioId,
                    databaseUrl,
                    resetTables: true,
                    now: new Date('2030-01-01T00:03:00Z'),
                    installOptions: { sync, turnTermMinutes: 1, openAt: new Date('2030-01-01T00:03:00Z') },
                });
                const connector = createGamePostgresConnector({ url: databaseUrl });
                try {
                    await connector.connect();
                    const persisted = await connector.prisma.worldState.findFirstOrThrow();
                    const meta = asRecord(persisted.meta);
                    expect(asRecord(meta.scenarioMeta).startYear).toBe(baseYear);
                    expect(persisted.currentYear).toBe(sync ? baseYear - 1 : baseYear);
                    expect(persisted.currentMonth).toBe(sync ? 4 : 1);
                    expect(meta.initYear).toBe(persisted.currentYear);
                    expect(meta.initMonth).toBe(persisted.currentMonth);
                    expect(meta.develcost).toBe(sync ? 18 : 20);
                    const loaded = await loadTurnWorldFromDatabase({ databaseUrl });
                    expect(loaded.snapshot.scenarioMeta?.startYear).toBe(baseYear);
                    expect(loaded.state.currentYear).toBe(persisted.currentYear);
                    if (scenario.startYear === null) {
                        expect(await connector.prisma.general.count()).toBe(
                            scenario.generals.length + scenario.generalsEx.length + scenario.generalsNeutral.length
                        );
                        const general = await connector.prisma.general.findFirstOrThrow();
                        expect(general.age).toBeGreaterThan(0);
                    }
                } finally {
                    await connector.disconnect();
                }
            }
        }
    );

    test.each([
        { fiction: 1, expectedHistorical: false },
        { fiction: 0, expectedHistorical: true },
        { fiction: undefined, expectedHistorical: true },
    ])('reloads installed fiction=$fiction into NPC random appointment', async ({ fiction, expectedHistorical }) => {
        await seedScenarioToDatabase({
            scenarioId: 1031,
            databaseUrl,
            resetTables: true,
            now: new Date('2030-01-01T00:00:00.000Z'),
            installOptions: { fiction },
        });
        const connector = createGamePostgresConnector({ url: databaseUrl });
        try {
            await connector.connect();
            const persisted = await connector.prisma.worldState.findFirstOrThrow();
            expect(asRecord(persisted.config).fiction).toBe(fiction);
            // 설치 설정은 실행 시 우선하되 원본 시나리오 메타를 덮어쓰지 않는다.
            expect(asRecord(asRecord(persisted.meta).scenarioMeta).fiction).toBe(0);

            const loaded = await loadTurnWorldFromDatabase({ databaseUrl });
            expect(loaded.snapshot.scenarioMeta?.fiction).toBe(fiction ?? 0);
            expect(asRecord(asRecord(loaded.state.meta).scenarioMeta).fiction).toBe(0);

            const nations = loaded.snapshot.nations.filter((nation) => nation.id > 0).slice(0, 2);
            expect(nations).toHaveLength(2);
            const sourceActor = loaded.snapshot.generals.find((general) => general.nationId === 0)!;
            expect(sourceActor).toBeDefined();
            const actor = { ...sourceActor, npcState: 2, meta: { ...sourceActor.meta, affinity: 0 } };
            const chiefs = nations.map((nation) => {
                const chief = loaded.snapshot.generals.find(
                    (general) => general.nationId === nation.id && general.officerLevel === 12
                )!;
                expect(chief).toBeDefined();
                return { ...chief, meta: { ...chief.meta, affinity: 75 } };
            });
            const generals = [actor, ...chiefs];
            const worldRef: ActionContextWorldRef = {
                listGenerals: () => generals,
                listNations: () => nations,
                listCities: () => loaded.snapshot.cities,
                listTroops: () => [],
                listDiplomacy: () => [],
                getDiplomacyEntry: () => null,
                getGeneralById: (id) => generals.find((general) => general.id === id) ?? null,
                getNationById: (id) => nations.find((nation) => nation.id === id) ?? null,
                getCityById: (id) => loaded.snapshot.cities.find((city) => city.id === id) ?? null,
                getTroopById: () => null,
            };
            const rng = {
                nextFloat1: vi.fn(() => 0),
                nextBool: () => false,
                nextInt: (min: number) => min,
            };
            const context = actionContextBuilder(
                { general: actor, rng },
                {
                    // 초기 정원 제한이 풀린 후의 두 후보로 두 분기의 결과를 구분한다.
                    world: { ...loaded.state, currentYear: 200 },
                    scenarioConfig: loaded.snapshot.scenarioConfig,
                    scenarioMeta: loaded.snapshot.scenarioMeta,
                    worldRef,
                    actionArgs: {},
                    createGeneralId: () => 0,
                    createNationId: () => 0,
                    seedBase: 'installed-fiction',
                }
            ) as ReturnType<typeof actionContextBuilder> & RandomAppointmentResolveContext;
            expect(context.historicalNpcAffinityMode).toBe(expectedHistorical);
            const action = new RandomAppointmentAction(
                buildCommandEnv(loaded.snapshot.scenarioConfig, loaded.snapshot.unitSet)
            );
            const result = action.resolve({ ...context, addLog: () => {} } as RandomAppointmentResolveContext, {});
            // Ref: 가상은 첫 가중치 구간(U=0), 연의는 누적 상성 75→0인 두 번째 국가.
            const expectedNation = nations[expectedHistorical ? 1 : 0]!;
            expect(result.effects).toContainEqual(
                expect.objectContaining({
                    type: 'general:patch',
                    patch: expect.objectContaining({ nationId: expectedNation.id }),
                })
            );
            expect(rng.nextFloat1).toHaveBeenCalledTimes(expectedHistorical ? 2 : 1);
            // 로딩/판정이 저장된 원본 메타에 쓰기를 발생시키지 않는지도 확인한다.
            const after = await connector.prisma.worldState.findFirstOrThrow();
            expect(after.config).toEqual(persisted.config);
            expect(after.meta).toEqual(persisted.meta);
        } finally {
            await connector.disconnect();
        }
    });

    test('persists and reloads random appointment history across reserved joins and resignations', async () => {
        await seedScenarioToDatabase({
            scenarioId: 1031,
            databaseUrl,
            resetTables: true,
            now: new Date('2030-01-01T00:00:00.000Z'),
            installOptions: { fiction: 1 },
        });
        const connector = createGamePostgresConnector({ url: databaseUrl });
        try {
            await connector.connect();
            const db = connector.prisma;
            const loaded = await loadTurnWorldFromDatabase({ databaseUrl });
            const [visited, unvisited] = loaded.snapshot.nations.filter((nation) => nation.id > 0).slice(0, 2);
            const actor = loaded.snapshot.generals.find((general) => general.nationId === 0);
            if (!visited || !unvisited || !actor) throw new Error('Expected two nations and a neutral general.');
            for (const nation of loaded.snapshot.nations.filter((nation) => nation.id > 0)) {
                const eligible = nation.id === visited.id || nation.id === unvisited.id;
                await db.nation.update({
                    where: { id: nation.id },
                    data: { meta: { ...nation.meta, scout: !eligible, gennum: 1 } },
                });
            }
            const eligibleIds = [visited.id, unvisited.id];
            await db.general.update({
                where: { id: actor.id },
                data: { npcState: 0, meta: { ...actor.meta, killturn: 100, joinedNations: [visited.id] } },
            });

            const executeAndReload = async (action: 'che_랜덤임관' | 'che_하야', waitMonths = 0) => {
                const { state, snapshot } = await loadTurnWorldFromDatabase({ databaseUrl });
                const store = new InMemoryReservedTurnStore(db, { maxGeneralTurns: 30, maxNationTurns: 12 });
                await store.loadAll();
                let world: InMemoryTurnWorld | null = null;
                const handler = await createReservedTurnHandler({
                    reservedTurns: store,
                    scenarioConfig: snapshot.scenarioConfig,
                    scenarioMeta: snapshot.scenarioMeta,
                    map: snapshot.map,
                    unitSet: snapshot.unitSet,
                    getWorld: () => world,
                });
                world = new InMemoryTurnWorld(state, snapshot, {
                    schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
                    generalTurnHandler: handler,
                    calendarHandler: createMonthlyBoundaryPreHandler({
                        getWorld: () => world,
                        startYear: snapshot.scenarioMeta?.startYear ?? state.currentYear,
                        commandEnv: buildCommandEnv(snapshot.scenarioConfig, snapshot.unitSet),
                    }),
                });
                for (let month = 0; month < waitMonths; month++) {
                    const next = new Date(world.getState().lastTurnTime.getTime() + state.tickSeconds * 1000);
                    await world.advanceMonth(next);
                }
                store.setGeneralTurn(actor.id, 0, { action, args: {} });
                world.executeGeneralTurn(world.getGeneralById(actor.id)!);
                const hooks = await createDatabaseTurnHooks(databaseUrl, world, { reservedTurns: store });
                try {
                    await hooks.hooks.flushChanges?.({
                        lastTurnTime: world.getState().lastTurnTime.toISOString(),
                        processedGenerals: 1,
                        processedTurns: 1,
                        durationMs: 0,
                        partial: false,
                    });
                } finally {
                    await hooks.close();
                }
                const reloaded = await loadTurnWorldFromDatabase({ databaseUrl });
                return reloaded.snapshot.generals.find(({ id }) => id === actor.id)!;
            };

            expect(await executeAndReload('che_랜덤임관')).toMatchObject({
                nationId: unvisited.id,
                meta: { joinedNations: eligibleIds },
            });
            expect(await executeAndReload('che_하야')).toMatchObject({
                nationId: 0,
                meta: { joinedNations: eligibleIds, makelimit: 12 },
            });
            const reset = await executeAndReload('che_랜덤임관', 12);
            expect(eligibleIds).toContain(reset.nationId);
            expect(reset.meta.joinedNations).toEqual([reset.nationId]);
            expect(await executeAndReload('che_하야')).toMatchObject({
                nationId: 0,
                meta: { joinedNations: [reset.nationId], makelimit: 12 },
            });
            const otherId = eligibleIds.find((id) => id !== reset.nationId);
            expect(await executeAndReload('che_랜덤임관', 12)).toMatchObject({
                nationId: otherId,
                meta: { joinedNations: [reset.nationId, otherId] },
            });
        } finally {
            await connector.disconnect();
        }
    });

    test.each([
        { sync: true, turnMinutes: 60, hour: 10, month: 10, yearOffset: -1 },
        { sync: true, turnMinutes: 60, hour: 1, month: 1, yearOffset: 0 },
        { sync: true, turnMinutes: 60, hour: 13, month: 1, yearOffset: 0 },
        { sync: false, turnMinutes: 60, hour: 10, month: 1, yearOffset: 0 },
        { sync: true, turnMinutes: 5, hour: 10, month: 7, yearOffset: -1 },
    ])(
        'preserves exact opening and its calendar: $sync / $hour / $turnMinutes',
        async ({ sync, hour, month, yearOffset, turnMinutes }) => {
            const openAt = serverTime(hour, 30, 15, 123);
            const preopenAt = new Date(openAt.getTime() - 90 * 60_000);
            const scenario = await loadScenarioDefinitionById(scenarioId);
            await seedScenarioToDatabase({
                scenarioId,
                databaseUrl,
                resetTables: true,
                now: preopenAt,
                wallNow: preopenAt,
                installOptions: { sync, turnTermMinutes: turnMinutes, preopenAt, openAt },
            });
            const connector = createGamePostgresConnector({ url: databaseUrl });
            try {
                await connector.connect();
                const world = await connector.prisma.worldState.findFirstOrThrow();
                expect(world).toMatchObject({
                    currentYear: (scenario.startYear ?? 0) + yearOffset,
                    currentMonth: month,
                    clockBaseTime: openAt,
                    clockWallAnchor: openAt,
                    clockTick: 0n,
                    lastTurnTick: 0n,
                    clockPhase: 'PREOPEN',
                    meta: {
                        initYear: (scenario.startYear ?? 0) + yearOffset,
                        initMonth: month,
                        scenarioMeta: { startYear: scenario.startYear },
                        // 저장은 UTC instant이고 UTC+9는 화면에서만 적용한다.
                        opentime: openAt.toISOString(),
                        turntime: openAt.toISOString(),
                        lastTurnTime: openAt.toISOString(),
                        preopenAt: preopenAt.toISOString(),
                    },
                });
                const meta = asRecord(world.meta);
                expect(meta.starttime).toBe(meta.calendarStart);
                const clock = new GameClock({
                    baseTime: world.clockBaseTime!,
                    wallAnchor: world.clockWallAnchor!,
                    tick: Number(world.clockTick),
                    mode: 'realtime',
                    phase: 'PREOPEN',
                    turnSeconds: world.tickSeconds,
                });
                expect(clock.nowTick(new Date(openAt.getTime() - 1))).toBeLessThan(0);
                expect(clock.nowTick(openAt)).toBe(0);
                expect(clock.tickToDate(clock.nowTick(preopenAt))).toEqual(preopenAt);
                const afterOpening = new Date(openAt.getTime() + turnMinutes * 60_000);
                expect(clock.tickToDate(clock.nowTick(afterOpening))).toEqual(afterOpening);
                expect(clock.nowTick(afterOpening)).toBe(36_000_000);
                const generals = await connector.prisma.general.findMany({
                    select: { turnTick: true, turnTime: true },
                });
                expect(generals.length).toBeGreaterThan(0);
                for (const general of generals) {
                    expect(general.turnTick).toBeGreaterThanOrEqual(0n);
                    expect(general.turnTime.getTime()).toBeGreaterThanOrEqual(openAt.getTime());
                }
            } finally {
                await connector.disconnect();
            }
        }
    );

    test.each([false, true])(
        'starts immediately without rounding when the opening is absent or late: %s',
        async (late) => {
            const wallNow = serverTime(10, 30, 15, 123);
            await seedScenarioToDatabase({
                scenarioId,
                databaseUrl,
                resetTables: true,
                now: serverTime(1),
                wallNow,
                installOptions: {
                    sync: true,
                    turnTermMinutes: 60,
                    openAt: late ? serverTime(9) : null,
                },
            });
            const connector = createGamePostgresConnector({ url: databaseUrl });
            try {
                await connector.connect();
                await expect(connector.prisma.worldState.findFirstOrThrow()).resolves.toMatchObject({
                    clockBaseTime: wallNow,
                    clockWallAnchor: wallNow,
                    clockPhase: 'RUNNING',
                    clockTick: 0n,
                    currentMonth: 10,
                });
            } finally {
                await connector.disconnect();
            }
        }
    );

    test('persists each blank-land scenario item contract without leaking the shared addon', async () => {
        const readPersistedItemContract = async (targetScenarioId: number) => {
            const { applied } = await seedScenarioToDatabase({
                scenarioId: targetScenarioId,
                databaseUrl,
            });

            const connector = createGamePostgresConnector({ url: databaseUrl });
            await connector.connect();
            try {
                const worldState = await connector.prisma.worldState.findFirstOrThrow();
                const config = worldState.config as Record<string, unknown>;
                const scenarioConst = (config.const ?? {}) as Record<string, unknown>;
                const allItems = (scenarioConst.allItems ?? {}) as Record<string, Record<string, number>>;
                const items = allItems.item ?? {};
                const availableSpecialWar = (scenarioConst.availableSpecialWar ?? []) as string[];

                return {
                    applied,
                    battleTraitItemCount: Object.keys(items).filter((key) => key.startsWith('event_전투특기_')).length,
                    availableSpecialWar,
                    items,
                };
            } finally {
                await connector.disconnect();
            }
        };

        const ordinaryBlank = await readPersistedItemContract(0);
        const legacySecretBlank = await readPersistedItemContract(902);

        expect(ordinaryBlank).toMatchObject({
            applied: true,
            battleTraitItemCount: 0,
            availableSpecialWar: [],
        });
        expect(legacySecretBlank.applied).toBe(true);
        expect(legacySecretBlank.battleTraitItemCount).toBe(19);
        expect(legacySecretBlank.availableSpecialWar).toHaveLength(19);
        expect(legacySecretBlank.items).not.toHaveProperty('event_전투특기_견고');
        expect(legacySecretBlank.availableSpecialWar).not.toContain('che_견고');
    });

    test('snapshots the complete opening inheritance balance before game activity', async () => {
        const serverId = 'scenario-seeder-inheritance-baseline';
        const userId = 'scenario-seeder-inheritance-user';
        const connector = createGamePostgresConnector({ url: databaseUrl });
        await connector.connect();
        try {
            await connector.prisma.gameInheritanceBaseline.deleteMany({ where: { serverId } });
            await connector.prisma.gameHistory.deleteMany({ where: { serverId } });
            await connector.prisma.inheritancePoint.deleteMany({ where: { userId } });
            await connector.prisma.inheritancePoint.createMany({
                data: [
                    { userId, key: 'previous', value: 10_000 },
                    { userId, key: 'lived_month', value: 351.9 },
                ],
            });

            await seedScenarioToDatabase({
                scenarioId: 903,
                databaseUrl,
                installOptions: { serverId },
            });

            await expect(
                connector.prisma.gameInheritanceBaseline.findUniqueOrThrow({
                    where: { serverId_userId: { serverId, userId } },
                })
            ).resolves.toMatchObject({ openingPoint: 10_351, source: 'OPENING' });
        } finally {
            await connector.prisma.gameInheritanceBaseline.deleteMany({ where: { serverId } });
            await connector.prisma.gameHistory.deleteMany({ where: { serverId } });
            await connector.prisma.inheritancePoint.deleteMany({ where: { userId } });
            await connector.disconnect();
        }
    });

    test('adds the configured first game index without counting cancelled or unfinished games', async () => {
        const marker = `scenario-seeder-game-index-${Date.now()}`;
        const connector = createGamePostgresConnector({ url: databaseUrl });
        await connector.connect();
        try {
            const completedBefore = await connector.prisma.gameHistory.count({ where: { status: 'COMPLETED' } });
            expect(completedBefore).toBe(0);

            await seedScenarioToDatabase({
                scenarioId: 1010,
                databaseUrl,
                installOptions: { serverId: `${marker}-zero`, firstGameIdx: 0 },
            });
            const zeroWorldState = await connector.prisma.worldState.findFirstOrThrow();
            expect(zeroWorldState.meta).toMatchObject({ firstGameIdx: 0, gameIdx: 0 });
            const zeroBasedHistory = await connector.prisma.gameHistory.findUniqueOrThrow({
                where: { serverId: `${marker}-zero` },
            });
            expect(zeroBasedHistory).toMatchObject({ status: 'OPEN' });
            expect(zeroBasedHistory.env).toMatchObject({ meta: { firstGameIdx: 0, gameIdx: 0 } });
            await connector.prisma.gameHistory.update({
                where: { serverId: `${marker}-zero` },
                data: { status: 'COMPLETED' },
            });

            await connector.prisma.gameHistory.createMany({
                data: [
                    {
                        serverId: `${marker}-abandoned`,
                        date: new Date('2026-08-02T00:00:00.000Z'),
                        season: 1,
                        scenario: 1010,
                        scenarioName: '취소 fixture',
                        status: 'ABANDONED',
                    },
                    {
                        serverId: `${marker}-open`,
                        date: new Date('2026-08-03T00:00:00.000Z'),
                        season: 1,
                        scenario: 1010,
                        scenarioName: '미완료 fixture',
                        status: 'OPEN',
                    },
                ],
            });

            await seedScenarioToDatabase({
                scenarioId: 1010,
                databaseUrl,
                installOptions: { serverId: `${marker}-one`, firstGameIdx: 0 },
            });

            const worldState = await connector.prisma.worldState.findFirstOrThrow();
            expect(worldState.meta).toMatchObject({ firstGameIdx: 0, gameIdx: completedBefore + 1 });
            const oneBasedHistory = await connector.prisma.gameHistory.findUniqueOrThrow({
                where: { serverId: `${marker}-one` },
            });
            expect(oneBasedHistory).toMatchObject({ status: 'OPEN' });
            expect(oneBasedHistory.env).toMatchObject({
                meta: { firstGameIdx: 0, gameIdx: completedBefore + 1 },
            });

            await seedScenarioToDatabase({
                scenarioId: 1010,
                databaseUrl,
                installOptions: { serverId: `${marker}-default` },
            });
            const defaultWorldState = await connector.prisma.worldState.findFirstOrThrow();
            expect(defaultWorldState.meta).toMatchObject({ firstGameIdx: 1, gameIdx: completedBefore + 2 });
        } finally {
            await connector.prisma.gameHistory.deleteMany({ where: { serverId: { startsWith: marker } } });
            await connector.disconnect();
        }
    });

    test('writes scenario data into tables', async () => {
        const { seed } = await seedScenarioToDatabase({
            scenarioId,
            databaseUrl,
        });

        const connector = createGamePostgresConnector({ url: databaseUrl });
        await connector.connect();
        try {
            const prisma = connector.prisma as unknown as ScenarioSeederPrismaClient;
            const worldState = await prisma.worldState.findFirst();
            const [nationCount, cityCount, generalCount, diplomacyCount, eventCount] = await Promise.all([
                prisma.nation.count(),
                prisma.city.count(),
                prisma.general.count(),
                prisma.diplomacy.count(),
                prisma.event.count(),
            ]);

            expect(nationCount).toBe(seed.nations.length);
            const seededRuler = seed.generals.find((general) => general.officerLevel === 12 && general.nationId > 0);
            expect(seededRuler).toBeDefined();
            expect(
                (await connector.prisma.nation.findUnique({ where: { id: seededRuler!.nationId } }))?.chiefGeneralId
            ).toBe(seededRuler!.id);
            expect(cityCount).toBe(seed.cities.length);
            expect(generalCount).toBe(seed.generals.length);
            expect(diplomacyCount).toBe(seed.nations.length * Math.max(0, seed.nations.length - 1));
            expect(eventCount).toBe(seed.events.length);
            expect(worldState?.config).toMatchObject({ tournamentTrig: true });
            expect(generalCount).toBeGreaterThan(0);
            const seededGeneral = await prisma.general.findFirst();
            expect(seededGeneral?.startAge).toBe(20);
            expect(seededGeneral?.meta).toEqual(
                expect.objectContaining({
                    specage: expect.any(Number),
                    specage2: expect.any(Number),
                })
            );

            const freeCity = seed.cities.find((city) => city.nationId === 0);
            const occupiedCity = seed.cities.find((city) => city.nationId !== 0);
            expect(freeCity).toMatchObject({
                population: freeCity ? Math.round(freeCity.populationMax * 0.7) : undefined,
                agriculture: freeCity ? Math.round(freeCity.agricultureMax * 0.7) : undefined,
                commerce: freeCity ? Math.round(freeCity.commerceMax * 0.7) : undefined,
                security: freeCity ? Math.round(freeCity.securityMax * 0.7) : undefined,
                trust: 80,
            });
            expect(occupiedCity).toMatchObject({
                population: occupiedCity ? Math.round(occupiedCity.populationMax * 0.7) : undefined,
                defence: occupiedCity ? Math.round(occupiedCity.defenceMax * 0.7) : undefined,
                wall: occupiedCity ? Math.round(occupiedCity.wallMax * 0.7) : undefined,
                trust: 80,
            });
            for (const city of [freeCity, occupiedCity]) {
                expect(city).toBeDefined();
                if (!city) {
                    continue;
                }
                expect(await prisma.city.findUnique({ where: { id: city.id } })).toMatchObject({
                    population: city.population,
                    agriculture: city.agriculture,
                    commerce: city.commerce,
                    security: city.security,
                    trust: city.trust,
                    defence: city.defence,
                    wall: city.wall,
                });
            }

            if (seed.diplomacy.length > 0) {
                const sample = seed.diplomacy[0];
                const row = await prisma.diplomacy.findFirst({
                    where: {
                        srcNationId: sample.fromNationId,
                        destNationId: sample.toNationId,
                    },
                });
                expect(row).not.toBeNull();
                if (row) {
                    expect(row.stateCode).toBe(sample.state);
                    expect(row.term).toBe(sample.durationMonths);
                }
                const reverse = await prisma.diplomacy.findFirst({
                    where: {
                        srcNationId: sample.toNationId,
                        destNationId: sample.fromNationId,
                    },
                });
                expect(reverse).not.toBeNull();
                if (reverse) {
                    expect(reverse.stateCode).toBe(sample.state);
                    expect(reverse.term).toBe(sample.durationMonths);
                }
            }
        } finally {
            await connector.disconnect();
        }
    });

    test('applies install options to world state', async () => {
        const scenario = await loadScenarioDefinitionById(scenarioId);
        const { seed } = await seedScenarioToDatabase({
            scenarioId,
            databaseUrl,
            now: new Date('2030-01-01T00:00:00Z'),
            installOptions: {
                turnTermMinutes: 3,
                sync: false,
                fiction: 1,
                extend: false,
                blockGeneralCreate: 2,
                npcMode: 0,
                showImgLevel: 3,
                tournamentTrig: false,
                joinMode: 'full',
                autorunUser: {
                    limitMinutes: 60,
                    options: {
                        develop: true,
                    },
                },
                preopenAt: new Date('2030-01-01T01:00:00Z'),
                openAt: new Date('2030-01-01T02:00:00Z'),
                serverName: '훼',
            },
        });

        // Future-born entries are converted to delayed events, so the raw
        // scenario array length is not the installed general count.
        expect(seed.generals.length).toBeGreaterThan(0);
        expect(seed.generals.length).toBeLessThan(
            scenario.generals.length + scenario.generalsNeutral.length + scenario.generalsEx.length
        );

        const connector = createGamePostgresConnector({ url: databaseUrl });
        await connector.connect();
        try {
            const prisma = connector.prisma as unknown as ScenarioSeederPrismaClient;
            const worldState = await prisma.worldState.findFirst();
            expect(worldState).not.toBeNull();
            if (!worldState) {
                return;
            }
            expect(worldState.tickSeconds).toBe(180);
            expect(worldState.currentMonth).toBe(1);
            expect(worldState.clockWallAnchor).toEqual(new Date('2030-01-01T02:00:00.000Z'));

            const config = (worldState.config ?? {}) as Record<string, unknown>;
            expect(config.extendedGeneral).toBe(false);
            expect(config.joinMode).toBe('full');
            expect(config.tournamentTrig).toBe(false);

            const meta = (worldState.meta ?? {}) as Record<string, unknown>;
            expect(meta.develcost).toBe(
                (worldState.currentYear - (scenario.startYear ?? worldState.currentYear) + 10) * 2
            );
            expect(meta.killturn).toBe(1600);
            expect(meta.serverName).toBe('훼');
            const autorun = (meta.autorun_user ?? {}) as Record<string, unknown>;
            const autorunOptions = (autorun.options ?? {}) as Record<string, unknown>;
            expect(autorunOptions.develop).toBe(true);
        } finally {
            await connector.disconnect();
        }
    });

    test.each([false, true])('Bichaek retries a failed flush once (prepaid attack %s)', async (prepaid) => {
        const initialEnergy = prepaid ? 47 : 95;
        await seedScenarioToDatabase({
            scenarioId: 917,
            databaseUrl,
            resetTables: true,
            now: new Date('2030-01-01T00:00:00.000Z'),
            installOptions: { season: 5 },
        });
        const connector = createGamePostgresConnector({ url: databaseUrl });
        try {
            await connector.connect();
            const db = connector.prisma;
            const seeded = await loadTurnWorldFromDatabase({ databaseUrl });
            expect(seeded.snapshot.scenarioMeta?.title).toBe('【공백지】 비책');
            expect(seeded.snapshot.scenarioConfig.const.personalStrategy).toMatchObject({
                enabled: true,
                capacity: 200,
                cost: 48,
            });
            const source = seeded.snapshot.map.cities.find((city) => city.connections.length > 0)!;
            const target = source.connections[0]!;
            await db.worldState.update({ where: { id: seeded.state.id }, data: { currentYear: 190, currentMonth: 1 } });
            for (const id of [1, 2]) {
                const cityId = id === 1 ? source.id : target;
                await db.nation.create({
                    data: {
                        id,
                        name: `전략국${id}`,
                        color: '#123456',
                        level: 1,
                        capitalCityId: cityId,
                        gold: 100000,
                        rice: 100000,
                    },
                });
                await db.city.update({
                    where: { id: cityId },
                    data: { nationId: id, supplyState: 1, agriculture: 100, agricultureMax: 1000 },
                });
                await db.general.create({
                    data: {
                        id,
                        name: `장수${id}`,
                        nationId: id,
                        cityId,
                        officerLevel: 1,
                        leadership: 100,
                        strength: 100,
                        intel: 100,
                        crew: 10000,
                        crewTypeId: seeded.snapshot.unitSet!.defaultCrewTypeId!,
                        train: 100,
                        atmos: 100,
                        gold: 100000,
                        rice: 100000,
                        turnTime: seeded.state.lastTurnTime,
                        meta: {
                            killturn: 100,
                            defence_train: 0,
                            personalStrategy: {
                                energy: id === 1 ? initialEnergy : 48,
                                attackTurns: id === 2 ? 4 : prepaid ? 1 : 0,
                                guardTurns: 0,
                                lastMonth: -1,
                            },
                        },
                    },
                });
                await db.diplomacy.create({ data: { srcNationId: id, destNationId: 3 - id, stateCode: 0, term: 10 } });
            }
            // 전쟁에 참여하지 않는 지장이 휴식을 예약했다. 자율행동의 개발 후보는 농지만 남긴다.
            const farm = seeded.snapshot.map.cities.find((city) => city.id !== source.id && city.id !== target)!;
            await db.nation.create({
                data: {
                    id: 3,
                    name: '농업국',
                    color: '#345678',
                    level: 1,
                    capitalCityId: farm.id,
                    gold: 100000,
                    rice: 100000,
                    tech: 99999,
                },
            });
            await db.city.update({
                where: { id: farm.id },
                data: {
                    nationId: 3,
                    supplyState: 1,
                    agriculture: 100,
                    agricultureMax: 1000,
                    commerce: 1000,
                    commerceMax: 1000,
                },
            });
            await db.general.create({
                data: {
                    id: 3,
                    name: '자율장수',
                    nationId: 3,
                    cityId: farm.id,
                    officerLevel: 1,
                    leadership: 20,
                    strength: 20,
                    intel: 80,
                    gold: 20000,
                    rice: 20000,
                    turnTime: seeded.state.lastTurnTime,
                    meta: {
                        killturn: 100,
                        autorun_limit: 9999,
                        personalStrategy: {
                            energy: prepaid ? 196 : 44,
                            guardTurns: 0,
                            attackTurns: prepaid ? 1 : 0,
                            lastMonth: -1,
                        },
                    },
                },
            });
            await db.generalTurn.createMany({
                data: [
                    {
                        generalId: 1,
                        turnIdx: 0,
                        actionCode: 'che_출병',
                        arg: { destCityId: target },
                        personalStrategy: prepaid ? null : 'attack',
                    },
                    { generalId: 1, turnIdx: 1, actionCode: 'che_농지개간', arg: {}, personalStrategy: 'domestic' },
                    { generalId: 2, turnIdx: 0, actionCode: '휴식', arg: {}, personalStrategy: 'guard' },
                    { generalId: 3, turnIdx: 0, actionCode: '휴식', arg: {}, personalStrategy: 'domestic' },
                ],
            });
            const { state, snapshot } = await loadTurnWorldFromDatabase({ databaseUrl });
            state.meta = { ...state.meta, autorun_user: { options: { develop: true } } };
            const leaseOwner = 'test-che5';
            const store = new InMemoryReservedTurnStore(db, {
                maxGeneralTurns: 30,
                maxNationTurns: 12,
                leaseOwner,
                leaseDurationMs: 60000,
            });
            await store.loadAll();
            let world: InMemoryTurnWorld | null = null;
            const handler = await createReservedTurnHandler({
                reservedTurns: store,
                scenarioConfig: snapshot.scenarioConfig,
                scenarioMeta: snapshot.scenarioMeta,
                map: snapshot.map,
                unitSet: snapshot.unitSet,
                getWorld: () => world,
            });
            world = new InMemoryTurnWorld(state, snapshot, {
                schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
                generalTurnHandler: handler,
                calendarHandler: createMonthlyBoundaryPreHandler({
                    getWorld: () => world,
                    startYear: 180,
                    commandEnv: buildCommandEnv(snapshot.scenarioConfig, snapshot.unitSet),
                }),
            });
            await world.advanceMonth(new Date(state.lastTurnTime.getTime() + state.tickSeconds * 1000));
            expect(world.getGeneralById(1)?.meta.personalStrategy).toMatchObject({
                energy: initialEnergy + 1,
                lastMonth: 2280,
            });
            await store.prepareTurnsForExecution(2);
            world.executeGeneralTurn(world.getGeneralById(2)!);
            expect(world.getGeneralById(2)?.meta.personalStrategy).toMatchObject({ energy: 1, guardTurns: 3 });
            await store.prepareTurnsForExecution(1);
            world.executeGeneralTurn(world.getGeneralById(1)!);
            await store.prepareTurnsForExecution(3);
            world.executeGeneralTurn(world.getGeneralById(3)!);
            const logs = world.peekDirtyState().logs.map((log) => log.text);
            const activations = logs.filter((text) => text.includes('」 발동'));
            expect(activations).toEqual([
                expect.stringMatching(/비책 「응전」 발동$/),
                ...(prepaid ? [] : [expect.stringMatching(/비책 「맹공」 발동$/)]),
                expect.stringMatching(/비책 「독려」 발동$/),
            ]);
            const farmAfter = world.getCityById(farm.id)!.agriculture;
            expect(farmAfter).toBeGreaterThan(100);
            expect(world.getGeneralById(3)?.meta.personalStrategy).toMatchObject({
                energy: prepaid ? 200 : 0,
                attackTurns: 0,
            });
            expect(logs.filter((text) => text.includes('비책 「응전」 소진'))).toEqual([
                expect.stringContaining('이번 방어전 받는 피해 −20% · 주는 피해 +20%'),
            ]);
            expect(world.getGeneralById(1)?.meta.personalStrategy).toMatchObject({ energy: 48 });
            expect(world.getGeneralById(2)?.meta.personalStrategy).toMatchObject({
                energy: 1,
                attackTurns: 3,
                guardTurns: 0,
            });
            const hooks = await createDatabaseTurnHooks(databaseUrl, world, { reservedTurns: store });
            const flush = () =>
                hooks.hooks.flushChanges?.({
                    lastTurnTime: state.lastTurnTime.toISOString(),
                    processedGenerals: 3,
                    processedTurns: 3,
                    durationMs: 0,
                    partial: false,
                });
            try {
                const where = { generalId: 1 };
                const original = await db.generalTurnRevision.findUniqueOrThrow({ where });
                await db.generalTurnRevision.update({
                    where,
                    data: { leaseOwner: 'other', leaseExpiresAt: new Date(Date.now() + 60000) },
                });
                await expect(flush()).rejects.toThrow(/lease conflict/i);
                expect(await db.logEntry.count({ where: { text: { contains: '비책 「' } } })).toBe(0);
                expect((await db.city.findUniqueOrThrow({ where: { id: farm.id } })).agriculture).toBe(100);
                expect((await db.general.findUniqueOrThrow({ where: { id: 3 } })).meta).toMatchObject({
                    personalStrategy: { energy: prepaid ? 196 : 44, attackTurns: prepaid ? 1 : 0 },
                });
                expect(await db.generalTurn.findFirst({ where: { generalId: 3, turnIdx: 0 } })).toMatchObject({
                    actionCode: '휴식',
                    personalStrategy: 'domestic',
                });
                expect((await db.general.findUniqueOrThrow({ where: { id: 1 } })).meta).toMatchObject({
                    personalStrategy: { energy: initialEnergy, attackTurns: prepaid ? 1 : 0 },
                });
                expect(
                    (await db.generalTurn.findFirstOrThrow({ where: { generalId: 1, turnIdx: 0 } })).personalStrategy
                ).toBe(prepaid ? null : 'attack');
                await db.generalTurnRevision.update({
                    where,
                    data: { leaseOwner: original.leaseOwner, leaseExpiresAt: original.leaseExpiresAt },
                });
                await flush();
            } finally {
                await hooks.close();
            }
            const reloaded = await loadTurnWorldFromDatabase({ databaseUrl });
            expect(reloaded.snapshot.generals.find((row) => row.id === 1)?.meta.personalStrategy).toMatchObject({
                energy: 48,
                attackTurns: 0,
                lastMonth: 2280,
            });
            expect(reloaded.snapshot.generals.find((row) => row.id === 2)?.meta.personalStrategy).toMatchObject({
                energy: 1,
                attackTurns: 3,
                guardTurns: 0,
            });
            await store.loadAll();
            expect(store.getGeneralTurn(1, 0)).toMatchObject({ action: 'che_농지개간', personalStrategy: 'domestic' });
            expect(store.getGeneralTurn(1, 29)).toEqual({ action: '휴식', args: {} });
            expect(await db.logEntry.count({ where: { text: { contains: '비책 「맹공」 발동' } } })).toBe(
                prepaid ? 0 : 1
            );
            expect(await db.logEntry.count({ where: { text: { contains: '비책 「맹공」 소진' } } })).toBe(
                prepaid ? 1 : 0
            );
            expect(await db.logEntry.count({ where: { text: { contains: '비책 「독려」 발동' } } })).toBe(1);
            // 화면은 id 역순(최신순)으로 보여 준다. 저장한 뒤에도 발동 줄의 id가 명령 결과보다 작아야 한다.
            for (const [generalId, activation, result] of [
                [1, '비책 「맹공」 발동', '진격</>합니다.'],
                [2, '비책 「응전」 발동', '아무것도 실행하지 않았습니다.'],
                [3, '비책 「독려」 발동', '농지 개간을 <S>성공</>'],
            ] as const) {
                if (generalId === 1 && prepaid) continue;
                const rows = await db.logEntry.findMany({
                    where: { generalId, scope: 'GENERAL', category: 'ACTION' },
                    orderBy: { id: 'asc' },
                    select: { text: true },
                });
                const activatedAt = rows.findIndex((row) => row.text.includes(activation));
                expect(activatedAt, activation).toBeGreaterThanOrEqual(0);
                expect(rows.findIndex((row) => row.text.includes(result))).toBeGreaterThan(activatedAt);
            }
            expect(
                await db.logEntry.count({
                    where: {
                        generalId: 3,
                        text: { contains: `농지 개간을 <S>성공</>하여 <C>${farmAfter - 100}</> 상승` },
                    },
                })
            ).toBe(1);
            expect(reloaded.snapshot.generals.find((row) => row.id === 3)?.meta.personalStrategy).toMatchObject({
                energy: prepaid ? 200 : 0,
                attackTurns: 0,
            });
            expect(
                await db.logEntry.count({
                    where: { generalId: 3, text: { contains: '비책 「맹공」 만료 · 기력 48 환급' } },
                })
            ).toBe(prepaid ? 1 : 0);
            expect(reloaded.snapshot.cities.find((row) => row.id === farm.id)?.agriculture).toBe(farmAfter);
            expect(store.getGeneralTurn(3, 0)).toEqual({ action: '휴식', args: {} });
        } finally {
            await connector.disconnect();
        }
    });

    test('persists a tracked scenario effect in the world configuration', async () => {
        await seedScenarioToDatabase({
            scenarioId: 906,
            databaseUrl,
        });

        const connector = createGamePostgresConnector({ url: databaseUrl });
        await connector.connect();
        try {
            const prisma = connector.prisma as unknown as ScenarioSeederPrismaClient;
            const worldState = await prisma.worldState.findFirst();
            const config = (worldState?.config ?? {}) as Record<string, unknown>;
            const environment = (config.environment ?? {}) as Record<string, unknown>;
            expect(environment.scenarioEffect).toBe('event_StrongAttacker');
        } finally {
            await connector.disconnect();
        }
    });

    test('seeds the exact scenario 903 UnderS30 selection pool', async () => {
        await seedScenarioToDatabase({
            scenarioId: 903,
            databaseUrl,
        });

        const connector = createGamePostgresConnector({ url: databaseUrl });
        await connector.connect();
        try {
            const prisma = connector.prisma as unknown as ScenarioSeederPrismaClient;
            expect(await prisma.selectPoolEntry.count()).toBe(1844);
            expect(await prisma.selectPoolEntry.findFirst({ orderBy: { id: 'asc' } })).toMatchObject({
                uniqueName: '⑨탈곡기',
                info: {
                    generalName: '⑨탈곡기',
                    specialDomestic: 'che_event_징병',
                },
            });
            expect(await prisma.selectPoolEntry.findFirst({ orderBy: { id: 'desc' } })).toMatchObject({
                uniqueName: '④야부키 나코',
            });
        } finally {
            await connector.disconnect();
        }
    });

    test('clears general lifecycle rows before reusing general ids on reseed', async () => {
        await seedScenarioToDatabase({
            scenarioId: 903,
            databaseUrl,
        });

        const connector = createGamePostgresConnector({ url: databaseUrl });
        await connector.connect();
        try {
            const prisma = connector.prisma;
            const generalId = 990_903;
            const createSelectedGeneral = async (): Promise<void> => {
                await prisma.general.create({
                    data: {
                        id: generalId,
                        userId: 'scenario-reseed-user',
                        name: '재설치선택장수',
                        turnTime: new Date('2026-07-30T12:00:00.000Z'),
                    },
                });
            };
            const createLifecycleRows = async (): Promise<void> => {
                await prisma.generalTurn.create({
                    data: {
                        generalId,
                        turnIdx: 0,
                        actionCode: '휴식',
                    },
                });
                await prisma.generalTurnRevision.create({
                    data: {
                        generalId,
                        revision: 7,
                    },
                });
                await prisma.rankData.create({
                    data: {
                        nationId: 0,
                        generalId,
                        type: 'experience',
                        value: 123,
                    },
                });
                await prisma.generalAccessLog.create({
                    data: {
                        generalId,
                        userId: 'scenario-reseed-user',
                    },
                });
            };
            const expectLifecycleRows = async (count: number): Promise<void> => {
                await expect(
                    Promise.all([
                        prisma.generalTurn.count({ where: { generalId } }),
                        prisma.generalTurnRevision.count({ where: { generalId } }),
                        prisma.rankData.count({ where: { generalId } }),
                        prisma.generalAccessLog.count({ where: { generalId } }),
                    ])
                ).resolves.toEqual([count, count, count, count]);
            };

            await createSelectedGeneral();
            await createLifecycleRows();
            await expectLifecycleRows(1);

            await seedScenarioToDatabase({
                scenarioId: 903,
                databaseUrl,
            });
            await expectLifecycleRows(0);
            await expect(prisma.general.findUnique({ where: { id: generalId } })).resolves.toBeNull();

            await createSelectedGeneral();
            await createLifecycleRows();
            await expectLifecycleRows(1);

            await seedScenarioToDatabase({
                scenarioId: 903,
                databaseUrl,
            });
            await expectLifecycleRows(0);
        } finally {
            await connector.disconnect();
        }
    });

    test('persists a private hidden seed without copying it into game history', async () => {
        const envName = 'INTEGRATION_WORLD_SEED';
        const originalSeed = process.env[envName];
        const serverId = 'scenario-seeder-hidden-seed-test';
        const connector = createGamePostgresConnector({ url: databaseUrl });
        try {
            process.env[envName] = 'scenario-seeder-explicit-hidden-seed';
            await seedScenarioToDatabase({
                scenarioId: 903,
                databaseUrl,
                installOptions: { serverId },
            });

            await connector.connect();
            const prisma = connector.prisma as unknown as ScenarioSeederPrismaClient;
            const explicitWorld = await prisma.worldState.findFirst();
            expect(explicitWorld?.meta).toMatchObject({
                hiddenSeed: 'scenario-seeder-explicit-hidden-seed',
            });
            const explicitHistory = await prisma.gameHistory.findUnique({ where: { serverId } });
            expect((explicitHistory?.env as { meta?: Record<string, unknown> })?.meta).not.toHaveProperty('hiddenSeed');

            delete process.env[envName];
            await seedScenarioToDatabase({
                scenarioId: 903,
                databaseUrl,
                installOptions: { serverId },
            });
            const randomWorld = await prisma.worldState.findFirst();
            const randomSeed = (randomWorld?.meta as Record<string, unknown>)?.hiddenSeed;
            expect(randomSeed).toMatch(/^[0-9a-f]{32}$/);
            expect(randomSeed).not.toBe('scenario-seeder-explicit-hidden-seed');
            const randomHistory = await prisma.gameHistory.findUnique({ where: { serverId } });
            expect((randomHistory?.env as { meta?: Record<string, unknown> })?.meta).not.toHaveProperty('hiddenSeed');
            await prisma.gameHistory.deleteMany({ where: { serverId } });
        } finally {
            if (originalSeed === undefined) {
                delete process.env[envName];
            } else {
                process.env[envName] = originalSeed;
            }
            await connector.disconnect();
        }
    });

    test('serializes and skips the same committed install generation inside the seed transaction', async () => {
        const envName = 'INTEGRATION_WORLD_SEED';
        const originalSeed = process.env[envName];
        const serverId = 'scenario-seeder-idempotent-generation';
        const installOperationId = 'scenario-seeder-idempotent-operation';
        const installCommitSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
        const connector = createGamePostgresConnector({ url: databaseUrl });
        try {
            process.env[envName] = 'scenario-seeder-idempotent-hidden-seed';
            const results = await Promise.all([
                seedScenarioToDatabase({
                    scenarioId: 1010,
                    databaseUrl,
                    installOptions: { serverId, installOperationId, installCommitSha },
                }),
                seedScenarioToDatabase({
                    scenarioId: 1010,
                    databaseUrl,
                    installOptions: { serverId, installOperationId, installCommitSha },
                }),
            ]);
            expect(results.map(({ applied }) => applied).sort()).toEqual([false, true]);

            await connector.connect();
            const worldBeforeMismatch = await connector.prisma.worldState.findFirstOrThrow();
            expect(worldBeforeMismatch.meta).toMatchObject({
                hiddenSeed: 'scenario-seeder-idempotent-hidden-seed',
                installOperationId,
                installCommitSha,
            });
            await expect(
                seedScenarioToDatabase({
                    scenarioId: 903,
                    databaseUrl,
                    installOptions: {
                        serverId,
                        installOperationId,
                        installCommitSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                    },
                })
            ).rejects.toThrow('belongs to a different source commit');
            await expect(connector.prisma.worldState.findFirstOrThrow()).resolves.toEqual(worldBeforeMismatch);
            await expect(connector.prisma.gameHistory.count({ where: { serverId } })).resolves.toBe(1);
        } finally {
            if (originalSeed === undefined) {
                delete process.env[envName];
            } else {
                process.env[envName] = originalSeed;
            }
            await connector.prisma.gameHistory.deleteMany({ where: { serverId } });
            await connector.disconnect();
        }
    });

    test('rolls back the complete season replacement when the final seed hook fails', async () => {
        const envName = 'INTEGRATION_WORLD_SEED';
        const originalSeed = process.env[envName];
        const baselineServerId = 'scenario-seeder-rollback-baseline';
        const failedServerId = 'scenario-seeder-rollback-failed';
        const connector = createGamePostgresConnector({ url: databaseUrl });
        try {
            process.env[envName] = 'scenario-seeder-rollback-hidden-seed';
            await seedScenarioToDatabase({
                scenarioId: 1010,
                databaseUrl,
                now: new Date('2031-01-01T00:00:00.000Z'),
                installOptions: {
                    serverId: baselineServerId,
                    installOperationId: 'baseline-operation',
                },
            });

            await connector.connect();
            const prisma = connector.prisma;
            const readSnapshot = async () => ({
                world: await prisma.worldState.findMany({ orderBy: { id: 'asc' } }),
                nations: await prisma.nation.findMany({ orderBy: { id: 'asc' } }),
                cities: await prisma.city.findMany({ orderBy: { id: 'asc' } }),
                generals: await prisma.general.findMany({ orderBy: { id: 'asc' } }),
                troops: await prisma.troop.findMany({ orderBy: { troopLeaderId: 'asc' } }),
                diplomacy: await prisma.diplomacy.findMany({ orderBy: { id: 'asc' } }),
                events: await prisma.event.findMany({ orderBy: { id: 'asc' } }),
                history: await prisma.gameHistory.findMany({ orderBy: { id: 'asc' } }),
            });
            const before = await readSnapshot();

            await expect(
                seedScenarioToDatabase({
                    scenarioId: 903,
                    databaseUrl,
                    now: new Date('2032-01-01T00:00:00.000Z'),
                    installOptions: {
                        serverId: baselineServerId,
                        installOperationId: 'colliding-operation',
                    },
                })
            ).rejects.toThrow('Game history serverId collision');
            expect(await readSnapshot()).toEqual(before);

            await expect(
                seedScenarioToDatabase({
                    scenarioId: 903,
                    databaseUrl,
                    now: new Date('2032-02-02T00:00:00.000Z'),
                    installOptions: {
                        serverId: failedServerId,
                        installOperationId: 'failed-operation',
                    },
                    onBeforeCommit: async () => {
                        throw new Error('injected final seed failure');
                    },
                })
            ).rejects.toThrow('injected final seed failure');

            expect(await readSnapshot()).toEqual(before);
            await expect(prisma.gameHistory.findUnique({ where: { serverId: failedServerId } })).resolves.toBeNull();
        } finally {
            if (originalSeed === undefined) {
                delete process.env[envName];
            } else {
                process.env[envName] = originalSeed;
            }
            await connector.prisma.gameHistory.deleteMany({
                where: { serverId: { in: [baselineServerId, failedServerId] } },
            });
            await connector.disconnect();
        }
    });

    test('clears current-season services while preserving archive and diagnostic data', async () => {
        const marker = 'scenario-reset-boundary';
        const serverId = 'rst-boundary-server';
        const connector = createGamePostgresConnector({ url: databaseUrl });
        await seedScenarioToDatabase({ scenarioId: 1010, databaseUrl });
        await connector.connect();
        const prisma = connector.prisma;
        try {
            const world = await prisma.worldState.findFirstOrThrow();
            const general = await prisma.general.findFirstOrThrow({ orderBy: { id: 'asc' } });
            const nation = await prisma.nation.findFirstOrThrow({ orderBy: { id: 'asc' } });
            const trafficPeriod = await prisma.trafficPeriod.create({
                data: {
                    worldStateId: world.id,
                    year: 999,
                    month: 12,
                    startedAt: new Date('2033-01-01T00:00:00.000Z'),
                    lastRefresh: new Date('2033-01-01T00:00:00.000Z'),
                },
            });
            await prisma.trafficPeriodGeneral.create({
                data: {
                    periodId: trafficPeriod.id,
                    generalId: general.id,
                    refresh: 1,
                    lastRefresh: new Date('2033-01-01T00:00:00.000Z'),
                },
            });
            await prisma.inputEvent.create({
                data: { requestId: marker, target: 'API', eventType: marker },
            });
            await prisma.turnDaemonLease.create({
                data: {
                    profile: marker,
                    ownerId: marker,
                    leaseUntil: new Date('2033-01-01T00:00:00.000Z'),
                },
            });
            await prisma.npcSelectionToken.create({
                data: {
                    ownerUserId: marker,
                    validUntil: new Date('2033-01-01T00:00:00.000Z'),
                    pickMoreFrom: new Date('2033-01-01T00:00:00.000Z'),
                    pickResult: {},
                    nonce: 1,
                },
            });
            await prisma.messageReadState.create({ data: { generalId: general.id } });
            await prisma.message.create({
                data: {
                    mailbox: general.id,
                    type: marker,
                    src: general.id,
                    dest: general.id,
                    time: new Date('2033-01-01T00:00:00.000Z'),
                    validUntil: new Date('2033-02-01T00:00:00.000Z'),
                    message: { marker },
                },
            });
            await prisma.nationTurn.create({
                data: { nationId: nation.id, officerLevel: 12, turnIdx: 0, actionCode: marker },
            });
            await prisma.nationTurnRevision.create({
                data: { nationId: nation.id, officerLevel: 12, revision: 1 },
            });
            await prisma.diplomacyLetter.create({
                data: {
                    srcNationId: nation.id,
                    destNationId: 0,
                    state: 'PROPOSED',
                    textBrief: marker,
                    textDetail: marker,
                    srcSignerId: general.id,
                },
            });
            const auction = await prisma.auction.create({
                data: {
                    type: 'UNIQUE_ITEM',
                    targetCode: marker,
                    hostGeneralId: general.id,
                    status: 'OPEN',
                    closeAt: new Date('2033-01-01T00:00:00.000Z'),
                },
            });
            await prisma.auctionBid.create({
                data: {
                    auctionId: auction.id,
                    generalId: general.id,
                    amount: 1,
                    eventId: marker,
                    eventAt: new Date('2033-01-01T00:00:00.000Z'),
                    occurredGameTick: 0n,
                    requestedAtWall: new Date('2033-01-01T00:00:00.000Z'),
                },
            });
            const bettingId = 990_731;
            await prisma.nationBetting.create({
                data: {
                    id: bettingId,
                    name: marker,
                    selectCount: 1,
                    openYearMonth: 99901,
                    closeYearMonth: 99902,
                    candidates: [{ id: nation.id }],
                },
            });
            await prisma.nationBet.create({
                data: {
                    bettingId,
                    generalId: general.id,
                    userId: marker,
                    selection: [nation.id],
                    selectionKey: String(nation.id),
                    amount: 1,
                },
            });
            const post = await prisma.boardPost.create({
                data: {
                    nationId: nation.id,
                    authorGeneralId: general.id,
                    authorName: marker,
                    title: marker,
                    contentHtml: marker,
                },
            });
            await prisma.boardComment.create({
                data: {
                    postId: post.id,
                    nationId: nation.id,
                    authorGeneralId: general.id,
                    authorName: marker,
                    contentText: marker,
                },
            });
            const poll = await prisma.votePoll.create({
                data: {
                    title: marker,
                    options: [marker],
                    revealMode: 'never',
                    openerGeneralId: general.id,
                    openerName: marker,
                },
            });
            await prisma.vote.create({
                data: { voteId: poll.id, generalId: general.id, nationId: nation.id, selection: [0] },
            });
            await prisma.voteComment.create({
                data: {
                    voteId: poll.id,
                    generalId: general.id,
                    nationId: nation.id,
                    generalName: marker,
                    nationName: marker,
                    text: marker,
                },
            });
            await prisma.logEntry.create({
                data: { scope: 'SYSTEM', category: 'HISTORY', year: 999, month: 12, text: marker },
            });

            await prisma.errorLog.create({ data: { category: marker, message: marker } });
            await prisma.inheritancePoint.create({ data: { userId: marker, key: marker, value: 1 } });
            await prisma.inheritanceLog.create({
                data: { userId: marker, serverId, year: 999, month: 12, text: marker },
            });
            await prisma.inheritanceResult.create({
                data: { serverId, owner: marker, generalId: general.id, year: 999, month: 12, value: { marker } },
            });
            await prisma.inheritanceUserState.create({ data: { userId: marker, meta: { marker } } });
            await prisma.gameHistory.create({
                data: {
                    serverId,
                    date: new Date('2033-01-01T00:00:00.000Z'),
                    season: 1,
                    scenario: 1010,
                    scenarioName: marker,
                    env: { marker },
                },
            });
            await prisma.oldNation.create({ data: { serverId, nation: 1, sourceId: 1, data: { marker } } });
            await prisma.oldGeneral.create({
                data: {
                    serverId,
                    generalNo: general.id,
                    owner: marker,
                    name: marker,
                    lastYearMonth: 99912,
                    turnTime: new Date('2033-01-01T00:00:00.000Z'),
                    data: { marker },
                },
            });
            await prisma.emperor.create({ data: { serverId, name: marker, history: { marker }, aux: { marker } } });
            await prisma.unificationFinalization.create({
                data: {
                    generationKey: `unification:${serverId}`,
                    serverId,
                    profileName: marker,
                    winnerNation: 1,
                    year: 999,
                    month: 12,
                    completedAt: new Date('2033-01-01T00:00:00.000Z'),
                },
            });
            await prisma.yearbookHistory.create({
                data: {
                    profileName: marker,
                    year: 999,
                    month: 12,
                    map: { marker },
                    nations: [{ marker }],
                    globalHistory: [`${marker}-history`],
                    globalAction: [`${marker}-action`],
                    hash: `${marker}-hash`,
                },
            });
            await prisma.legacyGameStorage.create({
                data: { sourceId: 990_731, namespace: marker, key: marker, value: {}, scope: marker },
            });
            await prisma.hallOfFame.create({
                data: {
                    serverId,
                    season: 1,
                    scenario: 1010,
                    generalNo: general.id,
                    type: 'reset-boundary',
                    value: 1,
                },
            });

            await seedScenarioToDatabase({ scenarioId: 903, databaseUrl });

            await expect(
                Promise.all([
                    prisma.inputEvent.count({ where: { requestId: marker } }),
                    prisma.turnDaemonLease.count({ where: { profile: marker } }),
                    prisma.npcSelectionToken.count({ where: { ownerUserId: marker } }),
                    prisma.trafficPeriod.count({ where: { id: trafficPeriod.id } }),
                    prisma.message.count({ where: { type: marker } }),
                    prisma.nationTurn.count({ where: { actionCode: marker } }),
                    prisma.diplomacyLetter.count({ where: { textBrief: marker } }),
                    prisma.auction.count({ where: { targetCode: marker } }),
                    prisma.nationBetting.count({ where: { id: bettingId } }),
                    prisma.boardPost.count({ where: { title: marker } }),
                    prisma.votePoll.count({ where: { title: marker } }),
                    prisma.logEntry.count({ where: { text: marker } }),
                ])
            ).resolves.toEqual(Array.from({ length: 12 }, () => 0));
            await expect(
                Promise.all([
                    prisma.errorLog.count({ where: { category: marker } }),
                    prisma.inheritancePoint.count({ where: { userId: marker } }),
                    prisma.inheritanceLog.count({ where: { userId: marker } }),
                    prisma.inheritanceResult.count({ where: { owner: marker } }),
                    prisma.inheritanceUserState.count({ where: { userId: marker } }),
                    prisma.gameHistory.count({ where: { serverId } }),
                    prisma.oldNation.count({ where: { serverId } }),
                    prisma.oldGeneral.count({ where: { serverId } }),
                    prisma.emperor.count({ where: { serverId } }),
                    prisma.unificationFinalization.count({ where: { serverId } }),
                    prisma.yearbookHistory.count({ where: { profileName: marker } }),
                    prisma.legacyGameStorage.count({ where: { namespace: marker } }),
                    prisma.hallOfFame.count({ where: { serverId } }),
                ])
            ).resolves.toEqual(Array.from({ length: 13 }, () => 1));
            await expect(
                prisma.yearbookHistory.findUniqueOrThrow({
                    where: {
                        profileName_year_month_sourceId: {
                            profileName: marker,
                            year: 999,
                            month: 12,
                            sourceId: 0,
                        },
                    },
                })
            ).resolves.toMatchObject({
                map: { marker },
                nations: [{ marker }],
                globalHistory: [`${marker}-history`],
                globalAction: [`${marker}-action`],
                hash: `${marker}-hash`,
            });
        } finally {
            await prisma.errorLog.deleteMany({ where: { category: marker } });
            await prisma.inheritancePoint.deleteMany({ where: { userId: marker } });
            await prisma.inheritanceLog.deleteMany({ where: { userId: marker } });
            await prisma.inheritanceResult.deleteMany({ where: { owner: marker } });
            await prisma.inheritanceUserState.deleteMany({ where: { userId: marker } });
            await prisma.oldNation.deleteMany({ where: { serverId } });
            await prisma.oldGeneral.deleteMany({ where: { serverId } });
            await prisma.emperor.deleteMany({ where: { serverId } });
            await prisma.unificationFinalization.deleteMany({ where: { serverId } });
            await prisma.gameHistory.deleteMany({ where: { serverId } });
            await prisma.yearbookHistory.deleteMany({ where: { profileName: marker } });
            await prisma.legacyGameStorage.deleteMany({ where: { namespace: marker } });
            await prisma.hallOfFame.deleteMany({ where: { serverId } });
            await connector.disconnect();
        }
    });
});

describe('tracked scenario composition', () => {
    test('loads the shared event and buyable unique extensions', async () => {
        const standard = await loadScenarioDefinitionById(1010);
        const expanded = await loadScenarioDefinitionById(2141);
        const mixedConst = await loadScenarioDefinitionById(2904);

        expect(standard.events).toHaveLength(1);
        expect(standard.initialEvents).toHaveLength(1);
        expect(expanded.events).toHaveLength(7);
        expect(expanded.initialEvents).toHaveLength(1);
        expect(expanded.config.const.availableSpecialWar).toHaveLength(20);
        expect(Object.keys(expanded.config.const.allItems as object)).toEqual(['horse', 'weapon', 'book', 'item']);
        expect(mixedConst.config.const.scenarioEffect).toBe('event_StrongAttacker');
        expect(mixedConst.config.const.availableSpecialWar).toEqual(expanded.config.const.availableSpecialWar);
        expect(mixedConst.config.const.allItems).toEqual(expanded.config.const.allItems);
    });
});
