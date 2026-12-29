export type TurnCommandOptionValue = string | number;

export interface TurnCommandOption {
    value: TurnCommandOptionValue;
    label: string;
    /** 원본 이름. 없는 소속/부대/수도는 null이며 대체 문구는 화면에서 표시한다. */
    targetNames?: {
        name: string;
        nationName?: string | null;
        cityName?: string | null;
        troopName?: string | null;
        capitalName?: string | null;
    };
    color?: string;
    description?: string;
    availableNow?: boolean;
    gold?: number;
    rice?: number;
    crew?: number;
    troopId?: number;
    npcState?: number;
    /** 등용·장수대상임관처럼 여러 국가 장수를 고르는 목록의 국가별 묶음 기준. */
    nationId?: number;
}

// 같은 장수의 설명을 명령마다 보내지 않는다. 소속과 공개 범위는 서버에서만
// 판단하며, 브라우저는 이미 공개된 필드로 표시 목록만 조립한다.
export interface CommandNationMember {
    cityName: string | null;
    troopName: string | null;
    gold?: number;
    rice?: number;
    crew?: number;
    troopId?: number;
    readiness: string;
    resources: string;
}

// 응답과 델타 기준선에서 1천 명이 넘는 후보마다 같은 JSON 키를 되풀이하지 않는다.
export type CommandGeneralSummary = [
    id: number,
    name: string,
    nationId: number,
    nationName: string | null,
    npcState: number,
    stats: string,
    scoutable: boolean,
];

// 소속이 같은 장수에게만 마지막 항목이 있다.
export type CommandGeneralCandidate = [...CommandGeneralSummary, member?: CommandNationMember];

const unpackGeneral = ([
    id,
    name,
    nationId,
    nationName,
    npcState,
    stats,
    scoutable,
    member,
]: CommandGeneralCandidate) => ({ id, name, nationId, nationName, npcState, stats, scoutable, member });
type General = ReturnType<typeof unpackGeneral>;

export interface CommandGeneralRoster {
    actorId: number;
    candidates: CommandGeneralCandidate[];
}

// 국가 이름·수도·국력 등 공통 설명은 inputOptions.nations에 한 번만 싣는다.
// index는 같은 응답 안의 nations 위치이며 결과와 표시 순서 모두 서버가 정한다.
export type NationChoice = [index: number, available: boolean, reason: string];
export interface CommandNationRoster {
    relations: string[];
    choices: Record<string, NationChoice[]>;
}

export interface CommandTargetRoster {
    generals: CommandGeneralRoster;
    nations: CommandNationRoster;
}

export const expandCommandNationRoster = (
    nations: readonly TurnCommandOption[],
    { relations, choices }: CommandNationRoster
): Record<string, TurnCommandOption[]> => {
    const targets: Record<string, TurnCommandOption[]> = {};
    for (const [action, rows] of Object.entries(choices)) {
        targets[action] = rows.map(([index, availableNow, reason]) => {
            const option = nations[index];
            if (!option || relations[index] === undefined) throw new Error('Missing command nation.');
            if (action === 'che_임관') {
                return { ...option, availableNow, description: `${reason} · ${option.description}` };
            }
            const { description, ...target } = option;
            return { ...target, availableNow, description: `${reason} · ${relations[index]} · ${description}` };
        });
    }
    return targets;
};

export const expandCommandTargets = (nations: readonly TurnCommandOption[], roster: CommandTargetRoster) => ({
    nationTargets: expandCommandNationRoster(nations, roster.nations),
    ...expandCommandGeneralRoster(roster.generals),
});

export interface RefGeneralTargetOptions {
    generals: TurnCommandOption[];
    generalTargets: Record<string, TurnCommandOption[]>;
}

const SAME_NATION_GENERAL_COMMANDS = ['che_증여'] as const;
const SAME_NATION_NATION_COMMANDS = ['che_발령', 'che_포상', 'che_몰수', 'che_부대탈퇴지시'] as const;

