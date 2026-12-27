// 점수·금·확률을 더하지 않는다. 각 과제의 최선에 가까운 선택지만 그 과제의 비중을 나눈다.
const epsilon = 1e-10;
const mean = (values) => values.reduce((sum, x) => sum + x, 0) / values.length;
const dict = (keys, fn) => Object.fromEntries(keys.map((key) => [key, fn(key)]));
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const weight = (value) => Number.isFinite(value) && value >= 0 && value <= 1e6;

export function validateWeights(config, rows) {
    const allowed = ['needs', 'cases', 'marginScale', 'defaultWeight'];
    if (!object(config) || Object.keys(config).some((key) => !allowed.includes(key)))
        throw new Error('Unknown weight option');
    for (const [field, id] of [
        ['needs', 'need'],
        ['cases', 'id'],
    ]) {
        if (!Object.hasOwn(config, field)) continue;
        const keys = new Set(rows.map((row) => row[id]));
        if (!object(config[field])) throw new Error(`Invalid ${field}`);
        for (const [key, value] of Object.entries(config[field]))
            if (!keys.has(key) || !weight(value)) throw new Error(`Invalid ${field}: ${key}`);
    }
    for (const key of ['marginScale', 'defaultWeight'])
        if (Object.hasOwn(config, key) && !weight(config[key])) throw new Error(`Invalid ${key}`);
}

function classify(row, keys, control, config, half) {
    const { id, need, direction, values } = row;
    const sign = direction === 'min' ? -1 : 1;
    const margin = row.margin * (config.marginScale ?? 1);
    const means = dict(Object.keys(values), (key) => {
        const data = values[key];
        return mean(half === null || data.length === 1 ? data : data.filter((_, i) => i % 2 === half));
    });
    const score = (key) => sign * means[key];
    const best = Math.max(...keys.map(score));
    const range = best - Math.min(...keys.map(score));
    const gain = control ? best - score(control) : null;
    const needWeight = config.needs?.[need] ?? config.defaultWeight ?? 1;
    const caseWeight = config.cases?.[id] ?? 1;
    // 대조보다 나빠진 선택지만 있거나 전원이 실용 오차 안이면 배분하지 않는다.
    const reason =
        !needWeight || !caseWeight
            ? 'disabled'
            : range <= margin + epsilon
              ? 'flat'
              : control && gain <= margin + epsilon
                ? 'no-gain'
                : null;
    const winners = reason
        ? []
        : keys.filter(
              (key) =>
                  best - score(key) <= margin + epsilon && (!control || score(key) - score(control) > margin + epsilon)
          );
    return { id, need, direction, margin, means, range, gain, reason, winners, caseWeight, needWeight, allocation: 0 };
}

function allocate(group, rows, config, half = null) {
    const keys = group.choices.filter((c) => !c.control && !c.hidden).map((c) => c.key);
    const control = group.choices.find((c) => c.control)?.key;
    const cases = rows.map((row) => classify(row, keys, control, config, half));
    const active = cases.filter((row) => !row.reason);
    const byNeed = Object.groupBy(active, (row) => row.need);
    const total = Object.values(byNeed).reduce((sum, list) => sum + list[0].needWeight, 0);
    const choices = dict(keys, (key) => ({ key, share: total ? 0 : null, sole: 0, shared: 0, byNeed: {} }));
    for (const [need, list] of Object.entries(byNeed)) {
        const mass = list.reduce((sum, row) => sum + row.caseWeight, 0);
        for (const row of list) {
            row.allocation = (row.needWeight / total) * (row.caseWeight / mass);
            for (const key of row.winners) {
                const choice = choices[key];
                const share = row.allocation / row.winners.length;
                choice.share += share;
                choice.byNeed[need] = (choice.byNeed[need] ?? 0) + share;
                if (row.winners.length === 1) choice.sole++;
                else choice.shared++;
            }
        }
    }
    return { choices, cases, active, total };
}

// 장비 가격과 병종 요구 기술은 선택 가능 집합만 좁힌다. 원래의 전투 입력은 다시 쓰지 않는다.
function availability(group, rows, config) {
    const field = group.axis === 'unit' ? 'requiredTech' : group.id.startsWith('item.shop.') ? 'cost' : null;
    if (!field) return [];
    const limits = [...new Set(group.choices.filter((c) => !c.control).map((c) => c[field]))].sort((a, b) => a - b);
    return limits.map((limit) => {
        const eligible = group.choices.filter((c) => c.control || c[field] <= limit);
        const { choices } = allocate({ ...group, choices: eligible }, rows, config);
        return { field, limit, shares: dict(Object.keys(choices), (key) => choices[key].share) };
    });
}

