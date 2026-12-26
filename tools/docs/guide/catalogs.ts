import assert from 'node:assert/strict';

import { formatCrewTypeRequirement } from '@sammo-ts/game-api/services/gameDisplayNames.js';
import { DOMESTIC_TRAIT_KEYS, loadDomesticTraitModules } from '@sammo-ts/logic/actionModules/traits/domestic/index.js';
import { WAR_TRAIT_KEYS, loadWarTraitModules } from '@sammo-ts/logic/actionModules/traits/war/index.js';
import {
    JOIN_PERSONALITY_TRAIT_KEYS,
    PERSONALITY_TRAIT_KEYS,
    loadPersonalityTraitModules,
} from '@sammo-ts/logic/actionModules/traits/personality/index.js';
import {
    AVAILABLE_NATION_TRAIT_KEYS,
    NATION_TRAIT_KEYS,
    loadNationTraitModules,
} from '@sammo-ts/logic/actionModules/traits/nation/index.js';
import type { TraitModule } from '@sammo-ts/logic/actionModules/traits/types.js';
import { createIncomeActionContext } from '@sammo-ts/logic/economy/nationIncome.js';
import type { ItemModule } from '@sammo-ts/logic/items/types.js';
import {
    resolveLegacyCompatibleUniqueConfig,
    resolveLegacyPurchasableItemKeys,
} from '@sammo-ts/logic/rewards/legacyUniqueItemPool.js';
import type { UnitSetDefinition } from '@sammo-ts/logic/world/types.js';
import type { GuideCollection, GuideEntry, RecruitmentExample } from '../../../docs/user/guide/fieldGuide.js';

export const primary = '공백지 소형';
const additional = '다른 시나리오';
const number = (value: number) => value.toLocaleString('ko-KR');

// 게임 설명의 줄바꿈만 허용한다. 신규 마크업이나 내부 식별자가 생기면 공개 전에 점검한다.
export const plain = (source: string): string => {
    const text = source
        .replace(/<br\s*\/?>/giu, '\n')
        .replace(/[ \t]+\n/gu, '\n')
        .trim()
        .normalize('NFC');
    assert.ok(
        text &&
            !/[<>]|(?:che|cr|event|can|did)_|(?:https?:|javascript:|\/image\/)/iu.test(text) &&
            !/\p{Cc}/u.test(text.replaceAll('\n', '')),
        `공개 문구 확인 필요: ${source}`
    );
    return text;
};

export const checkCollection = (catalog: GuideCollection): void => {
    const ids = new Set<string>();
    assert.equal(catalog.shelves.length, new Set(catalog.shelves).size, '중복된 도감 구성');
    for (const entry of catalog.entries) {
        assert.match(entry.id, /^[a-z0-9가-힣-]+$/u);
        assert.ok(!ids.has(entry.id), `중복 도감 링크: ${entry.id}`);
        ids.add(entry.id);
        assert.ok(entry.shelves.length && entry.shelves.every((shelf) => catalog.shelves.includes(shelf)));
        assert.equal(entry.shelves.length, new Set(entry.shelves).size, `중복된 구성: ${entry.id}`);
        for (const value of [
            entry.name,
            entry.group,
            entry.summary,
            ...entry.shelves,
            ...Object.keys(entry.facts),
            ...Object.values(entry.facts),
            ...entry.tags,
            entry.map,
            entry.army,
        ]) {
            if (value === undefined) continue;
            assert.equal(plain(value), value);
        }
    }
    assert.ok(
        catalog.shelves.length && catalog.shelves.every((s) => catalog.entries.some((e) => e.shelves.includes(s)))
    );
};

// 보정 하나씩만 비교한 값이다. 실제 지급액이나 소요 턴은 아니다.
const nationExamples = (trait: TraitModule): Record<string, string> => {
    const context = createIncomeActionContext({
        id: 1,
        name: '예시',
        color: '#000000',
        capitalCityId: null,
        chiefGeneralId: null,
        gold: 0,
        rice: 0,
        power: 0,
        level: 1,
        typeCode: trait.key,
        meta: {},
    });
    const facts: Record<string, string> = {};
    const round = (n: number) => Math.round(n * 100) / 100;
    const domestic = trait.onCalcDomestic;
    if (domestic) {
        for (const action of ['농업', '상업', '수비', '성벽', '치안', '인구', '민심', '기술'] as const) {
            const score = round(domestic(context, action, 'score', 100));
            const cost = round(domestic(context, action, 'cost', 100));
            if (score !== 100 || cost !== 100) facts[action] = `성과 ${score} · 비용 ${cost}`;
        }
        const success = round(domestic(context, '계략', 'success', 0.5) * 100);
        if (success !== 50) facts['계략 성공률'] = `50% → ${success}%`;
    }
    for (const [kind, label] of [
        ['gold', '금 수입'],
        ['rice', '쌀 수입'],
        ['pop', '인구 증가량'],
    ] as const) {
        const adjusted = round(trait.onCalcNationalIncome?.(context, kind, 100) ?? 100);
        if (adjusted !== 100) facts[label] = String(adjusted);
    }
    for (const [kind, label] of [
        ['delay', '허보 대기'],
        ['globalDelay', '전략 공통 대기'],
    ] as const) {
        const adjusted = trait.onCalcStrategic?.(context, '허보', kind, 12) ?? 12;
        if (adjusted !== 12) facts[label] = `12 → ${adjusted}`;
    }
    return facts;
};

