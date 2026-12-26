import { loadScenarioDefinitionById } from '../src/scenario/scenarioLoader.js';
import { describe, expect, it } from 'vitest';
import {
    readPersonalStrategy,
    resolvePersonalStrategyRules,
    type City,
    type Nation,
    type TurnCommandEnv,
} from '@sammo-ts/logic';

import { composeCalendarHandlers } from '../src/turn/calendarHandlers.js';
import { InMemoryTurnWorld } from '../src/turn/inMemoryWorld.js';
import { createMonthlyBoundaryPreHandler } from '../src/turn/monthlyBoundaryPreHandler.js';
import { createNationTurnMonthlyHandler } from '../src/turn/nationTurnMonthlyHandler.js';
import type { TurnGeneral, TurnWorldSnapshot, TurnWorldState } from '../src/turn/types.js';

const buildGeneral = (id: number, makeLimit: number, refreshScoreTotal: number): TurnGeneral => ({
    id,
    name: `장수${id}`,
    nationId: 0,
    cityId: id,
    troopId: 0,
    stats: { leadership: 50, strength: 50, intelligence: 50 },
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
    gold: 1_000,
    rice: 1_000,
    crew: 0,
    crewTypeId: 0,
    train: 0,
    atmos: 0,
    age: 20,
    npcState: 2,
    triggerState: { flags: {}, counters: {}, modifiers: {}, meta: {} },
    meta: { killturn: 0, makelimit: makeLimit },
    refreshScoreTotal,
    turnTime: new Date('0200-12-01T00:00:00.000Z'),
});

const buildCity = (id: number, state: number, term: number): City => ({
    id,
    name: `도시${id}`,
    nationId: id <= 2 ? 1 : 0,
    level: 1,
    state,
    population: 1_000,
    populationMax: 2_000,
    agriculture: 100,
    agricultureMax: 200,
    commerce: 100,
    commerceMax: 200,
    security: 100,
    securityMax: 200,
    supplyState: 1,
    frontState: 0,
    defence: 100,
    defenceMax: 200,
    wall: 100,
    wallMax: 200,
    conflict: { 1: id * 10 },
    meta: { term },
});

const nation: Nation = {
    id: 1,
    name: 'fixture-nation-1',
    color: '#777777',
    capitalCityId: 1,
    chiefGeneralId: null,
    gold: 0,
    rice: 0,
    power: 0,
    level: 1,
    typeCode: 'che_중립',
    meta: {
        rate: 35,
        rate_tmp: 10,
        strategic_cmd_limit: 2,
        surlimit: 1,
        spy: { 1: 1, 2: 2 },
    },
};

const commandEnv = { develCost: 18 } as TurnCommandEnv;

