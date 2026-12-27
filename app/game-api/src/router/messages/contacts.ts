import { MESSAGE_MAILBOX_NATIONAL_BASE } from '@sammo-ts/logic';

import type { DatabaseClient, GeneralRow, NationRow } from '../../context.js';
import { resolveNationPermission } from '../nation/shared.js';

interface ContactDirectory {
    nations: Pick<NationRow, 'id' | 'name' | 'color'>[];
    generals: Pick<GeneralRow, 'id' | 'name' | 'nationId' | 'officerLevel' | 'npcState' | 'meta' | 'penalty'>[];
}

export const loadMessageContacts = async (db: Pick<DatabaseClient, '$queryRaw'>) => {
    // The directory ignores the membership-duration limit. Only meta.permission and
    // the existing penalty rules affect the flag, so leave unrelated history in PostgreSQL.
    const [directory] = await db.$queryRaw<ContactDirectory[]>`
        SELECT (SELECT coalesce(json_agg(n ORDER BY n.id), '[]'::json)
                FROM (SELECT id, name, color FROM nation WHERE id <> 0) n) AS nations,
               (SELECT coalesce(json_agg(g ORDER BY g.id), '[]'::json)
                FROM (SELECT id, name, nation_id AS "nationId", officer_level AS "officerLevel",
                             npc_state AS "npcState", json_build_object('permission', meta->'permission') AS meta,
                             penalty
                      FROM general WHERE npc_state < 2) g) AS generals
    `;
    if (!directory) throw new Error('Missing message contact directory.');
    const grouped = new Map<number, Array<[number, string, number]>>();
    for (const general of directory.generals) {
        let flags = 0;
        if (general.officerLevel === 12) flags |= 1;
        if (general.npcState === 1) flags |= 2;
        if (resolveNationPermission(general, {}, false) === 4) flags |= 4;
        const list = grouped.get(general.nationId) ?? [];
        list.push([general.id, general.name, flags]);
        grouped.set(general.nationId, list);
    }
    const nations = [{ id: 0, name: '재야', color: '#000000' }, ...directory.nations];
    return {
        nation: nations.map((nation) => ({
            nationId: nation.id,
            mailbox: MESSAGE_MAILBOX_NATIONAL_BASE + nation.id,
            name: nation.name,
            color: nation.color,
            general: grouped.get(nation.id) ?? [],
        })),
    };
};
