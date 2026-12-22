import { describe, expect, it } from 'vitest';
import type { PendingAuditDecision } from '../src/playAudit/decision.js';
import { ConstantRNG, RandUtil } from '@sammo-ts/common';
import {
    DEFAULT_TURN_COMMAND_PROFILE,
    LogFormat,
    equipNewItem,
    getEquippedItemInstance,
    loadActionModuleBundle,
} from '@sammo-ts/logic';
import type { TurnSchedule } from '@sammo-ts/logic/turn/calendar.js';
import type { TurnGeneral, TurnWorldSnapshot, TurnWorldState } from '../src/turn/types.js';
import { createTurnTestHarness } from './helpers/turnTestHarness.js';
import { applyLegacyGeneralProgression } from '../src/turn/reservedTurnHandler.js';
import { GeneralAI } from '../src/turn/ai/generalAi.js';
import { do일반내정 } from '../src/turn/ai/generalAi/general/devActions.js';
import { buildCommandEnv, buildReservedTurnDefinitions } from '../src/turn/reservedTurnCommands.js';

const start = new Date('0200-01-01T00:00:00.000Z');
const schedule: TurnSchedule = { entries: [{ startMinute: 0, tickMinutes: 10 }] };
const map = {
    id: 'general-turn-test',
    name: '장수턴 테스트',
    cities: [
        {
            id: 1,
            name: '테스트성',
            level: 1,
            region: 1,
            position: { x: 0, y: 0 },
            connections: [],
            max: {
                population: 50_000,
                agriculture: 1_000,
                commerce: 1_000,
                security: 1_000,
                defence: 1_000,
                wall: 1_000,
            },
            initial: {
                population: 10_000,
                agriculture: 500,
                commerce: 500,
                security: 500,
                defence: 500,
                wall: 500,
            },
        },
    ],
    defaults: { trust: 50, trade: 100, supplyState: 1, frontState: 0 },
};

const makeGeneral = (patch: Partial<TurnGeneral> = {}): TurnGeneral => ({
    id: 1,
    name: '테스트장수',
    nationId: 1,
    cityId: 1,
    troopId: 0,
    stats: { leadership: 80, strength: 70, intelligence: 60 },
    experience: 0,
    dedication: 0,
    officerLevel: 1,
    role: {
        personality: null,
        specialDomestic: null,
        specialWar: null,
        items: { horse: null, weapon: null, book: null, item: null },
    },
    injury: 0,
    gold: 2_000,
    rice: 2_000,
    crew: 0,
    crewTypeId: 1,
    train: 40,
    atmos: 40,
    age: 30,
    npcState: 0,
    triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
    meta: { killturn: 24 },
    turnTime: start,
    ...patch,
});

const makeSnapshot = (
    general: TurnGeneral,
    extras: { generals?: TurnGeneral[]; troops?: TurnWorldSnapshot['troops'] } = {}
): TurnWorldSnapshot => ({
    scenarioConfig: {
        stat: { total: 300, min: 10, max: 100, npcTotal: 150, npcMax: 50, npcMin: 10, chiefMin: 70 },
        iconPath: '',
        map: {},
        const: {
            develCost: 100,
            trainDelta: 30,
            atmosDelta: 30,
            maxTrainByCommand: 100,
            maxAtmosByCommand: 100,
            initialNationGenLimit: 10,
        },
        environment: { mapName: map.id, unitSet: 'test' },
    },
    scenarioMeta: {
        title: '장수턴 테스트',
        startYear: 200,
        life: null,
        fiction: 0,
        history: [],
        ignoreDefaultEvents: false,
    },
    map,
    unitSet: { id: 'test', name: 'test', crewTypes: [] },
    nations: [
        {
            id: 1,
            name: '테스트국',
            color: '#000000',
            capitalCityId: 1,
            chiefGeneralId: null,
            gold: 10_000,
            rice: 10_000,
            power: 0,
            level: 1,
            typeCode: 'che_중립',
            meta: { gennum: 1, tech: 0 },
        },
    ],
    cities: [
        {
            id: 1,
            name: '테스트성',
            nationId: 1,
            level: 1,
            state: 0,
            population: 10_000,
            populationMax: 50_000,
            agriculture: 500,
            agricultureMax: 1_000,
            commerce: 500,
            commerceMax: 1_000,
            security: 500,
            securityMax: 1_000,
            supplyState: 1,
            frontState: 0,
            defence: 500,
            defenceMax: 1_000,
            wall: 500,
            wallMax: 1_000,
            meta: { trust: 50, trade: 100, region: 1 },
        },
    ],
    generals: [general, ...(extras.generals ?? [])],
    troops: extras.troops ?? [],
    diplomacy: [],
    events: [],
    initialEvents: [],
});

