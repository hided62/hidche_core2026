import { MESSAGE_MAILBOX_NATIONAL_BASE } from '@sammo-ts/logic';

import type { DatabaseClient, JsonValue, NationRow } from '../../context.js';
import { resolveNationPermission } from '../nation/shared.js';

interface ContactDirectory {
    nations: Pick<NationRow, 'id' | 'name' | 'color'>[];
    generals: string;
}

type Contact = [
    id: number,
    name: string,
    nationId: number,
    officerLevel: number,
    npcState: number,
    permission: JsonValue,
    penalty: JsonValue,
];

export const loadMessageContacts = async (db: Pick<DatabaseClient, '$queryRaw'>) => {
    // The directory ignores the membership-duration limit. Only meta.permission and
    // the existing penalty rules affect the flag, so leave unrelated history in PostgreSQL.
    const [directory] = await db.$queryRaw<ContactDirectory[]>`
        SELECT (SELECT coalesce(json_agg(n ORDER BY n.id), '[]'::json)
                FROM (SELECT id, name, color FROM nation WHERE id <> 0) n) AS nations,
               (SELECT coalesce(json_agg(json_build_array(
                    id, name, nation_id, officer_level, npc_state, meta->'permission', penalty
                ) ORDER BY id), '[]'::json)
                FROM general WHERE npc_state < 2)::text AS generals
    `;
    if (!directory) throw new Error('Missing message contact directory.');
    const grouped = new Map<number, Array<[number, string, number]>>();
    const contacts = JSON.parse(directory.generals) as Contact[];
    for (const [id, name, nationId, officerLevel, npcState, permission, penalty] of contacts) {
        let flags = 0;
        if (officerLevel === 12) flags |= 1;
        if (npcState === 1) flags |= 2;
        if (resolveNationPermission({ nationId, officerLevel, meta: { permission }, penalty }, {}, false) === 4)
            flags |= 4;
        const list = grouped.get(nationId) ?? [];
        list.push([id, name, flags]);
        grouped.set(nationId, list);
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
