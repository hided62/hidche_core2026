import { loadUnitSetDefinitionByName } from '@sammo-ts/game-engine/scenario/unitSetLoader.js';
import { loadActionModuleBundle, normalizeScenarioEffect, type ScenarioEffectKey } from '@sammo-ts/logic';
import { resolveBattleResourceKeys } from '../battleSim/environment.js';
import type { WorldStateRow } from '../context.js';
import { waitForAllReads } from '../services/waitForAllReads.js';
import { loadEquipmentTradeItemOrder } from './commandInput.js';

const loadResources = async (unitSetName: string, scenarioEffect: ScenarioEffectKey | null, scenarioCode: string) => {
    const [unitSet, itemOrder] = await waitForAllReads([
        loadUnitSetDefinitionByName(unitSetName),
        loadEquipmentTradeItemOrder(scenarioCode),
    ]);
    const moduleBundle = await loadActionModuleBundle(unitSet, scenarioEffect);
    return { unitSet, moduleBundle, itemOrder };
};

// 릴리스에 묶인 병종·시나리오 파일과 행동 모듈만 재사용한다. 연월, 보유 자원,
// 명령 제약과 거래 가능 여부 등 실제 게임 상태는 요청마다 다시 계산한다.
let last: { key: string; pending: ReturnType<typeof loadResources> } | undefined;

export const loadCommandTableResources = async (
    world: Pick<WorldStateRow, 'config' | 'scenarioCode'>,
    profileId: string
) => {
    const { unitSetName, scenarioEffect: effect } = resolveBattleResourceKeys(world, profileId);
    const scenarioEffect = normalizeScenarioEffect(effect);
    const key = JSON.stringify([unitSetName, scenarioEffect, world.scenarioCode]);
    if (last?.key === key) return last.pending;
    const pending = loadResources(unitSetName, scenarioEffect, world.scenarioCode).catch((error: unknown) => {
        if (last?.pending === pending) last = undefined;
        throw error;
    });
    last = { key, pending };
    return pending;
};
