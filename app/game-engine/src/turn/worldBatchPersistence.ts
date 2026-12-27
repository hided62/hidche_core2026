import {
    GamePrisma,
    type TurnEngineCityUpdateInput,
    type TurnEngineDiplomacyCreateManyInput,
    type TurnEngineNationCreateManyInput,
    type TurnEngineTroopCreateManyInput,
} from '@sammo-ts/infra';
import { partition } from 'es-toolkit';

type Writer = { $executeRaw(query: GamePrisma.Sql): Promise<number> };
type CityRow = TurnEngineCityUpdateInput & { id: number; trade: number | null };
type WorldWriter = Writer & {
    city: Pick<GamePrisma.TransactionClient['city'], 'update'>;
    nation: Pick<GamePrisma.TransactionClient['nation'], 'upsert'>;
    troop: Pick<GamePrisma.TransactionClient['troop'], 'update'>;
    diplomacy: Pick<GamePrisma.TransactionClient['diplomacy'], 'update'>;
};
interface WorldUpdates {
    cities?: readonly CityRow[];
    nations?: readonly TurnEngineNationCreateManyInput[];
    troops?: readonly TurnEngineTroopCreateManyInput[];
    diplomacy?: readonly TurnEngineDiplomacyCreateManyInput[];
}
const BATCH_SIZE = 500;

// 장수 raw SQL이 먼저 실행되는 Prisma 혼합 쓰기는 긴 소수를 JSON 문자열로 보낸 경우와
// 다르게 바인딩할 수 있다. 10진 유효 숫자를 안전한 정수로 표현할 수 없는 값과 지수
// 표기는 중첩 JSON까지 검사해 기존 ORM 경로로 보낸다. 게임 값을 직접 반올림하지 않는다.
const canBatch = (value: unknown): boolean => {
    if (typeof value === 'number') {
        if (Number.isSafeInteger(value)) return true;
        const decimal = String(value);
        return !decimal.includes('e') && Number.isSafeInteger(Number(decimal.replace('.', '')));
    }
    return value === null || typeof value !== 'object' || Object.values(value).every(canBatch);
};

const splitRows = <Row extends object>(
    table: string,
    rows: readonly Row[],
    key: (row: Row) => number | string
): [Row[], Row[]] => {
    // ORM과 일괄 SQL로 나누기 전에 전체 변경분에서 중복 키를 거부한다.
    if (new Set(rows.map(key)).size !== rows.length) throw new Error(`Duplicate ${table} keys in persistence batch.`);
    return partition(rows, canBatch);
};

export const persistWorldUpdates = async (db: WorldWriter, updates: WorldUpdates): Promise<void> => {
    const [cities, singleCities] = splitRows('city', updates.cities ?? [], (row) => row.id);
    const [nations, singleNations] = splitRows('nation', updates.nations ?? [], (row) => row.id);
    const [troops, singleTroops] = splitRows('troop', updates.troops ?? [], (row) => row.troopLeaderId);
    const [diplomacy, singleDiplomacy] = splitRows(
        'diplomacy',
        updates.diplomacy ?? [],
        (row) => `${row.srcNationId}:${row.destNationId}`
    );

    // 장수 SQL이 없는 턴에서도 원래 ORM 작업보다 새 raw SQL이 먼저 시작되지 않도록 한다.
    const individual = Promise.all([
        ...singleCities.map(({ id, ...data }) => db.city.update({ where: { id }, data })),
        ...singleNations.map(({ id, ...data }) =>
            db.nation.upsert({ where: { id }, update: data, create: { id, ...data } })
        ),
        ...singleTroops.map(({ troopLeaderId, ...data }) => db.troop.update({ where: { troopLeaderId }, data })),
        ...singleDiplomacy.map(({ srcNationId, destNationId, ...data }) =>
            db.diplomacy.update({ where: { srcNationId_destNationId: { srcNationId, destNationId } }, data })
        ),
    ]);
    await Promise.all([
        individual,
        persistCityUpdates(db, cities),
        persistNationUpserts(db, nations),
        persistTroopUpdates(db, troops),
        persistDiplomacyUpdates(db, diplomacy),
    ]);
};

// Prisma의 Int 입력은 소수부를 0 방향으로 버린다. PostgreSQL의 jsonb_to_recordset(... int)는
// 소수를 거부하므로 Int 열만 변환한다. Float 및 JSON 열은 원래 값을 보존한다.
const nonIntegerColumns = new Set(['trust', 'tech', 'meta', 'conflict']);
const toDatabaseRow = (row: object): Record<string, unknown> => {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
        result[key] = typeof value === 'number' && !nonIntegerColumns.has(key) ? Math.trunc(value) : value;
    }
    return result;
};

