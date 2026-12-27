import type { DatabaseClient } from '../../context.js';

interface OnlineNation {
    nationId: number;
    nationName: string | null;
    onlineCount: number;
    ownNames: string | null;
}

export const loadOnlineStatus = async (
    db: Pick<DatabaseClient, '$queryRaw'>,
    ownNationId: number,
    scoreStartedAt: Date
) => {
    // general_access_log has one row per general. Do not return other nations' member names.
    const rows = await db.$queryRaw<OnlineNation[]>`
        SELECT g.nation_id AS "nationId", n.name AS "nationName", count(*)::int AS "onlineCount",
               string_agg(g.name, ', ' ORDER BY g.id) FILTER (WHERE g.nation_id = ${ownNationId}) AS "ownNames"
        FROM general_access_log l
        JOIN general g ON g.id = l.general_id
        LEFT JOIN nation n ON n.id = g.nation_id
        WHERE l.last_action_at >= ${scoreStartedAt}
        GROUP BY g.nation_id, n.name
        ORDER BY count(*) DESC, g.nation_id
    `;
    return {
        onlineUserCount: rows.reduce((total, row) => total + row.onlineCount, 0),
        onlineNations: rows
            .filter((row) => row.nationId > 0)
            .map((row) => `【${row.nationName ?? `세력 ${row.nationId}`}】`)
            .join(', '),
        onlineGenerals: rows.find((row) => row.nationId === ownNationId)?.ownNames ?? '',
    };
};
