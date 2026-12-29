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
import { createReadModelDelta } from '../../services/readModelDeltaCache.js';
import { waitForAllReads } from '../../services/waitForAllReads.js';
import { DASHBOARD_PROJECTION_ACCESS_WEIGHT, recordGeneralAccessWeight } from '../../services/generalAccess.js';
import { enqueueDeferredGeneralAccess } from '../../services/deferredGeneralAccess.js';
import { getBoardAccess } from '../board/index.js';
import { getGeneralContext } from '../general/index.js';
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

const createDashboardSliceDelta = async <T>(options: {
    included: boolean;
    sourceState: DashboardSourceRevisionState | null;
    slice: DashboardSourceSlice;
    knownContent?: string;
    knownSource?: string;
    forceSnapshot?: boolean;
    load: () => Promise<T | undefined>;
    create: (value: T) => Promise<ReadModelDelta<T>>;
}): Promise<ReadModelDelta<T> | undefined> => {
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

    const value = await options.load();
    if (value === undefined) {
        return undefined;
    }
    const delta = await options.create(value);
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
        const sourceState = includesProjection
            ? await readDashboardSourceRevisionStateForUser(ctx.db, viewerId, authUser, input.compactCommandTargets)
            : null;
        let generalId: number | null = sourceState?.identity.generalId ?? null;
        if (includesProjection) {
            generalId =
                generalId ??
                (
                    await ctx.db.general.findFirst({
                        where: { userId: viewerId },
                        orderBy: { id: 'asc' },
                        select: { id: true },
                    })
                )?.id ??
                null;
        }
        const sliceRequest = (slice: DashboardSourceSlice): DashboardSliceRequest => ({
            included: input.include[slice] && (slice === 'context' || generalId !== null),
            sourceState,
            slice,
            knownContent: input.known?.[slice],
            knownSource: input.knownSource?.[slice],
            forceSnapshot: input.forceSnapshot,
        });
        const context = sliceRequest('context');
        const commandTable = sliceRequest('commandTable');
        const boardAccess = sliceRequest('boardAccess');
        const rebuildsPostgresProjection = [context, commandTable, boardAccess].some(requiresDashboardProjection);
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

        const project = () => {
            signal?.throwIfAborted();
            return waitForAllReads([
                createDashboardSliceDelta({
                    ...context,
                    load: () => getGeneralContext(ctx, { includeServerId: true }),
                    create: (value) =>
                        createReadModelDelta({
                            store: ctx.redis,
                            profile: ctx.profile.name,
                            viewerId,
                            slice: `main-context:${generalId ?? 'none'}`,
                            value,
                            knownRevision: input.known?.context,
                            forceSnapshot: input.forceSnapshot,
                        }),
                }),
                createDashboardSliceDelta({
                    ...commandTable,
                    load: () =>
                        generalId
                            ? getTurnCommandTable(ctx, generalId, input.compactCommandTargets)
                            : Promise.resolve(undefined),
                    create: (value) =>
                        createReadModelDelta({
                            store: ctx.redis,
                            profile: ctx.profile.name,
                            viewerId,
                            slice: input.compactCommandTargets
                                ? `main-command-roster:${generalId}`
                                : `main-command-table:${generalId}`,
                            value,
                            knownRevision: input.known?.commandTable,
                            forceSnapshot: input.forceSnapshot,
                        }),
                }),
                createDashboardSliceDelta({
                    ...boardAccess,
                    load: () => (generalId ? getBoardAccess(ctx) : Promise.resolve(undefined)),
                    create: (value) =>
                        createReadModelDelta({
                            store: ctx.redis,
                            profile: ctx.profile.name,
                            viewerId,
                            slice: `main-board-access:${generalId}`,
                            value,
                            knownRevision: input.known?.boardAccess,
                            forceSnapshot: input.forceSnapshot,
                        }),
                }),
            ]);
        };

        const [contextDelta, commandTableDelta, boardAccessDelta] = await (rebuildsPostgresProjection
            ? runDashboardProjection(project)
            : project());
        return {
            context: contextDelta,
            commandTable: commandTableDelta,
            boardAccess: boardAccessDelta,
        };
    }),
});
