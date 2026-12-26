import assert from 'node:assert/strict';
import test from 'node:test';

import {
    amplifyPattern,
    extractPattern,
    forecastStrategyShortages,
    generalTurnEditorModeStorageKey,
    moveQueueRange,
    normalizedSelection,
    prepareCommandPattern,
    selectStep,
} from '../src/components/command/commandQueue.ts';

const strategyQueue = (...reserved: number[]) =>
    Array.from({ length: 30 }, (_, index) =>
        reserved.includes(index + 1) ? { index, personalStrategy: 'domestic' as const } : { index }
    );
const peace = { energy: 48, cost: 48, capacity: 200, monthlyCharge: 4 };

void test('only spends funded strategies and recovers across all 30 turns', () => {
    const queue = strategyQueue(1, 6, 13, 24, 25, 30);
    assert.deepEqual(
        [...forecastStrategyShortages(queue, peace, 0)],
        [
            [5, 20],
            [23, 44],
            [29, 20],
        ]
    );
    // 1턴을 취소하면 6턴에 소모한 뒤에도 20이 남아 13턴은 그대로 발동할 수 있다.
    assert.equal(forecastStrategyShortages(strategyQueue(6, 13), peace, 0).size, 0);
});

void test('credits the first boundary only for next month and respects the cap, war and unaffiliated rates', () => {
    const queue = strategyQueue(1, 2);
    const war = { ...peace, energy: 47, monthlyCharge: 1 };
    assert.deepEqual([...forecastStrategyShortages(queue, war, 0)], [[0, 47]]);
    assert.deepEqual([...forecastStrategyShortages(queue, war, 1)], [[1, 1]]);
    assert.deepEqual([...forecastStrategyShortages(queue, { ...peace, monthlyCharge: 0 }, 0)], [[1, 0]]);
    const full = { ...peace, energy: 200 };
    assert.deepEqual([...forecastStrategyShortages(strategyQueue(20, 21, 22, 23, 24), full, 1)], [[23, 24]]);
});

void test('previews grouped reservations without double charging replacements or mutating saved orders', () => {
    const queue = strategyQueue(1, 13, 25);
    assert.deepEqual([...forecastStrategyShortages(queue, peace, 0, [{ index: 0 }, { index: 4 }])], [[4, 16]]);
    assert.deepEqual(queue, strategyQueue(1, 13, 25));
    assert.equal(forecastStrategyShortages(queue, peace, 0).size, 0);
});

void test('does not budget a second attack until the first sortie or expiry', () => {
    const queue = Array.from({ length: 6 }, (_, index) => ({
        index,
        action: '휴식',
        personalStrategy: 'attack' as const,
    }));
    assert.deepEqual([...forecastStrategyShortages(queue, peace, 0)], []);
    queue[3]!.action = 'che_출병';
    assert.deepEqual(
        [...forecastStrategyShortages(queue, { ...peace, attackTurns: 4, energy: 0 }, 0)],
        [
            [4, 16],
            [5, 20],
        ]
    );
    assert.deepEqual([...forecastStrategyShortages(queue, { ...peace, energy: 96 }, 0)], []);
});

void test('refunds after the last eligible order and preserves excess energy across a month boundary', () => {
    const queue = strategyQueue(1, 2, 3);
    const expiring = { ...peace, energy: 0, attackTurns: 1 };
    assert.deepEqual(
        [...forecastStrategyShortages(queue, expiring, 0)],
        [
            [0, 0],
            [2, 8],
        ]
    );
    const repeated = strategyQueue(1, 2, 3, 4, 5, 6);
    assert.deepEqual([...forecastStrategyShortages(repeated, { ...peace, energy: 248 }, 1)], [[5, 24]]);
    const later = strategyQueue(2, 3, 4, 5, 6, 7);
    assert.deepEqual([...forecastStrategyShortages(later, { ...peace, energy: 200, attackTurns: 1 }, 0)], [[6, 24]]);
});

