import { describe, expect, it, vi } from 'vitest';

import { ConstantRNG, LiteHashDRBG, RandUtil } from '@sammo-ts/common';

import type { City, General, Nation } from '../src/domain/entities.js';
import type { UnitSetDefinition } from '../src/world/types.js';
import { ActionLogger } from '../src/logging/actionLogger.js';
import { traitModule as counterTrait } from '../src/actionModules/traits/war/che_반계.js';
import { WarActionPipeline } from '../src/war/actions.js';
import { resolveWarBattle } from '../src/war/engine.js';
import { LegacyWarLogFlushSequence } from '../src/war/legacyFlushSequence.js';
import { traitModule as siegeTrait } from '../src/actionModules/traits/war/che_공성.js';
import { traitModule as sturdyTrait } from '../src/actionModules/traits/war/che_견고.js';
import { traitModule as chargeTrait } from '../src/actionModules/traits/war/che_돌격.js';
import { PersonalStrategyTurn } from '../src/scenario/personalStrategy.js';
import type { WarBattleTraceEvent, WarEngineConfig } from '../src/war/types.js';
import { WarCrewType } from '../src/war/crewType.js';
import { loadWarTriggerModules } from '../src/war/triggers/index.js';
import { WarUnitCity, WarUnitGeneral } from '../src/war/units.js';
import {
    createItemActionModules,
    createItemModuleRegistry,
    equipNewItem,
    getEquippedItemInstance,
    loadItemModules,
} from '../src/items/index.js';

const buildConfig = (): WarEngineConfig => ({
    armPerPhase: 500,
    maxTrainByCommand: 100,
    maxAtmosByCommand: 100,
    maxTrainByWar: 110,
    maxAtmosByWar: 150,
    castleCrewTypeId: 999,
    armTypes: {
        footman: 1,
        wizard: 4,
        siege: 5,
        misc: 6,
        castle: 9,
    },
});

const buildUnitSet = (): UnitSetDefinition => ({
    id: 'test',
    name: 'test',
    crewTypes: [
        {
            id: 100,
            armType: 1,
            name: '보병',
            attack: 100,
            defence: 100,
            speed: 7,
            avoid: 10,
            magicCoef: 0,
            cost: 9,
            rice: 9,
            requirements: [],
            attackCoef: {},
            defenceCoef: {},
            info: [],
            initSkillTrigger: null,
            phaseSkillTrigger: null,
            iActionList: null,
        },
        {
            id: 999,
            armType: 9,
            name: '성벽',
            attack: 0,
            defence: 0,
            speed: 1,
            avoid: 0,
            magicCoef: 0,
            cost: 0,
            rice: 0,
            requirements: [],
            attackCoef: {},
            defenceCoef: {},
            info: [],
            initSkillTrigger: null,
            phaseSkillTrigger: null,
            iActionList: null,
        },
    ],
});

const buildNation = (): Nation => ({
    id: 1,
    name: 'TestNation',
    color: '#000000',
    capitalCityId: 1,
    chiefGeneralId: null,
    gold: 1000,
    rice: 1000,
    power: 0,
    level: 1,
    typeCode: 'test',
    meta: {
        tech: 3000,
    },
});

const buildCity = (): City => ({
    id: 1,
    name: 'TestCity',
    nationId: 1,
    level: 2,
    state: 0,
    population: 10000,
    populationMax: 10000,
    agriculture: 500,
    agricultureMax: 1000,
    commerce: 500,
    commerceMax: 1000,
    security: 500,
    securityMax: 1000,
    defence: 100,
    defenceMax: 200,
    supplyState: 1,
    frontState: 0,
    wall: 100,
    wallMax: 200,
    meta: {},
});

const buildGeneral = (strength: number): General => ({
    id: 1,
    name: 'Tester',
    nationId: 1,
    cityId: 1,
    troopId: 0,
    stats: {
        leadership: 70,
        strength,
        intelligence: 70,
    },
    experience: 0,
    dedication: 0,
    officerLevel: 3,
    role: {
        personality: null,
        specialDomestic: null,
        specialWar: null,
        items: {
            horse: null,
            weapon: null,
            book: null,
            item: null,
        },
    },
    injury: 0,
    gold: 1000,
    rice: 1000,
    crew: 1000,
    crewTypeId: 100,
    train: 80,
    atmos: 80,
    age: 20,
    npcState: 0,
    triggerState: {
        flags: {},
        counters: {},
        modifiers: {},
        meta: {},
    },
    meta: {
        killturn: 24,
        dex1: 5000,
    },
});

