import { expect } from '@playwright/test';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const select = (root, name) => root.getByRole('combobox', { name, exact: true });
const inView = (element) => element.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
const panel = (page) => page.locator('.guide-ui');

export async function verifyExercises(page, origin, width, snapshot) {
    const open = async (name) => {
        await page.goto(`${origin}/docs/${name}#practice`);
        await panel(page).waitFor();
    };
    const guide = panel(page);
    const reset = button(guide, '초기화');
    const show = async (element, name) => {
        await inView(element);
        await snapshot(page, `${name}-${width}`);
    };

    await open('first-session');
    const start = button(guide, '재야로 연습 시작');
    const lead = guide.getByRole('spinbutton', { name: '통솔', exact: true });
    await lead.fill('81');
    await expect(start).toBeDisabled();
    await lead.fill('80');
    await expect(guide.getByRole('status')).toContainText('25점 초과');
    await expect(start).toBeDisabled();
    await button(guide, '통솔지력형').click();
    await expect(start).toBeEnabled();
    await start.click();
    const join = button(guide, '임관 예약 후 한 턴 진행');
    await expect(join).toBeDisabled();
    await button(guide, '임관').click();
    await select(guide, '임관할 나라').selectOption({ label: '청운' });
    await join.click();
    const save = button(guide, '1턴 예턴 저장');
    await expect(save).toBeDisabled();
    await button(guide, '농지 개간').click();
    await save.click();
    await button(guide, '치안 강화').click();
    const commands = guide.locator('.practice-commands');
    const commandHeight = () => commands.evaluate((node) => node.getBoundingClientRect().height);
    const height = await commandHeight();
    await save.hover();
    expect(await commandHeight()).toBe(height);
    await button(guide, '치안 강화').hover();
    expect(await commandHeight()).toBe(height);
    await expect(guide.getByRole('status')).toContainText('저장된 예턴 · 농지 개간');
    await select(guide, '내 차례가 오기 전의 상황').selectOption({ label: '다른 지출로 금이 바닥남' });
    await show(guide, 'appointment');
    await button(guide, '한 턴 뒤 다시 접속').click();
    await expect(guide).toContainText('농지 개간 실패 · 금 부족');
    await button(guide, '내정부터 다시 해보기').click();
    await button(guide, '상업 투자').click();
    await save.click();
    await button(guide, '한 턴 뒤 다시 접속').click();
    await expect(guide).toContainText('상업 투자 성공 · 도시 상업 상승');
    await expect(guide).toContainText('남은 예턴 · 휴식');
    await button(guide, '처음부터').click();
    await expect(lead).toHaveValue('55');

    await open('time-and-turns');
    await button(guide, '고급 모드').click();
    const slot = (i) => guide.getByRole('checkbox', { name: i + '번째 칸 선택' });
    const order = (i) => select(guide, i + '번째 명령');
    await expect(slot(1)).toBeChecked();
    await expect(button(guide, '붙여넣기')).toBeDisabled();
    await button(guide, '반복하기').click();
    await expect(order(5)).toHaveValue('모병');
    await expect(order(6)).toHaveValue('훈련');
    await slot(2).check();
    await button(guide, '복사하기').click();
    await slot(3).check();
    await button(guide, '붙여넣기').click();
    await expect(order(3)).toHaveValue('훈련');
    await slot(2).check();
    await slot(4).check();
    await show(guide, 'queue-advanced');
    await button(guide, '지우고 당기기').click();
    await expect(order(2)).toHaveValue('모병');
    await expect(order(4)).toHaveValue('휴식');
    await slot(1).check();
    await button(guide, '뒤로 밀기').click();
    await expect(order(1)).toHaveValue('휴식');
    await expect(order(2)).toHaveValue('모병');

    await open('recruitment');
    const amount = guide.getByRole('spinbutton');
    const gold = guide.locator('output');
    const technology = select(guide, '국가 기술');
    await expect(amount).toHaveValue('45');
    await expect(gold).toHaveText('405금');
    await technology.selectOption({ label: '1등급' });
    await expect(guide).toContainText('징병 단가 10.35금');
    await expect(guide).toContainText('모병 단가 20.7금');
    await expect(guide).toContainText('9금 × 1.15');
    for (const [quantity, draft, hire] of [
        ['45', '466금', '932금'],
        ['20', '207금', '414금'],
    ]) {
        await amount.fill(quantity);
        await expect(gold).toHaveText(draft);
        await expect(guide).toContainText(`모병하면 예상 ${hire}`);
        await button(guide, '모병').click();
        await expect(gold).toHaveText(hire);
        await expect(guide).toContainText(`징병하면 예상 ${draft}`);
        await button(guide, '징병').click();
    }
    await show(guide, 'recruitment-price');
    await technology.selectOption({ label: '2등급' });
    await expect(guide).toContainText('징병 단가 11.7금');
    await expect(gold).toHaveText('235금');
    await expect(guide).toContainText('징병 234금');
    await expect(guide).toContainText('모병 468금');
    await expect(guide).toContainText('소수 계산 오차');
    await amount.fill('5');
    await expect(gold).toHaveText('59금');
    await expect(guide).toContainText('모병하면 예상 118금');
    await expect(guide).toContainText('표시 단가로 계산하면 모병 117금');
    await technology.selectOption({ label: '9등급' });
    await expect(guide).toContainText('징병 단가 21.15금 (9금 × 2.35)');
    await expect(guide).not.toContainText('소수 계산 오차');
    await reset.click();
    await expect(guide).not.toContainText('소수 계산 오차');
    await button(guide, '절반').click();
    await expect(amount).toHaveValue('30');
    await button(guide, '가득').click();
    await expect(amount).toHaveValue('72');
    await expect(guide).toContainText('최대 4,500명');
    await button(guide, '모병').click();
    await expect(gold).toHaveText('1,296금');
    await select(guide, '병종').selectOption({ label: '청주병' });
    await expect(amount).toHaveValue('60');
    await expect(guide).toContainText('기술력 1,000 이상 필요');
    await technology.selectOption({ label: '1등급' });
    await expect(guide).not.toContainText('현재 등급이 낮습니다');
    await expect(guide).toContainText('중원 지역');
    await button(guide, '채우기').hover();
    await amount.focus();
    await show(guide, 'recruitment');
    await amount.fill('0');
    await expect(guide).toContainText('1 이상의 정수');
    await reset.click();
    await expect(gold).toHaveText('405금');

    await open('map-and-supply');
    const status = guide.locator('[role="status"]');
    await expect(status).toContainText('낙양 → 호로 → 허창');
    await select(guide, '경로에서 잃은 도시').selectOption({ label: '호로' });
    await expect(status).toContainText('보급 단절');
    await button(guide, '나머지 도시도 소유').click();
    await expect(status).toContainText('낙양 → 하내 → 업 → 진류 → 허창');
    await show(guide, 'route');
    await button(guide, '전체 지도').click();
    await guide.locator('circle.point').filter({ hasText: '낙양' }).first().click();
    await expect(status).toContainText('수도입니다');
    const details = guide.locator('.city-facts');
    await details.locator('summary').click();
    await expect(details).toContainText('11,700');
    await select(guide, '지도 선택').selectOption({ label: '소형β · 78도시' });
    await select(guide, '확인할 도시').selectOption({ label: '낙양' });
    await details.locator('summary').click();
    await expect(details).toContainText('7,800');
    await reset.click();
    await expect(status).toContainText('낙양 → 호로 → 허창');

    await open('income-and-technology');
    const income = guide.locator('.money strong');
    await expect(income).toHaveText(['2,835', '4,568']);
    await guide.getByRole('slider', { name: '지급률' }).fill('150');
    await expect(status).toContainText('5,700');
    await expect(income).toHaveText(['2,835', '4,568']);
    const officers = select(guide, '임지에 있는 도시 관직자');
    await button(guide, '17%').click();
    await expect(income).toHaveText(['2,409.75', '3,882.8']);
    await expect(status).toContainText('상업 6,000 → 6,029');
    await expect(status).toContainText('민심 80 → 83');
    await button(guide, '18%').click();
    await expect(income).toHaveText(['2,551.5', '4,111.2']);
    await expect(status).toContainText('상업 6,000 → 5,999');
    await expect(status).toContainText('민심 80 → 82');
    await officers.selectOption({ index: 3 });
    await expect(income).toHaveText(['2,953.8', '4,759.2']);
    await expect(status).toContainText('5,700');
    await show(guide, 'tax-officers');
    await guide.getByRole('slider', { name: '민심' }).fill('100');
    await expect(status).toContainText('민심 100 → 100');
    await guide.getByRole('slider', { name: '세율' }).fill('5');
    await expect(income.first()).not.toHaveText('2,835');
    await select(guide, '보급').selectOption({ label: '단절' });
    await expect(income).toHaveText(['0', '0']);
    await expect(status).toContainText('5,700');
    await show(guide, 'income');
    await reset.click();
    await expect(status).toContainText('3,800');
    await expect(income).toHaveText(['2,835', '4,568']);
    await expect(officers).toHaveValue('0');
    await expect(status).toContainText('민심 80 → 80');

    await open('battle-report');
    await button(guide, '세 조건 통과').click();
    await expect(status).toContainText('다시 살펴보세요');
    await expect(button(guide, '다음 상황')).toHaveCount(0);
    for (const [i, answer] of ['군량 부족', '훈련·사기 미달', '세 조건 통과'].entries()) {
        await button(guide, answer).click();
        await expect(status).toContainText('맞았습니다');
        if (i === 2) await show(guide, 'battle');
        await button(guide, i === 2 ? '첫 상황으로' : '다음 상황').click();
    }
    await expect(guide).toContainText('상황 1 / 3');
}
export async function verifyGuideLookup(page, origin, width, snapshot) {
    const open = async (path) => {
        const response = await page.goto(origin + '/docs/' + path);
        expect(response.status()).toBe(200);
        await panel(page).waitFor();
    };
    const guide = panel(page);
    const query = guide.getByRole('searchbox');
    const visible = guide.locator('article:visible');
    const compare = guide.getByRole('region', { name: '선택한 항목 비교' });
    const target = async (id) => {
        const article = guide.locator('.targeted#' + id);
        await expect(article).toBeVisible();
        await expect
            .poll(() =>
                article.evaluate((el) => {
                    const top = el.getBoundingClientRect().top;
                    return top >= 48 && top < window.innerHeight / 2;
                })
            )
            .toBe(true);
    };

    await open('scenarios');
    await expect(visible).toHaveCount(5);
    await expect(visible.first()).toContainText('【공백지】 소형');
    await button(guide, '다음 5개 더 보기').click();
    await expect(visible).toHaveCount(10);
    await select(guide, '특징').selectOption({ label: '명령 변경' });
    await query.fill('다병종 대검병');
    await expect(visible).toHaveCount(1);
    await visible.getByRole('button', { name: /소형과 비교/ }).press('Enter');
    await expect(compare).toBeFocused();
    await expect(compare).toContainText('장수 46 · 국가 24');
    await expect(compare).toContainText('장수 46 · 국가 33');
    await expect(compare).toContainText('대검병 연구');
    await snapshot(page, 'scenario-comparison-' + width);
    await button(compare, '비교 닫기').click();
    await expect(visible.getByRole('button')).toBeFocused();
    await visible.getByRole('link', { name: '병종표 열기' }).click();
    await page.waitForURL('**/docs/troops?army=*#find');
    await expect(select(guide, '구성')).toHaveValue('다병종');
    await expect(guide).toContainText('47개 일치');

    await open('scenarios#scenario-904');
    await target('scenario-904');
    await expect(guide.locator('#scenario-904 details')).toHaveJSProperty('open', true);
    await guide.locator('#scenario-904').getByRole('link', { name: '소형β 지도 열기' }).click();
    await page.waitForURL('**/docs/map-and-supply?map=*#practice');
    await expect(select(guide, '지도 선택').locator('option:checked')).toHaveText('소형β · 78도시');

    await open('equipment');
    await query.fill('비급 격노');
    await expect(visible).toHaveCount(0);
    await button(guide, '다른 구성도 검색').click();
    await expect(visible).toHaveCount(1);
    await visible.locator('.entry-title').click();
    await target('item-비급-격노');
    await page.reload();
    await target('item-비급-격노');
    await expect(select(guide, '구성')).toHaveValue('다른 시나리오');
    await button(guide, '초기화').click();
    await expect(guide).toContainText('124개 일치');
    await expect(select(guide, '구성')).toHaveValue('공백지 소형');

    await open('national-traits#nation-명가');
    await target('nation-명가');
    await button(guide, '명가 비교').click();
    await expect(button(guide, '명가 비교')).toHaveAttribute('aria-pressed', 'true');
    await query.fill('도적');
    await button(guide, '도적 비교').click();
    await expect(compare).toContainText('성과 110 · 비용 80');
    await expect(compare).toContainText('50% → 60%');
    await snapshot(page, 'nation-comparison-' + width);
    await button(guide, '초기화').click();
    await expect(compare).toHaveCount(0);

    await open('personalities#personality-은둔');
    await target('personality-은둔');
    await expect(visible).toContainText('선택지 밖');
    await button(guide, '초기화').click();
    await button(guide, '모두 펼치기').click();
    await expect(visible).toHaveCount(11);
    await open('traits#war-격노');
    await target('war-격노');
    await snapshot(page, 'trait-link-' + width);

    await page.goto(origin + '/docs/command-catalog.generated');
    await page.locator('.vp-doc td').getByRole('link', { name: '농지 개간', exact: true }).click();
    await target('general-농지개간');
    await expect(guide.locator('#general-농지개간')).toContainText('7월 쌀 수입');
    await button(guide, '초기화').click();
    await select(guide, '분류').selectOption({ label: '국가 명령' });
    await select(guide, '메뉴').selectOption({ label: '인사' });
    await query.fill('포상');
    await expect(guide.locator('#nation-포상')).toBeVisible();
    await select(guide, '구성').selectOption({ label: '특수 시나리오' });
    await query.fill('대검병');
    await expect(visible).toHaveCount(1);
    await expect(visible).toContainText('12턴');
    await inView(visible);
    await snapshot(page, 'command-detail-' + width);
}

