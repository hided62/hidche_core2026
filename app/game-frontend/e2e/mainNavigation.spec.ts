import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';

import { buildEquipmentTradeItemOptions, loadEquipmentTradeItemOrder } from '../../game-api/src/turns/commandInput.js';
import { loadScenarioDefinitionById } from '@sammo-ts/game-engine/scenario/scenarioLoader.js';
import { ITEM_KEYS, loadItemModules } from '@sammo-ts/logic/items/index.js';

// 브라우저 보조키로 생성한 탭까지 검증하므로 경량 headless shell 대신 전체 Chromium을 사용한다.
test.use({ channel: 'chromium' });

const response = (data: unknown) => ({ result: { data } });
const runtimeNavigation = JSON.parse(
    await readFile(new URL('../../../resources/navigation.json', import.meta.url), 'utf8')
) as unknown;
const errorResponse = (path: string, message: string) => ({
    error: {
        message,
        code: -32029,
        data: { code: 'TOO_MANY_REQUESTS', httpStatus: 429, path },
    },
});
const artifactRoot = process.env.MAIN_NAVIGATION_ARTIFACT_DIR;
const autoRefreshArtifactRoot = process.env.AUTO_REFRESH_ARTIFACT_DIR;
const mapSeasonArtifactRoot = process.env.MAP_SEASON_ARTIFACT_DIR;
const productionBundle = process.env.PLAYWRIGHT_FRONTEND_MODE === 'production';
const basePath = `/${(process.env.PLAYWRIGHT_GAME_BASE_PATH ?? 'che').replace(/^\/+|\/+$/g, '')}`;
const gameProfile = process.env.PLAYWRIGHT_GAME_PROFILE ?? 'che:default';
const realtimeAccessGrantHeader = 'x-sammo-realtime-access-grant';
const fixtureRealtimeAccessGrant = 'fixture-realtime-grant';
const operationNames = (route: Route) =>
    decodeURIComponent(new URL(route.request().url()).pathname.split('/trpc/')[1] ?? '').split(',');

type NavigationFixture = {
    pageExitAudit?: boolean;
    cityOfficeRequestIds?: string[];
    decoratedNpcChiefs?: boolean;
    officerLevel: number;
    permission: number;
    nationLevel: number;
    stage: number;
    tournamentType?: 0 | 1 | 2 | 3;
    tournamentWinnerId?: number;
    npcMode: number;
    generalMeCalls: number;
    operations: string[];
    generalName?: string;
    generalPicture?: string | null;
    generalImageServer?: number;
    generalTurnTime?: string;
    nextTurnMonthOffset?: 0 | 1;
    serverTime?: string;
    serverWallTime?: string;
    clockMode?: 'realtime' | 'manual';
    clockRunning?: boolean;
    clockStartsAt?: string | null;
    clockRecovery?: { startsAt: string; endsAt: string } | null;
    turnEngineRunning?: boolean | null;
    cityDefence?: number;
    cityState?: number;
    nationRate?: number;
    contextRevision?: string;
    contextOperations?: JsonPatchOperation[];
    commandTableRevision?: string;
    commandTableOperations?: JsonPatchOperation[];
    commandBlockedCount?: number;
    forceSnapshotCalls?: number;
    refreshDelayMs?: number;
    frontStatusGate?: Promise<void>;
    accessLimitAfterCalls?: number;
    largeCommandTable?: boolean;
    draftCommandTable?: boolean;
    equipmentItemOptions?: Array<{ value: string; label: string; description?: string }>;
    refCommandCategories?: boolean;
    uniqueItemLimit?: { count: number; until: { year: number; month: number } | null };
    currentYear?: number;
    currentMonth?: number;
    mapName?: string;
    validMapImages?: boolean;
    mapImageGate?: Promise<void>;
    imageRequests?: string[];
    serverId?: string;
    profile?: string;
    gameIdx?: number;
    scenarioTitle?: string;
    nationColor?: string;
    lastExecuted?: string | null;
    latestVote?: { id: number; title: string; hasVoted: boolean } | null;
    globalRecords?: Array<{ id: number; text: string }>;
    generalRecords?: Array<{ id: number; text: string }>;
    worldHistory?: Array<{ id: number; text: string }>;
    reservedTurns?: Array<{ index: number; action: string; args: Record<string, unknown> }>;
    messages?: unknown;
    messageContacts?: unknown;
    autorunLimit?: number | null;
    autorunUser?: { limitMinutes: number; options: string[] } | null;
    dashboardResponses?: Array<{
        bytes: number;
        contextKind: string | null;
        commandTableKind: string | null;
        boardAccessKind: string | null;
    }>;
    dashboardRequests?: DashboardBundleInput[];
    trpcRequests?: Array<{
        operations: string[];
        method: string;
        url: string;
        body: unknown;
    }>;
    dashboardGrantHeaders?: Array<string | null>;
};

type JsonPatchOperation = {
    op: 'add' | 'remove' | 'replace';
    path: string;
    value?: unknown;
};

type DashboardBundleInput = {
    include?: { context?: boolean; commandTable?: boolean; boardAccess?: boolean };
    compactCommandTargets?: boolean;
    known?: { context?: string; commandTable?: string; boardAccess?: string };
    knownSource?: { context?: string; commandTable?: string; boardAccess?: string };
    forceSnapshot?: boolean;
};

const operationInput = (route: Route, index: number): DashboardBundleInput => {
    const request = route.request();
    const queryInput = new URL(request.url()).searchParams.get('input');
    const parsed = (request.postData() ? request.postDataJSON() : queryInput ? JSON.parse(queryInput) : {}) as Record<
        string,
        unknown
    >;
    const entry = (parsed[String(index)] ?? parsed) as { json?: DashboardBundleInput };
    return entry.json ?? (entry as DashboardBundleInput);
};

const readModelInvalidation = (
    overrides: Partial<{
        context: boolean;
        lobby: boolean;
        map: boolean;
        commands: boolean;
        contacts: boolean;
        boardAccess: boolean;
        reservedTurns: boolean;
        records: boolean;
        frontStatus: boolean;
        tournament: boolean;
    }>
) => ({
    context: false,
    lobby: false,
    map: false,
    commands: false,
    contacts: false,
    boardAccess: false,
    reservedTurns: false,
    records: false,
    frontStatus: false,
    tournament: false,
    ...overrides,
});

const emitReadModelInvalidation = (page: Page, invalidation: ReturnType<typeof readModelInvalidation>) =>
    page.evaluate((payload) => {
        (window as unknown as { __emitMainRealtime: (type: string, value: unknown) => void }).__emitMainRealtime(
            'readModelInvalidated',
            {
                invalidation: payload,
            }
        );
    }, invalidation);

const emitMessagesInvalidation = (page: Page) =>
    page.evaluate(() => {
        (window as unknown as { __emitMainRealtime: (type: string, value: unknown) => void }).__emitMainRealtime(
            'messagesInvalidated',
            {}
        );
    });

const waitForMainRealtime = (page: Page) =>
    expect
        .poll(() =>
            page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
        .toBe(true);

const refCommandCategoryFixture = ['개인', '내정', '군사', '인사', '계략', '국가'].map((category, index) => ({
    category,
    values: [
        {
            key: `ref-command-${index}`,
            name: category === '계략' ? '화계' : `${category} 명령`,
            reqArg: false,
            possible: true,
            status: 'available' as const,
            inputFields: [],
        },
    ],
}));

const draftCommandGroups = [
    {
        category: '국가',
        values: [
            {
                key: 'che_건국',
                name: '건국',
                reqArg: true,
                possible: true,
                status: 'needsInput' as const,
                inputFields: [
                    { key: 'nationName', label: '국가명', kind: 'text' as const, required: true, min: 1, max: 18 },
                    {
                        key: 'nationType',
                        label: '국가 성향',
                        kind: 'select' as const,
                        required: true,
                        optionSource: 'nationTypes' as const,
                    },
                    {
                        key: 'colorType',
                        label: '국기 색상',
                        kind: 'select' as const,
                        required: true,
                        optionSource: 'colors' as const,
                    },
                ],
            },
            {
                key: 'che_물자원조',
                name: '물자 원조',
                reqArg: true,
                possible: true,
                status: 'needsInput' as const,
                inputFields: [
                    {
                        key: 'destNationId',
                        label: '대상 국가',
                        kind: 'select' as const,
                        required: true,
                        optionSource: 'nations' as const,
                    },
                    {
                        key: 'amountList',
                        label: '지원 물자',
                        kind: 'numberTuple' as const,
                        required: true,
                        min: 0,
                        step: 1,
                        tupleLabels: ['금', '쌀'],
                    },
                ],
            },
            {
                key: 'che_군량매매',
                name: '군량 매매',
                reqArg: true,
                possible: true,
                status: 'needsInput' as const,
                inputFields: [
                    { key: 'buyRice', label: '거래', kind: 'boolean' as const, required: true },
                    { key: 'amount', label: '수량', kind: 'number' as const, required: true, min: 100, step: 100 },
                ],
            },
            {
                key: 'che_장비매매',
                name: '장비 매매',
                reqArg: true,
                possible: true,
                status: 'needsInput' as const,
                inputFields: [
                    {
                        key: 'itemType',
                        label: '장비 종류',
                        kind: 'select' as const,
                        required: true,
                        options: [
                            { value: 'horse', label: '명마' },
                            { value: 'weapon', label: '무기' },
                            { value: 'item', label: '도구' },
                        ],
                    },
                    {
                        key: 'itemCode',
                        label: '장비',
                        kind: 'select' as const,
                        required: true,
                        optionSource: 'items' as const,
                    },
                ],
            },
        ],
    },
];

const commandTableFixture = (
    large: boolean,
    blockedCount = 0,
    refCategories = false,
    draftCommands = false,
    equipmentItemOptions?: Array<{ value: string; label: string; description?: string }>
) => ({
    general: draftCommands
        ? draftCommandGroups
        : refCategories
          ? refCommandCategoryFixture
          : large
            ? ['내정', '군사', '계략'].map((category, categoryIndex) => ({
                  category,
                  values: Array.from({ length: 16 }, (_, localIndex) => {
                      const index = categoryIndex * 16 + localIndex;
                      return {
                          key: `command-${index}`,
                          name: index === 0 ? '주민 선정과 장기 도시 개발' : `명령 ${index}`,
                          reqArg: index % 2 === 0,
                          possible: index >= blockedCount,
                          status: index >= blockedCount ? 'available' : 'blocked',
                          inputFields: [
                              {
                                  key: 'amount',
                                  label: '수량',
                                  kind: 'number',
                                  required: true,
                                  min: 1,
                                  max: 10_000,
                              },
                          ],
                      };
                  }),
              }))
            : [],
    nation: [],
    inputOptions: {
        cities: Array.from({ length: 20 }, (_, index) => ({ value: index + 1, label: `도시 ${index + 1}` })),
        nations: draftCommands
            ? [
                  { value: 1, label: '아국', color: '#008000' },
                  { value: 2, label: '적국', color: '#800000' },
              ]
            : [],
        generals: [],
        crewTypes: [],
        armTypes: [],
        nationTypes: draftCommands ? [{ value: 'che_도적', label: '도적' }] : [],
        colors: draftCommands
            ? [
                  { value: 0, label: '색상 1', color: '#FF0000' },
                  { value: 15, label: '색상 16', color: '#6495ED' },
              ]
            : [],
        items: draftCommands
            ? {
                  horse: [
                      { value: 'None', label: '없음' },
                      { value: '적토마', label: '적토마' },
                  ],
                  weapon: [
                      { value: 'None', label: '없음' },
                      { value: '청룡언월도', label: '청룡언월도' },
                  ],
                  item: equipmentItemOptions ?? [{ value: 'None', label: '없음' }],
              }
            : {},
        context: draftCommands
            ? {
                  actorGold: 10_000,
                  actorRice: 20_000,
                  nationGold: 30_000,
                  nationRice: 40_000,
                  nationLevel: 3,
              }
            : undefined,
    },
});

const CONTEXT_INITIAL_REVISION = 'AAAAAAAAAAAAAAAAAAAAAA';
const COMMAND_TABLE_REVISION = 'CCCCCCCCCCCCCCCCCCCCCC';
const BOARD_ACCESS_REVISION = 'DDDDDDDDDDDDDDDDDDDDDD';

const contextRevision = (state: NavigationFixture) => {
    if (state.contextRevision) return state.contextRevision;
    const name = state.generalName ?? '메뉴검증장수';
    if (name === '메뉴검증장수') return CONTEXT_INITIAL_REVISION;
    if (name === '부드럽게갱신된장수') return 'EEEEEEEEEEEEEEEEEEEEEE';
    if (name === '탭공유갱신장수') return 'FFFFFFFFFFFFFFFFFFFFFF';
    if (name === '리더만갱신장수') return 'GGGGGGGGGGGGGGGGGGGGGG';
    return 'HHHHHHHHHHHHHHHHHHHHHH';
};

const deltaSlice = <T>(
    value: T,
    revision: string,
    known: string | undefined,
    forceSnapshot: boolean,
    operations?: JsonPatchOperation[]
) => {
    if (forceSnapshot || !known) return { kind: 'snapshot' as const, revision, data: value };
    if (known === revision) return { kind: 'unchanged' as const, revision };
    return {
        kind: 'patch' as const,
        baseRevision: known,
        revision,
        operations: operations ?? [
            {
                op: 'replace' as const,
                path: '/general/name',
                value: (value as ReturnType<typeof generalContext>).general.name,
            },
        ],
    };
};

const emptyMessages = (permission: number) => ({
    private: [],
    national: [],
    public: [],
    diplomacy: [],
    permission,
    sequence: -1,
    hasMore: { private: false, national: false, public: false, diplomacy: false },
    latestRead: { private: 0, national: 0, public: 0, diplomacy: 0 },
    canRespondDiplomacy: false,
});

const privateMessage = (id: number, srcGeneralId: number) => ({
    id,
    msgType: 'private',
    src: {
        generalId: srcGeneralId,
        generalName: srcGeneralId === 7 ? '메뉴검증장수' : '보낸장수',
        nationId: 1,
        nationName: '위',
        color: '#008000',
        icon: '',
    },
    dest: {
        generalId: srcGeneralId === 7 ? 9 : 7,
        generalName: srcGeneralId === 7 ? '받는장수' : '메뉴검증장수',
        nationId: 1,
        nationName: '위',
        color: '#008000',
        icon: '',
    },
    text: `개인 메시지 ${id}`,
    option: null,
    time: '0185-01-01 00:00:00',
});

const generalContext = (state: NavigationFixture) => ({
    general: {
        id: 7,
        name: state.generalName ?? '메뉴검증장수',
        nationId: 1,
        cityId: 1,
        troopId: 7,
        npcState: 0,
        officerLevel: state.officerLevel,
        officerLevelText: state.officerLevel === 0 ? '재야' : '군주',
        officerCityName: state.officerLevel >= 2 && state.officerLevel <= 4 ? '업' : null,
        generalType: '용장',
        leadershipBonus: state.officerLevel === 12 ? state.nationLevel * 2 : 0,
        picture: state.generalPicture ?? null,
        imageServer: state.generalImageServer ?? 0,
        stats: { leadership: 70, strength: 60, intelligence: 50 },
        gold: 1_000,
        rice: 2_000,
        crew: 300,
        train: 80,
        atmos: 90,
        injury: 0,
        experience: 100,
        dedication: 200,
        age: 25,
        retirementYear: 70,
        defenceTrain: 80,
        killTurn: 5,
        remainingMinutes: 7,
        troop: { name: '백마대', status: 'present', leaderCityName: '업' },
        refreshScore: { current: 3, total: 120, text: '보통' },
        progression: {
            experienceLevel: 1,
            dedicationLevel: 2,
            statExperience: { leadership: 5, strength: 10, intelligence: 15 },
            statUpgradeLimit: 20,
            dex: [350, 100_000, 500_000, 1_000_000, 1_275_975],
        },
        items: { horse: null, weapon: null, book: null, item: null },
        itemNames: { horse: '적토마', weapon: '청룡언월도', book: '육도', item: '옥벽' },
        crewTypeId: 1,
        crewTypeName: '보병',
        traits: { personal: '대담', specialDomestic: '상재', specialWar: '무쌍' },
        turnTime: state.generalTurnTime ?? '0185-01-01T00:00:00.000Z',
        nextTurnMonthOffset: state.nextTurnMonthOffset ?? 0,
    },
    city: {
        id: 1,
        name: '업',
        level: 8,
        levelName: '특',
        nationId: 1,
        nationName: '위',
        nationColor: state.nationColor ?? '#008000',
        region: 1,
        regionName: '중원',
        population: 100_000,
        populationMax: 200_000,
        agriculture: 1_000,
        agricultureMax: 2_000,
        commerce: 1_000,
        commerceMax: 2_000,
        security: 1_000,
        securityMax: 2_000,
        trust: 80,
        trade: 100,
        defence: state.cityDefence ?? 1_000,
        defenceMax: 2_000,
        wall: 1_000,
        wallMax: 2_000,
        supplyState: 1,
        frontState: 0,
        state: state.cityState ?? 0,
        officers: {
            4: { id: 8, name: '태수장', npcState: 0 },
            3: { id: 9, name: '군사장', npcState: 2 },
            2: { id: 10, name: '종사장', npcState: 6 },
        },
    },
    nation: {
        id: 1,
        name: '위',
        color: state.nationColor ?? '#008000',
        level: state.nationLevel,
        gold: 10_000,
        rice: 20_000,
        tech: 100,
        rate: state.nationRate ?? 20,
        bill: 100,
        capitalCityId: 1,
        typeCode: 'che_유가',
        typeName: '유가',
        typePros: '농상↑ 민심↑',
        typeCons: '쌀수입↓',
        population: { cityCount: 2, current: 150_000, max: 620_500 },
        crew: { generalCount: 2, current: 500, max: 7_000 },
        power: 1_234,
        taxRate: state.nationRate ?? 20,
        strategicCommandLimit: 2,
        diplomaticLimit: 0,
        prohibitScout: false,
        prohibitWar: true,
        techLevel: 0,
        techLimited: false,
        topChiefs: {
            12: {
                id: 1,
                name: state.decoratedNpcChiefs ? 'ⓖ의병군주' : '군주',
                npcState: state.decoratedNpcChiefs ? 4 : 0,
            },
            11: {
                id: 2,
                name: state.decoratedNpcChiefs ? 'ⓤ중립참모' : '참모',
                npcState: state.decoratedNpcChiefs ? 6 : 1,
            },
        },
        impossibleStrategicCommands: [{ name: '수몰', remainingTurns: 2, availableYear: 190, availableMonth: 5 }],
    },
    settings: {},
    penalties: {},
});

const installFixture = async (page: Page | BrowserContext, state: NavigationFixture) => {
    await page.addInitScript(
        ({ profile }) => {
            if (!window.location.protocol.startsWith('http')) return;
            localStorage.setItem('sammo-game-token', 'ga_navigation');
            localStorage.setItem('sammo-game-profile', profile);
        },
        { profile: gameProfile }
    );

    page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.pathname.includes('/image/') || url.hostname === 'sam-image.hided.net') {
            (state.imageRequests ??= []).push(url.pathname);
        }
    });

    const handleImageRoute = async (route: Route) => {
        await state.mapImageGate;
        if (state.validMapImages) {
            const transparentPixel = Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/69aQ6wAAAABJRU5ErkJggg==',
                'base64'
            );
            await route.fulfill({ status: 200, contentType: 'image/png', body: transparentPixel });
            return;
        }
        await route.fulfill({ status: 200, contentType: 'image/jpeg', body: Buffer.from('') });
    };
    if (process.env.SAMMO_E2E_REAL_MAP_ASSETS !== '1') {
        await page.route('**/image/**', handleImageRoute);
        await page.route('https://sam-image.hided.net/game/**', handleImageRoute);
    }
    await page.route('**/api/events**', async (route) => {
        await route.abort();
    });
    await page.route('**/gateway/api/navigation', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(runtimeNavigation) });
    });
    await page.route('**/gateway/api/trpc/**', async (route) => {
        const operations = operationNames(route);
        const results = operations.map((operation) =>
            operation === 'me'
                ? response({ id: 'user-7', username: 'menu-user', displayName: '메뉴 사용자' })
                : operation === 'navigation.get'
                  ? response(runtimeNavigation)
                  : response({ ok: true })
        );
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(operations.length === 1 ? results[0] : results),
        });
    });
    await page.route(`**${basePath}/api/trpc/**`, async (route) => {
        const operations = operationNames(route);
        (state.trpcRequests ??= []).push({
            operations,
            method: route.request().method(),
            url: route.request().url(),
            body: route.request().postDataJSON(),
        });
        state.operations.push(...operations);
        if (operations.includes('general.getFrontStatus')) await state.frontStatusGate;
        if (
            operations.some((operation) => ['general.me', 'dashboard.getContextBundleDelta'].includes(operation)) &&
            state.generalMeCalls > 0 &&
            state.refreshDelayMs
        ) {
            await new Promise((resolve) => setTimeout(resolve, state.refreshDelayMs));
        }
        const results = operations.map((operation, index) => {
            if (operation === 'auth.status') return response({ ok: true });
            if (operation === 'vote.getVoteList') return response({ polls: [], voteReward: 150 });
            if (operation === 'vote.getAdminStatus') return response({ ok: false });
            if (operation === 'lobby.info') {
                return response({
                    myGeneral: { id: 7, name: '메뉴검증장수' },
                    serverId: state.serverId ?? 'che_fixture_season',
                    cityOfficeRequests: { generalId: 1, nationId: 1, ids: state.cityOfficeRequestIds ?? [] },
                    profile: state.profile ?? 'che',
                    gameIdx: state.gameIdx ?? 101,
                    year: state.currentYear ?? 185,
                    month: state.currentMonth ?? 1,
                    turnTerm: 10,
                    serverTime: state.serverTime ?? '2026-08-13T00:00:00.000Z',
                    serverWallTime: state.serverWallTime ?? '2026-08-13T00:00:00.000Z',
                    clockMode: state.clockMode ?? 'realtime',
                    clockRunning: state.clockRunning ?? true,
                    clockStartsAt: state.clockStartsAt ?? null,
                    clockRecovery: state.clockRecovery ?? null,
                    turnEngineRunning: state.turnEngineRunning === undefined ? true : state.turnEngineRunning,
                    scenarioTitle: state.scenarioTitle ?? '',
                    autorunUser: state.autorunUser ?? null,
                });
            }
            if (operation === 'dashboard.getContextBundleDelta') {
                state.generalMeCalls += 1;
                const refreshGrant = route.request().headers()[realtimeAccessGrantHeader] ?? null;
                (state.dashboardGrantHeaders ??= []).push(refreshGrant);
                if (
                    state.accessLimitAfterCalls !== undefined &&
                    state.generalMeCalls > state.accessLimitAfterCalls &&
                    refreshGrant !== fixtureRealtimeAccessGrant
                ) {
                    return errorResponse(
                        operation,
                        '접속 제한중입니다. 1턴 이내에 너무 많은 갱신을 하셨습니다. ' +
                            '(다음 접속 가능 시각: 2026-08-15 12:34:56) ' +
                            '자신의 턴이 되면 다시 접속 가능합니다. 잠시 쉬어보세요.'
                    );
                }
                const input = operationInput(route, index);
                (state.dashboardRequests ??= []).push(structuredClone(input));
                const include = input.include ?? {};
                const forceSnapshot = input.forceSnapshot === true;
                if (forceSnapshot) state.forceSnapshotCalls = (state.forceSnapshotCalls ?? 0) + 1;
                const revision = contextRevision(state);
                const context = include.context
                    ? {
                          ...deltaSlice(
                              { ...generalContext(state), serverId: state.serverId },
                              revision,
                              input.known?.context,
                              forceSnapshot,
                              state.contextOperations
                          ),
                          sourceRevision: revision,
                      }
                    : undefined;
                const currentCommandTableRevision = state.commandTableRevision ?? COMMAND_TABLE_REVISION;
                const commandTable = include.commandTable
                    ? forceSnapshot || !input.known?.commandTable
                        ? {
                              kind: 'snapshot' as const,
                              revision: currentCommandTableRevision,
                              sourceRevision: currentCommandTableRevision,
                              data: commandTableFixture(
                                  state.largeCommandTable === true,
                                  state.commandBlockedCount,
                                  state.refCommandCategories === true,
                                  state.draftCommandTable === true,
                                  state.equipmentItemOptions
                              ),
                          }
                        : input.known.commandTable === currentCommandTableRevision
                          ? {
                                kind: 'unchanged' as const,
                                revision: currentCommandTableRevision,
                                sourceRevision: currentCommandTableRevision,
                            }
                          : {
                                kind: 'patch' as const,
                                baseRevision: input.known.commandTable,
                                revision: currentCommandTableRevision,
                                sourceRevision: currentCommandTableRevision,
                                operations: state.commandTableOperations ?? [],
                            }
                    : undefined;
                const boardAccess = include.boardAccess
                    ? forceSnapshot || !input.known?.boardAccess
                        ? {
                              kind: 'snapshot' as const,
                              revision: BOARD_ACCESS_REVISION,
                              sourceRevision: BOARD_ACCESS_REVISION,
                              data: {
                                  permission: state.permission,
                                  canMeeting: state.officerLevel >= 1,
                                  canSecret: state.permission >= 2,
                              },
                          }
                        : {
                              kind: 'unchanged' as const,
                              revision: BOARD_ACCESS_REVISION,
                              sourceRevision: BOARD_ACCESS_REVISION,
                          }
                    : undefined;
                return response({ context, commandTable, boardAccess });
            }
            if (operation === 'general.me') {
                state.generalMeCalls += 1;
                return response(generalContext(state));
            }
            if (operation === 'world.getState') {
                return response({
                    currentYear: 185,
                    currentMonth: 1,
                    tickSeconds: 600,
                    config: { npcMode: state.npcMode, const: {}, environment: {} },
                    meta: {},
                });
            }
            if (operation === 'world.getMapLayout') {
                return response({
                    mapName: state.mapName ?? 'che',
                    cityList: [{ id: 1, name: '업', level: 8, region: 1, x: 200, y: 120, path: [] }],
                    regionMap: { 1: '하북' },
                    levelMap: { 8: '특' },
                });
            }
            if (operation === 'world.getMap') {
                return response({
                    uniqueItemLimit: state.uniqueItemLimit,
                    result: true,
                    version: 0,
                    startYear: 180,
                    year: state.currentYear ?? 185,
                    month: state.currentMonth ?? 1,
                    cityList: [[1, 8, state.cityState ?? 0, 1, 1, 1]],
                    nationList: [[1, '위', state.nationColor ?? '#008000', 1]],
                    spyList: {},
                    shownByGeneralList: [],
                    myCity: 1,
                    myNation: 1,
                });
            }
            if (operation === 'turns.getCommandTable') return response({ general: [], nation: [] });
            if (operation === 'turns.reserved.getGeneral' || operation === 'turns.reserved.getNation') {
                return response({
                    turns: state.reservedTurns ?? [],
                    revision: 0,
                    autorunLimit: state.autorunLimit ?? null,
                });
            }
            if (operation === 'turns.reserved.setGeneralBulk' && state.equipmentItemOptions) {
                const input = operationInput(route, index) as {
                    entries: Array<{ turnList: number[]; action: string; args: Record<string, unknown> }>;
                };
                for (const entry of input.entries) {
                    for (const turnIndex of entry.turnList) {
                        state.reservedTurns![turnIndex] = { index: turnIndex, action: entry.action, args: entry.args };
                    }
                }
                return response({ ok: true, revision: 1, turns: state.reservedTurns, autorunLimit: null });
            }
            if (operation === 'messages.getRecent') {
                return response(state.messages ?? emptyMessages(state.permission));
            }
            if (operation === 'messages.getContacts') return response(state.messageContacts ?? { nation: [] });
            if (operation === 'general.getRecentRecords') {
                return response({
                    global: state.globalRecords ?? [{ id: 3, text: '장수 동향 기록' }],
                    general: state.generalRecords ?? [{ id: 2, text: '개인 기록' }],
                    history: state.worldHistory ?? [{ id: 1, text: '중원 정세 기록' }],
                });
            }
            if (operation === 'general.getFrontStatus') {
                return response({
                    serverId: state.serverId ?? 'che_fixture_season',
                    cityOfficeRequests: { generalId: 1, nationId: 1, ids: state.cityOfficeRequestIds ?? [] },
                    onlineUserCount: 1,
                    onlineNations: '위(1)',
                    onlineGenerals: '메뉴검증장수',
                    nationNotice: '<p>국가 방침</p>',
                    lastExecuted: state.lastExecuted === undefined ? '2026-08-13T00:05:06.000Z' : state.lastExecuted,
                    latestVote:
                        state.latestVote === undefined
                            ? { id: 9, title: '메뉴 설문', hasVoted: false }
                            : state.latestVote,
                });
            }
            if (operation === 'board.getAccess') {
                return response({
                    permission: state.permission,
                    canMeeting: state.officerLevel >= 1,
                    canSecret: state.permission >= 2,
                });
            }
            if (operation === 'tournament.getState') {
                if (state.stage === 0 && state.tournamentType === undefined && state.tournamentWinnerId === undefined) {
                    return response(null);
                }
                return response({
                    stage: state.stage,
                    type: state.tournamentType ?? 0,
                    winnerId: state.tournamentWinnerId,
                });
            }
            if (state.pageExitAudit) return errorResponse(operation, 'Navigation audit fixture: data unavailable');
            if (operation === 'tournament.getRankings') return response([]);
            if (operation === 'tournament.getSnapshot') return response({ state: null, participants: [], matches: [] });
            if (operation === 'tournament.getBettingSummary')
                return response({ totals: {}, myTotals: {}, totalAmount: 0, myAmount: 0 });
            if (operation === 'tournament.getAdminStatus') return response({ ok: false });
            return response({ ok: true });
        });
        operations.forEach((operation, index) => {
            if (operation !== 'dashboard.getContextBundleDelta') return;
            const item = results[index];
            if (!item || !('result' in item)) return;
            const data = item.result.data as {
                context?: { kind: string };
                commandTable?: { kind: string };
                boardAccess?: { kind: string };
            };
            (state.dashboardResponses ??= []).push({
                bytes: Buffer.byteLength(JSON.stringify(item)),
                contextKind: data.context?.kind ?? null,
                commandTableKind: data.commandTable?.kind ?? null,
                boardAccessKind: data.boardAccess?.kind ?? null,
            });
        });
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(operations.length === 1 ? results[0] : results),
        });
    });
};

const installRealtimeHarness = async (page: Page) => {
    await page.addInitScript(() => {
        const originalFetch = window.fetch.bind(window);
        let latest: { emit: (type: string, payload: unknown) => void; close: () => void } | null = null;
        let created = 0;
        let closed = 0;
        let authenticated = false;
        let credentialInUrl = false;
        window.fetch = (input, init) => {
            const url = new URL(input instanceof Request ? input.url : String(input), location.href);
            if (!url.pathname.endsWith('/events')) return originalFetch(input, init);
            if (init?.signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
            authenticated = new Headers(init?.headers).get('authorization')?.startsWith('Bearer ga_') ?? false;
            credentialInUrl = url.searchParams.has('token');
            let controller!: ReadableStreamDefaultController<Uint8Array>;
            let ended = false;
            const source = {
                close: () => {
                    if (ended) return;
                    ended = true;
                    closed += 1;
                    if (latest === source) latest = null;
                    controller.close();
                },
                emit: (type: string, payload: unknown) => {
                    if (ended) return;
                    controller.enqueue(
                        new TextEncoder().encode(
                            `event: ${type}\ndata: ${JSON.stringify({
                                type,
                                ...(type === 'readModelInvalidated' || type === 'messagesInvalidated'
                                    ? { refreshGrant: 'fixture-realtime-grant' }
                                    : {}),
                                ...((payload as object) ?? {}),
                            })}\n\n`
                        )
                    );
                },
            };
            const body = new ReadableStream<Uint8Array>({
                start: (next) => {
                    controller = next;
                },
                cancel: () => {
                    if (!ended) {
                        ended = true;
                        closed += 1;
                        if (latest === source) latest = null;
                    }
                },
            });
            created += 1;
            latest = source;
            init?.signal?.addEventListener('abort', source.close, { once: true });
            return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
        };
        Object.assign(window, {
            __emitMainRealtime: (type: string, payload: unknown) => {
                latest?.emit(type, payload);
            },
            __hasMainRealtime: () => latest !== null,
            __mainRealtimeStats: () => ({ active: latest !== null, created, closed, authenticated, credentialInUrl }),
        });
    });
};

const waitForMain = async (page: Page) => {
    await page.goto('./');
    await expect(page.locator('.game-shell__title')).toBeVisible();
    await expect(page.locator('.main-global-menu').first()).toBeVisible();
    await expect(page.locator('.main-nation-menu')).toBeVisible();
    await expect(page.locator('[data-navigation-id="npc-list"]')).toHaveCount(3);
};

const gridColumnCount = async (page: Page, selector: string) =>
    page
        .locator(selector)
        .first()
        .evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);

const setMobilePanelOrder = async (page: Page, order: readonly string[]) => {
    await page.evaluate((nextOrder) => {
        localStorage.setItem('sam.mobileMainPanelOrder.v1', JSON.stringify(nextOrder));
        document.dispatchEvent(new CustomEvent('sam-mobile-main-panel-order-changed'));
    }, order);
};

const inspectMobilePanelLayout = async (page: Page) =>
    page.locator('.layout-mobile').evaluate((container) => {
        const containerStyle = getComputedStyle(container);
        const panels = [...container.querySelectorAll<HTMLElement>(':scope > [data-mobile-panel-id]')].map(
            (element, domIndex) => {
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                const content = element.firstElementChild as HTMLElement | null;
                const contentStyle = content ? getComputedStyle(content) : null;
                return {
                    id: element.dataset.mobilePanelId ?? '',
                    domIndex,
                    top: rect.top,
                    bottom: rect.bottom,
                    left: rect.left,
                    right: rect.right,
                    width: rect.width,
                    height: rect.height,
                    display: style.display,
                    position: style.position,
                    inset: [style.top, style.right, style.bottom, style.left],
                    order: style.order,
                    transform: style.transform,
                    float: style.cssFloat,
                    gridRow: `${style.gridRowStart} / ${style.gridRowEnd}`,
                    gridColumn: `${style.gridColumnStart} / ${style.gridColumnEnd}`,
                    marginTop: style.marginTop,
                    marginBottom: style.marginBottom,
                    content: contentStyle
                        ? {
                              position: contentStyle.position,
                              order: contentStyle.order,
                              transform: contentStyle.transform,
                              marginTop: contentStyle.marginTop,
                              marginBottom: contentStyle.marginBottom,
                              height: contentStyle.height,
                          }
                        : null,
                };
            }
        );
        return {
            container: {
                display: containerStyle.display,
                flexDirection: containerStyle.flexDirection,
                position: containerStyle.position,
                transform: containerStyle.transform,
            },
            panels,
            visualOrder: [...panels]
                .sort((left, right) => left.top - right.top || left.left - right.left)
                .map(({ id }) => id),
        };
    });

