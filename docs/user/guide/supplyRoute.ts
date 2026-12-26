import type { PracticeCity } from './fieldGuide.js';

/** 연결선을 따라가는 예시 한 경로만 찾는다. 이동 명령의 비용이나 전쟁 판정은 다루지 않는다. */
export function supplyRoute(
    cities: Map<number, PracticeCity>,
    start: number,
    end: number,
    owned: Set<number>
): number[] {
    if (!owned.has(start) || !owned.has(end)) return [];
    const queue = [start];
    const previous = new Map<number, number>([[start, start]]);
    for (const id of queue) {
        if (id === end) {
            const route = [end];
            while (route[0] !== start) route.unshift(previous.get(route[0]!)!);
            return route;
        }
        for (const next of cities.get(id)?.links ?? []) {
            if (!owned.has(next) || previous.has(next)) continue;
            previous.set(next, id);
            queue.push(next);
        }
    }
    return [];
}
