import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolveCityLevelName, resolveRegionName } from '@sammo-ts/game-api/services/gameDisplayNames.js';
import { resolveMainNationTech } from '@sammo-ts/game-api/services/mainNationProjection.js';
import { loadMapDefinitionByName } from '@sammo-ts/game-engine/scenario/mapLoader.js';
import { loadScenarioDefinitionById } from '@sammo-ts/game-engine/scenario/scenarioLoader.js';
import { loadUnitSetDefinitionByName } from '@sammo-ts/game-engine/scenario/unitSetLoader.js';
import {
    parseTurnCommandProfile,
    resolveScenarioTurnCommandProfile,
    type TurnCommandProfile,
} from '@sammo-ts/logic/actions/turn/commandProfile.js';
import { WAR_TRAIT_KEYS, loadWarTraitModules, isWarTraitKey } from '@sammo-ts/logic/actionModules/traits/war/index.js';
import { ITEM_KEYS, loadItemModules } from '@sammo-ts/logic/items/index.js';
import { resolveScenarioStartYear } from '@sammo-ts/logic/scenario/constants.js';
import type { ScenarioEffectKey } from '@sammo-ts/logic/scenario/scenarioEffect.js';
import type { MapDefinition, UnitSetDefinition } from '@sammo-ts/logic/world/types.js';
import { getTechAbility, getTechCost } from '@sammo-ts/logic/world/unitSet.js';
import type { GuideEntry, PracticeData, PracticeMap } from '../../../docs/user/guide/fieldGuide.js';
import { describeCommands, readCommandBook, type ScenarioOrders } from './commands.js';
import { armyNames, itemCollection, itemPool, plain, troopCollection, type ItemPool } from './catalogs.js';
import { introductions } from './scenario-notes.js';

export const mapNames: Record<string, string> = {
    miniche: '소형',
    che: '일반',
    miniche_b: '소형β',
    miniche_clean: '무주공산',
    cr: '거울세계',
    chess: '체스',
    pokemon_v1: '관동지방',
    ludo_rathowm: '루드라사움',
};

const effects: Record<ScenarioEffectKey, string> = {
    event_StrongAttacker: '파죽지세 · 장수 간 전투에서 공격 측 강화, 진격, 수비 기준 변경 시 훈련 불이익 면제',
    event_UnlimitedDefenceThresholdChange: '수비 기준 변경 시 훈련 불이익 면제',
    event_MoreEffect: '내정 성과 2배, 도시전까지 공격 측 강화, 진격, 수비 기준 변경 시 훈련 불이익 면제',
};

const limitFields = [
    ['population', '인구'],
    ['agriculture', '농업'],
    ['commerce', '상업'],
    ['security', '치안'],
    ['defence', '수비'],
    ['wall', '성벽'],
] as const;

// 지도마다 도시 번호가 다시 시작한다. 소유국, 장수나 메타데이터는 노출하지 않는다.
function describeMap(key: string, map: MapDefinition): PracticeMap {
    const { cities } = map;
    const ids = new Set(cities.map((city) => city.id));
    assert.ok(ids.size === cities.length && ids.size > 1 && !ids.has(0));
    return {
        name: plain(mapNames[key]!),
        cities: cities.map(({ id, name, region, level, connections, position: { x, y }, initial, max }) => {
            assert.ok(Number.isFinite(x) && Number.isFinite(y));
            assert.ok(
                connections.every(
                    (other) => other !== id && cities.find((city) => city.id === other)?.connections.includes(id)
                )
            );
            const limits = limitFields.map(([field, title]) => {
                assert.ok(Number.isFinite(initial[field]) && Number.isFinite(max[field]));
                return { title, initial: initial[field], maximum: max[field] };
            });
            return {
                id,
                name: plain(name),
                region: resolveRegionName(region),
                level: resolveCityLevelName(level),
                x,
                y,
                links: connections,
                limits,
            };
        }),
    };
}

const techLimit = (worldConfig: unknown) =>
    resolveMainNationTech({ tech: Number.MAX_SAFE_INTEGER, currentYear: 0, worldConfig, worldMeta: {} }).level;

function changes(
    base: TurnCommandProfile,
    current: TurnCommandProfile,
    book: Awaited<ReturnType<typeof readCommandBook>>
) {
    const rows: Record<string, string> = {};
    for (const scope of ['general', 'nation'] as const) {
        const before: string[] = base[scope];
        const after: string[] = current[scope];
        const title = scope === 'general' ? '장수' : '국가';
        const names = (a: string[], b: string[]) =>
            a.filter((key) => !b.includes(key)).map((key) => book[scope].byKey.get(key)!.name);
        const added = names(after, before);
        const removed = names(before, after);
        const replaced = added.filter((label) => removed.includes(label));
        for (const name of replaced) {
            added.splice(added.indexOf(name), 1);
            removed.splice(removed.indexOf(name), 1);
        }
        if (replaced.length) rows[`${title} 규칙 변경`] = replaced.join(', ');
        if (added.length) rows[`${title} 추가`] = added.join(', ');
        if (removed.length) rows[`${title} 제외`] = removed.join(', ');
    }
    return rows;
}