const expectMobilePanelVisualOrder = async (page: Page, expectedOrder: readonly string[]) => {
    await expect
        .poll(() =>
            page
                .locator('.layout-mobile > [data-mobile-panel-id]')
                .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-mobile-panel-id')))
        )
        .toEqual(expectedOrder);
    const audit = await inspectMobilePanelLayout(page);
    expect(audit.container).toEqual({
        display: 'flex',
        flexDirection: 'column',
        position: 'static',
        transform: 'none',
    });
    expect(audit.panels.map(({ id }) => id)).toEqual(expectedOrder);
    expect(audit.visualOrder).toEqual(expectedOrder);
    expect(audit.panels.every(({ left, right, width }) => left >= 0 && right <= 500 && width === 500)).toBe(true);
    expect(audit.panels.every((panel, index) => index === 0 || panel.top >= audit.panels[index - 1]!.bottom)).toBe(
        true
    );
    for (const panel of audit.panels) {
        expect(panel.display, `${panel.id}: display`).not.toBe('none');
        expect(['static', 'relative'], `${panel.id}: position`).toContain(panel.position);
        expect(
            panel.inset.every((value) => value === 'auto' || value === '0px'),
            `${panel.id}: inset ${panel.inset.join(' ')}`
        ).toBe(true);
        expect(panel.order, `${panel.id}: order`).toBe('0');
        expect(panel.transform, `${panel.id}: transform`).toBe('none');
        expect(panel.float, `${panel.id}: float`).toBe('none');
    }
    return audit;
};

const raisedButtonState = async (target: Locator) =>
    target.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            top: rect.top,
            bottom: rect.bottom,
            height: rect.height,
            backgroundColor: style.backgroundColor,
            borderTopWidth: style.borderTopWidth,
            borderLeftWidth: style.borderLeftWidth,
            borderBottomWidth: style.borderBottomWidth,
            borderBottomColor: style.borderBottomColor,
            borderRadius: style.borderRadius,
            marginTop: style.marginTop,
            paddingTop: style.paddingTop,
            paddingBottom: style.paddingBottom,
            classNames: [...element.classList],
        };
    });

const pointerDownButtonState = async (page: Page, target: Locator) => {
    const box = await target.boundingBox();
    if (!box) throw new Error('raised button is not measurable');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    const state = await raisedButtonState(target);
    await page.mouse.move(1, 1);
    await page.mouse.up();
    return state;
};

const persistEnlargedRaisedButtonProbe = async (page: Page, source: Locator, name: string) => {
    if (!artifactRoot) return;
    const target = resolve(artifactRoot);
    await mkdir(target, { recursive: true });
    const probeId = `raised-button-probe-${name}`;
    const hostId = `${probeId}-host`;
    await source.evaluate(
        (element, ids) => {
            const host = document.createElement('div');
            host.id = ids.hostId;
            Object.assign(host.style, {
                position: 'fixed',
                inset: '20px auto auto 20px',
                width: '390px',
                height: '170px',
                padding: '10px',
                background: '#000',
                zIndex: '2147483647',
                overflow: 'hidden',
            });
            const stage = document.createElement('div');
            Object.assign(stage.style, {
                display: 'flow-root',
                width: '90px',
                transform: 'scale(4)',
                transformOrigin: 'top left',
            });
            const probe = element.cloneNode(true) as HTMLElement;
            probe.id = ids.probeId;
            probe.classList.remove('active');
            probe.removeAttribute('disabled');
            probe.style.width = '90px';
            stage.append(probe);
            host.append(stage);
            document.body.append(host);
        },
        { hostId, probeId }
    );

    const host = page.locator(`#${hostId}`);
    const probe = page.locator(`#${probeId}`);
    const states: Record<string, Awaited<ReturnType<typeof raisedButtonState>>> = {};
    states.default = await raisedButtonState(probe);
    await host.screenshot({ path: resolve(target, `${name}-large-default.png`) });
    await probe.hover();
    states.hover = await raisedButtonState(probe);
    await host.screenshot({ path: resolve(target, `${name}-large-hover.png`) });
    const box = await probe.boundingBox();
    if (!box) throw new Error('enlarged raised button is not measurable');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    states.pointerDown = await raisedButtonState(probe);
    await host.screenshot({ path: resolve(target, `${name}-large-pointer-down.png`) });
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await writeFile(resolve(target, `${name}-large-states.json`), `${JSON.stringify(states, null, 2)}\n`);
    await host.evaluate((element) => element.remove());
};

const persistArtifact = async (page: Page, name: string) => {
    if (!artifactRoot) return;
    const target = resolve(artifactRoot);
    await mkdir(target, { recursive: true });
    const geometry = await page.evaluate(() => {
        const describe = (selector: string) => {
            const element = document.querySelector<HTMLElement>(selector);
            if (!element) return null;
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return {
                rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                display: style.display,
                position: style.position,
                zIndex: style.zIndex,
                gridTemplateColumns: style.gridTemplateColumns,
                columnCount: style.columnCount,
                gap: style.gap,
                fontSize: style.fontSize,
                lineHeight: style.lineHeight,
                color: style.color,
                backgroundColor: style.backgroundColor,
                backgroundImage: style.backgroundImage,
                borderColor: style.borderColor,
                padding: style.padding,
                boxShadow: style.boxShadow,
                overflowY: style.overflowY,
                maxHeight: style.maxHeight,
                cursor: style.cursor,
                opacity: style.opacity,
                visibility: style.visibility,
            };
        };
        return {
            viewport: { width: innerWidth, height: innerHeight },
            global: describe('.main-global-menu'),
            bottomGlobalPopup: describe('[data-menu-position="bottom"] .main-menu-popup__list'),
            nation: describe('.main-nation-menu'),
            bottom: describe('.main-mobile-bottom'),
            globalPopup: describe('#mobile-global-menu'),
            nationPopup: describe('#mobile-nation-menu'),
            quickPopup: describe('#mobile-quick-menu'),
            gameHeader: describe('.game-shell__header'),
            gameTitle: describe('.game-shell__title'),
            commandPanel: describe('[data-main-target="commands"]'),
            mapPanel: describe('[data-main-target="map"]'),
            cityPanel: describe('[data-main-target="city"]'),
            turnEditor: describe('[data-main-target="commands"] .reserved-command-editor'),
            turnControls: describe('.main-turn-controls'),
            turnAutoRefresh: describe('.main-turn-controls__auto'),
            turnManualRefresh: describe('.main-turn-controls__manual'),
            turnLobby: describe('.main-turn-controls__lobby'),
            legacyGameInfo: describe('.legacy-game-info'),
            activityStatus: describe('.activity-status'),
            executionStatus: describe('.execution-status'),
            tournamentStatus: describe('.tournament-status'),
            voteStatus: describe('.vote-status'),
            autoRefresh: describe('[data-bottom-menu="auto-refresh"]'),
            manualRefresh: describe('[data-bottom-menu="manual-refresh"]'),
            commandPicker: describe('[data-testid="command-picker"]'),
            commandCategoryButton: describe('[data-testid="command-picker"] .category-btn'),
            commandItem: describe('[data-testid="command-picker"] .command-item'),
            commandMenu: describe('.reserved-command-editor details[open] .menu-items'),
            commandDividers: [
                ...document.querySelectorAll<HTMLElement>('.reserved-command-editor details[open] .menu-divider'),
            ].map((element) => {
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                return {
                    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                    borderTop: style.borderTop,
                    margin: style.margin,
                };
            }),
        };
    });
    const commandMenu = page.locator('.reserved-command-editor details[open] .menu-items').first();
    if (await commandMenu.isVisible()) {
        await commandMenu.screenshot({ path: resolve(target, `${name}-menu.png`) });
    }
    const commandPicker = page.getByTestId('command-picker');
    if (await commandPicker.isVisible()) {
        await commandPicker.screenshot({ path: resolve(target, `${name}-command-picker.png`) });
    }
    await Promise.all([
        page.screenshot({ path: resolve(target, `${name}.png`), fullPage: true }),
        writeFile(resolve(target, `${name}.json`), `${JSON.stringify(geometry, null, 2)}\n`),
    ]);
};

test('scopes the new-survey notice cursor to the reset-specific server ID', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        serverId: 'che_260819_new_season',
        latestVote: { id: 1, title: '가오픈 설문', hasVoted: false },
        generalMeCalls: 0,
        operations: [],
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.addInitScript(() => {
        localStorage.setItem('state.che.lastVote', '99');
    });

    await waitForMain(page);

    await expect(page.locator('.survey-notice')).toContainText('새로운 설문조사가 있습니다.');
    await expect
        .poll(() => page.evaluate(() => localStorage.getItem('state.che_260819_new_season.lastVote')))
        .toBe('1');
    expect(await page.evaluate(() => localStorage.getItem('state.che.lastVote'))).toBe('99');

    await waitForMainRealtime(page);
    const operationsBeforeDuplicate = state.operations.length;
    await emitReadModelInvalidation(page, readModelInvalidation({ frontStatus: true }));
    await expect
        .poll(() => state.operations.slice(operationsBeforeDuplicate), { timeout: 3_000 })
        .toEqual(['dashboard.getContextBundleDelta', 'general.getFrontStatus']);
    await expect(page.locator('.survey-notice')).toContainText('새로운 설문조사가 있습니다.');
});

test('keeps the active survey title after voting without reopening the new-survey notice', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        serverId: 'che_260827_preopen',
        latestVote: { id: 1, title: '신버전입니다.', hasVoted: true },
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);

    await waitForMain(page);

    await expect(page.locator('.vote-status')).toHaveText('설문: 신버전입니다.');
    await expect(page.locator('.survey-notice')).toHaveCount(0);
});

test('keeps the survey footer close button the same size as the top close button', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 0,
        permission: 0,
        nationLevel: 0,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);
    await page.goto(`${basePath}/survey`);
    for (const width of [1000, 500]) {
        await page.setViewportSize({ width, height: 900 });
        const geometry = await page.locator('.pageVote').evaluate((element) => {
            const top = element.querySelector<HTMLElement>('.back_bar .back_btn')!.getBoundingClientRect();
            const bottom = element.querySelector<HTMLElement>('.bottom_bar .back_btn')!.getBoundingClientRect();
            return {
                top: { width: top.width, height: top.height },
                bottom: { width: bottom.width, height: bottom.height },
            };
        });
        expect(geometry.bottom).toEqual(geometry.top);
    }
});

for (const entry of ['menu', 'status', 'notice'] as const) {
    test(`closes the survey popup opened from ${entry} without navigating the opener`, async ({
        page,
        context,
    }, testInfo) => {
        const state: NavigationFixture = {
            officerLevel: 0,
            permission: 0,
            nationLevel: 0,
            stage: 0,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
        };
        await installFixture(context, state);
        await waitForMain(page);
        const openerUrl = page.url();
        for (const width of [1000, 500]) {
            await page.setViewportSize({ width, height: 900 });
            for (const bar of ['back_bar', 'bottom_bar']) {
                const link =
                    entry === 'menu'
                        ? page.locator('[data-menu-position="top"] [data-navigation-id="survey"]')
                        : entry === 'status'
                          ? page.locator('.vote-status a')
                          : page.locator('.survey-notice a');
                if (entry === 'notice' && width === 500) {
                    const noticeRect = await page.locator('.survey-notice').boundingBox();
                    const menuRect = await page.locator('.main-mobile-bottom').boundingBox();
                    expect(noticeRect!.y + noticeRect!.height).toBeLessThanOrEqual(menuRect!.y - 16);
                    await page.screenshot({ path: testInfo.outputPath(`survey-notice-${width}-${bar}.png`) });
                    await writeFile(
                        testInfo.outputPath(`survey-notice-${width}-${bar}.json`),
                        JSON.stringify({ noticeRect, menuRect }, null, 2)
                    );
                }
                const popupPromise = page.waitForEvent('popup', { timeout: 5_000 });
                await link.click();
                const popup = await popupPromise;
                await popup.waitForLoadState('domcontentloaded');
                await popup.setViewportSize({ width, height: 900 });
                await expect(popup).toHaveURL(`${basePath}/survey`);
                expect(await popup.evaluate(() => window.opener === null)).toBe(true);
                if (bar === 'bottom_bar') await popup.reload();
                const button = popup.locator(`.${bar} .back_btn`);
                await expect(button).toHaveText('창 닫기');
                await popup.evaluate(() => document.fonts.ready);
                await button.focus();
                await expect(button).toBeFocused();
                await button.hover();
                const artifactName = `survey-close-${width}-${bar}`;
                await popup.screenshot({ path: testInfo.outputPath(`${artifactName}.png`), fullPage: true });
                await writeFile(
                    testInfo.outputPath(`${artifactName}.html`),
                    await popup.locator('.pageVote').evaluate((el) => el.outerHTML)
                );
                await writeFile(
                    testInfo.outputPath(`${artifactName}.json`),
                    JSON.stringify(
                        await button.evaluate((el) => ({
                            rect: el.getBoundingClientRect().toJSON(),
                            openerIsNull: window.opener === null,
                            historyLength: window.history.length,
                            documentWidth: document.documentElement.scrollWidth,
                            style: { height: getComputedStyle(el).height, font: getComputedStyle(el).font },
                        })),
                        null,
                        2
                    )
                );
                const closed = popup.waitForEvent('close');
                // 실제 창이 닫히면 click 응답보다 CDP target 종료가 먼저 도착할 수 있다.
                await button.click().catch((error: unknown) => {
                    if (!popup.isClosed()) throw error;
                });
                await closed;
                expect(popup.isClosed()).toBe(true);
                expect(page.isClosed()).toBe(false);
                expect(page.url()).toBe(openerUrl);
            }
        }
    });
}

test('notifies only for a new incoming private message and marks it read from the notice', async ({
    page,
}, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        latestVote: null,
        generalMeCalls: 0,
        operations: [],
        messages: {
            ...emptyMessages(2),
            private: [privateMessage(19, 9)],
            latestRead: { private: 19, diplomacy: 0 },
        },
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    await waitForMainRealtime(page);

    const initialMessageRefreshes = state.operations.filter((operation) => operation === 'messages.getRecent').length;
    state.messages = {
        ...emptyMessages(2),
        private: [privateMessage(20, 7), privateMessage(19, 9)],
        latestRead: { private: 19, diplomacy: 0 },
    };
    await emitMessagesInvalidation(page);
    await expect
        .poll(() => state.operations.filter((operation) => operation === 'messages.getRecent').length)
        .toBe(initialMessageRefreshes + 1);
    await expect(page.getByTestId('private-message-notice')).toHaveCount(0);

    state.messages = {
        ...emptyMessages(2),
        private: [privateMessage(21, 9), privateMessage(20, 7), privateMessage(19, 9)],
        latestRead: { private: 19, diplomacy: 0 },
    };
    await emitMessagesInvalidation(page);
    const notice = page.getByTestId('private-message-notice');
    await expect(notice).toContainText('새로운 개인 메시지');
    await expect(notice).toContainText('새로운 개인 메시지가 도착했습니다.');
    await expect(notice.getByRole('button', { name: '보러가기' })).toBeVisible();
    await expect(notice.getByRole('button', { name: '이미읽음' })).toBeVisible();
    const desktopNoticeGeometry = await notice.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            position: style.position,
            backgroundColor: style.backgroundColor,
            border: style.border,
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
        };
    });
    expect(desktopNoticeGeometry.position).toBe('fixed');
    expect(desktopNoticeGeometry.rect.x + desktopNoticeGeometry.rect.width).toBeLessThanOrEqual(1200);
    await testInfo.attach('desktop-private-message-notice.json', {
        body: Buffer.from(`${JSON.stringify(desktopNoticeGeometry, null, 2)}\n`),
        contentType: 'application/json',
    });
    await testInfo.attach('desktop-private-message-notice.png', {
        body: await notice.screenshot(),
        contentType: 'image/png',
    });

    await emitMessagesInvalidation(page);
    await expect(notice).toBeVisible();
    await expect(notice).toHaveCount(1);

    await notice.getByRole('button', { name: '이미읽음' }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.locator('.PrivateTalk .btn-more-small')).toBeDisabled();
    await expect
        .poll(() =>
            state.trpcRequests?.some(
                ({ operations, body }) =>
                    operations.includes('messages.readLatest') &&
                    JSON.stringify(body).includes('"type":"private"') &&
                    JSON.stringify(body).includes('"messageId":21')
            )
        )
        .toBe(true);
});

test('the private-message notice moves a mobile reader to the private section', async ({ page }, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        latestVote: null,
        generalMeCalls: 0,
        operations: [],
        messages: { ...emptyMessages(2), private: [privateMessage(31, 9)] },
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 500, height: 800 });
    await waitForMain(page);

    const notice = page.getByTestId('private-message-notice');
    await expect(notice).toBeVisible();
    const mobileNoticeGeometry = await notice.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            position: style.position,
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
        };
    });
    expect(mobileNoticeGeometry.rect.width).toBeLessThanOrEqual(468);
    await testInfo.attach('mobile-private-message-notice.json', {
        body: Buffer.from(`${JSON.stringify(mobileNoticeGeometry, null, 2)}\n`),
        contentType: 'application/json',
    });
    await testInfo.attach('mobile-private-message-notice.png', {
        body: await notice.screenshot(),
        contentType: 'image/png',
    });
    await notice.getByRole('button', { name: '보러가기' }).click();

    await expect(notice).toHaveCount(0);
    await expect
        .poll(() =>
            page.locator('.PrivateTalk > .stickyAnchor').evaluate((element) => element.getBoundingClientRect().top)
        )
        .toBeLessThan(400);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
});

test('main info fills the eighth slot with Ref-compatible autorun status and an accessible detail tooltip', async ({
    page,
}, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        autorunUser: {
            limitMinutes: 1_440,
            options: ['chief', 'battle', 'train', 'recruit', 'recruit_high', 'warp', 'develop'],
        },
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    const gameInfo = page.locator('.legacy-game-info');
    const status = page.locator('[data-main-autorun-status]');
    const tooltip = page.getByRole('tooltip', {
        name: '내정, 순간이동, 모병, 훈련/사기진작, 출병, 사령턴, 24시간 유효',
    });
    await expect(gameInfo.locator(':scope > *')).toHaveCount(8);
    await expect(status).toHaveText(/기타 설정: 자율행동/u);
    await expect(status).toHaveAttribute('tabindex', '0');
    await expect(tooltip).toBeHidden();

    const desktopBefore = await gameInfo.boundingBox();
    await status.hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText('내정, 순간이동, 모병, 훈련/사기진작, 출병, 사령턴, 24시간 유효');
    expect(await status.evaluate((element) => getComputedStyle(element).overflow)).toBe('visible');
    expect(await gameInfo.boundingBox()).toEqual(desktopBefore);
    await page.screenshot({ path: testInfo.outputPath('main-autorun-hover-desktop-1200.png'), fullPage: false });

    await page.setViewportSize({ width: 500, height: 900 });
    await status.focus();
    await expect(tooltip).toBeVisible();
    expect(await status.evaluate((element) => getComputedStyle(element).overflow)).toBe('visible');
    const mobileTooltip = await tooltip.boundingBox();
    expect(mobileTooltip?.x).toBeGreaterThanOrEqual(16);
    expect(mobileTooltip ? mobileTooltip.x + mobileTooltip.width : Infinity).toBeLessThanOrEqual(484);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(500);
    await page.screenshot({ path: testInfo.outputPath('main-autorun-focus-mobile-500.png'), fullPage: false });

    state.autorunUser = null;
    await page.reload();
    await waitForMain(page);
    await expect(status).toHaveText('기타 설정: 표준');
    await expect(status).not.toHaveAttribute('tabindex', '0');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('main user icon keeps transparent pixels clear and only falls back after an image error', async ({
    page,
}, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalPicture: 'transparent-main.png',
        generalImageServer: 1,
        generalMeCalls: 0,
        operations: [],
    };
    await page.route('**/icons/transparent-main.png', async (route) => {
        await route.fulfill({
            status: 200,
            contentType: 'image/png',
            body: Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X1N6WQAAAABJRU5ErkJggg==',
                'base64'
            ),
        });
    });
    await installFixture(page, state);
    await page.setViewportSize({ width: 500, height: 900 });
    await waitForMain(page);

    const icon = page.locator('[data-main-target="general"] .general-icon');
    await expect(icon).toHaveJSProperty('tagName', 'IMG');
    await expect(icon).toHaveAttribute('src', /\/icons\/transparent-main\.png$/u);
    await expect(icon).toHaveCSS('background-image', 'none');
    await expect(icon).toHaveCSS('object-fit', 'contain');
    await icon.screenshot({ path: testInfo.outputPath('transparent-main-user-icon.png') });
});

test('mobile top menu popup stays above the eight-cell game information strip', async ({ page }, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 500, height: 900 });
    await waitForMain(page);

    const topMenu = page.locator('[data-menu-position="top"]');
    const gameInfoButton = topMenu.locator('[data-menu-id="game-info"]');
    await gameInfoButton.click();
    const popup = topMenu.locator('#global-menu-game-info');
    await expect(popup).toBeVisible();

    const stacking = await popup.evaluate((element) => {
        const menu = element.closest<HTMLElement>('.main-global-menu');
        const gameInfo = document.querySelector<HTMLElement>('.legacy-game-info');
        if (!menu || !gameInfo) throw new Error('mobile top menu stacking targets are missing');
        const popupRect = element.getBoundingClientRect();
        const gameInfoRect = gameInfo.getBoundingClientRect();
        const left = Math.max(popupRect.left, gameInfoRect.left);
        const right = Math.min(popupRect.right, gameInfoRect.right);
        const top = Math.max(popupRect.top, gameInfoRect.top);
        const bottom = Math.min(popupRect.bottom, gameInfoRect.bottom);
        if (right <= left || bottom <= top) throw new Error('mobile popup does not overlap the game information strip');
        const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        return {
            menuZIndex: Number(getComputedStyle(menu).zIndex),
            gameInfoZIndex: Number(getComputedStyle(gameInfo).zIndex),
            hitInsidePopup: hit === element || element.contains(hit),
        };
    });
    expect(stacking.menuZIndex).toBeGreaterThan(stacking.gameInfoZIndex);
    expect(stacking.hitInsidePopup).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('mobile-top-menu-game-info-stacking.png') });
});

test('desktop menus preserve ref columns, prefix-safe routes, and controlled dropdown behavior', async ({
    page,
}, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 1,
        npcMode: 1,
        scenarioTitle: '메인 화면 검증 시나리오',
        lastExecuted: '2026-08-13T00:05:06.000Z',
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    if (artifactRoot) await mkdir(resolve(artifactRoot), { recursive: true });

    await expect(page.locator('.main-global-menu')).toHaveCount(3);
    expect(await gridColumnCount(page, '.main-global-menu')).toBe(8);
    expect(await gridColumnCount(page, '.main-nation-menu')).toBe(10);
    await expect(page.locator('.main-mobile-bottom')).toBeHidden();
    await expect(page.locator('.layout-desktop')).toBeVisible();
    await expect(page.locator('.layout-mobile')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '메인 화면 검증 시나리오 체섭 101기', exact: true })).toHaveCount(1);
    await expect(page.locator('.game-shell__subtitle')).toHaveCount(0);
    await expect(page.locator('.legacy-game-info')).toContainText('현재: 185년 1월');
    await expect(page.locator('.legacy-game-info')).toContainText('턴: 10분');
    await expect(page.locator('.legacy-game-info')).not.toContainText('최근 턴:');
    await expect(page.locator('.execution-status')).toHaveText('현재 시각: 08-13 09:00');
    await expect(page.locator('.tournament-status')).toHaveText('토너먼트: 참가 모집중');
    await expect(page.locator('.vote-status')).toHaveText('설문: 메뉴 설문');
    const headerStatusGeometry = await page.locator('.main-page').evaluate((element) => {
        const header = element.querySelector<HTMLElement>('.game-shell__header');
        const title = element.querySelector<HTMLElement>('.game-shell__title');
        const gameInfo = element.querySelector<HTMLElement>('.legacy-game-info');
        const activity = element.querySelector<HTMLElement>('.activity-status');
        const execution = element.querySelector<HTMLElement>('.execution-status');
        const tournament = element.querySelector<HTMLElement>('.tournament-status');
        const survey = element.querySelector<HTMLElement>('.vote-status');
        if (!header || !title || !gameInfo || !activity || !execution || !tournament || !survey) {
            throw new Error('main header status geometry is incomplete');
        }
        return {
            header: header.getBoundingClientRect().toJSON(),
            title: title.getBoundingClientRect().toJSON(),
            gameInfo: gameInfo.getBoundingClientRect().toJSON(),
            activity: activity.getBoundingClientRect().toJSON(),
            execution: execution.getBoundingClientRect().toJSON(),
            tournament: tournament.getBoundingClientRect().toJSON(),
            survey: survey.getBoundingClientRect().toJSON(),
            activityColumns: getComputedStyle(activity).gridTemplateColumns,
        };
    });
    expect(headerStatusGeometry.header.height).toBeGreaterThanOrEqual(headerStatusGeometry.title.height);
    expect(headerStatusGeometry.header.height).toBeLessThan(60);
    expect(headerStatusGeometry.gameInfo.y).toBeGreaterThanOrEqual(headerStatusGeometry.header.bottom);
    expect(headerStatusGeometry.activity.y).toBeGreaterThanOrEqual(headerStatusGeometry.gameInfo.bottom);
    expect(headerStatusGeometry.activity.width).toBeCloseTo(1000, 0);
    expect(headerStatusGeometry.execution.width).toBeCloseTo(333.33, 0);
    expect(headerStatusGeometry.tournament.width).toBeCloseTo(333.33, 0);
    expect(headerStatusGeometry.survey.width).toBeCloseTo(333.33, 0);
    expect(headerStatusGeometry.activityColumns.split(' ')).toHaveLength(3);
    const tournamentStatusLink = page.locator('.tournament-status a');
    const surveyStatusLink = page.locator('.vote-status a');
    await tournamentStatusLink.hover();
    await expect
        .poll(() => tournamentStatusLink.evaluate((element) => getComputedStyle(element).cursor))
        .toBe('pointer');
    await surveyStatusLink.focus();
    await expect(surveyStatusLink).toBeFocused();
    await expect
        .poll(() => surveyStatusLink.evaluate((element) => getComputedStyle(element).textDecorationLine))
        .toContain('underline');
    const contentOrder = await page
        .locator('.record-zone, [data-menu-position="middle"], .desktop-message-panel, [data-menu-position="bottom"]')
        .evaluateAll((elements) =>
            elements.map((element) => {
                if (element.classList.contains('record-zone')) return 'records';
                if (element.getAttribute('data-menu-position') === 'middle') return 'middle-menu';
                if (element.classList.contains('desktop-message-panel')) return 'messages';
                return 'bottom-menu';
            })
        );
    expect(contentOrder).toEqual(['records', 'middle-menu', 'messages', 'bottom-menu']);

    const global = page.locator('.main-global-menu').first();
    await expect(global.locator('[data-navigation-id="nation-betting"]')).toHaveAttribute(
        'href',
        `${basePath}/nation-betting`
    );
    await expect(global.locator('[data-navigation-id="nation-list"]')).toHaveAttribute(
        'href',
        `${basePath}/nation-list`
    );
    await expect(global.locator('[data-navigation-id="nation-list"]')).toHaveAttribute('target', '_blank');
    await expect(global.locator('[data-navigation-id="board-community"]')).toHaveAttribute('href', '/xe/community');
    await expect(global.locator('[data-navigation-id="official-chat"]')).toHaveAttribute('target', '_blank');
    await expect(global.locator('[data-navigation-id="survey"]')).toHaveClass(/highlight/);
    const nationMenu = page.locator('.main-nation-menu:visible');
    await expect(nationMenu.locator(':scope > *')).toHaveCount(20);
    const tournamentMain = nationMenu.locator('[data-navigation-id="tournament"]');
    const tournamentToggle = nationMenu.locator('[data-menu-id="tournament-betting"]');
    await expect(tournamentMain).toHaveClass(/highlight/);
    await expect(tournamentMain).toHaveAttribute('href', `${basePath}/tournament`);
    await expect(tournamentToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nationMenu.locator('[data-navigation-id="my-settings"]')).toHaveAttribute(
        'href',
        `${basePath}/my-settings`
    );
    await tournamentToggle.click();
    await expect(tournamentToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(
        nationMenu.locator('#nation-menu-tournament-betting [data-navigation-id="tournament-menu"]')
    ).toHaveText('토너먼트');
    await expect(nationMenu.locator('#nation-menu-tournament-betting [data-navigation-id="betting"]')).toHaveAttribute(
        'href',
        `${basePath}/betting`
    );
    await page.keyboard.press('Escape');

    const gameInfoButton = global.locator('[data-menu-id="game-info"]');
    const bettingButton = global.locator('[data-navigation-id="nation-betting"]');
    await expect
        .poll(() =>
            bettingButton.evaluate((element) => ({
                backgroundColor: getComputedStyle(element).backgroundColor,
                backgroundImage: getComputedStyle(element).backgroundImage,
            }))
        )
        .toEqual({ backgroundColor: 'rgb(0, 88, 44)', backgroundImage: 'none' });
    await bettingButton.hover();
    await expect
        .poll(() => bettingButton.evaluate((element) => getComputedStyle(element).backgroundColor))
        .toBe('rgb(0, 88, 44)');
    await gameInfoButton.focus();
    await expect
        .poll(() => gameInfoButton.evaluate((element) => getComputedStyle(element).backgroundColor))
        .toBe('rgb(0, 88, 44)');
    await gameInfoButton.press('Enter');
    await expect(gameInfoButton).toHaveAttribute('aria-expanded', 'true');
    await expect(global.locator('#global-menu-game-info')).toBeVisible();
    const topMenuGeometry = await gameInfoButton.evaluate((button) => {
        const popup = button.parentElement?.querySelector<HTMLElement>('.main-menu-popup__list');
        const caret = button.querySelector<HTMLElement>('.menu-caret');
        if (!popup || !caret) throw new Error('top global menu popup geometry is incomplete');
        return {
            trigger: button.getBoundingClientRect().toJSON(),
            popup: popup.getBoundingClientRect().toJSON(),
            caretBorderTopWidth: getComputedStyle(caret).borderTopWidth,
            caretBorderBottomWidth: getComputedStyle(caret).borderBottomWidth,
        };
    });
    expect(topMenuGeometry.popup.top).toBeGreaterThanOrEqual(topMenuGeometry.trigger.bottom + 1);
    expect(topMenuGeometry.caretBorderTopWidth).toBe('4px');
    expect(topMenuGeometry.caretBorderBottomWidth).toBe('0px');
    await page.keyboard.press('Escape');
    await expect(gameInfoButton).toHaveAttribute('aria-expanded', 'false');
    await expect(gameInfoButton).toBeFocused();

    await gameInfoButton.click();
    await page.getByRole('heading', { name: '메인 화면 검증 시나리오' }).click();
    await expect(gameInfoButton).toHaveAttribute('aria-expanded', 'false');

    await gameInfoButton.click();
    await global.locator('[data-navigation-id="version"]').click();
    const versionDialog = page.getByRole('dialog', { name: '게임 정보' });
    await expect(versionDialog).toBeVisible();
    await expect(versionDialog).toContainText('메인 화면 검증 시나리오');
    await expect(versionDialog.getByText('빌드 커밋', { exact: true })).toBeVisible();
    await expect(versionDialog.locator('code')).toHaveText('0123456789abcdef0123456789abcdef01234567');
    const versionGeometry = await versionDialog.evaluate((dialog) => {
        const code = dialog.querySelector('code');
        if (!code) throw new Error('game version commit is missing');
        const dialogStyle = getComputedStyle(dialog);
        const codeStyle = getComputedStyle(code);
        return {
            dialog: dialog.getBoundingClientRect().toJSON(),
            code: code.getBoundingClientRect().toJSON(),
            dialogBackground: dialogStyle.backgroundColor,
            dialogColor: dialogStyle.color,
            codeColor: codeStyle.color,
            codeFontFamily: codeStyle.fontFamily,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
        };
    });
    expect(versionGeometry.dialog.width).toBeLessThanOrEqual(versionGeometry.viewportWidth - 32);
    expect(versionGeometry.code.left).toBeGreaterThanOrEqual(versionGeometry.dialog.left);
    expect(versionGeometry.code.right).toBeLessThanOrEqual(versionGeometry.dialog.right);
    expect(versionGeometry.dialogBackground).toBe('rgb(32, 32, 32)');
    expect(versionGeometry.dialogColor).toBe('rgb(255, 255, 255)');
    expect(versionGeometry.codeColor).toBe('rgb(215, 215, 215)');
    expect(
        Math.abs(versionGeometry.dialog.left + versionGeometry.dialog.width / 2 - versionGeometry.viewportWidth / 2)
    ).toBeLessThanOrEqual(1);
    expect(
        Math.abs(versionGeometry.dialog.top + versionGeometry.dialog.height / 2 - versionGeometry.viewportHeight / 2)
    ).toBeLessThanOrEqual(1);
    await writeFile(
        testInfo.outputPath('desktop-game-version-dialog.json'),
        `${JSON.stringify(versionGeometry, null, 2)}\n`
    );
    await versionDialog.screenshot({ path: testInfo.outputPath('desktop-game-version-dialog.png') });
    await page.screenshot({ path: testInfo.outputPath('desktop-game-version-dialog-viewport.png') });
    await versionDialog.getByRole('button', { name: '닫기' }).click();
    await expect(versionDialog).toBeHidden();

    const bottomGlobal = page.locator('[data-menu-position="bottom"]');
    const bottomGameInfoButton = bottomGlobal.locator('[data-menu-id="game-info"]');
    await bottomGameInfoButton.click();
    await expect(bottomGameInfoButton).toHaveAttribute('aria-expanded', 'true');
    await expect(bottomGlobal.locator('#global-menu-game-info')).toBeVisible();
    const bottomMenuGeometry = await bottomGameInfoButton.evaluate((button) => {
        const popup = button.parentElement?.querySelector<HTMLElement>('.main-menu-popup__list');
        const caret = button.querySelector<HTMLElement>('.menu-caret');
        if (!popup || !caret) throw new Error('bottom global menu popup geometry is incomplete');
        return {
            trigger: button.getBoundingClientRect().toJSON(),
            popup: popup.getBoundingClientRect().toJSON(),
            caretBorderTopWidth: getComputedStyle(caret).borderTopWidth,
            caretBorderBottomWidth: getComputedStyle(caret).borderBottomWidth,
            boxShadow: getComputedStyle(popup).boxShadow,
        };
    });
    expect(bottomMenuGeometry.popup.bottom).toBeLessThanOrEqual(bottomMenuGeometry.trigger.top - 1);
    expect(bottomMenuGeometry.caretBorderTopWidth).toBe('0px');
    expect(bottomMenuGeometry.caretBorderBottomWidth).toBe('4px');
    expect(bottomMenuGeometry.boxShadow).toContain('0px -8px 18px');
    await persistArtifact(page, `${basePath.slice(1)}-desktop-1200`);
});

test('shows the persisted official game index beside the scenario title without viewport overflow', async ({
    page,
}) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        profile: 'hwe',
        gameIdx: 7,
        scenarioTitle: '메인 화면 검증 시나리오',
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);
    if (artifactRoot) await mkdir(resolve(artifactRoot), { recursive: true });

    for (const viewport of [
        { width: 1200, height: 900 },
        { width: 500, height: 900 },
    ]) {
        await page.setViewportSize(viewport);
        if (page.url() === 'about:blank') await waitForMain(page);

        const title = page.getByRole('heading', { name: '메인 화면 검증 시나리오 훼섭 7기', exact: true });
        await expect(title).toBeVisible();
        const geometry = await title.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const mainRect = element.closest<HTMLElement>('.main-page')?.getBoundingClientRect();
            const style = getComputedStyle(element);
            return {
                left: rect.left,
                right: rect.right,
                mainLeft: mainRect?.left,
                mainRight: mainRect?.right,
                fontFamily: style.fontFamily,
                fontSize: style.fontSize,
                lineHeight: style.lineHeight,
                documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            };
        });
        expect(geometry.left).toBeGreaterThanOrEqual(geometry.mainLeft ?? 0);
        expect(geometry.right).toBeLessThanOrEqual(geometry.mainRight ?? viewport.width);
        expect(geometry.documentOverflow).toBeLessThanOrEqual(0);
        // e0942469부터 제목은 --sammo-font-size-title(24px) 단계를 쓰고, 줄 높이는 기본 1.5배를 따른다.
        expect(geometry.fontSize).toBe('24px');
        expect(geometry.lineHeight).toBe('36px');
        expect(geometry.fontFamily).toContain('Pretendard');
        await persistArtifact(page, `official-game-index-${viewport.width}`);
    }
});

