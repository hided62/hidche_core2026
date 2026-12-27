// 같은 효과가 여러 행동·성과·비용에 반복되어도 한 번만 센다. 단위가 다른 원값을 더하지 않는다.
const domestic = (...actions) =>
    actions.flatMap((name) => ['score', 'cost'].map((kind) => 'development/' + name + '/' + kind));
const goals = {
    농상: domestic('농업', '상업'),
    기술: domestic('기술'),
    수성: domestic('수비', '성벽'),
    치안: domestic('치안'),
    '민심·인구내정': domestic('민심', '인구'),
    금: ['income/gold'],
    쌀: ['income/rice'],
    인구증가: ['income/pop'],
    계략: ['strategy/계략/성공'],
    전략: ['strategy/의병모집/delay', 'strategy/의병모집/globalDelay'],
};
export function nationPreferences({ catalog, measurements }, levels = 3) {
    if (![2, 3].includes(levels)) throw new Error('Expected binary or ternary weights');
    const group = catalog.groups.find((g) => g.id === 'nation');
    if (!group) throw new Error('Survey must include nation');
    const rows = new Map(measurements.nation.map((row) => [row.id, row]));
    const control = group.choices.find((c) => c.control).key;
    const sign = (key, ids) => {
        const signs = new Set(
            ids.map((id) => {
                const { direction, values } = rows.get(id);
                if (values[key].length !== 1 || values[control].length !== 1)
                    throw new Error('Expected deterministic probe');
                return Math.sign(values[key][0] - values[control][0]) * (direction === 'min' ? -1 : 1);
            })
        );
        signs.delete(0);
        if (signs.size > 1) throw new Error('Conflicting effects in ' + key + ' ' + ids.join(','));
        return [...signs][0] ?? 0;
    };
    const choices = group.choices
        .filter((c) => !c.hidden && !c.control)
        .map(({ key }) => ({
            key,
            effects: Object.values(goals).map((ids) => sign(key, ids)),
            sole: 0,
            top: 0,
            share: 0,
            example: null,
        }));
    const total = levels ** Object.keys(goals).length - 1;
    let active = 0;
    const sum = (v) => v.reduce((a, b) => a + b, 0);
    for (let i = 1; i <= total; i++) {
        const weights = Object.keys(goals).map((_, index) => Math.floor(i / levels ** index) % levels);
        const scores = choices.map(({ effects }) => effects.reduce((s, v, j) => s + v * weights[j], 0));
        const best = Math.max(...scores);
        if (best <= 0) continue;
        active++;
        const winners = choices.filter((_, j) => scores[j] === best);
        for (const choice of winners) {
            choice.top++;
            choice.share += 1 / winners.length;
            if (winners.length === 1) {
                choice.sole++;
                if (!choice.example || sum(weights) < sum(choice.example)) choice.example = weights;
            }
        }
    }
    for (const choice of choices) choice.share = active ? choice.share / active : null;
    return { levels, goals: Object.keys(goals), total, active, choices };
}
