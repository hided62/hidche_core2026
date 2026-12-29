import {
    expandCommandGeneralRoster,
    expandCommandNationRoster,
    type CommandNationRoster,
    type NationChoice,
    type CommandGeneralCandidate,
    type CommandGeneralSummary,
    type CommandNationMember,
    type RefGeneralTargetOptions,
} from '@sammo-ts/common/game/commandRoster';
import { DIPLOMACY_STATE } from '@sammo-ts/logic';

import { formatCommandNumber } from './commandFormat.js';
import type { TurnCommandAmountPreset, TurnCommandNationScoutMessage, TurnCommandOption } from './commandInput.js';

export type { RefGeneralTargetOptions } from '@sammo-ts/common/game/commandRoster';

export interface GeneralTargetSource {
    id: number;
    name: string;
    nationId: number;
    cityId: number;
    npcState: number;
    officerLevel: number;
    gold?: number;
    rice?: number;
    leadership?: number;
    strength?: number;
    intel?: number;
    crew?: number;
    train?: number;
    atmos?: number;
    troopId?: number;
}

export interface NationTargetSource {
    id: number;
    name: string;
    color: string;
    capitalName?: string;
    level: number;
    power: number;
    generalCount: number;
    cityCount: number;
    diplomacyState: number;
    diplomacyTerm: number;
    adjacent: boolean;
    diplomacyRestricted?: boolean;
    /** Ref nation.gennum. 없으면 generalCount를 쓴다. */
    gennum?: number;
    /** 임관 금지(nation.scout). */
    blockScout?: boolean;
    /** 서버에서 purifyNationHtml로 정제한 임관 권유문. */
    scoutMessage?: string;
}

/** Ref AllowJoinDestNation이 쓰는 actor·시점 정보. */
export interface NationJoinContext {
    actorNpcState: number;
    relYear: number;
    openingPartYear: number;
    initialNationGenLimit: number;
}

export interface RefNationTargetOptions {
    nations: TurnCommandOption[];
    nationTargets: Record<string, TurnCommandOption[]>;
    nationScoutMessages: TurnCommandNationScoutMessage[];
}

const statsText = (entry: GeneralTargetSource): string =>
    [
        entry.leadership === undefined ? null : `통솔 ${formatCommandNumber(entry.leadership)}`,
        entry.strength === undefined ? null : `무력 ${formatCommandNumber(entry.strength)}`,
        entry.intel === undefined ? null : `지력 ${formatCommandNumber(entry.intel)}`,
    ]
        .filter(Boolean)
        .join(' · ');

interface GeneralTargetQuery {
    actorNationId: number;
    generals: readonly GeneralTargetSource[];
    nationNames: ReadonlyMap<number, string>;
    cityNames: ReadonlyMap<number, string>;
    troopNames?: ReadonlyMap<number, string>;
}

const projectMember = (
    entry: GeneralTargetSource,
    cityNames: ReadonlyMap<number, string>,
    troopNames?: ReadonlyMap<number, string>
): CommandNationMember => {
    const resources = [
        entry.gold === undefined ? null : `금 ${formatCommandNumber(entry.gold)}`,
        entry.rice === undefined ? null : `쌀 ${formatCommandNumber(entry.rice)}`,
    ]
        .filter(Boolean)
        .join(' · ');
    const readiness = [
        entry.crew === undefined ? null : `병력 ${formatCommandNumber(entry.crew)}`,
        entry.train === undefined ? null : `훈련 ${formatCommandNumber(entry.train)}`,
        entry.atmos === undefined ? null : `사기 ${formatCommandNumber(entry.atmos)}`,
    ]
        .filter(Boolean)
        .join(' · ');
    return {
        cityName: cityNames.get(entry.cityId) ?? null,
        troopName: entry.troopId ? (troopNames?.get(entry.troopId) ?? null) : null,
        gold: entry.gold,
        rice: entry.rice,
        crew: entry.crew,
        troopId: entry.troopId,
        resources,
        readiness,
    };
};

