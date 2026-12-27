import { BUILDS } from './design.mjs';

export const SURVEY_VERSION = 'balance-opportunities-v1';
export const AXES = ['nation', 'personality', 'family', 'unit', 'domestic', 'eventDomestic', 'war', 'item', 'tech'];

const empty = { key: 'none', name: '미장착·무특성', control: true };
const trait = (entry) => {
    const { key, name, info, selection, slot, unique, buyable, cost, reqSecu, consumable, initialCharges } = entry;
    return { key, name, info, selection, slot, unique, buyable, cost, reqSecu, consumable, initialCharges };
};

const requiredTech = (unit) => Math.max(0, ...unit.requirements.filter((r) => r.type === 'ReqTech').map((r) => r.tech));

export async function surveyCatalog(logic, unitSet, axes, maxTechLevel) {
    const bundle = await logic.loadActionModuleBundle(unitSet);
    const units = unitSet.crewTypes.filter((u) => u.armType > 0);
    // 표준 병종군 대표는 고정 ID로 지정한다. 등록 순서나 시나리오 기본 병종과 무관하다.
    const base = unitSet.id === 'ludo_rathowm' ? 217000 : 1000;
    const representatives = [1, 2, 3, 4, 5].map((arm) => {
        const unit = units.find((u) => u.id === base + arm * 100 && u.armType === arm);
        if (!unit || requiredTech(unit)) throw new Error(`Missing basic unit for arm ${arm}`);
        return unit;
    });
    const groups = [];
    function add(axis, title, choices, id = axis) {
        if (!axes.includes(axis)) return;
        if (!choices.length || new Set(choices.map((c) => c.key)).size !== choices.length)
            throw new Error(`Empty or duplicate choices: ${id}`);
        groups.push({ id, axis, title, choices });
    }
    add(
        'nation',
        '국가 성향',
        bundle.nationTraitModules.map((entry) => ({
            ...trait(entry),
            nationTrait: entry.key,
            name: entry.key === 'che_중립' ? '중립' : entry.name,
            control: entry.key === 'che_중립',
            hidden: !logic.AVAILABLE_NATION_TRAIT_KEYS.includes(entry.key),
        }))
    );
    const traits = [
        ['personality', '성격', 'personal', await logic.loadPersonalityTraitModules([...logic.PERSONALITY_TRAIT_KEYS])],
        ['domestic', '내정 특기', 'special', await logic.loadDomesticTraitModules([...logic.DOMESTIC_TRAIT_KEYS])],
        [
            'eventDomestic',
            '이벤트 내정 특기',
            'special',
            await logic.loadEventDomesticTraitModules([...logic.EVENT_DOMESTIC_TRAIT_KEYS]),
        ],
        ['war', '전투 특기', 'special2', await logic.loadWarTraitModules([...logic.WAR_TRAIT_KEYS])],
    ];
    for (const [axis, title, slot, modules] of traits) {
        add(axis, title, [
            empty,
            ...modules.map((entry) => ({
                ...trait(entry),
                generalPatch: { [slot]: entry.key },
                hidden: axis === 'personality' && !logic.JOIN_PERSONALITY_TRAIT_KEYS.includes(entry.key),
            })),
        ]);
    }
    const itemGroups = Object.groupBy(
        bundle.itemModules,
        (item) => `${item.key.startsWith('event_') ? 'event' : item.unique ? 'unique' : 'shop'}.${item.slot}`
    );
    const pools = { event: '이벤트', unique: '유니크', shop: '일반' };
    const slots = { horse: '말', weapon: '무기', book: '서적', item: '도구' };
    for (const [id, items] of Object.entries(itemGroups)) {
        const [pool, slot] = id.split('.');
        if (!slots[slot]) throw new Error(`Unsupported slot: ${slot}`);
        add(
            'item',
            `${pools[pool]} ${slots[slot]}`,
            [
                empty,
                ...items.map((item) => ({
                    ...trait(item),
                    generalPatch: { [slot]: item.key },
                })),
            ],
            `item.${id}`
        );
    }
    add(
        'family',
        '병종군',
        representatives.map((unit) => ({
            key: String(unit.armType),
            name: unitSet.armTypes[unit.armType],
            unit: unit.id,
        }))
    );
    add(
        'unit',
        '병종',
        units.map((unit) => ({
            key: String(unit.id),
            name: unit.name,
            unit: unit.id,
            arm: unit.armType,
            requirements: unit.requirements,
            requiredTech: requiredTech(unit),
        }))
    );
    add(
        'tech',
        '국가 기술 단계',
        Array.from({ length: maxTechLevel + 1 }, (_, level) => {
            const tech = level * 1000;
            return {
                key: String(level),
                name: `${level}등급`,
                tech,
                ability: logic.getTechAbility(tech, maxTechLevel),
                costFactor: logic.getTechCost(tech, maxTechLevel),
                meetsTech: units.filter((u) => requiredTech(u) <= tech).map((u) => u.id),
            };
        })
    );
    const catalog = {
        unitSet: unitSet.id,
        groups,
        maxTechLevel,
        builds: BUILDS,
        fixedTech: Math.min(maxTechLevel * 1000, Math.max(3000, ...units.map(requiredTech))),
        representatives: representatives.map((unit) => unit.id),
        regionalOpponent:
            units
                .filter(
                    (u) =>
                        u.armType === 1 && u.requirements.some((r) => r.type === 'ReqCities' || r.type === 'ReqRegions')
                )
                .toSorted((a, b) => a.id - b.id)[0]?.id ?? null,
    };
    return { bundle, catalog };
}

