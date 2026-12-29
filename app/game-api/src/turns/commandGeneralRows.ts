import type { DatabaseClient, GeneralRow } from '../context.js';
import type { GeneralTargetSource } from './commandTargets.js';

type Reader = Pick<DatabaseClient, '$queryRaw' | 'general'>;
type PackedList = { rows: string };

// 수천 행의 필드 이름과 장수별 메타 전체를 DB에서 반복해서 전송하지 않는다.
// SELECT 순서와 아래 구조 분해는 실제 PostgreSQL에서 기존 Prisma 결과와 대조한다.
type Target = [
    id: number,
    name: string,
    nationId: number,
    cityId: number,
    npcState: number,
    officerLevel: number,
    gold: number,
    rice: number,
    leadership: number,
    strength: number,
    intel: number,
    crew: number,
    train: number,
    atmos: number,
    troopId: number,
];

export const readCommandGenerals = async (db: Reader): Promise<GeneralTargetSource[]> => {
    const [result] = await db.$queryRaw<PackedList[]>`
        SELECT coalesce(json_agg(json_build_array(
            id, name, nation_id, city_id, npc_state, officer_level,
            gold, rice, leadership, strength, intel, crew, train, atmos, troop_id
        ) ORDER BY npc_state, name, id), '[]'::json)::text AS rows
        FROM general
    `;
    if (!result) throw new Error('Missing command targets.');
    const entries = JSON.parse(result.rows) as Target[];
    return entries.map(
        ([
            id,
            name,
            nationId,
            cityId,
            npcState,
            officerLevel,
            gold,
            rice,
            leadership,
            strength,
            intel,
            crew,
            train,
            atmos,
            troopId,
        ]) => ({
            id,
            name,
            nationId,
            cityId,
            npcState,
            officerLevel,
            gold,
            rice,
            leadership,
            strength,
            intel,
            crew,
            train,
            atmos,
            troopId,
        })
    );
};

const memberFields = {
    id: true,
    nationId: true,
    troopId: true,
    officerLevel: true,
    npcState: true,
    meta: true,
} as const;
type Member = Pick<GeneralRow, keyof typeof memberFields>;
type MemberTuple = [
    id: number,
    nationId: number,
    troopId: number,
    officerLevel: number,
    npcState: number,
    killturn: GeneralRow['meta'],
];

export const readCommandNationGenerals = async (db: Reader, nationId: number): Promise<Member[]> => {
    const [result] = await db.$queryRaw<PackedList[]>`
        SELECT coalesce(json_agg(json_build_array(
            id, nation_id, troop_id, officer_level, npc_state, meta->'killturn'
        )), '[]'::json)::text AS rows
        FROM general WHERE nation_id = ${nationId}
    `;
    if (!result) throw new Error('Missing command nation members.');
    const members: Member[] = [];
    let foundLord = false;
    for (const [id, nation, troopId, officerLevel, npcState, killturn] of JSON.parse(result.rows) as MemberTuple[]) {
        // 기존 군주 판정은 첫 군주를 사용하고 삭턴이 없으면 해당 행의 인덱스를 쓴다.
        // 이때 SQL 계획 변경으로 순서가 달라지지 않도록 기존 조회를 그대로 실행한다.
        if (officerLevel === 12) {
            if (foundLord || !Number.isFinite(killturn)) {
                return db.general.findMany({ where: { nationId }, select: memberFields });
            }
            foundLord = true;
        }
        members.push({ id, nationId: nation, troopId, officerLevel, npcState, meta: { killturn } });
    }
    return members;
};