// Ref 등용·장수대상임관의 공개 정보는 전체 목록당 한 번만 만든다.
// 자국 장수의 상세는 새 행에만 덧붙여 다른 소속이 읽는 공개 행을 바꾸지 않는다.
export const createCommandGeneralProjection = ({
    generals,
    nationNames,
    cityNames,
}: Pick<GeneralTargetQuery, 'generals' | 'nationNames' | 'cityNames'>) => {
    const summaries = generals.map<CommandGeneralSummary>((entry) => [
        entry.id,
        entry.name,
        entry.nationId,
        nationNames.get(entry.nationId) ?? null,
        entry.npcState,
        statsText(entry),
        entry.npcState < 2 && entry.officerLevel !== 12,
    ]);
    return (actorNationId: number, troopNames?: ReadonlyMap<number, string>): CommandGeneralCandidate[] => {
        if (actorNationId === 0) return summaries;
        return summaries.map((summary, index): CommandGeneralCandidate => {
            const entry = generals[index]!;
            return actorNationId === entry.nationId
                ? [...summary, projectMember(entry, cityNames, troopNames)]
                : summary;
        });
    };
};

export const buildRefGeneralTargetOptions = (
    options: GeneralTargetQuery & { actorId: number }
): RefGeneralTargetOptions =>
    expandCommandGeneralRoster({
        actorId: options.actorId,
        candidates: createCommandGeneralProjection(options)(options.actorNationId, options.troopNames),
    });

const DIPLOMACY_LABELS: Record<number, string> = {
    [DIPLOMACY_STATE.WAR]: '전쟁',
    [DIPLOMACY_STATE.DECLARATION]: '선포',
    [DIPLOMACY_STATE.TRADE]: '교역',
    [DIPLOMACY_STATE.NON_AGGRESSION]: '불가침',
};

const NATION_TARGET_COMMANDS = [
    'che_물자원조',
    'che_불가침제의',
    'che_선전포고',
    'che_종전제의',
    'che_불가침파기제의',
    'che_피장파장',
    'che_이호경식',
    'che_급습',
] as const;

/** 피장파장으로 지정할 수 있는 전략(GameConst availableChiefCommand['전략']에서 자신 제외). */
export const COUNTER_STRATEGY_COMMAND_KEYS = [
    'che_필사즉생',
    'che_백성동원',
    'che_수몰',
    'che_허보',
    'che_의병모집',
    'che_이호경식',
    'che_급습',
] as const;

/** Ref che_임관 exportJSVars()의 notAvailable: AllowJoinDestNation의 대상 국가 조건. */
const joinAvailability = (
    join: NationJoinContext,
    actorNationId: number,
    target: NationTargetSource
): { available: boolean; reason: string } => {
    if (target.id === actorNationId) return { available: false, reason: '아국은 대상이 아닙니다.' };
    const gennum = target.gennum ?? target.generalCount;
    if (join.relYear < join.openingPartYear && join.initialNationGenLimit > 0 && gennum >= join.initialNationGenLimit) {
        return { available: false, reason: '임관이 제한되고 있습니다.' };
    }
    if (target.blockScout) return { available: false, reason: '임관이 금지되어 있습니다.' };
    if (join.actorNpcState < 2 && target.name.startsWith('ⓤ')) {
        return { available: false, reason: '유저장은 태수국에 임관할 수 없습니다.' };
    }
    if (join.actorNpcState !== 9 && target.name.startsWith('ⓞ')) {
        return { available: false, reason: '이민족 국가에 임관할 수 없습니다.' };
    }
    return { available: true, reason: '현재 임관 가능' };
};

