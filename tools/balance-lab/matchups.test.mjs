import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as logic from '../../packages/logic/dist/index.js';
import { CommandResolver } from '../../packages/logic/dist/src/actions/turn/general/che_징병.js';
import { prepareSurvey } from './survey-engine.mjs';
import { alternatives, comparisons, leadsAtSomeWeight, readBattle } from './matchup-analysis.mjs';
import { choiceSets, makeRunner, matchupPlan } from './matchup-design.mjs';
import { nationPreferences } from './nation-preferences.mjs';

const read = async (name) => JSON.parse(await readFile(new URL('../../resources/' + name, import.meta.url), 'utf8'));
const resource = await read('unitset/unitset_che.json');
const map = await read('map/map_che.json');
const unitSet = logic.parseUnitSetDefinition(resource);
const stages = [0, 1000, 2000, 3000].map((tech) => choiceSets(logic, unitSet, map, tech));
const runner = await makeRunner(logic, CommandResolver, unitSet);

test('CHE의 실제 해금 조건으로 동시 보유하는 대안과 지역이 다른 대안을 구별한다', () => {
    assert.deepEqual(
        stages.map((s) => s.all.length),
        [5, 15, 22, 33]
    );
    assert.deepEqual(stages[3].common, [1100, 1200, 1300, 1400, 1405, 1500, 1501]);
    assert.ok(stages[2].local.왜.includes(1403));
    assert.ok(!stages[1].local.왜.includes(1403));
    assert.deepEqual(alternatives(stages[3], [1400, 1401, 1402, 1403, 1405, 1408], 1403), [1400, 1405]);
    assert.deepEqual(alternatives(stages[3], [1100, 1101, 1102, 1104], 1104), [1100, 1101]);
    assert.deepEqual(alternatives(stages[3], [1100, 1101, 1102, 1104], 1101), [1100]);
    assert.equal(matchupPlan(stages, 'field').length, 3 * (5 ** 2 + 15 ** 2 + 22 ** 2 + 33 ** 2));
});

test('고정 인원, 통솔 한도, 양측 실제 징병비와 병종 특기를 분리한다', async () => {
    const input = { unit: 1406, opponent: 1501, tech: 3000 };
    const setup = (profile, tech = 3000) => runner.setup({ ...input, profile, tech }, 's');
    const equal = setup('equal');
    assert.equal(equal.attackerGeneral.intel, 90);
    assert.equal(equal.defenderGenerals[0].leadership, 150);
    assert.equal(equal.defenderGenerals[0].crew, 7000);
    assert.equal(setup('capacity').defenderGenerals[0].crew, 15000);
    const draft = setup('draft');
    const expert = setup('expert-draft');
    const survey = await prepareSurvey(resource, ['unit'], 12);
    const fresh = survey.payloadFor(
        input,
        { mode: 'field', role: 'attack', build: 'scholar', opponentBuild: 'command', wallet: 900 },
        's'
    );
    assert.equal(draft.attackerGeneral.crew, fresh.attackerGeneral.crew);
    assert.equal(draft.defenderGenerals[0].crew, fresh.defenderGenerals[0].crew);
    assert.equal(draft.attackerGeneral.train, 100);
    assert.equal(draft.defenderGenerals[0].atmos, 100);
    assert.equal(expert.attackerGeneral.special2, 'che_귀병');
    assert.equal(expert.defenderGenerals[0].special2, 'che_공성');
    assert.equal(setup('focus').attackerGeneral.special2, 'che_집중');
    assert.equal(setup('scheme').defenderGenerals[0].special2, 'che_공성');
    assert.ok(setup('low').attackerGeneral.crew < draft.attackerGeneral.crew);
    assert.ok(setup('high').attackerGeneral.crew > draft.attackerGeneral.crew);
    assert.ok(expert.attackerGeneral.crew > draft.attackerGeneral.crew);
    assert.ok(expert.defenderGenerals[0].crew > draft.defenderGenerals[0].crew);
    const early = runner.setup({ unit: 1100, opponent: 1200, tech: 1000, profile: 'draft' }, 's');
    assert.equal(early.attackerNation.tech, 1000);
    assert.equal(early.defenderNation.tech, 1000);
    const late = runner.setup({ unit: 1100, opponent: 1200, tech: 3000, profile: 'draft' }, 's');
    assert.ok(early.attackerGeneral.crew > late.attackerGeneral.crew);
});

