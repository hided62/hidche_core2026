import { makePayload, nativeBuild, observe } from './design.mjs';
import { economicTools } from './economy.mjs';

// CHE 전용 실험. 플레이어가 한 도시만 보유했을 때의 대안과 모든 지역이 열린 경우를 분리한다.
export function choiceSets(logic, unitSet, map, tech) {
    const choices = (cities) => {
        const context = {
            general: { nationId: 1 },
            nation: { id: 1, meta: { tech } },
            currentYear: 200,
            startYear: 180,
            map,
            cities: cities.map(({ id, level }) => ({ id, level, nationId: 1 })),
        };
        return unitSet.crewTypes
            .filter((u) => u.armType > 0 && logic.isCrewTypeAvailable(unitSet, u.id, context))
            .map((u) => u.id);
    };
    const all = choices(map.cities);
    const local = Object.fromEntries(map.cities.map((c) => [c.name, choices([c])]));
    const common = all.filter((u) => Object.values(local).every((ids) => ids.includes(u)));
    return { tech, all, common, local };
}

const specialist = { 1: 'che_보병', 2: 'che_궁병', 3: 'che_기병', 4: 'che_귀병', 5: 'che_공성' };
const wizard = { focus: 'che_집중', scheme: 'che_신산' };
const budgets = { draft: 900, 'expert-draft': 900, low: 600, middle: 1200, high: 1500 };
export const suites = {
    assignment: ['martial', 'scholar', 'command'],
    field: ['equal', 'draft', 'capacity'],
    specialist: ['expert', 'expert-draft'],
    magic: ['focus', 'scheme'],
    budget: ['low', 'middle', 'high'],
    siege: ['equal', 'draft', 'capacity', 'expert'],
    garrison: ['equal', 'thin', 'draft'],
};

export function matchupPlan(stages, suite, gold) {
    if (
        gold !== undefined &&
        (suite !== 'budget' ||
            !gold.length ||
            new Set(gold).size !== gold.length ||
            gold.some((n) => !Number.isSafeInteger(n) || n < 1))
    )
        throw new Error('Use distinct positive --gold values with --suite budget');
    const profiles = gold
        ? gold.map((wallet) => ({ profile: 'gold-' + wallet, wallet }))
        : suites[suite].map((profile) => ({ profile }));
    const rows = [];
    for (const { tech, all } of stages) {
        for (const options of profiles) {
            for (const unit of all) {
                if (suite === 'siege') {
                    for (const wall of [2000, 5000, 10000]) rows.push({ tech, ...options, unit, wall });
                } else if (suite === 'garrison') {
                    if (nativeBuild(unit) !== 'command') continue;
                    for (const opponent of all) rows.push({ tech, ...options, unit, opponent, wall: 5000 });
                } else if (suite === 'assignment') {
                    for (const opponent of all)
                        for (const fixedRole of ['attack', 'defend'])
                            rows.push({ tech, ...options, unit, opponent, fixedRole });
                } else {
                    for (const opponent of all) rows.push({ tech, ...options, unit, opponent });
                }
            }
        }
    }
    return rows;
}

export async function makeRunner(logic, CommandResolver, unitSet) {
    const war = await logic.loadWarTraitModules([...logic.WAR_TRAIT_KEYS]);
    const economy = economicTools(logic, CommandResolver, [], war, []);
    const classes = new Map(unitSet.crewTypes.map((u) => [u.id, u.armType]));
    function setup({ tech, profile, unit, opponent, wall, fixedRole, wallet = budgets[profile] }, seed) {
        const enemy = opponent ?? 1100;
        const patch = (id) => {
            const arm = classes.get(id);
            if (arm === 4 && wizard[profile]) return { special2: wizard[profile] };
            return profile.startsWith('expert') || wizard[profile] ? { special2: specialist[arm] } : {};
        };
        const cell = {
            role: 'attack',
            mode: wall && !opponent ? 'siege' : 'field',
            wall,
            unit,
            opponent: enemy,
            build: fixedRole === 'attack' ? profile : nativeBuild(unit),
            opponentBuild: fixedRole === 'defend' ? profile : nativeBuild(enemy),
            commonPatch: patch(unit),
            opponentPatch: patch(enemy),
            budget: profile === 'capacity' ? 'capacity' : 'equal-crew',
            tech,
        };
        const payload = makePayload(unitSet, cell, seed);
        if (wall && opponent) {
            const city = payload.defenderCity;
            city.def = city.wall = city.def_max = city.wall_max = wall;
            if (profile === 'thin') payload.defenderGenerals[0].crew = 2500;
        }
        // 징병 직후의 훈련·사기 저하를 제거하고, 같은 금으로 모집 가능한 병력 차이만 비교한다.
        if (wallet) economy.recruit(payload, { ...cell, wallet, quality: 'trained' });
        return payload;
    }
    function measure(row, seed, samples) {
        const values = [];
        let attack, defend;
        for (let i = 0; i < samples; i++) {
            // 공수 양쪽 후보를 바꿔도 같은 표본 인덱스에서 난수열의 시작을 맞춘다.
            const payload = setup(row, JSON.stringify([seed, row.tech, i]));
            attack = payload.attackerGeneral.crew;
            defend = payload.defenderGenerals[0]?.crew ?? 0;
            logic.processBattleSimJob(payload, {
                onBattleResolved(outcome) {
                    const a = observe(outcome, payload, 'attack');
                    const d = defend && observe(outcome, payload, 'defend');
                    values.push([a.dead, a.fieldKills, a.rice, d ? d.rice : 0, a.wallDamage, a.breakthrough]);
                },
            });
        }
        if (values.length !== samples || !values.every((sample) => sample.every(Number.isFinite)))
            throw new Error('Incomplete battle observations');
        return { ...row, attack, defend, values };
    }
    return { setup, measure };
}