// 모든 후보가 같은 과제를 푼다. 병종 자체를 바꿀 때에는 능력치 배분별로 따로 비교한다.
export function battleCases(catalog, axis) {
    const units = catalog.representatives;
    const varyingUnit = axis === 'unit' || axis === 'family';
    const subjects = varyingUnit
        ? Object.keys(BUILDS).map((build) => ({ build }))
        : units.map((unit, index) => ({ unit, build: ['martial', 'martial', 'martial', 'scholar', 'command'][index] }));
    const cases = [];
    for (const subject of subjects) {
        const add = (need, opponent, role, extra = {}) => {
            const id = [need, subject.build, subject.unit ?? 'candidate', opponent, role].join('/');
            const goal = catalog.attackGoal ?? 'exchange';
            const attack = need === 'attack' && goal !== 'exchange';
            cases.push({
                id,
                need,
                ...subject,
                opponent,
                opponentBuild: opponent === units[3] ? 'scholar' : opponent === units[4] ? 'command' : 'martial',
                role,
                mode: 'field',
                metric: need === 'siege' ? 'wallDamage' : 'exchange',
                direction: 'max',
                margin: need === 'siege' ? 500 : 0.02,
                // 과제 ID를 유지해 승수나 공격 목표만 바꾼 실험에서도 같은 seed로 시작한다.
                ...(catalog.wins ? { commonPatch: { killnum: catalog.wins, warnum: catalog.wins } } : {}),
                ...(attack ? { metric: 'enemyLoss' } : {}),
                ...(attack && goal === 'line-loss' ? { mode: 'line', wall: 0 } : {}),
                ...extra,
            });
        };
        for (const opponent of [...units, ...(catalog.regionalOpponent ? [catalog.regionalOpponent] : [])])
            for (const role of ['attack', 'defend']) add(role, opponent, role);
        add('siege', units[0], 'attack', { mode: 'siege', wall: 5000 });
        // 교환차에 드러나지 않는 약탈과 저격 대응을 별도 목표로 측정한다.
        add('income', units[1], 'attack', { metric: 'goldGain', margin: 0 });
        add('care', units[1], 'defend', {
            opponentPatch: { special2: 'che_저격' },
            metric: 'injury',
            direction: 'min',
            margin: 0.5,
        });
        for (const role of ['attack', 'defend']) {
            for (const opponent of units) add('mobilize', opponent, role, { wallet: 900 });
            add('attrition', units[3], role, { condition: 'depleted', opponentPatch: { special2: 'che_반계' } });
            add('attrition', units[2], role, { condition: 'depleted', opponentPatch: { special2: 'che_격노' } });
        }
    }
    return cases;
}
