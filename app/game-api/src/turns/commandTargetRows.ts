import type { DatabaseClient, GameApiContext } from '../context.js';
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
        db.general.findMany({
            select: {
                id: true,
                name: true,
                nationId: true,
                cityId: true,
                npcState: true,
                officerLevel: true,
                gold: true,
                rice: true,
                leadership: true,
                strength: true,
                intel: true,
                crew: true,
                train: true,
                atmos: true,
                troopId: true,
            },
            orderBy: [{ npcState: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        }),
    ]);
    return { cities, nations, generals };
};

const loadGlobalRows = createCommandRead(readCommandTargetRows);
export const loadCommandTargetRows = (ctx: QueryContext) => loadGlobalRows(ctx, 0);

export const loadCommandNationRows = createCommandRead(async (db, nationId) => {
    if (nationId <= 0) return { nation: null, nationGenerals: null, diplomacy: [], troops: [] };
    const [nation, nationGenerals, diplomacy, troops] = await waitForAllReads([
        db.nation.findUnique({ where: { id: nationId } }),
        db.general.findMany({
            where: { nationId },
            select: {
                id: true,
                nationId: true,
                troopId: true,
                officerLevel: true,
                npcState: true,
                meta: true,
            },
        }),
        db.diplomacy.findMany({ where: { srcNationId: nationId } }),
        db.troop.findMany({ where: { nationId }, orderBy: { troopLeaderId: 'asc' } }),
    ]);
    return { nation, nationGenerals, diplomacy, troops };
});