const makeState = (): TurnWorldState => ({
    id: 1,
    currentYear: 200,
    currentMonth: 1,
    tickSeconds: 600,
    lastTurnTime: start,
    meta: { killturn: 24 },
});

describe('legacy general-turn execution contract', () => {
    it('does not reuse the join stat allocation maximum as the runtime level cap', () => {
        const previous = makeGeneral({
            experience: 144_000,
            meta: { killturn: 24, explevel: 120 },
        });
        const afterRecruitment = makeGeneral({
            experience: 144_001,
            meta: { killturn: 24, explevel: 120 },
        });
        const env = buildCommandEnv(makeSnapshot(previous).scenarioConfig);

        expect(env.maxStatLevel).toBe(255);
        expect(applyLegacyGeneralProgression(afterRecruitment, previous, 'che_모병', env, []).meta.explevel).toBe(120);
    });

    it('preserves the battle-computed level across legacy INT rounding', () => {
        const previous = makeGeneral({
            experience: 6_700,
            dedication: 5_800,
            meta: { killturn: 24, explevel: 25, dedlevel: 8 },
        });
        const roundedAfterBattle = makeGeneral({
            experience: 6_760,
            dedication: 5_871,
            meta: { killturn: 24, explevel: 25, dedlevel: 8 },
        });

        const resolved = applyLegacyGeneralProgression(
            roundedAfterBattle,
            previous,
            'che_출병',
            { maxStatLevel: 255, maxDedicationLevel: 30 } as never,
            []
        );

        expect(resolved.meta).toMatchObject({ explevel: 25, dedlevel: 8 });
    });

    it('preserves procurement-computed levels while emitting their Ref progression logs', () => {
        const previous = makeGeneral({
            experience: 995,
            dedication: 899,
            meta: { killturn: 24, explevel: 9, dedlevel: 3 },
        });
        const afterProcurement = makeGeneral({
            experience: 1_005,
            dedication: 901,
            meta: { killturn: 24, explevel: 10, dedlevel: 4 },
        });
        const logs: Array<{ text: string }> = [];

        const resolved = applyLegacyGeneralProgression(
            afterProcurement,
            previous,
            'che_물자조달',
            { maxStatLevel: 255, maxDedicationLevel: 30 } as never,
            logs as never
        );

        expect(resolved.meta).toMatchObject({ explevel: 10, dedlevel: 4 });
        expect(logs.map((entry) => entry.text)).toEqual([
            '<C>Lv 10</>으로 <C>레벨업</>!',
            '<Y>27품관</>으로 <C>승급</>하여 봉록이 <C>1,200</>으로 <C>상승</>했습니다!',
        ]);
    });

    it('quantizes integer general columns at each in-memory DB mutation boundary', async () => {
        const harness = await createTurnTestHarness({
            snapshot: makeSnapshot(makeGeneral()),
            state: makeState(),
            schedule,
            map,
        });

        harness.world.updateGeneral(1, {
            experience: 10.5,
            dedication: 20.49,
            gold: 1_000.5,
            rice: 1_000.49,
            meta: { killturn: 24, dex4: 100.5, intel_exp: 29.5 },
        });

        expect(harness.world.getGeneralById(1)).toMatchObject({
            experience: 11,
            dedication: 20,
            gold: 1_001,
            rice: 1_000,
            meta: { killturn: 24, dex4: 101, intel_exp: 30 },
        });
    });

    it('keeps multi-use item state mutable across consecutive general turns', async () => {
        const general = makeGeneral({ injury: 30 });
        equipNewItem(general, 'item', 'che_치료_환약', { charges: 3 });
        const actionModules = await loadActionModuleBundle();
        const commandEnv = buildCommandEnv(makeSnapshot(general).scenarioConfig);
        commandEnv.generalActionModules = actionModules.general;
        const harness = await createTurnTestHarness({
            snapshot: makeSnapshot(general),
            state: makeState(),
            schedule,
            map,
            commandEnv,
        });

        await harness.runOneTick();
        expect(getEquippedItemInstance(harness.world.getGeneralById(1)!, 'item')?.state.charges).toBe(2);

        harness.world.updateGeneral(1, { injury: 30 });
        await harness.runOneTick();

        expect(getEquippedItemInstance(harness.world.getGeneralById(1)!, 'item')?.state.charges).toBe(1);
    });

    it('fails closed instead of silently resting on an unknown queued command', async () => {
        const harness = await createTurnTestHarness({
            snapshot: makeSnapshot(makeGeneral()),
            state: makeState(),
            schedule,
            map,
        });
        harness.reservedTurnStore.getGeneralTurns(1)[0] = { action: 'unknown-command', args: {} };
        const beforeGeneral = structuredClone(harness.world.getGeneralById(1));
        const beforeTurns = structuredClone(harness.reservedTurnStore.getGeneralTurns(1));

        await expect(harness.runOneTick()).rejects.toThrow('Unknown reserved general turn command: unknown-command');
        expect(harness.world.getGeneralById(1)).toEqual(beforeGeneral);
        expect(harness.reservedTurnStore.getGeneralTurns(1)).toEqual(beforeTurns);
        expect(harness.world.peekDirtyState()).toMatchObject({ logs: [], messages: [] });
    });

    it('keeps fractional nation rewards in the same general object until the following command is persisted', async () => {
        const twoCityMap = {
            ...map,
            cities: [
                { ...map.cities[0]!, connections: [2] },
                { ...map.cities[0]!, id: 2, name: '두번째성', position: { x: 1, y: 0 }, connections: [1] },
            ],
        };
        const general = makeGeneral({
            officerLevel: 12,
            stats: { leadership: 80, strength: 70, intelligence: 52 },
            role: {
                personality: 'che_출세',
                specialDomestic: null,
                specialWar: null,
                items: { horse: null, weapon: null, book: null, item: null },
            },
        });
        const snapshot = makeSnapshot(general);
        snapshot.map = twoCityMap;
        snapshot.cities.push({
            ...snapshot.cities[0]!,
            id: 2,
            name: '두번째성',
        });
        snapshot.nations[0] = {
            ...snapshot.nations[0]!,
            chiefGeneralId: 1,
            meta: {
                gennum: 1,
                tech: 0,
                capset: 0,
                turn_last_12: {
                    command: '천도',
                    arg: { destCityID: 2 },
                    term: 2,
                    seq: 0,
                },
            },
        };
        const harness = await createTurnTestHarness({
            snapshot,
            state: makeState(),
            schedule,
            map: twoCityMap,
            commandRngFactory: () => new RandUtil(new ConstantRNG(0)),
        });
        harness.reservedTurnStore.getNationTurns(1, 12)[0] = {
            action: 'che_천도',
            args: { destCityID: 2 },
        };
        harness.reservedTurnStore.getGeneralTurns(1)[0] = { action: 'che_상업투자', args: {} };

        await harness.runOneTick();

        // 천도 15 * 1.1 = 16.5, 상업 투자 6 * 0.7 * 1.1 = 4.62.
        // Ref keeps 21.12 in the PHP object and rounds it once at persistence.
        expect(harness.world.getGeneralById(1)?.experience).toBe(21);
        expect(harness.world.getNationById(1)?.capitalCityId).toBe(2);
    });

    it('applies inherited domestic stat progression after farming', async () => {
        const general = makeGeneral({ meta: { killturn: 24, intel_exp: 29 } });
        const harness = await createTurnTestHarness({
            snapshot: makeSnapshot(general),
            state: makeState(),
            schedule,
            map,
        });
        harness.reservedTurnStore.getGeneralTurns(1)[0] = { action: 'che_농지개간', args: {} };

        await harness.runOneTick();

        expect(harness.world.getGeneralById(1)).toMatchObject({
            stats: { leadership: 80, strength: 70, intelligence: 61 },
            meta: { intel_exp: 0 },
        });
    });

    it('runs injury recovery and troop rice consumption before the reserved command', async () => {
        const general = makeGeneral({ injury: 25, crew: 200, rice: 1 });
        const harness = await createTurnTestHarness({
            snapshot: makeSnapshot(general),
            state: makeState(),
            schedule,
            map,
            collectLogs: true,
        });
        await harness.runOneTick();

        const updated = harness.world.getGeneralById(1)!;
        expect(updated.injury).toBe(15);
        expect(updated.crew).toBe(0);
        expect(updated.rice).toBe(0);
        expect(harness.world.getCityById(1)!.population).toBe(10_200);
        expect(harness.getCollectedLogs()).toContainEqual(
            expect.objectContaining({
                text: expect.stringContaining('소집해제'),
                format: LogFormat.PLAIN,
            })
        );
    });

    it('records the real disband-to-talent-search alternative in execution order', async () => {
        const decisions: PendingAuditDecision[] = [];
        const general = makeGeneral({ npcState: 2, officerLevel: 12 });
        const snapshot = makeSnapshot(general);
        snapshot.nations[0] = { ...snapshot.nations[0]!, level: 0, chiefGeneralId: 1, capitalCityId: null };
        snapshot.cities[0] = { ...snapshot.cities[0]!, nationId: 0 };
        const harness = await createTurnTestHarness({
            snapshot,
            state: { ...makeState(), meta: { ...makeState().meta, serverId: 'audit-execution', initYear: 200, initMonth: 1 } },
            schedule, map, collectLogs: true,
            commandRngFactory: () => new RandUtil(new ConstantRNG(0)),
            wrapGeneralTurnHandler: handler => ({ execute: context => {
                const result = handler.execute(context);
                decisions.push(...(result.auditDecisions ?? []));
                return result;
            } }),
        });
        harness.reservedTurnStore.getGeneralTurns(1)[0] = { action: 'che_해산', args: {} };
        await harness.runOneTick();
        const decision = decisions.find(row => row.phase === 'general');
        expect(decision?.summary).toMatchObject({ selectedAction: 'che_해산', executedAction: 'che_인재탐색', usedFallback: true });
        const attempts = decision?.steps.filter(step => step.kind === 'EXECUTION_ATTEMPT');
        expect(attempts).toMatchObject([
            { attempt: 0, executedAction: 'che_해산', alternativeAction: 'che_인재탐색' },
            { attempt: 1, requestedAction: 'che_인재탐색', executedAction: 'che_인재탐색', alternativeAction: null },
        ]);
        expect(attempts?.[1]?.sequence).toBeGreaterThan(attempts?.[0]?.sequence ?? -1);
    });

    it.each([0, 2])('persists pre-turn stacking and applies the inherited 60-turn cooldown (npcState=%s)', async (npcState) => {
        const decisions: PendingAuditDecision[] = [];
        const general = makeGeneral({
            npcState,
            role: {
                personality: null,
                specialDomestic: null,
                specialWar: 'che_격노',
                items: { horse: null, weapon: null, book: null, item: null },
            },
        });
        const harness = await createTurnTestHarness({
            snapshot: makeSnapshot(general),
            state: { ...makeState(), meta: { ...makeState().meta, serverId: 'audit-execution' } },
            schedule,
            map,
            collectLogs: true,
            wrapGeneralTurnHandler: handler => ({ execute: context => {
                const result = handler.execute(context);
                decisions.push(...(result.auditDecisions ?? []));
                return result;
            } }),
        });
        const turns = harness.reservedTurnStore.getGeneralTurns(1);
        turns[0] = { action: 'che_전투특기초기화', args: {} };
        turns[1] = { action: 'che_전투특기초기화', args: {} };

        await harness.runOneTick();
        expect(harness.world.getGeneralById(1)!.lastTurn).toEqual({
            command: '전투 특기 초기화',
            term: 1,
        });
        expect(harness.world.getGeneralById(1)!.role.specialWar).toBe('che_격노');

        await harness.runOneTick();
        const updated = harness.world.getGeneralById(1)!;
        expect(updated.role.specialWar).toBeNull();
        expect(updated.meta['next_execute_전투 특기 초기화']).toBe(2460);
        expect(updated.meta.prev_types_special2).toEqual(['che_격노']);
        if (npcState === 2) {
            expect(decisions[0]?.summary.executionStatus).toBe('PREPARING');
            expect(decisions[0]?.steps.at(-1)).toMatchObject({ kind: 'EXECUTION_ATTEMPT', executedAction: null, preparation: { term: 1, total: 2 }, completed: false });
            expect(decisions[1]?.steps.at(-1)).toMatchObject({ kind: 'EXECUTION_ATTEMPT', executedAction: 'che_전투특기초기화', preparation: null, completed: true });
        } else expect(decisions).toEqual([]);
    });

    it.each([0, 2])('rejects a speciality reset cooldown before accumulating its first preparation turn (npcState=%s)', async (npcState) => {
        const decisions: PendingAuditDecision[] = [];
        const general = makeGeneral({
            npcState,
            role: {
                personality: null,
                specialDomestic: null,
                specialWar: 'che_격노',
                items: { horse: null, weapon: null, book: null, item: null },
            },
            meta: { killturn: 24, 'next_execute_전투 특기 초기화': 2460 },
        });
        const harness = await createTurnTestHarness({
            snapshot: makeSnapshot(general),
            state: { ...makeState(), meta: { ...makeState().meta, serverId: 'audit-execution' } },
            schedule,
            map,
            collectLogs: true,
            wrapGeneralTurnHandler: handler => ({ execute: context => {
                const result = handler.execute(context);
                decisions.push(...(result.auditDecisions ?? []));
                return result;
            } }),
        });
        harness.reservedTurnStore.getGeneralTurns(1)[0] = { action: 'che_전투특기초기화', args: {} };

        await harness.runOneTick();

        if (npcState === 2) expect(decisions[0]?.steps.at(-1)).toMatchObject({ kind: 'EXECUTION_ATTEMPT', executedAction: '휴식', usedFallback: true, preparation: null, checks: expect.arrayContaining([{ stage: 'COOLDOWN', action: 'che_전투특기초기화', result: 'deny', reason: '60턴 더 기다려야 합니다' }]) });
        else expect(decisions).toEqual([]);
        const updated = harness.world.getGeneralById(1)!;
        expect(updated.role.specialWar).toBe('che_격노');
        expect(updated.lastTurn).not.toEqual({ command: '전투 특기 초기화', term: 1 });
        expect(harness.getCollectedLogs()).toContainEqual(
            expect.objectContaining({ text: expect.stringContaining('60턴 더 기다려야 합니다') })
        );
        expect(harness.getCollectedLogs()).not.toContainEqual(
            expect.objectContaining({ text: expect.stringContaining('새로운 적성을 찾는 중') })
        );
    });

    it('preserves the legacy battle-readiness term reset instead of making its reward reachable', async () => {
        const general = makeGeneral({ crew: 1_000, train: 40, atmos: 40 });
        const harness = await createTurnTestHarness({
            snapshot: makeSnapshot(general),
            state: makeState(),
            schedule,
            map,
            collectLogs: true,
        });
        const turns = harness.reservedTurnStore.getGeneralTurns(1);
        for (let idx = 0; idx < 4; idx += 1) {
            turns[idx] = { action: 'che_전투태세', args: {} };
        }

        for (let idx = 0; idx < 4; idx += 1) {
            await harness.runOneTick();
        }

        const updated = harness.world.getGeneralById(1)!;
        expect(updated.lastTurn).toEqual({ command: '전투태세', term: 1 });
        expect(updated.experience).toBe(0);
        expect(updated.train).toBe(40);
        expect(updated.atmos).toBe(40);
    });

    it('skips commands for blocked generals while advancing the queue once', async () => {
        const general = makeGeneral({ injury: 20, meta: { killturn: 5, block: 3 } });
        const harness = await createTurnTestHarness({
            snapshot: makeSnapshot(general),
            state: makeState(),
            schedule,
            map,
            collectLogs: true,
        });
        harness.reservedTurnStore.getGeneralTurns(1)[0] = { action: 'che_요양', args: {} };
        await harness.runOneTick();

        const updated = harness.world.getGeneralById(1)!;
        expect(updated.injury).toBe(10);
        expect(updated.experience).toBe(0);
        expect(updated.meta.killturn).toBe(4);
        // Ref InheritancePointManager ignores every source when the general
        // has no owner, including the per-turn lived_month source.
        expect(updated.meta.inherit_lived_month).toBeUndefined();
        expect(updated.meta.myset).toBe(3);
        expect(harness.reservedTurnStore.getGeneralTurn(1, 0).action).toBe('휴식');
        expect(harness.getCollectedLogs().some((log) => log.text.includes('악성유저'))).toBe(true);
    });

    it('deletes the troop row and releases members when a troop leader resigns', async () => {
        const leader = makeGeneral({ troopId: 1 });
        const member = makeGeneral({
            id: 2,
            name: '부대원',
            troopId: 1,
            turnTime: new Date(start.getTime() + 10 * 60_000),
        });
        const snapshot = makeSnapshot(leader, {
            generals: [member],
            troops: [{ id: 1, nationId: 1, name: '테스트군' }],
        });
        snapshot.nations[0]!.meta.gennum = 2;
        const harness = await createTurnTestHarness({
            snapshot,
            state: makeState(),
            schedule,
            map,
        });
        harness.reservedTurnStore.getGeneralTurns(1)[0] = { action: 'che_하야', args: {} };

        await harness.runOneTick({ maxGenerals: 1 });

        expect(harness.world.getGeneralById(1)?.troopId).toBe(0);
        expect(harness.world.getGeneralById(2)?.troopId).toBe(0);
        expect(harness.world.getTroopById(1)).toBeNull();
        expect(harness.world.consumeDirtyState().deletedTroops).toEqual([1]);
    });
});

