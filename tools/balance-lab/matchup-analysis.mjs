import { BASE_UNITS } from './design.mjs';
import { scoreGroup } from './opportunities.mjs';

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// 동일 전투를 공수 양쪽 관점에서 읽는다. 역할을 뒤집은 두 값을 독립 표본으로 세지 않는다.
export function readBattle(row, half = null) {
    const { tech, profile, unit, opponent, wall, values, attack, defend } = row;
    const samples = half === null ? values : values.filter((_, i) => i % 2 === half);
    const [dead, killed, spent, otherSpent, damage, captured] = row.values[0].map((_, i) =>
        avg(samples.map((s) => s[i]))
    );
    const common = { tech, profile, unit, crew: attack, rice: spent, kept: 1 - dead / attack };
    if (wall)
        return [
            {
                ...common,
                wall,
                damage,
                captured,
                ...(defend ? { opponent, defend, defenderKept: 1 - killed / defend } : {}),
            },
        ];
    const exchange = killed / defend - dead / attack;
    const sides = [
        { ...common, role: 'attack', opponent, exchange, loss: killed / defend, kills: killed },
        {
            tech,
            profile,
            unit: opponent,
            role: 'defend',
            opponent: unit,
            crew: defend,
            exchange: -exchange,
            kept: 1 - killed / defend,
            loss: dead / attack,
            kills: dead,
            rice: otherSpent,
        },
    ];
    // 장수 배분을 고정한 대진에서 상대는 병종에 맞는 배분을 쓴다. 평가 대상만 남긴다.
    return row.fixedRole ? sides.filter((s) => s.role === row.fixedRole) : sides;
}

// 지역 병종을 해금하는 어느 한 도시를 가져도 함께 얻는 동군 병종. CHE의 기술·단일 도시·지역 요건에 한한다.
export function alternatives(stage, ids, unit) {
    const eligible = Object.values(stage.local).filter((s) => s.includes(unit));
    if (!eligible.length) throw new Error('No matching city for ' + unit);
    return ids.filter((id) => id !== unit && eligible.every((s) => s.includes(id)));
}

// 적 손실률과 아군 잔존율 중 큰 가중치를 1로 정규화한다.
// 각 경쟁자를 허용폭보다 더 앞서는 가중치 구간의 교집합을 계산한다.
export function leadsAtSomeWeight(subject, others, margin) {
    const possible = (primary, secondary) => {
        let low = 0,
            high = 1;
        for (const other of others) {
            // intercept + slope * w > 0,  0 <= w <= 1
            const intercept = subject[primary] - other[primary] - margin;
            const slope = subject[secondary] - other[secondary];
            if (Math.abs(slope) < 1e-12) {
                if (intercept <= 1e-12) return false;
            } else if (slope > 0) low = Math.max(low, -intercept / slope);
            else high = Math.min(high, -intercept / slope);
            if (high - low <= 1e-12) return false;
        }
        return true;
    };
    return others.length > 0 && (possible('loss', 'kept') || possible('kept', 'loss'));
}

// 기존 조사의 평탄 과제 제외와 동률 분할 규칙을 동군에 그대로 적용한다.
function roleShares(groups, tasks, margin) {
    const result = new Map();
    for (const ids of Object.values(groups)) {
        const group = { id: 'peers', choices: ids.map((id) => ({ key: String(id) })) };
        const cases = tasks.flatMap((t, index) =>
            ['exchange', 'loss', 'kept'].map((need) => ({
                id: need + '/' + index,
                need,
                direction: 'max',
                margin,
                values: Object.fromEntries(ids.map((id) => [id, [t[id][need]]])),
            }))
        );
        for (const { key, share } of scoreGroup(group, cases, {}, 1).choices) result.set(Number(key), share);
    }
    return result;
}

