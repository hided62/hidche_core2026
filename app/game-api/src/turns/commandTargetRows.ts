import { readCommandGenerals, readCommandNationGenerals } from './commandGeneralRows.js';
import { createCommandGeneralProjection } from './commandTargets.js';
import type { DatabaseClient, GameApiContext } from '../context.js';
import type { CommandListScope } from '../services/dashboardSourceRevision.js';
import { waitForAllReads } from '../services/waitForAllReads.js';

type QueryContext = Pick<GameApiContext, 'db' | 'profile' | 'auditInput' | 'changeJournal'>;

// 목록을 받은 요청은 각자 명령표를 계산한다. 동시 처리를 제한해 큰 응답이
// 한꺼번에 계산되는 동안 실시간 연결의 인증과 전송이 밀리지 않도록 한다.
const MAX_READERS_PER_BATCH = 8;

// 소유권 확인이 끝난 뒤 DB·프로필·소속별로 SQL이 같은 원본 행만 모은다.
// 권한 판정, 공개 범위, 명령 제약, 응답은 계속 각 장수별로 계산한다.
const createCommandRead = <T>(read: (db: DatabaseClient, nationId: number) => Promise<T>) => {
    type Batch = { result: Promise<T>; waiting: number };
    const active = new WeakMap<DatabaseClient, Map<string, Batch>>();

    return (ctx: QueryContext, nationId: number): Promise<T> => {
        const { db } = ctx;
        if (ctx.auditInput || ctx.changeJournal) return read(db, nationId);
        let group = active.get(db);
        if (!group) {
            group = new Map<string, Batch>();
            active.set(db, group);
        }
        const key = JSON.stringify([ctx.profile.name, nationId]);
        const previous = group.get(key);
        if (previous && previous.waiting > 0 && previous.waiting < MAX_READERS_PER_BATCH) {
            previous.waiting++;
            return previous.result;
        }
        // 이미 실행 중인 SQL의 결과를 쓰면 요청보다 이전 상태를 돌려줄 수 있다.
        // 시작 전에 묶음을 닫고, 앞선 조회가 실패한 경우에도 다음 SQL을 수행한다.
        const start = () => {
            batch.waiting = 0;
            return read(db, nationId);
        };
        const batch: Batch = {
            waiting: 1,
            result: (previous ? previous.result.then(start, start) : Promise.resolve().then(start)).finally(() => {
                if (group.get(key) === batch) group.delete(key);
            }),
        };
        group.set(key, batch);
        return batch.result;
    };
};

const countByNation = (rows: readonly { nationId: number }[]) => {
    const counts = new Map<number, number>();
    for (const row of rows) counts.set(row.nationId, (counts.get(row.nationId) ?? 0) + 1);
    return counts;
};

const readCommandTargetRows = async (db: DatabaseClient) => {
    const [cities, nations, generals] = await waitForAllReads([
        db.city.findMany({ orderBy: { id: 'asc' } }),
        db.nation.findMany({
            select: {
                id: true,
                name: true,
                color: true,
                capitalCityId: true,
                level: true,
                meta: true,
            },
            orderBy: { id: 'asc' },
        }),
        readCommandGenerals(db),
    ]);
    const nationNames = new Map(nations.map((entry) => [entry.id, entry.name]));
    const candidatesForNation = createCommandGeneralProjection({
        generals,
        nationNames,
        cityNames: new Map(cities.map((entry) => [entry.id, entry.name])),
    });
    // 같은 목록을 읽는 장수마다 전체 인원과 도시 수를 다시 세지 않는다.
    return {
        cities,
        nations,
        nationNames,
        cityById: new Map(cities.map((entry) => [entry.id, entry])),
        generalCountByNation: countByNation(generals),
        cityCountByNation: countByNation(cities),
        candidatesForNation,
    };
};

const loadGlobalRows = createCommandRead(readCommandTargetRows);
export const loadCommandTargetRows = (ctx: QueryContext) => loadGlobalRows(ctx, 0);

export const loadCommandNationRows = createCommandRead(async (db, nationId) => {
    if (nationId <= 0) return { nation: null, nationGenerals: null, diplomacy: [], troops: [] };
    const [nation, nationGenerals, diplomacy, troops] = await waitForAllReads([
        db.nation.findUnique({ where: { id: nationId } }),
        readCommandNationGenerals(db, nationId),
        db.diplomacy.findMany({ where: { srcNationId: nationId } }),
        db.troop.findMany({ where: { nationId }, orderBy: { troopLeaderId: 'asc' } }),
    ]);
    return { nation, nationGenerals, diplomacy, troops };
});

type TargetRows = Awaited<ReturnType<typeof loadCommandTargetRows>>;
type NationRows = Awaited<ReturnType<typeof loadCommandNationRows>>;

interface CommandTableRows {
    targets: TargetRows;
    nation: NationRows;
    candidates: ReturnType<TargetRows['candidatesForNation']>;
}

interface CommandLists {
    profile: string;
    revision: string;
    targets?: TargetRows;
    nations: Map<number, { result: Promise<CommandTableRows>; waiting: number }>;
}

// 장수의 소유권과 함께 읽은 버전만 사용한다. 전체 목록을 포괄하는 head가
// 없거나 coverage를 내린 경우에는 매번 원본 SQL로 돌아간다.
const latest = new WeakMap<DatabaseClient, CommandLists>();

const currentLists = (ctx: QueryContext, revision: string | undefined): CommandLists | undefined => {
    const { db, profile } = ctx;
    if (ctx.auditInput || ctx.changeJournal) return undefined;
    if (!revision) {
        latest.delete(db);
        return undefined;
    }
    const lists = latest.get(db);
    if (lists && lists.profile === profile.name && lists.revision === revision) return lists;
    const next: CommandLists = { profile: profile.name, revision, nations: new Map() };
    latest.set(db, next);
    return next;
};

const readCommandTableRows = async (
    ctx: QueryContext,
    nationId: number,
    lists?: CommandLists
): Promise<CommandTableRows> => {
    const [nation, targets] = await waitForAllReads([
        loadCommandNationRows(ctx, nationId),
        lists?.targets ?? loadCommandTargetRows(ctx),
    ]);
    // 같은 국가끼리만 설명을 재사용한다. 본인 제외와 명령별 제약은
    // 요청별로 판정하고 어느 사용자에게도 DB 행을 직접 내보내지 않는다.
    const candidates = targets.candidatesForNation(
        nationId,
        new Map(nation.troops.map((entry) => [entry.troopLeaderId, entry.name]))
    );
    if (lists) lists.targets ??= targets;
    return { nation, targets, candidates };
};

export const loadCommandTableRows = async (ctx: QueryContext, { nationId, revision }: CommandListScope) => {
    const lists = currentLists(ctx, revision);
    if (!lists) return readCommandTableRows(ctx, nationId);
    // 같은 head를 직접 확인한 요청끼리만 진행 중인 조회에도 참여한다.
    // 갱신 중에 head가 바뀌어도 이전 결과는 이전 목록에만 쓴다.
    const previous = lists.nations.get(nationId);
    if (previous && previous.waiting < MAX_READERS_PER_BATCH) {
        if (previous.waiting) previous.waiting++;
        return previous.result;
    }
    const batch = { result: readCommandTableRows(ctx, nationId, lists), waiting: 1 };
    lists.nations.set(nationId, batch);
    try {
        return await batch.result;
    } catch (error) {
        if (lists.nations.get(nationId) === batch) lists.nations.delete(nationId);
        throw error;
    } finally {
        batch.waiting = 0;
    }
};
