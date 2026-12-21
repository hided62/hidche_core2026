import { verifyVerticalAlignment } from '../../../tools/frontend-legacy-parity/verticalAlignment.js';
import { devices, expect, test, type Page, type Route } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameProfile, gameTrpcRoute } from './gameTestPaths.js';
import { touchDrag } from './touchDrag.js';
import { acceptAppConfirmation } from './appConfirmation.js';

type FixtureState = {
    permissionLevel: number;
    failNextMutation?: boolean;
    failLoad?: boolean;
    mutations: string[];
    nationPriorityInput?: string[];
    currentNationPriority?: string[];
    currentGeneralPriority?: string[];
    historyVersion?: number;
};

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const artifactRoot = process.env.NPC_POLICY_PARITY_ARTIFACT_DIR
    ? resolve(process.env.NPC_POLICY_PARITY_ARTIFACT_DIR)
    : null;
const imageRoots = [
    ...(process.env.FRONTEND_PARITY_IMAGE_ROOT ? [resolve(process.env.FRONTEND_PARITY_IMAGE_ROOT)] : []),
    resolve(repositoryRoot, '../image'),
    resolve(repositoryRoot, '../../image'),
];
const referenceAsset = async (relativePath: string): Promise<Buffer> => {
    for (const root of imageRoots) {
        try {
            return await readFile(resolve(root, relativePath));
        } catch {
            // Nested worktrees and the primary checkout have different image parents.
        }
    }
    throw new Error(`Reference image not found: ${relativePath}`);
};

const response = (data: unknown) => ({ result: { data } });
const errorResponse = (path: string, message: string, code = 'BAD_REQUEST') => ({
    error: { message, code: -32000, data: { code, httpStatus: code === 'FORBIDDEN' ? 403 : 400, path } },
});
const operationName = (route: Route): string => {
    const url = new URL(route.request().url());
    return decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf('/trpc/') + 6));
};
const fulfillJson = (route: Route, body: unknown) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const nationPriority = [
    '불가침제의',
    '선전포고',
    '천도',
    '유저장긴급포상',
    '부대전방발령',
    '유저장구출발령',
    '유저장후방발령',
    '부대유저장후방발령',
    '유저장전방발령',
    '유저장포상',
    '부대구출발령',
    '부대후방발령',
    'NPC긴급포상',
    'NPC구출발령',
    'NPC후방발령',
    'NPC포상',
    'NPC전방발령',
    '유저장내정발령',
    'NPC내정발령',
    'NPC몰수',
];
const generalPriority = [
    'NPC사망대비',
    '귀환',
    '금쌀구매',
    '출병',
    '긴급내정',
    '전투준비',
    '전방워프',
    'NPC헌납',
    '징병',
    '후방워프',
    '전쟁내정',
    '소집해제',
    '일반내정',
    '내정워프',
];
const policy = {
    reqNationGold: 10_000,
    reqNationRice: 12_000,
    CombatForce: {},
    SupportForce: [],
    DevelopForce: [],
    reqHumanWarUrgentGold: 0,
    reqHumanWarUrgentRice: 0,
    reqHumanWarRecommandGold: 0,
    reqHumanWarRecommandRice: 0,
    reqHumanDevelGold: 10_000,
    reqHumanDevelRice: 10_000,
    reqNPCWarGold: 0,
    reqNPCWarRice: 0,
    reqNPCDevelGold: 0,
    reqNPCDevelRice: 500,
    minimumResourceActionAmount: 1_000,
    maximumResourceActionAmount: 10_000,
    minNPCWarLeadership: 40,
    minWarCrew: 1_500,
    minNPCRecruitCityPopulation: 50_000,
    safeRecruitCityPopulationRatio: 0.5,
    properWarTrainAtmos: 90,
    cureThreshold: 10,
};

const policyFixture = (state: FixtureState) => ({
    nationId: 1,
    nationName: '위',
    nationLevel: 3,
    defaultNationPolicy: policy,
    currentNationPolicy: policy,
    zeroPolicy: {
        ...policy,
        reqHumanWarUrgentGold: 7_600,
        reqHumanWarUrgentRice: 7_600,
        reqHumanWarRecommandGold: 15_200,
        reqHumanWarRecommandRice: 15_200,
        reqNPCWarGold: 2_700,
        reqNPCWarRice: 2_700,
        reqNPCDevelGold: 540,
    },
    defaultNationPriority: nationPriority,
    currentNationPriority: state.currentNationPriority ?? nationPriority,
    availableNationPriorityItems: nationPriority,
    defaultGeneralActionPriority: generalPriority,
    currentGeneralActionPriority: state.currentGeneralPriority ?? generalPriority,
    availableGeneralActionPriorityItems: generalPriority,
    lastSetters: {
        policy: { setter: null, date: null },
        nation: { setter: null, date: null },
        general: { setter: null, date: null },
    },
    defaultStatMax: 70,
    defaultStatNpcMax: 75,
    permissionLevel: state.permissionLevel,
});

