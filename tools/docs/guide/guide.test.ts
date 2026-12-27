import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { loadMapDefinitionByName } from '@sammo-ts/game-engine/scenario/mapLoader.js';
import { loadUnitSetDefinitionByName } from '@sammo-ts/game-engine/scenario/unitSetLoader.js';
import { searchAllDistanceByCityList } from '@sammo-ts/logic/world/distance.js';
import { supplyRoute } from '../../../docs/user/guide/supplyRoute.js';
import { armyNames, checkCollection, plain, primary, traitCollections } from './catalogs.js';
import { mapNames, scenarioCollections } from './scenarios.js';

const [traits, { collections, practice, maps }] = await Promise.all([traitCollections(), scenarioCollections()]);
const { scenarios, troops, equipment } = collections;

void test('도감은 비어 있지 않은 공개 설명과 고유 링크를 제공하고 원본 설정·이벤트·장수 자료를 남기지 않는다', () => {
    for (const catalog of Object.values({ ...traits, ...collections })) checkCollection(catalog);
    const data = JSON.stringify({ collections, traits, maps, practice });
    assert.doesNotMatch(
        data,
        /(?:che|cr|event|can|did)_|\/image\/|resources\/|packages\/|https?:|"(?:config|meta|history|generals|events|nations|picture|key|owner|password|token)":/iu
    );
    assert.equal(plain(' 한 줄<br />두 줄  '), '한 줄\n두 줄');
    for (const source of [
        '',
        '<br>',
        '<b>태그</b>',
        'che_입력',
        '한글\u0000',
        '/image/원본',
        'https://example.invalid',
        'javascript:',
    ]) {
        assert.throws(() => plain(source));
    }
    const entry = scenarios.entries[0]!;
    assert.throws(() => checkCollection({ ...scenarios, entries: [entry, entry] }), /중복/);
    assert.throws(() => checkCollection({ ...scenarios, entries: [{ ...entry, shelves: ['누락'] }] }));
    assert.throws(() => checkCollection({ ...scenarios, entries: [{ ...entry, facts: { 이름: '<i>국가</i>' } }] }));
});

void test('공백지 소형이 첫 기준이며 모든 시나리오에 소개, 지도와 병종이 있다', () => {
    const base = scenarios.entries[0]!;
    assert.equal(base.id, 'scenario-1');
    assert.equal(base.name, '【공백지】 소형');
    assert.equal(base.facts['커맨드'], '장수 46 · 국가 24');
    assert.equal(base.facts['지도'], '소형 · 78도시');
    assert.equal(base.facts['장비'], '판매 24종 · 고유품 100종');
    assert.equal(base.facts['기술 상한'], '12등급');
    assert.deepEqual(practice.stats, { min: 15, max: 80, total: 165 });
    assert.equal(new Set(scenarios.entries.map((row) => row.summary)).size, scenarios.entries.length);
    for (const row of scenarios.entries) {
        assert.ok(
            maps.some((map) => map.name === row.map),
            row.name
        );
        assert.ok(row.army && troops.shelves.includes(row.army), row.name);
    }
});

void test('특수 프로필의 추가·제외·동명 교체·상속·기준 연도와 계승 특기를 구분한다', () => {
    const facts = (id: number) => scenarios.entries.find((row) => row.id === `scenario-${id}`)!.facts;
    assert.match(facts(904)['국가 제외']!, /선전포고/);
    assert.equal(facts(905)['장수 추가'], '무작위 도시 건국');
    assert.equal(facts(905)['국가 추가'], '무작위 수도 이전');
    assert.equal(facts(910)['장수 규칙 변경'], '건국');
    assert.equal(facts(910)['장수 추가'], '맹훈련');
    assert.doesNotMatch(facts(910)['장수 제외']!, /건국/);
    assert.equal(facts(910)['계승 특기 제외'], '척사');
    assert.equal(facts(912)['국가 추가']!.split(', ').length, 9);
    assert.match(facts(912)['판매 추가']!, /비급 19종.*견고/);
    assert.equal(facts(913)['기술 상한'], '15등급');
    assert.match(facts(913)['특수 효과']!, /내정 성과 2배/);
    assert.equal(facts(916)['지도'], '일반 · 94도시');
    assert.match(facts(2010)['기준 연도']!, /180년 · 등장 연도 제한 없음/);
    assert.match(facts(2704)['특수 효과']!, /파죽지세/);
    assert.equal(facts(2704)['판매 추가'], '비급 20종');
});