test('장수 고정 대진은 지정한 공수 쪽만 읽고 상대 장수 배분을 유지한다', () => {
    const stage = stages[0];
    const plan = matchupPlan([stage], 'assignment');
    assert.equal(plan.length, 3 * 2 * stage.all.length ** 2);
    const input = plan.filter((p) => p.profile === 'scholar' && p.unit === 1100 && p.opponent === 1500);
    assert.equal(input.length, 2);
    for (const cell of input) {
        const payload = runner.setup(cell, 's');
        const attack = cell.fixedRole === 'attack';
        assert.equal(payload.attackerGeneral.intel, attack ? 90 : 30);
        assert.equal(payload.defenderGenerals[0].leadership, attack ? 150 : 90);
        assert.equal(payload.defenderGenerals[0].intel, attack ? 30 : 90);
        const records = readBattle(runner.measure(cell, 's', 2));
        assert.equal(records.length, 1);
        assert.equal(records[0].role, cell.fixedRole);
        assert.equal(records[0].unit, attack ? 1100 : 1500);
    }
    const rows = plan.map((cell) => ({
        ...cell,
        attack: 7000,
        defend: 7000,
        values: [[0, cell.fixedRole === 'attack' ? 700 : 0, 0, 0, 0, 0]],
    }));
    const result = comparisons({ stages: [stage], units: unitSet.crewTypes, rows });
    assert.equal(result.unit.length, 3 * stage.all.length);
    for (const u of result.unit) {
        assert.equal(u.tasks, stage.all.length * 2);
        assert.ok(Math.abs(u.exchange - 0.05) < 1e-12);
    }
});

test('임의 예산으로 통솔 한도 전후의 병력을 측정하고 잘못된 목록을 거부한다', () => {
    const candidates = [{ tech: 3000, all: [1305, 1307] }];
    const plan = matchupPlan(candidates, 'budget', [900, 1827]);
    assert.equal(plan.length, 8);
    assert.equal(plan[4].profile, 'gold-1827');
    const scarce = runner.setup(plan[0], 's');
    const full = runner.setup(plan[4], 's');
    assert.ok(full.attackerGeneral.crew > scarce.attackerGeneral.crew);
    assert.ok(full.defenderGenerals[0].crew > scarce.defenderGenerals[0].crew);
    assert.throws(() => matchupPlan(candidates, 'field', [900]), /--gold/);
    for (const gold of [[], [0], [2.5], [10, 10], [NaN]])
        assert.throws(() => matchupPlan(candidates, 'budget', gold), /--gold/);
});

test('하나의 전투에서 공수 손실률을 각자의 최초 병력으로 계산하고 반분 표본을 보존한다', () => {
    const row = {
        unit: 1100,
        opponent: 1400,
        attack: 6000,
        defend: 3000,
        values: [
            [3000, 750, 1, 2, 0, 0],
            [0, 750, 0, 1, 0, 0],
        ],
    };
    const [a, d] = readBattle(row, 0);
    assert.deepEqual([a.loss, a.kept, a.exchange, d.loss, d.kept, d.exchange], [0.25, 0.5, -0.25, 0.5, 0.75, 0.25]);
    assert.equal(d.opponent, 1100);
    assert.equal(d.unit, 1400);
    assert.equal(readBattle(row, 1)[0].exchange, 0.25);
    assert.equal(readBattle(row)[0].exchange, 0);
});

test('성벽 단독과 수비 장수 동반을 구별하고 중복된 성벽 보고를 한 번만 센다', () => {
    const cell = { unit: 1502, tech: 3000, profile: 'equal', wall: 5000 };
    assert.equal(runner.setup(cell, 's').defenderGenerals.length, 0);
    const guard = { ...cell, opponent: 1100 };
    assert.equal(runner.setup({ ...guard, profile: 'thin' }, 's').defenderGenerals[0].crew, 2500);
    const first = runner.measure(guard, 'wall', 4);
    assert.deepEqual(first, runner.measure(guard, 'wall', 4));
    const payload = runner.setup(guard, JSON.stringify(['wall', 3000, 0]));
    logic.processBattleSimJob(payload, {
        onBattleResolved(o) {
            const city = o.reports.filter((r) => r.type === 'city');
            assert.ok(city[0].dead > 0);
            assert.equal(first.values[0][4], city[0].dead);
        },
    });
    assert.ok(readBattle(first)[0].defenderKept < 1);
});

test('동군 경쟁자가 없는 경우와 과제 차이가 없는 경우는 우위로 계산하지 않는다', () => {
    const one = [stages[0]];
    const rows = matchupPlan(one, 'field')
        .filter((r) => r.profile === 'equal')
        .map((r) => ({ ...r, attack: 1000, defend: 1000, values: [[0, 0, 0, 0, 0, 0]] }));
    const data = { stages: one, units: unitSet.crewTypes, rows };
    const flat = comparisons(data);
    assert.ok(flat.family.every((r) => r.share === null && r.byArm === null));
    assert.ok(flat.unit.every((r) => r.familyExchange === null && r.local === null));
    rows[1].values[0][1] = 100;
    const summary = comparisons(data);
    const base = summary.family.filter((r) => r.pool === 'base');
    assert.equal(base[0].active, 2);
    assert.equal(base[0].sole, 1);
    for (const key of ['share', 'byArm']) assert.ok(Math.abs(base.reduce((s, r) => s + r[key], 0) - 1) < 1e-10);
});

