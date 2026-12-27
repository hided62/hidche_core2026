import { createBatchLookup } from '../services/batchLookup.js';
import type { RealtimeViewerIdentity } from '@sammo-ts/common';
import { GamePrisma, type GamePrismaClient } from '@sammo-ts/infra';
import { resolveNationPermission } from '../router/nation/shared.js';

interface ViewerRow {
    userId: string;
    generalId: number;
    cityId: number;
    nationId: number;
    officerLevel: number;
    meta: GamePrisma.JsonValue;
    penalty: GamePrisma.JsonValue;
    joinedNationId: number | null;
}

export const queryRealtimeViewers = async (
    db: Pick<GamePrismaClient, '$queryRaw'>,
    userIds: readonly string[]
): Promise<Map<string, RealtimeViewerIdentity>> => {
    const viewers = new Map<string, RealtimeViewerIdentity>();
    if (!userIds.length) return viewers;

    // user_id는 프로필 안에서 유일하다. 장수와 국가를 같은 DB snapshot에서 판정한다.
    // 외교 메시지는 소속 기간을 검사하지 않는다. 메타데이터 중에는 장수의 permission만 필요하다.
    const rows = await db.$queryRaw<ViewerRow[]>(GamePrisma.sql`
        SELECT g."user_id" AS "userId", g."id" AS "generalId", g."city_id" AS "cityId",
               g."nation_id" AS "nationId", g."officer_level" AS "officerLevel", g."penalty",
               json_build_object('permission', g."meta"->'permission') AS meta, n."id" AS "joinedNationId"
        FROM "general" g
        LEFT JOIN "nation" n ON n."id" = g."nation_id" AND g."nation_id" > 0
        WHERE g."npc_state" = 0 AND g."user_id" IN (${GamePrisma.join(userIds)})
    `);
    for (const row of rows) {
        viewers.set(row.userId, {
            generalId: row.generalId,
            cityId: row.cityId,
            nationId: row.nationId,
            canReadDiplomacy: row.joinedNationId !== null && resolveNationPermission(row, {}, false) >= 3,
        });
    }
    return viewers;
};

export const createRealtimeViewerLoader = (
    query: (userIds: readonly string[]) => Promise<Map<string, RealtimeViewerIdentity>>
): ((userId: string) => Promise<RealtimeViewerIdentity>) => {
    const lookup = createBatchLookup(query);
    return async (userId) =>
        (await lookup(userId)) ?? { generalId: null, cityId: null, nationId: null, canReadDiplomacy: false };
};
