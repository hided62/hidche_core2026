import type { PersonalStrategy } from '@sammo-ts/common';
import { loadScenarioDefinitionById } from '../src/scenario/scenarioLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { finalizeLogEntry, type TurnSchedule } from '@sammo-ts/logic';
import type { TurnGeneral, TurnWorldSnapshot, TurnWorldState } from '../src/turn/types.js';
import { InMemoryTurnWorld } from '../src/turn/inMemoryWorld.js';
import { InMemoryReservedTurnStore } from '../src/turn/reservedTurnStore.js';
import { createReservedTurnHandler } from '../src/turn/reservedTurnHandler.js';
import { InMemoryTurnProcessor } from '../src/turn/inMemoryTurnProcessor.js';
// Inline MINIMAL_MAP to avoid cross-package relative import issues
const MINIMAL_MAP = {
    id: 'minimal_map',
    name: '최소형맵',
    cities: [
        {
            id: 1,
            name: '소성A',
            level: 1,
            region: 1,
            position: { x: 50, y: 10 },
            connections: [2, 3, 5, 6, 8],
            max: { population: 20000, agriculture: 2000, commerce: 2000, security: 2000, defence: 500, wall: 500 },
            initial: { population: 5000, agriculture: 100, commerce: 100, security: 100, defence: 100, wall: 100 },
        },
        {
            id: 2,
            name: '중성B',
            level: 2,
            region: 2,
            position: { x: 20, y: 30 },
            connections: [1, 4, 5, 6, 9],
            max: { population: 30000, agriculture: 3000, commerce: 3000, security: 3000, defence: 600, wall: 600 },
            initial: { population: 8000, agriculture: 200, commerce: 200, security: 200, defence: 200, wall: 200 },
        },
        // ... (other cities if needed, but test only uses 1 and 2)
    ],
    defaults: { trust: 50, trade: 100, supplyState: 1, frontState: 0 },
};

// --- Mocks & Helpers ---

const mockDate = new Date('0189-01-01T00:00:00Z');

// We need a mock Prisma client that satisfies the shape required by InMemoryReservedTurnStore
// It expects { generalTurn: { findMany, deleteMany, createMany }, nationTurn: { ... } }
const createMockPrisma = (initialGeneralRows: any[] = [], initialNationRows: any[] = []) => {
    let generalRows = [...initialGeneralRows];
    let nationRows = [...initialNationRows];
    return {
        generalTurn: {
            findMany: vi.fn(async ({ where } = {}) => {
                if (where?.generalId) {
                    return generalRows
                        .filter((r) => r.generalId === where.generalId)
                        .sort((a, b) => a.turnIdx - b.turnIdx);
                }
                return generalRows;
            }),
            deleteMany: vi.fn(async ({ where } = {}) => {
                if (where?.generalId) {
                    generalRows = generalRows.filter((r) => r.generalId !== where.generalId);
                }
                return { count: 0 };
            }),
            createMany: vi.fn(async ({ data }) => {
                if (Array.isArray(data)) {
                    generalRows.push(...data);
                }
                return { count: data.length };
            }),
        },
        nationTurn: {
            findMany: vi.fn(async ({ where } = {}) => {
                if (where?.nationId && where?.officerLevel) {
                    return nationRows
                        .filter((row) => row.nationId === where.nationId && row.officerLevel === where.officerLevel)
                        .sort((left, right) => left.turnIdx - right.turnIdx);
                }
                return nationRows;
            }),
            deleteMany: vi.fn(async ({ where } = {}) => {
                if (where?.nationId && where?.officerLevel) {
                    nationRows = nationRows.filter(
                        (row) => row.nationId !== where.nationId || row.officerLevel !== where.officerLevel
                    );
                }
                return { count: 0 };
            }),
            createMany: vi.fn(async ({ data }) => {
                if (Array.isArray(data)) {
                    nationRows.push(...data);
                }
                return { count: data.length };
            }),
        },
    };
};

