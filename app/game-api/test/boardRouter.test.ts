import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';

import type { GameSessionTokenPayload } from '@sammo-ts/common/auth/gameToken';
import type { RedisConnector } from '@sammo-ts/infra';

import { RedisAccessTokenStore } from '../src/auth/accessTokenStore.js';
import { InMemoryFlushStore } from '../src/auth/flushStore.js';
import type { DatabaseClient, GameApiContext, GeneralRow } from '../src/context.js';
import { appRouter } from '../src/router.js';

const buildGeneral = (overrides: Partial<GeneralRow> = {}): GeneralRow => ({
    id: 1,
    userId: 'user-1',
    name: '테스트장수',
    nationId: 1,
    cityId: 1,
    troopId: 0,
    npcState: 0,
    affinity: null,
    bornYear: 180,
    deadYear: 300,
    picture: '22.jpg',
    imageServer: 0,
    leadership: 50,
    strength: 50,
    intel: 50,
    injury: 0,
    experience: 0,
    dedication: 0,
    officerLevel: 1,
    gold: 1000,
    rice: 1000,
    crew: 0,
    crewTypeId: 0,
    train: 0,
    atmos: 0,
    weaponCode: 'None',
    bookCode: 'None',
    horseCode: 'None',
    itemCode: 'None',
    turnTime: new Date('2026-01-01T00:00:00Z'),
    recentWarTime: null,
    age: 20,
    startAge: 20,
    personalCode: 'None',
    specialCode: 'None',
    special2Code: 'None',
    lastTurn: {},
    meta: {},
    penalty: {},
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
});

const auth: GameSessionTokenPayload = {
    version: 1,
    profile: 'che:default',
    issuedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-01-02T00:00:00.000Z',
    sessionId: 'session-1',
    user: {
        id: 'user-1',
        username: 'tester',
        displayName: 'Tester',
        roles: [],
    },
    sanctions: {},
};

const buildContext = (options: {
    me?: GeneralRow;
    nationMeta?: Record<string, unknown>;
    auth?: GameSessionTokenPayload | null;
    posts?: Array<{
        id: number;
        nationId: number;
        isSecret: boolean;
        authorGeneralId: number;
        authorName: string;
        title: string;
        contentHtml: string;
        createdAt: Date;
        updatedAt: Date;
        comments: Array<{
            id: number;
            postId: number;
            nationId: number;
            isSecret: boolean;
            authorGeneralId: number;
            authorName: string;
            contentText: string;
            createdAt: Date;
        }>;
    }>;
    targetPost?: { id: number; isSecret: boolean } | null;
    contentImageUpload?: GameApiContext['contentImageUpload'];
}) => {
    const me = options.me ?? buildGeneral();
    const boardPostFindMany = vi.fn(async () => options.posts ?? []);
    const boardPostFindFirst = vi.fn(async () => options.targetPost ?? null);
    const boardPostCreate = vi.fn(async () => ({ id: 31 }));
    const boardCommentCreate = vi.fn(async () => ({ id: 41 }));
    const db = {
        general: {
            findFirst: vi.fn(async ({ where }: { where: { userId: string } }) =>
                me.userId === where.userId ? me : null
            ),
            findUnique: vi.fn(async ({ where }: { where: { id: number } }) => (me.id === where.id ? me : null)),
            findMany: vi.fn(async () => [{ id: me.id, picture: me.picture, imageServer: me.imageServer }]),
        },
        nation: {
            findUnique: vi.fn(async ({ where }: { where: { id: number } }) =>
                where.id === me.nationId ? { meta: options.nationMeta ?? {} } : null
            ),
        },
        boardPost: {
            findMany: boardPostFindMany,
            findFirst: boardPostFindFirst,
            create: boardPostCreate,
        },
        boardComment: {
            create: boardCommentCreate,
        },
    };
    const accessTokenStore = new RedisAccessTokenStore(
        {
            get: async () => null,
            set: async () => null,
        },
        'che:default'
    );
    const context: GameApiContext = {
        db: db as unknown as DatabaseClient,
        redis: {} as RedisConnector['client'],
        turnDaemon: {} as GameApiContext['turnDaemon'],
        battleSim: {} as GameApiContext['battleSim'],
        profile: { id: 'che', scenario: 'default', name: 'che:default' },
        auth: options.auth === undefined ? auth : options.auth,
        uploadDir: 'uploads',
        uploadPath: '/uploads',
        uploadPublicUrl: null,
        ...(options.contentImageUpload ? { contentImageUpload: options.contentImageUpload } : {}),
        accessTokenStore,
        flushStore: new InMemoryFlushStore(),
        gameTokenSecret: 'test-secret',
    };
    return {
        context,
        boardPostFindMany,
        boardPostFindFirst,
        boardPostCreate,
        boardCommentCreate,
    };
};