describe('war triggers', () => {
    it.each([
        { book: 'che_서적_07_사마법', item: null, trait: false, probabilities: [0.1] },
        { book: 'che_서적_12_산해경', item: null, trait: false, probabilities: [0.1] },
        { book: null, item: 'event_전투특기_반계', trait: false, probabilities: [0.4] },
        { book: 'che_서적_07_사마법', item: null, trait: true, probabilities: [0.4, 0.1] },
        { book: 'che_서적_12_산해경', item: null, trait: true, probabilities: [0.4, 0.1] },
        { book: null, item: 'event_전투특기_반계', trait: true, probabilities: [0.4, 0.4] },
        { book: 'che_서적_07_사마법', item: 'event_전투특기_반계', trait: true, probabilities: [0.4, 0.1, 0.4] },
        // 산해경과 비급은 Ref에서 같은 ITEM raiseType: 뒤의 비급 시도 하나만 남는다.
        { book: 'che_서적_12_산해경', item: 'event_전투특기_반계', trait: true, probabilities: [0.4, 0.4] },
    ] as const)(
        'preserves counter-stratagem attempts for $book / $item / trait=$trait',
        async ({ book, item, trait, probabilities }) => {
            const general = buildGeneral(80);
            general.role.items.book = book;
            general.role.items.item = item;
            const keys = [book, item].filter((key) => key !== null);
            const modules = createItemActionModules(createItemModuleRegistry(await loadItemModules(keys))).war;
            const pipeline = new WarActionPipeline([...(trait ? [counterTrait] : []), ...modules]);
            const rng = new RandUtil(new ConstantRNG(0));
            const attempt = vi.spyOn(rng, 'nextBool').mockReturnValue(false);
            const makeUnit = (attacker: boolean) =>
                new WarUnitGeneral(
                    rng,
                    buildConfig(),
                    { ...general, id: attacker ? 1 : 2 },
                    buildCity(),
                    buildNation(),
                    attacker,
                    new WarCrewType(buildUnitSet().crewTypes![0]!),
                    new ActionLogger({ generalId: attacker ? 1 : 2 }),
                    pipeline
                );
            const self = makeUnit(true);
            const oppose = makeUnit(false);
            const caller = pipeline.getBattlePhaseTriggerList(self.getActionContext());
            const fire = () =>
                caller.fire(
                    { rng, attacker: self, defender: oppose },
                    { e_attacker: {}, e_defender: { magic: ['화계', 1.5] } }
                );
            oppose.activateSkill('계략');
            fire();
            expect(attempt.mock.calls.map(([probability]) => probability)).toEqual(probabilities);
            expect(self.hasActivatedSkill('반계')).toBe(false);
            expect(oppose.hasActivatedSkill('계략')).toBe(true);

            attempt.mockClear().mockReturnValue(true);
            const multiply = vi.spyOn(self, 'multiplyWarPowerMultiply');
            fire();
            expect(attempt).toHaveBeenCalledTimes(1);
            expect(self.hasActivatedSkill('반계')).toBe(true);
            expect(oppose.hasActivatedSkill('계략')).toBe(false);
            expect(multiply).toHaveBeenCalledExactlyOnceWith(1.5);

            self.deactivateSkill('반계');
            attempt.mockClear();
            fire();
            expect(attempt).not.toHaveBeenCalled();
            oppose.activateSkill('계략');
            self.activateSkill('반계불가');
            fire();
            expect(attempt).not.toHaveBeenCalled();
            expect(self.hasActivatedSkill('반계')).toBe(false);
            expect(oppose.hasActivatedSkill('계략')).toBe(true);
        }
    );

    it('applies the legacy talisman immunity to self and snipe restriction to the opponent', async () => {
        const attacker = buildGeneral(80);
        attacker.role.items.item = 'che_부적_태현청생부';
        const defender = { ...buildGeneral(80), id: 2, name: 'Defender' };
        const itemModules = createItemActionModules(
            createItemModuleRegistry(await loadItemModules(['che_부적_태현청생부']))
        ).war;
        const events: Array<{
            event: string;
            attacker: { activatedSkills: Record<string, number> };
            defender: { activatedSkills: Record<string, number> } | null;
        }> = [];

        resolveWarBattle({
            rng: new RandUtil(new ConstantRNG(0)),
            unitSet: buildUnitSet(),
            config: buildConfig(),
            time: { year: 200, month: 1, startYear: 180 },
            attacker: {
                general: attacker,
                city: buildCity(),
                nation: buildNation(),
                modules: itemModules,
            },
            defenders: [
                {
                    general: defender,
                    city: buildCity(),
                    nation: buildNation(),
                    modules: itemModules,
                },
            ],
            defenderCity: buildCity(),
            defenderNation: buildNation(),
            trace: (event) => events.push(event),
        });

        const initialized = events.find((event) => event.event === 'opponent_initialized');
        expect(initialized?.attacker.activatedSkills).toMatchObject({ 부상무효: 1 });
        expect(initialized?.attacker.activatedSkills).not.toHaveProperty('저격불가');
        expect(initialized?.defender?.activatedSkills).toMatchObject({ 저격불가: 1 });
        expect(initialized?.defender?.activatedSkills).not.toHaveProperty('부상무효');
    });

    it('applies the legacy suppression restrictions to the opponent', async () => {
        const attacker = buildGeneral(80);
        attacker.role.items.item = 'che_진압_박혁론';
        const defender = { ...buildGeneral(80), id: 2, name: 'Defender' };
        const itemModules = createItemActionModules(
            createItemModuleRegistry(await loadItemModules(['che_진압_박혁론']))
        ).war;
        const events: Array<{
            event: string;
            attacker: { activatedSkills: Record<string, number> };
            defender: { activatedSkills: Record<string, number> } | null;
        }> = [];

        resolveWarBattle({
            rng: new RandUtil(new ConstantRNG(0)),
            unitSet: buildUnitSet(),
            config: buildConfig(),
            time: { year: 200, month: 1, startYear: 180 },
            attacker: {
                general: attacker,
                city: buildCity(),
                nation: buildNation(),
                modules: itemModules,
            },
            defenders: [
                {
                    general: defender,
                    city: buildCity(),
                    nation: buildNation(),
                    modules: itemModules,
                },
            ],
            defenderCity: buildCity(),
            defenderNation: buildNation(),
            trace: (event) => events.push(event),
        });

        const phase = events.find((event) => event.event === 'phase_triggered');
        expect(phase?.attacker.activatedSkills).not.toHaveProperty('반계불가');
        expect(phase?.attacker.activatedSkills).not.toHaveProperty('격노불가');
        expect(phase?.defender?.activatedSkills).toMatchObject({ 반계불가: 1, 격노불가: 1 });
    });

    it('passes battle time and maximum tech level to year-scaling stat items', async () => {
        const general = buildGeneral(80);
        const [leadershipWine] = await loadItemModules(['che_능력치_통솔_보령압주']);
        expect(leadershipWine).toBeDefined();
        const unit = new WarUnitGeneral(
            new RandUtil(new ConstantRNG(0)),
            { ...buildConfig(), maxTechLevel: 15 },
            general,
            buildCity(),
            buildNation(),
            true,
            new WarCrewType(buildUnitSet().crewTypes![0]!),
            new ActionLogger({ generalId: 1, nationId: 1 }),
            new WarActionPipeline([leadershipWine!]),
            { year: 260, month: 1, startYear: 180 }
        );

        expect(unit.getComputedStat('leadership', general.stats.leadership, { withInjury: false })).toBe(90);
    });

    it('uses the battle config maximum tech level for combat ability', () => {
        const nation = buildNation();
        nation.meta.tech = 15_000;
        const unit = new WarUnitGeneral(
            new RandUtil(new ConstantRNG(0)),
            { ...buildConfig(), maxTechLevel: 15 },
            buildGeneral(80),
            buildCity(),
            nation,
            true,
            new WarCrewType(buildUnitSet().crewTypes![0]!),
            new ActionLogger({ generalId: 1, nationId: 1 }),
            new WarActionPipeline([]),
            { year: 200, month: 1, startYear: 180 }
        );

        expect(unit.getComputedAttack()).toBeCloseTo(608, 12);
    });

    it('keeps accumulated dexterity at full precision', () => {
        const general = buildGeneral(80);
        general.meta.dex4 = 14_677.199999999997;
        const wizard = new WarCrewType({
            ...buildUnitSet().crewTypes![0]!,
            id: 104,
            armType: 4,
            name: '귀병',
        });
        const unit = new WarUnitGeneral(
            new RandUtil(new ConstantRNG(0)),
            buildConfig(),
            general,
            buildCity(),
            buildNation(),
            true,
            wizard,
            new ActionLogger({ generalId: 1, nationId: 1 }),
            new WarActionPipeline([])
        );

        unit.addDex(wizard, 2047);

        expect(general.meta.dex4).toBe(16_519.499999999996);
    });

    it('preserves the legacy fractional morale gain after a win', () => {
        const general = buildGeneral(80);
        general.atmos = 105;
        const crewType = new WarCrewType(buildUnitSet().crewTypes![0]!);
        const unit = new WarUnitGeneral(
            new RandUtil(new ConstantRNG(0)),
            buildConfig(),
            general,
            buildCity(),
            buildNation(),
            true,
            crewType,
            new ActionLogger({ generalId: 1, nationId: 1 }),
            new WarActionPipeline([])
        );
        const defenderCity = new WarUnitCity(
            new RandUtil(new ConstantRNG(0)),
            buildConfig(),
            { ...buildCity(), nationId: 2 },
            { ...buildNation(), id: 2 },
            new WarCrewType(buildUnitSet().crewTypes![1]!),
            new ActionLogger({ generalId: 0, nationId: 2 }),
            200,
            180
        );
        unit.setOppose(defenderCity);

        unit.addWin();

        expect(general.atmos).toBeCloseTo(115.5, 12);
    });

    it('accumulates battle, victory, loss, and casualty records on the persisted rank meta keys', () => {
        const attacker = buildGeneral(80);
        attacker.meta = { ...attacker.meta, rank_warnum: 2, rank_killnum: 3, rank_killcrew: 400 };
        const defender = {
            ...buildGeneral(70),
            id: 2,
            name: 'Defender',
            nationId: 2,
            meta: { ...buildGeneral(70).meta, rank_warnum: 4, rank_deathnum: 1, rank_deathcrew: 500 },
        };
        const crewType = new WarCrewType(buildUnitSet().crewTypes![0]!);
        const attackerUnit = new WarUnitGeneral(
            new RandUtil(new ConstantRNG(0)),
            buildConfig(),
            attacker,
            buildCity(),
            buildNation(),
            true,
            crewType,
            new ActionLogger({ generalId: attacker.id, nationId: attacker.nationId }),
            new WarActionPipeline([])
        );
        const defenderUnit = new WarUnitGeneral(
            new RandUtil(new ConstantRNG(0)),
            buildConfig(),
            defender,
            { ...buildCity(), nationId: 2 },
            { ...buildNation(), id: 2 },
            false,
            crewType,
            new ActionLogger({ generalId: defender.id, nationId: defender.nationId }),
            new WarActionPipeline([])
        );

        attackerUnit.setOppose(defenderUnit);
        defenderUnit.setOppose(attackerUnit);
        attackerUnit.increaseKilled(120);
        defenderUnit.decreaseHP(120);
        attackerUnit.addWin();
        defenderUnit.addLose();
        attackerUnit.finishBattle();
        defenderUnit.finishBattle();

        expect(attacker.meta).toMatchObject({
            rank_warnum: 3,
            rank_killnum: 4,
            rank_killcrew: 520,
            rank_killcrew_person: 120,
        });
        expect(defender.meta).toMatchObject({
            rank_warnum: 5,
            rank_deathnum: 2,
            rank_deathcrew: 620,
            rank_deathcrew_person: 120,
        });
    });

    it('updates the legacy experience level and applies item experience modifiers immediately', () => {
        const general = buildGeneral(80);
        general.experience = 90;
        general.meta.explevel = 0;
        const crewType = new WarCrewType(buildUnitSet().crewTypes![0]!);
        const logger = new ActionLogger({ generalId: 1, nationId: 1 });
        const unit = new WarUnitGeneral(
            new RandUtil(new ConstantRNG(0)),
            buildConfig(),
            general,
            buildCity(),
            buildNation(),
            true,
            crewType,
            logger,
            new WarActionPipeline([
                {
                    onCalcStat: (_context, statName, value) =>
                        statName === 'experience' ? (value as number) * 1.2 : value,
                },
            ])
        );

        unit.addLevelExp(10);
        expect(general.experience).toBe(102);
        expect(general.meta.explevel).toBe(1);
        expect(logger.flush()).toContainEqual(
            expect.objectContaining({
                text: '<C>Lv 1</>로 <C>레벨업</>!',
            })
        );
    });

    it('applies the legacy 90% dexterity gain for wizard and siege arms', () => {
        const general = buildGeneral(80);
        general.meta.dex5 = 5000;
        const siegeCrew = new WarCrewType({
            ...buildUnitSet().crewTypes![0]!,
            id: 101,
            armType: 5,
            name: '공성병',
        });
        const unit = new WarUnitGeneral(
            new RandUtil(new ConstantRNG(0)),
            buildConfig(),
            general,
            buildCity(),
            buildNation(),
            true,
            siegeCrew,
            new ActionLogger({ generalId: 1, nationId: 1 }),
            new WarActionPipeline([])
        );

        unit.addDex(siegeCrew, 100);
        expect(general.meta.dex5).toBe(5090);
    });

    it('consumes one accumulated stat-exp threshold when a battle finishes', () => {
        const general = buildGeneral(80);
        general.meta.intel_exp = 30;
        const crewType = new WarCrewType(buildUnitSet().crewTypes![0]!);
        const unit = new WarUnitGeneral(
            new RandUtil(new ConstantRNG(0)),
            buildConfig(),
            general,
            buildCity(),
            buildNation(),
            true,
            crewType,
            new ActionLogger({ generalId: 1, nationId: 1 }),
            new WarActionPipeline([])
        );

        unit.finishBattle();

        expect(general.stats.intelligence).toBe(71);
        expect(general.meta.intel_exp).toBe(0);
    });

    it('activates and applies critical damage', async () => {
        const rng = new RandUtil(new ConstantRNG(0));
        const config = buildConfig();
        const crewType = new WarCrewType(buildUnitSet().crewTypes![0]!);
        const nation = buildNation();
        const city = buildCity();
        const attackerGeneral = buildGeneral(80);
        attackerGeneral.turnTime = new Date('2026-07-26T13:38:45.000Z');
        attackerGeneral.turnTick = 123_456;

        const attacker = new WarUnitGeneral(
            rng,
            config,
            attackerGeneral,
            city,
            nation,
            true,
            crewType,
            new ActionLogger({ generalId: 1, nationId: 1 }),
            new WarActionPipeline([])
        );
        const defender = new WarUnitCity(
            rng,
            config,
            city,
            nation,
            new WarCrewType(buildUnitSet().crewTypes![1]!),
            new ActionLogger({}),
            200,
            180
        );

        attacker.setOppose(defender);
        defender.setOppose(attacker);
        expect(attackerGeneral.recentWarTime?.toISOString()).toBe('2026-07-26T13:38:45.000Z');
        expect(attackerGeneral.recentWarTick).toBe(123_400);
        expect(attackerGeneral.meta.recent_war_phase).toBe(0);

        attackerGeneral.turnTick = 123_556;
        attacker.setOppose(null);
        expect(attackerGeneral.recentWarTick).toBe(123_500);

        attacker.beginPhase();

        const [module] = await loadWarTriggerModules(['che_필살']);
        if (!module) {
            throw new Error('Missing che_필살 trigger module');
        }
        const caller = module.createTriggerList(attacker);
        if (!caller) {
            throw new Error('Missing che_필살 trigger list');
        }
        caller.fire({ rng, attacker, defender }, { e_attacker: {}, e_defender: {} });

        expect(attacker.hasActivatedSkill('필살')).toBe(true);
        expect(attacker.getWarPowerMultiply()).toBeCloseTo(1.3);
    });

    it('treats the first conflict nation as the baseline', () => {
        const rng = new RandUtil(new ConstantRNG(0));
        const config = buildConfig();
        const city = buildCity();
        const cityUnit = new WarUnitCity(
            rng,
            config,
            city,
            buildNation(),
            new WarCrewType(buildUnitSet().crewTypes![1]!),
            new ActionLogger({}),
            200,
            180
        );
        const firstNation = buildNation();
        const firstAttacker = new WarUnitGeneral(
            rng,
            config,
            buildGeneral(80),
            city,
            firstNation,
            true,
            new WarCrewType(buildUnitSet().crewTypes![0]!),
            new ActionLogger({ generalId: 1, nationId: 1 }),
            new WarActionPipeline([])
        );
        cityUnit.setOppose(firstAttacker);
        expect(cityUnit.addConflict()).toBe(false);
        expect(city.conflict).toEqual({ 1: 1.05 });
        expect(city.meta.conflict_order).toEqual([1]);
        expect(city.meta.conflict).toBeUndefined();

        const secondNation = { ...buildNation(), id: 2 };
        const secondGeneral = { ...buildGeneral(80), id: 2, nationId: 2 };
        const secondAttacker = new WarUnitGeneral(
            rng,
            config,
            secondGeneral,
            city,
            secondNation,
            true,
            new WarCrewType(buildUnitSet().crewTypes![0]!),
            new ActionLogger({ generalId: 2, nationId: 2 }),
            new WarActionPipeline([])
        );
        cityUnit.setOppose(secondAttacker);
        expect(cityUnit.addConflict()).toBe(true);
        expect(city.conflict).toEqual({ 1: 1.05, 2: 1 });
        expect(city.meta.conflict_order).toEqual([1, 2]);
    });

    it('uses the legacy virtual rice reserve for a neutral defender', () => {
        const events: string[] = [];
        const city = { ...buildCity(), nationId: 0 };

        resolveWarBattle({
            rng: new RandUtil(new ConstantRNG(0)),
            unitSet: buildUnitSet(),
            config: buildConfig(),
            time: { year: 200, month: 1, startYear: 180 },
            attacker: {
                general: buildGeneral(80),
                city: buildCity(),
                nation: buildNation(),
            },
            defenders: [],
            defenderCity: city,
            defenderNation: null,
            trace: (event) => events.push(event.event),
        });

        expect(events).not.toContain('supply_retreat');
        expect(events).toContain('phase_damage');
    });
});