const nationAvailability = (
    action: (typeof NATION_TARGET_COMMANDS)[number],
    actorNationId: number,
    target: NationTargetSource,
    strategyAvailable: boolean
): { available: boolean; reason: string } => {
    if (target.id === actorNationId) return { available: false, reason: '아국은 대상이 아닙니다.' };
    // Ref 피장파장은 쓸 수 있는 전략이 하나도 없으면 모든 국가를 불가로 표시한다.
    if (action === 'che_피장파장' && !strategyAvailable) {
        return { available: false, reason: '사용할 수 있는 전략이 없습니다.' };
    }
    if (action === 'che_피장파장' || action === 'che_이호경식') {
        const available = [DIPLOMACY_STATE.WAR, DIPLOMACY_STATE.DECLARATION].includes(target.diplomacyState as 0 | 1);
        return { available, reason: available ? '현재 발동 가능' : '선포, 전쟁중인 상대국에게만 가능합니다.' };
    }
    if (action === 'che_급습') {
        // Ref AllowDiplomacyWithTerm(1, 12): 선포 상태이고 남은 기간이 12개월 이상.
        const available = target.diplomacyState === DIPLOMACY_STATE.DECLARATION && target.diplomacyTerm >= 12;
        return { available, reason: available ? '현재 발동 가능' : '선포 12개월 이상인 상대국에만 가능합니다.' };
    }
    if (action === 'che_물자원조') {
        return target.diplomacyRestricted
            ? { available: false, reason: '상대국이 외교제한 중입니다.' }
            : { available: true, reason: '현재 원조 대상' };
    }
    if (action === 'che_불가침제의') {
        const available = ![DIPLOMACY_STATE.WAR, DIPLOMACY_STATE.DECLARATION].includes(target.diplomacyState as 0 | 1);
        return { available, reason: available ? '현재 제의 가능' : '교전·선포 중에는 제의 불가' };
    }
    if (action === 'che_선전포고') {
        if (!target.adjacent) return { available: false, reason: '인접 국가가 아닙니다.' };
        const available = ![DIPLOMACY_STATE.WAR, DIPLOMACY_STATE.DECLARATION, DIPLOMACY_STATE.NON_AGGRESSION].includes(
            target.diplomacyState as 0 | 1 | 7
        );
        return { available, reason: available ? '현재 선전포고 가능' : '현재 외교 관계에서는 선전포고 불가' };
    }
    if (action === 'che_종전제의') {
        const available = [DIPLOMACY_STATE.WAR, DIPLOMACY_STATE.DECLARATION].includes(target.diplomacyState as 0 | 1);
        return { available, reason: available ? '현재 종전 제의 가능' : '전쟁·선포 중인 국가가 아닙니다.' };
    }
    const available = target.diplomacyState === DIPLOMACY_STATE.NON_AGGRESSION;
    return { available, reason: available ? '현재 불가침 파기 제의 가능' : '불가침 중인 국가가 아닙니다.' };
};

/** 사령턴 외교 대상은 현재 명령에 맞는 국가부터 보이되, 예약 자체는 모든 대상을 유지한다. */
interface NationTargetQuery {
    actorNationId: number;
    nations: readonly NationTargetSource[];
    /** 없으면 임관 대상 가능 여부를 계산하지 않고 기본 국가 목록을 쓴다. */
    join?: NationJoinContext;
    /** 피장파장으로 지정할 수 있는 전략이 하나라도 있는지. 기본값 true. */
    strategyAvailable?: boolean;
}

