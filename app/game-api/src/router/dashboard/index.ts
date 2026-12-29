import { TRPCError } from '@trpc/server';
import type { ReadModelDelta } from '@sammo-ts/common';
import { limitAsync } from 'es-toolkit';
import { z } from 'zod';

import { deferredAccessLimitAuthedProcedure, router } from '../../trpc.js';
import {
    canUseDashboardSourceRevision,
    readDashboardSourceRevisionStateForUser,
    type DashboardSourceRevisionState,
    type DashboardSourceSlice,
} from '../../services/dashboardSourceRevision.js';
import { createReadModelDelta, type ReadModelDeltaRequest } from '../../services/readModelDeltaCache.js';
import { waitForAllReads } from '../../services/waitForAllReads.js';
import { DASHBOARD_PROJECTION_ACCESS_WEIGHT, recordGeneralAccessWeight } from '../../services/generalAccess.js';
import { enqueueDeferredGeneralAccess } from '../../services/deferredGeneralAccess.js';
import { getBoardAccess } from '../board/index.js';
import { getGeneralContext } from '../general/index.js';
import { retryMembershipChange } from '../shared/general.js';
import { getTurnCommandTable } from '../turns/index.js';

const zRevision = z.string().regex(/^[A-Za-z0-9_-]{22}$/u);

const zContextBundleInput = z.object({
    include: z.object({
        context: z.boolean(),
        commandTable: z.boolean(),
        boardAccess: z.boolean(),
    }),
    known: z
        .object({
            context: zRevision.optional(),
            commandTable: zRevision.optional(),
            boardAccess: zRevision.optional(),
        })
        .optional(),
    knownSource: z
        .object({
            context: zRevision.optional(),
            commandTable: zRevision.optional(),
            boardAccess: zRevision.optional(),
        })
        .optional(),
    forceSnapshot: z.boolean().optional(),
    compactCommandTargets: z.boolean().optional(),
});

type DashboardSliceRequest = {
    included: boolean;
    sourceState: DashboardSourceRevisionState | null;
    slice: DashboardSourceSlice;
    knownContent?: string;
    knownSource?: string;
    forceSnapshot?: boolean;
};

export const requiresDashboardProjection = (request: DashboardSliceRequest): boolean => {
    if (!request.included) return false;
    const sourceRevision = request.sourceState?.sourceRevisions[request.slice];
    return !(
        sourceRevision !== undefined &&
        request.knownContent !== undefined &&
        canUseDashboardSourceRevision({
            state: request.sourceState,
            slice: request.slice,
            knownContent: request.knownContent,
            knownSource: request.knownSource,
            forceSnapshot: request.forceSnapshot,
        })
    );
};

const createDashboardSliceDelta = async <T>(
    options: DashboardSliceRequest,
    cache: Pick<ReadModelDeltaRequest<T>, 'store' | 'profile' | 'viewerId' | 'slice'>,
    load: () => Promise<T | undefined>
): Promise<ReadModelDelta<T> | undefined> => {
    if (!options.included) {
        return undefined;
    }

    const sourceRevision = options.sourceState?.sourceRevisions[options.slice];
    if (!requiresDashboardProjection(options) && options.knownContent !== undefined) {
        return {
            kind: 'unchanged',
            revision: options.knownContent,
            sourceRevision,
        };
    }

    const value = await load();
    if (value === undefined) {
        return undefined;
    }
    const delta = await createReadModelDelta({
        ...cache,
        value,
        knownRevision: options.knownContent,
        forceSnapshot: options.forceSnapshot,
    });
    return sourceRevision ? { ...delta, sourceRevision } : delta;
};

// 한 프로세스에서 큰 명령표를 동시에 직렬화하고 Redis에 저장하는 수를 제한한다.
// 최신 revision 확인은 이 대기열을 거치지 않아 SSE 갱신이 밀리지 않는다.
const runDashboardProjection = limitAsync(<T>(project: () => Promise<T>) => project(), 4);

const contextBundle = deferredAccessLimitAuthedProcedure.input(zContextBundleInput);