void test('scopes the general turn editor mode to the stable server profile', () => {
    assert.equal(generalTurnEditorModeStorageKey('che:default', '/che/'), 'core2026:profile:che:general-turn-editor');
    assert.equal(generalTurnEditorModeStorageKey('che:2601', '/che/'), 'core2026:profile:che:general-turn-editor');
    assert.equal(generalTurnEditorModeStorageKey('hwe:2601', '/hwe/'), 'core2026:profile:hwe:general-turn-editor');
    assert.equal(generalTurnEditorModeStorageKey(undefined, '/nya/'), 'core2026:profile:nya:general-turn-editor');
});

const rows = ['A', 'B', 'A', 'C', '휴식', '휴식'].map((action, index) => ({
    index,
    action,
    args: action === 'A' ? { value: 1 } : {},
    label: action,
}));

void test('keeps the Ref selection fallback and periodic range rules', () => {
    assert.deepEqual(normalizedSelection(new Set(), new Set([3, 1]), 6), [1, 3]);
    assert.deepEqual([...selectStep(8, 1, 3)], [1, 4, 7]);
});

void test('extracts a relative pattern and repeats it from selected anchors', () => {
    const pattern = extractPattern(rows, [0, 1, 2]);
    assert.deepEqual(pattern, [
        { turnList: [0, 2], action: 'A', args: { value: 1 }, label: 'A' },
        { turnList: [1], action: 'B', args: {}, label: 'B' },
    ]);
    assert.deepEqual(amplifyPattern(pattern, [0, 3], 6), [
        { turnList: [0, 3, 2, 5], action: 'A', args: { value: 1 }, label: 'A' },
        { turnList: [1, 4], action: 'B', args: {}, label: 'B' },
    ]);
});

void test('pull and push rewrite the queue with rest at the opened range', () => {
    assert.deepEqual(
        moveQueueRange(rows, [1, 2], 'pull').map((entry) => entry.action),
        ['A', 'C', '휴식', '휴식', '휴식', '휴식']
    );
    assert.deepEqual(
        moveQueueRange(rows, [1, 2], 'push').map((entry) => entry.action),
        ['A', '휴식', '휴식', 'B', 'A', 'C']
    );
});

void test('keeps strategies distinct in copied orders, including empty and out-of-range slots', () => {
    const entries = (['attack', undefined, 'guard', 'attack'] as const).map((personalStrategy, index) => ({
        index,
        action: 'che_출병',
        label: '출병',
        args: { destCityId: 2 },
        personalStrategy,
    }));
    const copy = extractPattern(entries, [0, 1, 2, 3]);
    assert.deepEqual(
        copy.map(({ personalStrategy, turnList }) => [personalStrategy, turnList]),
        [
            ['attack', [0, 3]],
            [undefined, [1]],
            ['guard', [2]],
        ]
    );
    const repeat = amplifyPattern(copy, [0, 4, 28], 30);
    assert.deepEqual(
        repeat.map(({ personalStrategy, turnList }) => [personalStrategy, turnList]),
        [
            ['attack', [0, 4, 28, 3, 7]],
            [undefined, [1, 5, 29]],
            ['guard', [2, 6]],
        ]
    );
    assert.deepEqual(
        prepareCommandPattern(repeat, true).map((entry) => entry.personalStrategy),
        ['attack', null, 'guard']
    );
    assert.ok(prepareCommandPattern(repeat, false).every((entry) => !('personalStrategy' in entry)));
    for (const [direction, expected] of [
        ['pull', ['attack', 'guard', 'attack', null]],
        ['push', ['attack', null, null, 'guard']],
    ] as const) {
        const moved = prepareCommandPattern(moveQueueRange(entries, [1], direction), true);
        assert.deepEqual(
            moved.map((entry) => entry.personalStrategy),
            expected
        );
        assert.equal(moved[direction === 'push' ? 1 : 3]?.action, '휴식');
    }
    assert.equal(entries[0]?.personalStrategy, 'attack');
});