// UPDATE FROM이 누락 행을 조용히 건너뛰면 전체 트랜잭션을 실패시킨다.
const writeBatches = async <Row extends object>(
    db: Writer,
    table: string,
    rows: readonly Row[],
    statement: (payload: string) => GamePrisma.Sql
): Promise<void> => {
    if (!rows.length) return;
    for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
        const batch = rows.slice(offset, offset + BATCH_SIZE);
        const count = await db.$executeRaw(statement(JSON.stringify(batch.map(toDatabaseRow))));
        if (count !== batch.length)
            throw new Error(`${table} persistence expected ${batch.length} rows, wrote ${count}.`);
    }
};

// trust/region/conflict 생략은 기존 값 유지, trade의 명시적 null은 시세 제거다.
const persistCityUpdates = (db: Writer, rows: readonly CityRow[]): Promise<void> =>
    writeBatches(
        db,
        'city',
        rows,
        (payload) => GamePrisma.sql`
        UPDATE "city" AS c SET
            "name" = s.name, "nation_id" = s."nationId", "level" = s.level,
            "pop" = s.population, "pop_max" = s."populationMax",
            "agri" = s.agriculture, "agri_max" = s."agricultureMax",
            "comm" = s.commerce, "comm_max" = s."commerceMax",
            "secu" = s.security, "secu_max" = s."securityMax",
            "supply_state" = s."supplyState", "front_state" = s."frontState",
            "def" = s.defence, "def_max" = s."defenceMax", "wall" = s.wall, "wall_max" = s."wallMax",
            "trust" = COALESCE(s.trust, c.trust), "region" = COALESCE(s.region, c.region),
            "conflict" = COALESCE(s.conflict, c.conflict), "trade" = s.trade, "meta" = s.meta
        FROM jsonb_to_recordset(${payload}::jsonb) AS s(
            id int, name text, "nationId" int, level int, population int, "populationMax" int,
            agriculture int, "agricultureMax" int, commerce int, "commerceMax" int, security int, "securityMax" int,
            "supplyState" int, "frontState" int, defence int, "defenceMax" int, wall int, "wallMax" int,
            trust real, region int, conflict jsonb, trade int, meta jsonb
        )
        WHERE c.id = s.id
    `
    );

const persistNationUpserts = (db: Writer, rows: readonly TurnEngineNationCreateManyInput[]): Promise<void> =>
    writeBatches(
        db,
        'nation',
        rows,
        (payload) => GamePrisma.sql`
        INSERT INTO "nation" (id, name, color, capital_city_id, chief_general_id, gold, rice, tech, level, type_code, meta)
        SELECT id, name, color, "capitalCityId", "chiefGeneralId", gold, rice, tech, level, "typeCode", meta
        FROM jsonb_to_recordset(${payload}::jsonb) AS s(
            id int, name text, color text, "capitalCityId" int, "chiefGeneralId" int, gold int, rice int,
            tech double precision, level int, "typeCode" text, meta jsonb
        )
        ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name, color = EXCLUDED.color, capital_city_id = EXCLUDED.capital_city_id,
            chief_general_id = EXCLUDED.chief_general_id, gold = EXCLUDED.gold, rice = EXCLUDED.rice,
            tech = EXCLUDED.tech, level = EXCLUDED.level, type_code = EXCLUDED.type_code, meta = EXCLUDED.meta
    `
    );

const persistTroopUpdates = (db: Writer, rows: readonly TurnEngineTroopCreateManyInput[]): Promise<void> =>
    writeBatches(
        db,
        'troop',
        rows,
        (payload) => GamePrisma.sql`
        UPDATE "troop" AS t SET nation = s."nationId", name = s.name
        FROM jsonb_to_recordset(${payload}::jsonb) AS s("troopLeaderId" int, "nationId" int, name text)
        WHERE t.troop_leader = s."troopLeaderId"
    `
    );

const persistDiplomacyUpdates = (db: Writer, rows: readonly TurnEngineDiplomacyCreateManyInput[]): Promise<void> =>
    writeBatches(
        db,
        'diplomacy',
        rows,
        (payload) => GamePrisma.sql`
        UPDATE "diplomacy" AS d SET state_code = s."stateCode", term = s.term, meta = s.meta
        FROM jsonb_to_recordset(${payload}::jsonb) AS s(
            "srcNationId" int, "destNationId" int, "stateCode" int, term int, meta jsonb
        )
        WHERE d.src_nation_id = s."srcNationId" AND d.dest_nation_id = s."destNationId"
    `
    );