describe('Reserved Turn Execution Integration', () => {
    const createStrategyRunner = async () => {
        const event = await loadScenarioDefinitionById(917);
        const base = await loadScenarioDefinitionById(1);
        return async (
            energy: number,
            enabled = true,
            initial = 100,
            action = 'che_농지개간',
            month = 1,
            {
                autorun,
                front = false,
                population = 5000,
                tech = 0,
                gennum = 1,
                trust = 50,
            }: {
                autorun?: PersonalStrategy;
                front?: boolean;
                trust?: number;
                population?: number;
                tech?: number;
                gennum?: number;
            } = {}
        ) => {
            const scenarioConfig = enabled ? event.config : base.config;
            const general: TurnGeneral = {
                id: 1,
                name: '장수',
                userId: 'che5-officer',
                nationId: 1,
                cityId: 1,
                troopId: 0,
                stats: autorun
                    ? { leadership: 20, strength: 20, intelligence: 80 }
                    : { leadership: 80, strength: 80, intelligence: 80 },
                turnTime: mockDate,
                role: {
                    items: { horse: null, weapon: null, book: null, item: null },
                    personality: null,
                    specialDomestic: null,
                    specialWar: null,
                },
                triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
                meta: {
                    killturn: 800,
                    max_domestic_critical: 7,
                    ...(autorun ? { autorun_limit: 9999 } : {}),
                    personalStrategy: { energy, guardTurns: 0, lastMonth: 2000 },
                },
                officerLevel: 1,
                experience: 0,
                dedication: 0,
                injury: 0,
                gold: 2000,
                rice: 2000,
                crew: 0,
                crewTypeId: 0,
                train: 0,
                atmos: 0,
                age: 30,
                npcState: 0,
            };
            const snapshot: TurnWorldSnapshot = {
                generals: [general],
                map: MINIMAL_MAP,
                scenarioConfig,
                troops: [],
                diplomacy: [],
                events: [],
                initialEvents: [],
                cities: [
                    {
                        id: 1,
                        name: '도시',
                        nationId: 1,
                        level: 1,
                        state: 0,
                        population,
                        populationMax: 20000,
                        agriculture: initial,
                        agricultureMax: 1000,
                        commerce: autorun ? 1000 : initial,
                        commerceMax: 1000,
                        security: initial,
                        securityMax: 1000,
                        defence: initial,
                        defenceMax: 1000,
                        wall: initial,
                        wallMax: 1000,
                        supplyState: 1,
                        frontState: front ? 1 : 0,
                        meta: { trust },
                    },
                ],
                nations: [
                    {
                        id: 1,
                        name: '나라',
                        color: '#000000',
                        capitalCityId: front ? null : 1,
                        chiefGeneralId: null,
                        gold: 10000,
                        rice: 10000,
                        power: 0,
                        level: 1,
                        typeCode: 'che_중립',
                        meta: { tech: autorun ? 99999 : tech, gennum },
                    },
                ],
            };
            const store = new InMemoryReservedTurnStore(createMockPrisma(), {
                maxGeneralTurns: 30,
                maxNationTurns: 12,
            });
            store.setGeneralTurn(1, 0, {
                action,
                args: {},
                personalStrategy: autorun ?? (action === 'che_출병' ? 'attack' : 'domestic'),
            });
            store.setGeneralTurn(1, 1, { action: '휴식', args: {}, personalStrategy: 'guard' });
            store.setGeneralTurn(1, 2, { action: '휴식', args: {}, personalStrategy: 'guard' });
            const state: TurnWorldState = {
                id: 1,
                currentYear: 189,
                currentMonth: month,
                tickSeconds: 600,
                lastTurnTime: mockDate,
                meta: { develcost: 20, ...(autorun ? { autorun_user: { options: { develop: true } } } : {}) },
            };
            let world: InMemoryTurnWorld | null = null;
            const handler = await createReservedTurnHandler({
                reservedTurns: store,
                scenarioConfig,
                map: MINIMAL_MAP,
                getWorld: () => world,
            });
            world = new InMemoryTurnWorld(state, snapshot, {
                schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
                generalTurnHandler: handler,
            });
            const step = () => {
                world!.executeGeneralTurn(world!.getGeneralById(1)!);
                return world!.getGeneralById(1)!;
            };
            const actor = step();
            return {
                actor,
                step,
                city: world.getCityById(1)!,
                nation: world.getNationById(1)!,
                logs: () =>
                    world!
                        .peekDirtyState()
                        .logs.map((log) => log.text)
                        .join('\n'),
                store,
            };
        };
    };

    it.each(['che_정착장려', 'che_기술연구', 'che_주민선정'])(
        'applies encouragement once on %s while keeping the normal cost and unboosted rewards',
        async (action) => {
            const run = await createStrategyRunner();
            const plain = await run(47, false, 100, action);
            const unfunded = await run(47, true, 100, action);
            const planned = await run(48, true, 100, action);
            expect(plain.logs()).not.toContain('비책');
            expect(unfunded.logs()).toContain('비책 「독려」 생략 · 기력 부족');
            expect(unfunded.city).toEqual(plain.city);
            expect(unfunded.nation).toEqual(plain.nation);
            expect(unfunded.actor).toEqual(plain.actor);
            expect(planned.logs()).toContain('<S>성공</>');
            expect(planned.logs().match(/비책 「독려」 발동/g)).toHaveLength(1);
            expect(planned.actor).toMatchObject({
                gold: plain.actor.gold,
                rice: plain.actor.rice,
                meta: { personalStrategy: { energy: 0 } },
            });
            if (action === 'che_정착장려') {
                expect(plain.city.population).toBe(5310);
                expect(planned.city.population).toBe(9046);
                expect(planned.logs()).toContain('주민이 <C>4,046</>명 증가');
                expect(planned.actor).toMatchObject({
                    dedication: 238,
                    experience: 167,
                    meta: { max_domestic_critical: 126 },
                });
            } else if (action === 'che_기술연구') {
                expect(plain.nation.meta.tech).toBeCloseTo(1.6);
                expect(planned.nation.meta.tech).toBeCloseTo(23.29);
                expect(planned.logs()).toContain('<C>233</> 상승'); // 실제 증가량 23.29가 아니라 독려 반영 점수 137 × 1.7
                expect(planned.actor).toMatchObject({
                    dedication: 137,
                    experience: 96,
                    meta: { max_domestic_critical: 75.5 },
                });
            } else {
                // 이 달은 원래 성공한다. 민심의 소수점과 기존 장수 보상을 유지한다.
                expect(planned.city.meta.trust).toBeCloseTo(50 + (Number(plain.city.meta.trust) - 50) * 1.7, 9);
                expect(planned.logs()).toContain('<C>29.9</> 상승');
                expect(planned.actor).toMatchObject({
                    dedication: 176,
                    experience: 123,
                    meta: { max_domestic_critical: plain.actor.meta.max_domestic_critical },
                });
            }
        }
    );

    it('respects population overflow, the research divisor and the public trust limit', async () => {
        const run = await createStrategyRunner();
        const settlement = await run(48, true, 100, 'che_정착장려', 1, { population: 19998 });
        expect(settlement.city.population).toBe(21011); // 20,000 + (4,046 - 2) / 4
        expect(settlement.actor.dedication).toBe(238);
        const research = await run(48, true, 100, 'che_기술연구', 1, { tech: 12000, gennum: 20 });
        expect(research.nation.meta.tech).toBeCloseTo(12000 + (137 * 1.7) / 4 / 20, 9);
        expect(research.actor.dedication).toBe(137);
        expect(research.logs()).toContain('<C>233</> 상승'); // 기술 제한·장수 수 나눗셈은 로그 점수에 반영하지 않음
        const full = await run(48, true, 100, 'che_주민선정', 1, { trust: 100 });
        expect(full.city.meta.trust).toBe(100);
        expect(full.logs()).toContain('주민 선정은 충분합니다.');
        expect(full.actor.meta.personalStrategy).toMatchObject({ energy: 48 });
        const natural = await run(48, true, 100, 'che_주민선정', 1, { trust: 99 });
        expect(natural.city.meta.trust).toBe(100);
        expect(natural.actor.meta.personalStrategy).toMatchObject({ energy: 48 });
        expect(natural.logs()).toContain('비책 「독려」 생략 · 이미 성공');
        const forced = await run(48, true, 100, 'che_주민선정', 3, { trust: 99 });
        expect(forced.city.meta.trust).toBe(100);
        expect(forced.logs()).toContain('<S>성공</>하여 <C>1.0</> 상승');
        expect(forced.actor.meta.personalStrategy).toMatchObject({ energy: 0 });
    });

    it('guarantees development successes and rewards, expires guard on T+3 and skips unfunded or invalid orders', async () => {
        const run = await createStrategyRunner();
        // 동일한 시드에서 보통·실패·성공 각각을 확인한다. 보상과 연속 성공에는 +70%를 곱하지 않는다.
        for (const [action, field, original, success] of [
            ['che_농지개간', 'agriculture', 53, 132],
            ['che_상업투자', 'commerce', 15, 131],
            ['che_치안강화', 'security', 41, 90],
            ['che_수비강화', 'defence', 17, 142],
            ['che_성벽보수', 'wall', 139, 139],
        ] as const) {
            const plain = await run(48, false, 100, action);
            const planned = await run(48, true, 100, action);
            expect(plain.logs()).not.toContain('비책');
            expect(plain.city[field], action).toBe(100 + original);
            expect(planned.city[field], action).toBe(Math.round(100 + success * 1.7));
            expect(planned.logs(), action).toContain(`<S>성공</>하여 <C>${planned.city[field] - 100}</> 상승`);
            expect(planned.logs(), action).toMatch(/비책 「독려」 발동$/m);
            const { gold, rice, turnTime } = plain.actor;
            const streak = 7 + success / 2;
            expect(planned.actor, action).toMatchObject({
                gold,
                rice,
                turnTime,
                experience: Math.round(success * 0.7),
                dedication: success,
                meta: { max_domestic_critical: streak, personalStrategy: { energy: 0 } },
                inheritancePoints: { max_domestic_critical: streak },
            });

            const over = await run(48, true, 1200, action);
            const unfunded = await run(47, true, 1200, action);
            const gain = Math.round((success * 1.7) / 4);
            expect(over.city[field], action).toBe(1200 + gain);
            expect(unfunded.city[field], action).toBe(1200 + Math.round(original / 4));
            expect(over.logs(), action).toContain(`<C>${gain}</> 상승`);
            expect(over.logs(), action).toMatch(/비책 「독려」 발동$/m);
            expect(over.actor, action).toEqual(planned.actor);
            expect(unfunded.actor.meta.personalStrategy, action).toMatchObject({ energy: 47 });
        }
        // 수도가 아닌 전선은 농업 증가량만 절반으로 줄인다. 보상은 원래 성공 점수 132를 유지한다.
        const front = await run(48, true, 100, 'che_농지개간', 1, { front: true });
        expect(front.city.agriculture).toBe(212);
        expect(front.logs()).toContain('<C>112</> 상승');
        expect(front.actor).toMatchObject({ experience: 92, dedication: 132, meta: { max_domestic_critical: 73 } });
        // 독려가 발동하지 않으면 전선 보정 전 점수를 쓰는 기존 기록을 유지한다.
        for (const enabled of [false, true]) {
            const plainFront = await run(47, enabled, 100, 'che_농지개간', 1, { front: true });
            expect(plainFront.city.agriculture).toBe(127);
            expect(plainFront.logs()).toContain('<C>53</> 상승');
        }
        const insufficient = await run(47, true, 100, 'che_농지개간', 6);
        const failedRoll = await run(47, false, 100, 'che_농지개간', 6);
        expect(insufficient.logs()).toContain('비책 「독려」 생략 · 기력 부족 (필요 48, 보유 47)');
        expect(insufficient.logs()).toContain('ev_failed');
        expect(insufficient.actor).toEqual(failedRoll.actor);
        expect(insufficient.city).toEqual(failedRoll.city);
        expect(insufficient.actor.meta.personalStrategy).toMatchObject({ energy: 47 });
        const rescued = await run(48, true, 100, 'che_농지개간', 6);
        expect(rescued.logs()).toContain('<S>성공</>');
        expect(rescued.logs()).not.toContain('ev_failed');
        expect(rescued.city.agriculture).toBe(353);
        expect(rescued.actor).toMatchObject({
            dedication: 149,
            experience: 104,
            meta: { max_domestic_critical: 81.5, personalStrategy: { energy: 0 } },
            inheritancePoints: { max_domestic_critical: 81.5 },
        });
        const boosted = await run(200);
        expect(boosted.actor.meta.personalStrategy).toMatchObject({ energy: 152 });
        expect(boosted.store.getGeneralTurn(1, 0)).toMatchObject({ action: '휴식', personalStrategy: 'guard' });
        for (const guardTurns of [3, 2, 1, 0])
            expect(boosted.step().meta.personalStrategy).toMatchObject({ energy: 104, guardTurns });
        expect(boosted.logs()).toMatch(/비책 「응전」 발동$/m);
        expect(boosted.logs()).toContain('비책 「응전」 만료 · 방어전 없이 3턴이 지났습니다.');
        expect(boosted.logs()).toContain('비책 「응전」 생략 · 이미 응전 태세입니다.');
        // 성공 점수 132에 독려를 더한 224.4에서 한도까지 남은 양만 온전히 반영한다.
        const crossedByBonus = await run(48, true, 800);
        expect(crossedByBonus.city.agriculture).toBe(1006);
        expect(crossedByBonus.actor).toMatchObject({ experience: 92, dedication: 132 });
        expect(crossedByBonus.logs()).toContain('<C>206</> 상승');
        expect(crossedByBonus.logs()).toMatch(/비책 「독려」 발동$/m);
        const forcedAtCap = await run(48, true, 999);
        expect(forcedAtCap.city.agriculture).toBe(1056);
        expect(forcedAtCap.actor.meta.personalStrategy).toMatchObject({ energy: 0 });
        expect(forcedAtCap.actor.dedication).toBe(132);
        expect(forcedAtCap.logs()).toContain('<C>57</> 상승');
        expect(forcedAtCap.logs()).toMatch(/비책 「독려」 발동$/m);
        const naturalAtCap = await run(48, true, 999, 'che_농지개간', 2);
        expect(naturalAtCap.city.agriculture).toBe(1059);
        expect(naturalAtCap.actor.dedication).toBe(140);
        expect(naturalAtCap.actor.meta.personalStrategy).toMatchObject({ energy: 0 });
        expect(naturalAtCap.logs()).toMatch(/비책 「독려」 발동$/m);
        const fullCity = await run(48, true, 1000);
        expect(fullCity.city.agriculture).toBe(1056);
        expect(fullCity.actor).toMatchObject({
            dedication: 132,
            experience: 92,
            meta: { personalStrategy: { energy: 0 } },
        });
        expect(fullCity.logs()).toContain('비책 「독려」 발동');
        expect(fullCity.logs()).not.toContain('상한 도달');
        const failed = await run(48, true, 100, 'che_출병');
        expect(failed.actor.meta.personalStrategy).toMatchObject({ energy: 48 });
        expect(failed.logs()).toContain('비책 「맹공」 생략');

        // 같은 휴식 칸의 독려를 자율행동이 선택한 실제 명령으로 판정한다.
        const rest = await run(48, true, 100, '휴식');
        expect(rest.actor.meta.personalStrategy).toMatchObject({ energy: 48 });
        expect(rest.logs()).toContain('비책 「독려」 생략 · 「휴식」 실행');
        const auto = await run(48, true, 100, '휴식', 1, { autorun: 'domestic' });
        expect(auto.logs()).toMatch(/비책 「독려」 발동$/m);
        expect(auto.actor.dedication).toBeGreaterThan(0);
        expect(auto.store.getGeneralTurn(1, 0)).toMatchObject({ action: '휴식', personalStrategy: 'guard' });
        expect(auto.actor.meta.personalStrategy).toMatchObject({ energy: 0 });
        expect(auto.city.agriculture).toBe(Math.round(100 + auto.actor.dedication * 1.7));
        expect(auto.logs()).toContain(`<C>${auto.city.agriculture - 100}</> 상승`);
        const insufficientAuto = await run(47, true, 100, '휴식', 1, { autorun: 'domestic' });
        const disabledAuto = await run(47, false, 100, '휴식', 1, { autorun: 'domestic' });
        expect(insufficientAuto.logs()).toContain('비책 「독려」 생략 · 기력 부족');
        expect(disabledAuto.logs()).not.toContain('비책');
        expect(insufficientAuto.actor).toEqual(disabledAuto.actor);
        expect(insufficientAuto.city).toEqual(disabledAuto.city);
        const prepared = await run(48, true, 100, '휴식', 1, { autorun: 'attack' });
        expect(prepared.logs()).toContain('비책 「맹공」 발동');
        expect(prepared.actor.meta.personalStrategy).toMatchObject({ energy: 0, attackTurns: 4 });
        expect(prepared.city).toEqual(disabledAuto.city);
        for (const attackTurns of [3, 2, 1]) {
            expect(prepared.step().meta.personalStrategy).toMatchObject({ energy: 0, attackTurns });
        }
        expect(prepared.step().meta.personalStrategy).toMatchObject({ energy: 48, attackTurns: 0 });
        expect(prepared.logs()).toContain('비책 「맹공」 만료 · 기력 48 환급');
        expect(prepared.step().meta.personalStrategy).toMatchObject({ energy: 48, attackTurns: 0 });
        expect(prepared.logs().match(/비책 「맹공」 만료/g)).toHaveLength(1);
        const guard = await run(48, true, 100, '휴식', 1, { autorun: 'guard' });
        expect(guard.actor.meta.personalStrategy).toMatchObject({ energy: 0, guardTurns: 3 });
        expect(guard.city).toEqual(disabledAuto.city);
    });

    it('records strategy activation before the command result and omission after it', async () => {
        const run = await createStrategyRunner();
        const lines = (runner: { logs: () => string }) => runner.logs().split('\n');
        const domesticResult = [expect.stringContaining('농지 개간을'), expect.stringContaining('승급')];
        const restResult = '아무것도 실행하지 않았습니다.';

        const activated = await run(200);
        expect(lines(activated)).toEqual(['비책 「독려」 발동', ...domesticResult]);
        const stepLines = () => {
            const recorded = lines(activated).length;
            activated.step();
            return lines(activated).slice(recorded);
        };
        expect(stepLines()).toEqual(['비책 「응전」 발동', restResult]);
        expect(stepLines()).toEqual([
            restResult,
            expect.stringContaining('비책 「응전」 생략 · 이미 응전 태세입니다.'),
        ]);
        expect(stepLines()).toEqual([restResult]);
        // 턴을 시작할 때 남는 만료 줄은 새 발동 줄보다도 앞선다.
        activated.store.setGeneralTurn(1, 0, { action: '휴식', args: {}, personalStrategy: 'guard' });
        expect(stepLines()).toEqual([expect.stringContaining('비책 「응전」 만료'), '비책 「응전」 발동', restResult]);

        const insufficient = await run(47);
        expect(lines(insufficient)).toEqual([
            ...domesticResult,
            expect.stringContaining('비책 「독려」 생략 · 기력 부족'),
        ]);
    });

    it('should execute reserved turns and update world state', async () => {
        // 1. Setup World Data
        const generals: TurnGeneral[] = [
            {
                id: 1,
                name: 'General_0',
                nationId: 1,
                cityId: 1,
                troopId: 0,
                stats: { leadership: 80, strength: 80, intelligence: 80 },
                turnTime: mockDate,
                role: {
                    items: { horse: null, weapon: null, book: null, item: null },
                    personality: null,
                    specialDomestic: null,
                    specialWar: null,
                },
                triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
                meta: { killturn: 800 },
                officerLevel: 5,
                experience: 0,
                dedication: 0,
                injury: 0,
                gold: 2000,
                rice: 2000,
                crew: 0,
                crewTypeId: 0,
                train: 0,
                atmos: 0,
                age: 30,
                npcState: 0,
            },
            {
                id: 2,
                name: 'General_1',
                nationId: 1,
                cityId: 1,
                troopId: 0,
                stats: { leadership: 80, strength: 80, intelligence: 80 },
                turnTime: mockDate,
                role: {
                    items: { horse: null, weapon: null, book: null, item: null },
                    personality: null,
                    specialDomestic: null,
                    specialWar: null,
                },
                triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
                meta: { killturn: 800 },
                officerLevel: 5,
                experience: 0,
                dedication: 0,
                injury: 0,
                gold: 2000,
                rice: 2000,
                crew: 0,
                crewTypeId: 0,
                train: 0,
                atmos: 0,
                age: 30,
                npcState: 0,
            },
        ];

        const cities = [
            {
                id: 1,
                name: 'City_1',
                nationId: 1,
                viewName: 'City_1',
                agric: 100, // old prop name check? No, interface uses agriculture
                agriculture: 100,
                agricultureMax: 2000,
                commerce: 100,
                commerceMax: 2000,
                security: 100,
                securityMax: 100,
                def: 100,
                defMax: 100,
                wall: 100,
                wallMax: 100,
                pop: 10000,
                popMax: 50000,
                trust: 50,
                supplyState: 1, // Correct property name
                frontState: 0,
                tradepoint: 0,
                meta: {},
            },
            {
                id: 2,
                name: 'City_2',
                nationId: 1,
                viewName: 'City_2',
                agriculture: 100,
                agricultureMax: 2000,
                commerce: 100,
                commerceMax: 2000,
                security: 100,
                securityMax: 100,
                def: 100,
                defMax: 100,
                wall: 100,
                wallMax: 100,
                pop: 10000,
                popMax: 50000,
                trust: 50,
                supplyState: 1, // Correct property name
                frontState: 0,
                tradepoint: 0,
                meta: {},
            },
        ];

        const nations = [
            {
                id: 1,
                name: 'TestNation',
                color: '#FF0000',
                capitalCityId: 1,
                chiefGeneralId: 1,
                gold: 10000,
                rice: 10000,
                power: 0,
                level: 1,
                typeCode: 'che_def',
                meta: {},
            },
        ];

        const snapshot: TurnWorldSnapshot = {
            generals: generals as any,
            cities: cities as any,
            nations: nations as any,
            troops: [],
            diplomacy: [],
            events: [],
            initialEvents: [],
            map: MINIMAL_MAP,
            scenarioConfig: {
                stat: { total: 300, min: 10, max: 100, npcTotal: 150, npcMax: 50, npcMin: 10, chiefMin: 70 },
                iconPath: '',
                map: {},
                const: {},
                environment: { mapName: 'minimal', unitSet: 'default' },
            },
            scenarioMeta: {
                startYear: 189,
                // Add other required props if any
            } as any,
            unitSet: {
                // mock unit set
            } as any,
        };

        const state: TurnWorldState = {
            id: 1,
            currentYear: 189,
            currentMonth: 1,
            tickSeconds: 600,
            lastTurnTime: mockDate,
            meta: {},
        };

        const schedule: TurnSchedule = {
            entries: [{ startMinute: 0, tickMinutes: 10 }],
        };

        // 2. Setup Reserved Turns
        // Gen 1: Agriculture (x2) -> Move City 2
        // Gen 2: Commerce (x2) -> Train
        const initialRows = [
            { generalId: 1, turnIdx: 0, actionCode: 'che_농지개간', arg: {} },
            { generalId: 1, turnIdx: 1, actionCode: 'che_농지개간', arg: {} },
            { generalId: 1, turnIdx: 2, actionCode: 'che_이동', arg: { destCityId: 2 } },

            { generalId: 2, turnIdx: 0, actionCode: 'che_상업투자', arg: {} },
            { generalId: 2, turnIdx: 1, actionCode: 'che_상업투자', arg: {} },
            { generalId: 2, turnIdx: 2, actionCode: 'che_훈련', arg: {} },
        ];

        const mockPrisma = createMockPrisma(initialRows);
        const reservedTurnStore = new InMemoryReservedTurnStore(mockPrisma as any, {
            maxGeneralTurns: 10,
            maxNationTurns: 10,
        });
        await reservedTurnStore.loadAll();

        // 3. Setup Handler & World (Circular dependency resolution)
        const wrapper = { world: null as InMemoryTurnWorld | null };

        const handler = await createReservedTurnHandler({
            reservedTurns: reservedTurnStore,
            scenarioConfig: snapshot.scenarioConfig,
            scenarioMeta: snapshot.scenarioMeta,
            map: MINIMAL_MAP,
            unitSet: snapshot.unitSet,
            getWorld: () => wrapper.world,
        });

        const world = new InMemoryTurnWorld(state, snapshot, {
            schedule,
            generalTurnHandler: handler,
        });
        wrapper.world = world;

        // 4. Run Execution Loop (3 Turns)
        const limitTurns = 3;
        for (let i = 0; i < limitTurns; i++) {
            const activeGenerals = world.listGenerals();

            // In real engine, we might sort by turn time.
            // Here assuming synchronous execution for test simplicity
            for (const gen of activeGenerals) {
                world.executeGeneralTurn(gen);
            }

            // Flush changes to mock DB (simulate persistence)
            await reservedTurnStore.flushChanges();
        }

        // 5. Verify Results
        const finalGen1 = world.getGeneralById(1)!;
        const finalGen2 = world.getGeneralById(2)!;
        const finalCity1 = world.getCityById(1)!;

        // Gen 1 moved to City 2?
        expect(finalGen1.cityId).toBe(2);

        // Gen 2 stayed in City 1?
        expect(finalGen2.cityId).toBe(1);

        // 레거시 내정식은 고정 증가량이 아니라 능력치·경험·난수·치명 배율을 사용한다.
        expect(finalCity1.agriculture).toBe(210);

        // 레거시 상업 투자식(지력·민심·경험·난수·치명 배율)을 고정 seed로 계산한 결과.
        expect(finalCity1.commerce).toBe(124);

        // Gen 1 reserved turns should be shifted and empty/default
        const gen1Turns = reservedTurnStore.getGeneralTurns(1);
        expect(gen1Turns[0].action).toBe('휴식'); // Since we consumed 3 turns, next should be rest (default)
        // Wait, initial had 3 items. After 3 turns:
        // Turn 0 exec -> Shift -1
        // Turn 1 exec -> Shift -1
        // Turn 2 exec -> Shift -1
        // Turns should indeed be empty/default now.
    });

    it('should log invalid argument failures without appending rest', async () => {
        const invalidSnapshot: TurnWorldSnapshot = {
            generals: [
                {
                    id: 1,
                    name: 'Fallback_General',
                    nationId: 1,
                    cityId: 1,
                    troopId: 0,
                    stats: { leadership: 80, strength: 80, intelligence: 80 },
                    turnTime: mockDate,
                    role: {
                        items: { horse: null, weapon: null, book: null, item: null },
                        personality: null,
                        specialDomestic: null,
                        specialWar: null,
                    },
                    triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
                    meta: { killturn: 800 },
                    officerLevel: 5,
                    experience: 0,
                    dedication: 0,
                    injury: 0,
                    gold: 2000,
                    rice: 2000,
                    crew: 0,
                    crewTypeId: 0,
                    train: 0,
                    atmos: 0,
                    age: 30,
                    npcState: 0,
                } as TurnGeneral,
            ],
            cities: [
                {
                    id: 1,
                    name: 'City_1',
                    nationId: 1,
                    viewName: 'City_1',
                    agriculture: 100,
                    agricultureMax: 2000,
                    commerce: 100,
                    commerceMax: 2000,
                    security: 100,
                    securityMax: 100,
                    def: 100,
                    defMax: 100,
                    wall: 100,
                    wallMax: 100,
                    pop: 10000,
                    popMax: 50000,
                    trust: 50,
                    supplyState: 1,
                    frontState: 0,
                    tradepoint: 0,
                    meta: {},
                } as any,
            ],
            nations: [
                {
                    id: 1,
                    name: 'FallbackNation',
                    color: '#FF0000',
                    capitalCityId: 1,
                    chiefGeneralId: 1,
                    gold: 10000,
                    rice: 10000,
                    power: 0,
                    level: 1,
                    typeCode: 'che_def',
                    meta: {},
                } as any,
            ],
            troops: [],
            diplomacy: [],
            events: [],
            initialEvents: [],
            map: MINIMAL_MAP as any,
            scenarioConfig: {
                stat: { total: 300, min: 10, max: 100, npcTotal: 150, npcMax: 50, npcMin: 10, chiefMin: 70 },
                iconPath: '',
                map: {},
                const: {},
                environment: { mapName: 'minimal', unitSet: 'default' },
            },
            scenarioMeta: {
                startYear: 189,
            } as any,
            unitSet: {} as any,
        };

        const invalidState: TurnWorldState = {
            id: 1,
            currentYear: 189,
            currentMonth: 1,
            tickSeconds: 600,
            lastTurnTime: mockDate,
            meta: {},
        };

        const invalidRows = [{ generalId: 1, turnIdx: 0, actionCode: 'che_이동', arg: { destCityId: 'bad' } }];
        const invalidNationRows = [
            {
                nationId: 1,
                officerLevel: 5,
                turnIdx: 0,
                actionCode: 'che_천도',
                arg: { destCityId: 'bad' },
            },
        ];

        const mockPrisma = createMockPrisma(invalidRows, invalidNationRows);
        const reservedTurnStore = new InMemoryReservedTurnStore(mockPrisma as any, {
            maxGeneralTurns: 10,
            maxNationTurns: 10,
        });
        await reservedTurnStore.loadAll();

        const wrapper = { world: null as InMemoryTurnWorld | null };
        const handler = await createReservedTurnHandler({
            reservedTurns: reservedTurnStore,
            scenarioConfig: invalidSnapshot.scenarioConfig,
            scenarioMeta: invalidSnapshot.scenarioMeta,
            map: MINIMAL_MAP,
            unitSet: invalidSnapshot.unitSet,
            getWorld: () => wrapper.world,
        });

        const world = new InMemoryTurnWorld(invalidState, invalidSnapshot, {
            schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
            generalTurnHandler: handler,
        });
        wrapper.world = world;

        const processor = new InMemoryTurnProcessor(world, { tickMinutes: 10 });
        await processor.run(new Date(mockDate.getTime() + 10 * 60 * 1000), {
            budgetMs: 1000,
            maxGenerals: 100,
            catchUpCap: 10,
        });

        const dirty = world.consumeDirtyState();
        expect(world.getGeneralById(1)!.cityId).toBe(1);
        expect(dirty.logs.find((log) => log.text.includes('인자가 올바르지 않습니다. 천도 실패.'))).toMatchObject({
            scope: 'GENERAL',
            category: 'ACTION',
            generalId: 1,
        });
        expect(dirty.logs.find((log) => log.text.includes('인자가 올바르지 않습니다. 이동 실패.'))).toMatchObject({
            scope: 'GENERAL',
            category: 'ACTION',
            generalId: 1,
        });
        const personalActionLogs = dirty.logs.filter((log) => log.scope === 'GENERAL' && log.category === 'ACTION');
        expect(personalActionLogs.length).toBeGreaterThan(0);
        expect(personalActionLogs.every((log) => log.generalId === 1)).toBe(true);
        expect(
            personalActionLogs.map((log) =>
                finalizeLogEntry(log, { year: invalidState.currentYear, month: invalidState.currentMonth })
            )
        ).not.toContain(null);
        expect(dirty.logs.some((log) => log.text.includes('아무것도 실행하지 않았습니다.'))).toBe(false);
    });

    it.each([
        { label: 'a directly entered turn', npcState: 0, supplied: true },
        { label: 'an isolated player turn', npcState: 0, supplied: false },
        { label: 'a queued NPC turn', npcState: 2, supplied: true },
        { label: 'an isolated NPC turn', npcState: 2, supplied: false },
    ])('checks supply at full agriculture for $label', async ({ npcState, supplied }) => {
        const snapshot: TurnWorldSnapshot = {
            generals: [
                {
                    id: 1,
                    name: 'Fallback_General',
                    nationId: 1,
                    cityId: 1,
                    troopId: 0,
                    stats: { leadership: 80, strength: 80, intelligence: 80 },
                    turnTime: mockDate,
                    role: {
                        items: { horse: null, weapon: null, book: null, item: null },
                        personality: null,
                        specialDomestic: null,
                        specialWar: null,
                    },
                    triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
                    meta: { killturn: 800 },
                    officerLevel: 5,
                    experience: 0,
                    dedication: 0,
                    injury: 0,
                    gold: 2000,
                    rice: 2000,
                    crew: 0,
                    crewTypeId: 0,
                    train: 0,
                    atmos: 0,
                    age: 30,
                    npcState,
                } as TurnGeneral,
            ],
            cities: [
                {
                    id: 1,
                    name: 'City_1',
                    nationId: 1,
                    viewName: 'City_1',
                    agriculture: 2000,
                    agricultureMax: 2000,
                    commerce: 100,
                    commerceMax: 2000,
                    security: 100,
                    securityMax: 100,
                    def: 100,
                    defMax: 100,
                    wall: 100,
                    wallMax: 100,
                    pop: 10000,
                    popMax: 50000,
                    trust: 50,
                    supplyState: supplied ? 1 : 0,
                    frontState: 0,
                    tradepoint: 0,
                    meta: {},
                } as any,
                {
                    id: 2,
                    name: 'City_2',
                    nationId: 1,
                    viewName: 'City_2',
                    agriculture: 100,
                    agricultureMax: 2000,
                    commerce: 100,
                    commerceMax: 2000,
                    security: 100,
                    securityMax: 100,
                    def: 100,
                    defMax: 100,
                    wall: 100,
                    wallMax: 100,
                    pop: 10000,
                    popMax: 50000,
                    trust: 50,
                    supplyState: 1,
                    frontState: 0,
                    tradepoint: 0,
                    meta: {},
                } as any,
            ],
            nations: [
                {
                    id: 1,
                    name: 'FallbackNation',
                    color: '#FF0000',
                    capitalCityId: 1,
                    chiefGeneralId: 1,
                    gold: 10000,
                    rice: 10000,
                    power: 0,
                    level: 1,
                    typeCode: 'che_def',
                    meta: {},
                } as any,
            ],
            troops: [],
            diplomacy: [],
            events: [],
            initialEvents: [],
            map: MINIMAL_MAP as any,
            scenarioConfig: {
                stat: { total: 300, min: 10, max: 100, npcTotal: 150, npcMax: 50, npcMin: 10, chiefMin: 70 },
                iconPath: '',
                map: {},
                const: {},
                environment: { mapName: 'minimal', unitSet: 'default' },
            },
            scenarioMeta: {
                startYear: 189,
            } as any,
            unitSet: {} as any,
        };

        const state: TurnWorldState = {
            id: 1,
            currentYear: 189,
            currentMonth: 1,
            tickSeconds: 600,
            lastTurnTime: mockDate,
            meta: { serverId: 'audit-execution' },
        };

        const rows = [{ generalId: 1, turnIdx: 0, actionCode: 'che_농지개간', arg: {} }];

        const mockPrisma = createMockPrisma(rows);
        const reservedTurnStore = new InMemoryReservedTurnStore(mockPrisma as any, {
            maxGeneralTurns: 10,
            maxNationTurns: 10,
        });
        await reservedTurnStore.loadAll();

        const wrapper = { world: null as InMemoryTurnWorld | null };
        const outcomes: Array<{
            requestedAction: string;
            actionKey: string;
            usedFallback: boolean;
            completed?: boolean;
        }> = [];
        const handler = await createReservedTurnHandler({
            reservedTurns: reservedTurnStore,
            scenarioConfig: snapshot.scenarioConfig,
            scenarioMeta: snapshot.scenarioMeta,
            map: MINIMAL_MAP,
            unitSet: snapshot.unitSet,
            getWorld: () => wrapper.world,
            onActionResolved: (outcome) => {
                if (outcome.kind === 'general') {
                    outcomes.push(outcome);
                }
            },
        });

        const world = new InMemoryTurnWorld(state, snapshot, {
            schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
            generalTurnHandler: handler,
        });
        wrapper.world = world;

        const processor = new InMemoryTurnProcessor(world, { tickMinutes: 10 });
        await processor.run(new Date(mockDate.getTime() + 10 * 60 * 1000), {
            budgetMs: 1000,
            maxGenerals: 100,
            catchUpCap: 10,
        });

        const dirty = world.consumeDirtyState();
        expect(dirty.logs.some((log) => log.text.includes('충분합니다.'))).toBe(false);
        if (supplied) {
            const gain = world.getCityById(1)!.agriculture - 2_000;
            expect(gain).toBeGreaterThan(0);
            expect(dirty.logs.filter((log) => log.text.includes('농지 개간'))).toMatchObject([
                { generalId: 1, text: expect.stringContaining(`<C>${gain}</> 상승`) },
            ]);
            expect(outcomes).toContainEqual(
                expect.objectContaining({
                    requestedAction: 'che_농지개간',
                    actionKey: 'che_농지개간',
                    usedFallback: false,
                })
            );
            if (npcState === 2) {
                const decision = dirty.pendingAuditDecisions.find((row) => row.phase === 'general');
                expect(decision?.summary).toMatchObject({ executedAction: 'che_농지개간', usedFallback: false });
            }
            return;
        }
        if (npcState === 2) {
            const decision = dirty.pendingAuditDecisions.find((row) => row.phase === 'general');
            expect(decision?.summary).toMatchObject({
                requestedAction: 'che_농지개간',
                executedAction: '휴식',
                usedFallback: true,
                executionCoverage: 'ATTEMPTS',
            });
            expect(decision?.steps.at(-1)).toMatchObject({
                kind: 'EXECUTION_ATTEMPT',
                attempt: 0,
                requestedAction: 'che_농지개간',
                executedAction: '휴식',
                usedFallback: true,
                checks: expect.arrayContaining([
                    { stage: 'CONSTRAINT', action: 'che_농지개간', result: 'deny', reason: '고립된 도시입니다.' },
                ]),
            });
        } else expect(dirty.pendingAuditDecisions).toEqual([]);
        expect(world.getCityById(1)!.agriculture).toBe(2000);
        const denyLog = dirty.logs.find((log) => log.text.includes('고립된 도시입니다.'));
        expect(denyLog?.text).toContain('농지 개간 실패.');
        expect(denyLog?.meta?.constraintName).toBe('suppliedCity');
        expect(denyLog?.generalId).toBe(1);
        expect(dirty.logs.some((log) => log.text.includes('아무것도 실행하지 않았습니다.'))).toBe(false);
        expect(outcomes).toContainEqual(
            expect.objectContaining({
                requestedAction: 'che_농지개간',
                actionKey: '휴식',
                usedFallback: true,
            })
        );
    });

    describe('Uprising and Founding Execution', () => {
        it('should execute uprising, fail founding in wrong city, fail domestic in wandering nation, then succeed founding and domestic', async () => {
            const mockDate = new Date('0189-01-01T00:00:00Z');
            // 1. Setup World Data
            const generals: TurnGeneral[] = [
                {
                    id: 1,
                    userId: 'founder-user',
                    name: 'General_Leader',
                    nationId: 0,
                    cityId: 1,
                    troopId: 0,
                    stats: { leadership: 80, strength: 80, intelligence: 80 },
                    turnTime: mockDate,
                    role: {
                        items: { horse: null, weapon: null, book: null, item: null },
                        personality: null,
                        specialDomestic: null,
                        specialWar: null,
                    },
                    triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
                    meta: { killturn: 24 },
                    officerLevel: 5,
                    experience: 0,
                    dedication: 0,
                    injury: 0,
                    gold: 2000,
                    rice: 2000,
                    crew: 0,
                    crewTypeId: 0,
                    train: 0,
                    atmos: 0,
                    age: 30,
                    npcState: 0,
                },
                {
                    id: 2,
                    userId: 'domestic-user',
                    name: 'General_Sub',
                    nationId: 0,
                    cityId: 1,
                    troopId: 0,
                    stats: { leadership: 70, strength: 70, intelligence: 70 },
                    turnTime: mockDate,
                    role: {
                        items: { horse: null, weapon: null, book: null, item: null },
                        personality: null,
                        specialDomestic: null,
                        specialWar: null,
                    },
                    triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
                    meta: { killturn: 24 },
                    officerLevel: 5,
                    experience: 0,
                    dedication: 0,
                    injury: 0,
                    gold: 2000,
                    rice: 2000,
                    crew: 0,
                    crewTypeId: 0,
                    train: 0,
                    atmos: 0,
                    age: 30,
                    npcState: 0,
                },
            ];

            const cities = [
                {
                    id: 1,
                    name: 'Small_City',
                    nationId: 0,
                    viewName: 'Small_City',
                    agriculture: 100,
                    agricultureMax: 2000,
                    commerce: 100,
                    commerceMax: 2000,
                    security: 100,
                    securityMax: 100,
                    def: 100,
                    defMax: 100,
                    wall: 100,
                    wallMax: 100,
                    pop: 10000,
                    popMax: 50000,
                    trust: 50,
                    supplyState: 1,
                    frontState: 0,
                    tradepoint: 0,
                    level: 1, // Invalid for founding
                    meta: {},
                },
                {
                    id: 2,
                    name: 'Big_City',
                    nationId: 0,
                    viewName: 'Big_City',
                    agriculture: 100,
                    agricultureMax: 3000,
                    commerce: 100,
                    commerceMax: 3000,
                    security: 100,
                    securityMax: 100,
                    def: 100,
                    defMax: 100,
                    wall: 100,
                    wallMax: 100,
                    pop: 20000,
                    popMax: 80000,
                    trust: 50,
                    supplyState: 1,
                    frontState: 0,
                    tradepoint: 0,
                    level: 5, // Valid for founding
                    meta: {},
                },
            ];

            const localMap = {
                id: 'local_map',
                name: 'TestMap',
                cities: [
                    { id: 1, connections: [2] },
                    { id: 2, connections: [1] },
                ] as any,
            };

            const snapshot: TurnWorldSnapshot = {
                generals: generals as any,
                cities: cities as any,
                nations: [],
                troops: [],
                diplomacy: [],
                events: [],
                initialEvents: [],
                map: localMap,
                scenarioConfig: {
                    stat: { total: 300, min: 10, max: 100, npcTotal: 150, npcMax: 50, npcMin: 10, chiefMin: 70 },
                    iconPath: '',
                    map: {},
                    const: { openingPartYear: 9999 },
                    environment: { mapName: 'local', unitSet: 'default' },
                },
                scenarioMeta: {
                    startYear: 189,
                } as any,
                unitSet: {} as any,
            };

            const state: TurnWorldState = {
                id: 1,
                currentYear: 189,
                currentMonth: 1,
                tickSeconds: 600,
                lastTurnTime: mockDate,
                meta: {},
            };

            const initialRows = [
                // 0
                { generalId: 1, turnIdx: 0, actionCode: 'che_거병', arg: {} },
                { generalId: 2, turnIdx: 0, actionCode: '휴식', arg: {} },
                // 1
                {
                    generalId: 1,
                    turnIdx: 1,
                    actionCode: 'che_건국',
                    arg: { nationName: 'NewEmpire', nationType: 'che_도적', colorType: 0 },
                },
                { generalId: 2, turnIdx: 1, actionCode: 'che_농지개간', arg: {} },
                // 2
                { generalId: 1, turnIdx: 2, actionCode: '휴식', arg: {} },
                { generalId: 2, turnIdx: 2, actionCode: 'che_임관', arg: { destNationId: 1 } },
                // 3
                {
                    generalId: 1,
                    turnIdx: 3,
                    actionCode: 'che_건국',
                    arg: { nationName: 'NewEmpire', nationType: 'che_도적', colorType: 0 },
                },
                { generalId: 2, turnIdx: 3, actionCode: 'che_농지개간', arg: {} },
                // 4
                { generalId: 1, turnIdx: 4, actionCode: 'che_이동', arg: { destCityId: 2 } },
                { generalId: 2, turnIdx: 4, actionCode: '휴식', arg: {} },
                // 5
                {
                    generalId: 1,
                    turnIdx: 5,
                    actionCode: 'che_건국',
                    arg: { nationName: 'NewEmpire', nationType: 'che_도적', colorType: 0 },
                },
                { generalId: 2, turnIdx: 5, actionCode: 'che_농지개간', arg: {} },
            ];

            const mockPrisma = createMockPrisma(initialRows);
            const reservedTurnStore = new InMemoryReservedTurnStore(mockPrisma as any, {
                maxGeneralTurns: 10,
                maxNationTurns: 10,
            });
            await reservedTurnStore.loadAll();

            const wrapper = { world: null as InMemoryTurnWorld | null };

            const handler = await createReservedTurnHandler({
                reservedTurns: reservedTurnStore,
                scenarioConfig: snapshot.scenarioConfig,
                scenarioMeta: snapshot.scenarioMeta,
                map: localMap,
                unitSet: snapshot.unitSet,
                getWorld: () => wrapper.world,
            });

            const world = new InMemoryTurnWorld(state, snapshot, {
                schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
                generalTurnHandler: handler,
            });
            wrapper.world = world;

            const processor = new InMemoryTurnProcessor(world, { tickMinutes: 10 });

            // Execution Loop
            // Turn 0: 거병, 휴식
            await processor.run(new Date(mockDate.getTime() + 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            await reservedTurnStore.flushChanges();

            // 거병 결과 확인
            const gen1 = world.getGeneralById(1)!;
            expect(gen1.nationId).toBeGreaterThan(0);
            const nation = world.getNationById(gen1.nationId)!;
            expect(nation.level).toBe(0); // Wandering
            expect(gen1.officerLevel).toBe(12); // Monarch

            // Turn 1: 건국(실패), 농지개간(실패)
            await processor.run(new Date(mockDate.getTime() + 2 * 10 * 60 * 1000), {
                // Skip enough time for turn
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            await reservedTurnStore.flushChanges();

            const nationAfterFail = world.getNationById(gen1.nationId)!;
            expect(nationAfterFail.level).toBe(0);

            const city1 = world.getCityById(1)!;
            expect(city1.agriculture).toBe(100); // Fail due to Wandering Nation (level 0)

            // Turn 2: 휴식, 임관(성공)
            await processor.run(new Date(mockDate.getTime() + 3 * 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            await reservedTurnStore.flushChanges();

            // 임관 결과 확인
            expect(world.getGeneralById(2)!.nationId).toBeGreaterThan(0);

            // Turn 3: 건국(실패), 농지개간(실패)
            await processor.run(new Date(mockDate.getTime() + 4 * 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            await reservedTurnStore.flushChanges();

            // Verify Founding
            const gen1Final = world.getGeneralById(1)!;
            expect(gen1Final.nationId).toBeGreaterThan(0); // Wandering Nation nationId > 0
            const nationFinal = world.getNationById(gen1Final.nationId)!;
            expect(nationFinal.level).toBe(0);

            // 내정 실패
            expect(world.getCityById(1)!.agriculture).toBe(100);

            // Turn 4: 이동(성공), 휴식
            await processor.run(new Date(mockDate.getTime() + 5 * 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            await reservedTurnStore.flushChanges();

            expect(world.getGeneralById(1)!.cityId).toBe(2);
            expect(world.getGeneralById(2)!.cityId).toBe(2); // 방랑군 이동은 하위 장수도 같이 이동

            // Turn 5: 건국(성공), 농지개간(성공)
            await processor.run(new Date(mockDate.getTime() + 7 * 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            await reservedTurnStore.flushChanges();

            const gen1ReallyFinal = world.getGeneralById(1)!;
            expect(world.getNationById(gen1ReallyFinal.nationId)!.level).toBeGreaterThan(0);
            expect(world.getCityById(1)!.agriculture).toBe(100);
            expect(world.getCityById(1)!.nationId).toBe(0); // City 1 is still unowned
            expect(world.getCityById(2)!.agriculture).toBeGreaterThan(100); // City 2 agric increased
            expect(gen1ReallyFinal.inheritancePoints?.unifier).toBe(250);
            expect(world.peekDirtyState().inheritancePointAdjustments).toEqual(
                expect.arrayContaining([
                    { userId: 'founder-user', key: 'active_action', amount: 3 },
                    { userId: 'founder-user', key: 'lived_month', amount: 1 },
                    { userId: 'founder-user', key: 'unifier', amount: 250 },
                ])
            );
        });

        it('should fail founding with specific constraints', async () => {
            const mockDate = new Date('0189-01-01T00:00:00Z');
            const generals: TurnGeneral[] = [
                {
                    id: 1,
                    name: 'Solo_Warrior',
                    nationId: 0,
                    cityId: 1,
                    troopId: 0,
                    stats: { leadership: 80, strength: 80, intelligence: 80 },
                    turnTime: mockDate,
                    role: {
                        items: { horse: null, weapon: null, book: null, item: null },
                        personality: null,
                        specialDomestic: null,
                        specialWar: null,
                    },
                    triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
                    meta: { killturn: 24 },
                    officerLevel: 5,
                    experience: 0,
                    dedication: 0,
                    injury: 0,
                    gold: 2000,
                    rice: 2000,
                    crew: 0,
                    crewTypeId: 0,
                    train: 0,
                    atmos: 0,
                    age: 30,
                    npcState: 0,
                },
                {
                    id: 2,
                    name: 'Companion',
                    nationId: 0,
                    cityId: 1,
                    troopId: 0,
                    stats: { leadership: 70, strength: 70, intelligence: 70 },
                    turnTime: mockDate,
                    role: {
                        items: { horse: null, weapon: null, book: null, item: null },
                        personality: null,
                        specialDomestic: null,
                        specialWar: null,
                    },
                    triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
                    meta: { killturn: 24 },
                    officerLevel: 5,
                    experience: 0,
                    dedication: 0,
                    injury: 0,
                    gold: 2000,
                    rice: 2000,
                    crew: 0,
                    crewTypeId: 0,
                    train: 0,
                    atmos: 0,
                    age: 30,
                    npcState: 0,
                },
            ];

            const cities = [
                {
                    id: 1,
                    name: 'Small_City',
                    nationId: 0,
                    viewName: 'Small_City',
                    level: 1, // Invalid level
                    agriculture: 100,
                    agricultureMax: 2000,
                    commerce: 100,
                    commerceMax: 2000,
                    security: 100,
                    securityMax: 100,
                    def: 100,
                    defMax: 100,
                    wall: 100,
                    wallMax: 100,
                    pop: 10000,
                    popMax: 50000,
                    trust: 50,
                    supplyState: 1,
                    frontState: 0,
                    tradepoint: 0,
                    meta: {},
                },
            ];

            const localMap = {
                id: 'local_map',
                name: 'TestMap',
                cities: [{ id: 1, connections: [] }] as any,
            };

            const snapshot: TurnWorldSnapshot = {
                generals: generals as any,
                cities: cities as any,
                nations: [],
                troops: [],
                diplomacy: [],
                events: [],
                initialEvents: [],
                map: localMap,
                scenarioConfig: {
                    stat: { total: 300, min: 10, max: 100, npcTotal: 150, npcMax: 50, npcMin: 10, chiefMin: 70 },
                    iconPath: '',
                    map: {},
                    const: { openingPartYear: 9999 },
                    environment: { mapName: 'local', unitSet: 'default' },
                },
                scenarioMeta: {
                    startYear: 189,
                } as any,
                unitSet: {} as any,
            };

            const state: TurnWorldState = {
                id: 1,
                currentYear: 189,
                currentMonth: 1,
                tickSeconds: 600,
                lastTurnTime: mockDate,
                meta: {},
            };

            // Case 1: Fail founding because not a monarch (nationId: 0, level 5)
            const initialRows = [
                {
                    generalId: 1,
                    turnIdx: 0,
                    actionCode: 'che_건국',
                    arg: { nationName: 'Empire', nationType: 'che_도적', colorType: 0 },
                },
            ];

            const mockPrisma = createMockPrisma(initialRows);
            const reservedTurnStore = new InMemoryReservedTurnStore(mockPrisma as any, {
                maxGeneralTurns: 10,
                maxNationTurns: 10,
            });
            await reservedTurnStore.loadAll();

            const wrapper = { world: null as InMemoryTurnWorld | null };
            const handler = await createReservedTurnHandler({
                reservedTurns: reservedTurnStore,
                scenarioConfig: snapshot.scenarioConfig,
                scenarioMeta: snapshot.scenarioMeta,
                map: localMap,
                unitSet: snapshot.unitSet,
                getWorld: () => wrapper.world,
            });

            const world = new InMemoryTurnWorld(state, snapshot, {
                schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
                generalTurnHandler: handler,
            });
            wrapper.world = world;

            const processor = new InMemoryTurnProcessor(world, { tickMinutes: 10 });

            // Run Turn 0
            await processor.run(new Date(mockDate.getTime() + 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            const dirty = world.consumeDirtyState();
            const logFoundingFail = dirty.logs.find((l) => l.text.includes('군주가 아닙니다'));
            expect(logFoundingFail?.meta?.constraintName).toBe('beLord');

            // Case 2: Uprising first, but only 1 general in nation -> fail founding (reqNationGeneralCount: 2)
            const turnsG1 = reservedTurnStore.getGeneralTurns(1);
            turnsG1[0] = { action: 'che_거병', args: {} };
            turnsG1[1] = {
                action: 'che_건국',
                args: { nationName: 'Empire', nationType: 'che_도적', colorType: 0 },
            };
            await reservedTurnStore.flushChanges();

            // Execute Uprising (Turn 1)
            await processor.run(new Date(mockDate.getTime() + 2 * 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            const uprisingNationId = world.getGeneralById(1)!.nationId;
            expect(reservedTurnStore.peekDirtyState().nationInitializationKeys).toEqual([
                `${uprisingNationId}:12`,
                `${uprisingNationId}:11`,
            ]);
            world.consumeDirtyState(); // clear logs

            // Execute Founding attempt (Turn 2)
            // Now Gen 1 is a monarch of a wandering nation, but it's the ONLY general in that nation (Gen 2 is still nationId 0)
            await processor.run(new Date(mockDate.getTime() + 3 * 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            const dirty2 = world.consumeDirtyState();
            const logGeneralCountFail = dirty2.logs.find((l) => l.meta?.constraintName === 'reqNationGeneralCount');
            expect(logGeneralCountFail).toBeTruthy();

            // Case 3: recruit Gen 2, but city level is wrong (reqCityLevel: [5, 6])
            const gen1Current = world.getGeneralById(1)!;
            const gen1NationId = gen1Current.nationId;

            const turnsG2 = reservedTurnStore.getGeneralTurns(2);
            turnsG2[0] = { action: 'che_임관', args: { destNationId: gen1NationId } };
            await reservedTurnStore.flushChanges();

            // Gen 2 Appointments (Tick 4)
            await processor.run(new Date(mockDate.getTime() + 4 * 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            world.consumeDirtyState();

            // Gen 1 attempts founding in Small_City (level 1) (Tick 5)
            const turnsG1_v2 = reservedTurnStore.getGeneralTurns(1);
            turnsG1_v2[0] = {
                action: 'che_건국',
                args: { nationName: 'Empire', nationType: 'che_도적', colorType: 0 },
            };
            await reservedTurnStore.flushChanges();

            await processor.run(new Date(mockDate.getTime() + 5 * 10 * 60 * 1000), {
                budgetMs: 1000,
                maxGenerals: 100,
                catchUpCap: 10,
            });
            const dirty3 = world.consumeDirtyState();
            const logCityLevelFail = dirty3.logs.find((l) => l.meta?.constraintName === 'constructableCity');
            expect(logCityLevelFail).toBeTruthy();
        });
    });
});