const installFixture = async (page: Page, state: FixtureState) => {
    await page.addInitScript((profile) => {
        localStorage.setItem('sammo-game-token', 'ga_npc_policy_playwright');
        localStorage.setItem('sammo-game-profile', profile);
    }, gameProfile);
    for (const filename of ['back_walnut.jpg', 'back_green.jpg', 'back_blue.jpg']) {
        await page.route(`**/image/game/${filename}`, async (route) =>
            route.fulfill({
                status: 200,
                contentType: 'image/jpeg',
                body: await referenceAsset(`game/${filename}`),
            })
        );
    }
    await page.route(gameTrpcRoute, async (route) => {
        const operations = operationName(route).split(',');
        const rawBody: unknown = route.request().postData() ? route.request().postDataJSON() : {};
        const requestBody = rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};
        const results = operations.map((operation, operationIndex) => {
            const rawPayload = requestBody[String(operationIndex)] ?? (operations.length === 1 ? requestBody : {});
            const payload = rawPayload && typeof rawPayload === 'object' ? (rawPayload as Record<string, unknown>) : {};
            const jsonInput = Array.isArray(rawPayload)
                ? rawPayload
                : (payload.json ?? (payload.input as { json?: unknown } | undefined)?.json);
            if (operation === 'auth.status') return response({ ok: true });
            if (operation === 'lobby.info') return response({ myGeneral: { id: 22, name: '정책담당' } });
            if (operation === 'join.getConfig') return response({});
            if (operation === 'npc.getPolicy') {
                return state.failLoad
                    ? errorResponse(operation, '권한이 부족합니다.', 'FORBIDDEN')
                    : response(policyFixture(state));
            }
            if (operation === 'npc.policyHistory') {
                return response({
                    coverage: 'RECORDED_VERSIONS_ONLY',
                    nextCursor: null,
                    items: [
                        {
                            id: 'a'.repeat(64),
                            revision: state.historyVersion ?? 2,
                            year: 185,
                            month: 1,
                            source: 'CHANGE',
                            actor: { name: '정책담당', generalId: 22 },
                        },
                    ],
                });
            }
            if (operation === 'npc.policyVersion') {
                return response({
                    id: 'a'.repeat(64),
                    revision: state.historyVersion ?? 2,
                    year: 185,
                    month: 1,
                    source: 'CHANGE',
                    createdAt: '2026-10-22T00:00:00Z',
                    actor: { name: '정책담당', generalId: 22 },
                    fields: [
                        {
                            key: 'priority',
                            beforeJson: '["NPC전방발령","NPC포상"]',
                            afterJson: '["NPC포상"]',
                            changed: true,
                        },
                    ],
                });
            }
            if (
                operation === 'npc.setNationPolicy' ||
                operation === 'npc.setNationPriority' ||
                operation === 'npc.setGeneralPriority'
            ) {
                state.mutations.push(operation);
                if (operation === 'npc.setNationPriority' && Array.isArray(jsonInput)) {
                    state.nationPriorityInput = jsonInput.map(String);
                }
                if (state.failNextMutation) {
                    state.failNextMutation = false;
                    return errorResponse(operation, '권한이 부족합니다.', 'FORBIDDEN');
                }
                state.historyVersion = (state.historyVersion ?? 2) + 1;
                if (operation === 'npc.setNationPriority' && Array.isArray(jsonInput))
                    state.currentNationPriority = jsonInput.map(String);
                if (operation === 'npc.setGeneralPriority' && Array.isArray(jsonInput))
                    state.currentGeneralPriority = jsonInput.map(String);
                return response({ ok: true });
            }
            return errorResponse(operation, `Unhandled fixture operation: ${operation}`);
        });
        await fulfillJson(route, results);
    });
};

const gotoPolicy = async (page: Page) => {
    await page.goto('npc-control');
};

