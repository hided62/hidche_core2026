import {
    ImageWorkBudget,
    ImageWorkBusyError,
    ImageUploadError,
    isRasterImage,
} from '@sammo-ts/common/images/imageUpload';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { randomBytes } from 'crypto';
import sharp, { type WebpOptions } from 'sharp';

import { accessAuthedInputProcedure, authedProcedure, router } from '../../trpc.js';
import {
    getMyGeneral,
    retryMembershipChange,
    verifyGeneralMembership,
    type GeneralMembership,
} from '../shared/general.js';
import { resolveSecretPermission } from '../shared/secretPermission.js';

const boardImageBudget = new ImageWorkBudget();
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;

const MAX_UPLOAD_BYTES = 1024 * 1024;
const MAX_LONG_EDGE = 2048;
const WEBP_QUALITY = 80;
const WEBP_MIN_SAVING_RATIO = 0.97;

const assertBoardAccess = (permission: number, isSecret: boolean) => {
    if (permission < 0) {
        throw new TRPCError({ code: 'FORBIDDEN', message: '국가에 소속되어있지 않습니다.' });
    }
    if (isSecret && permission < 2) {
        throw new TRPCError({ code: 'FORBIDDEN', message: '권한이 부족합니다. 수뇌부가 아닙니다.' });
    }
};

const getBoardActor = async (ctx: Parameters<typeof getMyGeneral>[0]) => {
    const general = await getMyGeneral(ctx);
    const nation =
        general.nationId > 0
            ? await ctx.db.nation.findUnique({
                  where: { id: general.nationId },
                  select: { meta: true },
              })
            : null;
    const permission = resolveSecretPermission(general, nation?.meta ?? {}, true);
    return { general, permission };
};

export const getBoardAccess = async (ctx: Parameters<typeof getMyGeneral>[0], expected?: GeneralMembership) => {
    const { general, permission } = await getBoardActor(ctx);
    await verifyGeneralMembership(ctx, general, expected);
    return {
        permission,
        canMeeting: permission >= 0,
        canSecret: permission >= 2,
    };
};

const parseDataUrl = (dataUrl: string): Buffer => {
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
        return Buffer.from(match[2], 'base64');
    }
    return Buffer.from(dataUrl, 'base64');
};

type WebpOptionsWithAnimation = WebpOptions & { animated?: boolean };

const buildWebpBuffer = async (
    buffer: Buffer,
    { animated, resize }: { animated: boolean; resize: boolean }
): Promise<Buffer> => {
    let pipeline = sharp(buffer, { animated: true, limitInputPixels: MAX_IMAGE_PIXELS }).timeout({ seconds: 10 });
    if (resize) {
        pipeline = pipeline.resize({
            width: MAX_LONG_EDGE,
            height: MAX_LONG_EDGE,
            fit: 'inside',
            withoutEnlargement: true,
        });
    }
    const webpOptions: WebpOptionsWithAnimation = {
        quality: WEBP_QUALITY,
        effort: 4,
        alphaQuality: WEBP_QUALITY,
        loop: 0,
        ...(animated ? { animated: true } : {}),
    };

    return pipeline
        .webp(webpOptions)
        .toBuffer()
        .catch(() => {
            throw new TRPCError({ code: 'BAD_REQUEST', message: '이미지를 변환할 수 없습니다.' });
        });
};

const buildAvifBuffer = async (buffer: Buffer, resize: boolean): Promise<Buffer> => {
    let pipeline = sharp(buffer, { animated: true, limitInputPixels: MAX_IMAGE_PIXELS }).timeout({ seconds: 10 });
    if (resize) {
        pipeline = pipeline.resize({
            width: MAX_LONG_EDGE,
            height: MAX_LONG_EDGE,
            fit: 'inside',
            withoutEnlargement: true,
        });
    }
    return pipeline
        .avif({ quality: 60, effort: 4 })
        .toBuffer()
        .catch(() => {
            throw new TRPCError({ code: 'BAD_REQUEST', message: '이미지를 변환할 수 없습니다.' });
        });
};