describe('monthly pre-update boundary', () => {
    it('charges at the end of each month including December without double counting declarations or wars', async () => {
        const scenario = await loadScenarioDefinitionById(917);
        const general = (id: number, nationId: number, npcState = 0) => ({
            ...buildGeneral(id, 0, 1),
            nationId,
            npcState,
        });
        const state: TurnWorldState = {
            id: 1,
            currentYear: 200,
            currentMonth: 12,
            tickSeconds: 600,
            lastTurnTime: new Date('0200-12-01T00:00:00.000Z'),
            meta: {},
        };
        const snapshot: TurnWorldSnapshot = {
            scenarioConfig: scenario.config,
            map: { id: 'test', name: 'test', cities: [] },
            events: [],
            initialEvents: [],
            troops: [],
            cities: [],
            nations: [1, 2, 3, 4].map((id) => ({ ...nation, id })),
            generals: [general(1, 1), general(2, 2), general(3, 3), general(4, 4), general(5, 0), general(6, 1, 2)],
            diplomacy: [
                [1, 2, 1],
                [2, 1, 1],
                [3, 1, 0],
            ].map(([fromNationId, toNationId, state]) => ({
                fromNationId: fromNationId!,
                toNationId: toNationId!,
                state: state!,
                term: 6,
                dead: 0,
                meta: {},
            })),
        };
        let world: InMemoryTurnWorld | null = null;
        const calendarHandler = createMonthlyBoundaryPreHandler({ getWorld: () => world, startYear: 180, commandEnv });
        world = new InMemoryTurnWorld(state, snapshot, {
            schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
            calendarHandler,
            autoAdvanceDiplomacyMonth: false,
        });
        const balances = () => world!.listGenerals().map((g) => g.meta.personalStrategy);
        // 기수가 이미 진행 중이어도 새 장수는 지난 달의 기력을 소급해 받지 않는다.
        const rules = resolvePersonalStrategyRules(scenario.config)!;
        const energy = () =>
            world!
                .listGenerals()
                .filter((g) => g.npcState < 2)
                .map((g) => readPersonalStrategy(g.meta, rules).energy);
        expect(energy()).toEqual([0, 0, 0, 0, 0]);
        for (let month = 1; month <= 51; month++) {
            await world.advanceMonth(new Date(state.lastTurnTime.getTime() + month * 600000));
            if (month === 1) {
                expect(balances()).toEqual(
                    [1, 1, 1, 4, 0, undefined].map((energy) =>
                        energy === undefined ? undefined : { energy, lastMonth: 2411, attackTurns: 0, guardTurns: 0 }
                    )
                );
            }
            if (month === 12) expect(energy()).toEqual([12, 12, 12, 48, 0]);
            if (month === 48) expect(energy()).toEqual([48, 48, 48, 192, 0]);
            if (month === 49) expect(energy()).toEqual([49, 49, 49, 196, 0]);
            if (month === 50) expect(energy()).toEqual([50, 50, 50, 200, 0]);
        }
        expect(balances()[0]).toMatchObject({ energy: 51, lastMonth: 2461 });
        expect(balances()[3]).toMatchObject({ energy: 200 });
        expect(balances()[4]).toMatchObject({ energy: 0 });
        expect(balances()[5]).toBeUndefined();
    });

    it('matches the fixed legacy preUpdateMonthly state transition before MONTH actions', async () => {
        const state: TurnWorldState = {
            id: 1,
            currentYear: 200,
            currentMonth: 12,
            tickSeconds: 600,
            lastTurnTime: new Date('0200-12-01T00:00:00.000Z'),
            meta: { develcost: 18 },
        };
        const snapshot: TurnWorldSnapshot = {
            scenarioConfig: {
                stat: { total: 300, min: 10, max: 100, npcTotal: 150, npcMax: 50, npcMin: 10, chiefMin: 70 },
                iconPath: '',
                map: {},
                const: {},
                environment: { mapName: 'test', unitSet: 'default' },
            },
            map: { id: 'test', name: 'test', cities: [] },
            diplomacy: [],
            events: [],
            initialEvents: [],
            generals: [buildGeneral(1, 2, 101), buildGeneral(2, 0, 1)],
            cities: [
                buildCity(1, 31, 1),
                buildCity(2, 32, 2),
                buildCity(3, 33, 0),
                buildCity(4, 34, 3),
                buildCity(5, 41, 1),
                buildCity(6, 42, 2),
                buildCity(7, 43, 3),
            ],
            nations: [nation],
            troops: [],
        };
        let world: InMemoryTurnWorld | null = null;
        const trace: unknown[] = [];
        const boundaryHandler = createMonthlyBoundaryPreHandler({
            getWorld: () => world,
            startYear: 190,
            commandEnv,
        });
        const nationHandler = createNationTurnMonthlyHandler({ getWorld: () => world });
        world = new InMemoryTurnWorld(state, snapshot, {
            schedule: { entries: [{ startMinute: 0, tickMinutes: 10 }] },
            calendarHandler: composeCalendarHandlers(boundaryHandler, nationHandler, {
                onMonthChanged: () => {
                    trace.push({
                        state: world?.listCities().map((city) => city.state),
                        rate: world?.getNationById(1)?.meta.rate_tmp,
                        develCost: commandEnv.develCost,
                    });
                },
            }),
        });

        await world.advanceMonth(new Date('0201-01-01T00:00:00.000Z'));

        expect(world.listGenerals().map((general) => [general.meta.makelimit, general.refreshScoreTotal])).toEqual([
            [1, 99],
            [0, 0],
        ]);
        expect(world.getNationById(1)?.meta).toEqual(
            expect.objectContaining({
                rate: 35,
                rate_tmp: 35,
                strategic_cmd_limit: 1,
                surlimit: 0,
                spy: { 2: 1 },
            })
        );
        expect(world.listCities().map((city) => city.state)).toEqual([0, 31, 0, 33, 0, 41, 42]);
        expect(world.listCities().map((city) => city.meta.term)).toEqual([0, 1, 0, 2, 0, 1, 2]);
        expect(world.listCities().map((city) => city.conflict)).toEqual([
            {},
            { 1: 20 },
            {},
            { 1: 40 },
            {},
            { 1: 60 },
            { 1: 70 },
        ]);
        expect(world.getState().meta.develcost).toBe(40);
        expect(commandEnv.develCost).toBe(40);
        expect(trace).toEqual([{ state: [0, 31, 0, 33, 0, 41, 42], rate: 35, develCost: 40 }]);
    });
});
