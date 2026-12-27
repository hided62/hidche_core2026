import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { CanonicalTurnSnapshot } from '../src/turn-differential/canonical.js';
import { compareTurnSnapshotDeltas, type SnapshotDifference } from '../src/turn-differential/compare.js';
import { runCoreTurnCommandTrace, type TurnCommandFixtureRequest } from '../src/turn-differential/coreCommandTrace.js';
import { projectSnapshotThroughRefFloatRead } from '../src/turn-differential/legacyNumericProjection.js';
import { orderedSemanticLogStreams } from '../src/turn-differential/logProjection.js';
import {
    projectSemanticTurnMessages,
    projectSemanticUnreadMessageDeltas,
    projectStrictTurnMessageTimeline,
} from '../src/turn-differential/messageProjection.js';
import {
    findTurnDifferentialWorkspaceRoot,
    runReferenceTurnCommandTraceRequest,
} from '../src/turn-differential/referenceSnapshot.js';

const configuredWorkspaceRoot = process.env.TURN_DIFFERENTIAL_WORKSPACE_ROOT;
const workspaceRoot = configuredWorkspaceRoot ?? findTurnDifferentialWorkspaceRoot(process.cwd());
const integration = describe.skipIf(!workspaceRoot || process.env.TURN_DIFFERENTIAL_REFERENCE !== '1');

const ignoredLifecyclePaths = [
    /^generalTurns/,
    /^nationTurns/,
    /^logs/,
    /^messages/,
    /^world\.turnTime$/,
    /^world\.gameNow$/,
    /^generals\[[^\]]+\]\.(?:turnTime|recentWarTime|lastTurn|mySet)(?:\.|$)/,
    /^generals\[1\]\.(?:turnTick|turnSecond|turnFraction)$/,
    /^generals\[[^\]]+\]\.meta(?:\.|$)/,
    /^nations\[[^\]]+\]\.meta(?:\.|$)/,
];

const comparedLifecycleIgnoredPaths = [
    /^nationTurns/,
    /^logs/,
    /^messages/,
    /^world\.turnTime$/,
    /^world\.gameNow$/,
    /^generalTurns\[[^\]]+\]\.args(?:\.|$)/,
    /^generals\[[^\]]+\]\.(?:lastTurn|recentWarTime|turnTime)(?:\.|$)/,
    /^generals\[[^\]]+\]\.meta(?:\.|$)/,
    /^nations\[[^\]]+\]\.meta(?:\.|$)/,
];

const timestampMillis = (value: unknown): number => {
    const raw = String(value);
    const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T').replace(/\.(\d{3})\d*$/, '.$1')}Z`;
    return new Date(normalized).getTime();
};

const semanticLogSignatures = (logs: Array<Record<string, unknown>>): string[] => orderedSemanticLogStreams(logs);

const conquestTechDifferences: SnapshotDifference[] = [
    {
        path: 'nations[1].tech',
        reference: 0.009999999999990905,
        core: 0.006600000000048567,
    },
];
const defenderTechDifferences: SnapshotDifference[] = [
    {
        path: 'nations[1].tech',
        reference: 3.6200000000000045,
        core: 3.623399999999947,
    },
    {
        path: 'nations[2].tech',
        reference: 5.190000000000055,
        core: 5.19056999999998,
    },
];
const multipleDefendersTechDifferences: SnapshotDifference[] = [
    {
        path: 'nations[1].tech',
        reference: 3.2100000000000364,
        core: 3.210239999999999,
    },
    {
        path: 'nations[2].tech',
        reference: 5.110000000000014,
        core: 5.1083999999999605,
    },
];
const twoNationConquestTechDifferences: SnapshotDifference[] = [
    ...conquestTechDifferences,
    {
        path: 'nations[2].tech',
        reference: 0.009999999999990905,
        core: 0.009900000000016007,
    },
];