const describeNationMember = (entry: General) => {
    if (!entry.member) return [];
    const { readiness, resources } = entry.member;
    return [
        {
            entry,
            details: entry.member,
            stats: entry.stats,
            assignment: [entry.stats, readiness, resources].filter(Boolean).join('\n'),
            standard: [resources, readiness, entry.stats].filter(Boolean).join(' · '),
        },
    ];
};

export const expandCommandGeneralRoster = ({
    actorId,
    candidates: rows,
}: CommandGeneralRoster): RefGeneralTargetOptions => {
    const candidates = rows.map(unpackGeneral);
    const toOption = (member: ReturnType<typeof describeNationMember>[number], action: string): TurnCommandOption => {
        const { entry, details, stats, assignment, standard } = member;
        const cityName = details.cityName ?? '재야';
        const isTroopMember = Boolean(details.troopId && details.troopId !== entry.id);
        const isTroopExit = action === 'che_부대탈퇴지시';
        const availableNow = isTroopExit ? isTroopMember && entry.id !== actorId : undefined;
        const label = (() => {
            // 같은 국가 후보만 있는 명령은 국명을 반복하지 않는다.
            if (['che_발령', 'che_포상', 'che_몰수', 'che_선양'].includes(action)) {
                return `${entry.name} (${cityName})`;
            }
            return `${entry.name} (${entry.nationName ?? '무소속'} · ${cityName})`;
        })();
        // Ref 선양은 능력치만, 발령은 능력치·준비 상태·자원을 한 줄씩 보여준다.
        const description = (() => {
            if (action === 'che_선양') return stats;
            if (action === 'che_발령') return assignment;
            if (!isTroopExit) return standard;
            const exit = availableNow ? '현재 탈퇴 지시 가능' : '현재 탈퇴 지시 불가';
            return standard ? `${exit} · ${standard}` : exit;
        })();
        return {
            value: entry.id,
            label,
            targetNames: {
                name: entry.name,
                nationName: entry.nationName,
                cityName: details.cityName,
                troopName: details.troopName,
            },
            description,
            ...(availableNow === undefined ? {} : { availableNow }),
            ...(details.gold === undefined ? {} : { gold: details.gold }),
            ...(details.rice === undefined ? {} : { rice: details.rice }),
            ...(details.crew === undefined ? {} : { crew: details.crew }),
            ...(details.troopId === undefined ? {} : { troopId: details.troopId }),
            npcState: entry.npcState,
        };
    };
    const toPublicOption = (entry: General): TurnCommandOption => {
        const nationName = entry.nationName;
        return {
            value: entry.id,
            label: `${entry.name} (${nationName ?? '재야'})`,
            targetNames: { name: entry.name, nationName },
            description: entry.stats,
            npcState: entry.npcState,
            nationId: entry.nationId,
        };
    };
    const sameNation = candidates.flatMap(describeNationMember);
    const generalTargets: Record<string, TurnCommandOption[]> = {};
    for (const action of SAME_NATION_GENERAL_COMMANDS) {
        generalTargets[action] = sameNation.map((member) => toOption(member, action));
    }
    for (const action of SAME_NATION_NATION_COMMANDS) {
        generalTargets[action] = sameNation.map((member) => toOption(member, action));
        if (action === 'che_부대탈퇴지시') {
            generalTargets[action].sort((left, right) => Number(right.availableNow) - Number(left.availableNow));
        }
    }

    generalTargets.che_선양 = sameNation
        .filter(({ entry }) => entry.id !== actorId)
        .map((member) => toOption(member, 'che_선양'));
    generalTargets.che_등용 = candidates.filter((entry) => entry.scoutable && entry.id !== actorId).map(toPublicOption);
    generalTargets.che_장수대상임관 = candidates.filter((entry) => entry.id !== actorId).map(toPublicOption);

    return {
        generals: candidates.filter((entry) => entry.npcState < 2).map(toPublicOption),
        generalTargets,
    };
};