describe('city development beyond capacity', () => {
    it('can buy a 6000-security weapon for about a year after two years of small-city development', async () => {
        const generals = Array.from({ length: 5 }, (_, i) =>
            makeGeneral({
                id: i + 1,
                officerLevel: i === 0 ? 12 : 1,
                stats: { leadership: 70, strength: 80, intelligence: 15 },
                gold: 30_000,
                rice: 10_000,
                meta: { killturn: 800, belong: 10 },
            })
        );
        const snapshot = makeSnapshot(generals[0]!, { generals: generals.slice(1) });
        const city = snapshot.cities[0]!;
        snapshot.cities[0] = {
            ...city,
            level: 5,
            security: 4_000,
            securityMax: 4_000,
            meta: { ...city.meta, trust: 100 },
        };
        snapshot.nations[0] = { ...snapshot.nations[0]!, chiefGeneralId: 1, meta: { rate: 20, gennum: 5 } };
        const state = makeState();
        state.meta.hiddenSeed = 'city-overcap-v1-0';
        const h = await createTurnTestHarness({ snapshot, state, schedule, map });
        const readings: number[] = [];
        for (let month = 1; month <= 36; month++) {
            for (const general of generals) {
                const turns = h.reservedTurnStore.getGeneralTurns(general.id);
                turns[0] = { action: month <= 24 ? 'che_치안강화' : '휴식', args: {} };
                if ((month === 25 && general.id === 1) || (month === 36 && general.id === 2)) {
                    turns[0] = { action: 'che_장비매매', args: { itemType: 'weapon', itemCode: 'che_무기_06_소부' } };
                }
            }
            await h.runOneTick();
            if (month % 6 === 0) readings.push(h.world.getCityById(1)!.security);
        }
        expect(readings).toEqual([4_612, 5_278, 5_772, 6_375, 6_087, 5_828]);
        expect(h.world.getGeneralById(1)?.role.items.weapon).toBe('che_무기_06_소부');
        expect(h.world.getGeneralById(2)?.role.items.weapon).toBe('che_무기_06_소부');
        h.reservedTurnStore.getGeneralTurns(3)[0] = {
            action: 'che_장비매매',
            args: { itemType: 'weapon', itemCode: 'che_무기_06_소부' },
        };
        await h.runOneTick();
        expect(h.world.getGeneralById(3)?.role.items.weapon).toBeNull();
        expect(h.world.peekDirtyState().logs.some((log) => log.text.includes('치안 수치가 부족합니다.'))).toBe(true);
    });

    it('keeps NPC development focused on actual shortages', async () => {
        const general = makeGeneral({ npcState: 2, stats: { leadership: 15, strength: 80, intelligence: 15 } });
        const snapshot = makeSnapshot(general);
        const city = { ...snapshot.cities[0]!, security: 3_000, wall: 1_100 };
        snapshot.cities[0] = city;
        const state = makeState();
        const h = await createTurnTestHarness({ snapshot, state, schedule, map });
        const commandEnv = buildCommandEnv(snapshot.scenarioConfig);
        const definitions = await buildReservedTurnDefinitions({
            env: commandEnv,
            commandProfile: DEFAULT_TURN_COMMAND_PROFILE,
            defaultActionKey: '휴식',
        });
        const ai = new GeneralAI({
            general,
            city,
            world: state,
            worldRef: h.world,
            reservedTurnProvider: h.reservedTurnStore,
            scenarioConfig: snapshot.scenarioConfig,
            commandEnv,
            generalDefinitions: definitions.general,
            nationDefinitions: definitions.nation,
            generalFallback: definitions.general.get('휴식')!,
            nationFallback: definitions.nation.get('휴식')!,
        });
        ai.genType = 1;
        expect(ai.calcCityDevelRate(city).secu[0]).toBe(1);
        expect(ai.calcNationDevelopedRate().def).toBe(0.5);
        expect(do일반내정(ai)?.action).toBe('che_수비강화');
        ai.city = { ...city, defence: 1_100 };
        expect(do일반내정(ai)).toBeNull();
    });

    it.each([
        ['che_농지개간', 'agriculture'],
        ['che_상업투자', 'commerce'],
        ['che_치안강화', 'security'],
        ['che_수비강화', 'defence'],
        ['che_성벽보수', 'wall'],
        ['che_정착장려', 'population'],
    ] as const)(
        '%s discounts only new excess and preserves the roll, cost and general rewards',
        async (action, key) => {
            const execute = async (remaining: number) => {
                const snapshot = makeSnapshot(makeGeneral());
                const city = snapshot.cities[0]!;
                const current = city[`${key}Max`] - remaining;
                city[key] = current;
                const draws: number[] = [];
                const harness = await createTurnTestHarness({
                    snapshot,
                    state: makeState(),
                    schedule,
                    map,
                    commandRngFactory: () => {
                        const rng = new RandUtil(new ConstantRNG(1));
                        rng.nextFloat1 = () => {
                            const roll = draws.length === 1 ? 0.5 : 0.75;
                            draws.push(roll);
                            return roll;
                        };
                        return rng;
                    },
                });
                harness.reservedTurnStore.getGeneralTurns(1)[0] = { action, args: {} };
                await harness.runOneTick();
                const gain = harness.world.getCityById(1)![key] - current;
                const logs = harness.world.peekDirtyState().logs;
                expect(logs.some((log) => log.text.includes(`<C>${gain.toLocaleString()}</>`))).toBe(true);
                expect(logs.some((log) => log.text.includes('충분합니다.'))).toBe(false);
                const { gold, rice, experience, dedication, meta } = harness.world.getGeneralById(1)!;
                return { gain, draws, gold, rice, experience, dedication, meta };
            };
            const normal = await execute(key === 'population' ? 10_000 : 1_000);
            expect(normal.gain).toBeGreaterThan(10);
            expect(normal.dedication).toBeGreaterThan(0);
            expect(normal.draws.length).toBeGreaterThanOrEqual(2);
            expect(normal.gold).toBe(key === 'population' ? 2_000 : 1_900);
            expect(normal.rice).toBe(key === 'population' ? 1_800 : 2_000);
            for (const remaining of [10, 0, -2_000]) {
                const full = Math.max(0, remaining);
                expect(await execute(remaining)).toEqual({
                    ...normal,
                    gain: full + Math.round((normal.gain - full) / 4),
                });
            }
        }
    );

    it.each([
        ['che_치안강화', '자금이 모자랍니다.'],
        ['che_정착장려', '군량이 모자랍니다.'],
    ])('keeps the resource requirement for %s', async (action, message) => {
        const snapshot = makeSnapshot(makeGeneral({ gold: 0, rice: 0 }));
        const city = snapshot.cities[0]!;
        city.security = 1_200;
        city.population = 55_000;
        const h = await createTurnTestHarness({ snapshot, state: makeState(), schedule, map });
        h.reservedTurnStore.getGeneralTurns(1)[0] = { action, args: {} };
        await h.runOneTick();
        expect(h.world.getCityById(1)).toMatchObject({ security: 1_200, population: 55_000 });
        expect(h.world.peekDirtyState().logs.some((log) => log.text.includes(message))).toBe(true);
    });
});