// 웹 글꼴이 늦게 적용되면 끌기 도중 행 높이가 바뀌어 Sortable 판정이 흔들릴 수 있다.
const waitForWebFonts = async (page: Page) => {
    await page.evaluate(async () => {
        await document.fonts.ready;
    });
};

const screenshot = async (page: Page, name: string) => {
    if (!artifactRoot) return;
    await mkdir(artifactRoot, { recursive: true });
    await page.screenshot({ path: resolve(artifactRoot, name), fullPage: true });
};

for (const width of [500, 1000]) {
    test(`일반 사용자가 정책 변경자와 전후 이력을 조회하고 새로고침한다 ${width}px`, async ({ page }, testInfo) => {
        const state: FixtureState = { permissionLevel: 1, mutations: [], currentNationPriority: ['NPC포상'] };
        await installFixture(page, state);
        await page.setViewportSize({ width, height: 900 });
        await gotoPolicy(page);
        await page.getByRole('button', { name: '정책 변경 이력 조회' }).click();
        const history = page.getByRole('region', { name: 'NPC 정책 변경 이력', exact: true });
        await expect(history).toContainText('정책담당 (#22)');
        await history.getByLabel('이력 종류').selectOption('NPC_NATION_PRIORITY');
        await history.getByRole('button', { name: '버전 2', exact: true }).click();
        await expect(history.getByText('185년 1월 · 기록 시각 2026-10-22 09:00:00', { exact: true })).toBeVisible();
        const detail = page.getByRole('region', { name: '정책 변경 내용', exact: true });
        await expect(detail).toContainText('["NPC전방발령","NPC포상"]');
        await expect(detail).toContainText('["NPC포상"]');
        await history.getByLabel('이력 종류').focus();
        await expect(history.getByLabel('이력 종류')).toBeFocused();
        const measurements = await history.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const cell = element.querySelector('td')!;
            return {
                rect: rect.toJSON(),
                style: {
                    verticalAlign: getComputedStyle(cell).verticalAlign,
                    whiteSpace: getComputedStyle(cell.querySelector('pre')!).whiteSpace,
                },
                html: element.outerHTML,
                overflow: document.documentElement.scrollWidth > innerWidth,
            };
        });
        expect(measurements.style).toEqual({ verticalAlign: 'middle', whiteSpace: 'pre-wrap' });
        expect(measurements.overflow).toBe(false);
        await testInfo.attach('history-dom-geometry-style', {
            body: JSON.stringify(measurements, null, 2),
            contentType: 'application/json',
        });
        await writeFile(testInfo.outputPath('history-dom-geometry-style.json'), JSON.stringify(measurements, null, 2));
        await page.screenshot({ path: testInfo.outputPath(`npc-history-${width}.png`), fullPage: true });
        state.historyVersion = 3;
        await history.getByRole('button', { name: '이력 새로고침' }).click();
        await expect(history.getByRole('button', { name: '버전 3', exact: true })).toBeVisible();
        await page.reload();
        const nationPanel = page.locator('.priority-panel').first();
        await expect(
            nationPanel.locator('.priority-column').nth(1).getByText('NPC전방발령', { exact: true })
        ).toHaveCount(0);
        await expect(
            nationPanel.locator('.priority-column').first().getByText('NPC전방발령', { exact: true })
        ).toBeVisible();
    });
}