describe('resolveWarBattle', () => {
    it('stacks attack with charge against generals and walls and applies guard in both directions', () => {
        const rules = {
            enabled: true,
            capacity: 200,
            cost: 48,
            peaceCharge: 4,
            warCharge: 1,
            attackPercent: 25,
            guardPercent: 20,
            domesticPercent: 70,
        } as const;
        const state = { energy: 48, attackTurns: 0, guardTurns: 0, lastMonth: 0 };
        const run = (
            mode: 'disabled' | 'none' | 'attack' | 'prepared',
            {
                attackTrait,
                defenceTrait,
                guard = false,
                wallOnly = false,
            }: {
                attackTrait?: typeof chargeTrait | undefined;
                defenceTrait?: typeof sturdyTrait;
                guard?: boolean;
                wallOnly?: boolean;
            } = {}
        ) => {
            const attackerNation = buildNation();
            const defenderNation = { ...buildNation(), id: 2, capitalCityId: 2 };
            const defenderCity = { ...buildCity(), id: 2, nationId: 2 };
            const attacker = { ...buildGeneral(90), crew: 8000, rice: 100000 };
            const defenders = [2, 3].map((id) => ({
                ...buildGeneral(90),
                id,
                nationId: 2,
                cityId: 2,
                crew: 100000,
                rice: 100000,
                meta: { ...buildGeneral(90).meta, personalStrategy: { ...state, guardTurns: guard ? 3 : 0 } },
            }));
            const current = mode === 'prepared' ? { ...state, attackTurns: 1, energy: 0 } : state;
            const strategy =
                mode === 'disabled'
                    ? undefined
                    : new PersonalStrategyTurn(rules, mode === 'attack' ? 'attack' : undefined, current, 'che_출병');
            const trace: WarBattleTraceEvent[] = [];
            const rng = new RandUtil(LiteHashDRBG.build('che5-war'));
            const roll = vi.spyOn(rng, 'nextRange');
            const battle = resolveWarBattle({
                rng,
                unitSet: buildUnitSet(),
                config: buildConfig(),
                time: { year: 200, month: 1, startYear: 180 },
                attacker: {
                    general: attacker,
                    city: buildCity(),
                    nation: attackerNation,
                    modules: [attackTrait],
                },
                defenders: wallOnly
                    ? []
                    : defenders.map((general) => ({
                          general,
                          city: defenderCity,
                          nation: defenderNation,
                          modules: [defenceTrait],
                      })),
                defenderCity,
                defenderNation,
                trace: (entry) => trace.push(entry),
                ...(strategy ? { personalStrategy: strategy } : {}),
            });
            const first = trace.find((entry) => entry.event === 'phase_damage')!;
            return {
                battle,
                trace,
                rolls: roll.mock.calls,
                first,
                damage: Number(first.details.rawDeadDefender),
                meta: strategy?.settle({ ...attacker.meta, personalStrategy: current }, true, () => {}),
            };
        };
        const baseline = run('disabled');
        const none = run('none');
        expect(none.battle).toEqual(baseline.battle);
        expect(none.trace).toEqual(baseline.trace);
        expect(none.rolls).toEqual(baseline.rolls);
        const attack = run('attack');
        const prepared = run('prepared');
        expect(prepared.trace).toEqual(attack.trace);
        expect(prepared.rolls).toEqual(attack.rolls);
        expect(prepared.battle).toEqual(attack.battle);
        expect(prepared.meta?.personalStrategy).toMatchObject({ energy: 0, attackTurns: 0 });
        const charged = run('attack', { attackTrait: chargeTrait });
        expect(attack.damage).toBeCloseTo(baseline.damage * 1.25, 8);
        expect(charged.damage).toBeCloseTo(run('none', { attackTrait: chargeTrait }).damage * 1.25, 8);
        expect(charged.damage).toBeGreaterThan(attack.damage);
        expect(charged.first.attacker.maxPhase).toBeGreaterThan(attack.first.attacker.maxPhase);
        const guard = run('none', { guard: true });
        const defended = run('attack', { guard: true });
        const counter = Number(baseline.first.details.rawDeadAttacker);
        expect(guard.damage).toBeCloseTo(baseline.damage * 0.8, 8);
        expect(guard.first.details.rawDeadAttacker).toBeCloseTo(counter * 1.2, 8);
        expect(defended.damage).toBe(baseline.damage);
        expect(defended.first.details.rawDeadAttacker).toBeCloseTo(counter * 1.2, 8);
        expect(defended.first.details.deadAttacker).toBe(Math.ceil(counter * 1.2));
        expect(defended.first.details.deadDefender).toBe(Math.ceil(defended.damage));
        expect(defended.battle.defenders.map((general) => general.meta.personalStrategy)).toEqual([
            expect.objectContaining({ guardTurns: 0 }),
            expect.objectContaining({ guardTurns: 3 }),
        ]);
        // 공격자 특기뿐 아니라 적의 피해 경감과 성벽 전용 배율에도 맹공을 따로 곱한다.
        const reduced = run('none', { defenceTrait: sturdyTrait });
        expect(reduced.damage).toBeLessThan(baseline.damage);
        expect(run('attack', { defenceTrait: sturdyTrait }).damage).toBeCloseTo(reduced.damage * 1.25, 8);
        for (const attackTrait of [undefined, chargeTrait, siegeTrait]) {
            const wall = run('attack', { attackTrait, wallOnly: true });
            const original = run('disabled', { attackTrait, wallOnly: true });
            if (attackTrait === siegeTrait)
                expect(original.damage).toBeGreaterThan(run('disabled', { wallOnly: true }).damage);
            expect(wall.damage).toBeCloseTo(original.damage * 1.25, 8);
            expect(wall.first.details.rawDeadAttacker).toBe(original.first.details.rawDeadAttacker);
            expect(wall.meta?.personalStrategy).toEqual({ ...state, energy: 0 });
        }
    });

    it('flushes each fought defender before the attacker with a unique legacy epoch', () => {
        const attackerNation = buildNation();
        const defenderNation = { ...buildNation(), id: 2, name: 'DefenderNation', capitalCityId: 2 };
        const attackerCity = buildCity();
        const defenderCity = {
            ...buildCity(),
            id: 2,
            name: 'DefenderCity',
            nationId: defenderNation.id,
            defence: 0,
            wall: 0,
        };
        const attacker = { ...buildGeneral(100), crew: 10_000, rice: 100_000 };
        const firstDefender = {
            ...buildGeneral(10),
            id: 2,
            name: 'FirstDefender',
            nationId: defenderNation.id,
            cityId: defenderCity.id,
            crew: 1,
        };
        const secondDefender = {
            ...buildGeneral(10),
            id: 3,
            name: 'SecondDefender',
            nationId: defenderNation.id,
            cityId: defenderCity.id,
            crew: 1,
        };
        const outcome = resolveWarBattle({
            rng: new RandUtil(new ConstantRNG(0)),
            unitSet: buildUnitSet(),
            config: buildConfig(),
            time: { year: 200, month: 1, startYear: 180 },
            attacker: { general: attacker, city: attackerCity, nation: attackerNation },
            defenders: [
                { general: firstDefender, city: defenderCity, nation: defenderNation },
                { general: secondDefender, city: defenderCity, nation: defenderNation },
            ],
            defenderCity,
            defenderNation,
            legacyFlushSequence: new LegacyWarLogFlushSequence(100),
        });

        const groupsFor = (generalId: number): number[] => [
            ...new Set(
                outcome.logs
                    .filter((log) => log.generalId === generalId)
                    .map((log) => log.legacyFlushGroup)
                    .filter((group): group is number => group !== undefined)
            ),
        ];
        expect(groupsFor(firstDefender.id)).toEqual([100]);
        expect(groupsFor(secondDefender.id)).toEqual([101]);
        // group 102 is the city applyDB/rollback epoch. Ref then flushes the attacker.
        expect(groupsFor(attacker.id)).toEqual([103]);
    });

    it('writes the sortie time in the server UTC+9 wall clock', () => {
        const attacker = buildGeneral(80);
        attacker.turnTime = new Date('2026-07-26T13:38:45.000Z');
        const outcome = resolveWarBattle({
            rng: new RandUtil(new ConstantRNG(0)),
            unitSet: buildUnitSet(),
            config: buildConfig(),
            time: { year: 200, month: 1, startYear: 180 },
            attacker: { general: attacker, city: buildCity(), nation: buildNation() },
            defenders: [],
            defenderCity: buildCity(),
            defenderNation: buildNation(),
        });

        const sortie = outcome.logs.find((log) => log.text.includes('<M>진격</>합니다.'));
        expect(sortie?.text).toMatch(/ <1>22:38<\/>$/u);
    });

    it('persists multi-use battle item charges and removes the last charge', async () => {
        const general = buildGeneral(100);
        equipNewItem(general, 'item', 'event_충차', { charges: 2 });
        const itemModules = createItemActionModules(
            createItemModuleRegistry(await loadItemModules(['event_충차']))
        ).war;

        for (const expectedCharges of [1, null] as const) {
            general.crew = 5000;
            general.rice = 10000;
            const defenderCity = {
                ...buildCity(),
                defence: 100_000,
                defenceMax: 100_000,
                wall: 3000,
                wallMax: 3000,
            };
            const outcome = resolveWarBattle({
                rng: new RandUtil(new ConstantRNG(0)),
                unitSet: buildUnitSet(),
                config: buildConfig(),
                time: { year: 200, month: 1, startYear: 180 },
                attacker: {
                    general,
                    city: buildCity(),
                    nation: buildNation(),
                    modules: itemModules,
                },
                defenders: [],
                defenderCity,
                defenderNation: buildNation(),
            });

            const equipped = getEquippedItemInstance(general, 'item');
            if (expectedCharges === null) {
                expect(equipped).toBeNull();
                expect(general.role.items.item).toBeNull();
                expect(outcome.metrics?.attackerActivatedSkills).toMatchObject({
                    충차공격: 1,
                    아이템사용: 1,
                    충차: 1,
                    아이템소모: 1,
                });
                expect(outcome.logs.some((entry) => entry.text === '<C>충차</>를 사용!')).toBe(true);
            } else {
                expect(equipped?.state.charges).toBe(expectedCharges);
                expect(general.role.items.item).toBe('event_충차');
                expect(outcome.metrics?.attackerActivatedSkills).toMatchObject({ 충차공격: 1 });
                expect(outcome.metrics?.attackerActivatedSkills).not.toHaveProperty('아이템사용');
            }
        }
    });

    it('preserves a negative legacy ram remain value when combat ends before the final phase', async () => {
        const general = { ...buildGeneral(100), crew: 5000, rice: 10000 };
        equipNewItem(general, 'item', 'event_충차', { charges: 0 });
        const itemModules = createItemActionModules(
            createItemModuleRegistry(await loadItemModules(['event_충차']))
        ).war;

        const outcome = resolveWarBattle({
            rng: new RandUtil(new ConstantRNG(0)),
            unitSet: buildUnitSet(),
            config: buildConfig(),
            time: { year: 200, month: 1, startYear: 180 },
            attacker: {
                general,
                city: buildCity(),
                nation: buildNation(),
                modules: itemModules,
            },
            defenders: [],
            defenderCity: { ...buildCity(), defence: 1, defenceMax: 1 },
            defenderNation: buildNation(),
        });

        expect(outcome.conquered).toBe(true);
        expect(getEquippedItemInstance(general, 'item')?.state.charges).toBe(-1);
        expect(general.role.items.item).toBe('event_충차');
        expect(outcome.metrics?.attackerActivatedSkills).not.toHaveProperty('아이템사용');
    });

    it('removes a one-use battle item through the canonical inventory', async () => {
        const general = buildGeneral(100);
        equipNewItem(general, 'item', 'che_저격_수극');
        const itemModules = createItemActionModules(
            createItemModuleRegistry(await loadItemModules(['che_저격_수극']))
        ).war;

        const outcome = resolveWarBattle({
            rng: new RandUtil(new ConstantRNG(0)),
            unitSet: buildUnitSet(),
            config: buildConfig(),
            time: { year: 200, month: 1, startYear: 180 },
            attacker: {
                general,
                city: buildCity(),
                nation: buildNation(),
                modules: itemModules,
            },
            defenders: [],
            defenderCity: buildCity(),
            defenderNation: buildNation(),
        });

        expect(getEquippedItemInstance(general, 'item')).toBeNull();
        expect(general.role.items.item).toBeNull();
        expect(outcome.metrics?.attackerActivatedSkills).toMatchObject({
            아이템사용: 1,
            '수극(저격)': 1,
            아이템소모: 1,
        });
        expect(outcome.logs.some((entry) => entry.text === '<C>수극(저격)</>을 사용!')).toBe(true);
    });

    it("keeps Ref's '-' item-name activation when a weapon trigger fires without an item-slot item", async () => {
        const general = { ...buildGeneral(100), crew: 5000, rice: 10000 };
        equipNewItem(general, 'weapon', 'che_무기_07_맥궁');
        const itemModules = createItemActionModules(
            createItemModuleRegistry(await loadItemModules(['che_무기_07_맥궁']))
        ).war;

        const outcome = resolveWarBattle({
            rng: new RandUtil(new ConstantRNG(0)),
            unitSet: buildUnitSet(),
            config: buildConfig(),
            time: { year: 200, month: 1, startYear: 180 },
            attacker: {
                general,
                city: buildCity(),
                nation: buildNation(),
                modules: itemModules,
            },
            defenders: [],
            defenderCity: buildCity(),
            defenderNation: buildNation(),
        });

        expect(outcome.metrics?.attackerActivatedSkills).toMatchObject({
            아이템사용: 1,
            '-': 1,
        });
        expect(general.role.items.weapon).toBe('che_무기_07_맥궁');
    });

    it('handles supply rout when defender nation has no rice', () => {
        const rng = new RandUtil(new ConstantRNG(0));
        const config = buildConfig();
        const unitSet = buildUnitSet();
        const attackerNation = buildNation();
        const defenderNation = { ...buildNation(), rice: 0 };
        const city = buildCity();

        const outcome = resolveWarBattle({
            rng,
            unitSet,
            config,
            time: {
                year: 200,
                month: 1,
                startYear: 180,
            },
            attacker: {
                general: buildGeneral(80),
                city,
                nation: attackerNation,
            },
            defenders: [],
            defenderCity: city,
            defenderNation,
        });

        expect(outcome.conquered).toBe(true);
        expect(outcome.reports.length).toBeGreaterThan(0);
        expect(outcome.logs.map((log) => log.text)).toContain(
            '<M><b>【패퇴】</b></><D><b>TestNation</b></>이 병량 부족으로 <G><b>TestCity</b></>를 뺏기고 말았습니다.'
        );
    });
});