test('두 병종이 공동 선두여도 동군은 한 번만 세고 서로 다른 최고값을 합치지 않는다', () => {
    const stage = stages[1];
    const rows = matchupPlan([stage], 'field')
        .filter((r) => r.profile === 'equal')
        .map((r) => ({
            ...r,
            attack: 1000,
            defend: 1000,
            values: [[0, [1301, 1302].includes(r.unit) ? 600 : 500, 0, 0, 0, 0]],
        }));
    const result = () =>
        comparisons({ stages: [stage], units: unitSet.crewTypes, rows }).family.find(
            (f) => f.pool === 'all' && f.family === 3
        );
    const cavalry = result();
    assert.equal(cavalry.tasks, stage.all.length * 2);
    assert.equal(cavalry.mixedSole, stage.all.length);
    assert.equal(cavalry.loss.sole, stage.all.length);
    assert.equal(cavalry.loss.share, 1);
    assert.equal(cavalry.kept.share, null);
    for (const row of rows) {
        // 서로 다른 두 기병은 적 손실률과 아군 잔존율이 각각 60/10, 10/60이다.
        // 보병의 58.5/58.5를 이기려면 두 기병의 최고값을 잘못 합쳐야 한다.
        const [loss, kept] =
            row.unit === 1301
                ? [600, 100]
                : row.unit === 1302
                  ? [100, 600]
                  : row.unit === 1100
                    ? [585, 585]
                    : [300, 300];
        row.values[0] = [1000 - kept, loss, 0, 0, 0, 0];
    }
    const split = result();
    assert.equal(split.loss.near, stage.all.length);
    assert.equal(split.kept.near, stage.all.length);
    assert.equal(split.mixedSole, 0);
});

test('중간 가중치에서만 생기는 단독 우위와 정확히 허용폭인 경계를 구별한다', () => {
    const unit = { loss: 0.6, kept: 0.6 };
    const others = [
        { loss: 0.7, kept: 0.3 },
        { loss: 0.4, kept: 0.9 },
    ];
    assert.ok(leadsAtSomeWeight(unit, others, 0.02));
    assert.ok(!leadsAtSomeWeight(unit, others, 0.05));
    assert.ok(!leadsAtSomeWeight(unit, [unit], 0));
    assert.ok(!leadsAtSomeWeight(unit, [], 0));
    assert.ok(leadsAtSomeWeight(unit, [{ loss: 0.6, kept: 0.3 }], 0.02));
});

test('동군이 전부 비슷하면 비중을 비우고 나머지는 자원 조건별로 균등하게 나눈다', () => {
    const stage = stages[1];
    const rows = matchupPlan([stage], 'field').map((r) => ({
        ...r,
        attack: 1000,
        defend: 1000,
        values: [
            [0, r.unit === (r.profile === 'equal' ? 1301 : r.profile === 'draft' ? 1302 : 0) ? 100 : 0, 0, 0, 0, 0],
        ],
    }));
    const data = comparisons({ stages: [stage], units: unitSet.crewTypes, rows });
    const cavalry = data.withinFamily.filter((r) => r.family === 3);
    assert.ok(cavalry.every((r) => r.profiles === 2));
    assert.ok(Math.abs(cavalry.reduce((s, r) => s + r.share, 0) - 1) < 1e-10);
    assert.ok(data.withinFamily.filter((r) => r.family !== 3).every((r) => r.share === null));
    assert.ok(data.unit.some((r) => r.id === 1301 && r.profile === 'equal' && r.mixedSole > 0));
});

test('국가별 중복 효과를 묶고 불이익을 반영해 공동·단독 최선을 구분한다', async () => {
    const engine = await prepareSurvey(resource, ['nation'], 12);
    const choices = engine.catalog.groups.find((g) => g.id === 'nation').choices;
    const cases = new Map();
    for (const choice of choices)
        for (const r of engine.probes(choice, ['s'])) {
            if (!cases.has(r.id)) cases.set(r.id, { ...r, values: {} });
            cases.get(r.id).values[choice.key] = r.values;
        }
    const data = { catalog: engine.catalog, measurements: { nation: [...cases.values()] } };
    const result = nationPreferences(data);
    assert.equal(result.choices.length, 13);
    assert.equal(result.total, 3 ** 10 - 1);
    assert.ok(result.active < result.total);
    assert.ok(Math.abs(result.choices.reduce((s, c) => s + c.share, 0) - 1) < 1e-10);
    for (const c of result.choices) {
        assert.ok(c.sole <= c.top && c.top <= result.active);
        if (!c.sole) continue;
        const score = ({ effects }) => effects.reduce((sum, v, i) => sum + v * c.example[i], 0);
        assert.ok(score(c) > 0 && result.choices.every((other) => other === c || score(other) < score(c)));
    }
    assert.equal(nationPreferences(data, 2).total, 2 ** 10 - 1);
    const key = result.choices[0].key;
    cases.get('development/수비/cost').values[key] = [80];
    cases.get('development/성벽/score').values[key] = [90];
    assert.throws(() => nationPreferences(data), /Conflicting effects/);
});