export async function traitCollections(): Promise<
    Record<'traits' | 'personalities' | 'national-traits', GuideCollection>
> {
    const [domestic, war, personalities, national] = await Promise.all([
        loadDomesticTraitModules([...DOMESTIC_TRAIT_KEYS]),
        loadWarTraitModules([...WAR_TRAIT_KEYS]),
        loadPersonalityTraitModules([...PERSONALITY_TRAIT_KEYS]),
        loadNationTraitModules([...NATION_TRAIT_KEYS]),
    ]);
    for (const [registry, traits] of [
        [DOMESTIC_TRAIT_KEYS, domestic],
        [WAR_TRAIT_KEYS, war],
        [PERSONALITY_TRAIT_KEYS, personalities],
        [NATION_TRAIT_KEYS, national],
    ] as const) {
        assert.deepEqual(
            traits.map((trait) => trait.key),
            registry
        );
    }
    const special = (trait: TraitModule): GuideEntry => {
        const group = trait.kind === 'domestic' ? '내정 특기' : '전투 특기';
        const summary = plain(trait.info);
        return {
            id: `${trait.kind}-${trait.name}`,
            name: trait.name,
            group,
            summary,
            facts: { 구분: group },
            shelves: [primary],
            tags: [...new Set([...summary.matchAll(/\[([가-힣]+)\]/gu)].map((match) => match[1]!))],
        };
    };
    const choice = (traits: TraitModule[], choices: readonly string[], action: string): GuideCollection => ({
        shelves: [primary],
        entries: traits
            .map((trait) => {
                const enabled = choices.includes(trait.key);
                const group = enabled ? `${action} 선택지` : '선택지 밖';
                // 중립의 게임 표시명은 '-'이고 설명은 비어 있다. 선택 가능한 성향의 누락은 허용하지 않는다.
                const neutral = trait.key === 'che_중립';
                const name = neutral ? '중립' : trait.name;
                const summary = neutral ? '국가 성향이 지정되지 않았을 때 쓰는 기본값입니다.' : plain(trait.info);
                const topics =
                    trait.kind === 'personality'
                        ? ['훈련', '사기', '명성', '징·모병', '단련', '계급']
                        : ['기술', '인구', '금수입', '쌀수입', '수성', '치안', '민심', '농상', '계략', '전략'];
                const examples = trait.kind === 'nation' ? nationExamples(trait) : {};
                return {
                    id: `${trait.kind}-${name}`,
                    name,
                    group,
                    summary,
                    facts: { [action]: enabled ? '선택 가능' : '선택 불가', ...examples },
                    shelves: [primary],
                    tags: topics.filter((topic) => summary.includes(topic)),
                };
            })
            .sort((a, b) => Number(a.group === '선택지 밖') - Number(b.group === '선택지 밖')),
    });
    return {
        traits: { shelves: [primary], entries: [...domestic, ...war].map(special) },
        personalities: choice(personalities, JOIN_PERSONALITY_TRAIT_KEYS, '장수 생성'),
        'national-traits': choice(national, AVAILABLE_NATION_TRAIT_KEYS, '건국'),
    };
}

export async function itemPool(config: Record<string, unknown>, modules: ItemModule[]) {
    const { allItems } = await resolveLegacyCompatibleUniqueConfig(config);
    const buyable = resolveLegacyPurchasableItemKeys(config);
    const stock = new Set(
        Object.values(allItems).flatMap((items) =>
            Object.entries(items ?? {})
                .filter(([, count]) => count > 0)
                .map(([key]) => key)
        )
    );
    const shop = new Set(modules.filter((item) => item.buyable && buyable.has(item.key)).map((item) => item.key));
    for (const key of [...buyable, ...stock])
        assert.ok(
            modules.some((item) => item.key === key),
            `미등록 장비: ${key}`
        );
    return { shop, stock };
}