test('tournament split main action follows recruitment, betting, finals, and tournament type on desktop and mobile', async ({
    page,
}, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 1,
        tournamentType: 3,
        npcMode: 1,
        scenarioTitle: '토너먼트 동적 메뉴 검증 시나리오',
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);

    const cases = [
        { stage: 1, type: 3 as const, label: '설 전', route: '/tournament' },
        { stage: 5, type: 2 as const, label: '일 기 토', route: '/tournament' },
        { stage: 6, type: 2 as const, label: '베 팅 장', route: '/betting' },
        { stage: 7, type: 2 as const, label: '일 기 토', route: '/tournament' },
        { stage: 10, type: 3 as const, label: '설 전', route: '/tournament' },
        { stage: 0, type: 3 as const, label: '설 전', route: '/tournament', winnerId: 17 },
    ];

    for (const viewport of [
        { width: 1200, height: 900 },
        { width: 500, height: 900 },
    ]) {
        await page.setViewportSize(viewport);
        for (const lifecycle of cases) {
            state.stage = lifecycle.stage;
            state.tournamentType = lifecycle.type;
            state.tournamentWinnerId = lifecycle.winnerId;
            if (page.url() === 'about:blank') {
                await waitForMain(page);
            } else {
                await page.reload();
                await waitForMain(page);
            }

            const nationMenu = page.locator('.main-nation-menu:visible');
            const main = nationMenu.locator('[data-navigation-id="tournament"]');
            await expect(main).toHaveText(lifecycle.label);
            await expect(main).toHaveAttribute('href', `${basePath}${lifecycle.route}`);
            if (lifecycle.stage === 1 || lifecycle.stage === 6) {
                await expect(main).toHaveClass(/highlight/);
            } else {
                await expect(main).not.toHaveClass(/highlight/);
            }

            const toggle = nationMenu.locator('[data-menu-id="tournament-betting"]');
            await toggle.click();
            const tournamentItem = nationMenu.locator(
                '#nation-menu-tournament-betting [data-navigation-id="tournament-menu"]'
            );
            const bettingItem = nationMenu.locator('#nation-menu-tournament-betting [data-navigation-id="betting"]');
            if (lifecycle.stage === 6) {
                await expect(tournamentItem).not.toHaveClass(/highlight/);
                await expect(bettingItem).toHaveClass(/highlight/);
            } else if (lifecycle.stage === 1) {
                await expect(tournamentItem).toHaveClass(/highlight/);
                await expect(bettingItem).not.toHaveClass(/highlight/);
            } else {
                await expect(tournamentItem).not.toHaveClass(/highlight/);
                await expect(bettingItem).not.toHaveClass(/highlight/);
            }
            await page.keyboard.press('Escape');

            if (viewport.width === 500) {
                const nationTrigger = page.locator('[data-bottom-menu="nation"]');
                await nationTrigger.click();
                const mobileTournament = page.locator('#mobile-nation-menu [data-navigation-id="tournament-menu"]');
                const mobileBetting = page.locator('#mobile-nation-menu [data-navigation-id="betting"]');
                if (lifecycle.stage === 6) {
                    await expect(mobileTournament).not.toHaveClass(/highlight/);
                    await expect(mobileBetting).toHaveClass(/highlight/);
                } else if (lifecycle.stage === 1) {
                    await expect(mobileTournament).toHaveClass(/highlight/);
                    await expect(mobileBetting).not.toHaveClass(/highlight/);
                } else {
                    await expect(mobileTournament).not.toHaveClass(/highlight/);
                    await expect(mobileBetting).not.toHaveClass(/highlight/);
                }
                await page.keyboard.press('Escape');
            }
        }

        await page
            .locator('.main-nation-menu:visible [data-menu-id="tournament-betting"]')
            .locator('..')
            .screenshot({
                path: artifactRoot
                    ? resolve(artifactRoot, `tournament-dynamic-main-${viewport.width}.png`)
                    : testInfo.outputPath(`tournament-dynamic-main-${viewport.width}.png`),
            });
    }
});

test('shows game index zero for a profile whose first game starts at zero', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        profile: 'che',
        gameIdx: 0,
        scenarioTitle: '코어 검증 시나리오',
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);

    for (const viewport of [
        { width: 1200, height: 900 },
        { width: 500, height: 900 },
    ]) {
        await page.setViewportSize(viewport);
        if (page.url() === 'about:blank') await waitForMain(page);

        const title = page.getByRole('heading', { name: '코어 검증 시나리오 체섭 0기', exact: true });
        await expect(title).toBeVisible();
        const overflow = await title.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow).toBeLessThanOrEqual(0);
    }
});

test('nation split buttons keep square inner corners and a single divider in every interaction state', async ({
    page,
}, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 6,
        npcMode: 1,
        scenarioTitle: '분할 버튼 이음새 검증 시나리오',
        generalMeCalls: 0,
        operations: [],
        nationColor: '#663399',
    };
    await installFixture(page, state);
    if (artifactRoot) await mkdir(resolve(artifactRoot), { recursive: true });

    const measure = (main: Locator, toggle: Locator) =>
        Promise.all([
            main.evaluate((element) => {
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                return {
                    rect: rect.toJSON(),
                    borderRightWidth: style.borderRightWidth,
                    borderTopLeftRadius: style.borderTopLeftRadius,
                    borderTopRightRadius: style.borderTopRightRadius,
                    borderBottomRightRadius: style.borderBottomRightRadius,
                    borderBottomLeftRadius: style.borderBottomLeftRadius,
                };
            }),
            toggle.evaluate((element) => {
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                return {
                    rect: rect.toJSON(),
                    borderLeftWidth: style.borderLeftWidth,
                    borderTopLeftRadius: style.borderTopLeftRadius,
                    borderTopRightRadius: style.borderTopRightRadius,
                    borderBottomRightRadius: style.borderBottomRightRadius,
                    borderBottomLeftRadius: style.borderBottomLeftRadius,
                };
            }),
        ]);

    const expectAttached = async (main: Locator, toggle: Locator) => {
        const [mainStyle, toggleStyle] = await measure(main, toggle);
        expect(mainStyle).toMatchObject({
            borderRightWidth: '1px',
            borderTopLeftRadius: '5.25px',
            borderTopRightRadius: '0px',
            borderBottomRightRadius: '0px',
            borderBottomLeftRadius: '5.25px',
        });
        expect(toggleStyle).toMatchObject({
            borderLeftWidth: '0px',
            borderTopLeftRadius: '0px',
            borderTopRightRadius: '5.25px',
            borderBottomRightRadius: '5.25px',
            borderBottomLeftRadius: '0px',
        });
        expect(toggleStyle.rect.left).toBeCloseTo(mainStyle.rect.right, 2);
    };

    for (const width of [1200, 500]) {
        await page.setViewportSize({ width, height: 900 });
        await waitForMain(page);
        const pairs: Array<[string, Locator, Locator]> = [
            [
                'tournament',
                page.locator('.main-nation-menu:visible [data-navigation-id="tournament"]'),
                page.locator('.main-nation-menu:visible [data-menu-id="tournament-betting"]'),
            ],
            [
                'auction',
                page.locator('.main-nation-menu:visible [data-navigation-id="auction-resource"]'),
                page.locator('.main-nation-menu:visible [data-menu-id="auction"]'),
            ],
        ];
        await expect(page.locator('.main-nation-menu:visible [data-navigation-id="tournament"]')).toHaveClass(
            /highlight/
        );

        for (const [label, main, toggle] of pairs) {
            await expect(main).toBeVisible();
            await expect(toggle).toBeVisible();
            await page.mouse.move(width - 1, 899);
            await expectAttached(main, toggle);

            await toggle.focus();
            await expect(toggle).toBeFocused();
            await expectAttached(main, toggle);

            await toggle.hover();
            await expectAttached(main, toggle);

            const box = await toggle.boundingBox();
            if (!box) throw new Error(`${label} split toggle is not measurable`);
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.down();
            await expectAttached(main, toggle);
            await page.mouse.move(width - 1, 899);
            await page.mouse.up();

            await toggle.click();
            await expect(toggle).toHaveAttribute('aria-expanded', 'true');
            await expectAttached(main, toggle);
            await page.keyboard.press('Escape');

            await toggle.locator('..').screenshot({
                path: artifactRoot
                    ? resolve(artifactRoot, `${basePath.slice(1)}-${width}-${label}-split-button.png`)
                    : testInfo.outputPath(`${width}-${label}-split-button.png`),
            });
        }
    }
});

test('the repeated bottom global menu opens upward on the mobile document', async ({ page }, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 1,
        npcMode: 1,
        scenarioTitle: '하단 메뉴 방향 검증 시나리오',
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 500, height: 900 });
    await waitForMain(page);

    const bottomGlobal = page.locator('[data-menu-position="bottom"]');
    const gameInfoButton = bottomGlobal.locator('[data-menu-id="game-info"]');
    await gameInfoButton.scrollIntoViewIfNeeded();
    await gameInfoButton.evaluate((button) => (button as HTMLElement).click());
    await expect(gameInfoButton).toHaveAttribute('aria-expanded', 'true');
    await expect(bottomGlobal.locator('#global-menu-game-info')).toBeVisible();
    const geometry = await gameInfoButton.evaluate((button) => {
        const popup = button.parentElement?.querySelector<HTMLElement>('.main-menu-popup__list');
        const caret = button.querySelector<HTMLElement>('.menu-caret');
        if (!popup || !caret) throw new Error('mobile bottom global menu popup geometry is incomplete');
        return {
            trigger: button.getBoundingClientRect().toJSON(),
            popup: popup.getBoundingClientRect().toJSON(),
            caretBorderTopWidth: getComputedStyle(caret).borderTopWidth,
            caretBorderBottomWidth: getComputedStyle(caret).borderBottomWidth,
            viewportHeight: window.innerHeight,
        };
    });
    expect(geometry.popup.bottom).toBeLessThanOrEqual(geometry.trigger.top - 1);
    expect(geometry.popup.top).toBeGreaterThanOrEqual(0);
    expect(geometry.popup.bottom).toBeLessThanOrEqual(geometry.viewportHeight);
    expect(geometry.caretBorderTopWidth).toBe('0px');
    expect(geometry.caretBorderBottomWidth).toBe('4px');
    await bottomGlobal.screenshot({ path: testInfo.outputPath('mobile-bottom-global-dropup.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await bottomGlobal.locator('[data-navigation-id="version"]').click();
    const versionDialog = page.getByRole('dialog', { name: '게임 정보' });
    await expect(versionDialog).toBeVisible();
    await expect(versionDialog.locator('code')).toHaveText('0123456789abcdef0123456789abcdef01234567');
    const versionGeometry = await versionDialog.evaluate((dialog) => {
        const code = dialog.querySelector('code');
        if (!code) throw new Error('game version commit is missing');
        return {
            dialog: dialog.getBoundingClientRect().toJSON(),
            code: code.getBoundingClientRect().toJSON(),
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            documentScrollWidth: document.documentElement.scrollWidth,
        };
    });
    expect(versionGeometry.dialog.width).toBeLessThanOrEqual(versionGeometry.viewportWidth - 32);
    expect(versionGeometry.code.left).toBeGreaterThanOrEqual(versionGeometry.dialog.left);
    expect(versionGeometry.code.right).toBeLessThanOrEqual(versionGeometry.dialog.right);
    expect(versionGeometry.documentScrollWidth).toBe(500);
    expect(
        Math.abs(versionGeometry.dialog.left + versionGeometry.dialog.width / 2 - versionGeometry.viewportWidth / 2)
    ).toBeLessThanOrEqual(1);
    expect(
        Math.abs(versionGeometry.dialog.top + versionGeometry.dialog.height / 2 - versionGeometry.viewportHeight / 2)
    ).toBeLessThanOrEqual(1);
    await writeFile(
        testInfo.outputPath('mobile-game-version-dialog.json'),
        `${JSON.stringify(versionGeometry, null, 2)}\n`
    );
    await versionDialog.screenshot({ path: testInfo.outputPath('mobile-game-version-dialog.png') });
    await page.screenshot({ path: testInfo.outputPath('mobile-game-version-dialog-viewport.png') });
    await persistArtifact(page, `${basePath.slice(1)}-mobile-bottom-dropup`);
});

test('mobile message content owns its full height and leaves the diplomacy action clear of the bottom bar', async ({
    page,
}, testInfo) => {
    const target = (generalId: number, generalName: string) => ({
        generalId,
        generalName,
        nationId: 1,
        nationName: '위',
        color: '#008000',
        icon: '',
    });
    const entries = (type: 'public' | 'national' | 'private' | 'diplomacy', startId: number) =>
        Array.from({ length: 12 }, (_, index) => ({
            id: startId + index,
            text: `${type} 모바일 높이 검증 메시지 ${index + 1}`,
            time: '2026-08-12 12:00:00',
            msgType: type,
            src: target(21, '보낸장수'),
            dest: type === 'public' ? null : target(7, '메뉴검증장수'),
            option: {},
        }));
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        messages: {
            ...emptyMessages(2),
            public: entries('public', 100),
            national: entries('national', 200),
            private: entries('private', 300),
            diplomacy: entries('diplomacy', 400),
        },
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 500, height: 900 });
    await waitForMain(page);

    const panel = page.locator('.mobile-message-panel');
    const diplomacyLoadOlder = panel.locator('.DiplomacyTalk .load-older');
    await expect(diplomacyLoadOlder).toBeVisible();
    const flowGeometry = await panel.evaluate((element) => {
        const repeated = document.querySelector<HTMLElement>('[data-menu-position="bottom"]');
        const privateTalk = element.querySelector<HTMLElement>('.PrivateTalk');
        const actions = element.querySelector<HTMLElement>('.DiplomacyTalk .Actions');
        if (!repeated || !privateTalk || !actions) throw new Error('mobile message flow targets are missing');
        return {
            panel: element.getBoundingClientRect().toJSON(),
            panelClientHeight: element.clientHeight,
            panelScrollHeight: element.scrollHeight,
            privateTalk: privateTalk.getBoundingClientRect().toJSON(),
            actionsColumns: getComputedStyle(actions).gridTemplateColumns,
            repeatedMenu: repeated.getBoundingClientRect().toJSON(),
        };
    });
    expect(flowGeometry.panelClientHeight).toBeGreaterThanOrEqual(flowGeometry.panelScrollHeight);
    expect(flowGeometry.repeatedMenu.top).toBeGreaterThanOrEqual(flowGeometry.panel.bottom - 0.5);
    expect(flowGeometry.repeatedMenu.top).toBeGreaterThanOrEqual(flowGeometry.privateTalk.bottom - 0.5);
    expect(flowGeometry.actionsColumns.split(' ')).toHaveLength(2);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const bottomClearance = await diplomacyLoadOlder.evaluate((button) => {
        const bottomBar = document.querySelector<HTMLElement>('.main-mobile-bottom');
        const spacer = document.querySelector<HTMLElement>('.main-mobile-bottom-spacer');
        if (!bottomBar || !spacer) throw new Error('mobile bottom clearance targets are missing');
        return {
            clearance: bottomBar.getBoundingClientRect().top - button.getBoundingClientRect().bottom,
            spacerHeight: spacer.getBoundingClientRect().height,
        };
    });
    expect(bottomClearance.clearance).toBeGreaterThanOrEqual(12);
    expect(bottomClearance.spacerHeight).toBeGreaterThanOrEqual(61);
    await page.screenshot({ path: testInfo.outputPath('mobile-diplomacy-bottom-clearance.png') });
});

test('first reserved month crosses December only after the general turn has passed', async ({ page }, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 0,
        permission: 0,
        nationLevel: 0,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        currentYear: 179,
        currentMonth: 12,
        nextTurnMonthOffset: 0,
        validMapImages: true,
        reservedTurns: [
            { index: 0, action: '휴식', args: {} },
            { index: 1, action: '휴식', args: {} },
        ],
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    await waitForMainRealtime(page);

    const map = page.locator('[data-main-target="map"] .map-viewer').first();
    const commandPanel = page.locator('[data-main-target="commands"]').first();
    const firstDate = commandPanel.locator('.date-column [data-turn-index="0"]');
    const secondDate = commandPanel.locator('.date-column [data-turn-index="1"]');

    await expect(map).toContainText('179年 12月');
    await expect(firstDate).toHaveText('179年 12月');
    await expect(secondDate).toHaveText('180年 1月');
    const before = await firstDate.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            rect: rect.toJSON(),
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
            color: style.color,
            documentScrollWidth: document.documentElement.scrollWidth,
            viewportWidth: window.innerWidth,
        };
    });
    await commandPanel.screenshot({ path: testInfo.outputPath('turn-month-before.png') });

    state.nextTurnMonthOffset = 1;
    state.contextRevision = 'BBBBBBBBBBBBBBBBBBBBBB';
    state.contextOperations = [{ op: 'replace', path: '/general/nextTurnMonthOffset', value: 1 }];
    await emitReadModelInvalidation(page, readModelInvalidation({ context: true }));

    await expect(map).toContainText('179年 12月');
    await expect(firstDate).toHaveText('180年 1月');
    await expect(secondDate).toHaveText('180年 2月');
    await firstDate.hover();
    const after = await firstDate.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            rect: rect.toJSON(),
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
            color: style.color,
            documentScrollWidth: document.documentElement.scrollWidth,
            viewportWidth: window.innerWidth,
        };
    });
    expect(after.rect.width).toBe(before.rect.width);
    expect(after.rect.height).toBe(before.rect.height);
    expect(after.rect.left).toBe(before.rect.left);
    expect(after.rect.right).toBe(before.rect.right);
    expect(after.fontSize).toBe(before.fontSize);
    expect(after.lineHeight).toBe(before.lineHeight);
    expect(after.color).toBe(before.color);
    expect(before.documentScrollWidth).toBe(before.viewportWidth);
    expect(after.documentScrollWidth).toBe(after.viewportWidth);
    await commandPanel.screenshot({ path: testInfo.outputPath('turn-month-after.png') });

    await page.setViewportSize({ width: 390, height: 844 });
    await firstDate.scrollIntoViewIfNeeded();
    await expect(firstDate).toHaveText('180年 1月');
    const mobile = await firstDate.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            rect: rect.toJSON(),
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
            documentScrollWidth: document.documentElement.scrollWidth,
        };
    });
    expect(mobile.rect.left).toBeGreaterThanOrEqual(0);
    expect(mobile.rect.right).toBeLessThanOrEqual(500);
    expect(mobile.fontSize).toBe(before.fontSize);
    expect(mobile.lineHeight).toBe(before.lineHeight);
    expect(mobile.documentScrollWidth).toBe(500);
    await commandPanel.screenshot({ path: testInfo.outputPath('turn-month-mobile.png') });
});

test('main general card uses local turn time and command clock tracks corrected server time', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 0,
        permission: 0,
        nationLevel: 0,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        generalName: 'Administrator',
        generalTurnTime: '2026-08-13T00:09:10.713Z',
        serverTime: '2026-08-13T00:07:06.250Z',
        clockMode: 'realtime',
        currentYear: 179,
        currentMonth: 8,
    };
    await installFixture(page, state);
    await page.clock.install({ time: new Date('2026-08-13T00:00:00.000Z') });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Seoul' });
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    const title = page.locator('[data-main-target="general"] .general-title').first();
    await expect(title).toContainText('Administrator');
    await expect(title).toContainText('용장');
    await expect(title).toContainText('09:09:10');
    await expect(title).not.toContainText('00:09');
    const commandClock = page.locator('[data-main-target="commands"] [data-command-current-time]').first();
    await expect(commandClock).toHaveText('09:07:06');
    await expect(commandClock).not.toHaveText('00:07');
    await page.clock.runFor(1_000);
    await expect(commandClock).toHaveText('09:07:07');
    const generalCard = page.locator('[data-main-target="general"] [data-general-basic-card]').first();
    await expect(generalCard).toContainText('수비 함(훈사80)');
    await expect(generalCard).toContainText('5 턴');
    await expect(generalCard).toContainText('7분 남음');
    await expect(generalCard).toContainText('백마대');
    await expect(generalCard).toContainText('보통 120점(3)');
    const leadershipProgress = generalCard.locator('[data-rich-tooltip="stat-leadership"]');
    await leadershipProgress.hover();
    const statTooltip = page.locator('.tippy-box[data-theme~="sammo-rich"]');
    await expect(statTooltip).toBeVisible();
    await expect(statTooltip).toContainText('통솔 성장');
    await expect(statTooltip).toContainText('5 / 20');

    const desktopGeometry = await title.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            width: rect.width,
            height: rect.height,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
            overflow: style.overflow,
        };
    });
    const desktopClockGeometry = await commandClock.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            width: rect.width,
            height: rect.height,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
            display: style.display,
            placeItems: style.placeItems,
        };
    });
    expect(desktopGeometry.width).toBeGreaterThan(0);
    expect(desktopGeometry.height).toBeGreaterThan(0);
    expect(desktopGeometry.scrollWidth - desktopGeometry.clientWidth).toBeLessThanOrEqual(0);
    expect(desktopClockGeometry.scrollWidth - desktopClockGeometry.clientWidth).toBeLessThanOrEqual(0);
    expect(desktopClockGeometry.placeItems).toBe('center');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    if (artifactRoot) {
        const target = resolve(artifactRoot);
        await mkdir(target, { recursive: true });
        await Promise.all([
            page.screenshot({ path: resolve(target, 'main-turn-time-local-desktop-1200.png'), fullPage: true }),
            writeFile(
                resolve(target, 'main-turn-time-local-desktop-1200.json'),
                `${JSON.stringify({ title: desktopGeometry, commandClock: desktopClockGeometry }, null, 2)}\n`
            ),
        ]);
    }

    await page.setViewportSize({ width: 500, height: 900 });
    const mobileTitle = page.locator('[data-main-target="general"] .general-title').first();
    await expect(mobileTitle).toContainText('09:09:10');
    const mobileCommandClock = page.locator('[data-main-target="commands"] [data-command-current-time]').first();
    await expect(mobileCommandClock).toHaveText('09:07:07');
    const mobileGeometry = {
        title: await mobileTitle.evaluate((element) => ({
            width: element.getBoundingClientRect().width,
            height: element.getBoundingClientRect().height,
            overflow: element.scrollWidth - element.clientWidth,
            fontSize: getComputedStyle(element).fontSize,
            lineHeight: getComputedStyle(element).lineHeight,
        })),
        commandClock: await mobileCommandClock.evaluate((element) => ({
            width: element.getBoundingClientRect().width,
            height: element.getBoundingClientRect().height,
            overflow: element.scrollWidth - element.clientWidth,
            fontSize: getComputedStyle(element).fontSize,
            lineHeight: getComputedStyle(element).lineHeight,
            display: getComputedStyle(element).display,
            placeItems: getComputedStyle(element).placeItems,
        })),
    };
    expect(mobileGeometry.title.overflow).toBeLessThanOrEqual(0);
    expect(mobileGeometry.commandClock.overflow).toBeLessThanOrEqual(0);
    expect(mobileGeometry.commandClock.placeItems).toBe('center');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    if (artifactRoot) {
        await Promise.all([
            page.screenshot({
                path: resolve(artifactRoot, 'main-turn-time-local-mobile-500.png'),
                fullPage: true,
            }),
            writeFile(
                resolve(artifactRoot, 'main-turn-time-local-mobile-500.json'),
                `${JSON.stringify(mobileGeometry, null, 2)}\n`
            ),
        ]);
    }

    state.clockMode = 'manual';
    state.clockRunning = false;
    state.serverTime = '2026-08-13T00:08:30.000Z';
    await page.reload();
    const frozenClock = page.locator('[data-main-target="commands"] [data-command-current-time]').first();
    await expect(frozenClock).toHaveText('09:08:30');
    await page.clock.runFor(2_000);
    await expect(frozenClock).toHaveText('09:08:30');

    state.clockMode = 'realtime';
    state.clockRunning = false;
    state.serverTime = '2026-08-13T00:10:00.000Z';
    state.serverWallTime = '2026-08-21T10:00:00.000Z';
    state.clockStartsAt = '2026-08-21T10:00:02.000Z';
    await page.reload();
    const preopenClock = page.locator('[data-main-target="commands"] [data-command-current-time]').first();
    await expect(preopenClock).toHaveText('09:10:00');
    // 시계 글자는 reload 직후 먼저 보이고 지도·기록·메시지 요청은 그 뒤에 이어진다. 네트워크가 잠잠해진 뒤에 개수를 잰다.
    await page.waitForLoadState('networkidle');
    const operationsBeforePreopenBoundary = state.operations.length;
    await page.clock.runFor(1_500);
    await expect(preopenClock).toHaveText('09:10:00');
    if (artifactRoot) {
        const preopenGeometry = await preopenClock.evaluate((element) => ({
            rect: element.getBoundingClientRect().toJSON(),
            overflow: element.scrollWidth - element.clientWidth,
            fontSize: getComputedStyle(element).fontSize,
            lineHeight: getComputedStyle(element).lineHeight,
            value: element.textContent,
        }));
        expect(preopenGeometry.overflow).toBeLessThanOrEqual(0);
        await Promise.all([
            page.screenshot({
                path: resolve(artifactRoot, 'main-preopen-clock-frozen-mobile-500.png'),
                fullPage: true,
            }),
            writeFile(
                resolve(artifactRoot, 'main-preopen-clock-frozen-mobile-500.json'),
                `${JSON.stringify(preopenGeometry, null, 2)}\n`
            ),
        ]);
    }
    await page.clock.runFor(1_500);
    await expect(preopenClock).toHaveText('09:10:01');
    expect(state.operations).toHaveLength(operationsBeforePreopenBoundary);
});

test('main header clock follows minute boundaries only while the turn engine is running', async ({
    page,
}, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 0,
        permission: 0,
        nationLevel: 0,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        serverTime: '2026-08-13T00:00:35.000Z',
        serverWallTime: '2026-08-13T00:00:00.000Z',
        clockMode: 'realtime',
        clockRunning: true,
        turnEngineRunning: true,
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.clock.install({ time: new Date('2026-08-13T00:00:00.000Z') });
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    await waitForMainRealtime(page);

    const clock = page.locator('.execution-status');
    const initialRequestCount = state.trpcRequests?.length ?? 0;
    await expect(clock).toHaveText('현재 시각: 08-13 09:00');
    await expect(clock).not.toHaveClass(/execution-status--stopped/u);

    await page.clock.runFor(25_000);
    await expect(clock).toHaveText('현재 시각: 08-13 09:01');

    // 첫 표본이 30초를 넘기 전에는 분 경계를 지나도 요청이 없다.
    expect(state.trpcRequests?.length ?? 0).toBe(initialRequestCount);
    // 73e1743a부터 30초 지난 시계 표본은 lobby.info로 다시 받으므로, 서버 응답도 ping과 같은 엔진 상태를 돌려준다.
    state.turnEngineRunning = false;
    await page.evaluate(() => {
        (window as unknown as { __emitMainRealtime: (type: string, value: unknown) => void }).__emitMainRealtime(
            'ping',
            { turnEngineRunning: false }
        );
    });
    await expect(clock).toHaveClass(/execution-status--stopped/u);
    await expect(clock).toHaveAttribute('title', '턴 엔진이 정지하여 현재 시각 보정을 멈췄습니다.');
    await expect.poll(() => clock.evaluate((element) => getComputedStyle(element).color)).toBe('rgb(255, 0, 255)');
    const stoppedDesktopGeometry = await clock.evaluate((element) => ({
        rect: element.getBoundingClientRect().toJSON(),
        overflow: element.scrollWidth - element.clientWidth,
        color: getComputedStyle(element).color,
        fontSize: getComputedStyle(element).fontSize,
        lineHeight: getComputedStyle(element).lineHeight,
    }));
    expect(stoppedDesktopGeometry.rect.width).toBeCloseTo(333.33, 0);
    expect(stoppedDesktopGeometry.rect.height).toBeGreaterThanOrEqual(36);
    expect(stoppedDesktopGeometry.overflow).toBeLessThanOrEqual(0);
    await clock.screenshot({ path: testInfo.outputPath('main-header-clock-stopped-desktop-1200.png') });
    await page.clock.runFor(81_000);
    await expect(clock).toHaveText('현재 시각: 08-13 09:01');

    state.turnEngineRunning = true;
    await page.evaluate(() => {
        (window as unknown as { __emitMainRealtime: (type: string, value: unknown) => void }).__emitMainRealtime(
            'ping',
            { turnEngineRunning: true }
        );
    });
    await expect(clock).toHaveText('현재 시각: 08-13 09:02');
    await expect(clock).not.toHaveClass(/execution-status--stopped/u);
    await page.clock.runFor(39_000);
    await expect(clock).toHaveText('현재 시각: 08-13 09:03');
    await expect.poll(() => clock.evaluate((element) => getComputedStyle(element).color)).toBe('rgb(0, 255, 255)');

    await page.setViewportSize({ width: 500, height: 900 });
    // 창 크기를 바꾼 직후에는 데스크톱 배치(명령 패널 650px)가 잠시 남으므로 모바일 배치로 바뀐 뒤에 잰다.
    await expect(page.locator('.layout-mobile')).toBeVisible();
    const freshMobileGeometry = await clock.evaluate((element) => ({
        rect: element.getBoundingClientRect().toJSON(),
        overflow: element.scrollWidth - element.clientWidth,
        color: getComputedStyle(element).color,
        fontSize: getComputedStyle(element).fontSize,
        lineHeight: getComputedStyle(element).lineHeight,
        documentScrollWidth: document.documentElement.scrollWidth,
    }));
    expect(freshMobileGeometry.rect.width).toBeCloseTo(166.67, 0);
    expect(freshMobileGeometry.overflow).toBeLessThanOrEqual(0);
    expect(freshMobileGeometry.documentScrollWidth).toBe(500);
    await Promise.all([
        clock.screenshot({ path: testInfo.outputPath('main-header-clock-fresh-mobile-500.png') }),
        writeFile(
            testInfo.outputPath('main-header-clock-geometry.json'),
            `${JSON.stringify({ stoppedDesktopGeometry, freshMobileGeometry }, null, 2)}\n`
        ),
    ]);
    // 추가 요청은 오래된 표본을 다시 받는 lobby.info뿐이고, 30초에 한 번을 넘지 않는다.
    const clockRefreshes = (state.trpcRequests ?? [])
        .slice(initialRequestCount)
        .flatMap((request) => request.operations);
    const elapsedMs = (await page.evaluate(() => Date.now())) - Date.parse('2026-08-13T00:00:00.000Z');
    expect(clockRefreshes.filter((operation) => operation !== 'lobby.info')).toEqual([]);
    expect(clockRefreshes.length).toBeLessThanOrEqual(Math.floor(elapsedMs / 30_000));
});

test('own messages stay deletable for five minutes of UTC+9 server time', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-08-13T00:10:00.000Z') });
    const self = {
        generalId: 7,
        generalName: '메뉴검증장수',
        nationId: 1,
        nationName: '위',
        color: '#008000',
        icon: '',
    };
    const state: NavigationFixture = {
        officerLevel: 1,
        permission: 0,
        nationLevel: 1,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        messages: {
            ...emptyMessages(0),
            public: [
                { id: 902, text: '방금 보낸 메시지', time: '2026-08-13 09:08:00' },
                { id: 901, text: '오래된 메시지', time: '2026-08-13 09:00:00' },
            ].map((message) => ({ ...message, msgType: 'public', src: self, dest: null, option: {} })),
        },
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    const recent = page.locator('.msg-plate[data-id="902"]:visible').first();
    const old = page.locator('.msg-plate[data-id="901"]:visible').first();
    await expect(recent.locator('.delete-message')).toBeVisible();
    await expect(old).toBeVisible();
    await expect(old.locator('.delete-message')).toHaveCount(0);
    await page.clock.runFor(4 * 60_000);
    await expect(recent.locator('.delete-message')).toHaveCount(0);
});