export const boardRouter = router({
    getAccess: authedProcedure.query(({ ctx }) => retryMembershipChange(() => getBoardAccess(ctx))),
    getArticles: accessAuthedInputProcedure(z.object({ isSecret: z.boolean() })).query(async ({ ctx, input }) => {
        const { general, permission } = await getBoardActor(ctx);
        assertBoardAccess(permission, input.isSecret);

        const posts = await ctx.db.boardPost.findMany({
            where: {
                nationId: general.nationId,
                isSecret: input.isSecret,
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 100,
            include: {
                comments: {
                    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                },
            },
        });

        if (posts.length === 0) {
            return [];
        }

        const authors = await ctx.db.general.findMany({
            where: {
                id: {
                    in: [...new Set(posts.map((post) => post.authorGeneralId))],
                },
            },
            select: {
                id: true,
                picture: true,
                imageServer: true,
            },
        });
        const authorMap = new Map(authors.map((author) => [author.id, author]));

        return posts.map((post) => ({
            id: post.id,
            title: post.title,
            content: post.contentHtml,
            authorName: post.authorName,
            authorPicture: authorMap.get(post.authorGeneralId)?.picture ?? null,
            authorImageServer: authorMap.get(post.authorGeneralId)?.imageServer ?? 0,
            createdAt: post.createdAt.toISOString(),
            comments: post.comments.map((comment) => ({
                id: comment.id,
                authorName: comment.authorName,
                content: comment.contentText,
                createdAt: comment.createdAt.toISOString(),
            })),
        }));
    }),
    writeArticle: accessAuthedInputProcedure(
        z.object({
            isSecret: z.boolean(),
            title: z.string().trim().max(250),
            content: z.string().trim().max(20000),
        })
    ).mutation(async ({ ctx, input }) => {
        const { general, permission } = await getBoardActor(ctx);
        assertBoardAccess(permission, input.isSecret);

        if (!input.title && !input.content) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: '제목과 내용이 둘다 비어있습니다.' });
        }

        const post = await ctx.db.boardPost.create({
            data: {
                nationId: general.nationId,
                isSecret: input.isSecret,
                authorGeneralId: general.id,
                authorName: general.name,
                title: input.title,
                contentHtml: input.content,
            },
            select: { id: true },
        });

        return { id: post.id };
    }),
    writeComment: accessAuthedInputProcedure(
        z.object({
            postId: z.number().int().positive(),
            content: z.string().trim().max(2000),
        })
    ).mutation(async ({ ctx, input }) => {
        const { general, permission } = await getBoardActor(ctx);
        if (!input.content) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: '내용이 비어있습니다.' });
        }

        const post = await ctx.db.boardPost.findFirst({
            where: {
                id: input.postId,
                nationId: general.nationId,
            },
            select: {
                id: true,
                isSecret: true,
            },
        });
        if (!post) {
            throw new TRPCError({ code: 'NOT_FOUND', message: '게시물이 없습니다.' });
        }

        assertBoardAccess(permission, post.isSecret);

        const comment = await ctx.db.boardComment.create({
            data: {
                postId: post.id,
                nationId: general.nationId,
                isSecret: post.isSecret,
                authorGeneralId: general.id,
                authorName: general.name,
                contentText: input.content,
            },
            select: { id: true },
        });

        return { id: comment.id };
    }),
    uploadImage: authedProcedure
        .input(
            z.object({
                dataUrl: z
                    .string()
                    .min(1)
                    .max(Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 128),
            })
        )
        .mutation(async ({ ctx, input }) => {
            const { permission } = await getBoardActor(ctx);
            assertBoardAccess(permission, true);

            try {
                return await boardImageBudget.run(async () => {
                    const buffer = parseDataUrl(input.dataUrl);
                    if (buffer.length > MAX_UPLOAD_BYTES) {
                        throw new TRPCError({
                            code: 'PAYLOAD_TOO_LARGE',
                            message: '이미지 용량 제한(1MB)을 초과했습니다.',
                        });
                    }

                    if (!isRasterImage(buffer))
                        throw new TRPCError({ code: 'BAD_REQUEST', message: '지원하지 않는 이미지 형식입니다.' });
                    const metadata = await sharp(buffer, { animated: true, limitInputPixels: MAX_IMAGE_PIXELS })
                        .timeout({ seconds: 10 })
                        .metadata()
                        .catch(() => {
                            throw new TRPCError({ code: 'BAD_REQUEST', message: '이미지 정보를 확인할 수 없습니다.' });
                        });
                    if ((metadata.pages ?? 1) > 256)
                        throw new TRPCError({ code: 'BAD_REQUEST', message: '이미지 프레임 제한을 초과했습니다.' });
                    if (!metadata.format || !metadata.width || !metadata.height) {
                        throw new TRPCError({ code: 'BAD_REQUEST', message: '이미지 정보를 확인할 수 없습니다.' });
                    }

                    const format = metadata.format;
                    const isAvif = metadata.mediaType === 'image/avif';
                    const isAnimated = (metadata.pages ?? 1) > 1;
                    const needsResize = Math.max(metadata.width, metadata.height) > MAX_LONG_EDGE;

                    const allowed = new Set(['png', 'jpeg', 'jpg', 'gif', 'webp', 'avif', 'heif', 'tiff', 'bmp']);
                    if (!allowed.has(format)) {
                        throw new TRPCError({ code: 'BAD_REQUEST', message: '지원하지 않는 이미지 형식입니다.' });
                    }

                    let outputBuffer = buffer;
                    let outputFormat = isAvif ? 'avif' : 'webp';

                    if (isAvif) {
                        if (needsResize) {
                            outputBuffer = await buildAvifBuffer(buffer, true);
                        }
                    } else {
                        const webpBuffer = await buildWebpBuffer(buffer, {
                            animated: isAnimated || format === 'gif',
                            resize: needsResize,
                        });
                        if (
                            format === 'webp' &&
                            !needsResize &&
                            webpBuffer.length >= buffer.length * WEBP_MIN_SAVING_RATIO
                        ) {
                            outputBuffer = buffer;
                            outputFormat = 'webp';
                        } else {
                            outputBuffer = webpBuffer;
                            outputFormat = 'webp';
                        }
                    }

                    if (!ctx.contentImageUpload) {
                        throw new TRPCError({
                            code: 'INTERNAL_SERVER_ERROR',
                            message: '이미지 저장소가 설정되지 않았습니다.',
                        });
                    }
                    const filename = `${randomBytes(16).toString('hex')}.${outputFormat}`;
                    const uploaded = await ctx.contentImageUpload.upload({
                        filename,
                        contentType: outputFormat === 'avif' ? 'image/avif' : 'image/webp',
                        body: outputBuffer,
                    });

                    const outputMeta = await sharp(outputBuffer, { animated: true, limitInputPixels: MAX_IMAGE_PIXELS })
                        .timeout({ seconds: 10 })
                        .metadata();

                    return {
                        url: uploaded.publicUrl,
                        width: outputMeta.width ?? metadata.width,
                        height: outputMeta.height ?? metadata.height,
                        format: outputFormat,
                        animated: isAnimated,
                        size: outputBuffer.length,
                    };
                });
            } catch (error) {
                if (error instanceof ImageWorkBusyError)
                    throw new TRPCError({
                        code: 'TOO_MANY_REQUESTS',
                        message: '이미지 처리 중입니다. 잠시 후 다시 시도해주세요.',
                    });
                if (error instanceof ImageUploadError)
                    throw new TRPCError({
                        code: 'SERVICE_UNAVAILABLE',
                        message: '이미지 저장소에 연결할 수 없습니다. 잠시 후 다시 시도해주세요.',
                    });
                throw error;
            }
        }),
});