const expectedSortieRawDifferences: Record<string, SnapshotDifference[]> = {
    'live sortie conquest': conquestTechDifferences,
    'live sortie collapsed nation conflict cleanup': conquestTechDifferences,
    'live sortie against a defending general': defenderTechDifferences,
    'live sortie against multiple defending generals': multipleDefendersTechDifferences,
    'live sortie supply retreat': [],
    'live sortie noncapital conquest': twoNationConquestTechDifferences,
    'live sortie emergency capital': twoNationConquestTechDifferences,
    'live sortie conflict arbitration': twoNationConquestTechDifferences,
    'live sortie tied conflict': twoNationConquestTechDifferences,
    'live sortie outer lifecycle: conquest': conquestTechDifferences,
    'live sortie outer lifecycle: collapsed nation conflict cleanup': conquestTechDifferences,
    'live sortie outer lifecycle: defender': defenderTechDifferences,
    'live sortie outer lifecycle: multiple defenders': multipleDefendersTechDifferences,
    'live sortie outer lifecycle: supply retreat': [],
    'live sortie outer lifecycle: noncapital conquest': twoNationConquestTechDifferences,
    'live sortie outer lifecycle: emergency capital': twoNationConquestTechDifferences,
    'live sortie outer lifecycle: conflict arbitration': twoNationConquestTechDifferences,
    'live sortie outer lifecycle: tied conflict': twoNationConquestTechDifferences,
    'collapse scout positive': conquestTechDifferences,
};

const expectSortieDeltaParity = (
    reference: { before: CanonicalTurnSnapshot; after: CanonicalTurnSnapshot },
    core: { before: CanonicalTurnSnapshot; after: CanonicalTurnSnapshot },
    ignoredPathPatterns: RegExp[],
    expectedRawDifferences: SnapshotDifference[]
): void => {
    const rawDifferences = compareTurnSnapshotDeltas(reference.before, reference.after, core.before, core.after, {
        ignoredPathPatterns,
    });
    expect(rawDifferences).toEqual(expectedRawDifferences);
    expect(
        compareTurnSnapshotDeltas(
            reference.before,
            reference.after,
            projectSnapshotThroughRefFloatRead(core.before, { nationTech: true }),
            projectSnapshotThroughRefFloatRead(core.after, { nationTech: true }),
            { ignoredPathPatterns }
        )
    ).toEqual([]);
};

const readFixture = (relativePath: string): TurnCommandFixtureRequest => {
    const stackRoot = path.join(workspaceRoot!, 'docker_compose_files/reference');
    const fixture = JSON.parse(
        fs.readFileSync(path.join(stackRoot, relativePath), 'utf8')
    ) as TurnCommandFixtureRequest;
    // isolateWorld도 기존 장수의 미지정 필드는 유지한다. 방어전의 첫 교전과 이후
    // 경험치 갱신이 설치 DB에 따라 달라지지 않도록 양쪽 입력을 함께 고정한다.
    const defended =
        relativePath.endsWith('/live-sortie-defender.json') ||
        relativePath.endsWith('/live-sortie-multiple-defenders.json');
    const battleLevels = new Map([
        [1, { experience: 0, expLevel: 0 }],
        [2, { experience: 2_000, expLevel: 14 }],
        [3, { experience: 2_600, expLevel: 16 }],
    ]);
    return {
        ...fixture,
        setup: {
            ...fixture.setup,
            isolateWorld: true,
            world: {
                ...fixture.setup?.world,
                hiddenSeed: 'turn-command-differential-seed',
                freezeClock: true,
            },
            generals: fixture.setup?.generals?.map((general) => ({
                ...(defended ? battleLevels.get(Number(general.id)) : {}),
                ...general,
                personality: 'None',
                specialDomestic: 'None',
                specialWar: 'None',
                itemHorse: 'None',
                itemWeapon: 'None',
                itemBook: 'None',
                itemExtra: 'None',
            })),
        },
    };
};

