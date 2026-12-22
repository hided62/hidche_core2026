import assert from 'node:assert/strict';
import test from 'node:test';

import {
    amplifyPattern,
    extractPattern,
    generalTurnEditorModeStorageKey,
    moveQueueRange,
    normalizedSelection,
    prepareCommandPattern,
    selectStep,
} from '../src/components/command/commandQueue.ts';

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
