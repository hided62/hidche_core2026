import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameSessionTokenPayload } from '@sammo-ts/common/auth/gameToken';

import type { DatabaseClient, GameApiContext } from '../src/context.js';
import { appRouter } from '../src/router.js';

const auth: GameSessionTokenPayload = {
    version: 1,
    profile: 'che:default',
    issuedAt: '2026-07-26T00:00:00.000Z',
    expiresAt: '2026-07-27T00:00:00.000Z',
    sessionId: 'front-status-owner',
    user: {
        id: 'owner',
        username: 'owner',
        displayName: 'Owner',
        roles: [],
    },
    sanctions: {},
};

const buildContext = (
    options: {
        auth?: GameSessionTokenPayload | null;
        hasVoted?: boolean;
        preopenClock?: boolean;
        officerLevel?: number;
        officeRows?: Array<{ id: number; userId: string; meta: Record<string, unknown> }>;
    } = {}
) =>
    ({
        auth: options.auth === undefined ? auth : options.auth,
        profile: { id: 'che', name: 'che:default', scenario: 'default' },
        db: {
            general: {
                findFirst: vi.fn(async () => ({
                    id: 7,
                    userId: 'owner',
                    officerLevel: options.officerLevel ?? 1,
                    nationId: 2,
                })),
                findMany: vi.fn(async () => options.officeRows ?? []),
            },
            worldState: {
                findFirst: vi.fn(async () => ({
                    tickSeconds: 3600,
                    ...(options.preopenClock
                        ? {
                              clockBaseTime: new Date('2026-08-27T11:00:00.000Z'),
                              clockTick: 0n,
                              clockMode: 'realtime',
                              clockWallAnchor: new Date('2026-08-27T11:00:00.000Z'),
                          }
                        : {}),
                    meta: {
                        serverId: 'che_260819_front',
                        lastTurnTime: '2026-07-26T10:00:00.000Z',
                    },
                })),
            },
            $queryRaw: vi.fn(async () => [
                { nationId: 2, nationName: '촉', onlineCount: 2, ownNames: '유비, 관우' },
                { nationId: 0, nationName: null, onlineCount: 1, ownNames: null },
                { nationId: 3, nationName: '위', onlineCount: 1, ownNames: null },
            ]),
            nation: {
                findUnique: vi.fn(async () => ({
                    meta: {
                        notice: '<p>북벌 준비</p>',
                    },
                })),
            },
            votePoll: {
                findMany: vi.fn(async () => [
                    {
                        id: 12,
                        title: '다음 시즌 턴 시간',
                        startAt: new Date(
                            options.preopenClock ? '2026-08-27T11:00:00.000Z' : '2026-07-26T10:00:00.000Z'
                        ),
                        startTick: options.preopenClock ? -180_000_000n : null,
                        endAt: null,
                        endTick: null,
                        closedAt: null,
                    },
                ]),
            },
            vote: {
                findFirst: vi.fn(async () => (options.hasVoted ? { id: 21 } : null)),
            },
        } as unknown as DatabaseClient,
    }) as GameApiContext;

describe('general.getFrontStatus', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-07-26T10:30:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('returns action-based current-turn online data without listing the free nation', async () => {
        const context = buildContext();
        const caller = appRouter.createCaller(context);

        const result = await caller.general.getFrontStatus();

        expect(context.db.worldState.findFirst).toHaveBeenCalledExactlyOnceWith({
            orderBy: { id: 'asc' },
            select: expect.objectContaining({ clockTick: true, clockRevision: true, meta: true }),
        });
        expect(result).toEqual({
            serverId: 'che_260819_front',
            cityOfficeRequests: { generalId: 7, nationId: 2, ids: [] },
            onlineUserCount: 4,
            onlineNations: '【촉】, 【위】',
            onlineGenerals: '유비, 관우',
            nationNotice: '<p>북벌 준비</p>',
            lastExecuted: '2026-07-26T10:00:00.000Z',
            latestVote: {
                id: 12,
                title: '다음 시즌 턴 시간',
                hasVoted: false,
            },
        });
        expect(context.db.$queryRaw).toHaveBeenCalledExactlyOnceWith(
            expect.any(Array),
            2,
            new Date('2026-07-26T10:00:00.000Z')
        );
    });

    it('reports that the session-owned general already voted', async () => {
        const caller = appRouter.createCaller(buildContext({ hasVoted: true }));

        await expect(caller.general.getFrontStatus()).resolves.toMatchObject({
            latestVote: {
                id: 12,
                hasVoted: true,
            },
        });
    });

    it('keeps a PREOPEN logical-time survey active after the authenticated general voted', async () => {
        vi.setSystemTime(new Date('2026-08-27T10:56:00.000Z'));
        const context = buildContext({ hasVoted: true, preopenClock: true });

        await expect(appRouter.createCaller(context).general.getFrontStatus()).resolves.toMatchObject({
            latestVote: {
                id: 12,
                title: '다음 시즌 턴 시간',
                hasVoted: true,
            },
        });
        expect(context.db.votePoll.findMany).toHaveBeenCalledWith({
            where: { closedAt: null },
            orderBy: { id: 'desc' },
            select: {
                id: true,
                title: true,
                startAt: true,
                startTick: true,
                endAt: true,
                endTick: true,
                closedAt: true,
            },
        });
    });

    it('requires a game session and does not expose names or policy publicly', async () => {
        const context = buildContext({ auth: null });
        const caller = appRouter.createCaller(context);

        await expect(caller.general.getFrontStatus()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
        expect(context.db.$queryRaw).not.toHaveBeenCalled();
    });
});

it('only notifies chiefs about pending requests belonging to current members and owners', async () => {
    const pending = {
        id: '8:760',
        generalId: 8,
        userId: 'user-8',
        nationId: 2,
        cityId: 1,
        officerLevel: 4,
        incumbentId: 0,
        quarter: 760,
        createdTick: 0,
        dueTick: 3600000,
        defaultDecision: 'approve',
        defaultReason: 'vacant',
        status: 'pending',
    };
    const officeRows = [
        { id: 8, userId: 'user-8', meta: { cityOfficeRequest: pending } },
        { id: 9, userId: 'changed-owner', meta: { cityOfficeRequest: { ...pending, id: '9:760' } } },
        { id: 10, userId: 'user-8', meta: { cityOfficeRequest: { ...pending, id: '10:760', nationId: 3 } } },
        { id: 11, userId: 'user-8', meta: { cityOfficeRequest: { ...pending, id: '11:760', status: 'rejected' } } },
    ];
    const chief = appRouter.createCaller(buildContext({ officerLevel: 5, officeRows }));
    expect((await chief.general.getFrontStatus()).cityOfficeRequests.ids).toEqual(['8:760']);
    const member = appRouter.createCaller(buildContext({ officerLevel: 1, officeRows }));
    expect((await member.general.getFrontStatus()).cityOfficeRequests.ids).toEqual([]);
});