test('message targets keep reply behavior and use nation-color contrast in labels and select options', async ({
    page,
}) => {
    const target = (generalId: number, generalName: string, color = '#008000', nationId = 1, nationName = '위') => ({
        generalId,
        generalName,
        nationId,
        nationName,
        color,
        icon: '',
    });
    const messages = {
        ...emptyMessages(0),
        public: [
            {
                id: 103,
                text: '밝은 국가 메시지',
                time: '2026-08-12 12:01:00',
                msgType: 'public',
                src: target(23, '밝은장수', '#FFFF00', 2, '밝은국'),
                dest: null,
                option: {},
            },
            {
                id: 102,
                text: 'NPC 메시지',
                time: '2026-08-12 12:00:00',
                msgType: 'public',
                src: target(22, '순수NPC'),
                dest: null,
                option: {},
            },
            {
                id: 101,
                text: '유저 메시지',
                time: '2026-08-12 11:59:00',
                msgType: 'public',
                src: target(21, '유저장수'),
                dest: null,
                option: {},
            },
        ],
    };
    const state: NavigationFixture = {
        officerLevel: 1,
        permission: 0,
        nationLevel: 1,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        messages,
        messageContacts: {
            nation: [
                {
                    nationId: 1,
                    mailbox: 9001,
                    name: '위',
                    color: '#008000',
                    general: [[21, '유저장수', 0]],
                },
                {
                    nationId: 2,
                    mailbox: 9002,
                    name: '밝은국',
                    color: '#FFFF00',
                    general: [[23, '밝은장수', 0]],
                },
            ],
        },
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    const npcMessage = page.locator('.desktop-message-panel .msg-plate[data-id="102"]');
    const userMessage = page.locator('.desktop-message-panel .msg-plate[data-id="101"]');
    const brightMessage = page.locator('.desktop-message-panel .msg-plate[data-id="103"]');
    await expect(npcMessage.locator('.msg-header')).toContainText('순수NPC:위');
    await expect(npcMessage.locator('.msg-header')).not.toContainText('↩');
    await expect(npcMessage.getByRole('button', { name: /순수NPC/ })).toHaveCount(0);
    await expect(userMessage.getByRole('button', { name: /유저장수:위.*↩/ })).toBeVisible();
    await expect(userMessage.locator('.msg-target')).toHaveCSS('color', 'rgb(255, 255, 255)');
    const brightTarget = brightMessage.locator('.msg-target');
    await expect(brightTarget).toHaveCSS('color', 'rgb(0, 0, 0)');
    await brightTarget.hover();
    await expect(brightTarget).toHaveCSS('color', 'rgb(0, 0, 0)');
    await brightTarget.focus();
    await expect(brightTarget).toHaveCSS('color', 'rgb(0, 0, 0)');
    await brightTarget.hover();
    await page.mouse.down();
    await expect(brightTarget).toHaveCSS('color', 'rgb(0, 0, 0)');
    await page.mouse.up();
    const mailbox = page.locator('.desktop-message-panel #mailbox_list');
    await expect(mailbox.locator('optgroup[label="위"]')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(mailbox.locator('optgroup[label="밝은국"]')).toHaveCSS('color', 'rgb(0, 0, 0)');
    await expect(mailbox.locator('option[value="23"]')).toHaveCSS('color', 'rgb(0, 0, 0)');
    await userMessage.getByRole('button', { name: /유저장수:위.*↩/ }).click();
    await expect(mailbox).toHaveValue('21');
    await persistArtifact(page, `${basePath.slice(1)}-npc-reply-targets-desktop-1200`);

    await page.setViewportSize({ width: 500, height: 900 });
    const mobilePanel = page.locator('.mobile-message-panel');
    await expect(mobilePanel.locator('.msg-plate[data-id="101"] .msg-target')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(mobilePanel.locator('.msg-plate[data-id="103"] .msg-target')).toHaveCSS('color', 'rgb(0, 0, 0)');
    await expect(mobilePanel.locator('#mailbox_list optgroup[label="밝은국"]')).toHaveCSS('color', 'rgb(0, 0, 0)');
    await persistArtifact(page, `${basePath.slice(1)}-message-nation-contrast-mobile-500`);
});

test('main reserved-turn picker renders the Ref category order and raised button depth', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 1,
        permission: 0,
        nationLevel: 1,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        refCommandCategories: true,
        reservedTurns: Array.from({ length: 30 }, (_, index) => ({ index, action: '휴식', args: {} })),
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    await page.getByRole('button', { name: '1턴 명령 입력', exact: true }).click();
    const picker = page.getByTestId('command-picker');
    const categoryButtons = picker.locator('.category-btn');
    await expect(categoryButtons).toHaveText(['개인', '내정', '군사', '인사', '계략', '국가']);

    const desktopGeometry = await picker.evaluate((element) => {
        const categories = element.querySelector<HTMLElement>('.category-list');
        const categoryButton = categories?.querySelector<HTMLElement>('.category-btn');
        const commandButton = element.querySelector<HTMLElement>('.command-item');
        if (!categories || !categoryButton || !commandButton) throw new Error('command choice geometry is missing');
        const buttons = [...categories.querySelectorAll<HTMLElement>('.category-btn')];
        const categoryStyle = getComputedStyle(categoryButton);
        const commandStyle = getComputedStyle(commandButton);
        return {
            columns: getComputedStyle(categories).gridTemplateColumns,
            rows: new Set(buttons.map((button) => button.getBoundingClientRect().y)).size,
            horizontalOverflow: element.scrollWidth - element.clientWidth,
            categoryButton: {
                height: categoryButton.getBoundingClientRect().height,
                paddingTop: categoryStyle.paddingTop,
                paddingBottom: categoryStyle.paddingBottom,
            },
            commandButton: {
                height: commandButton.getBoundingClientRect().height,
                paddingTop: commandStyle.paddingTop,
                paddingBottom: commandStyle.paddingBottom,
            },
        };
    });
    expect(desktopGeometry.columns.split(' ')).toHaveLength(3);
    expect(desktopGeometry.rows).toBe(2);
    expect(desktopGeometry.horizontalOverflow).toBeLessThanOrEqual(0);
    expect(desktopGeometry.categoryButton).toEqual({ height: 35.5, paddingTop: '5.25px', paddingBottom: '5.25px' });
    expect(desktopGeometry.commandButton).toEqual(desktopGeometry.categoryButton);

    const strategyCategory = picker.getByRole('button', { name: '계략', exact: true });
    await page.mouse.move(1, 1);
    const categoryDefault = await raisedButtonState(strategyCategory);
    expect(categoryDefault).toMatchObject({
        height: 35.5,
        backgroundColor: 'rgb(23, 61, 39)',
        borderTopWidth: '0px',
        borderLeftWidth: '1px',
        borderBottomWidth: '4px',
        borderBottomColor: 'rgb(21, 55, 35)',
        borderRadius: '5.25px',
        marginTop: '0px',
        classNames: expect.arrayContaining(['legacy-button', 'legacy-button--lumen']),
    });
    await strategyCategory.hover();
    const categoryHover = await raisedButtonState(strategyCategory);
    expect(categoryHover).toMatchObject({ height: 34.5, borderBottomWidth: '3px', marginTop: '1px' });
    expect(categoryHover.top).toBe(categoryDefault.top + 1);
    expect(categoryHover.bottom).toBe(categoryDefault.bottom);
    const categoryPointerDown = await pointerDownButtonState(page, strategyCategory);
    expect(categoryPointerDown).toMatchObject({ height: 33.5, borderBottomWidth: '2px', marginTop: '2px' });
    expect(categoryPointerDown.top).toBe(categoryDefault.top + 2);
    expect(categoryPointerDown.bottom).toBe(categoryDefault.bottom);
    await page.keyboard.press('Tab');
    await strategyCategory.focus();
    await expect(strategyCategory).toBeFocused();
    await expect.poll(() => strategyCategory.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
    await strategyCategory.click();
    await expect(strategyCategory).toHaveClass(/active/);
    await expect(picker.locator('.command-item')).toHaveText(['화계']);
    await page.mouse.move(1, 1);
    const commandButton = picker.locator('.command-item').first();
    const commandDefault = await raisedButtonState(commandButton);
    expect(commandDefault).toMatchObject({
        height: 35.5,
        backgroundColor: 'rgb(48, 32, 22)',
        borderTopWidth: '0px',
        borderLeftWidth: '1px',
        borderBottomWidth: '4px',
        borderBottomColor: 'rgb(43, 29, 20)',
        borderRadius: '5.25px',
        marginTop: '0px',
        classNames: expect.arrayContaining(['legacy-button', 'legacy-button--lumen']),
    });
    await commandButton.hover();
    const commandHover = await raisedButtonState(commandButton);
    expect(commandHover).toMatchObject({ height: 34.5, borderBottomWidth: '3px', marginTop: '1px' });
    expect(commandHover.top).toBe(commandDefault.top + 1);
    expect(commandHover.bottom).toBe(commandDefault.bottom);
    const commandPointerDown = await pointerDownButtonState(page, commandButton);
    expect(commandPointerDown).toMatchObject({ height: 33.5, borderBottomWidth: '2px', marginTop: '2px' });
    expect(commandPointerDown.top).toBe(commandDefault.top + 2);
    expect(commandPointerDown.bottom).toBe(commandDefault.bottom);
    await page.keyboard.press('Tab');
    await commandButton.focus();
    await expect(commandButton).toBeFocused();
    await expect.poll(() => commandButton.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
    await persistEnlargedRaisedButtonProbe(page, strategyCategory, 'turn-selector-category');
    await persistEnlargedRaisedButtonProbe(page, commandButton, 'turn-selector-command');
    await persistArtifact(page, `${basePath.slice(1)}-main-reserved-ref-categories-desktop-1200`);

    await page.setViewportSize({ width: 500, height: 900 });
    await page.getByRole('button', { name: '1턴 명령 입력', exact: true }).click();
    const mobilePicker = page.getByTestId('command-picker');
    await expect(mobilePicker.locator('.category-btn')).toHaveText(['개인', '내정', '군사', '인사', '계략', '국가']);
    const mobileGeometry = await mobilePicker.evaluate((element) => {
        const categoryButton = element.querySelector<HTMLElement>('.category-btn');
        const commandButton = element.querySelector<HTMLElement>('.command-item');
        if (!categoryButton || !commandButton) throw new Error('mobile command choice geometry is missing');
        const categoryStyle = getComputedStyle(categoryButton);
        const commandStyle = getComputedStyle(commandButton);
        return {
            horizontalOverflow: element.scrollWidth - element.clientWidth,
            categoryButton: {
                height: categoryButton.getBoundingClientRect().height,
                paddingTop: categoryStyle.paddingTop,
                paddingBottom: categoryStyle.paddingBottom,
            },
            commandButton: {
                height: commandButton.getBoundingClientRect().height,
                paddingTop: commandStyle.paddingTop,
                paddingBottom: commandStyle.paddingBottom,
            },
        };
    });
    expect(mobileGeometry.horizontalOverflow).toBeLessThanOrEqual(0);
    expect(mobileGeometry.categoryButton).toEqual({
        height: 35.5,
        paddingTop: '5.25px',
        paddingBottom: '5.25px',
    });
    expect(mobileGeometry.commandButton).toEqual(mobileGeometry.categoryButton);
    await persistArtifact(page, `${basePath.slice(1)}-main-reserved-ref-categories-mobile-500`);
});

test('main reserved-turn picker marks currently unavailable commands like Ref', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 1,
        permission: 0,
        nationLevel: 1,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        largeCommandTable: true,
        commandBlockedCount: 1,
        reservedTurns: Array.from({ length: 30 }, (_, index) => ({ index, action: '휴식', args: {} })),
    };
    await installFixture(page, state);

    for (const viewport of [
        { name: 'desktop-1200', width: 1200, height: 900 },
        { name: 'mobile-500', width: 500, height: 900 },
    ]) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await waitForMain(page);
        await page.getByRole('button', { name: '1턴 명령 입력', exact: true }).click();

        const picker = page.getByTestId('command-picker');
        const blockedCommand = picker.getByRole('button', { name: '주민 선정과 장기 도시 개발', exact: true });
        const blockedName = blockedCommand.locator('.command-name');
        await expect(blockedCommand).toBeEnabled();
        await expect(blockedCommand).toHaveClass(/blocked/);
        await expect(blockedCommand).toHaveClass(/reservable/);
        await expect(blockedName).toHaveCSS('color', 'rgb(231, 76, 60)');
        await expect(blockedName).toHaveCSS('text-decoration-line', 'line-through');
        await expect(blockedName).toHaveCSS('text-decoration-color', 'rgb(231, 76, 60)');
        expect(await picker.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
        await picker.screenshot({ path: test.info().outputPath(`blocked-command-${viewport.name}.png`) });

        await page.getByRole('button', { name: '명령 입력 닫기', exact: true }).click();
    }
});

test('main cards and command input stay inside their Ref-sized grid slots', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 1,
        permission: 0,
        nationLevel: 1,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        largeCommandTable: true,
        reservedTurns: Array.from({ length: 30 }, (_, index) => ({
            index,
            action: index === 0 ? '휴식' : `command-${index}`,
            args: {},
        })),
        autorunLimit: 2224,
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    for (const [target, label] of [
        ['nation', '국가 정보'],
        ['general', '장수 정보'],
    ] as const) {
        const panel = page.locator(`.layout-desktop [data-main-target="${target}"]`);
        await expect(panel).toHaveAttribute('aria-label', label);
        await expect(panel.locator(':scope > .panel-header')).toHaveCount(0);
        await expect(panel.locator(':scope > .panel-body')).toBeVisible();
    }
    await expect(page.locator('.layout-desktop [data-main-target="city"] > .panel-header')).toContainText('도시 정보');

    const cityBars = page.locator('[data-main-target="city"] [role="progressbar"]');
    const statBars = page.locator('[data-stat-progress] [role="progressbar"]');
    const experienceBar = page.locator('[data-experience-progress] [role="progressbar"]');
    await expect(cityBars).toHaveCount(8);
    await expect(statBars).toHaveCount(3);
    await expect(experienceBar).toHaveCount(1);
    await expect(page.locator('[data-main-target="general"] [data-general-information-panel]')).toHaveCount(1);
    await expect(page.locator('[data-main-target="general"] [role="progressbar"]')).toHaveCount(4);
    await expect(page.locator('[data-main-target="general"] .troop-label')).toHaveText('부대');
    await expect(page.locator('[data-main-target="general"] .penalty-label')).toHaveText('벌점');
    await expect(page.locator('[data-main-target="general"] [data-general-battle-summary]')).toHaveCount(0);
    await expect(page.locator('[data-main-target="general"] [data-dex-progress]')).toHaveCount(0);

    const nationCard = page.locator('[data-main-target="nation"] [data-nation-basic-card]');
    await expect(nationCard.locator('.head')).toHaveCount(17);
    await expect(nationCard).toContainText('유가 (농상↑ 민심↑쌀수입↓)');
    await expect(nationCard).toContainText('영주군주참모ⓝ참모');
    await expect(nationCard).toContainText('총 주민150,000 / 620,500');
    await expect(nationCard).toContainText('총 병사500 / 7,000');
    await expect(nationCard).toContainText('지급률100%');
    await expect(nationCard).toContainText('전략2턴');
    await expect(nationCard).toContainText('임관허가');
    await expect(nationCard).toContainText('전쟁금지');
    expect(await nationCard.evaluate((element) => element.getBoundingClientRect().height)).toBe(193);
    const nationRowHeights = await nationCard
        .locator('.nation-grid')
        .evaluate((element) => [...element.children].map((child) => child.getBoundingClientRect().height));
    expect(Math.max(...nationRowHeights) - Math.min(...nationRowHeights)).toBeLessThanOrEqual(0.01);
    const strategicCell = nationCard.locator('.strategic');
    const strategicTooltip = strategicCell.getByRole('tooltip');
    await expect(strategicCell).toHaveCSS('text-decoration-line', 'none');
    await expect(strategicTooltip).toBeHidden();
    await strategicCell.hover();
    await expect(strategicTooltip).toBeVisible();
    await expect(strategicTooltip).toContainText('수몰: 2턴 뒤(190년 5월부터)');
    await strategicCell.focus();
    await expect(strategicCell).toBeFocused();
    await expect(strategicTooltip).toBeVisible();

    expect(await cityBars.first().evaluate((element) => element.getBoundingClientRect().height)).toBe(9);
    expect(await statBars.first().evaluate((element) => element.getBoundingClientRect().height)).toBe(12);
    expect(await experienceBar.evaluate((element) => element.getBoundingClientRect().height)).toBe(12);
    const texture = await cityBars.first().evaluate((element) => getComputedStyle(element).backgroundImage);
    const fillTexture = await cityBars
        .first()
        .locator('.legacy-progress__fill')
        .evaluate((element) => getComputedStyle(element).backgroundImage);
    expect(texture).toContain('/game/pr5.gif');
    expect(fillTexture).toContain('/game/pb5.gif');

    const desktopGeometry = await page.evaluate(() => {
        const box = (element: Element) => {
            const rect = element.getBoundingClientRect();
            return {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
                right: rect.right,
                bottom: rect.bottom,
            };
        };
        const target = (name: string) => {
            const panel = document.querySelector<HTMLElement>(`[data-main-target="${name}"]`);
            if (!panel) throw new Error(`${name} panel missing`);
            return panel;
        };
        const general = target('general');
        const nation = target('nation');
        const city = target('city');
        const commands = target('commands');
        const generalBody = general.querySelector<HTMLElement>('.general-body');
        const editor = commands.querySelector<HTMLElement>('.reserved-command-editor');
        const controlPad = commands.querySelector<HTMLElement>('.control-pad');
        const bottomActions = commands.querySelector<HTMLElement>('.bottom-actions');
        if (!generalBody || !editor || !controlPad || !bottomActions) throw new Error('main layout probe missing');
        const visibleControlBoxes = [...controlPad.children]
            .filter((element) => getComputedStyle(element).display !== 'none')
            .map(box);
        const bottomActionBoxes = [...bottomActions.children].map(box);
        return {
            general: box(general),
            generalBody: box(generalBody),
            nation: box(nation),
            city: box(city),
            commands: box(commands),
            editor: box(editor),
            controlPad: box(controlPad),
            controlColumns: getComputedStyle(controlPad).gridTemplateColumns,
            visibleControlBoxes,
            bottomActionBoxes,
            commandHorizontalOverflow: commands.scrollWidth - commands.clientWidth,
            commandVerticalOverflow: commands.scrollHeight - commands.clientHeight,
        };
    });
    expect(desktopGeometry.general.y).toBe(desktopGeometry.nation.y);
    expect(desktopGeometry.general.bottom).toBe(desktopGeometry.nation.bottom);
    expect(desktopGeometry.commands.bottom).toBe(desktopGeometry.city.bottom);
    expect(desktopGeometry.generalBody.bottom).toBeLessThanOrEqual(desktopGeometry.general.bottom);
    expect(desktopGeometry.editor.right).toBeLessThanOrEqual(desktopGeometry.commands.right);
    expect(desktopGeometry.commandHorizontalOverflow).toBeLessThanOrEqual(0);
    expect(desktopGeometry.commandVerticalOverflow).toBeLessThanOrEqual(0);
    expect(desktopGeometry.controlColumns.split(' ')).toHaveLength(3);
    expect(desktopGeometry.visibleControlBoxes).toHaveLength(3);
    expect(new Set(desktopGeometry.visibleControlBoxes.map(({ y }) => y)).size).toBe(1);
    expect(desktopGeometry.bottomActionBoxes).toHaveLength(3);
    expect(new Set(desktopGeometry.bottomActionBoxes.map(({ y }) => y)).size).toBe(1);
    await expect(page.locator('[data-main-target="commands"] .edit-column button')).toHaveCount(15);
    const autonomousRest = page.locator('[data-main-target="commands"] .action-column > div').first();
    await expect(autonomousRest).toContainText('휴식(자율 행동)');
    expect(await autonomousRest.evaluate((element) => getComputedStyle(element).color)).toBe('rgb(170, 255, 255)');

    const tenthTurnButton = page.getByRole('button', { name: '10턴 명령 입력' });
    await tenthTurnButton.click();
    const quickPicker = page.getByTestId('command-picker');
    await expect(quickPicker).toBeVisible();
    await tenthTurnButton.click();
    await expect(quickPicker).toBeHidden();
    await tenthTurnButton.click();
    await expect(quickPicker).toBeVisible();
    const quickPickerAlignment = await quickPicker.evaluate((element) => {
        const row = element
            .closest('.reserved-command-editor')
            ?.querySelector<HTMLElement>('.action-column > div:nth-child(10)');
        if (!row) throw new Error('10th command row missing');
        return {
            pickerTop: element.getBoundingClientRect().top,
            rowTop: row.getBoundingClientRect().top,
        };
    });
    expect(quickPickerAlignment.pickerTop - quickPickerAlignment.rowTop).toBeCloseTo(30, 0);
    await quickPicker.getByRole('button', { name: '명령 입력 닫기' }).click();

    const modeButton = page.locator('[data-main-target="commands"] .control-pad').getByRole('button', {
        name: '고급 모드',
    });
    await modeButton.hover();
    await modeButton.focus();
    await expect(modeButton).toBeFocused();
    await modeButton.click();
    const advancedControlGeometry = await page
        .locator('[data-main-target="commands"] .reserved-command-editor')
        .evaluate((editor) => {
            const range = editor.querySelector<HTMLElement>('.range-menu');
            const recent = [...editor.querySelectorAll<HTMLElement>('.control-pad summary')].find((element) =>
                element.textContent?.includes('최근 실행')
            );
            const advanced = editor.querySelector<HTMLElement>('.advanced-actions');
            const queue = editor.querySelector<HTMLElement>('.queue-grid');
            if (!range || !recent || !advanced || !queue) throw new Error('advanced command controls missing');
            return {
                rangeTop: range.getBoundingClientRect().top,
                recentTop: recent.getBoundingClientRect().top,
                advancedTop: advanced.getBoundingClientRect().top,
                advancedBottom: advanced.getBoundingClientRect().bottom,
                queueTop: queue.getBoundingClientRect().top,
            };
        });
    expect(advancedControlGeometry.rangeTop).toBe(advancedControlGeometry.recentTop);
    expect(advancedControlGeometry.advancedTop).toBeGreaterThan(advancedControlGeometry.rangeTop);
    expect(advancedControlGeometry.advancedBottom).toBeLessThanOrEqual(advancedControlGeometry.queueTop);
    const rangeMenu = page.locator('[data-main-target="commands"] .range-menu');
    await rangeMenu.locator('summary').click();
    const rangeDividers = rangeMenu.locator('.menu-divider');
    await expect(rangeDividers).toHaveCount(1);
    await expect(rangeDividers.first()).toBeVisible();
    expect(await rangeDividers.first().evaluate((element) => getComputedStyle(element).borderTop)).toBe(
        '1px solid rgb(68, 68, 68)'
    );
    await persistArtifact(page, `${basePath.slice(1)}-command-range-divider-desktop-1200`);
    await rangeMenu.evaluate((element) => ((element as HTMLDetailsElement).open = false));
    await expect(rangeMenu).not.toHaveAttribute('open', '');

    const selectedMenu = page.locator('[data-main-target="commands"] .selected-menu');
    await selectedMenu.locator('summary').click();
    const selectedMenuDividers = selectedMenu.locator('.menu-divider');
    await expect(selectedMenuDividers).toHaveCount(3);
    await expect(selectedMenuDividers.first()).toBeVisible();
    expect(await selectedMenuDividers.first().evaluate((element) => getComputedStyle(element).borderTop)).toBe(
        '1px solid rgb(68, 68, 68)'
    );
    await persistArtifact(page, `${basePath.slice(1)}-command-selected-dividers-desktop-1200`);
    await selectedMenu.evaluate((element) => ((element as HTMLDetailsElement).open = false));
    await expect(selectedMenu).not.toHaveAttribute('open', '');

    const selectCommand = page.locator('[data-main-target="commands"] .select-command');
    await expect(selectCommand).toHaveClass(/legacy-button--info/u);
    await page.mouse.move(1, 1);
    const measureSelectCommand = () =>
        selectCommand.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return {
                top: rect.top,
                bottom: rect.bottom,
                height: rect.height,
                marginTop: style.marginTop,
                borderBottomWidth: style.borderBottomWidth,
                borderRadius: style.borderRadius,
                backgroundColor: style.backgroundColor,
            };
        });
    const selectDefault = await measureSelectCommand();
    expect(selectDefault).toMatchObject({
        height: 34,
        marginTop: '0px',
        borderBottomWidth: '4px',
        borderRadius: '5.25px',
        backgroundColor: 'rgb(52, 152, 219)',
    });
    await selectCommand.hover();
    const selectHover = await measureSelectCommand();
    expect(selectHover).toMatchObject({ height: 33, marginTop: '1px', borderBottomWidth: '3px' });
    expect(selectHover.bottom).toBeCloseTo(selectDefault.bottom, 2);
    const selectBox = await selectCommand.boundingBox();
    if (!selectBox) throw new Error('select command control is not measurable');
    await page.mouse.move(selectBox.x + selectBox.width / 2, selectBox.y + selectBox.height / 2);
    await page.mouse.down();
    const selectActive = await measureSelectCommand();
    expect(selectActive).toMatchObject({ height: 32, marginTop: '2px', borderBottomWidth: '2px' });
    expect(selectActive.bottom).toBeCloseTo(selectDefault.bottom, 2);
    await page.mouse.up();
    const picker = page.getByTestId('command-picker');
    await expect(picker).toBeVisible();
    // The trigger can end up directly above a newly opened category button.
    // Measure the default grid after leaving the intentional Lumen hover state.
    await page.mouse.move(1, 1);
    const pickerGeometry = await picker.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const editor = element.closest('.reserved-command-editor')?.getBoundingClientRect();
        const categories = element.querySelector<HTMLElement>('.category-list');
        if (!editor || !categories) throw new Error('command picker geometry missing');
        return {
            left: rect.left,
            right: rect.right,
            editorLeft: editor.left,
            editorRight: editor.right,
            categoryColumns: getComputedStyle(categories).gridTemplateColumns,
            categoryBoxes: [...categories.children].map((child) => {
                const childRect = child.getBoundingClientRect();
                return { x: childRect.x, y: childRect.y, width: childRect.width, height: childRect.height };
            }),
            horizontalOverflow: element.scrollWidth - element.clientWidth,
        };
    });
    expect(pickerGeometry.left).toBeGreaterThanOrEqual(pickerGeometry.editorLeft);
    expect(pickerGeometry.right).toBeLessThanOrEqual(pickerGeometry.editorRight);
    expect(pickerGeometry.categoryColumns.split(' ')).toHaveLength(3);
    expect(pickerGeometry.categoryBoxes).toHaveLength(3);
    expect(new Set(pickerGeometry.categoryBoxes.map(({ y }) => y)).size).toBe(1);
    expect(pickerGeometry.horizontalOverflow).toBeLessThanOrEqual(0);
    await picker.getByRole('button', { name: '명령 입력 닫기' }).click();

    await page.locator('[data-main-target="commands"] .control-pad').getByRole('button', { name: '일반 모드' }).click();
    const collapsedPanelHeight = await page
        .locator('[data-main-target="commands"]')
        .evaluate((element) => element.getBoundingClientRect().height);
    await page.locator('[data-main-target="commands"] .bottom-actions').getByRole('button', { name: '펼치기' }).click();
    await expect(page.locator('[data-main-target="commands"] .edit-column button')).toHaveCount(30);
    const expandedDesktopGeometry = await page.locator('.layout-desktop').evaluate((layout) => {
        const commands = layout.querySelector<HTMLElement>('[data-main-target="commands"]');
        const city = layout.querySelector<HTMLElement>('[data-main-target="city"]');
        const nation = layout.querySelector<HTMLElement>('[data-main-target="nation"]');
        if (!commands || !city || !nation) throw new Error('expanded desktop panels missing');
        return {
            commandHeight: commands.getBoundingClientRect().height,
            commandBottom: commands.getBoundingClientRect().bottom,
            cityBottom: city.getBoundingClientRect().bottom,
            nationTop: nation.getBoundingClientRect().top,
            verticalOverflow: commands.scrollHeight - commands.clientHeight,
            overflowY: getComputedStyle(commands).overflowY,
        };
    });
    expect(expandedDesktopGeometry.commandHeight).toBeGreaterThan(collapsedPanelHeight);
    expect(expandedDesktopGeometry.verticalOverflow).toBeLessThanOrEqual(0);
    expect(expandedDesktopGeometry.overflowY).toBe('visible');
    expect(expandedDesktopGeometry.cityBottom).toBe(expandedDesktopGeometry.commandBottom);
    expect(expandedDesktopGeometry.nationTop).toBeGreaterThanOrEqual(expandedDesktopGeometry.commandBottom);

    const captureProgress = async (name: string) => {
        if (!artifactRoot) return;
        await mkdir(artifactRoot, { recursive: true });
        const measurement = await page.locator('.legacy-progress').evaluateAll((elements) =>
            elements.map((element) => {
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                const fill = element.querySelector<HTMLElement>('.legacy-progress__fill');
                return {
                    label: element.getAttribute('aria-label'),
                    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                    borderTop: style.borderTop,
                    borderBottom: style.borderBottom,
                    backgroundImage: style.backgroundImage,
                    fillWidth: fill?.getBoundingClientRect().width ?? 0,
                    fillBackgroundImage: fill ? getComputedStyle(fill).backgroundImage : '',
                };
            })
        );
        const layout = await page.evaluate(() => {
            const describe = (selector: string) => {
                const element = document.querySelector<HTMLElement>(selector);
                if (!element) return null;
                const rect = element.getBoundingClientRect();
                return {
                    rect: {
                        x: rect.x,
                        y: rect.y,
                        width: rect.width,
                        height: rect.height,
                        right: rect.right,
                        bottom: rect.bottom,
                    },
                    clientWidth: element.clientWidth,
                    clientHeight: element.clientHeight,
                    scrollWidth: element.scrollWidth,
                    scrollHeight: element.scrollHeight,
                    overflowX: getComputedStyle(element).overflowX,
                    overflowY: getComputedStyle(element).overflowY,
                    boxSizing: getComputedStyle(element).boxSizing,
                    cssWidth: getComputedStyle(element).width,
                    minWidth: getComputedStyle(element).minWidth,
                    paddingInline: getComputedStyle(element).paddingInline,
                    borderInline: `${getComputedStyle(element).borderLeftWidth} ${getComputedStyle(element).borderRightWidth}`,
                };
            };
            return {
                viewport: { width: innerWidth, height: innerHeight },
                documentWidth: document.documentElement.scrollWidth,
                roots: {
                    html: describe('html'),
                    body: describe('body'),
                    app: describe('#app'),
                    main: describe('main.main-page'),
                },
                overflowingElements: [...document.body.querySelectorAll<HTMLElement>('*')]
                    .map((element) => {
                        const rect = element.getBoundingClientRect();
                        return {
                            tag: element.tagName.toLowerCase(),
                            className: element.className,
                            testId: element.dataset.testid ?? null,
                            left: rect.left,
                            right: rect.right,
                            width: rect.width,
                        };
                    })
                    .filter(({ left, right }) => left < 0 || right > innerWidth)
                    .slice(0, 20),
                city: describe('[data-main-target="city"]'),
                nation: describe('[data-main-target="nation"]'),
                general: describe('[data-main-target="general"]'),
                commands: describe('[data-main-target="commands"]'),
                commandEditor: describe('[data-main-target="commands"] .reserved-command-editor'),
                commandPicker: describe('[data-testid="command-picker"]'),
            };
        });
        await Promise.all([
            page.screenshot({ path: resolve(artifactRoot, `progress-bars-${name}.png`), fullPage: true }),
            writeFile(
                resolve(artifactRoot, `progress-bars-${name}.json`),
                `${JSON.stringify({ layout, progress: measurement }, null, 2)}\n`
            ),
        ]);
    };
    await captureProgress('desktop-1200');

    await page.setViewportSize({ width: 500, height: 900 });
    await expect(page.locator('.layout-mobile')).toBeVisible();
    for (const [target, label] of [
        ['nation', '국가 정보'],
        ['general', '장수 정보'],
    ] as const) {
        const panel = page.locator(`.layout-mobile [data-main-target="${target}"]`);
        await expect(panel).toHaveAttribute('aria-label', label);
        await expect(panel.locator(':scope > .panel-header')).toHaveCount(0);
        await expect(panel.locator(':scope > .panel-body')).toBeVisible();
    }
    await expect(page.locator('.layout-mobile [data-main-target="city"] > .panel-header')).toContainText('도시 정보');
    await page.locator('[data-main-target="commands"] .bottom-actions').getByRole('button', { name: '펼치기' }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(500);
    await expect(page.locator('[data-main-target="city"] [role="progressbar"]')).toHaveCount(8);
    await expect(page.locator('[data-main-target="general"] [role="progressbar"]')).toHaveCount(4);
    await expect(page.locator('[data-main-target="general"] .troop-label')).toHaveText('부대');
    await expect(page.locator('[data-main-target="general"] .penalty-label')).toHaveText('벌점');
    await expect(page.locator('[data-main-target="general"] [data-general-battle-summary]')).toHaveCount(0);
    await expect(page.locator('[data-main-target="general"] [data-dex-progress]')).toHaveCount(0);
    const mobileNationCard = page.locator('[data-main-target="nation"] [data-nation-basic-card]');
    expect(await mobileNationCard.evaluate((element) => element.getBoundingClientRect().height)).toBe(193);
    expect(await mobileNationCard.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(
        0
    );
    expect(
        await page
            .locator('[data-main-target="city"] [role="progressbar"]')
            .first()
            .evaluate((element) => element.getBoundingClientRect().height)
    ).toBe(9);
    const mobileGeometry = await page.locator('[data-main-target="commands"]').evaluate((commands) => {
        const editor = commands.querySelector<HTMLElement>('.reserved-command-editor');
        const controls = commands.querySelector<HTMLElement>('.control-pad');
        if (!editor || !controls) throw new Error('mobile command layout probe missing');
        const panelRect = commands.getBoundingClientRect();
        const editorRect = editor.getBoundingClientRect();
        const controlBoxes = [...controls.children]
            .filter((element) => getComputedStyle(element).display !== 'none')
            .map((element) => {
                const rect = element.getBoundingClientRect();
                return { y: rect.y, width: rect.width };
            });
        return {
            panelWidth: panelRect.width,
            panelHeight: panelRect.height,
            editorLeft: editorRect.left,
            editorRight: editorRect.right,
            panelLeft: panelRect.left,
            panelRight: panelRect.right,
            horizontalOverflow: commands.scrollWidth - commands.clientWidth,
            verticalOverflow: commands.scrollHeight - commands.clientHeight,
            controlColumns: getComputedStyle(controls).gridTemplateColumns,
            controlBoxes,
        };
    });
    expect(mobileGeometry.panelHeight).toBeGreaterThan(645);
    expect(mobileGeometry.editorLeft).toBeGreaterThanOrEqual(mobileGeometry.panelLeft);
    expect(mobileGeometry.editorRight).toBeLessThanOrEqual(mobileGeometry.panelRight);
    expect(mobileGeometry.horizontalOverflow).toBeLessThanOrEqual(0);
    expect(mobileGeometry.verticalOverflow).toBeLessThanOrEqual(0);
    expect(mobileGeometry.controlColumns.split(' ')).toHaveLength(3);
    expect(mobileGeometry.controlBoxes).toHaveLength(3);
    expect(new Set(mobileGeometry.controlBoxes.map(({ y }) => y)).size).toBe(1);
    await expect(page.locator('[data-main-target="commands"] .edit-column button')).toHaveCount(30);
    const mobileTurnButton = page.getByRole('button', { name: '10턴 명령 입력' });
    await mobileTurnButton.click();
    await expect(page.getByTestId('command-picker')).toBeVisible();
    await mobileTurnButton.click();
    await expect(page.getByTestId('command-picker')).toBeHidden();
    await captureProgress('mobile-500');
});

test('main layout and map use the same mobile/desktop boundary', async ({ page }, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 6,
        npcMode: 1,
        scenarioTitle: '모바일 검증 시나리오',
        lastExecuted: null,
        latestVote: null,
        generalMeCalls: 0,
        operations: [],
        validMapImages: true,
    };
    await installFixture(page, state);
    const geometryByViewport: Record<string, unknown> = {};
    await page.setViewportSize({ width: 1023, height: 900 });
    await waitForMain(page);
    const inspectMapGeometry = (layout: 'desktop' | 'mobile') =>
        page.locator(`.layout-${layout} [data-main-target="map"] .map-area`).evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const background = element.querySelector<HTMLElement>('.map-background-image')?.getBoundingClientRect();
            const road = element.querySelector<HTMLElement>('.map-bgroad')?.getBoundingClientRect();
            const city = element.querySelector<HTMLElement>('.city-base');
            return {
                width: rect.width,
                height: rect.height,
                backgroundWidth: background?.width ?? 0,
                backgroundHeight: background?.height ?? 0,
                roadWidth: road?.width ?? 0,
                roadHeight: road?.height ?? 0,
                cityLeft: city ? Number.parseFloat(city.style.left) : 0,
                cityTop: city ? Number.parseFloat(city.style.top) : 0,
            };
        });
    let expectedCityPositionRatio: { left: number; top: number } | null = null;

    for (const viewportWidth of [1023, 1000, 960, 940]) {
        await page.setViewportSize({ width: viewportWidth, height: 900 });
        await expect(page.locator('.layout-desktop')).toBeVisible();
        await expect
            .poll(async () => {
                const geometry = await inspectMapGeometry('desktop');
                return {
                    mapRatioMatches: Math.abs(geometry.width / geometry.height - 7 / 5) < 0.0001,
                    backgroundMatches:
                        Math.abs(geometry.backgroundWidth - geometry.width) < 0.01 &&
                        Math.abs(geometry.backgroundHeight - geometry.height) < 0.01,
                    roadMatches:
                        Math.abs(geometry.roadWidth - geometry.width) < 0.01 &&
                        Math.abs(geometry.roadHeight - geometry.height) < 0.01,
                };
            })
            .toEqual({ mapRatioMatches: true, backgroundMatches: true, roadMatches: true });
        const measured = await inspectMapGeometry('desktop');
        expect(measured.width).toBeGreaterThan(500);
        expect(measured.width).toBeLessThanOrEqual(700);
        expect(measured.width / measured.height).toBeCloseTo(7 / 5, 4);
        expect(measured.backgroundWidth).toBeCloseTo(measured.width, 4);
        expect(measured.backgroundHeight).toBeCloseTo(measured.height, 4);
        expect(measured.roadWidth).toBeCloseTo(measured.width, 4);
        expect(measured.roadHeight).toBeCloseTo(measured.height, 4);
        const cityPositionRatio = {
            left: measured.cityLeft / measured.width,
            top: measured.cityTop / measured.height,
        };
        if (expectedCityPositionRatio) {
            expect(cityPositionRatio.left).toBeCloseTo(expectedCityPositionRatio.left, 4);
            expect(cityPositionRatio.top).toBeCloseTo(expectedCityPositionRatio.top, 4);
        } else {
            expectedCityPositionRatio = cityPositionRatio;
        }
        geometryByViewport[String(viewportWidth)] = measured;
        if (viewportWidth === 940 || viewportWidth === 1000) {
            await page.screenshot({
                path: testInfo.outputPath(`screen-mode-desktop-${viewportWidth}.png`),
                fullPage: true,
            });
        }
    }

    await page.setViewportSize({ width: 939, height: 900 });
    await expect(page.locator('.layout-mobile')).toBeVisible();
    await expect(page.locator('.layout-mobile [data-main-target="map"] .map-area')).toBeVisible();
    const mobileGeometry = await inspectMapGeometry('mobile');
    expect(mobileGeometry.width).toBe(500);
    expect(mobileGeometry.width / mobileGeometry.height).toBeCloseTo(7 / 5, 4);
    expect(mobileGeometry.backgroundWidth).toBeCloseTo(mobileGeometry.width, 4);
    expect(mobileGeometry.backgroundHeight).toBeCloseTo(mobileGeometry.height, 4);
    expect(mobileGeometry.cityLeft / mobileGeometry.width).toBeCloseTo(expectedCityPositionRatio?.left ?? 0, 4);
    expect(mobileGeometry.cityTop / mobileGeometry.height).toBeCloseTo(expectedCityPositionRatio?.top ?? 0, 4);
    geometryByViewport['939'] = mobileGeometry;
    await writeFile(
        testInfo.outputPath('screen-mode-map-aspect-ratio.json'),
        `${JSON.stringify(geometryByViewport, null, 2)}\n`
    );
    await page.screenshot({ path: testInfo.outputPath('screen-mode-mobile-939.png'), fullPage: true });
});