export const dashboardRouter = router({
    getContextBundleDelta: contextBundle.query(async ({ ctx, input, signal }) => {
        const authUser = ctx.auth?.user;
        const viewerId = authUser?.id;
        if (!authUser || !viewerId) {
            throw new TRPCError({ code: 'UNAUTHORIZED' });
        }

        const includesProjection = Object.values(input.include).some(Boolean);
        const readPlan = async (forceSnapshot = input.forceSnapshot) => {
            const sourceState = includesProjection
                ? await readDashboardSourceRevisionStateForUser(ctx.db, viewerId, authUser, input.compactCommandTargets)
                : null;
            let actor = sourceState
                ? { id: sourceState.identity.generalId, nationId: sourceState.identity.nationId }
                : undefined;
            if (includesProjection && !actor) {
                actor =
                    (await ctx.db.general.findFirst({
                        where: { userId: viewerId },
                        orderBy: { id: 'asc' },
                        select: { id: true, nationId: true },
                    })) ?? undefined;
            }
            const sliceRequest = (slice: DashboardSourceSlice): DashboardSliceRequest => ({
                included: input.include[slice] && (slice === 'context' || actor !== undefined),
                sourceState,
                slice,
                knownContent: input.known?.[slice],
                knownSource: input.knownSource?.[slice],
                forceSnapshot,
            });
            return {
                actor,
                context: sliceRequest('context'),
                commandTable: sliceRequest('commandTable'),
                boardAccess: sliceRequest('boardAccess'),
            };
        };
        const initial = await readPlan();
        const generalId = initial.actor?.id ?? null;
        const rebuildsPostgresProjection = [initial.context, initial.commandTable, initial.boardAccess].some(
            requiresDashboardProjection
        );
        if (ctx.generalAccessTracking === true) {
            if (rebuildsPostgresProjection && ctx.realtimeAccessGranted !== true && generalId !== null) {
                try {
                    await enqueueDeferredGeneralAccess(
                        ctx.redis,
                        ctx.profile.name,
                        ctx.auth,
                        generalId,
                        DASHBOARD_PROJECTION_ACCESS_WEIGHT
                    );
                } catch {
                    // Redis is the low-cost path. Preserve the access record when it is
                    // unavailable, accepting the older synchronous SQL only on failure.
                    await recordGeneralAccessWeight(ctx, DASHBOARD_PROJECTION_ACCESS_WEIGHT);
                }
            }
        }

        // 소속이 바뀌면 같은 실행 자리에서 묶음 전체와 source revision을 다시 읽는다.
        // 가점과 갱신 증표는 최초 요청에만 적용한다.
        const project = async (retry: boolean) => {
            signal?.throwIfAborted();
            const { actor, context, commandTable, boardAccess } = retry ? await readPlan(true) : initial;
            if ((actor?.id ?? null) !== generalId) {
                throw new TRPCError({ code: 'FORBIDDEN', message: 'General ownership changed.' });
            }
            const cache = { store: ctx.redis, profile: ctx.profile.name, viewerId };
            const commandSlice = input.compactCommandTargets ? 'main-command-roster' : 'main-command-table';
            return waitForAllReads([
                createDashboardSliceDelta(context, { ...cache, slice: `main-context:${generalId ?? 'none'}` }, () =>
                    getGeneralContext(ctx, { includeServerId: true, expected: actor })
                ),
                createDashboardSliceDelta(commandTable, { ...cache, slice: `${commandSlice}:${generalId}` }, () =>
                    actor
                        ? getTurnCommandTable(ctx, actor.id, input.compactCommandTargets, actor)
                        : Promise.resolve(undefined)
                ),
                createDashboardSliceDelta(boardAccess, { ...cache, slice: `main-board-access:${generalId}` }, () =>
                    actor ? getBoardAccess(ctx, actor) : Promise.resolve(undefined)
                ),
            ]);
        };

        const [contextDelta, commandTableDelta, boardAccessDelta] = await (rebuildsPostgresProjection
            ? runDashboardProjection(() => retryMembershipChange(project))
            : project(false));
        return {
            context: contextDelta,
            commandTable: commandTableDelta,
            boardAccess: boardAccessDelta,
        };
    }),
});
