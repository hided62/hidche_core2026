import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { pages } from './player-config.mjs';
import { verifyCatalogSearch, verifyExercises, verifyGuideLookup } from './verify-interactions.mjs';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:32180').origin;
const output = process.argv[3] || 'test-results/player-guide';
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch();
const expected = pages.map((name) => (name === 'index' ? '/docs/' : '/docs/' + name));
const report = { origin, browser: browser.version(), pages: [], viewports: [], errors: [] };
const snapshot = async (page, name) => {
    await page.evaluate(() => document.fonts.ready);
    const layout = await page.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
        dpr: devicePixelRatio,
        overflow: document.documentElement.scrollWidth - innerWidth,
        elements: [
            ...document.querySelectorAll(
                '.VPNavBarTitle, .game-link, .VPDoc h1, .guide-hero, .guide-ui, .guide-ui :is(button, input, select, summary, svg, [role=status]), .comparison, .catalog-row, .demo-slot, .city-demo, .city-demo button, .city-demo [data-city-progress], .city-demo [role=status]'
            ),
        ]
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => {
                const style = getComputedStyle(el);
                return {
                    tag: el.tagName,
                    text: el.innerText?.slice(0, 200),
                    rect: el.getBoundingClientRect().toJSON(),
                    font: style.font,
                    display: style.display,
                    color: style.color,
                    cursor: style.cursor,
                    outline: style.outline,
                    align: style.alignItems,
                    background: style.backgroundColor,
                    opacity: style.opacity,
                    state: ['hover', 'focus', 'focus-visible', 'active', 'disabled', 'checked'].filter((selector) =>
                        el.matches(':' + selector)
                    ),
                    pressed: el.getAttribute('aria-pressed'),
                    value: el.value,
                    pointer: style.pointerEvents,
                    transition: style.transition,
                };
            }),
        images: [...document.images].map((img) => ({
            width: img.naturalWidth,
            height: img.naturalHeight,
            fit: getComputedStyle(img).objectFit,
        })),
    }));
    report.viewports.push({ name, ...layout });
    await page.screenshot({ path: path.join(output, name + '.png') });
    await fs.writeFile(path.join(output, name + '.html'), await page.content());
    assert.ok(layout.overflow <= 1, name + ' overflow');
};
const attach = (page) => {
    page.on('pageerror', (err) => report.errors.push(String(err)));
    page.on('console', (msg) => {
        if (msg.type() === 'error') report.errors.push(msg.text());
    });
    page.on('response', (res) => {
        if (res.status() >= 400 || !res.url().startsWith(origin + '/docs/'))
            report.errors.push(res.status() + ' ' + res.url());
    });
    page.setDefaultTimeout(8000);
};
try {
    const page = await browser.newPage({
        locale: 'ko-KR',
        timezoneId: 'Asia/Seoul',
        viewport: { width: 1280, height: 900 },
        deviceScaleFactor: 1,
    });
    attach(page);
    const redirect = await page.request.get(origin + '/docs', { maxRedirects: 0 });
    assert.equal(redirect.status(), 308);
    assert.equal(new URL(redirect.headers().location, origin).pathname, '/docs/');
    const icons = await page.request.get(origin + '/docs/vp-icons.css', { maxRedirects: 0 });
    assert.equal(icons.status(), 200, 'vp-icons.css');
    assert.match(icons.headers()['content-type'] ?? '', /^text\/css\b/iu);
    assert.ok((await icons.body()).length > 0, 'vp-icons.css');
    for (const pathname of [
        'developer/',
        'admin-console',
        'release-operations',
        'play-audit-operations',
        'index.md',
        '.sammo-artifact.json',
        'assets/missing.js',
        'missing-page',
    ]) {
        const res = await page.request.get(origin + '/docs/' + pathname, { maxRedirects: 0 });
        assert.equal(res.status(), 404, pathname);
    }
    const links = new Set();
    const anchors = new Map();
    for (const pathname of expected) {
        const res = await page.goto(origin + pathname);
        assert.equal(res.status(), 200, pathname);
        await page.locator('h1').first().waitFor();
        const text = await page.locator('body').innerText();
        assert.doesNotMatch(
            text,
            /내부 키|생성 근거|관리자 콘솔|릴리스 운영|packages\/logic|core2026 핸드북|숙제 · 실제 메인 메뉴/u
        );
        assert.doesNotMatch(await page.locator('.vp-doc').innerText(), /\*\*/u, pathname);
        assert.equal(await page.locator('a.game-link').getAttribute('href'), '/gateway/');
        anchors.set(
            pathname,
            new Set(await page.locator('[id]').evaluateAll((nodes) => nodes.map((n) => n.id.normalize('NFC'))))
        );
        for (const l of await page
            .locator('a[href]')
            .evaluateAll((nodes) =>
                nodes.map((a) => a.href).filter((url) => url.startsWith(location.origin + '/docs/'))
            ))
            links.add(l);
        report.pages.push({ pathname, title: await page.title() });
        if (pathname === '/docs/') await snapshot(page, 'desktop-home');
    }
    for (const link of links) {
        const u = new URL(link);
        assert.ok(anchors.has(u.pathname), link);
        if (u.hash) assert.ok(anchors.get(u.pathname).has(decodeURIComponent(u.hash.slice(1)).normalize('NFC')), link);
    }
    report.links = links.size;
    await page.goto(origin + '/docs/');
    await page.getByRole('button', { name: '가이드 검색' }).first().click();
    await page.locator('#localsearch-input').fill('예턴');
    const hit = page.locator('.VPLocalSearchBox a[href*="/docs/time-and-turns"]').first();
    await hit.waitFor();
    await snapshot(page, 'search');
    await hit.click();
    await page.waitForURL('**/docs/time-and-turns#*');
    assert.equal((await page.reload()).status(), 200);
    await verifyCatalogSearch(page, origin);
    await page.getByRole('button', { name: '가이드 검색' }).first().click();
    await page.locator('#localsearch-input').fill('우장군');
    await page.locator('.VPLocalSearchBox a[href*="/docs/faq#office"]').first().click();
    await page.waitForURL('**/docs/faq#office');
    await page.locator('h3#office').waitFor();
    for (const width of [1280, 390, 320]) {
        await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' });
        await page.setViewportSize({ width, height: width === 1280 ? 900 : 800 });
        for (const [slug, section] of [
            ['troops', 'levels'],
            ['economy-and-diplomacy', 'tax'],
        ]) {
            await page.goto(origin + '/docs/' + slug + '#' + section);
            const table = page.locator('.vp-doc table').first();
            await table.scrollIntoViewIfNeeded();
            assert.ok(await table.evaluate((el) => el.scrollWidth <= el.clientWidth), slug + ' ' + width);
            await snapshot(page, section + '-' + width);
        }
        await page.goto(origin + '/docs/nation-and-features');
        const article = page.locator('.vp-doc');
        await article.getByRole('link', { name: '게임 정보', exact: true }).click();
        await page.waitForURL('**/nation-and-features#game');
        await snapshot(page, 'main-guide-' + width);
        await article.getByRole('link', { name: '자주 묻는 질문', exact: true }).click();
        await page.waitForURL('**/docs/faq');
        await article.locator('h3#tutorial').waitFor();
        assert.ok((await article.locator('h3[id]').count()) >= 30);
        await article.getByRole('link', { name: '엔장', exact: true }).click();
        await page.waitForURL('**/faq#npc');
        await snapshot(page, 'faq-' + width);
        await article.getByRole('link', { name: '인구수와 인구율 비교' }).click();
        await page.waitForURL('**/npc-policy#population');
        await article.locator('h3#population').waitFor();
        assert.match(await article.innerText(), /56,000/);
        await snapshot(page, 'npc-' + width);
        await verifyExercises(page, origin, width, snapshot);
        await verifyGuideLookup(page, origin, width, snapshot);
        await page.goto(origin + '/docs/command-catalog.generated');
        const catalog = page.locator('.vp-doc');
        const tables = catalog.locator('table');
        assert.equal(await tables.count(), 2);
        assert.equal(await tables.locator('a[href*="/commands-and-timing#"]').count(), 70);
        assert.ok(await tables.evaluateAll((nodes) => nodes.every((table) => table.scrollWidth <= table.clientWidth)));
        const basic = (await tables.allInnerTexts()).join(' ');
        assert.match(basic, /농지 개간/);
        assert.match(basic, /증축\(6턴\)/);
        assert.doesNotMatch(basic, /맹훈련|무작위 도시 건국|인구이동|대검병 연구|NPC능동/);
        assert.match(await catalog.innerText(), /거울세계[\s\S]*맹훈련[\s\S]*다병종[\s\S]*대검병 연구/);
        await catalog.locator('a[href="#special"]').first().click();
        await page.waitForURL('**/command-catalog.generated#special');
        await snapshot(page, 'catalog-' + width);
        await page.goto(origin + '/docs/general-and-city');
        const city = page.getByRole('region', { name: '내정 연습' });
        const reset = city.getByRole('button', { name: '처음으로' });
        const metric = (label) => city.locator(`[data-city-progress="${label}"] .city-progress__text`);
        assert.ok(await reset.isDisabled());
        const initial = await city.locator('.city-grid').innerText();
        for (const [command, label, before, after] of [
            ['정착 장려', '주민', '32,000', '34,000'],
            ['상업 투자', '상업', '600', '700'],
            ['치안 강화', '치안', '720', '820'],
            ['농지 개간', '농업', '300', '400'],
        ]) {
            const button = city.getByRole('button', { name: command });
            await button.click();
            assert.equal((await metric(label).innerText()).split(' / ')[0], after);
            assert.ok(
                (await city.getByRole('status').innerText()).includes(`${command} · ${label} ${before} → ${after}`)
            );
        }
        assert.equal(await metric('치안').innerText(), '720 / 900');
        assert.ok(
            await city
                .locator('.city-progress__text')
                .evaluateAll((cells) => cells.every((el) => el.scrollWidth <= el.clientWidth))
        );
        await city.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await snapshot(page, 'city-' + width);
        await reset.click();
        assert.ok(await reset.isDisabled());
        assert.equal(await city.locator('.city-grid').innerText(), initial);

        await page.goto(origin + '/docs/time-and-turns');
        const demo = page.locator('.turn-demo');
        await demo.waitFor();
        await demo.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const first = demo.getByLabel('1번째 명령', { exact: true });
        assert.equal(await first.inputValue(), '모병');
        assert.ok(await demo.getByRole('button', { name: '1번째 명령을 위로' }).isDisabled());
        await snapshot(page, 'queue-' + width);
        await first.selectOption({ label: '농지 개간' });
        const up = demo.getByRole('button', { name: '2번째 명령을 위로' });
        await up.hover();
        await up.click();
        assert.equal(await first.inputValue(), '훈련');
        await demo.getByRole('button', { name: '한 턴 진행' }).click();
        assert.equal(await first.inputValue(), '농지 개간');
        assert.equal(await demo.getByLabel('3번째 명령', { exact: true }).inputValue(), '휴식');
        assert.match(await demo.getByRole('status').innerText(), /14:13 · 농지 개간/u);
        await page.keyboard.press('Tab');
        await snapshot(page, 'advanced-' + width);
        await demo.getByRole('button', { name: '처음으로' }).click();
        assert.equal(await first.inputValue(), '모병');
        if (width < 500) {
            await page.locator('.VPLocalNav .menu').click();
            await page.locator('.VPSidebar.open').waitFor();
            await snapshot(page, 'menu-' + width);
            await page.locator('.VPSidebar.open a[href="/docs/glossary"]').first().click();
            await page.waitForURL('**/docs/glossary');
        }
    }
    assert.deepEqual(
        await page.evaluate(() =>
            [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((key) => !key.startsWith('vitepress'))
        ),
        []
    );
    assert.deepEqual(report.errors, []);
    console.log(
        `Verified ${report.pages.length} pages, ${report.links} links, keyboard search, mobile navigation, catalogs and practice exercises on ${origin}`
    );
} finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    await browser.close();
}