export function scoreGroup(group, rows, config = {}, samples) {
    const all = group.choices.map((c) => c.key);
    if (
        !rows.length ||
        new Set(rows.map((r) => r.id)).size !== rows.length ||
        new Set(all).size !== all.length ||
        group.choices.filter((c) => c.control).length > 1 ||
        !group.choices.some((c) => !c.control && !c.hidden)
    )
        throw new Error(`Invalid comparison group: ${group.id}`);
    for (const { id, direction, margin, values } of rows) {
        const n = values[all[0]]?.length;
        if (
            !['max', 'min'].includes(direction) ||
            !weight(margin) ||
            (n !== 1 && n !== samples) ||
            Object.keys(values).length !== all.length ||
            all.some((k) => !Array.isArray(values[k]) || values[k].length !== n || !values[k].every(Number.isFinite))
        )
            throw new Error(`Invalid or incomplete measurements: ${group.id}/${id}`);
    }
    const { choices, cases, active, total } = allocate(group, rows, config);
    const keys = Object.keys(choices);
    const halves = [0, 1].map((index) => allocate(group, rows, config, index).choices);
    const enabled = cases.filter((row) => row.reason !== 'disabled');
    const control = group.choices.find((c) => c.control)?.key;
    for (const choice of Object.values(choices)) {
        const key = choice.key;
        if (control) {
            const gains = enabled.map((r) => (r.means[key] - r.means[control]) * (r.direction === 'min' ? -1 : 1));
            choice.improved = gains.filter((x, i) => x > enabled[i].margin + epsilon).length;
            choice.worsened = gains.filter((x, i) => x < -enabled[i].margin - epsilon).length;
        }
        choice.halfShares = halves.map((part) => part[key].share);
        choice.strongest =
            active
                .filter((r) => r.winners.includes(key))
                .toSorted((a, b) => b.allocation / b.winners.length - a.allocation / a.winners.length)[0]?.id ?? null;
        // 엄격한 Pareto 열위만 표시한다. 한 번이라도 더 나은 관측이 있으면 지배로 부르지 않는다.
        choice.dominatedBy = keys.filter((other) => {
            if (other === key) return false;
            let better = false;
            for (const row of enabled) {
                const delta = (row.means[other] - row.means[key]) * (row.direction === 'min' ? -1 : 1);
                if (delta < -epsilon) return false;
                if (delta > row.margin + epsilon) better = true;
            }
            return better;
        });
    }
    // 같은 몫이어도 같은 실험 결과를 공유하는 후보와 각기 다른 전문가는 구별한다.
    const identical = [];
    const checked = new Set();
    if (enabled.length)
        for (const key of keys) {
            if (checked.has(key)) continue;
            const peers = keys.filter((other) =>
                enabled.every((row) => Math.abs(row.means[other] - row.means[key]) <= epsilon)
            );
            if (peers.length > 1) identical.push(peers);
            for (const peer of peers) checked.add(peer);
        }
    const uniform = 1 / keys.length;
    const distance = total ? keys.reduce((sum, key) => sum + Math.abs(choices[key].share - uniform), 0) / 2 : null;
    const counts = Object.fromEntries(
        Object.entries(Object.groupBy(cases, (r) => r.reason ?? 'allocated')).map(([key, list]) => [key, list.length])
    );
    return {
        id: group.id,
        title: group.title,
        uniform,
        identical,
        availability: availability(group, rows, config),
        distance,
        counts,
        covered: keys.filter((k) => choices[k].share > 0).length,
        choices: Object.values(choices),
        cases,
    };
}

export function scoreSurvey(catalog, measurements, config, samples) {
    validateWeights(config, Object.values(measurements).flat());
    return catalog.groups.map((group) => scoreGroup(group, measurements[group.id], config, samples));
}

// 동일한 seed와 과제에서 다시 채점한다. 순위가 그대로인 수치 변경도 원 단위로 남긴다.
export function compareScores(current, baseline) {
    for (const [i, group] of current.entries()) {
        const before = baseline[i];
        if (group.id !== before.id || group.cases.length !== before.cases.length)
            throw new Error('Incompatible groups');
        group.previousDistance = before.distance;
        for (const [j, choice] of group.choices.entries()) {
            const old = before.choices[j];
            if (old.key !== choice.key) throw new Error('Incompatible choices');
            choice.previousShare = old.share;
        }
        for (const [j, row] of group.cases.entries()) {
            const old = before.cases[j];
            if (
                row.id !== old.id ||
                row.direction !== old.direction ||
                row.margin !== old.margin ||
                row.need !== old.need
            )
                throw new Error('Incompatible cases');
            row.change = dict(Object.keys(row.means), (key) => row.means[key] - old.means[key]);
        }
    }
}
