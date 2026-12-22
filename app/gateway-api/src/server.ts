import { safeHttpLoggerOptions, safeHttpErrorHandler, createApiOriginGuard } from '@sammo-ts/common';
import fastify, { type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { trpcJsonBodyHttpServerOptions } from '@sammo-ts/common';
import {
    createGatewayPostgresConnector,
    createRedisConnector,
    type GatewayPrismaClient,
    resolveRedisConfigFromEnv,
} from '@sammo-ts/infra';

import { resolveGatewayApiConfigFromEnv } from './config.js';
import { resolveGatewayPostgresConfigFromEnv } from './gatewayPostgresConfig.js';
import { createGatewayApiContext } from './context.js';
import { RedisGatewayFlushPublisher } from './auth/flushPublisher.js';
import { KakaoOAuthClient } from './auth/kakaoClient.js';
import { RedisOAuthSessionStore } from './auth/oauthSessionStore.js';
import { createPostgresUserRepository } from './auth/postgresUserRepository.js';
import { createPasswordHasher } from './auth/passwordHasher.js';
import { createPasswordEnvelopeService } from './auth/passwordEnvelope.js';
import { RedisGatewaySessionService } from './auth/redisSessionService.js';
import { createGatewayOrchestrator } from './orchestrator/orchestratorFactory.js';
import { createGatewayReleaseRepository } from './orchestrator/gatewayReleaseRepository.js';
import { AuthAttemptBudget, RedisAuthCounterStore } from './auth/attemptBudget.js';
import { appRouter } from './router.js';
import { RepositoryProfileStatusService } from './lobby/profileStatusService.js';
import { registerAccountIconInternalRoute } from './auth/accountIconInternalRoute.js';
import { registerProfileStatusInternalRoute } from './lobby/profileStatusInternalRoute.js';
import { installGatewayShutdownController } from './lifecycle/shutdownController.js';
import { RemoteUserIconStore } from './account/remoteUserIconStore.js';
import { gatewayFastifyRouterOptions } from './fastifyOptions.js';
import { RuntimeNavigationConfigStore } from './navigation/runtimeNavigationConfig.js';
import { registerRuntimeNavigationRoute } from './navigation/runtimeNavigationRoute.js';
import { WebPushCoordinator } from './webPush/coordinator.js';
import { registerWebPushInternalRoute } from './webPush/internalRoute.js';

import { FrontendArtifactManager } from './orchestrator/frontendArtifactManager.js';

export const createGatewayApiServer = async () => {
    const config = resolveGatewayApiConfigFromEnv();
    const playerDocs =
        config.frontendServeMode === 'static' ? new FrontendArtifactManager(config.frontendArtifactRoot) : undefined;
    const postgres = createGatewayPostgresConnector(resolveGatewayPostgresConfigFromEnv(process.env, config.dbSchema));
    const redis = createRedisConnector(resolveRedisConfigFromEnv());
    await postgres.connect();
    await redis.connect();

    const privateKeyPem = config.passwordEncryptionPrivateKeyFile
        ? await fs.readFile(config.passwordEncryptionPrivateKeyFile, 'utf8')
        : undefined;
    const passwordEnvelope = createPasswordEnvelopeService(privateKeyPem);
    const imageUploadSecret = (await fs.readFile(config.imageUploadSecretFile, 'utf8')).trim();
    if (imageUploadSecret.length < 32) {
        throw new Error('GATEWAY_IMAGE_UPLOAD_SECRET_FILE must contain at least 32 characters.');
    }
    const userIconUpload = new RemoteUserIconStore(
        config.imageUploadBaseUrl,
        config.sharedIconPublicUrl,
        imageUploadSecret
    );
    const users = createPostgresUserRepository(
        postgres.prisma as GatewayPrismaClient,
        createPasswordHasher({ legacyGlobalSalt: config.legacyPasswordGlobalSalt })
    );
    const sessions = new RedisGatewaySessionService(redis.client, {
        keyPrefix: config.redisKeyPrefix,
        sessionTtlSeconds: config.sessionTtlSeconds,
        gameSessionTtlSeconds: config.gameSessionTtlSeconds,
    });
    const authBudget = new AuthAttemptBudget(
        new RedisAuthCounterStore(redis.client),
        config.redisKeyPrefix,
        config.gameTokenSecret
    );
    const flushPublisher = new RedisGatewayFlushPublisher(redis.client, config.flushChannel);
    try {
        await flushPublisher.initialize();
    } catch {
        await Promise.allSettled([
            Promise.resolve().then(() => {
                if (redis.client.isOpen) redis.client.destroy();
            }),
            postgres.disconnect(),
        ]);
        throw new Error('Gateway session revocation initialization failed.');
    }
    const kakaoClient = new KakaoOAuthClient({
        restKey: config.kakaoRestKey,
        adminKey: config.kakaoAdminKey,
        redirectUri: config.kakaoRedirectUri,
    });
    const oauthSessions = new RedisOAuthSessionStore(
        redis.client,
        config.redisKeyPrefix,
        config.oauthSessionTtlSeconds
    );

    const { orchestrator, profiles } = createGatewayOrchestrator(
        postgres.prisma as GatewayPrismaClient,
        config,
        process.env
    );
    const releases = createGatewayReleaseRepository(postgres.prisma as GatewayPrismaClient);
    const profileStatus = new RepositoryProfileStatusService(profiles, orchestrator);
    const navigationConfig = new RuntimeNavigationConfigStore(
        config.navigationConfigFile,
        config.defaultNavigationConfigFile
    );
    const app = fastify({
        logger: safeHttpLoggerOptions,
        // Count the actual peer; forwarded headers are untrusted without an explicit proxy policy.
        trustProxy: false,
        routerOptions: gatewayFastifyRouterOptions,
    });
    app.setErrorHandler(safeHttpErrorHandler);
    const webPush = new WebPushCoordinator(
        postgres.prisma as GatewayPrismaClient,
        {
            enabled: config.webPushEnabled,
            vapidSubject: config.webPushVapidSubject,
            vapidPublicKey: config.webPushVapidPublicKey,
            vapidPrivateKey: config.webPushVapidPrivateKey,
            pollIntervalMs: config.webPushPollIntervalMs,
        },
        (error) => app.log.error({ err: error }, 'web push delivery failed')
    );

    app.addHook('onRequest', createApiOriginGuard(config.corsAllowedOrigins));
    await app.register(cors, {
        origin: config.corsAllowedOrigins,
        credentials: true,
    });
    await fs.mkdir(path.resolve(process.cwd(), config.userIconDir), { recursive: true });
    await app.register(fastifyStatic, {
        root: path.resolve(process.cwd(), config.userIconDir),
        prefix: '/user-icons/',
        decorateReply: false,
    });
    registerAccountIconInternalRoute(app, {
        users,
        secret: config.gameTokenSecret,
    });
    registerProfileStatusInternalRoute(app, {
        profiles,
        secret: config.gameTokenSecret,
    });
    registerWebPushInternalRoute(app, { secret: config.gameTokenSecret, webPush });
    registerRuntimeNavigationRoute(app, navigationConfig);

    await app.register(fastifyTRPCPlugin, {
        prefix: config.trpcPath,
        trpcOptions: {
            router: appRouter,
            ...trpcJsonBodyHttpServerOptions,
            createContext: ({ req }: { req: FastifyRequest }) =>
                createGatewayApiContext({
                    users,
                    sessions,
                    flushPublisher,
                    gameTokenSecret: config.gameTokenSecret,
                    gameSessionTtlSeconds: config.gameSessionTtlSeconds,
                    kakaoClient,
                    oauthSessions,
                    publicBaseUrl: config.publicBaseUrl,
                    userIconDir: path.resolve(process.cwd(), config.userIconDir),
                    userIconPublicUrl: config.userIconPublicUrl,
                    sharedIconPublicUrl: config.sharedIconPublicUrl,
                    userIconUpload,
                    adminLocalAccountEnabled: config.adminLocalAccountEnabled,
                    localRegistrationEnabled: config.localRegistrationEnabled,
                    localAccountGraceDays: config.localAccountGraceDays,
                    passwordEnvelope,
                    profiles,
                    releases,
                    playerDocs,
                    orchestrator,
                    profileStatus,
                    authBudget,
                    requestIp: req.ip,
                    requestHeaders: req.headers,
                    prisma: postgres.prisma as GatewayPrismaClient,
                    navigationConfig,
                    webPush,
                }),
        },
    });

    app.get('/healthz', async () => ({
        ok: true,
        postgresPool: postgres.getPoolStats(),
    }));

    app.addHook('onClose', async () => {
        await webPush.stop();
        await orchestrator.stop();
        await redis.disconnect();
        await postgres.disconnect();
    });

    webPush.start();

    return {
        app,
        config,
    };
};

export const runGatewayApiServer = async (): Promise<void> => {
    const { app, config } = await createGatewayApiServer();
    const shutdown = installGatewayShutdownController({
        close: () => app.close(),
        onStopping: (reason) => app.log.info({ reason }, 'gateway API stopping'),
        onError: (error, reason) => {
            app.log.error({ err: error, reason }, 'gateway API shutdown failed');
            process.exitCode = 1;
        },
    });
    app.addHook('onClose', async () => shutdown.dispose());
    try {
        await app.listen({
            host: config.host,
            port: config.port,
        });
    } catch (error) {
        shutdown.dispose();
        await app.close();
        throw error;
    }
};