describe('board router actor, nation, and secret permissions', () => {
    it.each([
        {
            label: 'ordinary member',
            me: buildGeneral({ officerLevel: 1 }),
            nationMeta: {},
            expected: { permission: 0, canMeeting: true, canSecret: false },
        },
        {
            label: 'chief',
            me: buildGeneral({ officerLevel: 5 }),
            nationMeta: {},
            expected: { permission: 2, canMeeting: true, canSecret: true },
        },
        {
            label: 'low-rank ambassador',
            me: buildGeneral({ officerLevel: 1, meta: { permission: 'ambassador' } }),
            nationMeta: {},
            expected: { permission: 4, canMeeting: true, canSecret: true },
        },
        {
            label: 'auditor',
            me: buildGeneral({ officerLevel: 1, meta: { permission: 'auditor' } }),
            nationMeta: {},
            expected: { permission: 3, canMeeting: true, canSecret: true },
        },
        {
            label: 'penalized chief',
            me: buildGeneral({ officerLevel: 5, penalty: { noChief: true } }),
            nationMeta: {},
            expected: { permission: 0, canMeeting: true, canSecret: false },
        },
        {
            label: 'unaffiliated general',
            me: buildGeneral({ nationId: 0, officerLevel: 0 }),
            nationMeta: {},
            expected: { permission: -1, canMeeting: false, canSecret: false },
        },
    ])('reports legacy-compatible access for $label', async ({ me, nationMeta, expected }) => {
        const fixture = buildContext({ me, nationMeta });
        await expect(appRouter.createCaller(fixture.context).board.getAccess()).resolves.toEqual(expected);
    });

    it('derives the article actor from the authenticated user and scopes the list to their nation', async () => {
        const createdAt = new Date('2026-07-26T10:20:00Z');
        const fixture = buildContext({
            me: buildGeneral({ id: 7, userId: 'user-1', nationId: 3, officerLevel: 5 }),
            posts: [
                {
                    id: 11,
                    nationId: 3,
                    isSecret: true,
                    authorGeneralId: 7,
                    authorName: '작성자',
                    title: '작전',
                    contentHtml: '내용',
                    createdAt,
                    updatedAt: createdAt,
                    comments: [],
                },
            ],
        });

        await expect(
            appRouter.createCaller(fixture.context).board.getArticles({ isSecret: true })
        ).resolves.toMatchObject([
            {
                id: 11,
                title: '작전',
                content: '내용',
                authorName: '작성자',
                authorPicture: '22.jpg',
                authorImageServer: 0,
            },
        ]);
        expect(fixture.boardPostFindMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { nationId: 3, isSecret: true },
            })
        );
    });

    it('uses the session actor for writes and keeps empty-input wording compatible', async () => {
        const fixture = buildContext({
            me: buildGeneral({ id: 7, userId: 'user-1', nationId: 3, officerLevel: 1 }),
        });
        const caller = appRouter.createCaller(fixture.context);

        await expect(caller.board.writeArticle({ isSecret: false, title: '', content: '' })).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: '제목과 내용이 둘다 비어있습니다.',
        });

        await expect(caller.board.writeArticle({ isSecret: false, title: '알림', content: '내용' })).resolves.toEqual({
            id: 31,
        });
        expect(fixture.boardPostCreate).toHaveBeenCalledWith({
            data: {
                nationId: 3,
                isSecret: false,
                authorGeneralId: 7,
                authorName: '테스트장수',
                title: '알림',
                contentHtml: '내용',
            },
            select: { id: true },
        });
    });

    it('uploads normalized editor images through the remote bind store', async () => {
        const upload = vi.fn(async ({ filename }: { filename: string }) => ({
            publicUrl: `https://sam-image.hided.net/uploads/core2026/${filename}`,
        }));
        const fixture = buildContext({
            me: buildGeneral({ officerLevel: 5 }),
            contentImageUpload: { upload },
        });
        const png = await sharp({
            create: { width: 64, height: 48, channels: 4, background: '#224466' },
        })
            .png()
            .toBuffer();

        const result = await appRouter.createCaller(fixture.context).board.uploadImage({
            dataUrl: `data:image/png;base64,${png.toString('base64')}`,
        });

        expect(result.url).toMatch(/^https:\/\/sam-image\.hided\.net\/uploads\/core2026\/[a-f0-9]{32}\.webp$/);
        expect(upload).toHaveBeenCalledWith(
            expect.objectContaining({ contentType: 'image/webp', body: expect.any(Buffer) })
        );
        expect(result).toMatchObject({ width: 64, height: 48, format: 'webp', animated: false });
    });

    it('rejects highly compressed images over the decoded pixel budget before upload', async () => {
        const upload = vi.fn(async () => ({ publicUrl: 'https://image.example/image.webp' }));
        const fixture = buildContext({ me: buildGeneral({ officerLevel: 5 }), contentImageUpload: { upload } });
        const png = await sharp({ create: { width: 4096, height: 4097, channels: 3, background: '#224466' } })
            .png()
            .toBuffer();
        expect(png.length).toBeLessThan(1024 * 1024);
        await expect(
            appRouter.createCaller(fixture.context).board.uploadImage({
                dataUrl: `data:image/png;base64,${png.toString('base64')}`,
            })
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
        expect(upload).not.toHaveBeenCalled();
    });

    it('rejects excess concurrent image work and recovers when uploads settle', async () => {
        const pending: Array<() => void> = [];
        const upload = vi.fn(
            () =>
                new Promise<{ publicUrl: string }>((resolve) => {
                    pending.push(() => resolve({ publicUrl: 'https://image.example/image.webp' }));
                })
        );
        const fixture = buildContext({ me: buildGeneral({ officerLevel: 5 }), contentImageUpload: { upload } });
        const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#224466' } })
            .png()
            .toBuffer();
        const caller = appRouter.createCaller(fixture.context);
        const input = { dataUrl: `data:image/png;base64,${png.toString('base64')}` };
        const admitted = Array.from({ length: 4 }, () => caller.board.uploadImage(input));
        try {
            await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(4));
            await expect(caller.board.uploadImage(input)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
        } finally {
            pending.forEach((done) => done());
            await Promise.all(admitted);
        }
        upload.mockImplementation(async () => ({ publicUrl: 'https://image.example/image.webp' }));
        await expect(caller.board.uploadImage(input)).resolves.toMatchObject({ format: 'webp' });
    });

    it('rejects SVG before a native image parser or upload is used', async () => {
        const upload = vi.fn();
        const fixture = buildContext({ me: buildGeneral({ officerLevel: 5 }), contentImageUpload: { upload } });
        await expect(
            appRouter.createCaller(fixture.context).board.uploadImage({
                dataUrl: Buffer.from('<svg width="64" height="64"><script>alert(1)</script></svg>').toString('base64'),
            })
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
        expect(upload).not.toHaveBeenCalled();
    });

    it('rejects excessive animation frames while preserving ordinary GIF animation', async () => {
        const upload = vi.fn(async () => ({ publicUrl: 'https://image.example/image.webp' }));
        const fixture = buildContext({ me: buildGeneral({ officerLevel: 5 }), contentImageUpload: { upload } });
        const caller = appRouter.createCaller(fixture.context);
        const makeGif = (pages: number) =>
            sharp(Buffer.alloc(pages * 4, 255), {
                raw: { width: 1, height: pages, channels: 4, pageHeight: 1 },
            })
                .gif({ keepDuplicateFrames: true, delay: Array(pages).fill(10) })
                .toBuffer();
        const excessive = await makeGif(257);
        expect((await sharp(excessive, { animated: true }).metadata()).pages).toBe(257);
        await expect(caller.board.uploadImage({ dataUrl: excessive.toString('base64') })).rejects.toMatchObject({
            code: 'BAD_REQUEST',
        });
        expect(upload).not.toHaveBeenCalled();
        const ordinary = await makeGif(3);
        await expect(caller.board.uploadImage({ dataUrl: ordinary.toString('base64') })).resolves.toMatchObject({
            animated: true,
            format: 'webp',
        });
    });

    it('preserves an AVIF editor image when resizing is unnecessary', async () => {
        const upload = vi.fn(async ({ filename }: { filename: string }) => ({
            publicUrl: `https://sam-image.hided.net/uploads/core2026/${filename}`,
        }));
        const fixture = buildContext({
            me: buildGeneral({ officerLevel: 5 }),
            contentImageUpload: { upload },
        });
        const avif = await sharp({
            create: { width: 64, height: 48, channels: 4, background: '#224466' },
        })
            .avif()
            .toBuffer();

        const result = await appRouter.createCaller(fixture.context).board.uploadImage({
            dataUrl: `data:image/avif;base64,${avif.toString('base64')}`,
        });

        expect(result.url).toMatch(/^https:\/\/sam-image\.hided\.net\/uploads\/core2026\/[a-f0-9]{32}\.avif$/);
        expect(upload).toHaveBeenCalledWith(expect.objectContaining({ contentType: 'image/avif', body: avif }));
        expect(result).toMatchObject({ width: 64, height: 48, format: 'avif', animated: false });
    });

    it('rejects editor image uploads from an ordinary nation member', async () => {
        const upload = vi.fn();
        const fixture = buildContext({
            me: buildGeneral({ officerLevel: 1 }),
            contentImageUpload: { upload },
        });

        await expect(
            appRouter.createCaller(fixture.context).board.uploadImage({
                dataUrl: 'data:image/png;base64,AA==',
            })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: '권한이 부족합니다. 수뇌부가 아닙니다.',
        });
        expect(upload).not.toHaveBeenCalled();
    });

    it('does not reveal whether another nation owns a requested comment target', async () => {
        const fixture = buildContext({
            me: buildGeneral({ nationId: 3, officerLevel: 5 }),
            targetPost: null,
        });
        await expect(
            appRouter.createCaller(fixture.context).board.writeComment({ postId: 99, content: '답변' })
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            message: '게시물이 없습니다.',
        });
        expect(fixture.boardPostFindFirst).toHaveBeenCalledWith({
            where: { id: 99, nationId: 3 },
            select: { id: true, isSecret: true },
        });
        expect(fixture.boardCommentCreate).not.toHaveBeenCalled();
    });

    it('checks secret permission again when adding a comment', async () => {
        const fixture = buildContext({
            me: buildGeneral({ officerLevel: 2 }),
            targetPost: { id: 5, isSecret: true },
        });
        await expect(
            appRouter.createCaller(fixture.context).board.writeComment({ postId: 5, content: '답변' })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: '권한이 부족합니다. 수뇌부가 아닙니다.',
        });
        expect(fixture.boardCommentCreate).not.toHaveBeenCalled();
    });

    it('rejects unauthenticated board access', async () => {
        const fixture = buildContext({ auth: null });
        await expect(appRouter.createCaller(fixture.context).board.getAccess()).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
        });
    });
});