test('main map year exposes the Ref restriction and technology limit on desktop and mobile', async ({
    page,
}, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 6,
        npcMode: 1,
        currentYear: 181,
        currentMonth: 1,
        uniqueItemLimit: { count: 1, until: { year: 182, month: 12 } },
        generalMeCalls: 0,
        operations: [],
        validMapImages: true,
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    const assertTitleTooltip = async (layout: 'desktop' | 'mobile') => {
        const mapPanel = page.locator(`.layout-${layout} [data-main-target="map"]`);
        const title = mapPanel.locator('.map-title');
        const tooltip = mapPanel.getByRole('tooltip');
        await expect(title).toHaveText(/181年 1月/u);
        await expect(title).toHaveCSS('color', 'rgb(255, 165, 0)');
        await expect(title).toHaveAttribute('tabindex', '0');
        await expect(tooltip).toBeHidden();
        await title.hover();
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toHaveText(
            '초반제한 기간 : 1년 12개월 (183년)기술등급 제한 : 1등급 (185년 해제)보유 유니크 한도: 182년 12월까지 1개'
        );
        const geometry = await mapPanel.evaluate((panel) => {
            const panelRect = panel.getBoundingClientRect();
            const titleRect = panel.querySelector('.map-title')?.getBoundingClientRect();
            const tooltipRect = panel.querySelector('.map-title-tooltip')?.getBoundingClientRect();
            const titleStyle = titleRect ? getComputedStyle(panel.querySelector('.map-title')!) : null;
            return {
                panelOverflow: getComputedStyle(panel).overflow,
                title: titleRect ? { top: titleRect.top, width: titleRect.width, height: titleRect.height } : null,
                tooltip: tooltipRect
                    ? { top: tooltipRect.top, bottom: tooltipRect.bottom, width: tooltipRect.width }
                    : null,
                textDecorationLine: titleStyle?.textDecorationLine ?? null,
                viewportWidth: document.documentElement.scrollWidth,
                panelLeft: panelRect.left,
                panelRight: panelRect.right,
            };
        });
        expect(geometry.panelOverflow).toBe('visible');
        expect(geometry.title?.width).toBe(160);
        expect(geometry.title?.height).toBe(20);
        expect(geometry.tooltip?.width).toBe(220);
        expect(geometry.tooltip?.bottom).toBeLessThanOrEqual(geometry.title?.top ?? 0);
        expect(geometry.textDecorationLine).toBe('none');
        return geometry;
    };

    await page.evaluate(async () => {
        await document.fonts.ready;
    });
    const desktopGeometry = await assertTitleTooltip('desktop');
    await testInfo.attach('main-map-year-tooltip-desktop.png', {
        body: await page.screenshot({ fullPage: false }),
        contentType: 'image/png',
    });

    await page.setViewportSize({ width: 500, height: 900 });
    await expect(page.locator('.layout-mobile')).toBeVisible();
    const mobileGeometry = await assertTitleTooltip('mobile');
    expect(mobileGeometry.viewportWidth).toBe(500);
    await page.locator('.layout-mobile [data-main-target="map"] .map-title').focus();
    await expect(page.locator('.layout-mobile [data-main-target="map"] .map-title-tooltip')).toBeVisible();
    await testInfo.attach('main-map-year-tooltip-mobile.png', {
        body: await page.screenshot({ fullPage: false }),
        contentType: 'image/png',
    });
    await testInfo.attach('main-map-year-tooltip-dom.html', {
        body: Buffer.from(await page.locator('.layout-mobile [data-main-target="map"]').evaluate((el) => el.outerHTML)),
        contentType: 'text/html',
    });
    await testInfo.attach('main-map-year-tooltip-geometry.json', {
        body: Buffer.from(`${JSON.stringify({ desktop: desktopGeometry, mobile: mobileGeometry }, null, 2)}\n`),
        contentType: 'application/json',
    });
    state.currentYear = 183;
    state.uniqueItemLimit = { count: 2, until: { year: 189, month: 12 } };
    await waitForMain(page);
    const mobileMap = page.locator('.layout-mobile [data-main-target="map"]');
    await mobileMap.locator('.map-title').focus();
    await expect(mobileMap.getByRole('tooltip')).toContainText('보유 유니크 한도: 189년 12월까지 2개');
    state.currentYear = 200;
    state.uniqueItemLimit = { count: 4, until: null };
    await waitForMain(page);
    await mobileMap.locator('.map-title').focus();
    await expect(mobileMap.getByRole('tooltip')).toContainText('보유 유니크 한도: 4개 (최종)');
    state.uniqueItemLimit = undefined;
    await waitForMain(page);
    await mobileMap.locator('.map-title').focus();
    await expect(mobileMap.getByRole('tooltip')).not.toContainText('보유 유니크 한도');
});

test('the 939/940 boundary switches to the Ref-style 500px single document', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 6,
        npcMode: 1,
        scenarioTitle: '모바일 검증 시나리오',
        lastExecuted: null,
        latestVote: null,
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 940, height: 900 });
    await waitForMain(page);
    expect(await gridColumnCount(page, '.main-global-menu')).toBe(8);
    expect(await gridColumnCount(page, '.main-nation-menu')).toBe(10);
    await expect(page.locator('.main-mobile-bottom')).toBeHidden();
    await expect(page.locator('.layout-desktop')).toBeVisible();

    await page.setViewportSize({ width: 939, height: 900 });
    await expect(page.locator('.layout-mobile')).toBeVisible();
    expect(await gridColumnCount(page, '.main-global-menu')).toBe(4);
    expect(await gridColumnCount(page, '.main-nation-menu')).toBe(5);
    await expect(page.locator('.main-mobile-bottom')).toBeVisible();

    await page.setViewportSize({ width: 500, height: 900 });
    await expect(page.getByRole('heading', { name: '모바일 검증 시나리오 체섭 101기', exact: true })).toHaveCount(1);
    await expect(page.locator('.game-shell__subtitle')).toHaveCount(0);
    await expect(page.locator('.legacy-game-info')).toContainText('현재: 185년 1월');
    await expect(page.locator('.legacy-game-info')).toContainText('턴: 10분');
    await expect(page.locator('.legacy-game-info')).not.toContainText('최근 턴:');
    await expect(page.locator('.execution-status')).toHaveText('현재 시각: 08-13 09:00');
    await expect(page.locator('.tournament-status')).toHaveText('토너먼트: 베팅 진행중');
    await expect(page.locator('.vote-status')).toHaveText('설문: 진행 중인 설문 없음');
    const activityGeometry = await page.locator('.activity-status').evaluate((element) => {
        const main = element.closest<HTMLElement>('.main-page');
        const header = main?.querySelector<HTMLElement>('.game-shell__header');
        const execution = element.querySelector<HTMLElement>('.execution-status');
        const tournament = element.querySelector<HTMLElement>('.tournament-status');
        const survey = element.querySelector<HTMLElement>('.vote-status');
        if (!header || !execution || !tournament || !survey) {
            throw new Error('mobile header or activity status is incomplete');
        }
        const headerRect = header.getBoundingClientRect();
        return {
            headerHeight: headerRect.height,
            headerLeft: headerRect.left,
            headerRight: headerRect.right,
            headerActionCount: header.querySelectorAll('button').length,
            width: element.getBoundingClientRect().width,
            executionWidth: execution.getBoundingClientRect().width,
            tournamentWidth: tournament.getBoundingClientRect().width,
            surveyWidth: survey.getBoundingClientRect().width,
            columns: getComputedStyle(element).gridTemplateColumns,
        };
    });
    expect(activityGeometry.headerHeight).toBeGreaterThan(40);
    expect(activityGeometry.headerHeight).toBeLessThan(70);
    expect(activityGeometry.headerActionCount).toBe(0);
    expect(activityGeometry.width).toBe(500);
    expect(activityGeometry.executionWidth).toBeCloseTo(166.67, 0);
    expect(activityGeometry.tournamentWidth).toBeCloseTo(166.67, 0);
    expect(activityGeometry.surveyWidth).toBeCloseTo(166.67, 0);
    expect(activityGeometry.columns.split(' ')).toHaveLength(3);
    await expect
        .poll(() =>
            page
                .locator('.main-global-menu')
                .first()
                .locator('[data-navigation-id="nation-betting"]')
                .evaluate((element) => getComputedStyle(element).backgroundColor)
        )
        .toBe('rgb(0, 88, 44)');
    const documentGeometry = await page.locator('.main-page').evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return {
            x: rect.x,
            width: rect.width,
            height: rect.height,
            scrollWidth: document.documentElement.scrollWidth,
        };
    });
    expect(documentGeometry).toMatchObject({
        x: 0,
        width: 500,
        scrollWidth: 500,
    });
    expect(documentGeometry.height).toBeGreaterThan(900);
    for (const selector of [
        '[data-main-target="commands"]',
        '[data-main-target="general"]',
        '[data-main-target="map"]',
        '[data-main-target="world-history"]',
        '.mobile-message-panel',
    ]) {
        await expect(page.locator(selector)).toBeVisible();
    }
    const defaultOrder = [
        'commands',
        'nation-menu',
        'nation',
        'general',
        'city',
        'map',
        'records',
        'global-menu',
        'messages',
    ];
    const customOrder = [
        'messages',
        'map',
        'commands',
        'nation-menu',
        'nation',
        'general',
        'city',
        'records',
        'global-menu',
    ];
    const reverseOrder = [...defaultOrder].reverse();
    const mobilePanelAudits = {
        default: await expectMobilePanelVisualOrder(page, defaultOrder),
        custom: null as Awaited<ReturnType<typeof inspectMobilePanelLayout>> | null,
        reverse: null as Awaited<ReturnType<typeof inspectMobilePanelLayout>> | null,
    };
    await setMobilePanelOrder(page, customOrder);
    mobilePanelAudits.custom = await expectMobilePanelVisualOrder(page, customOrder);
    await setMobilePanelOrder(page, reverseOrder);
    mobilePanelAudits.reverse = await expectMobilePanelVisualOrder(page, reverseOrder);
    if (artifactRoot) {
        await mkdir(artifactRoot, { recursive: true });
        await writeFile(
            resolve(artifactRoot, `${basePath.slice(1)}-mobile-panel-css-order-audit.json`),
            `${JSON.stringify(mobilePanelAudits, null, 2)}\n`
        );
    }
    await persistArtifact(page, `${basePath.slice(1)}-mobile-500`);
});

test('mobile bottom controls share Ref pressed geometry while their color bases vary', async ({ page }, testInfo) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        nationColor: '#FFFF00',
        generalMeCalls: 0,
        operations: [],
        refreshDelayMs: 300,
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 500, height: 900 });
    await waitForMain(page);

    const buttonStyle = (selector: string) =>
        page.locator(selector).evaluate((element) => {
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            return {
                backgroundColor: style.backgroundColor,
                color: style.color,
                borderTopWidth: style.borderTopWidth,
                borderLeftWidth: style.borderLeftWidth,
                borderBottomWidth: style.borderBottomWidth,
                borderBottomColor: style.borderBottomColor,
                marginTop: style.marginTop,
                fontWeight: style.fontWeight,
                height: rect.height,
                classNames: [...element.classList],
            };
        });
    const pointerDownStyle = async (selector: string, screenshotName?: string) => {
        const target = page.locator(selector);
        const box = await target.boundingBox();
        if (!box) throw new Error(`mobile bottom control is not measurable: ${selector}`);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        const activeStyle = await buttonStyle(selector);
        if (screenshotName) {
            await page.screenshot({ path: testInfo.outputPath(screenshotName), fullPage: true });
        }
        await page.mouse.move(1, 1);
        await page.mouse.up();
        return activeStyle;
    };

    const globalSelector = '[data-bottom-menu="global"]';
    await expect(page.locator(globalSelector)).toBeVisible();
    expect(await buttonStyle(globalSelector)).toMatchObject({
        backgroundColor: 'rgb(0, 88, 44)',
        color: 'rgb(255, 255, 255)',
        borderTopWidth: '0px',
        borderLeftWidth: '1px',
        borderBottomWidth: '4px',
        borderBottomColor: 'rgb(0, 79, 40)',
        marginTop: '0px',
        fontWeight: '700',
        height: 45,
        classNames: expect.arrayContaining(['legacy-button', 'legacy-button--navigation']),
    });
    await page.locator(globalSelector).hover();
    expect(await buttonStyle(globalSelector)).toMatchObject({
        backgroundColor: 'rgb(0, 88, 44)',
        borderBottomWidth: '3px',
        marginTop: '1px',
        height: 44,
    });
    expect(await pointerDownStyle(globalSelector)).toMatchObject({
        backgroundColor: 'rgb(0, 88, 44)',
        borderBottomWidth: '2px',
        marginTop: '2px',
        height: 43,
    });

    const nationTrigger = page.locator('[data-bottom-menu="nation"]');
    expect(await buttonStyle('[data-bottom-menu="nation"]')).toMatchObject({
        backgroundColor: 'rgb(255, 255, 0)',
        color: 'rgb(0, 0, 0)',
        borderTopWidth: '0px',
        borderLeftWidth: '1px',
        borderBottomWidth: '4px',
        borderBottomColor: 'color(srgb 0.9 0.9 0)',
        marginTop: '0px',
        fontWeight: '700',
        height: 45,
        classNames: expect.arrayContaining(['legacy-button', 'legacy-button--lumen']),
    });
    await nationTrigger.hover();
    expect(await buttonStyle('[data-bottom-menu="nation"]')).toMatchObject({
        backgroundColor: 'rgb(255, 255, 0)',
        borderBottomWidth: '3px',
        marginTop: '1px',
        height: 44,
    });
    expect(await pointerDownStyle('[data-bottom-menu="nation"]', 'mobile-bottom-nation-active.png')).toMatchObject({
        backgroundColor: 'rgb(255, 255, 0)',
        borderBottomWidth: '2px',
        marginTop: '2px',
        height: 43,
    });

    const quickSelector = '[data-bottom-menu="quick"]';
    expect(await buttonStyle(quickSelector)).toMatchObject({
        backgroundColor: 'rgb(33, 37, 41)',
        color: 'rgb(255, 255, 255)',
        borderTopWidth: '0px',
        borderLeftWidth: '1px',
        borderBottomWidth: '4px',
        borderBottomColor: 'rgb(30, 33, 37)',
        marginTop: '0px',
        fontWeight: '700',
        height: 45,
        classNames: expect.arrayContaining(['legacy-button', 'legacy-button--dark']),
    });
    await page.locator(quickSelector).hover();
    expect(await buttonStyle(quickSelector)).toMatchObject({
        backgroundColor: 'rgb(33, 37, 41)',
        borderBottomWidth: '3px',
        marginTop: '1px',
        height: 44,
    });
    expect(await pointerDownStyle(quickSelector)).toMatchObject({
        backgroundColor: 'rgb(33, 37, 41)',
        borderBottomWidth: '2px',
        marginTop: '2px',
        height: 43,
    });

    await page.locator(quickSelector).click();
    const lobbySelector = '#mobile-quick-menu .lobby-link';
    await expect(page.locator(lobbySelector)).toBeVisible();
    expect(await buttonStyle(lobbySelector)).toMatchObject({
        backgroundColor: 'rgb(0, 88, 44)',
        color: 'rgb(255, 255, 255)',
        borderBottomWidth: '4px',
        borderBottomColor: 'rgb(0, 79, 40)',
        marginTop: '0px',
        fontWeight: '700',
        height: 40,
        classNames: expect.arrayContaining(['legacy-button', 'legacy-button--navigation']),
    });
    await page.locator(lobbySelector).hover();
    expect(await buttonStyle(lobbySelector)).toMatchObject({
        backgroundColor: 'rgb(0, 88, 44)',
        borderBottomWidth: '3px',
        marginTop: '1px',
        height: 39,
    });
    expect(await pointerDownStyle(lobbySelector)).toMatchObject({
        backgroundColor: 'rgb(0, 88, 44)',
        borderBottomWidth: '2px',
        marginTop: '2px',
        height: 38,
    });

    const autoRefreshSelector = '[data-bottom-menu="auto-refresh"]';
    expect(await buttonStyle(autoRefreshSelector)).toMatchObject({
        backgroundColor: 'rgb(0, 88, 44)',
        color: 'rgb(255, 255, 255)',
        borderBottomWidth: '4px',
        borderBottomColor: 'rgb(0, 79, 40)',
        marginTop: '0px',
        fontWeight: '700',
        height: 45,
        classNames: expect.arrayContaining(['legacy-button', 'legacy-button--navigation']),
    });
    await page.locator(autoRefreshSelector).hover();
    expect(await buttonStyle(autoRefreshSelector)).toMatchObject({
        backgroundColor: 'rgb(0, 88, 44)',
        borderBottomWidth: '3px',
        marginTop: '1px',
        height: 44,
    });
    expect(await pointerDownStyle(autoRefreshSelector)).toMatchObject({
        backgroundColor: 'rgb(0, 88, 44)',
        borderBottomWidth: '2px',
        marginTop: '2px',
        height: 43,
    });

    const manualRefreshSelector = '[data-bottom-menu="manual-refresh"]';
    expect(await buttonStyle(manualRefreshSelector)).toMatchObject({
        backgroundColor: 'rgb(33, 37, 41)',
        color: 'rgb(255, 255, 255)',
        borderTopWidth: '0px',
        borderLeftWidth: '1px',
        borderBottomWidth: '4px',
        borderBottomColor: 'rgb(30, 33, 37)',
        marginTop: '0px',
        fontWeight: '700',
        height: 45,
        classNames: expect.arrayContaining(['legacy-button', 'legacy-button--dark']),
    });
    await page.locator(manualRefreshSelector).hover();
    expect(await buttonStyle(manualRefreshSelector)).toMatchObject({
        backgroundColor: 'rgb(33, 37, 41)',
        borderBottomWidth: '3px',
        marginTop: '1px',
        height: 44,
    });
    expect(await pointerDownStyle(manualRefreshSelector)).toMatchObject({
        backgroundColor: 'rgb(33, 37, 41)',
        borderBottomWidth: '2px',
        marginTop: '2px',
        height: 43,
    });
    await page.keyboard.press('Tab');
    await page.locator(manualRefreshSelector).focus();
    await expect
        .poll(() => page.locator(manualRefreshSelector).evaluate((element) => element.matches(':focus-visible')))
        .toBe(true);
    await expect
        .poll(() => page.locator(manualRefreshSelector).evaluate((element) => getComputedStyle(element).boxShadow))
        .not.toBe('none');
    const callsBeforeManualRefresh = state.generalMeCalls;
    await page.locator(manualRefreshSelector).click();
    await expect(page.locator(manualRefreshSelector)).toBeEnabled();
    await expect(page.locator(manualRefreshSelector)).toHaveAttribute('aria-busy', 'true');
    await page.locator(manualRefreshSelector).click();
    await expect(page.getByTestId('game-toast')).toContainText('이미 정보를 갱신하고 있습니다.');
    await page.mouse.move(1, 1);
    expect(await buttonStyle(manualRefreshSelector)).toMatchObject({
        backgroundColor: 'rgb(33, 37, 41)',
        borderBottomWidth: '4px',
        marginTop: '0px',
        height: 45,
    });
    await expect(page.locator(manualRefreshSelector)).toHaveCSS('opacity', '1');
    await page.screenshot({ path: testInfo.outputPath('mobile-refresh-busy-toast.png'), fullPage: true });
    await expect(page.locator(manualRefreshSelector)).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator(manualRefreshSelector)).toBeEnabled();
    expect(state.generalMeCalls).toBe(callsBeforeManualRefresh + 1);

    await persistArtifact(page, `${basePath.slice(1)}-mobile-bottom-ref-buttons`);
});

test('real mobile devices initially fit the complete 500px game canvas', async ({ browser }, testInfo) => {
    test.setTimeout(60_000);
    const configuredBaseUrl = testInfo.project.use.baseURL;
    if (typeof configuredBaseUrl !== 'string') {
        throw new Error('Playwright baseURL is required for the mobile viewport contract');
    }

    const deviceWidths = [360, 390, 480];
    const measurements: Record<string, unknown> = {};

    for (const deviceWidth of deviceWidths) {
        const context = await browser.newContext({
            baseURL: configuredBaseUrl,
            viewport: { width: deviceWidth, height: 844 },
            screen: { width: deviceWidth, height: 844 },
            deviceScaleFactor: 1,
            isMobile: true,
            hasTouch: true,
            colorScheme: 'dark',
        });
        const mobilePage = await context.newPage();
        const state: NavigationFixture = {
            officerLevel: 5,
            permission: 2,
            nationLevel: 3,
            stage: 6,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
        };
        await installFixture(mobilePage, state);
        await waitForMain(mobilePage);

        const mainGeometry = await mobilePage.locator('.main-page').evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return {
                viewportMeta: document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content,
                screenWidth: screen.availWidth,
                innerWidth: window.innerWidth,
                layoutViewportWidth: document.documentElement.clientWidth,
                visualViewportWidth: window.visualViewport?.width ?? null,
                visualViewportScale: window.visualViewport?.scale ?? null,
                documentScrollWidth: document.documentElement.scrollWidth,
                canvas: {
                    left: rect.left,
                    right: rect.right,
                    width: rect.width,
                },
            };
        });

        expect(mainGeometry.viewportMeta).toBe('width=500');
        expect(mainGeometry.screenWidth).toBe(deviceWidth);
        expect(mainGeometry.layoutViewportWidth).toBe(500);
        expect(mainGeometry.visualViewportWidth).toBeCloseTo(500, 2);
        expect(mainGeometry.visualViewportScale).toBeCloseTo(deviceWidth / 500, 2);
        expect(mainGeometry.documentScrollWidth).toBeLessThanOrEqual(mainGeometry.innerWidth);
        expect(mainGeometry.canvas).toEqual({ left: 0, right: 500, width: 500 });
        expect(mainGeometry.canvas.right).toBeLessThanOrEqual((mainGeometry.visualViewportWidth ?? 0) + 0.01);
        let physicalPanelOrderAudit: unknown = null;
        if (deviceWidth === 390) {
            const defaultOrder = [
                'commands',
                'nation-menu',
                'nation',
                'general',
                'city',
                'map',
                'records',
                'global-menu',
                'messages',
            ];
            const reverseOrder = [...defaultOrder].reverse();
            const defaultAudit = await expectMobilePanelVisualOrder(mobilePage, defaultOrder);
            await setMobilePanelOrder(mobilePage, reverseOrder);
            const reverseAudit = await expectMobilePanelVisualOrder(mobilePage, reverseOrder);
            physicalPanelOrderAudit = { default: defaultAudit, reverse: reverseAudit };
            await setMobilePanelOrder(mobilePage, defaultOrder);
            await expectMobilePanelVisualOrder(mobilePage, defaultOrder);
        }
        if (artifactRoot) {
            await mkdir(artifactRoot, { recursive: true });
            await mobilePage.screenshot({
                path: resolve(artifactRoot, `initial-mobile-fit-${deviceWidth}.png`),
                fullPage: true,
            });
        }

        const routeGeometry: Record<string, unknown> = {};
        if (deviceWidth === 390) {
            for (const target of ['chief-center', 'battle-center', 'inherit', 'nation-betting']) {
                await mobilePage.goto(target);
                await expect
                    .poll(() => mobilePage.locator('#app').evaluate((element) => getComputedStyle(element).minWidth))
                    .toBe('500px');
                routeGeometry[target] = await mobilePage.locator('#app').evaluate((element) => {
                    const rect = element.getBoundingClientRect();
                    return {
                        viewportMeta: document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content,
                        layoutViewportWidth: document.documentElement.clientWidth,
                        visualViewportWidth: window.visualViewport?.width ?? null,
                        left: rect.left,
                        right: rect.right,
                        width: rect.width,
                    };
                });
                const geometry = routeGeometry[target] as {
                    viewportMeta: string;
                    layoutViewportWidth: number;
                    visualViewportWidth: number;
                    left: number;
                    right: number;
                    width: number;
                };
                expect(geometry.viewportMeta).toBe('width=500');
                expect(geometry.layoutViewportWidth).toBe(500);
                expect(geometry.visualViewportWidth).toBeCloseTo(500, 2);
                expect(geometry.left).toBeCloseTo(0, 2);
                expect(geometry.right).toBeCloseTo(500, 2);
                expect(geometry.width).toBeCloseTo(500, 2);
            }
        }

        measurements[String(deviceWidth)] = {
            main: mainGeometry,
            mobilePanelOrder: physicalPanelOrderAudit,
            routes: routeGeometry,
        };
        await context.close();
    }

    if (artifactRoot) {
        await writeFile(
            resolve(artifactRoot, 'initial-mobile-fit-computed-dom.json'),
            `${JSON.stringify(measurements, null, 2)}\n`
        );
    }
});

test('automatic screen mode switches wide mobile screens to the 1000px layout at the Ref boundary', async ({
    browser,
}, testInfo) => {
    test.setTimeout(60_000);
    const configuredBaseUrl = testInfo.project.use.baseURL;
    if (typeof configuredBaseUrl !== 'string') {
        throw new Error('Playwright baseURL is required for the automatic screen-mode contract');
    }

    const measurements: Record<string, unknown> = {};
    for (const deviceWidth of [699, 700, 820]) {
        const context = await browser.newContext({
            baseURL: configuredBaseUrl,
            viewport: { width: deviceWidth, height: 1180 },
            screen: { width: deviceWidth, height: 1180 },
            deviceScaleFactor: 1,
            isMobile: true,
            hasTouch: true,
            colorScheme: 'dark',
        });
        const mobilePage = await context.newPage();
        const state: NavigationFixture = {
            officerLevel: 5,
            permission: 2,
            nationLevel: 3,
            stage: 6,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
            validMapImages: true,
        };
        await installFixture(mobilePage, state);
        await waitForMain(mobilePage);

        const expectedWideLayout = deviceWidth >= 700;
        await expect(mobilePage.locator(expectedWideLayout ? '.layout-desktop' : '.layout-mobile')).toBeVisible();
        const activeMap = mobilePage.locator(
            `${expectedWideLayout ? '.layout-desktop' : '.layout-mobile'} [data-main-target="map"] .map-area`
        );
        await expect(activeMap).toBeVisible();
        expect(await activeMap.evaluate((element) => element.getBoundingClientRect().width)).toBe(
            expectedWideLayout ? 700 : 500
        );
        expect(
            await mobilePage.evaluate(() => document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content)
        ).toBe(expectedWideLayout ? 'width=1000' : 'width=device-width, initial-scale=1');
        const modeMeasurements: Record<string, unknown> = {
            auto: await mobilePage.locator('.main-page').evaluate((element) => {
                const rect = element.getBoundingClientRect();
                const mobileLayout = document.querySelector<HTMLElement>('.layout-mobile');
                const desktopLayout = document.querySelector<HTMLElement>('.layout-desktop');
                return {
                    viewportMeta: document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content,
                    screenWidth: screen.availWidth,
                    innerWidth: window.innerWidth,
                    layoutViewportWidth: document.documentElement.clientWidth,
                    visualViewportWidth: window.visualViewport?.width ?? null,
                    visualViewportScale: window.visualViewport?.scale ?? null,
                    mobileDisplay: mobileLayout ? getComputedStyle(mobileLayout).display : null,
                    desktopDisplay: desktopLayout ? getComputedStyle(desktopLayout).display : null,
                    canvas: { left: rect.left, right: rect.right, width: rect.width },
                };
            }),
        };

        if (deviceWidth === 820) {
            await mobilePage.evaluate(() => {
                localStorage.setItem('sam.screenMode', '500px');
                document.dispatchEvent(new CustomEvent('tryChangeScreenMode'));
            });
            await expect(mobilePage.locator('.layout-mobile')).toBeVisible();
            await expect(mobilePage.locator('.layout-mobile [data-main-target="map"] .map-area')).toHaveCSS(
                'width',
                '500px'
            );
            expect(
                await mobilePage.evaluate(
                    () => document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content
                )
            ).toBe('width=500');
            modeMeasurements.forced500 = await mobilePage.locator('.main-page').evaluate(() => {
                const mobileLayout = document.querySelector<HTMLElement>('.layout-mobile');
                const desktopLayout = document.querySelector<HTMLElement>('.layout-desktop');
                return {
                    viewportMeta: document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content,
                    layoutViewportWidth: document.documentElement.clientWidth,
                    visualViewportWidth: window.visualViewport?.width ?? null,
                    mobileDisplay: mobileLayout ? getComputedStyle(mobileLayout).display : null,
                    desktopDisplay: desktopLayout ? getComputedStyle(desktopLayout).display : null,
                };
            });

            await mobilePage.evaluate(() => {
                localStorage.setItem('sam.screenMode', '1000px');
                document.dispatchEvent(new CustomEvent('tryChangeScreenMode'));
            });
            await expect(mobilePage.locator('.layout-desktop')).toBeVisible();
            await expect(mobilePage.locator('.layout-desktop [data-main-target="map"] .map-area')).toHaveCSS(
                'width',
                '700px'
            );
            expect(
                await mobilePage.evaluate(
                    () => document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content
                )
            ).toBe('width=1000');
            modeMeasurements.forced1000 = await mobilePage.locator('.main-page').evaluate(() => {
                const mobileLayout = document.querySelector<HTMLElement>('.layout-mobile');
                const desktopLayout = document.querySelector<HTMLElement>('.layout-desktop');
                return {
                    viewportMeta: document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content,
                    layoutViewportWidth: document.documentElement.clientWidth,
                    visualViewportWidth: window.visualViewport?.width ?? null,
                    mobileDisplay: mobileLayout ? getComputedStyle(mobileLayout).display : null,
                    desktopDisplay: desktopLayout ? getComputedStyle(desktopLayout).display : null,
                };
            });

            await mobilePage.evaluate(() => {
                localStorage.setItem('sam.screenMode', 'auto');
                document.dispatchEvent(new CustomEvent('tryChangeScreenMode'));
            });
            await expect(mobilePage.locator('.layout-desktop')).toBeVisible();
            expect(
                await mobilePage.evaluate(
                    () => document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content
                )
            ).toBe('width=1000');
        }

        measurements[String(deviceWidth)] = modeMeasurements;
        if (artifactRoot) {
            await mkdir(artifactRoot, { recursive: true });
            await mobilePage.screenshot({
                path: resolve(artifactRoot, `auto-screen-mode-${deviceWidth}.png`),
                fullPage: true,
            });
        }
        await context.close();
    }

    if (artifactRoot) {
        await writeFile(
            resolve(artifactRoot, 'auto-screen-mode-computed-dom.json'),
            `${JSON.stringify(measurements, null, 2)}\n`
        );
    }
});

test('nation menu presentation follows the server-derived permission matrix', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 1,
        permission: 0,
        nationLevel: 1,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    const nationMenu = page.locator('.main-nation-menu');

    await expect(nationMenu.locator('[data-navigation-id="meeting"]')).toHaveAttribute('href', `${basePath}/board`);
    await expect(nationMenu.locator('[data-navigation-id="secret-board"]')).toHaveAttribute('aria-disabled', 'true');
    await expect(nationMenu.locator('[data-navigation-id="diplomacy"]')).toHaveAttribute('aria-disabled', 'true');
    await expect(nationMenu.locator('[data-navigation-id="nation-info"]')).toHaveAttribute(
        'href',
        `${basePath}/nation/info`
    );

    state.officerLevel = 2;
    const callsBeforeRefresh = state.generalMeCalls;
    await page.getByRole('button', { name: '갱 신' }).click();
    await expect.poll(() => state.generalMeCalls).toBeGreaterThan(callsBeforeRefresh);
    await expect(nationMenu.locator('[data-navigation-id="diplomacy"]')).toHaveAttribute(
        'href',
        `${basePath}/diplomacy`
    );
    await expect(nationMenu.locator('[data-navigation-id="nation-secret"]')).toHaveAttribute(
        'href',
        `${basePath}/nation/secret`
    );
});