void test('기본 명령과 특수 시나리오의 이름·입력·소요 턴을 구분한다', () => {
    const { entries } = collections['commands-and-timing'];
    const base = entries.filter((entry) => entry.shelves[0] === primary);
    assert.equal(base.filter((entry) => entry.group === '장수 명령').length, 46);
    assert.equal(base.filter((entry) => entry.group === '국가 명령').length, 24);
    assert.equal(entries.length - base.length, 14);
    const facts = (id: string) => entries.find((entry) => entry.id === id)!.facts;
    assert.equal(facts('general-임관')['분류'], '인사');
    assert.equal(facts('general-임관')['입력'], '필요');
    assert.equal(facts('general-농지개간')['입력'], '없음');
    assert.equal(facts('general-건국')['규칙 변경'], '【공백지】 거울세계');
    assert.doesNotMatch(facts('general-건국')['제외']!, /거울세계/);
    assert.equal(facts('general-건국-거울세계')['시나리오'], '【공백지】 거울세계');
    assert.equal(facts('nation-천도')['소요'], '1+거리×2턴');
    assert.equal(facts('nation-대검병연구')['소요'], '12턴');
    assert.equal(facts('nation-상병연구')['소요'], '24턴');
    assert.ok(!entries.some((entry) => entry.name === 'NPC능동'));
});

void test('장수·국가의 선택지와 성향 보정은 생성 화면 및 국가 성향 모듈과 맞는다', () => {
    assert.equal(traits.traits.entries.filter((entry) => entry.group === '내정 특기').length, 8);
    assert.equal(traits.traits.entries.filter((entry) => entry.group === '전투 특기').length, 20);
    assert.deepEqual(
        traits.personalities.entries.filter((entry) => entry.group === '선택지 밖').map((entry) => entry.name),
        ['은둔']
    );
    const entries = traits['national-traits'].entries;
    assert.deepEqual(
        entries.filter((entry) => entry.group === '선택지 밖').map((entry) => entry.name),
        ['중립']
    );
    const score = entries.find((entry) => entry.name === '명가')!.facts;
    assert.equal(score['기술'], '성과 110 · 비용 80');
    assert.equal(score['수비'], '성과 90 · 비용 120');
    assert.equal(score['쌀 수입'], '90');
    assert.equal(score['인구 증가량'], '120');
});

void test('장비의 소형 상점·고유품과 다른 시나리오의 판매품만 정확히 나눈다', () => {
    const base = equipment.entries.filter((entry) => entry.shelves.includes(primary));
    assert.equal(base.filter((item) => item.facts['입수'] === '상점').length, 24);
    assert.equal(base.filter((item) => item.facts['입수'] === '고유품').length, 100);
    assert.equal(base.find((item) => item.id === 'item-노기-1')?.facts['구매가'], '1,000금');
    const extra = equipment.entries.filter((entry) => !entry.shelves.includes(primary));
    assert.equal(extra.filter((item) => item.name.startsWith('비급(')).length, 20);
    assert.deepEqual(
        extra.filter((item) => !item.name.startsWith('비급(')).map((item) => item.name),
        ['충차']
    );
});