export async function scenarioCollections() {
    const files = await readdir('resources/scenario');
    const ids = files
        .flatMap((file) => {
            const match = /^scenario_(\d+)\.json$/u.exec(file);
            return match ? [Number(match[1])] : [];
        })
        .sort((a, b) => a - b);
    // 숫자가 같더라도 글의 배경 설명과 새로운 시나리오가 어긋나지 않게 한다.
    assert.deepEqual(ids, Object.keys(introductions).map(Number), '시나리오를 추가·삭제하면 소개 글도 점검하세요.');
    const defaults = parseTurnCommandProfile(
        JSON.parse(await readFile('resources/turn-commands/default.json', 'utf8'))
    );
    const base = await loadScenarioDefinitionById(1);
    const baseProfile = resolveScenarioTurnCommandProfile(base.config.const, defaults).profile;
    const maps = new Map<string, MapDefinition>();
    const sets = new Map<string, UnitSetDefinition>();
    const pools = new Map<number, ItemPool>();
    const scenarios: GuideEntry[] = [];
    const book = await readCommandBook();
    const orders: ScenarioOrders[] = [];
    const items = await loadItemModules([...ITEM_KEYS]);
    assert.deepEqual(
        items.map((item) => item.key),
        ITEM_KEYS
    );
    const war = await loadWarTraitModules([...WAR_TRAIT_KEYS]);
    for (const id of [1, ...ids.filter((id) => id !== 1)]) {
        const scenario = id === 1 ? base : await loadScenarioDefinitionById(id);
        const { config, nations, generals, generalsEx, generalsNeutral, startYear } = scenario;
        const { mapName, unitSet, scenarioEffect } = config.environment;
        const { min, max, total } = config.stat;
        const label = mapNames[mapName];
        assert.ok(label && armyNames[unitSet], `지도·병종 이름 확인 필요: ${id}`);
        if (!maps.has(mapName)) maps.set(mapName, await loadMapDefinitionByName(mapName));
        if (!sets.has(unitSet)) sets.set(unitSet, await loadUnitSetDefinitionByName(unitSet));
        const map = maps.get(mapName)!;
        const units = sets.get(unitSet)!;
        const resolution = resolveScenarioTurnCommandProfile(config.const, defaults);
        orders.push({ ...resolution, title: plain(scenario.title) });
        const { profile } = resolution;
        const differences = changes(baseProfile, profile, book);
        const pool = await itemPool(config.const, items);
        pools.set(id, pool);
        const extra = items.filter(({ key }) => pool.shop.has(key) && !pools.get(1)!.shop.has(key));
        const books = extra.filter(({ key }) => key.startsWith('event_전투특기_'));
        const specialItems = extra.filter((item) => !books.includes(item)).map((item) => item.name);
        if (books.length) {
            const missing = items
                .filter((item) => item.key.startsWith('event_전투특기_') && !books.includes(item))
                .map((item) => item.name);
            specialItems.push(`비급 ${books.length}종${missing.length ? ' (' + missing.join(', ') + ' 제외)' : ''}`);
        }
        const allowed = config.const.availableSpecialWar;
        assert.ok(
            allowed === undefined ||
                (Array.isArray(allowed) && allowed.every((key) => typeof key === 'string' && isWarTraitKey(key)))
        );
        const available = new Set<string>(allowed ?? WAR_TRAIT_KEYS);
        const excluded = war.filter((trait) => !available.has(trait.key));
        const tags: string[] = [];
        if (Object.keys(differences).length) tags.push('명령 변경');
        if (unitSet !== base.config.environment.unitSet) tags.push('병종 변경');
        if (books.length) tags.push('비급');
        if (scenarioEffect === 'event_StrongAttacker') tags.push('파죽지세');
        if (nations.length) tags.push('세력 배치');
        if (mapName === base.config.environment.mapName) tags.push('소형 지도');
        const facts: Record<string, string> = {
            지도: `${label} · ${map.cities.length}도시`,
            병종: `${armyNames[unitSet]} · ${units.crewTypes?.length}종`,
            '기준 연도': `${resolveScenarioStartYear(startYear)}년${startYear === null ? ' · 등장 연도 제한 없음' : ''}`,
            '능력치 배분': `총 ${total} · 각 ${min}~${max}`,
            '기술 상한': `${techLimit(config)}등급`,
            '배치 국가': nations.length ? `${nations.length}개국` : '없음',
            '장수 자료': `기본 ${generals.length} · 추가 ${generalsEx.length} · 중립 ${generalsNeutral.length}`,
            커맨드: `장수 ${profile.general.length} · 국가 ${profile.nation.length}`,
            ...differences,
            장비: `판매 ${pool.shop.size}종 · 고유품 ${pool.stock.size}종`,
        };
        if (id >= 1000 && id < 2000 && nations.length)
            facts['등장 세력'] = nations.map((nation) => nation.name).join(' · ');
        if (scenarioEffect) facts['특수 효과'] = effects[scenarioEffect];
        if (specialItems.length) facts['판매 추가'] = specialItems.join(' · ');
        if (excluded.length) facts['계승 특기 제외'] = excluded.map((trait) => trait.name).join(' · ');
        const group = id < 900 ? '기본 공백지' : id < 1000 ? '공백지 변형·이벤트' : id < 2000 ? '역사·가정' : '가상';
        scenarios.push({
            id: `scenario-${id}`,
            name: plain(scenario.title),
            group,
            summary: introductions[id]!,
            shelves: ['시나리오'],
            tags,
            facts,
            map: label,
            army: armyNames[unitSet]!,
        });
    }
    const { troops, personnel } = troopCollection(sets);
    const { min, max, total } = base.config.stat;
    const maxTechLevel = techLimit(base.config);
    const practice: PracticeData = {
        stats: { min, max, total },
        personnel,
        technology: Array.from({ length: maxTechLevel + 1 }, (_, level) => ({
            level,
            cost: getTechCost(level * 1000, maxTechLevel),
            ability: getTechAbility(level * 1000, maxTechLevel),
        })),
    };
    return {
        collections: {
            'commands-and-timing': describeCommands(book, orders),
            scenarios: { shelves: ['시나리오'], entries: scenarios },
            troops,
            equipment: itemCollection(pools, items),
        },
        practice,
        maps: [...maps].map(([key, map]) => describeMap(key, map)),
    };
}