export type ItemPool = Awaited<ReturnType<typeof itemPool>>;

export function itemCollection(pools: Map<number, ItemPool>, items: ItemModule[]): GuideCollection {
    const base = pools.get(1)!;
    const slotNames = { horse: '명마', book: '서적', weapon: '무기', item: '도구' };
    const entries = items.map((item): GuideEntry => {
        const { key, cost, initialCharges, consumable } = item;
        const isPrimary = base.shop.has(key) || base.stock.has(key);
        const shop = [...pools.values()].some((pool) => pool.shop.has(key));
        assert.ok(shop || [...pools.values()].some((pool) => pool.stock.has(key)), `입수 경로 확인 필요: ${key}`);
        const source = isPrimary ? (base.shop.has(key) ? '상점' : '고유품') : '시나리오 한정';
        const facts: Record<string, string> = { 입수: source };
        if (shop) {
            assert.ok(cost !== null);
            facts['구매가'] = `${number(cost)}금`;
            facts['도시 치안'] = item.reqSecu ? `${number(item.reqSecu)} 이상` : '제한 없음';
        }
        if (initialCharges) facts['사용 횟수'] = `${initialCharges}회`;
        return {
            id: `item-${item.name.replace(/[^가-힣a-z0-9]+/gu, '-').replace(/-$/u, '')}`,
            name: item.name,
            group: slotNames[item.slot],
            summary: plain(item.info),
            facts,
            shelves: [isPrimary ? primary : additional],
            tags: [shop ? '상점' : '고유품', ...(consumable || initialCharges ? ['소모품'] : [])],
        };
    });
    entries.sort((a, b) => Number(!a.tags.includes('상점')) - Number(!b.tags.includes('상점')));
    return { shelves: [primary, additional], entries };
}

export const armyNames: Record<string, string> = {
    che: '기본 병종',
    che_except_siege: '축지',
    event_more_crewtype: '다병종',
    siegetank: '충차전',
    cr: '거울세계',
    basic: '기초 병종',
    ludo_rathowm: '루드라사움',
};

export function troopCollection(unitSets: Map<string, UnitSetDefinition>) {
    const personnel: RecruitmentExample[] = [];
    const rows = new Map<string, GuideEntry>();
    const shelves: string[] = [];
    for (const [key, units] of unitSets) {
        const shelf = armyNames[key];
        assert.ok(shelf && units.crewTypes?.length && units.armTypes, `병종 구성 확인 필요: ${key}`);
        shelves.push(shelf);
        for (const crew of units.crewTypes) {
            const { id, name, attack, defence, speed, avoid, cost, rice, requirements, armType } = crew;
            const impossible = requirements.some((req) => req.type === 'Impossible');
            const group = units.armTypes[armType] ?? '기타';
            const conditions = requirements.filter((req) => req.type !== 'ReqTech').map(formatCrewTypeRequirement);
            const requirement = requirements.find((req) => req.type === 'ReqTech');
            const tech = requirement?.type === 'ReqTech' ? requirement.tech : 0;
            assert.ok(typeof tech === 'number' && Number.isFinite(tech));
            assert.ok(conditions.every(Boolean), `미지원 병종 조건: ${name}`);
            const facts: Record<string, string> = {
                모집: impossible
                    ? '모집 불가'
                    : requirements.length
                      ? requirements.map(formatCrewTypeRequirement).join(' · ')
                      : '병종별 추가 조건 없음',
                공격: number(attack),
                방어: number(defence),
                기동: number(speed),
                회피: number(avoid),
            };
            if (!impossible) {
                facts['가격'] = `${cost}금`;
                facts['군량'] = String(rice);
                if (key === 'che') personnel.push({ id, name, group, attack, defence, cost, tech, conditions });
            }
            const summary = plain(crew.info.join(' '));
            const rowKey = JSON.stringify({ id, group, name, facts, summary });
            const existing = rows.get(rowKey);
            if (existing) {
                existing.shelves.push(shelf);
                continue;
            }
            rows.set(rowKey, {
                id: `crew-${shelves.length === 1 ? '' : shelf.replaceAll(' ', '') + '-'}${id}`,
                name,
                group,
                summary,
                facts,
                shelves: [shelf],
                tags: impossible ? ['모집 불가'] : requirements.length ? ['조건 있음'] : ['조건 없음'],
            });
        }
    }
    const entries = [...rows.values()].sort((a, b) => Number(a.group === '기타') - Number(b.group === '기타'));
    return { troops: { shelves, entries }, personnel };
}
