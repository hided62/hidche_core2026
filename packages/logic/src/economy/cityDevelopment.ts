import type { City } from '../domain/entities.js';

// 전선 보정까지 마친 도시 증가량 중 한도를 넘기는 부분만 1/4로 계산한다.
// 장수의 경험·공헌·연속 성공은 원래 점수를 쓰며 도시 정수화는 마지막에 한 번만 한다.
export const developCityValue = (current: number, maximum: number, gain: number): number => {
    const normal = Math.min(gain, Math.max(0, maximum - current));
    return Math.round(Math.max(0, current + normal + (gain - normal) / 4));
};

// 자연 증가와 풍년은 초과분을 만들지도, 이미 있는 초과분을 잘라내지도 않는다.
export const resolvePassiveCityValue = (current: number, maximum: number, next: number): number =>
    Math.round(Math.min(Math.max(current, maximum), next));

const domestic = { fixed: 50, percent: 10 };
const fortification = { fixed: 100, percent: 20 };
const decayRules = {
    population: { fixed: 1_000, percent: 20 },
    agriculture: domestic,
    commerce: domestic,
    security: domestic,
    defence: fortification,
    wall: fortification,
} as const;

type DevelopmentKey = keyof typeof decayRules;
const developmentKeys = Object.keys(decayRules) as DevelopmentKey[];

// 증축·감축 전의 한도나 초과 이력은 저장하지 않는다. 세수 지급 직후의 한도만 비교한다.
export const getCityExcessDecay = (city: City): Partial<City> | null => {
    let patch: Partial<City> | null = null;
    for (const key of developmentKeys) {
        const excess = city[key] - city[`${key}Max`];
        if (!(excess > 0)) continue;
        const { fixed, percent } = decayRules[key];
        const loss = Math.min(excess, fixed + Math.round((excess * percent) / 100));
        patch ??= {};
        patch[key] = city[key] - loss;
    }
    return patch;
};
