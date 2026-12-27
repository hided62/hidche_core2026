import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import * as logic from '../../packages/logic/dist/index.js';
import { AXES, battleCases } from './survey-design.mjs';
import { prepareSurvey, measureGroup } from './survey-engine.mjs';
import { scoreGroup } from './opportunities.mjs';

const resources = new URL('../../resources/unitset/', import.meta.url);
const read = async (name) => JSON.parse(await readFile(new URL(name, resources), 'utf8'));
const che = await read('unitset_che.json');
const engine = await prepareSurvey(che, AXES, 12);
const group = (id) => engine.catalog.groups.find((g) => g.id === id);
const find = (key) => engine.catalog.groups.flatMap((g) => g.choices).find((c) => c.key === key);
const probes = (key) => Object.fromEntries(engine.probes(find(key), ['s1', 's2']).map((r) => [r.id, r.values[0]]));

test('모든 등록 모듈을 한 번씩 관측하고 중립·은둔과 이벤트 장비는 별도로 구분한다', () => {
    for (const [axis, keys] of Object.entries({
        nation: logic.NATION_TRAIT_KEYS,
        personality: logic.PERSONALITY_TRAIT_KEYS,
        domestic: logic.DOMESTIC_TRAIT_KEYS,
        war: logic.WAR_TRAIT_KEYS,
        eventDomestic: logic.EVENT_DOMESTIC_TRAIT_KEYS,
        item: logic.ITEM_KEYS,
    })) {
        const actual = engine.catalog.groups
            .filter((g) => g.axis === axis)
            .flatMap((g) => g.choices)
            .filter((c) => c.key !== 'none')
            .map((c) => c.key);
        assert.deepEqual(actual.toSorted(), keys.toSorted());
    }
    assert.equal(find('che_은둔').hidden, true);
    assert.equal(find('che_중립').control, true);
    assert.equal(group('family').choices.length, 5);
    assert.equal(group('tech').choices.length, 13);
    assert.deepEqual(
        group('unit').choices.map((c) => c.unit),
        logic
            .parseUnitSetDefinition(che)
            .crewTypes.filter((u) => u.armType > 0)
            .map((u) => u.id)
    );
    assert.ok(
        group('item.event.item')
            .choices.slice(1)
            .every((c) => c.key.startsWith('event_'))
    );
    for (const axis of AXES) {
        const cases = battleCases(engine.catalog, axis);
        assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
        assert.ok(cases.some((c) => c.mode === 'siege'));
        assert.ok(cases.some((c) => c.role === 'defend' && c.wallet));
    }
});

test('병종표별 모든 장수 병종에서 실제 금 예산 징병 직후 전투가 실행된다', async () => {
    for (const file of (await readdir(resources)).filter(
        (name) => name.startsWith('unitset_') && name.endsWith('.json')
    )) {
        const fixture = await prepareSurvey(await read(file), ['unit'], 15);
        const cell = battleCases(fixture.catalog, 'unit').find((c) => c.wallet);
        for (const c of fixture.catalog.groups[0].choices)
            assert.ok(Number.isFinite(fixture.battle(c, cell, 'all-units').exchange), file + '/' + c.name);
    }
});

test('국가·성격·특기·장비의 비전투 강점과 대가를 실제 행동 모듈로 관측한다', () => {
    const neutral = probes('none');
    assert.equal(probes('che_종횡가')['strategy/의병모집/delay'], 18);
    assert.equal(probes('che_종횡가')['income/gold'], 900);
    assert.equal(probes('che_출세')['growth/experience'], 100 * 1.1);
    assert.equal(probes('che_은둔')['growth/단련'], 0.2 + 0.1);
    assert.equal(probes('che_경작')['development/농업/cost'], 80);
    assert.equal(probes('che_경작')['development/상업/cost'], 100);
    assert.equal(probes('che_귀모')['strategy/계략/성공'], 0.4);
    assert.equal(probes('che_징병')['recruit/모병/1100/train'], 84);
    assert.equal(probes('che_event_징병')['recruit/징병/1100/population'], 0);
    assert.equal(probes('che_치료_환약')['care/self'], 1);
    assert.equal(probes('che_의술')['care/self'], 1);
    assert.equal(probes('che_보물_도기')['income/saleBonus'], 60000);
    for (const name of ['징병', '모병']) {
        const id = `recruit/${name}/1100/gold`;
        assert.ok(probes('che_안전')[id] < neutral[id] && neutral[id] < probes('che_출세')[id]);
    }
});

test('기술은 대상만 바꾸며 공수·비용·기술 요건과 실제 전투에 반영된다', () => {
    const [first, last] = [group('tech').choices[0], group('tech').choices.at(-1)];
    assert.ok(last.meetsTech.length > first.meetsTech.length);
    assert.equal(last.ability, logic.getTechAbility(12000, 12));
    assert.equal(last.costFactor, logic.getTechCost(12000, 12));
    for (const role of ['attack', 'defend']) {
        const cell = battleCases(engine.catalog, 'tech').find((c) => c.need === role);
        const payload = engine.payloadFor(first, cell, 'fixed');
        assert.deepEqual(
            [payload.attackerNation.tech, payload.defenderNation.tech],
            role === 'attack' ? [0, 3000] : [3000, 0]
        );
        assert.ok(engine.battle(first, cell, 'fixed').exchange < engine.battle(last, cell, 'fixed').exchange);
    }
    const cost = (c) => engine.probes(c, ['s']).find((r) => r.id === 'recruit/징병/1100/gold').values[0];
    assert.ok(cost(first) < cost(last));
});

test('성격은 실제 징병·사기와 교환차에 영향을 주고, 같은 seed와 대진을 재현한다', () => {
    const cell = battleCases(engine.catalog, 'personality').find((c) => c.need === 'mobilize');
    const safe = engine.payloadFor(find('che_안전'), cell, 's');
    const ambitious = engine.payloadFor(find('che_출세'), cell, 's');
    assert.ok(safe.attackerGeneral.crew > ambitious.attackerGeneral.crew);
    assert.deepEqual(safe.defenderGenerals, ambitious.defenderGenerals);
    const ready = battleCases(engine.catalog, 'personality').find((c) => c.need === 'attack');
    const run = (key) => engine.battle(find(key), ready, 'fixed');
    assert.deepEqual(run('che_안전'), run('che_안전'));
    assert.notEqual(run('che_안전').exchange, run('che_의협').exchange);
});

test('동일 조건의 두 후보가 모집·일반 전투에서 구별되지 않으면 과제 비중을 만들지 않는다', () => {
    const g = {
        id: 'negative',
        axis: 'family',
        choices: [
            { key: 'first', unit: 1100 },
            { key: 'second', unit: 1100 },
        ],
    };
    const rows = measureGroup(engine, g, 'negative', 2);
    const report = scoreGroup(g, rows, {}, 2);
    assert.equal(report.distance, null);
    assert.equal(report.counts.flat, rows.length);
    assert.ok(rows.some((row) => row.need === 'attack' && row.values.first.length === 2));
});