export const projectCommandNations = (options: NationTargetQuery) => {
    const strategyAvailable = options.strategyAvailable ?? true;
    const baseOptions = options.nations.map<TurnCommandOption>((entry) => ({
        value: entry.id,
        label: entry.name,
        targetNames: { name: entry.name, capitalName: entry.capitalName ?? null },
        color: entry.color,
        description: `수도 ${entry.capitalName ?? '-'} · 국력 ${formatCommandNumber(entry.power)} · 도시 ${formatCommandNumber(entry.cityCount)} · 장수 ${formatCommandNumber(entry.generalCount)}`,
    }));
    const relations = options.nations.map(({ diplomacyState, diplomacyTerm }) => {
        const relation = DIPLOMACY_LABELS[diplomacyState] ?? `관계 ${diplomacyState}`;
        return diplomacyTerm > 0 ? `${relation} ${diplomacyTerm}턴` : relation;
    });
    // 외교 명령은 지금 가능한 대상부터, 이후 국력 내림차순과 같은 국력의 ID 순이다.
    // 공통 순서를 한 번 정하고 각 명령은 가부에 따라 순서를 유지하며 둘로 나눈다.
    const ordered = options.nations
        .map((entry, index) => ({ entry, index }))
        .sort((a, b) => b.entry.power - a.entry.power || a.entry.id - b.entry.id);
    const choices: CommandNationRoster['choices'] = {};
    for (const action of NATION_TARGET_COMMANDS) {
        const allowed: NationChoice[] = [];
        const blocked: NationChoice[] = [];
        for (const { entry, index } of ordered) {
            const { available, reason } = nationAvailability(action, options.actorNationId, entry, strategyAvailable);
            (available ? allowed : blocked).push([index, available, reason]);
        }
        choices[action] = allowed.concat(blocked);
    }
    const join = options.join;
    if (join) {
        // Ref 임관 목록은 nation 표 순서 그대로이며 불가 국가도 남긴다. 재야(0)는 국가가 아니다.
        const targets: NationChoice[] = [];
        options.nations.forEach((entry, index) => {
            if (entry.id <= 0) return;
            const { available, reason } = joinAvailability(join, options.actorNationId, entry);
            targets.push([index, available, reason]);
        });
        choices.che_임관 = targets;
    }
    // Ref che_임관·che_장수대상임관은 모든 국가의 권유문(scout_msg)을 함께 내보낸다.
    const nationScoutMessages = options.nations
        .filter((entry) => entry.id > 0)
        .map((entry) => ({
            nationId: entry.id,
            name: entry.name,
            color: entry.color,
            message: entry.scoutMessage ?? '',
        }));
    return { nations: baseOptions, roster: { relations, choices }, nationScoutMessages };
};

export const buildRefNationTargetOptions = (options: NationTargetQuery): RefNationTargetOptions => {
    const { nations, roster, nationScoutMessages } = projectCommandNations(options);
    return { nations, nationTargets: expandCommandNationRoster(nations, roster), nationScoutMessages };
};

const RESOURCE_ACTION_GUIDE = [
    100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1200, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7000, 8000, 9000,
    10000,
];

/** Ref SelectAmount의 dropdown 값을 공통 예약 입력 DTO로 옮긴다. */
export const buildRefAmountPresets = (
    nationLevel: number,
    maxResourceActionAmount: number
): Record<string, TurnCommandAmountPreset> => {
    const resourceMax = maxResourceActionAmount > 0 ? maxResourceActionAmount : 10_000;
    const resourceValues = RESOURCE_ACTION_GUIDE.filter((value) => value <= resourceMax);
    if (!resourceValues.includes(resourceMax)) resourceValues.push(resourceMax);
    const resourcePreset: TurnCommandAmountPreset = {
        values: resourceValues,
        defaultValue: Math.min(1000, resourceMax),
        min: Math.min(100, resourceMax),
        max: resourceMax,
        step: 1,
    };
    const aidMax = Math.max(10_000, Math.max(1, nationLevel) * 10_000);
    const aidPreset: TurnCommandAmountPreset = {
        values: Array.from({ length: Math.max(1, nationLevel) }, (_, index) => (index + 1) * 10_000),
        defaultValue: Math.min(1000, aidMax),
        min: 1000,
        max: aidMax,
        step: 10,
    };
    return {
        che_증여: resourcePreset,
        che_헌납: resourcePreset,
        che_군량매매: resourcePreset,
        che_포상: resourcePreset,
        che_몰수: resourcePreset,
        che_물자원조: aidPreset,
    };
};
