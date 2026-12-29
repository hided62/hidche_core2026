import assert from 'node:assert/strict';
import test from 'node:test';

import { applyReadModelDelta } from '@sammo-ts/common/realtime/delta';
import { prepareCommandTable, commandPatchForTabs, type CommandTable } from '../src/utils/dashboardCommandTable.ts';
import { resolveWithReadModelSnapshotFallback } from '../src/utils/readModelDeltaRecovery.ts';

const roster = (): CommandTable => ({
    general: [],
    nation: [],
    inputOptions: {
        cities: [],
        nations: [
            { value: 2, label: '촉', description: '수도 성도' },
            { value: 3, label: '위', description: '수도 허창' },
        ],
        generals: [],
        crewTypes: [],
        armTypes: [],
        nationTypes: [],
        colors: [],
        items: {},
        recruitment: null,
        targetRoster: {
            nations: {
                relations: ['전쟁', '불가침 12턴'],
                choices: {
                    che_물자원조: [
                        [1, true, '현재 원조 대상'],
                        [0, false, '아국은 대상이 아닙니다.'],
                    ],
                    che_임관: [[1, true, '현재 임관 가능']],
                },
            },
            generals: {
                actorId: 7,
                candidates: [
                    [7, '장수7', 0, null, 0, '통솔 90', true],
                    [8, '장수8', 0, null, 0, '통솔 90', true],
                ],
            },
        },
    },
});

void test('patches the compact baseline and sends a complete, revision-free table to older tabs', () => {
    const initial = roster();
    const first = prepareCommandTable(initial);
    assert.equal(first.compactCommandTable, initial);
    assert.equal(first.commandTable?.inputOptions.targetRoster, undefined);
    assert.deepEqual(
        first.commandTable?.inputOptions.nationTargets?.che_물자원조?.map((row) => row.value),
        [3, 2]
    );
    assert.equal(
        first.commandTable?.inputOptions.nationTargets?.che_임관?.[0]?.description,
        '현재 임관 가능 · 수도 허창'
    );
    assert.deepEqual(
        first.commandTable?.inputOptions.generalTargets?.che_등용?.map((option) => option.value),
        [8]
    );
    const next = applyReadModelDelta(first.compactCommandTable, 'before', {
        kind: 'patch',
        baseRevision: 'before',
        revision: 'after',
        operations: [
            { op: 'replace', path: '/inputOptions/targetRoster/generals/candidates/1/1', value: '변경' },
            { op: 'replace', path: '/inputOptions/targetRoster/nations/relations/1', value: '불가침 11턴' },
        ],
    });
    const patch = {
        ...prepareCommandTable(next.data),
        commandTableRevision: next.revision,
        commandTableSourceRevision: 'head',
        data: 1,
    };
    assert.equal(initial.inputOptions.targetRoster?.generals.candidates[1]?.[1], '장수8');
    assert.equal(initial.inputOptions.targetRoster?.nations.relations[1], '불가침 12턴');
    assert.equal(
        patch.commandTable?.inputOptions.nationTargets?.che_물자원조?.[0]?.description,
        '현재 원조 대상 · 불가침 11턴 · 수도 허창'
    );
    assert.equal(patch.commandTable?.inputOptions.generalTargets?.che_등용?.[0]?.label, '변경 (재야)');
    const cleared = { commandTableRevision: null, commandTableSourceRevision: null };
    assert.deepEqual(commandPatchForTabs(patch, next.data), { commandTable: patch.commandTable, data: 1, ...cleared });
    assert.deepEqual(commandPatchForTabs({ commandTableRevision: 'after' }, next.data), cleared);
    assert.deepEqual(commandPatchForTabs({ commandTable: null }, next.data), { commandTable: null });
    const legacy = prepareCommandTable(patch.commandTable!);
    assert.equal(legacy.commandTable, patch.commandTable);
    assert.equal(commandPatchForTabs(legacy, legacy.commandTable!), legacy);
});

void test('recovers a malformed roster once with a fresh dashboard snapshot', async () => {
    const broken = roster();
    broken.inputOptions.targetRoster!.nations.choices.che_임관![0]![0] = 999;
    const requests: boolean[] = [];
    const patch = await resolveWithReadModelSnapshotFallback({
        request: async (force) => {
            requests.push(force);
            return force ? roster() : broken;
        },
        resolve: prepareCommandTable,
    });
    assert.deepEqual(requests, [false, true]);
    assert.equal(patch.commandTable?.inputOptions.generals.length, 2);
});