test('all main Lumen button families share the rounded pressed geometry', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        nationColor: '#663399',
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    const controls: Array<[string, Locator, { borderLeft?: string; radius?: string }?]> = [
        [
            '천통국 베팅',
            page.locator('.main-global-menu[data-menu-position="top"] [data-navigation-id="nation-betting"]'),
        ],
        [
            '게임 정보',
            page.locator('.main-global-menu[data-menu-position="top"]').getByRole('button', {
                name: '게임 정보',
                exact: true,
            }),
        ],
        ['회 의 실', page.locator('.layout-desktop [data-navigation-id="meeting"]')],
        ['기 밀 실', page.locator('.layout-desktop [data-navigation-id="secret-board"]')],
        [
            '당기기',
            page.locator('[data-main-target="commands"] .bottom-actions').getByRole('button', { name: '당기기' }),
            { radius: '5.25px 0px 0px 5.25px' },
        ],
        [
            '미루기',
            page.locator('[data-main-target="commands"] .bottom-actions').getByRole('button', { name: '미루기' }),
            { radius: '5.25px 0px 0px 5.25px' },
        ],
        [
            '펼치기',
            page.locator('[data-main-target="commands"] .bottom-actions').getByRole('button', { name: '펼치기' }),
        ],
        [
            '자동 갱신',
            page.locator('.main-turn-controls').getByRole('button', { name: '자동 갱신 ON' }),
            { borderLeft: '0px', radius: '0px 5.25px 5.25px 0px' },
        ],
        [
            '갱 신',
            page.locator('.main-turn-controls').getByRole('button', { name: '갱 신' }),
            { radius: '5.25px 0px 0px 5.25px' },
        ],
        ['로비로', page.locator('.main-turn-controls').getByRole('link', { name: '로비로' })],
    ];

    const measure = (control: Locator) =>
        control.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return {
                top: rect.top,
                bottom: rect.bottom,
                width: rect.width,
                parentWidth: element.parentElement?.getBoundingClientRect().width ?? 0,
                height: rect.height,
                marginTop: style.marginTop,
                borderTop: style.borderTopWidth,
                borderRight: style.borderRightWidth,
                borderBottom: style.borderBottomWidth,
                borderLeft: style.borderLeftWidth,
                radius: style.borderRadius,
                background: style.backgroundColor,
                filter: style.filter,
            };
        });

    const evidence: Record<string, Record<string, unknown>> = {};
    for (const [index, [label, control, expectedGeometry]] of controls.entries()) {
        await expect(control, `${label} control`).toBeVisible();
        await expect(control).toHaveClass(/legacy-button/u);
        await control.scrollIntoViewIfNeeded();
        await page.mouse.move(1195, 895);
        const base = await measure(control);
        evidence[label] = { default: base };
        if (artifactRoot) {
            await control.screenshot({ path: resolve(artifactRoot, `${index + 1}-default.png`) });
        }
        expect(base, `${label} default geometry`).toMatchObject({
            marginTop: '0px',
            borderTop: '0px',
            borderRight: '1px',
            borderBottom: '4px',
            borderLeft: expectedGeometry?.borderLeft ?? '1px',
            radius: expectedGeometry?.radius ?? '5.25px',
            filter: 'none',
        });
        if (label === '당기기' || label === '미루기') {
            expect(base.width, `${label} leaves room for the split button`).toBeCloseTo(base.parentWidth - 28, 2);
        }

        await control.focus();
        await expect(control, `${label} keyboard focus`).toBeFocused();
        const focused = await measure(control);
        evidence[label].focus = focused;
        if (artifactRoot) {
            await control.screenshot({ path: resolve(artifactRoot, `${index + 1}-focus.png`) });
        }
        expect(focused.borderBottom, `${label} focus edge`).toBe('4px');
        expect(focused.marginTop, `${label} focus position`).toBe('0px');

        await control.hover();
        const hovered = await measure(control);
        evidence[label].hover = hovered;
        if (artifactRoot) {
            await control.screenshot({ path: resolve(artifactRoot, `${index + 1}-hover.png`) });
        }
        expect(hovered.borderBottom, `${label} hover edge`).toBe('3px');
        expect(hovered.marginTop, `${label} hover position`).toBe('1px');
        expect(hovered.top, `${label} hover top`).toBeCloseTo(base.top + 1, 2);
        expect(hovered.height, `${label} hover height`).toBeCloseTo(base.height - 1, 2);
        expect(hovered.bottom, `${label} hover bottom`).toBeCloseTo(base.bottom, 2);
        expect(hovered.background, `${label} hover face`).toBe(base.background);

        const box = await control.boundingBox();
        if (!box) throw new Error(`${label} control has no bounding box`);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        const pressed = await measure(control);
        evidence[label].pointerDown = pressed;
        if (artifactRoot) {
            await control.screenshot({ path: resolve(artifactRoot, `${index + 1}-pointer-down.png`) });
        }
        expect(pressed.borderBottom, `${label} pressed edge`).toBe('2px');
        expect(pressed.marginTop, `${label} pressed position`).toBe('2px');
        expect(pressed.top, `${label} pressed top`).toBeCloseTo(base.top + 2, 2);
        expect(pressed.height, `${label} pressed height`).toBeCloseTo(base.height - 2, 2);
        expect(pressed.bottom, `${label} pressed bottom`).toBeCloseTo(base.bottom, 2);
        expect(pressed.background, `${label} pressed face`).toBe(base.background);
        await page.mouse.move(1195, 895);
        await page.mouse.up();
    }

    const generalPullMenu = page.locator('[data-main-target="commands"] .bottom-shift-menu').first();
    await generalPullMenu.locator('summary').click();
    await expect(generalPullMenu.locator('.menu-items > button')).toHaveText([
        '1턴',
        '2턴',
        '3턴',
        '4턴',
        '5턴',
        '6턴',
    ]);
    await generalPullMenu.locator('summary').click();

    state.permission = 0;
    await page.locator('.main-turn-controls').getByRole('button', { name: '갱 신' }).click();
    const disabledSecret = page.locator('.layout-desktop [data-navigation-id="secret-board"]');
    await expect(disabledSecret).toHaveAttribute('aria-disabled', 'true');
    await disabledSecret.scrollIntoViewIfNeeded();
    const disabledBase = await measure(disabledSecret);
    await disabledSecret.hover({ force: true });
    const disabledHover = await measure(disabledSecret);
    evidence['기 밀 실 disabled'] = { default: disabledBase, hover: disabledHover };
    expect(disabledHover.borderBottom).toBe('4px');
    expect(disabledHover.marginTop).toBe('0px');
    expect(disabledHover.top).toBeCloseTo(disabledBase.top, 2);
    if (artifactRoot) {
        await disabledSecret.screenshot({ path: resolve(artifactRoot, 'disabled-secret-hover.png') });
        await writeFile(
            resolve(artifactRoot, 'main-lumen-button-states.json'),
            `${JSON.stringify(evidence, null, 2)}\n`
        );
    }

    await persistArtifact(page, `${basePath.slice(1)}-main-lumen-button-families`);
});

test('places the joined refresh controls and lobby below the turn editor without changing the desktop baseline', async ({
    page,
}) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        refreshDelayMs: 300,
        largeCommandTable: true,
        reservedTurns: Array.from({ length: 30 }, (_, index) => ({
            index,
            action: index === 0 ? '휴식' : `command-${index}`,
            args: {},
        })),
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);

    await expect(page.locator('.game-shell__header button')).toHaveCount(0);
    const measure = () =>
        page.locator('[data-main-target="commands"]').evaluate((commands) => {
            const box = (element: Element) => {
                const rect = element.getBoundingClientRect();
                return {
                    left: rect.left,
                    right: rect.right,
                    top: rect.top,
                    bottom: rect.bottom,
                    width: rect.width,
                    height: rect.height,
                };
            };
            const find = (selector: string) => {
                const element = commands.querySelector<HTMLElement>(selector);
                if (!element) throw new Error(`${selector} is missing`);
                return element;
            };
            const editor = find('.reserved-command-editor');
            const controls = find('.main-turn-controls');
            const pair = find('.main-turn-controls__refresh-pair');
            const manual = find('.main-turn-controls__manual');
            const auto = find('.main-turn-controls__auto');
            const lobby = find('.main-turn-controls__lobby');
            const manualStyle = getComputedStyle(manual);
            const autoStyle = getComputedStyle(auto);
            return {
                commands: box(commands),
                editor: box(editor),
                controls: box(controls),
                pair: box(pair),
                manual: box(manual),
                auto: box(auto),
                lobby: box(lobby),
                controlsAfterEditor: Boolean(
                    editor.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING
                ),
                manualRadius: {
                    topRight: manualStyle.borderTopRightRadius,
                    bottomRight: manualStyle.borderBottomRightRadius,
                },
                autoRadius: {
                    topLeft: autoStyle.borderTopLeftRadius,
                    bottomLeft: autoStyle.borderBottomLeftRadius,
                },
                manualRightBorder: manualStyle.borderRightWidth,
                autoLeftBorder: autoStyle.borderLeftWidth,
                overflow: commands.scrollWidth - commands.clientWidth,
            };
        });

    // Pretendard를 받기 전 Linux 대체 글꼴에서는 당기기·미루기 단추가 두 줄이 되어 패널이 21px 높아진다.
    await page.evaluate(() => document.fonts.ready);
    let layout = await measure();
    const leftColumn = await page.evaluate(() => {
        const map = document.querySelector<HTMLElement>('[data-main-target="map"]');
        const city = document.querySelector<HTMLElement>('[data-main-target="city"]');
        if (!map || !city) throw new Error('desktop map or city panel is missing');
        const mapRect = map.getBoundingClientRect();
        const cityRect = city.getBoundingClientRect();
        return { top: mapRect.top, bottom: cityRect.bottom, height: cityRect.bottom - mapRect.top };
    });
    expect(layout.commands.top).toBe(leftColumn.top);
    expect(layout.commands.bottom).toBe(leftColumn.bottom);
    expect(layout.commands.height).toBeCloseTo(leftColumn.height, 2);
    expect(layout.commands.height).toBeGreaterThanOrEqual(645);
    expect(layout.commands.height).toBeLessThan(647);
    expect(layout.controlsAfterEditor).toBe(true);
    expect(layout.controls.top - layout.editor.bottom).toBeCloseTo(4, 2);
    expect(layout.manual.right).toBe(layout.auto.left);
    expect(layout.pair.right + 4).toBe(layout.lobby.left);
    expect(layout.manualRadius).toEqual({ topRight: '0px', bottomRight: '0px' });
    expect(layout.autoRadius).toEqual({ topLeft: '0px', bottomLeft: '0px' });
    expect(layout.manualRightBorder).toBe('1px');
    expect(layout.autoLeftBorder).toBe('0px');
    expect(layout.overflow).toBeLessThanOrEqual(0);
    const autoRefresh = page.locator('.layout-desktop .main-turn-controls__auto');
    await expect(autoRefresh).toHaveAttribute('aria-pressed', 'true');
    await autoRefresh.click();
    await expect(page.locator('.layout-desktop .main-turn-controls__auto')).toHaveAccessibleName('자동 갱신 OFF');
    await expect(page.locator('.layout-desktop .main-turn-controls__auto')).toHaveAttribute('aria-pressed', 'false');
    const manualRefresh = page.locator('.layout-desktop .main-turn-controls__manual');
    const callsBeforeManualRefresh = state.generalMeCalls;
    await manualRefresh.click();
    await expect(manualRefresh).toBeEnabled();
    await expect(manualRefresh).toHaveAttribute('aria-busy', 'true');
    await manualRefresh.click();
    await expect(page.getByTestId('game-toast')).toContainText('이미 정보를 갱신하고 있습니다.');
    await expect(manualRefresh).toHaveAttribute('aria-busy', 'false');
    expect(state.generalMeCalls).toBe(callsBeforeManualRefresh + 1);
    await persistArtifact(page, `${basePath.slice(1)}-main-turn-action-layout-desktop`);

    await page.setViewportSize({ width: 500, height: 900 });
    await expect(page.locator('.layout-mobile .main-turn-controls')).toBeVisible();
    layout = await measure();
    expect(layout.commands.width).toBe(500);
    expect(layout.controlsAfterEditor).toBe(true);
    expect(layout.controls.top - layout.editor.bottom).toBeCloseTo(4, 2);
    expect(layout.manual.right).toBe(layout.auto.left);
    expect(layout.pair.right + 4).toBe(layout.lobby.left);
    expect(layout.overflow).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(
        0
    );

    await persistArtifact(page, `${basePath.slice(1)}-main-turn-action-layout`);
});

test('mobile main Lumen button families keep the same state geometry without overflow', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        nationColor: '#663399',
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 500, height: 900 });
    await waitForMain(page);

    const controls = [
        page.locator('.main-global-menu[data-menu-position="top"] [data-navigation-id="nation-betting"]'),
        page.locator('.main-global-menu[data-menu-position="top"]').getByRole('button', {
            name: '게임 정보',
            exact: true,
        }),
        page.locator('.layout-mobile [data-navigation-id="meeting"]'),
        page.locator('.layout-mobile [data-navigation-id="secret-board"]'),
        page.locator('[data-main-target="commands"] .bottom-actions').getByRole('button', { name: '당기기' }),
        page.locator('[data-main-target="commands"] .bottom-actions').getByRole('button', { name: '미루기' }),
        page.locator('[data-main-target="commands"] .bottom-actions').getByRole('button', { name: '펼치기' }),
        page.locator('.layout-mobile .main-turn-controls').getByRole('button', { name: /자동 갱신/u }),
        page.locator('.layout-mobile .main-turn-controls').getByRole('button', { name: '갱 신' }),
        page.locator('.layout-mobile .main-turn-controls').getByRole('link', { name: '로비로' }),
    ];
    for (const [index, control] of controls.entries()) {
        await expect(control).toBeVisible();
        await expect(control).toHaveClass(/legacy-button/u);
        await expect(control).toHaveCSS(
            'border-radius',
            index === 7 ? '0px 5.25px 5.25px 0px' : [4, 5, 8].includes(index) ? '5.25px 0px 0px 5.25px' : '5.25px'
        );
        await expect(control).toHaveCSS('border-bottom-width', '4px');
    }

    for (const control of [controls[0], controls[2], controls[4], controls[7]]) {
        if (!control) throw new Error('mobile Lumen control is missing');
        await control.scrollIntoViewIfNeeded();
        await control.focus();
        await expect(control).toBeFocused();
        await expect(control).toHaveCSS('border-bottom-width', '4px');
        await control.hover();
        await expect(control).toHaveCSS('border-bottom-width', '3px');
        await expect(control).toHaveCSS('margin-top', '1px');
        const box = await control.boundingBox();
        if (!box) throw new Error('mobile Lumen control is not measurable');
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await expect(control).toHaveCSS('border-bottom-width', '2px');
        await expect(control).toHaveCSS('margin-top', '2px');
        await page.mouse.move(499, 899);
        await page.mouse.up();
    }

    expect(
        await page.evaluate(() => ({
            document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            body: document.body.scrollWidth - document.body.clientWidth,
        }))
    ).toEqual({ document: 0, body: 0 });
    await persistArtifact(page, `${basePath.slice(1)}-mobile-main-lumen-button-families`);
});

test('mobile single document refreshes once and preserves tokens on lobby return', async ({ page, context }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.setViewportSize({ width: 500, height: 900 });
    await waitForMain(page);

    for (const selector of [
        '[data-main-target="policy"]',
        '[data-main-target="commands"]',
        '[data-main-target="nation"]',
        '[data-main-target="general"]',
        '[data-main-target="city"]',
        '[data-main-target="map"]',
        '[data-main-target="global-records"]',
        '[data-main-target="general-records"]',
        '[data-main-target="world-history"]',
        '[data-message-type="public"]',
        '[data-message-type="national"]',
        '[data-message-type="private"]',
        '[data-message-type="diplomacy"]',
    ]) {
        await expect(page.locator(selector)).toBeVisible();
    }

    const mobileBottom = page.locator('.main-mobile-bottom');
    const autoRefresh = mobileBottom.getByRole('button', { name: '자동 갱신 ON' });
    const manualRefresh = mobileBottom.getByRole('button', { name: '직접 갱신' });
    await expect(autoRefresh).toHaveAttribute('aria-pressed', 'true');
    await expect(autoRefresh.locator('strong')).toHaveCSS('color', 'rgb(158, 240, 184)');
    await expect(manualRefresh).toHaveAttribute('aria-busy', 'false');
    await expect
        .poll(() =>
            page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
        .toBe(true);

    const refreshGeometry = await page.locator('.bottom-refresh-controls').evaluate((controls) => {
        const auto = controls.querySelector<HTMLElement>('[data-bottom-menu="auto-refresh"]');
        const manual = controls.querySelector<HTMLElement>('[data-bottom-menu="manual-refresh"]');
        if (!auto || !manual) throw new Error('mobile refresh controls are incomplete');
        const controlsRect = controls.getBoundingClientRect();
        const autoRect = auto.getBoundingClientRect();
        const manualRect = manual.getBoundingClientRect();
        return {
            controls: { left: controlsRect.left, right: controlsRect.right, width: controlsRect.width },
            auto: { left: autoRect.left, right: autoRect.right, width: autoRect.width },
            manual: { left: manualRect.left, right: manualRect.right, width: manualRect.width },
            overflow: controls.scrollWidth - controls.clientWidth,
        };
    });
    expect(refreshGeometry.controls.width).toBe(125);
    expect(refreshGeometry.auto.width).toBe(85);
    expect(refreshGeometry.manual.width).toBe(40);
    expect(refreshGeometry.auto.left).toBe(refreshGeometry.controls.left);
    expect(refreshGeometry.auto.right).toBe(refreshGeometry.manual.left);
    expect(refreshGeometry.manual.right).toBe(refreshGeometry.controls.right);
    expect(refreshGeometry.overflow).toBeLessThanOrEqual(0);

    await autoRefresh.focus();
    await expect(autoRefresh).toBeFocused();
    await autoRefresh.hover();
    await expect(autoRefresh).toHaveCSS('filter', 'none');
    await expect(autoRefresh).toHaveCSS('background-color', 'rgb(0, 88, 44)');
    await expect(autoRefresh).toHaveCSS('border-bottom-width', '3px');
    await expect(autoRefresh).toHaveCSS('margin-top', '1px');
    await autoRefresh.click();
    const disabledAutoRefresh = mobileBottom.getByRole('button', { name: '자동 갱신 OFF' });
    await expect(disabledAutoRefresh).toHaveAttribute('aria-pressed', 'false');
    await expect(disabledAutoRefresh.locator('strong')).toHaveCSS('color', 'rgb(187, 187, 187)');
    await expect
        .poll(() =>
            page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
        .toBe(false);
    await persistArtifact(page, `${basePath.slice(1)}-mobile-auto-refresh-controls-off`);

    state.generalName = '직접갱신된장수';
    const callsBeforeRefresh = state.generalMeCalls;
    await manualRefresh.click();
    await expect.poll(() => state.generalMeCalls).toBeGreaterThan(callsBeforeRefresh);
    await expect(page.locator('.general-title')).toContainText('직접갱신된장수');

    const callsBeforeEnable = state.generalMeCalls;
    await mobileBottom.getByRole('button', { name: '자동 갱신 OFF' }).click();
    await expect(mobileBottom.getByRole('button', { name: '자동 갱신 ON' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => state.generalMeCalls).toBeGreaterThan(callsBeforeEnable);
    await expect
        .poll(() =>
            page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
        .toBe(true);

    await persistArtifact(page, `${basePath.slice(1)}-mobile-auto-refresh-controls`);

    await page.evaluate(() => {
        localStorage.setItem('sammo-session-token', 'session_navigation');
    });
    await context.route('**/gateway/', async (route) => {
        await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>gateway</title>' });
    });
    const lobbyLink = page.locator('.main-turn-controls__lobby');
    await expect(lobbyLink).toHaveAttribute('href', /\/gateway\/$/);
    const sourceUrl = page.url();
    const popupPromise = context.waitForEvent('page');
    await lobbyLink.click({ button: 'middle' });
    const popup = await popupPromise;
    await popup.waitForURL('**/gateway/');
    expect(page.url()).toBe(sourceUrl);
    await popup.close();

    await Promise.all([page.waitForURL('**/gateway/'), lobbyLink.click()]);
    expect(
        await page.evaluate(() => ({
            session: localStorage.getItem('sammo-session-token'),
            game: localStorage.getItem('sammo-game-token'),
            profile: localStorage.getItem('sammo-game-profile'),
        }))
    ).toEqual({
        session: 'session_navigation',
        game: 'ga_navigation',
        profile: gameProfile,
    });
    expect(state.operations).not.toContain('auth.logout');
});

for (const viewport of [
    { name: 'desktop', width: 1200, height: 900 },
    { name: 'mobile', width: 500, height: 900 },
] as const) {
    test(`preserves every command argument draft during realtime activity refreshes on ${viewport.name}`, async ({
        page,
    }) => {
        test.setTimeout(60_000);
        const state: NavigationFixture = {
            officerLevel: 5,
            permission: 2,
            nationLevel: 3,
            stage: 0,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
            draftCommandTable: true,
            reservedTurns: Array.from({ length: 30 }, (_, index) => ({ index, action: '휴식', args: {} })),
        };
        await installRealtimeHarness(page);
        await installFixture(page, state);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await waitForMain(page);
        await expect
            .poll(() =>
                page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
            )
            .toBe(true);

        await page.getByRole('button', { name: '1턴 명령 입력', exact: true }).click();
        const picker = page.getByTestId('command-picker');
        await picker.getByRole('button', { name: '국가', exact: true }).click();

        let refreshIndex = 0;
        const refreshActivityAndCommands = async () => {
            const callsBefore = state.generalMeCalls;
            const operationsBefore = state.operations.length;
            refreshIndex += 1;
            state.commandTableRevision = String.fromCharCode(80 + refreshIndex).repeat(22);
            state.commandTableOperations = [
                {
                    op: 'replace',
                    path: '/inputOptions/context/actorGold',
                    value: 10_000 + refreshIndex,
                },
                {
                    op: 'replace',
                    path: '/inputOptions/items/weapon/1/label',
                    value: `청룡언월도 갱신 ${refreshIndex}`,
                },
            ];
            await emitReadModelInvalidation(
                page,
                readModelInvalidation({ commands: true, records: true, frontStatus: true })
            );
            await expect.poll(() => state.generalMeCalls, { timeout: 4_000 }).toBe(callsBefore + 1);
            await expect
                .poll(() => state.operations.slice(operationsBefore).sort(), { timeout: 4_000 })
                .toEqual(
                    ['dashboard.getContextBundleDelta', 'general.getFrontStatus', 'general.getRecentRecords'].sort()
                );
        };

        await picker.getByRole('button', { name: '건국', exact: true }).click();
        await picker.getByLabel('국가명').fill('초안보존국');
        await picker.getByLabel('국기 색상').click();
        await picker.getByRole('option', { name: '색상 16', exact: true }).click();
        await refreshActivityAndCommands();
        await expect(picker.getByLabel('국가명')).toHaveValue('초안보존국');
        await expect(picker.getByLabel('국기 색상')).toContainText('색상 16');
        await expect(picker.getByLabel('국기 색상')).toHaveCSS('background-color', 'rgb(100, 149, 237)');
        await picker.screenshot({ path: test.info().outputPath(`command-draft-${viewport.name}.png`) });

        await picker.getByRole('button', { name: '명령 다시 선택', exact: true }).click();
        await picker.getByRole('button', { name: '물자 원조', exact: true }).click();
        await picker.getByLabel('대상 국가').selectOption('2');
        await picker.getByLabel('금').fill('111');
        await picker.getByLabel('쌀').fill('222');
        await refreshActivityAndCommands();
        await expect(picker.getByLabel('대상 국가')).toHaveValue('2');
        await expect(picker.getByLabel('금')).toHaveValue('111');
        await expect(picker.getByLabel('쌀')).toHaveValue('222');

        await picker.getByRole('button', { name: '명령 다시 선택', exact: true }).click();
        await picker.getByRole('button', { name: '군량 매매', exact: true }).click();
        await picker.getByRole('button', { name: '쌀 판매', exact: true }).click();
        await picker.getByLabel('수량').fill('700');
        await refreshActivityAndCommands();
        await expect(picker.getByRole('button', { name: '쌀 판매', exact: true })).toHaveClass(/selected/u);
        await expect(picker.getByLabel('수량')).toHaveValue('700');

        await picker.getByRole('button', { name: '명령 다시 선택', exact: true }).click();
        await picker.getByRole('button', { name: '장비 매매', exact: true }).click();
        await picker.getByLabel('장비 종류', { exact: true }).selectOption('weapon');
        const equipment = picker.getByLabel('장비', { exact: true });
        await equipment.selectOption('청룡언월도');
        const optionLabelBeforeRefresh = await equipment.locator('option[value="청룡언월도"]').textContent();
        await equipment.evaluate((element) => {
            const select = element as HTMLSelectElement;
            const valueDescriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
            if (!valueDescriptor?.get || !valueDescriptor.set) throw new Error('native select value accessors missing');
            const probe = {
                node: select,
                valueWrites: 0,
                mutations: 0,
                observer: null as MutationObserver | null,
            };
            Object.defineProperty(select, 'value', {
                configurable: true,
                get: () => valueDescriptor.get?.call(select),
                set: (value: string) => {
                    probe.valueWrites += 1;
                    valueDescriptor.set?.call(select, value);
                },
            });
            probe.observer = new MutationObserver((records) => {
                probe.mutations += records.length;
            });
            probe.observer.observe(select, {
                attributes: true,
                characterData: true,
                childList: true,
                subtree: true,
            });
            select.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
            select.focus();
            Object.defineProperty(window, '__nativeCommandSelectProbe', {
                configurable: true,
                value: probe,
            });
        });
        const focusedGeometryBefore = await equipment.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return {
                rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                color: style.color,
                backgroundColor: style.backgroundColor,
                fontFamily: style.fontFamily,
                fontSize: style.fontSize,
                lineHeight: style.lineHeight,
                outline: style.outline,
            };
        });
        await refreshActivityAndCommands();
        await expect(picker.getByLabel('장비 종류', { exact: true })).toHaveValue('weapon');
        await expect(equipment).toHaveValue('청룡언월도');
        expect(await equipment.locator('option[value="청룡언월도"]').textContent()).toBe(optionLabelBeforeRefresh);
        expect(
            await equipment.evaluate((element) => {
                const probe = (
                    window as unknown as {
                        __nativeCommandSelectProbe: {
                            node: HTMLSelectElement;
                            valueWrites: number;
                            mutations: number;
                        };
                    }
                ).__nativeCommandSelectProbe;
                return {
                    sameNode: probe.node === element,
                    focused: document.activeElement === element,
                    valueWrites: probe.valueWrites,
                    mutations: probe.mutations,
                };
            })
        ).toEqual({ sameNode: true, focused: true, valueWrites: 0, mutations: 0 });
        expect(
            await equipment.evaluate((element) => {
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                return {
                    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                    color: style.color,
                    backgroundColor: style.backgroundColor,
                    fontFamily: style.fontFamily,
                    fontSize: style.fontSize,
                    lineHeight: style.lineHeight,
                    outline: style.outline,
                };
            })
        ).toEqual(focusedGeometryBefore);
        await picker.screenshot({ path: test.info().outputPath(`native-select-refresh-${viewport.name}.png`) });

        await picker.getByRole('button', { name: '명령 다시 선택', exact: true }).click();
        await picker.getByRole('button', { name: '장비 매매', exact: true }).click();
        await picker.getByLabel('장비 종류', { exact: true }).selectOption('weapon');
        await expect(picker.getByLabel('장비', { exact: true }).locator('option[value="청룡언월도"]')).toHaveText(
            `청룡언월도 갱신 ${refreshIndex}`
        );
        await expect
            .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
            .toBeLessThanOrEqual(viewport.width);
    });
}

test('keeps an Android Chromium native command select untouched while a turn signal refreshes options', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        screen: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
        userAgent:
            'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
    });
    try {
        const mobilePage = await context.newPage();
        const state: NavigationFixture = {
            officerLevel: 5,
            permission: 2,
            nationLevel: 3,
            stage: 0,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
            draftCommandTable: true,
            reservedTurns: Array.from({ length: 30 }, (_, index) => ({ index, action: '휴식', args: {} })),
        };
        await installRealtimeHarness(mobilePage);
        await installFixture(mobilePage, state);
        await waitForMain(mobilePage);
        await expect
            .poll(() =>
                mobilePage.evaluate(() =>
                    (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime()
                )
            )
            .toBe(true);

        await mobilePage.getByRole('button', { name: '1턴 명령 입력', exact: true }).click();
        const picker = mobilePage.getByTestId('command-picker');
        await picker.getByRole('button', { name: '국가', exact: true }).click();
        await picker.getByRole('button', { name: '장비 매매', exact: true }).click();
        await picker.getByLabel('장비 종류', { exact: true }).selectOption('weapon');
        const equipment = picker.getByLabel('장비', { exact: true });
        await equipment.selectOption('청룡언월도');
        await equipment.evaluate((element) => {
            const select = element as HTMLSelectElement;
            const valueDescriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
            if (!valueDescriptor?.get || !valueDescriptor.set) throw new Error('native select value accessors missing');
            const probe = { node: select, valueWrites: 0, mutations: 0 };
            Object.defineProperty(select, 'value', {
                configurable: true,
                get: () => valueDescriptor.get?.call(select),
                set: (value: string) => {
                    probe.valueWrites += 1;
                    valueDescriptor.set?.call(select, value);
                },
            });
            new MutationObserver((records) => {
                probe.mutations += records.length;
            }).observe(select, { attributes: true, characterData: true, childList: true, subtree: true });
            select.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
            select.focus();
            Object.defineProperty(window, '__nativeCommandSelectProbe', { configurable: true, value: probe });
        });

        const callsBefore = state.generalMeCalls;
        state.commandTableRevision = 'Z'.repeat(22);
        state.commandTableOperations = [
            {
                op: 'replace',
                path: '/inputOptions/items/weapon/1/label',
                value: '청룡언월도 최신 조건',
            },
        ];
        await emitReadModelInvalidation(
            mobilePage,
            readModelInvalidation({ commands: true, records: true, frontStatus: true })
        );
        await expect.poll(() => state.generalMeCalls).toBe(callsBefore + 1);
        expect(
            await equipment.evaluate((element) => {
                const probe = (
                    window as unknown as {
                        __nativeCommandSelectProbe: {
                            node: HTMLSelectElement;
                            valueWrites: number;
                            mutations: number;
                        };
                    }
                ).__nativeCommandSelectProbe;
                return {
                    sameNode: probe.node === element,
                    focused: document.activeElement === element,
                    value: (element as HTMLSelectElement).value,
                    option: (element as HTMLSelectElement).selectedOptions[0]?.textContent,
                    valueWrites: probe.valueWrites,
                    mutations: probe.mutations,
                };
            })
        ).toEqual({
            sameNode: true,
            focused: true,
            value: '청룡언월도',
            option: '청룡언월도',
            valueWrites: 0,
            mutations: 0,
        });
        await picker.screenshot({ path: test.info().outputPath('native-select-refresh-android-chromium.png') });
        expect(
            await mobilePage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        ).toBeLessThanOrEqual(1);

        await picker.getByRole('button', { name: '명령 다시 선택', exact: true }).click();
        await picker.getByRole('button', { name: '장비 매매', exact: true }).click();
        await picker.getByLabel('장비 종류', { exact: true }).selectOption('weapon');
        await expect(picker.getByLabel('장비', { exact: true }).locator('option[value="청룡언월도"]')).toHaveText(
            '청룡언월도 최신 조건'
        );
    } finally {
        await context.close();
    }
});

for (const viewport of [
    { name: 'desktop', width: 1200, height: 900 },
    { name: 'mobile', width: 500, height: 900 },
] as const) {
    test(`preserves scenario JSON equipment purchase order on ${viewport.name}`, async ({ page }) => {
        const scenario = await loadScenarioDefinitionById(2701);
        const modules = await loadItemModules([...ITEM_KEYS]);
        const pool = scenario.config.const.allItems as Record<string, Record<string, number>>;
        const expectedKeys = Object.keys(pool.item!).filter(
            (key) => pool.item![key]! <= 0 && modules.some((item) => item.key === key && item.buyable)
        );
        const items = buildEquipmentTradeItemOptions({
            configConst: {
                allItems: Object.fromEntries(
                    Object.entries(pool).map(([slot, entries]) => [
                        slot,
                        Object.fromEntries(Object.entries(entries).reverse()),
                    ])
                ),
            },
            itemOrder: await loadEquipmentTradeItemOrder('2701'),
            itemModules: modules,
            currentSecurity: 5000,
            generalGold: 100000,
            ownedItems: { horse: null, weapon: null, book: null, item: null },
        });
        const state: NavigationFixture = {
            officerLevel: 5,
            permission: 2,
            nationLevel: 3,
            stage: 0,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
            draftCommandTable: true,
            equipmentItemOptions: items.item.map((option) => ({ ...option, value: String(option.value) })),
            reservedTurns: Array.from({ length: 30 }, (_, index) => ({ index, action: '휴식', args: {} })),
        };
        await installFixture(page, state);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await waitForMain(page);
        await page.getByRole('button', { name: '1턴 명령 입력', exact: true }).click();
        const picker = page.getByTestId('command-picker');
        await picker.getByRole('button', { name: '국가', exact: true }).click();
        await picker.getByRole('button', { name: '장비 매매', exact: true }).click();
        await picker.getByLabel('장비 종류', { exact: true }).selectOption('item');
        const equipment = picker.getByLabel('장비', { exact: true });
        // 목록을 click과 Escape로 여닫지 않는다. macOS에서는 Escape가 페이지까지 전달되어 명령 입력 창이 닫힌다.
        expect(
            await equipment
                .locator('option')
                .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))
        ).toEqual(['None', ...expectedKeys]);
        await expect(equipment.locator('option').nth(1)).toHaveText('환약(치료)');
        await equipment.selectOption('che_훈련_청주');
        await equipment.focus();
        await expect(equipment).toBeFocused();
        await page.evaluate(() => document.fonts.ready);
        const artifact = await equipment.evaluate((element) => ({
            rect: element.getBoundingClientRect().toJSON(),
            font: getComputedStyle(element).font,
            color: getComputedStyle(element).color,
            html: element.outerHTML,
            selected: (element as HTMLSelectElement).value,
            documentWidth: document.documentElement.scrollWidth,
        }));
        expect(artifact.documentWidth).toBeLessThanOrEqual(viewport.width);
        await writeFile(
            test.info().outputPath(`equipment-order-${viewport.name}.json`),
            JSON.stringify(artifact, null, 2)
        );
        await picker.screenshot({ path: test.info().outputPath(`equipment-order-${viewport.name}.png`) });
        const request = page.waitForRequest((entry) => entry.url().includes('turns.reserved.setGeneral'));
        await picker.getByRole('button', { name: / 입력$/ }).click();
        expect(JSON.stringify((await request).postDataJSON())).toContain('"itemCode":"che_훈련_청주"');
    });

    test(`reserves owned unique equipment sales and preserves the slot brief on ${viewport.name}`, async ({ page }) => {
        const items = buildEquipmentTradeItemOptions({
            configConst: {},
            itemModules: [
                {
                    key: 'owned_unique',
                    slot: 'item',
                    name: '옥벽(보물)',
                    info: '보유 유니크',
                    cost: 10001,
                    reqSecu: 0,
                    buyable: false,
                },
            ],
            currentSecurity: 0,
            generalGold: 0,
            ownedItems: { horse: null, weapon: null, book: null, item: 'owned_unique' },
        });
        const state: NavigationFixture = {
            officerLevel: 5,
            permission: 2,
            nationLevel: 3,
            stage: 0,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
            draftCommandTable: true,
            equipmentItemOptions: items.item.map((option) => ({ ...option, value: String(option.value) })),
            reservedTurns: Array.from({ length: 30 }, (_, index) => ({ index, action: '휴식', args: {} })),
        };
        await installFixture(page, state);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await waitForMain(page);
        await page.getByRole('button', { name: '1턴 명령 입력', exact: true }).click();
        const picker = page.getByTestId('command-picker');
        await picker.getByRole('button', { name: '국가', exact: true }).click();
        await picker.getByRole('button', { name: '장비 매매', exact: true }).click();
        await picker.getByLabel('장비 종류', { exact: true }).selectOption('item');
        const equipment = picker.getByLabel('장비', { exact: true });
        // 목록을 click과 Escape로 여닫지 않는다. macOS에서는 Escape가 페이지까지 전달되어 명령 입력 창이 닫힌다.
        await equipment.selectOption({ label: '옥벽(보물) 판매' });
        await expect(equipment).toHaveValue('None');
        await expect(equipment.locator('option')).toHaveText(['옥벽(보물) 판매']);
        await expect(picker).toContainText('소유 물품 판매 · 판매가 5,000금');
        await equipment.focus();
        await expect(equipment).toBeFocused();
        await page.evaluate(() => document.fonts.ready);
        const geometry = await equipment.evaluate((element) => {
            const style = getComputedStyle(element);
            return {
                rect: element.getBoundingClientRect().toJSON(),
                font: style.font,
                color: style.color,
                background: style.backgroundColor,
                outline: style.outline,
                html: element.outerHTML,
                documentWidth: document.documentElement.scrollWidth,
            };
        });
        expect(geometry.documentWidth).toBeLessThanOrEqual(viewport.width);
        await writeFile(test.info().outputPath(`owned-sale-${viewport.name}.json`), JSON.stringify(geometry, null, 2));
        await picker.screenshot({ path: test.info().outputPath(`owned-sale-${viewport.name}.png`) });
        const request = page.waitForRequest((request) => request.url().includes('turns.reserved.setGeneralBulk'));
        await picker.getByRole('button', { name: / 입력$/ }).click();
        const payload = (await request).postDataJSON();
        expect(JSON.stringify(payload)).toContain('"itemCode":"None"');
        expect(JSON.stringify(payload)).toContain('"itemType":"item"');
        await expect(page.locator('.action-column [title="【도구】를 판매."]')).toHaveText('【도구】를 판매.');
        await page.reload();
        await expect(page.locator('.action-column [title="【도구】를 판매."]')).toHaveText('【도구】를 판매.');
        await page.screenshot({ path: test.info().outputPath(`owned-sale-brief-${viewport.name}.png`) });
    });

    test(`renders only scenario-scoped equipment items on ${viewport.name}`, async ({ page }) => {
        const state: NavigationFixture = {
            officerLevel: 5,
            permission: 2,
            nationLevel: 3,
            stage: 0,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
            draftCommandTable: true,
            equipmentItemOptions: [
                { value: 'None', label: '판매/해제' },
                {
                    value: 'che_치료_환약',
                    label: '환약',
                    description: '현재 구입 가능 · 가격 100 · 부상 회복',
                },
            ],
            reservedTurns: Array.from({ length: 30 }, (_, index) => ({ index, action: '휴식', args: {} })),
        };
        await installFixture(page, state);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await waitForMain(page);

        await page.getByRole('button', { name: '1턴 명령 입력', exact: true }).click();
        const picker = page.getByTestId('command-picker');
        await picker.getByRole('button', { name: '국가', exact: true }).click();
        await picker.getByRole('button', { name: '장비 매매', exact: true }).click();
        await picker.getByLabel('장비 종류', { exact: true }).selectOption('item');

        const itemSelect = picker.getByLabel('장비', { exact: true });
        await expect(itemSelect.locator('option')).toHaveText(['판매/해제', '환약']);
        await expect(itemSelect.locator('option', { hasText: '비급' })).toHaveCount(0);
        await itemSelect.selectOption('che_치료_환약');
        await expect(picker).toContainText('현재 구입 가능 · 가격 100 · 부상 회복');
        await expect
            .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
            .toBeLessThanOrEqual(viewport.width);
        await picker.screenshot({ path: test.info().outputPath(`scenario-item-shop-${viewport.name}.png`) });
    });
}

