import { asRecord } from '@sammo-ts/common';
import { loadScenarioDefinitionById } from '@sammo-ts/game-engine/scenario/scenarioLoader.js';
import type { ScenarioDefinition } from '@sammo-ts/logic';

import type { GameApiContext, WorldStateRow } from '../context.js';
import { loadMapDefinitionByName, loadRegionDisplayMapByName } from './mapDefinition.js';

export interface MapLayoutCity {
    id: number;
    name: string;
    level: number;
    region: number;
    x: number;
    y: number;
    path: number[];
}

export interface MapLayout {
    mapName: string;
    cityList: MapLayoutCity[];
    regionMap: Record<number, string>;
    levelMap: Record<number, string>;
}

export interface MapLayoutLoaderOptions {
    loadScenario?: (scenarioId: number) => Promise<ScenarioDefinition>;
    loadMap?: typeof loadMapDefinitionByName;
    loadRegionMap?: typeof loadRegionDisplayMapByName;
}

const layoutCache = new Map<string, MapLayout>();

const CITY_LEVEL_MAP: Record<number, string> = {
    1: '수',
    2: '진',
    3: '관',
    4: '이',
    5: '소',
    6: '중',
    7: '대',
    8: '특',
};

const parseScenarioId = (scenario: string): number | null => {
    const normalized = scenario.replace(/^scenario_/i, '').replace(/\.json$/i, '');
    if (!/^\d+$/.test(normalized)) {
        return null;
    }
    const scenarioId = Number(normalized);
    return Number.isSafeInteger(scenarioId) ? scenarioId : null;
};

const resolveMapName = async (
    scenario: string,
    loadScenario: (scenarioId: number) => Promise<ScenarioDefinition>
): Promise<string> => {
    const scenarioId = parseScenarioId(scenario);
    if (scenarioId === null) {
        return 'che';
    }
    try {
        const definition = await loadScenario(scenarioId);
        return definition.config.environment.mapName;
    } catch {
        // 운영 DB가 보존된 상태에서 해당 commit에 scenario resource가 없을 수
        // 있으므로 기존 기본 map인 che로 안전하게 돌아갑니다.
        return 'che';
    }
};

export const loadMapLayoutByName = async (
    mapName: string,
    options: MapLayoutLoaderOptions = {}
): Promise<MapLayout> => {
    const useCache = !options.loadScenario && !options.loadMap && !options.loadRegionMap;
    const cached = useCache ? layoutCache.get(mapName) : undefined;
    if (cached) {
        return cached;
    }

    const [map, regionMap] = await Promise.all([
        (options.loadMap ?? loadMapDefinitionByName)(mapName),
        (options.loadRegionMap ?? loadRegionDisplayMapByName)(mapName),
    ]);
    const layout: MapLayout = {
        mapName,
        cityList: map.cities.map((city) => ({
            id: city.id,
            name: city.name,
            level: city.level,
            region: city.region,
            x: city.position.x,
            y: city.position.y,
            path: [...city.connections],
        })),
        regionMap,
        levelMap: CITY_LEVEL_MAP,
    };

    if (useCache) {
        layoutCache.set(mapName, layout);
    }
    return layout;
};

export const loadMapLayout = async (scenario: string, options: MapLayoutLoaderOptions = {}): Promise<MapLayout> => {
    const mapName = await resolveMapName(scenario, options.loadScenario ?? loadScenarioDefinitionById);
    return loadMapLayoutByName(mapName, options);
};

// 서버별 배포에서는 현재 기수의 시나리오 파일이 Gateway 리소스에 없을 수 있다.
// 턴 엔진과 같은 설치 당시의 지도를 우선하고, 지도명이 없는 이전 월드만 파일을 조회한다.
export const loadWorldMapLayout = async (
    world: Pick<WorldStateRow, 'config' | 'scenarioCode'> | null,
    profileScenario: string
): Promise<MapLayout> => {
    const config = asRecord(world?.config);
    for (const mapName of [asRecord(config.environment).mapName, asRecord(config.map).mapName]) {
        if (typeof mapName === 'string' && mapName.trim()) {
            return loadMapLayoutByName(mapName.trim());
        }
    }
    return loadMapLayout(world?.scenarioCode?.trim() || profileScenario);
};

export const loadCurrentMapLayout = async (ctx: Pick<GameApiContext, 'db' | 'profile'>): Promise<MapLayout> => {
    const world = await ctx.db.worldState.findFirst({ select: { config: true, scenarioCode: true } });
    return loadWorldMapLayout(world, ctx.profile.scenario);
};