// 같은 군의 여러 병종이 앞서도 한 과제의 몫은 한 번만 배분한다.
function familyScores(tasks, ids, arm, groups, margin) {
    const eligible = Object.groupBy(ids, arm);
    const families = Object.keys(eligible).map(Number);
    const compare = (metric) => {
        const winners = [];
        for (const t of tasks) {
            const scores = families.map((family) => Math.max(...eligible[family].map((id) => t[id][metric])));
            const best = Math.max(...scores);
            if (best - Math.min(...scores) <= margin + 1e-12) continue;
            const opponent = t[ids[0]].opponent;
            winners.push({
                weight: 1 / groups[arm(opponent)].length,
                leaders: families.filter((_, i) => best - scores[i] <= margin + 1e-12),
            });
        }
        const weight = winners.reduce((s, w) => s + w.weight, 0);
        return families.map((family) => {
            const wins = winners.filter((w) => w.leaders.includes(family));
            return {
                active: winners.length,
                near: wins.length,
                sole: wins.filter((w) => w.leaders.length === 1).length,
                share: winners.length ? wins.reduce((s, w) => s + 1 / w.leaders.length, 0) / winners.length : null,
                byArm: weight ? wins.reduce((s, w) => s + w.weight / w.leaders.length, 0) / weight : null,
            };
        });
    };
    const exchange = compare('exchange');
    const loss = compare('loss');
    const kept = compare('kept');
    return families.map((family, i) => {
        const rivals = ids.filter((id) => arm(id) !== family);
        // 한 병종이 두 목표를 함께 달성해야 한다. 동군의 서로 다른 최고값을 섞지 않는다.
        const mixedSole = tasks.filter((t) => {
            const others = rivals.map((id) => t[id]);
            return eligible[family].some((id) => leadsAtSomeWeight(t[id], others, margin));
        }).length;
        return { family, ...exchange[i], loss: loss[i], kept: kept[i], tasks: tasks.length, mixedSole };
    });
}

export function comparisons(data, { half = null, margin = 0.02 } = {}) {
    const { rows, units, stages } = data;
    const lookup = new Map(units.map((u) => [u.id, u]));
    const arm = (id) => lookup.get(id).armType;
    const summary = { family: [], unit: [], siege: [] };
    for (const stage of stages) {
        const { tech, all, common } = stage;
        const groups = Object.groupBy(all, arm);
        const records = rows.filter((r) => r.tech === tech).flatMap((r) => readBattle(r, half));
        for (const [profile, battles] of Object.entries(Object.groupBy(records, (r) => r.profile))) {
            if (battles[0].wall) {
                summary.siege.push(...battles);
                continue;
            }
            const byUnit = Object.groupBy(battles, (r) => r.unit);
            const tasks = Object.values(Object.groupBy(battles, (r) => r.role + '/' + r.opponent)).map((list) =>
                Object.fromEntries(list.map((r) => [r.unit, r]))
            );
            for (const [pool, ids] of Object.entries({ base: BASE_UNITS, common, all })) {
                for (const result of familyScores(tasks, ids, arm, groups, margin))
                    summary.family.push({ tech, profile, pool, ...result });
            }
            const shares = roleShares(groups, tasks, margin);
            for (const id of all) {
                const group = groups[arm(id)];
                const linked = alternatives(stage, group, id);
                const others = group.filter((u) => u !== id);
                const gap = (ids, metric) =>
                    tasks.map((t) => t[id][metric] - Math.max(...ids.map((u) => t[u][metric])));
                const stats = (ids, metric) => {
                    if (!ids.length) return null;
                    const diff = gap(ids, metric);
                    return {
                        near: diff.filter((v) => v >= -margin - 1e-12).length,
                        sole: diff.filter((v) => v > margin + 1e-12).length,
                        meanGap: avg(diff),
                        bestGap: Math.max(...diff),
                    };
                };
                const cases = byUnit[id];
                const avgMetric = (metric) => avg(cases.map((r) => r[metric]));
                summary.unit.push({
                    tech,
                    profile,
                    id,
                    name: lookup.get(id).name,
                    family: arm(id),
                    crew: cases[0].crew,
                    tasks: tasks.length,
                    linked,
                    roleShare: shares.get(id),
                    mixedSole: others.length
                        ? tasks.filter((t) =>
                              leadsAtSomeWeight(
                                  t[id],
                                  others.map((peer) => t[peer]),
                                  margin
                              )
                          ).length
                        : null,
                    exchange: avgMetric('exchange'),
                    kills: avgMetric('kills'),
                    rice: avgMetric('rice'),
                    open: stats(
                        all.filter((u) => u !== id),
                        'exchange'
                    ),
                    familyExchange: stats(others, 'exchange'),
                    familyLoss: stats(others, 'loss'),
                    familyKept: stats(others, 'kept'),
                    local: stats(linked, 'exchange'),
                });
            }
        }
    }
    summary.withinFamily = Object.values(Object.groupBy(summary.unit, (r) => r.tech + '/' + r.id)).map((rows) => {
        const { tech, family, id, name } = rows[0];
        const active = rows.filter((r) => r.roleShare !== null);
        return {
            tech,
            family,
            id,
            name,
            profiles: active.length,
            share: active.length ? avg(active.map((r) => r.roleShare)) : null,
        };
    });
    return summary;
}