test('realtime read-model events skip clock-only work, merge bursts, patch in place, and stop off-route', async ({
    page,
}) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        refreshDelayMs: 300,
        largeCommandTable: true,
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    await expect(page.locator('.general-title')).toContainText('메뉴검증장수');
    await expect
        .poll(() =>
            page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
        .toBe(true);
    expect(
        await page.evaluate(() =>
            (
                window as unknown as {
                    __mainRealtimeStats: () => { authenticated: boolean; credentialInUrl: boolean };
                }
            ).__mainRealtimeStats()
        )
    ).toMatchObject({ authenticated: true, credentialInUrl: false });
    await expect(page.locator('.tournament-status')).toHaveText('토너먼트: 경기 없음');
    await expect(page.locator('[data-navigation-id="tournament"]')).not.toHaveClass(/highlight/u);
    expect(state.dashboardGrantHeaders).toContain(null);

    const captureRefreshLayout = async (phase: string): Promise<void> => {
        if (!autoRefreshArtifactRoot) return;
        await page.evaluate(() => document.fonts.ready);
        const layout = await page.evaluate(() => ({
            url: location.href,
            viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
            cards: Array.from(document.querySelectorAll('[data-main-target="general"], [data-main-target="city"]')).map(
                (element) => {
                    const style = getComputedStyle(element);
                    return {
                        target: element.getAttribute('data-main-target'),
                        bounds: element.getBoundingClientRect().toJSON(),
                        fontFamily: style.fontFamily,
                        fontSize: style.fontSize,
                        color: style.color,
                        backgroundColor: style.backgroundColor,
                        display: style.display,
                    };
                }
            ),
            images: Array.from(document.images).map((image) => ({
                src: image.getAttribute('src'),
                width: image.naturalWidth,
                height: image.naturalHeight,
                complete: image.complete,
                objectFit: getComputedStyle(image).objectFit,
            })),
        }));
        await Promise.all([
            writeFile(resolve(autoRefreshArtifactRoot, `${phase}-layout.json`), JSON.stringify(layout, null, 2)),
            writeFile(resolve(autoRefreshArtifactRoot, `${phase}-dom.html`), await page.content()),
        ]);
    };

    const operationsBeforeTournament = state.operations.length;
    state.stage = 1;
    await emitReadModelInvalidation(page, readModelInvalidation({ tournament: true }));
    await expect
        .poll(() => state.operations.slice(operationsBeforeTournament), { timeout: 3_000 })
        .toEqual(['dashboard.getContextBundleDelta', 'tournament.getState']);
    await expect(page.locator('.tournament-status')).toHaveText('토너먼트: 참가 모집중');
    await expect(page.locator('[data-navigation-id="tournament"]')).toHaveClass(/highlight/u);
    expect(state.dashboardGrantHeaders?.at(-1)).toBe(fixtureRealtimeAccessGrant);

    await page.evaluate(() => {
        const general = document.querySelector('[data-main-target="general"]');
        const city = document.querySelector('[data-main-target="city"]');
        if (!general || !city) throw new Error('refresh probe targets missing');
        const probe = {
            general,
            city,
            generalMutations: 0,
            cityMutations: 0,
            vueMeasures: [] as string[],
        };
        new MutationObserver((records) => (probe.generalMutations += records.length)).observe(general, {
            childList: true,
            subtree: true,
            characterData: true,
        });
        new MutationObserver((records) => (probe.cityMutations += records.length)).observe(city, {
            childList: true,
            subtree: true,
            characterData: true,
        });
        Object.defineProperty(window, '__mainRefreshProbe', { configurable: true, value: probe });
        performance.clearMarks();
        performance.clearMeasures();
        new PerformanceObserver((entries) => {
            probe.vueMeasures.push(...entries.getEntries().map((entry) => entry.name));
        }).observe({ entryTypes: ['measure'] });
    });

    await captureRefreshLayout('before-refresh');
    const callsBeforeRefresh = state.generalMeCalls;
    const operationsBeforeClockOnly = state.operations.length;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(state.operations.slice(operationsBeforeClockOnly)).toEqual([]);

    const operationsBeforeChangedBurst = state.operations.length;
    state.generalName = '부드럽게갱신된장수';
    state.refreshDelayMs = 1_000;
    await page.evaluate(() => {
        const emit = (window as unknown as { __emitMainRealtime: (type: string, payload: unknown) => void })
            .__emitMainRealtime;
        for (let index = 0; index < 100; index += 1) {
            emit('readModelInvalidated', {
                invalidation: {
                    context: true,
                    lobby: false,
                    map: false,
                    commands: true,
                    contacts: false,
                    boardAccess: true,
                    reservedTurns: false,
                    records: false,
                    frontStatus: false,
                    tournament: false,
                },
            });
        }
    });

    const manualRefresh = page.getByRole('button', { name: '갱 신' });
    await expect(manualRefresh).toHaveAttribute('aria-busy', 'true');
    await expect(manualRefresh).toBeEnabled();
    await manualRefresh.click();
    await expect(page.getByTestId('game-toast')).toContainText('이미 정보를 갱신하고 있습니다.');
    if (autoRefreshArtifactRoot) {
        await page.screenshot({
            path: resolve(autoRefreshArtifactRoot, 'auto-refresh-busy-feedback.png'),
            fullPage: true,
        });
    }

    await expect.poll(() => state.generalMeCalls, { timeout: 3_000 }).toBe(callsBeforeRefresh + 1);
    state.refreshDelayMs = 300;
    await expect(page.locator('[data-main-target="general"] .skeleton-line')).toHaveCount(0);
    await expect(page.locator('[data-main-target="city"] .skeleton-line')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '갱 신' })).toHaveAttribute('aria-busy', 'false');
    expect(state.generalMeCalls).toBe(callsBeforeRefresh + 1);
    await expect(page.locator('.general-title')).toContainText('부드럽게갱신된장수');
    const changedOperations = state.operations.slice(operationsBeforeChangedBurst);
    expect(changedOperations).toEqual(['dashboard.getContextBundleDelta']);
    expect(changedOperations).not.toEqual(
        expect.arrayContaining([
            'general.me',
            'turns.getCommandTable',
            'board.getAccess',
            'lobby.info',
            'world.getMap',
            'messages.getRecent',
            'messages.getContacts',
            'general.getRecentRecords',
            'general.getFrontStatus',
            'turns.reserved.getGeneral',
        ])
    );
    const initialBundle = state.dashboardResponses?.find(
        (entry) => entry.contextKind === 'snapshot' && entry.commandTableKind === 'snapshot'
    );
    const realtimeBundle = state.dashboardResponses?.find(
        (entry) => entry.contextKind === 'patch' && entry.commandTableKind === 'unchanged'
    );
    expect(initialBundle?.bytes).toBeGreaterThan(5_000);
    expect(realtimeBundle).toMatchObject({
        contextKind: 'patch',
        commandTableKind: 'unchanged',
        boardAccessKind: 'unchanged',
    });
    expect(realtimeBundle?.bytes).toBeLessThan(1_000);
    const dashboardTransport = state.trpcRequests?.find(
        ({ operations, body }) =>
            operations.includes('dashboard.getContextBundleDelta') && JSON.stringify(body).includes('knownSource')
    );
    expect(dashboardTransport).toMatchObject({ method: 'POST' });
    expect(new URL(dashboardTransport?.url ?? '').searchParams.has('input')).toBe(false);
    expect(dashboardTransport?.body).toBeTruthy();
    expect(state.trpcRequests?.every(({ method }) => method === 'POST')).toBe(true);
    expect(
        state.dashboardRequests?.find(
            (request) =>
                request.forceSnapshot !== true &&
                request.include?.context === true &&
                request.known?.context === CONTEXT_INITIAL_REVISION
        )?.knownSource
    ).toEqual({
        context: CONTEXT_INITIAL_REVISION,
        commandTable: COMMAND_TABLE_REVISION,
        boardAccess: BOARD_ACCESS_REVISION,
    });

    const operationsBeforeSurvey = state.operations.length;
    await page.evaluate(() => {
        (window as unknown as { __emitMainRealtime: (type: string, payload: unknown) => void }).__emitMainRealtime(
            'readModelInvalidated',
            {
                invalidation: {
                    context: false,
                    lobby: false,
                    map: false,
                    commands: false,
                    contacts: false,
                    boardAccess: false,
                    reservedTurns: false,
                    records: false,
                    frontStatus: true,
                    tournament: false,
                },
            }
        );
    });
    await expect
        .poll(() => state.operations.slice(operationsBeforeSurvey), { timeout: 3_000 })
        .toEqual(['dashboard.getContextBundleDelta', 'general.getFrontStatus']);
    expect(state.dashboardRequests?.at(-1)?.knownSource?.context).toBe('EEEEEEEEEEEEEEEEEEEEEE');

    const profile = await page.evaluate(() => {
        const probe = (
            window as unknown as {
                __mainRefreshProbe: {
                    general: Element;
                    city: Element;
                    generalMutations: number;
                    cityMutations: number;
                    vueMeasures: string[];
                };
            }
        ).__mainRefreshProbe;
        return {
            generalMounted: probe.general === document.querySelector('[data-main-target="general"]'),
            cityMounted: probe.city === document.querySelector('[data-main-target="city"]'),
            generalMutations: probe.generalMutations,
            cityMutations: probe.cityMutations,
            vueMeasures: probe.vueMeasures.filter((name) => /render|patch/u.test(name)),
        };
    });
    await captureRefreshLayout('after-refresh');
    expect(profile.generalMounted).toBe(true);
    expect(profile.cityMounted).toBe(true);
    expect(profile.generalMutations).toBeGreaterThan(0);
    expect(profile.cityMutations).toBe(0);
    if (!productionBundle) {
        expect(profile.vueMeasures.some((name) => name.includes('GeneralBasicCard'))).toBe(true);
        expect(profile.vueMeasures.some((name) => name.includes('CityBasicCard'))).toBe(false);
    }
    if (autoRefreshArtifactRoot) {
        await Promise.all([
            page.screenshot({ path: resolve(autoRefreshArtifactRoot, 'auto-refresh-complete.png'), fullPage: true }),
            writeFile(
                resolve(autoRefreshArtifactRoot, 'profile.json'),
                `${JSON.stringify(
                    {
                        emittedTurnEvents: 100,
                        selectiveGeneralRefreshes: state.generalMeCalls - callsBeforeRefresh,
                        responseBytes: {
                            initialSnapshot: initialBundle?.bytes ?? null,
                            realtimeDelta: realtimeBundle?.bytes ?? null,
                            reductionPercent:
                                initialBundle && realtimeBundle
                                    ? Number(((1 - realtimeBundle.bytes / initialBundle.bytes) * 100).toFixed(2))
                                    : null,
                        },
                        responseKinds: realtimeBundle ?? null,
                        inFlightSkeletons: { general: 0, city: 0 },
                        ...profile,
                    },
                    null,
                    2
                )}\n`
            ),
        ]);
    }

    const callsBeforeDefence = state.generalMeCalls;
    state.cityDefence = 900;
    state.contextRevision = 'I'.repeat(22);
    state.contextOperations = [{ op: 'replace', path: '/city/defence', value: 900 }];
    state.commandTableRevision = 'J'.repeat(22);
    state.commandBlockedCount = 1;
    state.commandTableOperations = [
        { op: 'replace', path: '/general/0/values/0/possible', value: false },
        { op: 'replace', path: '/general/0/values/0/status', value: 'blocked' },
    ];
    await emitReadModelInvalidation(page, readModelInvalidation({ context: true, commands: true }));
    await expect.poll(() => state.generalMeCalls, { timeout: 4_000 }).toBe(callsBeforeDefence + 1);
    await expect(page.locator('[data-city-progress="수비"] .city-progress__text')).toHaveText('900 / 2,000');

    const callsBeforeTax = state.generalMeCalls;
    state.nationRate = 25;
    state.contextRevision = 'K'.repeat(22);
    state.contextOperations = [{ op: 'replace', path: '/nation/rate', value: 25 }];
    state.commandTableRevision = 'L'.repeat(22);
    state.commandBlockedCount = 2;
    state.commandTableOperations = [
        { op: 'replace', path: '/general/0/values/1/possible', value: false },
        { op: 'replace', path: '/general/0/values/1/status', value: 'blocked' },
    ];
    await emitReadModelInvalidation(page, readModelInvalidation({ context: true, commands: true, boardAccess: true }));
    await expect.poll(() => state.generalMeCalls, { timeout: 4_000 }).toBe(callsBeforeTax + 1);

    const callsBeforeCityState = state.generalMeCalls;
    const operationsBeforeCityState = state.operations.length;
    state.cityState = 5;
    state.contextRevision = 'M'.repeat(22);
    state.contextOperations = [{ op: 'replace', path: '/city/state', value: 5 }];
    state.commandTableRevision = 'N'.repeat(22);
    state.commandBlockedCount = 3;
    state.commandTableOperations = [
        { op: 'replace', path: '/general/0/values/2/possible', value: false },
        { op: 'replace', path: '/general/0/values/2/status', value: 'blocked' },
    ];
    await emitReadModelInvalidation(page, readModelInvalidation({ context: true, map: true, commands: true }));
    await expect.poll(() => state.generalMeCalls, { timeout: 4_000 }).toBe(callsBeforeCityState + 1);
    await expect(page.locator('.city-base .city-state img')).toHaveAttribute('src', /event5\.gif$/u);
    expect(state.operations.slice(operationsBeforeCityState).sort()).toEqual(
        ['dashboard.getContextBundleDelta', 'world.getMap'].sort()
    );

    const callsBeforeFallback = state.generalMeCalls;
    const forcedBeforeFallback = state.forceSnapshotCalls ?? 0;
    state.generalName = 'snapshot복구장수';
    state.contextRevision = 'O'.repeat(22);
    state.contextOperations = [{ op: 'replace', path: '/missing/value', value: 'invalid-delta' }];
    state.commandTableOperations = [];
    await emitReadModelInvalidation(page, readModelInvalidation({ context: true, commands: true, boardAccess: true }));
    await expect.poll(() => state.generalMeCalls, { timeout: 4_000 }).toBe(callsBeforeFallback + 2);
    expect(state.forceSnapshotCalls).toBe(forcedBeforeFallback + 1);
    await expect(page.locator('.general-title')).toContainText('snapshot복구장수');
    await expect(page.locator('.game-feedback')).toHaveCount(0);
    await expect(page.locator('[data-main-target="general"] .skeleton-line')).toHaveCount(0);
    await expect(page.locator('[data-main-target="city"] .skeleton-line')).toHaveCount(0);
    expect(
        await page.evaluate(() => {
            const probe = (
                window as unknown as {
                    __mainRefreshProbe: { general: Element; city: Element };
                }
            ).__mainRefreshProbe;
            return {
                generalMounted: probe.general === document.querySelector('[data-main-target="general"]'),
                cityMounted: probe.city === document.querySelector('[data-main-target="city"]'),
            };
        })
    ).toEqual({ generalMounted: true, cityMounted: true });

    await page.locator(`a[href="${basePath}/board"]`).first().click();
    await page.waitForURL(`**${basePath}/board`);
    expect(
        await page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
    ).toBe(false);
    const callsAfterLeavingMain = state.generalMeCalls;
    await page.evaluate(() => {
        (window as unknown as { __emitMainRealtime: (type: string, payload: unknown) => void }).__emitMainRealtime(
            'readModelInvalidated',
            {
                invalidation: {
                    context: true,
                    lobby: false,
                    map: false,
                    commands: true,
                    contacts: false,
                    boardAccess: true,
                    reservedTurns: false,
                    records: false,
                    frontStatus: false,
                    tournament: false,
                },
            }
        );
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(state.generalMeCalls).toBe(callsAfterLeavingMain);
});

