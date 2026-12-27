import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareScores, scoreGroup, scoreSurvey } from './opportunities.mjs';

const group = { id: 'test', choices: ['a', 'b', 'c'].map((key) => ({ key })) };
function row(id, a, b, c, extra = {}) {
    return { id, need: id.split('/')[0], direction: 'max', margin: 0, values: { a: [a], b: [b], c: [c] }, ...extra };
}
const one = row('attack/1', 3, 2, 1);
const two = row('defend/1', 0, 1, 0);
const three = row('growth/1', 3, 3, 4);
const shares = (g) => g.choices.map((c) => c.share);

test('세 역할이 나눠 가진 균형과 모든 값이 같은 경우를 구별한다', () => {
    const roles = scoreGroup(group, [one, two, three]);
    assert.deepEqual(shares(roles), [1 / 3, 1 / 3, 1 / 3]);
    assert.equal(roles.distance, 0);
    assert.equal(roles.covered, 3);
    assert.ok(roles.choices.every((c) => !c.dominatedBy.length && c.sole === 1));
    const flat = scoreGroup(group, [row('same', 1, 1, 1)]);
    assert.deepEqual(shares(flat), [null, null, null]);
    assert.equal(flat.distance, null);
    assert.equal(flat.counts.flat, 1);
    assert.deepEqual(flat.identical, [['a', 'b', 'c']]);
    assert.deepEqual(roles.identical, []);
});

test('대진 수는 목적 비중을 늘리지 않고, 과제별 가중치와 공동 우위를 나눠 배분한다', () => {
    const rows = [one, row('attack/2', 0, 4, 4), two, three];
    const report = scoreGroup(group, rows, { needs: { attack: 3, growth: 0 }, cases: { 'attack/1': 2 } });
    assert.deepEqual(shares(report), [0.5, 0.375, 0.125]);
    assert.equal(report.counts.disabled, 1);
    assert.equal(report.choices[1].byNeed.attack, 0.125);
    assert.equal(report.choices[1].shared, 1);
    assert.equal(report.choices[1].sole, 1);
    assert.deepEqual(shares(scoreGroup(group, rows, { defaultWeight: 0 })), [null, null, null]);
    assert.deepEqual(shares(scoreGroup(group, rows.toReversed(), { cases: { 'attack/2': 0 } })), [1 / 3, 1 / 3, 1 / 3]);
});

test('대조군과 미선택 항목을 제외하고 값이 작을수록 좋은 과제와 허용폭 경계를 처리한다', () => {
    const g = {
        id: 'sample',
        choices: [...group.choices, { key: 'empty', control: true }, { key: 'hidden', hidden: true }],
    };
    const r = row('cost', 0, 0, 0, {
        direction: 'min',
        margin: 1,
        values: { a: [5], b: [6], c: [9], empty: [10], hidden: [1] },
    });
    const scored = scoreGroup(g, [r]);
    assert.deepEqual(shares(scored), [0.5, 0.5, 0]);
    assert.deepEqual(scored.choices[2].dominatedBy, ['a', 'b']);
    assert.deepEqual(scored.cases[0].winners, ['a', 'b']);
    assert.equal(scored.cases[0].means.hidden, 1);
    assert.deepEqual(shares(scoreGroup(g, [r], { marginScale: 0 })), [1, 0, 0]);
    r.values.empty = [7];
    assert.deepEqual(shares(scoreGroup(g, [r])), [1, 0, 0]);
    r.values.empty = [6];
    const bad = scoreGroup(g, [r]);
    assert.equal(bad.counts['no-gain'], 1);
    assert.equal(bad.choices[2].worsened, 1);
    assert.equal(bad.distance, null);
});

test('우위와 반분 결과는 같은 표본 인덱스로 따로 판정한다', () => {
    const r = row('attack', 0, 0, 0, { values: { a: [3, 1, 3, 1], b: [1, 3, 1, 3], c: [0, 0, 0, 0] } });
    const scored = scoreGroup(group, [r], {}, 4);
    assert.deepEqual(shares(scored), [0.5, 0.5, 0]);
    assert.deepEqual(
        scored.choices.map((c) => c.halfShares),
        [
            [1, 0],
            [0, 1],
            [0, 0],
        ]
    );
    assert.deepEqual(scored.choices[2].dominatedBy, ['a', 'b']);
    assert.ok(Math.abs(scored.distance - 1 / 3) < 1e-10);
});

test('예산으로 선택 가능 집합을 좁히고 단독 구매 가능을 우위로 세지 않는다', () => {
    const shop = { id: 'item.shop.horse', choices: group.choices.map((c, i) => ({ ...c, cost: (i + 1) * 1000 })) };
    const score = scoreGroup(shop, [row('speed', 1, 2, 3)]);
    assert.deepEqual(
        score.availability.map((r) => r.shares),
        [{ a: null }, { a: 0, b: 1 }, { a: 0, b: 0, c: 1 }]
    );
    assert.deepEqual(shares(score), [0, 0, 1]);
});

test('같은 비중이어도 원 단위 변화가 남고 다른 과제 비교는 거부한다', () => {
    const after = scoreGroup(group, [row('attack/1', 7, 2, 0)]);
    const before = scoreGroup(group, [one]);
    compareScores([after], [before]);
    assert.equal(after.previousDistance, after.distance);
    assert.deepEqual(after.cases[0].change, { a: 4, b: 0, c: -1 });
    assert.throws(() => compareScores([after], [scoreGroup(group, [two])]), /Incompatible/);
});

test('오탈자·음수 가중치, 중복·결측·비유한 값이나 잘린 표본은 거부한다', () => {
    for (const config of [
        { needs: { unknown: 1 } },
        { needs: { attack: -1 } },
        { cases: { x: 1 } },
        { defaultWeight: NaN },
        { cases: null },
        { typo: 1 },
        { marginScale: -1 },
    ])
        assert.throws(() => scoreSurvey({ groups: [group] }, { test: [one] }, config, 4));
    for (const values of [
        { a: [1], b: [1] },
        { a: [NaN], b: [1], c: [1] },
        { a: [1], b: [1, 2], c: [1] },
        { a: [1, 2], b: [1, 2], c: [1, 2] },
    ])
        assert.throws(() => scoreGroup(group, [{ ...one, values }], {}, 4), /Invalid/);
    assert.throws(() => scoreGroup(group, [one, one]), /Invalid/);
});
