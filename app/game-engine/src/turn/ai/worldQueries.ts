import type { TurnDiplomacy, TurnGeneral } from '../types.js';
import type { AiWorldView } from './types.js';

// 예약 턴은 패치가 적용된 행 중 필요한 것만 복사한다. 기존 전체 목록 기반 world view도 같은 순서를 유지한다.
export const filterGenerals = (world: AiWorldView, matches: (row: Readonly<TurnGeneral>) => boolean): TurnGeneral[] =>
    world.filterGenerals?.(matches) ?? world.listGenerals().filter(matches);

export const filterDiplomacy = (
    world: AiWorldView,
    matches: (row: Readonly<TurnDiplomacy>) => boolean
): TurnDiplomacy[] => world.filterDiplomacy?.(matches) ?? world.listDiplomacy().filter(matches);