test('발령 비활성화와 징병 우선순위를 저장한 뒤 새로고침해도 유지되고 열린 이력이 갱신된다', async ({ page }) => {
    const state: FixtureState = {
        permissionLevel: 4,
        mutations: [],
        currentNationPriority: ['NPC전방발령', 'NPC포상'],
        currentGeneralPriority: ['출병', '일반내정', '징병'],
    };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1000, height: 900 });
    await gotoPolicy(page);
    await page.getByRole('button', { name: '정책 변경 이력 조회' }).click();
    const history = page.getByRole('region', { name: 'NPC 정책 변경 이력', exact: true });
    await expect(history.getByRole('button', { name: '버전 2', exact: true })).toBeVisible();
    const nationPanel = page.locator('.priority-panel').first();
    await waitForWebFonts(page);
    await nationPanel
        .locator('.priority-column')
        .nth(1)
        .getByText('NPC전방발령', { exact: true })
        .dragTo(nationPanel.locator('.priority-column').first().locator('.priority-list'));
    await nationPanel.locator('.submit_btn').click();
    await acceptAppConfirmation(page, '저장할까요?');
    await expect(history.getByRole('button', { name: '버전 3', exact: true })).toBeVisible();
    const generalPanel = page.locator('.priority-panel').nth(1);
    const active = generalPanel.locator('.priority-column').nth(1);
    // 목록을 화면 중앙에 놓아 창 가장자리의 Sortable auto-scroll을 피한다.
    await active
        .locator('.priority-list')
        .evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await waitForWebFonts(page);
    await touchDrag(page, active.getByText('징병', { exact: true }), active.getByText('출병', { exact: true }), {
        targetYRatio: 0.1,
    });
    await expect(active.locator('.priority_info > span:nth-child(2)').first()).toHaveText('징병');
    await generalPanel.locator('.submit_btn').click();
    await acceptAppConfirmation(page, '저장할까요?');
    await expect(history.getByRole('button', { name: '버전 4', exact: true })).toBeVisible();
    expect(state.currentNationPriority).toEqual(['NPC포상']);
    expect(state.currentGeneralPriority).toEqual(['징병', '출병', '일반내정']);
    await page.reload();
    await expect(
        nationPanel.locator('.priority-column').first().getByText('NPC전방발령', { exact: true })
    ).toBeVisible();
    await expect(
        generalPanel.locator('.priority-column').nth(1).locator('.priority_info > span:nth-child(2)').first()
    ).toHaveText('징병');
});

test('desktop geometry, typography, textures, drag, focus, tooltip, and successful save match the reference', async ({
    page,
}) => {
    const state: FixtureState = { permissionLevel: 4, mutations: [] };
    await installFixture(page, state);
    await page.setViewportSize({ width: 1000, height: 900 });
    await gotoPolicy(page);
    await expect(page.locator('#container')).toBeVisible();

    const computed = await page.evaluate(() => {
        const measure = (selector: string) => {
            const element = document.querySelector<HTMLElement>(selector)!;
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
                display: style.display,
                gridTemplateColumns: style.gridTemplateColumns,
                fontFamily: style.fontFamily,
                fontSize: style.fontSize,
                lineHeight: style.lineHeight,
                color: style.color,
                backgroundImage: style.backgroundImage,
                backgroundColor: style.backgroundColor,
            };
        };
        return {
            body: measure('body'),
            container: measure('#container'),
            topBar: measure('.top-back-bar'),
            section: measure('.section_bar'),
            form: measure('.form_list'),
            field: measure('.policy-field'),
            input: measure('.field-row input'),
            control: measure('.control_bar'),
            reset: measure('.reset_btn'),
            submit: measure('.submit_btn'),
            priorityPanel: measure('.priority-panel'),
            priorityList: measure('.priority-list'),
            inactiveHeader: measure('.inactive-header'),
            activeItem: measure('.priority-column:nth-child(2) .priority-item'),
            help: measure('.help-button'),
            documentWidth: document.documentElement.scrollWidth,
        };
    });

    expect(computed.body).toMatchObject({ width: 1000, fontSize: '14px', lineHeight: '21px' });
    expect(computed.body.fontFamily).toContain('Pretendard');
    expect(computed.container).toMatchObject({ x: 0, y: 32, width: 1000 });
    expect(computed.container.backgroundImage).toContain('back_walnut.jpg');
    expect(computed.topBar).toMatchObject({ width: 1000, height: 32 });
    expect(computed.section).toMatchObject({ x: 1, y: 33, width: 998, height: 23 });
    expect(computed.section.backgroundImage).toContain('back_green.jpg');
    expect(computed.form).toMatchObject({ x: 9, width: 982 });
    expect(computed.form.gridTemplateColumns).toBe('491px 491px');
    expect(computed.field.width).toBeCloseTo(491, 0);
    expect(computed.input).toMatchObject({ width: 224, height: 34 });
    expect(computed.reset).toMatchObject({ width: 150, height: 35.5, backgroundColor: 'rgb(48, 48, 48)' });
    expect(computed.submit).toMatchObject({ width: 150, height: 35.5, backgroundColor: 'rgb(55, 90, 127)' });
    expect(computed.priorityPanel.width).toBeCloseTo(499, 0);
    expect(computed.priorityList.width).toBeCloseTo(229, 0);
    expect(computed.inactiveHeader).toMatchObject({ height: 37, backgroundColor: 'rgb(214, 214, 214)' });
    expect(computed.activeItem.height).toBe(37);
    expect(computed.help).toMatchObject({ width: 24, height: 22.375 });
    expect(computed.documentWidth).toBe(1000);
    await screenshot(page, 'core-npc-policy-desktop-baseline.png');

    const goldInput = page.getByLabel('국가 권장 금');
    await goldInput.focus();
    await expect(goldInput).toBeFocused();
    expect(await goldInput.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe('none');

    const help = page.getByRole('button', { name: '불가침제의 설명' });
    await help.hover();
    await expect.poll(() => help.evaluate((element) => getComputedStyle(element, '::after').opacity)).toBe('1');

    const active = page.locator('.priority-panel').first().locator('.priority-column').nth(1).getByText('불가침제의');
    await waitForWebFonts(page);
    await active.dragTo(
        page.locator('.priority-panel').first().locator('.priority-column').first().locator('.priority-list')
    );
    await expect(
        page.locator('.priority-panel').first().locator('.priority-column').first().getByText('불가침제의')
    ).toBeVisible();

    await goldInput.fill('12345');
    await page.locator('#container > .control_bar').getByRole('button', { name: '설정' }).click();
    await acceptAppConfirmation(page, '저장할까요?');
    await expect(page.locator('[data-testid="game-toast"][data-feedback-kind="success"]')).toContainText(
        'NPC 정책이 반영되었습니다.'
    );
    expect(state.mutations).toContain('npc.setNationPolicy');
    await screenshot(page, 'core-npc-policy-desktop.png');
});