integration('core ↔ legacy command-boundary differential', () => {
    it.each([
        {
            name: 'fictional NPC chief priority',
            expected: 4,
            fiction: 1,
            npc: 2,
            affinities: [50, 90, 120],
            levels: [1, 11, 10],
        },
        { name: 'positive affinity distances', expected: 5, npc: 2, affinities: [60, 90, 120], levels: [1, 1, 1] },
        {
            name: 'affinity order differs from general id',
            expected: 3,
            npc: 2,
            affinities: [120, 60, 90],
            levels: [1, 1, 1],
        },
        { name: 'zero affinity distance', expected: 3, npc: 2, affinities: [50, 90, 120], levels: [1, 1, 1] },
        { name: 'human ruler chief priority', expected: 4, npc: 0, affinities: [60, 90, 120], levels: [9, 11, 10] },
        { name: 'human ruler dedication fallback', expected: 5, npc: 0, affinities: [60, 90, 120], levels: [1, 1, 1] },
    ])('matches ruler succession: $name', async ({ npc, affinities, levels, fiction, expected }) => {
        const request = readFixture('fixtures/turn-differential/live-sortie-conquest.json');
        request.setup!.world!.hiddenSeed = 'succession-0';
        request.setup!.world!.fiction = fiction === 1 ? 1 : 0;
        request.actorGeneralId = 2;
        request.action = '휴식';
        request.args = {};
        request.includeLifecycle = true;
        request.setup!.generals![1] = {
            ...request.setup!.generals![1],
            npcState: npc,
            affinity: 50,
            killTurn: 1,
            deadYear: 185,
        };
        request.setup!.generals!.push(
            ...affinities.map((affinity, index) => ({
                id: index + 3,
                name: `후계${index}`,
                nationId: 2,
                cityId: 70,
                npcState: 2,
                affinity,
                officerLevel: levels[index],
                dedication: (index + 1) * 100,
                killTurn: 24,
                crew: 0,
            }))
        );
        request.observe = {
            ...request.observe,
            generalIds: [1, 2, 3, 4, 5],
            nationIds: [1, 2],
            cityIds: [3, 70],
            includeGlobalHistoryLogs: true,
        };
        const reference = runReferenceTurnCommandTraceRequest(
            workspaceRoot!,
            request as unknown as Record<string, unknown>
        );
        const core = await runCoreTurnCommandTrace(request, reference.before);
        const rulers = (snapshot: CanonicalTurnSnapshot) =>
            snapshot.generals
                .filter((general) => general.nationId === 2 && general.officerLevel === 12)
                .map((general) => general.id);
        expect(reference.after.generals.find((general) => general.id === 2)).toBeUndefined();
        expect(core.after.generals.find((general) => general.id === 2)).toBeUndefined();
        expect(reference.before.generals.find((general) => general.id === 2)?.affinity).toBe(50);
        expect(
            reference.before.generals.filter((general) => Number(general.id) >= 3).map((general) => general.affinity)
        ).toEqual(affinities);
        expect(rulers(reference.after)).toEqual([expected]);
        expect(rulers(core.after)).toEqual(rulers(reference.after));
        expect(rulers(core.after)).toHaveLength(1);
        expect(core.rng).toEqual(reference.rng);
    });

    it('dissolves a successorless ruler nation at the death boundary', async () => {
        const request = readFixture('fixtures/turn-differential/live-sortie-conquest.json');
        request.actorGeneralId = 2;
        request.action = '휴식';
        request.args = {};
        request.includeLifecycle = true;
        request.setup!.generals![1] = {
            ...request.setup!.generals![1],
            npcState: 4,
            killTurn: 1,
            deadYear: 185,
        };
        request.setup!.generals!.push({
            id: 3,
            name: '부대장',
            nationId: 2,
            cityId: 70,
            officerLevel: 11,
            npcState: 5,
            killTurn: 24,
            gold: 2345,
            rice: 6789,
            crew: 0,
        });
        request.observe = {
            ...request.observe,
            generalIds: [1, 2, 3],
            nationIds: [1, 2],
            cityIds: [3, 70],
            includeGlobalHistoryLogs: true,
            includeNationHistoryLogs: true,
        };
        const reference = runReferenceTurnCommandTraceRequest(
            workspaceRoot!,
            request as unknown as Record<string, unknown>
        );
        const core = await runCoreTurnCommandTrace(request, reference.before);
        for (const result of [reference, core]) {
            expect(result.after.generals.find((general) => general.id === 2)).toBeUndefined();
            expect(result.after.nations.find((nation) => nation.id === 2)).toBeUndefined();
            expect(result.after.cities.find((city) => city.id === 70)).toMatchObject({ nationId: 0, frontState: 0 });
            expect(result.after.generals.find((general) => general.id === 3)).toMatchObject({
                nationId: 0,
                officerLevel: 0,
                gold: 2345,
                rice: 6789,
            });
        }
        expect(core.rng).toEqual(reference.rng);
        expect(semanticLogSignatures(core.after.logs.filter((log) => String(log.text).includes('멸망')))).toEqual(
            semanticLogSignatures(reference.after.logs.filter((log) => String(log.text).includes('멸망')))
        );
    });

    it.each([
        ['nation declaration', 'fixtures/turn-differential/nation-declaration.json'],
        ['live sortie conquest', 'fixtures/turn-differential/live-sortie-conquest.json'],
        [
            'live sortie collapsed nation conflict cleanup',
            'fixtures/turn-differential/live-sortie-collapse-conflict.json',
        ],
        ['live sortie against a defending general', 'fixtures/turn-differential/live-sortie-defender.json'],
        [
            'live sortie against multiple defending generals',
            'fixtures/turn-differential/live-sortie-multiple-defenders.json',
        ],
        ['live sortie supply retreat', 'fixtures/turn-differential/live-sortie-supply-retreat.json'],
        ['live sortie noncapital conquest', 'fixtures/turn-differential/live-sortie-noncapital-conquest.json'],
        ['live sortie emergency capital', 'fixtures/turn-differential/live-sortie-emergency-capital.json'],
        ['live sortie conflict arbitration', 'fixtures/turn-differential/live-sortie-conflict-arbitration.json'],
        ['live sortie tied conflict', 'fixtures/turn-differential/live-sortie-conflict-tie.json'],
        ['live sortie outer lifecycle: conquest', 'fixtures/turn-differential/live-sortie-conquest.json'],
        [
            'live sortie outer lifecycle: collapsed nation conflict cleanup',
            'fixtures/turn-differential/live-sortie-collapse-conflict.json',
        ],
        ['live sortie outer lifecycle: defender', 'fixtures/turn-differential/live-sortie-defender.json'],
        [
            'live sortie outer lifecycle: multiple defenders',
            'fixtures/turn-differential/live-sortie-multiple-defenders.json',
        ],
        ['live sortie outer lifecycle: supply retreat', 'fixtures/turn-differential/live-sortie-supply-retreat.json'],
        [
            'live sortie outer lifecycle: noncapital conquest',
            'fixtures/turn-differential/live-sortie-noncapital-conquest.json',
        ],
        [
            'live sortie outer lifecycle: emergency capital',
            'fixtures/turn-differential/live-sortie-emergency-capital.json',
        ],
        [
            'live sortie outer lifecycle: conflict arbitration',
            'fixtures/turn-differential/live-sortie-conflict-arbitration.json',
        ],
        ['live sortie outer lifecycle: tied conflict', 'fixtures/turn-differential/live-sortie-conflict-tie.json'],
    ])(
        '%s matches command RNG and canonical state delta',
        async (label, fixturePath) => {
            const request = readFixture(fixturePath);
            request.includeLifecycle = label.startsWith('live sortie outer lifecycle:');
            if (request.action === 'che_출병') {
                request.observe!.includeNationHistoryLogs = true;
                request.observe!.includeGlobalHistoryLogs = true;
            }
            const reference = runReferenceTurnCommandTraceRequest(
                workspaceRoot!,
                request as unknown as Record<string, unknown>
            );
            const core = await runCoreTurnCommandTrace(request, reference.before);
            if (fixturePath.endsWith('live-sortie-multiple-defenders.json')) {
                for (const generalId of [2, 3]) {
                    const beforeGeneral = reference.before.generals.find((general) => general.id === generalId);
                    const afterGeneral = reference.after.generals.find((general) => general.id === generalId);
                    expect(Number(beforeGeneral?.crew)).toBeGreaterThan(0);
                    expect(Number(afterGeneral?.crew)).toBeLessThan(Number(beforeGeneral?.crew));
                }
                const beforeCity = reference.before.cities.find((city) => city.id === 70);
                const afterCity = reference.after.cities.find((city) => city.id === 70);
                expect(Number(afterCity?.defence)).toBeLessThan(Number(beforeCity?.defence));
            }
            if (fixturePath.endsWith('live-sortie-supply-retreat.json')) {
                const retreatLogs = reference.after.logs.filter(
                    (log) => (Number(log.id) || 0) > reference.before.watermarks.historyLogId
                );
                expect(retreatLogs.some((log) => String(log.text).includes('병량 부족'))).toBe(true);
                expect(reference.after.cities.find((city) => city.id === 70)?.nationId).toBe(1);
            }
            if (fixturePath.endsWith('live-sortie-noncapital-conquest.json')) {
                expect(reference.after.cities.find((city) => city.id === 70)?.nationId).toBe(1);
                expect(reference.after.cities.find((city) => city.id === 71)?.nationId).toBe(2);
                expect(reference.after.nations.some((nation) => nation.id === 2)).toBe(true);
                expect(reference.after.generals.find((general) => general.id === 2)?.nationId).toBe(2);
            }
            if (fixturePath.endsWith('live-sortie-emergency-capital.json')) {
                const defenderNation = reference.after.nations.find((nation) => nation.id === 2);
                expect(defenderNation?.capitalCityId).toBe(35);
                expect(defenderNation?.gold).toBe(50_000);
                expect(defenderNation?.rice).toBe(40_000);
                expect(reference.after.generals.find((general) => general.id === 2)).toMatchObject({
                    nationId: 2,
                    cityId: 35,
                    atmos: 80,
                });
                expect(reference.after.cities.find((city) => city.id === 35)?.supplyState).toBe(1);
            }
            if (fixturePath.endsWith('live-sortie-collapse-conflict.json')) {
                expect(reference.before.cities.find((city) => city.id === 71)?.conflict).toEqual({ 2: 1234 });
                expect(reference.after.nations.some((nation) => nation.id === 2)).toBe(false);
                expect(Object.keys(reference.after.cities.find((city) => city.id === 71)?.conflict ?? {})).toEqual([]);
                expect(Object.keys(core.after.cities.find((city) => city.id === 71)?.conflict ?? {})).toEqual([]);
            }
            if (fixturePath.endsWith('live-sortie-conflict-arbitration.json')) {
                expect(reference.before.cities.find((city) => city.id === 70)?.conflict).toEqual({ 3: 10_000 });
                expect(reference.after.cities.find((city) => city.id === 70)).toMatchObject({
                    nationId: 3,
                    conflict: {},
                });
                expect(reference.after.generals.find((general) => general.id === 1)?.cityId).toBe(3);
                const arbitrationLogs = reference.after.logs.filter(
                    (log) => (Number(log.id) || 0) > reference.before.watermarks.historyLogId
                );
                expect(arbitrationLogs.some((log) => String(log.text).includes('【분쟁협상】'))).toBe(true);
            }
            if (fixturePath.endsWith('live-sortie-conflict-tie.json')) {
                expect(reference.after.cities.find((city) => city.id === 70)).toMatchObject({
                    nationId: 4,
                    conflict: {},
                });
                expect(reference.after.generals.find((general) => general.id === 1)?.cityId).toBe(3);
            }
            if (request.includeLifecycle) {
                const actorGeneralId = request.actorGeneralId;
                const beforeActor = reference.before.generals.find((general) => general.id === actorGeneralId);
                const afterActor = reference.after.generals.find((general) => general.id === actorGeneralId);
                const coreBeforeActor = core.before.generals.find((general) => general.id === actorGeneralId);
                const coreAfterActor = core.after.generals.find((general) => general.id === actorGeneralId);
                const expectedTurnMinutes = Number(reference.before.world.tickMinutes);
                expect(
                    reference.before.generalTurns.find(
                        (turn) => turn.generalId === actorGeneralId && turn.turnIndex === 0
                    )?.action
                ).toBe('che_출병');
                expect(
                    reference.after.generalTurns.find(
                        (turn) => turn.generalId === actorGeneralId && turn.turnIndex === 0
                    )?.action
                ).toBe('휴식');
                expect(timestampMillis(afterActor?.turnTime) - timestampMillis(beforeActor?.turnTime)).toBe(
                    expectedTurnMinutes * 60_000
                );
                expect(timestampMillis(coreAfterActor?.turnTime) - timestampMillis(coreBeforeActor?.turnTime)).toBe(
                    expectedTurnMinutes * 60_000
                );
                expect(timestampMillis(coreAfterActor?.turnTime)).toBe(timestampMillis(afterActor?.turnTime));
                expect(afterActor?.mySet).toBe(Math.min(9, Number(beforeActor?.mySet) + 3));
                expect(coreAfterActor?.mySet).toBe(afterActor?.mySet);
                expect(coreAfterActor?.killTurn).toBe(afterActor?.killTurn);
                expect(afterActor?.lastTurn).not.toBeNull();
                expect((coreAfterActor?.lastTurn as Record<string, unknown>)?.command).toBe(
                    (afterActor?.lastTurn as Record<string, unknown>)?.command
                );
                for (const referenceGeneral of reference.after.generals) {
                    const coreRecentWar = core.after.generals.find(
                        (general) => general.id === referenceGeneral.id
                    )?.recentWarTime;
                    if (referenceGeneral.recentWarTime == null) {
                        expect(coreRecentWar).toBeNull();
                    } else {
                        expect(coreRecentWar).not.toBeNull();
                        expect(timestampMillis(coreRecentWar)).toBe(timestampMillis(referenceGeneral.recentWarTime));
                    }
                }
            }

            expect(core.execution.outcome).toMatchObject({
                requestedAction: request.action,
                actionKey: request.action,
                usedFallback: false,
            });
            expect(reference.execution.outcome).toMatchObject({ completed: true });
            expect(core.rng).toEqual(reference.rng);
            const messageAfterId = reference.before.watermarks.messageId;
            const coreMessages = projectSemanticTurnMessages(core.after.messages, messageAfterId);
            const referenceMessages = projectSemanticTurnMessages(reference.after.messages, messageAfterId);
            const coreMessageTimeline = projectStrictTurnMessageTimeline(core.before, core.after, messageAfterId);
            const referenceMessageTimeline = projectStrictTurnMessageTimeline(
                reference.before,
                reference.after,
                messageAfterId
            );
            expect({
                messages: coreMessages,
                unreadDeltas: projectSemanticUnreadMessageDeltas(core.before, core.after),
                timeline: coreMessageTimeline,
            }).toEqual({
                messages: referenceMessages,
                unreadDeltas: projectSemanticUnreadMessageDeltas(reference.before, reference.after),
                timeline: referenceMessageTimeline,
            });
            expect(referenceMessageTimeline.usesSingleTick).toBe(true);
            if (request.action === 'che_출병') {
                const generalLogWatermark = reference.before.watermarks.logId;
                const historyLogWatermark = reference.before.watermarks.historyLogId;
                const referenceAddedLogs = reference.after.logs.filter((entry) =>
                    String(entry.scope).toLowerCase() === 'nation' ||
                    (String(entry.scope).toLowerCase() === 'system' &&
                        String(entry.category).toLowerCase() === 'history')
                        ? (Number(entry.id) || 0) > historyLogWatermark
                        : (Number(entry.id) || 0) > generalLogWatermark
                );
                expect(semanticLogSignatures(core.after.logs)).toEqual(semanticLogSignatures(referenceAddedLogs));
            }
            const ignoredPathPatterns =
                request.action === 'che_출병'
                    ? request.includeLifecycle
                        ? comparedLifecycleIgnoredPaths
                        : ignoredLifecyclePaths
                    : [...ignoredLifecyclePaths, /^generals\[[^\]]+\]\.killTurn(?:\.|$)/];
            if (request.action === 'che_출병') {
                const expectedRawDifferences = expectedSortieRawDifferences[label];
                expect(expectedRawDifferences, `missing raw numeric contract for ${label}`).toBeDefined();
                expectSortieDeltaParity(reference, core, ignoredPathPatterns, expectedRawDifferences!);
            } else {
                expect(
                    compareTurnSnapshotDeltas(reference.before, reference.after, core.before, core.after, {
                        ignoredPathPatterns,
                    })
                ).toEqual([]);
            }
        },
        120_000
    );

    it('matches the Ref receiver-only scout message on a positive collapse draw', async () => {
        const request = readFixture('fixtures/turn-differential/live-sortie-conquest.json');
        request.setup!.world!.hiddenSeed = 'collapse-scout-positive-4';
        const reference = runReferenceTurnCommandTraceRequest(
            workspaceRoot!,
            request as unknown as Record<string, unknown>
        );
        const core = await runCoreTurnCommandTrace(request, reference.before);

        const messageAfterId = reference.before.watermarks.messageId;
        const coreMessages = projectSemanticTurnMessages(core.after.messages, messageAfterId);
        const referenceMessages = projectSemanticTurnMessages(reference.after.messages, messageAfterId);
        const coreTimeline = projectStrictTurnMessageTimeline(core.before, core.after, messageAfterId);
        const referenceTimeline = projectStrictTurnMessageTimeline(reference.before, reference.after, messageAfterId);
        const coreUnread = projectSemanticUnreadMessageDeltas(core.before, core.after);
        const referenceUnread = projectSemanticUnreadMessageDeltas(reference.before, reference.after);

        expect(core.rng).toEqual(reference.rng);
        expect(coreMessages).toEqual(referenceMessages);
        expect(coreTimeline).toEqual(referenceTimeline);
        expect(coreUnread).toEqual(referenceUnread);
        expect(referenceTimeline.usesSingleTick).toBe(true);
        expect(referenceMessages).toHaveLength(1);
        expect(referenceMessages[0]).toMatchObject({
            mailbox: 2,
            type: 'private',
            sourceId: 1,
            destinationId: 2,
            createdAt: referenceTimeline.beforeGameNow,
            validUntil: { kind: 'infinite' },
            source: {
                generalId: 1,
                nationId: 1,
                nationName: '공격국',
            },
            destination: {
                generalId: 2,
                nationId: 0,
                nationName: '재야',
                color: '#000000',
            },
            text: '공격국으로 망명 권유 서신',
            option: { action: 'scout' },
        });
        expect(referenceMessages[0]!.source.icon).toBe(referenceMessages[0]!.destination.icon);
        expect(referenceMessages[0]!.source.icon).toMatch(/\/default\.jpg$/u);
        expect(referenceUnread.find((entry) => entry.generalId === 2)).toMatchObject({
            unreadPrivateDelta: 1,
            hasUnreadMessage: true,
        });
        expectSortieDeltaParity(
            reference,
            core,
            ignoredLifecyclePaths,
            expectedSortieRawDifferences['collapse scout positive']!
        );
    }, 120_000);
});