void test('각 병종표는 원본의 모든 병종을 한 번씩 싣고 소형 견적에서는 성벽을 뺀다', async () => {
    for (const [key, shelf] of Object.entries(armyNames)) {
        const units = await loadUnitSetDefinitionByName(key);
        const inShelf = troops.entries.filter((row) => row.shelves.includes(shelf));
        assert.equal(inShelf.length, units.crewTypes!.length, shelf);
        for (const crew of units.crewTypes!) {
            const row = inShelf.find((entry) => entry.name === crew.name && entry.id.endsWith('-' + crew.id));
            assert.equal(row?.facts['공격'], crew.attack.toLocaleString('ko-KR'), crew.name);
            assert.equal(row?.facts['방어'], crew.defence.toLocaleString('ko-KR'), crew.name);
        }
    }
    assert.equal(practice.personnel.length, 33);
    assert.ok(!practice.personnel.some((unit) => unit.name === '성벽'));
    assert.equal(practice.personnel.find((unit) => unit.name === '청주병')!.tech, 1000);
    assert.deepEqual(practice.technology[1], { level: 1, cost: 1.15, ability: 25 });
    assert.equal(practice.technology.at(-1)?.level, 12);
});

void test('기술 등급 안내에서 소형의 모집 가능 병종을 해당 등급의 도감으로 연결한다', async () => {
    const source = await readFile(new URL('../../../docs/user/troops.md', import.meta.url), 'utf8');
    const levels = new Map<number, string>();
    for (const section of source.split(/^### /mu)) {
        const heading = /^(\d+)등급/u.exec(section);
        if (heading) levels.set(Number(heading[1]), section);
    }
    for (const unit of practice.personnel) {
        const level = Math.ceil(unit.tech / 1_000);
        const link = `[${unit.name}](#crew-${unit.id})`;
        assert.ok(levels.get(level)?.includes(link), `${level}등급 ${link}`);
    }
});

void test('소형 모집 연습의 기술 보정 단가는 모든 병종에서 0.01금 단위로 표시할 수 있다', () => {
    for (const unit of practice.personnel) {
        for (const tech of practice.technology) {
            const price = unit.cost * tech.cost;
            assert.ok(Math.abs(price - Math.round(price * 100) / 100) < 1e-10, `${unit.name} ${tech.level}등급`);
        }
    }
});

void test('지도별 모든 출발지·목적지 쌍의 최단 거리가 게임의 연결선 탐색과 같다', async () => {
    for (const [key, name] of Object.entries(mapNames)) {
        const map = await loadMapDefinitionByName(key);
        const cities = maps.find((item) => item.name === name)!.cities;
        const index = new Map(cities.map((city) => [city.id, city]));
        assert.equal(index.size, map.cities.length);
        const own = new Set(index.keys());
        const distances = searchAllDistanceByCityList(map, [...own]);
        for (const from of own)
            for (const to of own) {
                const path = supplyRoute(index, from, to, own);
                assert.equal(
                    path.length ? path.length - 1 : undefined,
                    distances[from]![to],
                    `${name} ${from} → ${to}`
                );
                if (!path.length) continue;
                assert.equal(path[0], from);
                assert.equal(path.at(-1), to);
                assert.ok(path.every((id, i) => !i || index.get(path[i - 1]!)!.links.includes(id)));
            }
    }
});

void test('소형의 호로를 잃으면 단절되고 다른 아군 도시를 통해 우회할 수 있다', () => {
    const cities = maps[0]!.cities;
    const index = new Map(cities.map((city) => [city.id, city]));
    const all = new Set(index.keys());
    const original = supplyRoute(index, 1, 6, all);
    const names = (ids: number[]) => ids.map((id) => index.get(id)!.name);
    assert.deepEqual(names(original), ['낙양', '호로', '허창']);
    assert.deepEqual(supplyRoute(index, 1, 6, new Set([1, 6])), []);
    all.delete(original[1]!);
    assert.deepEqual(names(supplyRoute(index, 1, 6, all)), ['낙양', '하내', '업', '진류', '허창']);
    all.delete(6);
    assert.deepEqual(supplyRoute(index, 1, 6, all), []);
});