test('access limit stops automatic main refresh and closes realtime until a manual retry can pass', async ({
    page,
}) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        accessLimitAfterCalls: 1,
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    await expect
        .poll(() =>
            page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
        .toBe(true);

    const operationsBeforeLimit = state.operations.length;
    await page.evaluate(
        (invalidation) => {
            (window as unknown as { __emitMainRealtime: (type: string, payload: unknown) => void }).__emitMainRealtime(
                'readModelInvalidated',
                { invalidation, refreshGrant: 'expired-grant' }
            );
        },
        readModelInvalidation({ records: true, map: true })
    );

    await expect(page.getByRole('alert')).toContainText('접속 제한중입니다.');
    await expect
        .poll(() =>
            page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
        .toBe(false);
    expect(state.operations.slice(operationsBeforeLimit)).toEqual(['dashboard.getContextBundleDelta']);

    const operationsAfterLimit = state.operations.length;
    await emitReadModelInvalidation(page, readModelInvalidation({ context: true, commands: true }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(state.operations).toHaveLength(operationsAfterLimit);

    state.accessLimitAfterCalls = undefined;
    await page.getByRole('button', { name: '갱 신' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect
        .poll(() =>
            page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
        .toBe(true);
    expect(state.dashboardGrantHeaders?.at(-1)).toBeNull();
});

test('global activity, world history, and a month boundary refresh their visible main slices', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    await expect
        .poll(() =>
            page.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
        .toBe(true);

    state.globalRecords = [
        { id: 4, text: '자동 갱신된 장수 동향' },
        { id: 3, text: '장수 동향 기록' },
    ];
    const operationsBeforeGlobal = state.operations.length;
    await emitReadModelInvalidation(page, readModelInvalidation({ records: true }));
    await expect(page.locator('[data-main-target="global-records"]')).toContainText('자동 갱신된 장수 동향');
    expect(state.operations.slice(operationsBeforeGlobal)).toEqual([
        'dashboard.getContextBundleDelta',
        'general.getRecentRecords',
    ]);

    state.worldHistory = [
        { id: 5, text: '자동 갱신된 중원 정세' },
        { id: 1, text: '중원 정세 기록' },
    ];
    const operationsBeforeHistory = state.operations.length;
    await emitReadModelInvalidation(page, readModelInvalidation({ records: true }));
    await expect(page.locator('[data-main-target="world-history"]')).toContainText('자동 갱신된 중원 정세');
    expect(state.operations.slice(operationsBeforeHistory)).toEqual([
        'dashboard.getContextBundleDelta',
        'general.getRecentRecords',
    ]);

    state.currentMonth = 2;
    const operationsBeforeMonth = state.operations.length;
    await page.evaluate(
        (invalidation) => {
            (window as unknown as { __emitMainRealtime: (type: string, payload: unknown) => void }).__emitMainRealtime(
                'readModelInvalidated',
                {
                    invalidation,
                }
            );
        },
        readModelInvalidation({ lobby: true, map: true, commands: true })
    );
    await expect(page.getByText('현재: 185년 2월')).toBeVisible();
    await expect(page.locator('.map-viewer')).toContainText('185年 2月');
    expect(state.operations.slice(operationsBeforeMonth).sort()).toEqual(
        ['dashboard.getContextBundleDelta', 'lobby.info', 'world.getMap'].sort()
    );
});

test('seasonal map decodes the next background and crossfades it without remounting map content', async ({ page }) => {
    const useRealAssets = process.env.SAMMO_E2E_REAL_MAP_ASSETS === '1';
    let releaseInitialImages: () => void = () => undefined;
    const initialImageGate = new Promise<void>((resolveGate) => {
        releaseInitialImages = resolveGate;
    });
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        currentMonth: 3,
        validMapImages: true,
        mapImageGate: useRealAssets ? undefined : initialImageGate,
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    await waitForMainRealtime(page);

    const map = page.locator('[data-main-target="map"] .map-viewer').first();
    if (!useRealAssets) {
        await expect(map.locator('.skeleton-line')).toHaveCount(4);
        await expect(map.locator('.map-area')).toHaveCount(0);
        releaseInitialImages();
        state.mapImageGate = undefined;
    }

    const currentLayer = map.locator('[data-map-background-layer="current"]');
    const outgoingLayer = map.locator('[data-map-background-layer="outgoing"]');
    await expect(currentLayer.locator('img')).toHaveAttribute('src', /bg_spring\.jpg/u);
    await expect(map.locator('.map-area')).toBeVisible();
    await expect
        .poll(() => state.imageRequests?.some((url) => url.endsWith('/game/map/che/bg_summer.jpg')) ?? false)
        .toBe(true);

    const initialGeometry = await map.locator('.map-area').evaluate((area) => {
        const rect = area.getBoundingClientRect();
        const road = area.querySelector('.map-bgroad');
        const city = area.querySelector('.city-base');
        Object.defineProperty(window, '__mapSeasonTransitionProbe', {
            configurable: true,
            value: { area, road, city },
        });
        return { width: rect.width, height: rect.height };
    });
    expect(initialGeometry).toEqual({ width: 700, height: 500 });

    if (mapSeasonArtifactRoot) {
        await mkdir(mapSeasonArtifactRoot, { recursive: true });
        await map.screenshot({ path: resolve(mapSeasonArtifactRoot, 'season-spring-initial.png') });
    }

    state.currentMonth = 4;
    await emitReadModelInvalidation(page, readModelInvalidation({ lobby: true, map: true }));
    await expect(map).toContainText('185年 4月');
    await expect(outgoingLayer).toHaveClass(/is-transitioning/u);
    await expect(outgoingLayer).toHaveCSS('transition-duration', '0.48s');
    let midpointOpacity = 0;
    await expect
        .poll(
            async () => {
                midpointOpacity = Number.parseFloat(
                    await outgoingLayer.evaluate((element) => getComputedStyle(element).opacity)
                );
                return midpointOpacity > 0 && midpointOpacity < 1;
            },
            { intervals: [16, 16, 16, 16, 16, 16], timeout: 350 }
        )
        .toBe(true);
    await expect(currentLayer.locator('img')).toHaveAttribute('src', /bg_summer\.jpg/u);
    await expect(outgoingLayer.locator('img')).toHaveAttribute('src', /bg_spring\.jpg/u);
    if (mapSeasonArtifactRoot) {
        await map.screenshot({ path: resolve(mapSeasonArtifactRoot, 'season-spring-to-summer-midpoint.png') });
    }

    await expect(outgoingLayer).not.toHaveClass(/is-transitioning/u);
    await expect(outgoingLayer.locator('img')).toHaveCount(0);
    const finalState = await map.locator('.map-area').evaluate((area) => {
        const probe = (
            window as unknown as {
                __mapSeasonTransitionProbe: { area: Element; road: Element | null; city: Element | null };
            }
        ).__mapSeasonTransitionProbe;
        const rect = area.getBoundingClientRect();
        return {
            areaMounted: probe.area === area,
            roadMounted: probe.road === area.querySelector('.map-bgroad'),
            cityMounted: probe.city === area.querySelector('.city-base'),
            width: rect.width,
            height: rect.height,
        };
    });
    expect(finalState).toEqual({
        areaMounted: true,
        roadMounted: true,
        cityMounted: true,
        width: 700,
        height: 500,
    });
    if (mapSeasonArtifactRoot) {
        await map.screenshot({ path: resolve(mapSeasonArtifactRoot, 'season-summer-complete.png') });
    }

    await page.setViewportSize({ width: 500, height: 900 });
    await expect
        .poll(() =>
            map.locator('.map-area').evaluate((area) => {
                const rect = area.getBoundingClientRect();
                return { width: rect.width, height: rect.height };
            })
        )
        .toEqual({ width: 500, height: 357.140625 });
    await map.locator('.map-area').evaluate((area) => {
        Object.defineProperty(window, '__mobileMapSeasonTransitionProbe', {
            configurable: true,
            value: area,
        });
    });

    state.currentMonth = 7;
    await emitReadModelInvalidation(page, readModelInvalidation({ lobby: true, map: true }));
    await expect(map).toContainText('185年 7月');
    await expect(currentLayer.locator('img')).toHaveAttribute('src', /bg_fall\.jpg/u);
    await expect(outgoingLayer).not.toHaveClass(/is-transitioning/u);
    await expect(outgoingLayer.locator('img')).toHaveCount(0);
    expect(
        await map.locator('.map-area').evaluate((area) => {
            const probe = (window as unknown as { __mobileMapSeasonTransitionProbe: Element })
                .__mobileMapSeasonTransitionProbe;
            const rect = area.getBoundingClientRect();
            return {
                areaMounted: probe === area,
                width: rect.width,
                height: rect.height,
            };
        })
    ).toEqual({ areaMounted: true, width: 500, height: 357.140625 });
    if (mapSeasonArtifactRoot) {
        await map.screenshot({ path: resolve(mapSeasonArtifactRoot, 'season-fall-mobile-complete.png') });
    }
});

test('reduced-motion map swaps the decoded seasonal background without a fade', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        currentMonth: 3,
        validMapImages: true,
    };
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    await waitForMainRealtime(page);

    const map = page.locator('[data-main-target="map"] .map-viewer').first();
    const currentLayer = map.locator('[data-map-background-layer="current"]');
    const outgoingLayer = map.locator('[data-map-background-layer="outgoing"]');
    await expect(currentLayer.locator('img')).toHaveAttribute('src', /bg_spring\.jpg/u);
    await outgoingLayer.evaluate((outgoing) => {
        let transitionCount = 0;
        const observer = new MutationObserver(() => {
            if (outgoing.classList.contains('is-transitioning')) transitionCount += 1;
        });
        observer.observe(outgoing, { attributes: true, attributeFilter: ['class'] });
        Object.defineProperty(window, '__reducedMotionMapProbe', {
            configurable: true,
            value: {
                observer,
                get transitionCount() {
                    return transitionCount;
                },
            },
        });
    });

    state.currentMonth = 4;
    await emitReadModelInvalidation(page, readModelInvalidation({ lobby: true, map: true }));
    await expect(map).toContainText('185年 4月');
    await expect(currentLayer.locator('img')).toHaveAttribute('src', /bg_summer\.jpg/u);
    await page.waitForTimeout(100);
    await expect(outgoingLayer).not.toHaveClass(/is-transitioning/u);
    await expect(outgoingLayer.locator('img')).toHaveCount(0);
    expect(
        await outgoingLayer.evaluate(() => {
            const probe = (
                window as unknown as {
                    __reducedMotionMapProbe: { observer: MutationObserver; transitionCount: number };
                }
            ).__reducedMotionMapProbe;
            probe.observer.disconnect();
            return probe.transitionCount;
        })
    ).toBe(0);
});

test('seasonless map keeps its fixed background and does not start a month-boundary crossfade', async ({ page }) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        currentMonth: 3,
        mapName: 'ludo_rathowm',
        validMapImages: true,
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    await page.setViewportSize({ width: 1200, height: 900 });
    await waitForMain(page);
    await waitForMainRealtime(page);

    const map = page.locator('[data-main-target="map"] .map-viewer').first();
    const currentLayer = map.locator('[data-map-background-layer="current"]');
    const outgoingLayer = map.locator('[data-map-background-layer="outgoing"]');
    await expect(currentLayer.locator('img')).toHaveAttribute('src', /map\/ludo_rathowm\/back\.jpg/u);
    await map.locator('.map-area').evaluate((area) => {
        const outgoing = area.querySelector('[data-map-background-layer="outgoing"]');
        let transitionCount = 0;
        const observer = new MutationObserver(() => {
            if (outgoing?.classList.contains('is-transitioning')) transitionCount += 1;
        });
        if (outgoing) observer.observe(outgoing, { attributes: true, attributeFilter: ['class'] });
        Object.defineProperty(window, '__seasonlessMapProbe', {
            configurable: true,
            value: {
                area,
                outgoing,
                observer,
                get transitionCount() {
                    return transitionCount;
                },
            },
        });
    });

    state.currentMonth = 4;
    await emitReadModelInvalidation(page, readModelInvalidation({ lobby: true, map: true }));
    await expect(map).toContainText('185年 4月');
    await page.waitForTimeout(650);

    await expect(currentLayer.locator('img')).toHaveAttribute('src', /map\/ludo_rathowm\/back\.jpg/u);
    await expect(outgoingLayer).not.toHaveClass(/is-transitioning/u);
    await expect(outgoingLayer.locator('img')).toHaveCount(0);
    expect(state.imageRequests?.some((url) => url.includes('/game/map/che/bg_summer.jpg')) ?? false).toBe(false);
    expect(
        await map.locator('.map-area').evaluate((area) => {
            const probe = (
                window as unknown as {
                    __seasonlessMapProbe: {
                        area: Element;
                        observer: MutationObserver;
                        transitionCount: number;
                    };
                }
            ).__seasonlessMapProbe;
            probe.observer.disconnect();
            return { areaMounted: probe.area === area, transitionCount: probe.transitionCount };
        })
    ).toEqual({ areaMounted: true, transitionCount: 0 });
    if (mapSeasonArtifactRoot) {
        await map.screenshot({ path: resolve(mapSeasonArtifactRoot, 'seasonless-ludo-complete.png') });
    }
});

test('opens one realtime stream before a delayed front status and switches on a new season', async ({ page }) => {
    let release!: () => void;
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 1,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        serverId: 'first-season',
        frontStatusGate: new Promise<void>((resolve) => {
            release = resolve;
        }),
    };
    await installRealtimeHarness(page);
    await installFixture(page, state);
    const stats = () =>
        page.evaluate(() =>
            (
                window as unknown as {
                    __mainRealtimeStats: () => { active: boolean; created: number; closed: number };
                }
            ).__mainRealtimeStats()
        );
    try {
        await page.goto('./', { waitUntil: 'domcontentloaded' });
        await expect.poll(() => state.operations).toContain('general.getFrontStatus');
        await waitForMainRealtime(page);
    } finally {
        release();
    }
    await expect(page.locator('.tournament-status')).toHaveText('토너먼트: 참가 모집중');
    expect(state.dashboardRequests?.[0]).toMatchObject({ compactCommandTargets: true, forceSnapshot: true });
    expect(await stats()).toMatchObject({ active: true, created: 1, closed: 0 });

    state.serverId = 'new-season';
    await emitReadModelInvalidation(page, readModelInvalidation({ frontStatus: true }));
    await expect.poll(stats).toMatchObject({ active: true, created: 2, closed: 1 });
});

test('same-account main tabs share one realtime diff and exclude a tab while sync is off', async ({
    context,
    page,
}) => {
    const state: NavigationFixture = {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
    };
    const secondPage = await context.newPage();
    const pages = [page, secondPage];
    for (const currentPage of pages) {
        await currentPage.addInitScript(() => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
        });
        await installRealtimeHarness(currentPage);
        await installFixture(currentPage, state);
        await currentPage.setViewportSize({ width: 1200, height: 900 });
    }

    await Promise.all(pages.map((currentPage) => waitForMain(currentPage)));
    await expect
        .poll(async () => {
            const stats = await Promise.all(
                pages.map((currentPage) =>
                    currentPage.evaluate(() =>
                        (
                            window as unknown as {
                                __mainRealtimeStats: () => { active: boolean; created: number; closed: number };
                            }
                        ).__mainRealtimeStats()
                    )
                )
            );
            return stats.filter((entry) => entry.active).length;
        })
        .toBe(1);

    const activeFlags = await Promise.all(
        pages.map((currentPage) =>
            currentPage.evaluate(() => (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime())
        )
    );
    const leaderIndex = activeFlags.findIndex(Boolean);
    const followerIndex = leaderIndex === 0 ? 1 : 0;
    const leaderPage = pages[leaderIndex];
    const followerPage = pages[followerIndex];
    if (!leaderPage || !followerPage) throw new Error('realtime leader election failed');

    const operationsBeforeTournament = state.operations.length;
    state.stage = 1;
    await emitReadModelInvalidation(leaderPage, readModelInvalidation({ tournament: true }));
    await expect
        .poll(() => state.operations.slice(operationsBeforeTournament), { timeout: 3_000 })
        .toEqual(['dashboard.getContextBundleDelta', 'tournament.getState']);
    await Promise.all(
        pages.map((currentPage) =>
            expect(currentPage.locator('.tournament-status')).toHaveText('토너먼트: 참가 모집중')
        )
    );
    await Promise.all(
        pages.map((currentPage) =>
            expect(currentPage.locator('[data-navigation-id="tournament"]')).toHaveClass(/highlight/u)
        )
    );

    const callsBeforeSharedRefresh = state.generalMeCalls;
    state.generalName = '탭공유갱신장수';
    await leaderPage.evaluate(() => {
        (window as unknown as { __emitMainRealtime: (type: string, payload: unknown) => void }).__emitMainRealtime(
            'readModelInvalidated',
            {
                invalidation: {
                    context: true,
                    lobby: false,
                    map: false,
                    commands: true,
                    contacts: false,
                    boardAccess: true,
                    reservedTurns: false,
                    records: false,
                    frontStatus: false,
                    tournament: false,
                },
            }
        );
    });
    await expect.poll(() => state.generalMeCalls).toBe(callsBeforeSharedRefresh + 1);
    await Promise.all(
        pages.map((currentPage) => expect(currentPage.locator('.general-title')).toContainText('탭공유갱신장수'))
    );

    await followerPage.locator('.layout-desktop .main-turn-controls__auto').click();
    await expect(followerPage.locator('.layout-desktop .main-turn-controls__auto')).toHaveAccessibleName(
        '자동 갱신 OFF'
    );
    const callsBeforeExcludedRefresh = state.generalMeCalls;
    state.generalName = '리더만갱신장수';
    await leaderPage.evaluate(() => {
        (window as unknown as { __emitMainRealtime: (type: string, payload: unknown) => void }).__emitMainRealtime(
            'readModelInvalidated',
            {
                invalidation: {
                    context: true,
                    lobby: false,
                    map: false,
                    commands: true,
                    contacts: false,
                    boardAccess: true,
                    reservedTurns: false,
                    records: false,
                    frontStatus: false,
                    tournament: false,
                },
            }
        );
    });
    await expect.poll(() => state.generalMeCalls).toBe(callsBeforeExcludedRefresh + 1);
    await expect(leaderPage.locator('.general-title')).toContainText('리더만갱신장수');
    await expect(followerPage.locator('.general-title')).toContainText('탭공유갱신장수');

    await followerPage.locator('.layout-desktop .main-turn-controls__auto').click();
    await expect(followerPage.locator('.general-title')).toContainText('리더만갱신장수');
    await expect
        .poll(async () => {
            const flags = await Promise.all(
                pages.map((currentPage) =>
                    currentPage.evaluate(() =>
                        (window as unknown as { __hasMainRealtime: () => boolean }).__hasMainRealtime()
                    )
                )
            );
            return flags.filter(Boolean).length;
        })
        .toBe(1);
});

for (const viewport of [
    { width: 1200, height: 900 },
    { width: 390, height: 844 },
]) {
    test(`turn recovery waits then accelerates and returns to normal speed (${viewport.width}px)`, async ({ page }) => {
        const start = new Date('2026-09-06T07:59:45Z');
        await page.clock.install({ time: start });
        await page.setViewportSize(viewport);
        const state: NavigationFixture = {
            officerLevel: 5,
            permission: 2,
            nationLevel: 3,
            stage: 1,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
            serverTime: '2026-09-06T07:59:40Z',
            serverWallTime: start.toISOString(),
            clockMode: 'realtime',
            clockRunning: false,
            clockStartsAt: '2026-09-06T07:59:50Z',
            turnEngineRunning: true,
            clockRecovery: { startsAt: '2026-09-06T07:59:50Z', endsAt: '2026-09-06T08:00:00Z' },
        };
        await installFixture(page, state);
        await page.goto('./');
        await expect(page.locator('.game-shell__title')).toBeVisible({ timeout: 15_000 });
        await page.evaluate(() => document.fonts.ready);
        const status = page.locator('.execution-status:visible');
        await expect(status).not.toContainText('2배속');
        await page.clock.runFor(5_000);
        await expect(status).toContainText('2배속 · 게임 시간');
        const root = process.env.TURN_RECOVERY_ARTIFACT_DIR;
        const measure = () =>
            status.evaluate((element) => ({
                rect: element.getBoundingClientRect().toJSON(),
                clientWidth: element.clientWidth,
                scrollWidth: element.scrollWidth,
                font: getComputedStyle(element).font,
                lineHeight: getComputedStyle(element).lineHeight,
                text: element.textContent,
            }));
        const before = await measure();
        expect(before.scrollWidth).toBeLessThanOrEqual(before.clientWidth + 1);
        if (root) {
            await mkdir(root, { recursive: true });
            await page.screenshot({ path: resolve(root, `recovering-${viewport.width}.png`), fullPage: true });
        }
        await page.clock.runFor(10_000);
        await expect(status).not.toContainText('2배속');
        await expect(status).toContainText('17:00');
        const after = await measure();
        expect(after.scrollWidth).toBeLessThanOrEqual(after.clientWidth + 1);
        if (root) {
            await page.screenshot({ path: resolve(root, `normal-${viewport.width}.png`), fullPage: true });
            await writeFile(
                resolve(root, `geometry-${viewport.width}.json`),
                JSON.stringify({ viewport, before, after }, null, 2)
            );
        }
    });
}

for (const viewport of [
    { width: 1200, height: 900 },
    { width: 390, height: 844 },
]) {
    test(`NPC message portraits resolve stored and new scenario icons at ${viewport.width}px`, async ({
        page,
    }, testInfo) => {
        const picture = '롤시나리오/다이애나.png';
        const iconUrl = `https://sam-image.hided.net/icons/${picture.split('/').map(encodeURIComponent).join('/')}`;
        const asset = await readFile(resolve(process.cwd(), '../../../image/icons', picture));
        const defaultAsset = await readFile(resolve(process.cwd(), '../../../image/icons/default.jpg'));
        const state: NavigationFixture = {
            officerLevel: 1,
            permission: 0,
            nationLevel: 1,
            stage: 0,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
            messages: {
                ...emptyMessages(0),
                public: [picture, `https://sam-image.hided.net/icons/${picture}`, ''].map((icon, index) => ({
                    id: 801 + index,
                    text: '새로운 달이 떠오르고 있다.',
                    time: '2026-09-07 12:00:00',
                    msgType: 'public',
                    src: {
                        generalId: 22 + index,
                        generalName: index === 2 ? '유저' : '다이애나',
                        nationId: 1,
                        nationName: '위',
                        color: '#008000',
                        icon,
                    },
                    dest: null,
                    option: {},
                })),
            },
        };
        await installFixture(page, state);
        await page.route('https://sam-image.hided.net/icons/**', (route) =>
            route.fulfill({
                contentType: route.request().url() === iconUrl ? 'image/png' : 'image/jpeg',
                body: route.request().url() === iconUrl ? asset : defaultAsset,
            })
        );
        await page.setViewportSize(viewport);
        await waitForMain(page);
        const measurements = [];
        for (const id of [801, 802, 803]) {
            const icon = page.locator(`.msg-plate[data-id="${id}"]:visible img.general-icon`).first();
            await expect(icon).toBeVisible();
            await expect
                .poll(() => icon.evaluate((element) => (element as HTMLImageElement).naturalWidth))
                .toBe(id === 803 ? 64 : 128);
            const result = await icon.evaluate((element) => {
                const image = element as HTMLImageElement;
                const rect = image.getBoundingClientRect();
                return {
                    src: image.src,
                    width: rect.width,
                    height: rect.height,
                    naturalWidth: image.naturalWidth,
                    naturalHeight: image.naturalHeight,
                    objectFit: getComputedStyle(image).objectFit,
                };
            });
            expect(result.src).toBe(id === 803 ? 'https://sam-image.hided.net/icons/default.jpg' : iconUrl);
            expect(result.width).toBe(64);
            expect(result.height).toBe(64);
            measurements.push(result);
        }
        await page.reload();
        await expect(page.locator('.msg-plate[data-id="801"]:visible img').first()).toHaveAttribute('src', iconUrl);
        await writeFile(testInfo.outputPath('icon-geometry.json'), JSON.stringify({ viewport, measurements }, null, 2));
        await writeFile(
            testInfo.outputPath('messages.html'),
            await page
                .locator('.msg-plate[data-id="801"]:visible')
                .first()
                .evaluate((el) => el.outerHTML)
        );
        await page.screenshot({ path: testInfo.outputPath('npc-message-icons.png'), fullPage: true });
    });
}

for (const role of [
    { name: '군주', officerLevel: 12, permission: 4 },
    { name: '외교권자', officerLevel: 1, permission: 4 },
    { name: '조언자', officerLevel: 1, permission: 3 },
    { name: '일반 장수', officerLevel: 1, permission: 0 },
]) {
    for (const width of [1200, 390]) {
        test(`diplomacy arrival notice ${role.name} ${width}`, async ({ page }, testInfo) => {
            const state: NavigationFixture = {
                ...role,
                nationLevel: 3,
                stage: 0,
                npcMode: 1,
                latestVote: null,
                generalMeCalls: 0,
                operations: [],
                messages: { ...emptyMessages(role.permission), nationId: 1 },
            };
            await installRealtimeHarness(page);
            await installFixture(page, state);
            await page.setViewportSize({ width, height: 900 });
            await waitForMain(page);
            await waitForMainRealtime(page);
            const notice = page.getByTestId('diplomacy-message-notice');
            const message = (id: number, sourceNation = 2, option: Record<string, unknown> | null = null) => ({
                ...privateMessage(id, 9),
                msgType: 'diplomacy',
                src: { ...privateMessage(id, 9).src, nationId: sourceNation },
                text: id === 50 ? '외교 문서가 도착했습니다.' : '불가침 제의 서신',
                option,
            });
            state.messages = { ...emptyMessages(role.permission), nationId: 1, diplomacy: [message(49, 1)] };
            await emitMessagesInvalidation(page);
            await expect(notice).toHaveCount(0);
            for (const id of [50, 51]) {
                state.messages = {
                    ...emptyMessages(role.permission),
                    nationId: 1,
                    diplomacy: [message(id, 2, id === 51 ? { action: 'noAggression' } : null)],
                };
                const before = state.operations.filter((op) => op === 'messages.getRecent').length;
                await emitMessagesInvalidation(page);
                await expect
                    .poll(() => state.operations.filter((op) => op === 'messages.getRecent').length)
                    .toBeGreaterThan(before);
                if (role.permission < 3) {
                    await expect(notice).toHaveCount(0);
                    continue;
                }
                await expect(notice).toContainText('새로운 외교 메시지가 도착했습니다.');
                await emitMessagesInvalidation(page);
                await expect(notice).toHaveCount(1);
                const titleVisible = await notice.locator('strong').evaluate((el) => {
                    const r = el.getBoundingClientRect();
                    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                    return hit === el || el.contains(hit);
                });
                expect(titleVisible).toBe(true);

                await testInfo.attach(`diplomacy-${id}.png`, {
                    body: await notice.screenshot(),
                    contentType: 'image/png',
                });
                const geometry = await notice.evaluate((el) => {
                    const r = el.getBoundingClientRect();
                    return {
                        x: r.x,
                        y: r.y,
                        width: r.width,
                        height: r.height,
                        font: getComputedStyle(el).font,
                        html: el.outerHTML,
                    };
                });
                expect(geometry.x).toBeGreaterThanOrEqual(0);
                expect(geometry.x + geometry.width).toBeLessThanOrEqual(width);
                await testInfo.attach(`diplomacy-${id}.json`, {
                    body: JSON.stringify(geometry),
                    contentType: 'application/json',
                });
                await notice.getByRole('button', { name: id === 50 ? '이미읽음' : '보러가기' }).click();
                await expect(notice).toHaveCount(0);
                await expect
                    .poll(() =>
                        state.trpcRequests?.some(
                            ({ operations, body }) =>
                                operations.includes('messages.readLatest') &&
                                JSON.stringify(body).includes('"type":"diplomacy"') &&
                                JSON.stringify(body).includes(`"messageId":${id}`)
                        )
                    )
                    .toBe(true);
            }
            if (role.permission >= 3) {
                state.messages = {
                    ...emptyMessages(role.permission),
                    nationId: 1,
                    private: [privateMessage(60, 9)],
                    diplomacy: [message(60)],
                };
                await emitMessagesInvalidation(page);
                await expect(notice).toBeVisible();
                const privateNotice = page.getByTestId('private-message-notice');
                await expect(privateNotice).toBeVisible();
                const first = await privateNotice.boundingBox();
                const second = await notice.boundingBox();
                expect(second!.y).toBeGreaterThan(first!.y + first!.height);
                await notice.getByRole('button', { name: '외교 메시지 알림 닫기' }).click();
                await emitMessagesInvalidation(page);
                await expect(notice).toHaveCount(0);
                state.messages = { ...emptyMessages(role.permission), nationId: 1, diplomacy: [message(61)] };
                await emitMessagesInvalidation(page);
                await expect(notice).toBeVisible();
                state.messages = {
                    ...emptyMessages(2),
                    nationId: 1,
                    diplomacy: [message(61, 2, { permissionRedacted: true })],
                };
                await emitMessagesInvalidation(page);
                await expect(notice).toHaveCount(0);
            }
        });
    }
}

for (const width of [1200, 390]) {
    test(`message lifecycle states preserve body and prevent stale actions ${width}`, async ({ page }, testInfo) => {
        const makeMessage = (
            id: number,
            option: Record<string, unknown>,
            text = '210년 1월까지 불가침을 제의합니다.'
        ) => ({
            ...privateMessage(id, 9),
            msgType: 'diplomacy',
            src: { ...privateMessage(id, 9).src, nationId: 2 },
            text,
            option: { action: 'noAggression', ...option },
        });
        const state: NavigationFixture = {
            officerLevel: 1,
            permission: 4,
            nationLevel: 3,
            stage: 0,
            npcMode: 1,
            latestVote: null,
            generalMeCalls: 0,
            operations: [],
            messages: {
                ...emptyMessages(4),
                nationId: 1,
                diplomacy: [
                    makeMessage(801, { actionState: 'expired', used: true }),
                    makeMessage(802, { actionState: 'resolved', used: true }),
                    makeMessage(803, { invalid: true }, '삭제된 메시지입니다.'),
                    makeMessage(
                        804,
                        { actionState: 'expired', used: true, permissionRedacted: true },
                        '조회 권한이 없는 외교 메시지입니다.'
                    ),
                    makeMessage(805, { actionState: 'expired', used: true, action: 'stopWar' }, '종전을 제의합니다.'),
                    makeMessage(806, { actionState: 'unavailable', used: true }),
                ],
            },
        };
        await installFixture(page, state);
        await page.setViewportSize({ width, height: 900 });
        await waitForMain(page);
        const mobileButton = page.getByRole('button', { name: '메시지', exact: true });
        if (await mobileButton.isVisible()) await mobileButton.click();
        const expected = [
            [801, '만료된 불가침메시지입니다'],
            [802, '처리 완료된 메시지입니다'],
            [803, '삭제된 메시지입니다'],
            [804, '조회 권한이 없는 외교 메시지입니다.'],
            [805, '만료된 종전 제의 메시지입니다'],
            [806, '더 이상 응답할 수 없는 메시지입니다'],
        ] as const;
        for (const [id, label] of expected) {
            const plate = page.locator(`.msg-plate[data-id="${id}"]:visible`).first();
            await expect(plate).toContainText(label);
            await expect(plate.locator('.message-response')).toHaveCount(0);
            if ([801, 802, 806].includes(id)) await expect(plate).toContainText('210년 1월까지 불가침을 제의합니다.');
            if (id !== 803) await expect(plate).not.toContainText('삭제된 메시지입니다');
            if (id === 804) await expect(plate.locator('.message-action-status')).toHaveCount(0);
        }
        await expect(page.getByTestId('diplomacy-message-notice')).toHaveCount(0);
        await page.reload();
        if (await mobileButton.isVisible()) await mobileButton.click();
        await expect(page.locator('.msg-plate[data-id="801"]:visible').first()).toContainText(
            '만료된 불가침메시지입니다'
        );
        await page.evaluate(() => document.fonts.ready);
        const plates = page.locator('.DiplomacyTalk .msg-plate:visible');
        const geometry = await plates.evaluateAll((elements) =>
            elements.map((el) => {
                const r = el.getBoundingClientRect();
                return {
                    id: el.getAttribute('data-id'),
                    width: r.width,
                    height: r.height,
                    clientHeight: el.clientHeight,
                    scrollHeight: el.scrollHeight,
                    font: getComputedStyle(el).font,
                    html: el.outerHTML,
                };
            })
        );
        expect(geometry.length).toBeGreaterThanOrEqual(6);
        expect(geometry.every((item) => item.height >= 64 && item.scrollHeight <= item.clientHeight)).toBe(true);
        await writeFile(testInfo.outputPath('lifecycle-geometry.json'), JSON.stringify(geometry, null, 2));
        await page
            .locator('.msg-plate[data-id="801"]:visible')
            .first()
            .screenshot({ path: testInfo.outputPath('expired-message.png') });
        await page.screenshot({ path: testInfo.outputPath('lifecycle-page.png'), fullPage: true });
        expect(state.operations.filter((op) => op === 'messages.respond')).toHaveLength(0);
    });
}

for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
]) {
    for (const target of [
        { id: 'finance', chunk: 'NationStratFinanView', path: '/nation/finance' },
        { id: 'nation-cities', chunk: 'NationCitiesView', path: '/nation/cities' },
    ]) {
        test(`recovers a stalled and failed ${target.id} navigation on ${viewport.name}`, async ({
            page,
        }, testInfo) => {
            test.skip(!productionBundle, 'Tests actual production dynamic import failure.');
            await page.setViewportSize(viewport);
            const state: NavigationFixture = {
                officerLevel: 12,
                permission: 4,
                nationLevel: 3,
                stage: 0,
                npcMode: 1,
                generalMeCalls: 0,
                operations: [],
            };
            await installRealtimeHarness(page);
            await installFixture(page, state);
            await page.route(`**${basePath}/api/trpc/**`, async (route) => {
                const ops = operationNames(route);
                if (!ops.some((op) => ['nation.getStratFinan', 'nation.getCityOverview'].includes(op))) {
                    await route.fallback();
                    return;
                }
                const result = ops.map((op) =>
                    response(
                        op === 'nation.getStratFinan'
                            ? {
                                  editable: true,
                                  nationMsg: '',
                                  scoutMsg: '',
                                  nationId: 1,
                                  officerLevel: 12,
                                  year: 185,
                                  month: 1,
                                  nationsList: [],
                                  gold: 1000,
                                  rice: 1000,
                                  income: { gold: { city: 100, war: 0 }, rice: { city: 100, wall: 0 } },
                                  outcome: 0,
                                  policy: { rate: 20, bill: 100, secretLimit: 3, blockScout: false, blockWar: false },
                                  warSettingCnt: { remain: 5, inc: 2, max: 10 },
                              }
                            : {
                                  me: { officerLevel: 12 },
                                  nation: { name: '검증국', color: '#008000' },
                                  cities: [],
                                  generals: [],
                              }
                    )
                );
                await route.fulfill({
                    contentType: 'application/json',
                    body: JSON.stringify(result.length === 1 ? result[0] : result),
                });
            });
            await page.goto('./');
            const link = page.locator(`a[data-navigation-id="${target.id}"]:visible`).first();
            await expect(link).toBeVisible();
            let release: () => void = () => {};
            const hold = new Promise<void>((resolve) => {
                release = resolve;
            });
            let blocked = false;
            await page.route(`**/${target.chunk}-*.js`, async (route) => {
                if (blocked) {
                    await route.continue();
                    return;
                }
                blocked = true;
                await hold;
                await route.abort('failed');
            });
            const pageErrors: string[] = [];
            page.on('pageerror', (error) => pageErrors.push(error.message));
            await link.click();
            const notice = page.getByTestId('game-navigation-notice');
            await expect(notice).toContainText('화면을 여는 중');
            await expect(notice).toContainText('시간이 걸리고', { timeout: 12_000 });
            expect(new URL(page.url()).pathname).toBe(`${basePath}/`);
            release();
            await expect(notice).toContainText('화면을 불러오지 못했습니다');
            await expect(notice.locator('a')).toHaveAttribute('href', `${basePath}${target.path}`);
            await page.evaluate(() => document.fonts.ready);
            const geometry = await notice.evaluate((element) => {
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                return {
                    x: rect.x,
                    y: rect.y,
                    width: rect.width,
                    height: rect.height,
                    position: style.position,
                    color: style.color,
                    background: style.backgroundColor,
                };
            });
            expect(geometry.x).toBeGreaterThanOrEqual(0);
            expect(geometry.x + geometry.width).toBeLessThanOrEqual(viewport.width);
            await page.screenshot({ path: testInfo.outputPath('navigation-failed.png') });
            await writeFile(
                testInfo.outputPath('navigation.json'),
                JSON.stringify({ geometry, pageErrors, url: page.url(), viewport })
            );
            await writeFile(testInfo.outputPath('navigation.html'), await page.content());
            await notice.locator('a').click();
            await expect(page).toHaveURL(new RegExp(`${target.path}$`));
            await expect(notice).toBeHidden();
            await expect(page.locator('main')).toContainText(target.id === 'finance' ? '내무부' : '세 력 도 시');
            expect(pageErrors).toEqual([]);
            await page.screenshot({ path: testInfo.outputPath('navigation-recovered.png') });
        });
    }
}

test('main nation and general cards fill their panels without increasing overflow', async ({ page }, testInfo) => {
    await installFixture(page, {
        officerLevel: 1,
        permission: 0,
        nationLevel: 1,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
    });
    const selector = '[data-main-target="nation"] > .panel-body, [data-main-target="general"] > .panel-body';
    for (const width of [1200, 500, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await waitForMain(page);
        await page.evaluate(() => document.fonts.ready);
        const measure = () =>
            page.locator(selector).evaluateAll((bodies) => ({
                documentWidth: document.documentElement.scrollWidth,
                panels: bodies.map((body) => {
                    const panel = body.parentElement!;
                    const card = body.firstElementChild!;
                    const panelRect = panel.getBoundingClientRect();
                    const cardRect = card.getBoundingClientRect();
                    const style = getComputedStyle(body);
                    return {
                        target: panel.getAttribute('data-main-target'),
                        panel: panelRect.toJSON(),
                        card: cardRect.toJSON(),
                        padding: style.padding,
                        paddingLeft: style.paddingLeft,
                        paddingRight: style.paddingRight,
                        paddingTop: style.paddingTop,
                        paddingBottom: style.paddingBottom,
                        leftInset: cardRect.left - panelRect.left,
                        rightInset: panelRect.right - cardRect.right,
                        overflow: card.scrollWidth - card.clientWidth,
                        text: card.textContent,
                    };
                }),
            }));
        const oldPadding = await page.addStyleTag({ content: `${selector} { padding-inline: 6px !important; }` });
        const before = await measure();
        await page.screenshot({ path: testInfo.outputPath(`info-${width}-before.png`), fullPage: true });
        await oldPadding.evaluate((element) => element.parentNode?.removeChild(element));
        const after = await measure();
        expect(after.documentWidth).toBe(before.documentWidth);
        expect(after.documentWidth).toBeLessThanOrEqual(Math.max(width, 500));
        expect(after.panels).toHaveLength(2);
        for (const [index, panel] of after.panels.entries()) {
            expect(panel.paddingLeft).toBe('0px');
            expect(panel.paddingRight).toBe('0px');
            expect(panel.paddingTop).toBe('6px');
            expect(panel.paddingBottom).toBe('6px');
            expect(panel.leftInset).toBe(0);
            expect(panel.rightInset).toBe(0);
            expect(panel.card.width).toBeCloseTo(before.panels[index]!.card.width + 12, 5);
            expect(panel.panel.height).toBe(before.panels[index]!.panel.height);
            expect(panel.text).toBe(before.panels[index]!.text);
            expect(panel.overflow).toBe(0);
        }
        const strategic = page.locator('[data-nation-basic-card] .strategic');
        await strategic.hover();
        await expect(strategic.getByRole('tooltip')).toBeVisible();
        await strategic.focus();
        await expect(strategic.getByRole('tooltip')).toBeVisible();
        await page.mouse.move(0, 0);
        await strategic.blur();
        await page.screenshot({ path: testInfo.outputPath(`info-${width}-after.png`), fullPage: true });
        await writeFile(testInfo.outputPath(`info-${width}.json`), JSON.stringify({ before, after }, null, 2));
        await writeFile(
            testInfo.outputPath(`info-${width}.html`),
            await page.locator('main').evaluate((element) => element.outerHTML)
        );
    }
});

test('NPC prefixes stay single in the main nation card', async ({ page }, testInfo) => {
    await installFixture(page, {
        officerLevel: 5,
        permission: 2,
        nationLevel: 3,
        stage: 0,
        npcMode: 1,
        generalMeCalls: 0,
        operations: [],
        decoratedNpcChiefs: true,
        validMapImages: true,
    });
    for (const width of [1200, 500]) {
        await page.setViewportSize({ width, height: 900 });
        await waitForMain(page);
        const card = page.locator('[data-nation-basic-card]');
        await expect(card.getByText('ⓖ의병군주', { exact: true })).toBeVisible();
        await expect(card.getByText('ⓤ중립참모', { exact: true })).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await testInfo.attach(`npc-prefix-dom-${width}`, {
            contentType: 'application/json',
            body: JSON.stringify(
                await page.locator('[data-nation-basic-card]').evaluateAll((elements) =>
                    elements.map((element) => ({
                        html: element.outerHTML,
                        rect: element.getBoundingClientRect().toJSON(),
                        fontSize: getComputedStyle(element).fontSize,
                        color: getComputedStyle(element).color,
                    }))
                )
            ),
        });
        await card.screenshot({ path: testInfo.outputPath(`npc-main-prefix-${width}.png`) });
    }
});

test.describe('page exit navigation', () => {
    for (const width of [1000, 500]) {
        test(`page exit policy distinguishes ordinary, modifier, copied and same-tab links at ${width}`, async ({
            page,
            context,
        }, testInfo) => {
            await page.setViewportSize({ width, height: 900 });
            await installFixture(context, {
                officerLevel: 12,
                permission: 4,
                nationLevel: 1,
                stage: 0,
                npcMode: 1,
                generalMeCalls: 0,
                operations: [],
            });
            await waitForMain(page);
            const mainUrl = page.url();
            const survey = page.locator('[data-menu-position="top"] [data-navigation-id="survey"]');
            const href = await survey.getAttribute('href');
            for (const method of ['control', 'middle', 'copy'] as const) {
                const created = context.waitForEvent('page');
                if (method === 'copy') {
                    const copied = await context.newPage();
                    await copied.goto(href!);
                } else {
                    await survey.click(method === 'control' ? { modifiers: ['ControlOrMeta'] } : { button: 'middle' });
                }
                const tab = await created;
                await tab.bringToFront();
                await tab.waitForLoadState('domcontentloaded');
                await expect(tab).toHaveURL(`${basePath}/survey`);
                await expect(tab.locator('.back_bar .back_btn')).toHaveText('돌아가기');
                await tab.reload();
                await expect(tab.locator('.bottom_bar .back_btn')).toHaveText('돌아가기');
                expect(context.pages()).toHaveLength(2);
                await tab.locator('.bottom_bar .back_btn').click();
                await expect(tab).toHaveURL(mainUrl);
                expect(context.pages()).toHaveLength(2);
                await tab.close();
            }
            // The status title intentionally uses the current tab, unlike its menu entry.
            await page.locator('.tournament-status a').click();
            await expect(page).toHaveURL(`${basePath}/tournament`);
            expect(context.pages()).toHaveLength(1);
            await expect(page.getByRole('button', { name: '돌아가기', exact: true }).first()).toBeVisible();
            await page.screenshot({ path: testInfo.outputPath(`same-tab-${width}.png`), fullPage: true });
            await page.getByRole('button', { name: '돌아가기', exact: true }).last().click();
            await expect(page).toHaveURL(mainUrl);
            expect(context.pages()).toHaveLength(1);

            // Retain the auxiliary identity through SPA navigation and a reload.
            const opened = page.waitForEvent('popup');
            await page.locator('[data-navigation-id="tournament"]').click();
            const tab = await opened;
            await expect(tab.getByRole('button', { name: '창 닫기', exact: true }).first()).toBeVisible();
            await tab.getByRole('tab', { name: '베팅장', exact: true }).click();
            await expect(tab).toHaveURL(`${basePath}/betting`);
            await tab.reload();
            await expect(tab.getByRole('button', { name: '창 닫기', exact: true }).last()).toBeVisible();
            const closed = tab.waitForEvent('close');
            await tab
                .getByRole('button', { name: '창 닫기', exact: true })
                .last()
                .click()
                .catch((error: unknown) => {
                    if (!tab.isClosed()) throw error;
                });
            await closed;
            expect(context.pages()).toHaveLength(1);
            expect(page.url()).toBe(mainUrl);
        });
    }

    const exitAuditEntries = [
        'nation-betting',
        'nation-list',
        'general-list',
        'best-general',
        'yearbook',
        'battle-simulator',
        'hall-of-fame',
        'dynasty',
        'traffic',
        'npc-list',
        'survey',
        'meeting',
        'secret-board',
        'troop',
        'diplomacy',
        'personnel',
        'finance',
        'chief-center',
        'npc-control',
        'nation-secret',
        'tournament',
        'tournament-menu',
        'betting',
        'nation-info',
        'nation-cities',
        'nation-generals',
        'global-info',
        'current-city',
        'battle-center',
        'inherit',
        'my-page',
        'auction-resource',
        'auction-resource-menu',
        'auction-unique',
        'my-settings',
    ];
    for (const width of [1000, 500]) {
        test(`all main page exits obey tab policy even when page data fails at ${width}`, async ({
            page,
            context,
        }, testInfo) => {
            test.setTimeout(180_000);
            await page.setViewportSize({ width, height: 900 });
            await installFixture(context, {
                pageExitAudit: true,
                officerLevel: 12,
                permission: 4,
                nationLevel: 1,
                stage: 0,
                npcMode: 1,
                generalMeCalls: 0,
                operations: [],
            });
            await waitForMain(page);
            const mainUrl = page.url();
            const evidence: unknown[] = [];
            for (const id of exitAuditEntries) {
                let link = page.locator(`[data-navigation-id="${id}"]`).first();
                if (!(await link.isVisible())) {
                    const group = ['tournament-menu', 'betting'].includes(id)
                        ? 'tournament-betting'
                        : ['auction-resource-menu', 'auction-unique'].includes(id)
                          ? 'auction'
                          : 'game-info';
                    await page.locator(`[data-menu-id="${group}"]`).first().click();
                }
                link = page.locator(`[data-navigation-id="${id}"]`).first();
                const href = await link.getAttribute('href');
                const newTab = (await link.getAttribute('target')) === '_blank';
                const opened = newTab ? page.waitForEvent('popup') : null;
                await link.click();
                const target = opened ? await opened : page;
                await target.setViewportSize({ width, height: 900 });
                await target.waitForURL(new URL(href!, mainUrl).href);
                const exit = target.getByRole('button', { name: newTab ? '창 닫기' : '돌아가기', exact: true }).first();
                await expect(exit, id).toBeVisible();
                expect(context.pages(), id).toHaveLength(newTab ? 2 : 1);
                await target.evaluate(() => document.fonts.ready);
                await exit.focus();
                await exit.hover();
                evidence.push({
                    id,
                    href,
                    newTab,
                    width,
                    ...(await exit.evaluate((el) => ({
                        viewportWidth: window.innerWidth,
                        rect: el.getBoundingClientRect().toJSON(),
                        font: getComputedStyle(el).font,
                        border: getComputedStyle(el).border,
                        text: el.textContent,
                    }))),
                });
                await target.screenshot({ path: testInfo.outputPath(`${id}-${width}.png`), fullPage: true });
                await writeFile(
                    testInfo.outputPath(`${id}-${width}.html`),
                    await target.locator('#app').evaluate((el) => el.outerHTML)
                );
                if (newTab) {
                    const closed = target.waitForEvent('close');
                    await exit.click().catch((error: unknown) => {
                        if (!target.isClosed()) throw error;
                    });
                    await closed;
                    // Opening the original href from the browser does not inherit auxiliary identity.
                    const direct = await context.newPage();
                    await direct.setViewportSize({ width, height: 900 });
                    await direct.goto(href!);
                    const back = direct.getByRole('button', { name: '돌아가기', exact: true }).first();
                    await expect(back, id).toBeVisible();
                    await back.click();
                    await expect(direct).toHaveURL(mainUrl);
                    expect(context.pages()).toHaveLength(2);
                    await direct.close();
                } else {
                    await exit.click();
                    await expect(page).toHaveURL(mainUrl);
                }
                expect(context.pages(), id).toHaveLength(1);
                expect(page.url(), id).toBe(mainUrl);
            }
            await writeFile(testInfo.outputPath(`exit-audit-${width}.json`), JSON.stringify(evidence, null, 2));
        });
    }

    test('keyboard activation opens a closable tab and blocked popups use the current tab', async ({
        page,
        context,
    }) => {
        await installFixture(context, {
            officerLevel: 0,
            permission: 0,
            nationLevel: 0,
            stage: 0,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
        });
        await waitForMain(page);
        const mainUrl = page.url();
        const link = page.locator('[data-menu-position="top"] [data-navigation-id="survey"]');
        await link.focus();
        const opened = page.waitForEvent('popup');
        await link.press('Enter');
        const tab = await opened;
        await expect(tab.getByRole('button', { name: '창 닫기', exact: true }).first()).toBeVisible();
        expect(await tab.evaluate(() => document.referrer)).toBe('');
        const closed = tab.waitForEvent('close');
        await tab
            .getByRole('button', { name: '창 닫기', exact: true })
            .first()
            .click()
            .catch((error: unknown) => {
                if (!tab.isClosed()) throw error;
            });
        await closed;
        expect(context.pages()).toHaveLength(1);
        await page.evaluate(() => {
            window.open = () => null;
        });
        await link.click();
        await expect(page).toHaveURL(`${basePath}/survey`);
        await page.getByRole('button', { name: '돌아가기', exact: true }).first().click();
        await expect(page).toHaveURL(mainUrl);
        expect(context.pages()).toHaveLength(1);
    });
});

for (const width of [1000, 390]) {
    test(`city office request toast announces new IDs without repeat at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        const state: NavigationFixture = {
            officerLevel: 5,
            permission: 2,
            nationLevel: 3,
            stage: 0,
            npcMode: 1,
            generalMeCalls: 0,
            operations: [],
            cityOfficeRequestIds: [],
            latestVote: null,
        };
        await installRealtimeHarness(page);
        await installFixture(page, state);
        await waitForMain(page);
        await waitForMainRealtime(page);
        await expect(page.locator('.office-request-notice')).toHaveCount(0);
        state.cityOfficeRequestIds = ['30:760'];
        await emitReadModelInvalidation(page, readModelInvalidation({ frontStatus: true }));
        const toast = page.locator('.office-request-notice');
        await expect(toast).toContainText('새 관직 요청');
        const rect = await toast.boundingBox();
        expect(rect).not.toBeNull();
        expect(rect!.x).toBeGreaterThanOrEqual(0);
        expect(rect!.x + rect!.width).toBeLessThanOrEqual(width);
        await page.screenshot({ path: testInfo.outputPath(`office-request-toast-${width}.png`), fullPage: true });
        await writeFile(testInfo.outputPath(`office-request-toast-${width}.json`), JSON.stringify(rect));
        await emitReadModelInvalidation(page, readModelInvalidation({ frontStatus: true }));
        await expect(toast).toBeVisible();
        await toast.getByRole('button', { name: '관직 요청 알림 닫기' }).click();
        await emitReadModelInvalidation(page, readModelInvalidation({ frontStatus: true }));
        await expect(toast).toHaveCount(0);
        await expect(page.locator('.office-request-link')).toContainText('관직 요청 1건');
        await page.reload();
        await waitForMainRealtime(page);
        await expect(toast).toHaveCount(0);
        state.cityOfficeRequestIds = ['30:760', '31:760'];
        await emitReadModelInvalidation(page, readModelInvalidation({ frontStatus: true }));
        await expect(toast).toContainText('대기 2건');
        await writeFile(
            testInfo.outputPath(`office-request-toast-${width}.html`),
            await toast.evaluate((element) => element.outerHTML)
        );
        await toast.getByRole('link').click();
        await expect(page).toHaveURL(/\/nation\/personnel#city-office-requests$/);
    });
}