test('@ios-webkit iPhone touch saves the reordered NPC priority', async ({ browser }, testInfo) => {
    const configuredBaseUrl = testInfo.project.use.baseURL;
    if (typeof configuredBaseUrl !== 'string') throw new Error('Playwright baseURL is required');
    const context = await browser.newContext({ ...devices['iPhone 15'], baseURL: configuredBaseUrl });
    const page = await context.newPage();
    const reorderedPriority = [nationPriority[1]!, nationPriority[0]!, ...nationPriority.slice(2)];
    const state: FixtureState = { permissionLevel: 4, mutations: [], currentNationPriority: reorderedPriority };
    try {
        await installFixture(page, state);
        await gotoPolicy(page);
        const panel = page.locator('.priority-panel').first();
        const activeList = panel.locator('.priority-column').nth(1).locator('.priority-list');
        await expect(activeList.locator('.priority_info > span:nth-child(2)').first()).toHaveText('선전포고');
        await panel.getByRole('button', { name: '설정' }).click();
        await acceptAppConfirmation(page, '저장할까요?');
        await expect(page.getByTestId('game-toast')).toContainText('NPC 정책이 반영되었습니다.');
        expect(state.nationPriorityInput?.[0]).toBe('선전포고');
        expect(state.nationPriorityInput).toContain('불가침제의');
    } finally {
        await context.close();
    }
});

test('500px layout stacks policy fields and priority panels like the reference', async ({ page }) => {
    await installFixture(page, { permissionLevel: 4, mutations: [] });
    await page.setViewportSize({ width: 500, height: 900 });
    await gotoPolicy(page);
    await expect(page.locator('#container')).toBeVisible();

    const geometry = await page.evaluate(() => {
        const rect = (selector: string) => {
            const value = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
            return { x: value.x, y: value.y, width: value.width, height: value.height };
        };
        return {
            container: rect('#container'),
            form: rect('.form_list'),
            firstField: rect('.policy-field'),
            panels: [...document.querySelectorAll<HTMLElement>('.priority-panel')].map((element) => {
                const value = element.getBoundingClientRect();
                return { x: value.x, y: value.y, width: value.width };
            }),
            documentWidth: document.documentElement.scrollWidth,
        };
    });

    expect(geometry.container).toMatchObject({ x: 0, y: 32, width: 500 });
    expect(geometry.form).toMatchObject({ x: 9, width: 482 });
    expect(geometry.firstField.width).toBeCloseTo(482, 0);
    expect(geometry.panels).toHaveLength(2);
    expect(geometry.panels[0]).toMatchObject({ x: 1, width: 498 });
    expect(geometry.panels[1]?.x).toBe(1);
    expect(geometry.panels[1]?.y).toBeGreaterThan(geometry.panels[0]?.y ?? 0);
    expect(geometry.documentWidth).toBe(500);
    await screenshot(page, 'core-npc-policy-mobile.png');
});

