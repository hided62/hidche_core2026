import { TRPCError } from '@trpc/server';
import type { GameApiContext, GeneralRow } from '../../context.js';
import { readCommandTableSource } from '../../services/dashboardSourceRevision.js';
import { waitForAllReads } from '../../services/waitForAllReads.js';

export const getAuthenticatedUserId = (ctx: Pick<GameApiContext, 'auth'>): string => {
    const userId = ctx.auth?.user.id;
    if (!userId) {
        throw new TRPCError({ code: 'UNAUTHORIZED' });
    }
    return userId;
};

export const getMyGeneral = async (ctx: Pick<GameApiContext, 'db' | 'auth'>) => {
    const userId = getAuthenticatedUserId(ctx);
    const general = await ctx.db.general.findFirst({
        where: { userId },
    });
    if (!general) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'General not found' });
    }
    return general;
};

const requireOwner = <T extends { userId: string | null }>(general: T | null, userId: string): T => {
    if (!general) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'General not found.' });
    }
    if (general.userId !== userId) {
        throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'General is not owned by the authenticated user.',
        });
    }
    return general;
};

export type GeneralMembership = Pick<GeneralRow, 'id' | 'nationId'>;

class MembershipChanged extends TRPCError {
    constructor() {
        super({ code: 'CONFLICT', message: '조회 중 장수의 소속이 변경되었습니다. 다시 시도해 주세요.' });
    }
}

const getOwnedMembership = async (ctx: Pick<GameApiContext, 'db' | 'auth'>, generalId: number) => {
    const userId = getAuthenticatedUserId(ctx);
    return requireOwner(
        await ctx.db.general.findUnique({
            where: { id: generalId },
            select: { userId: true, nationId: true },
        }),
        userId
    );
};

export const getOwnedCommandSource = async (
    ctx: Pick<GameApiContext, 'db' | 'auth' | 'auditInput' | 'changeJournal'>,
    generalId: number
) => {
    if (!ctx.auditInput && !ctx.changeJournal) {
        const source = await readCommandTableSource(ctx.db, generalId, getAuthenticatedUserId(ctx));
        if (source) return source;
    }
    // 결합 조회 실패, 소유자 불일치, 트랜잭션 내부에서도 권한 판정을 생략하지 않는다.
    const [worldState, { nationId }] = await waitForAllReads([
        ctx.db.worldState.findFirst(),
        getOwnedMembership(ctx, generalId),
    ]);
    return { worldState, scope: { nationId } };
};

export const assertGeneralMembership = (
    general: GeneralMembership,
    nationId: number,
    expected: GeneralMembership = general
) => {
    if (general.id !== expected.id || general.nationId !== expected.nationId || general.nationId !== nationId) {
        throw new MembershipChanged();
    }
};

// 장수 정보와 게시판 권한은 소속별 자료를 모두 읽은 뒤에 권한만 새로 확인한다.
export const verifyGeneralMembership = async (
    ctx: Pick<GameApiContext, 'db' | 'auth'>,
    loaded: GeneralMembership,
    expected: GeneralMembership = loaded
) => {
    const current = await getOwnedMembership(ctx, expected.id);
    assertGeneralMembership(loaded, current.nationId, expected);
};

// 소속 변경만 한 번 재시도한다. 소유권 상실, 삭제와 DB 오류는 그대로 전달한다.
export const retryMembershipChange = async <T>(read: (retry: boolean) => Promise<T>): Promise<T> => {
    try {
        return await read(false);
    } catch (error) {
        if (!(error instanceof MembershipChanged)) throw error;
        return read(true);
    }
};

export const assertGeneralOwner = async (
    ctx: Pick<GameApiContext, 'db' | 'auth'>,
    generalId: number
): Promise<void> => {
    const userId = getAuthenticatedUserId(ctx);
    const general = await ctx.db.general.findUnique({ where: { id: generalId }, select: { userId: true } });
    requireOwner(general, userId);
};

export const getOwnedGeneral = async (ctx: Pick<GameApiContext, 'db' | 'auth'>, generalId: number) => {
    const userId = getAuthenticatedUserId(ctx);
    const general = await ctx.db.general.findUnique({
        where: { id: generalId },
    });
    return requireOwner(general, userId);
};