export async function verifyCatalogSearch(page, origin) {
    await page.goto(origin + '/docs/');
    const search = async (word, id) => {
        await page.getByRole('button', { name: '가이드 검색' }).first().click();
        const input = page.locator('#localsearch-input');
        await input.fill(word);
        const results = page.locator('.VPLocalSearchBox a.result');
        const ids = () => results.evaluateAll((links) => links.map((link) => decodeURIComponent(link.hash.slice(1))));
        await expect.poll(ids).toContain(id);
        const index = (await ids()).indexOf(id);
        for (let i = 0; i < index; i++) await input.press('ArrowDown');
        await input.press('Enter');
        const hit = page.locator('article.targeted#' + id);
        await expect(hit).toBeVisible();
        await expect(hit.locator('a.entry-title')).toBeInViewport();
    };
    await search('다병종', 'scenario-912');
    await search('무한대흥', 'scenario-913');
    await search('근위병', 'crew-1104');
    await panel(page).getByRole('searchbox').fill('검색결과없음');
    await search('청주병', 'crew-1101');
    await search('비급(격노)', 'item-비급-격노');
    await search('격노', 'war-격노');
    await search('명가', 'nation-명가');
    await page.getByRole('button', { name: '가이드 검색' }).first().click();
    await page.locator('#localsearch-input').fill('비급(격노)');
    const item = page.locator('.VPLocalSearchBox a.result[href*="equipment#item-"]').first();
    await item.waitFor();
    const details = page.getByTitle('자세히 보기', { exact: true });
    await details.click();
    await expect(item.locator('.excerpt')).toContainText('상대방 필살');
    await details.click();
    await page.keyboard.press('Escape');
}