test('physical mobile touch reorders NPC priority across active and inactive lists', async ({ browser }, testInfo) => {
    const configuredBaseUrl = testInfo.project.use.baseURL;
    if (typeof configuredBaseUrl !== 'string') {
        throw new Error('Playwright baseURL is required for the mobile touch contract');
    }
    const context = await browser.newContext({
        baseURL: configuredBaseUrl,
        viewport: { width: 390, height: 844 },
        screen: { width: 390, height: 844 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'dark',
    });
    const mobilePage = await context.newPage();
    try {
        await installFixture(mobilePage, { permissionLevel: 4, mutations: [] });
        await gotoPolicy(mobilePage);
        await expect(mobilePage.locator('#container')).toBeVisible();

        const nationPanel = mobilePage.locator('.priority-panel').first();
        const activeList = nationPanel.locator('.priority-column').nth(1).locator('.priority-list');
        const activeRows = activeList.locator('.priority-item');
        await waitForWebFonts(mobilePage);
        await touchDrag(mobilePage, activeRows.nth(0), activeRows.nth(3), { targetYRatio: 0.9 });
        await expect
            .poll(() => activeList.locator('.priority-item .priority_info > span:nth-child(2)').first().textContent())
            .toBe('선전포고');

        const activeItem = activeList.getByText('불가침제의', { exact: true });
        const inactiveList = nationPanel.locator('.priority-column').first().locator('.priority-list');
        await waitForWebFonts(mobilePage);
        await touchDrag(mobilePage, activeItem, inactiveList.locator('.inactive-header'));

        await expect(inactiveList.getByText('불가침제의', { exact: true })).toBeVisible();
        await expect(activeList.getByText('불가침제의', { exact: true })).toHaveCount(0);
        await mobilePage.screenshot({ path: testInfo.outputPath('npc-priority-mobile-touch.png'), fullPage: true });
    } finally {
        await context.close();
    }
});

test('a read-level user may edit drafts but cannot reset, revert, or submit them', async ({ page }) => {
    const state: FixtureState = { permissionLevel: 1, mutations: [] };
    await installFixture(page, state);
    await gotoPolicy(page);

    const input = page.getByLabel('국가 권장 금');
    await expect(input).toBeEnabled();
    await input.fill('23456');

    const nationPanel = page.locator('.priority-panel').first();
    const activePriority = nationPanel.locator('.priority-column').nth(1).getByText('불가침제의');
    const inactivePriorityList = nationPanel.locator('.priority-column').first().locator('.priority-list');
    await waitForWebFonts(page);
    await activePriority.dragTo(inactivePriorityList);
    await expect(inactivePriorityList.getByText('불가침제의')).toBeVisible();

    const actionButtons = page.locator('.control_bar button');
    await expect(actionButtons).toHaveCount(9);
    for (const button of await actionButtons.all()) {
        await expect(button).toBeDisabled();
    }

    const disabledStyle = await actionButtons.first().evaluate((element) => {
        const style = getComputedStyle(element);
        return { cursor: style.cursor, opacity: style.opacity, filter: style.filter };
    });
    expect(disabledStyle).toEqual({ cursor: 'not-allowed', opacity: '0.55', filter: 'none' });

    // The handler guard is independent of the disabled DOM attribute. This also
    // protects callers that dispatch a click after permission data has changed.
    for (const button of await page.locator('#container > .control_bar button').all()) {
        await button.evaluate((element) => {
            element.removeAttribute('disabled');
            (element as HTMLButtonElement).click();
        });
    }
    for (const button of await nationPanel.locator('.control_bar button').all()) {
        await button.evaluate((element) => {
            element.removeAttribute('disabled');
            (element as HTMLButtonElement).click();
        });
    }

    await expect(input).toHaveValue('23456');
    await expect(inactivePriorityList.getByText('불가침제의')).toBeVisible();
    expect(state.mutations).toEqual([]);
    await screenshot(page, 'core-npc-policy-read-only-controls.png');
});

test('a user below secret read permission receives a recoverable page error', async ({ page }) => {
    await installFixture(page, { permissionLevel: 0, failLoad: true, mutations: [] });
    await gotoPolicy(page);
    await expect(page.getByRole('alert')).toContainText('권한이 부족합니다.');
    await expect(page.locator('#container')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible();
});

for (const width of [500, 1000]) {
    test(`NPC 정책 제목 세로 정렬 ${width}px`, async ({ page }, testInfo) => {
        await installFixture(page, { permissionLevel: 4, mutations: [] });
        await page.setViewportSize({ width, height: 900 });
        await gotoPolicy(page);
        await verifyVerticalAlignment(page, testInfo, ['.section_bar', '.sub_bar']);
    });
}
