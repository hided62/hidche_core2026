import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
    DEFAULT_FRONTEND_ARTIFACT_KEEP_NEWEST,
    DEFAULT_FRONTEND_ARTIFACT_RETENTION_MS,
    DEFAULT_MANAGED_WORKSPACE_KEEP_NEWEST,
    DEFAULT_MANAGED_WORKSPACE_RETENTION_MS,
    FrontendArtifactManager,
    type BuildRunner,
    type GatewayReleaseOperationRecord,
    type GatewayReleaseRepository,
    type GatewayReleaseStateRecord,
    GitWorkspaceManager,
    playerGuidePages,
    previousPlayerGuidePages,
    originalPlayerGuidePages,
    type ManagedWorkspaceCleanupOptions,
    type ProcessDefinition,
    type ProcessManager,
} from '@sammo-ts/gateway-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveReleaseControllerConfig, type ReleaseControllerConfig } from '../src/config.js';
import { buildGatewayProcessDefinitions, GatewayReleaseController } from '../src/releaseController.js';
import { buildReleaseControllerDefinition, upgradeReleaseController } from '../src/selfUpgrade.js';

const SHA = '1111111111111111111111111111111111111111';
const OLD_SHA = '2222222222222222222222222222222222222222';
const temporaryDirectories: string[] = [];

const createReleaseWorkspace = async (): Promise<string> => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'sammo-release-controller-'));
    temporaryDirectories.push(workspace);
    const gatewayHead = '20260801000000_gateway';
    const gameHead = '20260801000000_game';
    await fs.mkdir(path.join(workspace, 'packages/infra/prisma/gateway-migrations', gatewayHead), {
        recursive: true,
    });
    await fs.mkdir(path.join(workspace, 'packages/infra/prisma/migrations', gameHead), { recursive: true });
    await fs.writeFile(
        path.join(workspace, 'release-manifest.json'),
        JSON.stringify({
            formatVersion: 1,
            controllerProtocol: 1,
            gatewaySchemaHead: gatewayHead,
            gameSchemaHead: gameHead,
            components: ['gateway-api', 'gateway-frontend', 'release-controller'],
        })
    );
    await fs.mkdir(path.join(workspace, 'app', 'gateway-frontend', 'dist', 'assets'), { recursive: true });
    await fs.writeFile(
        path.join(workspace, 'app', 'gateway-frontend', 'dist', 'index.html'),
        '<!doctype html><title>static gateway</title>'
    );
    await fs.writeFile(
        path.join(workspace, 'app', 'gateway-frontend', 'dist', 'assets', 'app-deadbeef.js'),
        'console.log("gateway")'
    );
    return workspace;
};

const operation: GatewayReleaseOperationRecord = {
    id: '11111111-1111-4111-8111-111111111111',
    type: 'DEPLOY',
    status: 'RUNNING',
    sourceMode: 'COMMIT',
    sourceRef: SHA,
    payload: {},
    requestedBy: 'admin',
    attempts: 1,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
};

const state: GatewayReleaseStateRecord = {
    id: 'gateway',
    activeCommitSha: OLD_SHA,
    activeWorkspace: '/srv/sammo/old',
    updatedAt: '2026-08-01T00:00:00.000Z',
};

const config: ReleaseControllerConfig = {
    workspaceRoot: '/srv/sammo/controller',
    worktreeRoot: '/srv/sammo/releases',
    gatewayDatabaseUrl: 'postgresql://integration.invalid/sammo?schema=gateway',
    gatewayDbSchema: 'gateway',
    gatewayApiPort: 15001,
    gatewayFrontendPort: 15000,
    gatewayBasePath: '/gateway',
    pollIntervalMs: 5,
    readinessTimeoutMs: 10,
    postgresPoolMax: 2,
    baseEnv: {
        REDIS_URL: 'redis://integration.invalid:6379/0',
        GATEWAY_BOOTSTRAP_TOKEN: 'bootstrap-secret-value',
    },
};

afterEach(async () => {
    await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true })));
});

const createRepository = (operationToRun = operation) => {
    let next: GatewayReleaseOperationRecord | null = operationToRun;
    const completions: string[] = [];
    const published: Array<{ commitSha: string; workspace: string; previousCommitSha?: string }> = [];
    const errors: string[] = [];
    const logs: Array<{ level: string; phase: string; message: string }> = [];
    const repository: GatewayReleaseRepository = {
        getState: async () => state,
        listOperations: async () => [],
        getOperation: async () => operation,
        listOperationLogs: async () => [],
        appendOperationLog: async (id, input) => {
            logs.push(input);
            return {
                cursor: String(logs.length),
                operationId: id,
                createdAt: '2026-08-01T00:00:00.000Z',
                ...input,
            };
        },
        createOperation: async () => operation,
        claimNextOperation: async () => {
            const claimed = next;
            next = null;
            return claimed;
        },
        renewOperationLease: async () => true,
        pinOperationResolvedCommit: async () => true,
        completeOperation: async (_id, statusValue) => {
            completions.push(statusValue);
            return { ...operation, status: statusValue };
        },
        publishRelease: async (_id, _owner, release) => {
            published.push(release);
            return { ...state, activeCommitSha: release.commitSha, activeWorkspace: release.workspace };
        },
        recordStateError: async (detail) => {
            errors.push(detail);
        },
        cancelOperation: async () => false,
        retryOperation: async () => null,
    };
    return { repository, completions, published, errors, logs };
};

const gatewayNames = ['sammo:gateway-api', 'sammo:gateway-frontend', 'sammo:gateway-orchestrator'];

it('runs Gateway preview from the frontend workspace dependency', () => {
    const definitions = buildGatewayProcessDefinitions('/srv/sammo/release', config);
    const frontend = definitions.find((definition) => definition.name === 'sammo:gateway-frontend');
    expect(frontend?.script).toBe('/srv/sammo/release/app/gateway-frontend/node_modules/vite/bin/vite.js');
    expect(definitions.find((definition) => definition.name === 'sammo:gateway-api')?.env).toHaveProperty(
        'POSTGRES_POOL_MAX',
        '4'
    );
    expect(definitions.find((definition) => definition.name === 'sammo:gateway-orchestrator')?.env).toHaveProperty(
        'POSTGRES_POOL_MAX',
        '2'
    );
});

it('omits the Vite preview process when static artifact serving is selected', () => {
    const definitions = buildGatewayProcessDefinitions('/srv/sammo/release', {
        ...config,
        frontendServeMode: 'static',
    });
    expect(definitions.map((definition) => definition.name)).toEqual([
        'sammo:gateway-api',
        'sammo:gateway-orchestrator',
    ]);
});

it('does not forward release-controller PM2 identity to Gateway processes', () => {
    const definitions = buildGatewayProcessDefinitions('/srv/sammo/release', {
        ...config,
        baseEnv: {
            DATABASE_URL: 'postgresql://integration.invalid/sammo',
            REDIS_URL: 'redis://integration.invalid:6379/0',
            GATEWAY_ROLE: 'orchestrator',
            args: 'daemon',
            name: 'sammo:release-controller',
            pm_id: '3',
            pm_exec_path: '/srv/release-controller.js',
        },
    });

    for (const definition of definitions) {
        expect(definition.env).toMatchObject({ DATABASE_URL: 'postgresql://integration.invalid/sammo' });
        expect(definition.env).not.toHaveProperty('pm_id');
        expect(definition.env).not.toHaveProperty('args');
        expect(definition.env).not.toHaveProperty('pm_exec_path');
        expect(definition.env).not.toHaveProperty('name');
    }
});

it('rejects Gateway definitions before switching processes when Redis connection context is missing', () => {
    expect(() =>
        buildGatewayProcessDefinitions('/srv/sammo/release', {
            ...config,
            baseEnv: {},
        })
    ).toThrow('REDIS_URL is required to start Gateway processes.');
});

describe('GatewayReleaseController', () => {
    it('publishes the built Gateway frontend through the artifact pointer in static mode', async () => {
        const workspace = await createReleaseWorkspace();
        const harness = createRepository();
        const running = new Map<string, string>();
        const artifactRoot = path.join(workspace, 'artifact-volume');
        const requests: string[] = [];
        const releaseRefUpdates: Array<{ expected: string | null; next: string | null }> = [];
        const controller = new GatewayReleaseController(
            harness.repository,
            {
                resolveCommit: async () => SHA,
                prepare: async () => ({ root: workspace, created: true, needsInstall: false }),
                readPersistentReleaseRef: async () => OLD_SHA,
                compareAndSwapPersistentReleaseRef: async (
                    _ref: string,
                    expected: string | null,
                    next: string | null
                ) => {
                    releaseRefUpdates.push({ expected, next });
                },
            } as unknown as GitWorkspaceManager,
            { run: async () => ({ ok: true, exitCode: 0, output: '' }) },
            {
                list: async () => [...running].map(([name, cwd]) => ({ name, cwd, status: 'online', restartCount: 0 })),
                start: async (definition) => {
                    running.set(definition.name, definition.cwd);
                },
                stop: async () => {},
                delete: async (name) => {
                    running.delete(name);
                },
            },
            {
                ...config,
                frontendServeMode: 'static',
                frontendArtifactRoot: artifactRoot,
                frontendReadinessOrigin: 'http://caddy',
                activeReleaseGitRef: 'refs/sammo/active-gateway',
            },
            () => new Date('2026-08-01T00:00:00.000Z'),
            async (input) => {
                requests.push(String(input));
                return new Response('', { status: 200 });
            }
        );

        await controller.runOnce();

        expect([...running.keys()].sort()).toEqual(['sammo:gateway-api', 'sammo:gateway-orchestrator']);
        expect(await fs.readFile(path.join(artifactRoot, 'gateway', 'current', 'index.html'), 'utf8')).toContain(
            'static gateway'
        );
        expect(requests).toContain('http://caddy/gateway/');
        expect(releaseRefUpdates).toEqual([{ expected: OLD_SHA, next: SHA }]);
        expect(harness.completions).toEqual(['SUCCEEDED']);
    });

    it('protects active, rollback, and running-process worktrees while delegating bounded cleanup', async () => {
        const active = '/srv/sammo/releases/active';
        const previous = '/srv/sammo/releases/previous';
        const controllerWorkspace = '/srv/sammo/releases/controller';
        const stale = '/srv/sammo/releases/stale';
        const managedPaths = [active, previous, controllerWorkspace, stale];
        const cleanupCalls: ManagedWorkspaceCleanupOptions[] = [];
        const harness = createRepository();
        const workspaceManager = {
            listManagedWorkspaces: async () =>
                managedPaths.map((root) => ({
                    root,
                    commitSha: SHA,
                    lastUsedAt: new Date('2025-01-01T00:00:00.000Z'),
                })),
            cleanup: async (options: ManagedWorkspaceCleanupOptions) => {
                cleanupCalls.push(options);
                const protectedPaths = new Set(options.protectedPaths);
                return {
                    removed: managedPaths.filter((workspace) => !protectedPaths.has(workspace)),
                    skipped: managedPaths.filter((workspace) => protectedPaths.has(workspace)),
                };
            },
        } as unknown as GitWorkspaceManager;
        const controller = new GatewayReleaseController(
            {
                ...harness.repository,
                getState: async () => ({
                    ...state,
                    activeWorkspace: active,
                    previousCommitSha: SHA,
                    previousWorkspace: previous,
                }),
            },
            workspaceManager,
            { run: async () => ({ ok: true, exitCode: 0, output: '' }) },
            {
                list: async () => [
                    {
                        name: 'sammo:release-controller',
                        status: 'online',
                        cwd: `${controllerWorkspace}/app/release-controller`,
                    },
                    { name: 'old-build', status: 'stopped', cwd: `${stale}/app/gateway-api` },
                ],
                start: async () => {},
                stop: async () => {},
                delete: async () => {},
            },
            config
        );

        await expect(controller.cleanupStaleWorkspaces()).resolves.toEqual({
            removed: [stale],
            skipped: [active, previous, controllerWorkspace],
        });
        expect(cleanupCalls[0]).toMatchObject({
            retentionMs: DEFAULT_MANAGED_WORKSPACE_RETENTION_MS,
            keepNewest: DEFAULT_MANAGED_WORKSPACE_KEEP_NEWEST,
        });
    });

    it('protects a running worktree when PM2 reports its path through another symlink', async () => {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sammo-release-symlink-'));
        try {
            const target = path.join(root, 'target');
            const link = path.join(root, 'releases');
            for (const name of ['controller', 'stale']) await fs.mkdir(path.join(target, name), { recursive: true });
            await fs.symlink(target, link, 'dir');
            const managedPaths = [path.join(link, 'controller'), path.join(link, 'stale')];
            const cleanupCalls: ManagedWorkspaceCleanupOptions[] = [];
            const harness = createRepository();
            const controller = new GatewayReleaseController(
                harness.repository,
                {
                    listManagedWorkspaces: async () =>
                        managedPaths.map((managed) => ({ root: managed, commitSha: SHA, lastUsedAt: new Date(0) })),
                    cleanup: async (options: ManagedWorkspaceCleanupOptions) => {
                        cleanupCalls.push(options);
                        return { removed: [], skipped: [] };
                    },
                } as unknown as GitWorkspaceManager,
                { run: async () => ({ ok: true, exitCode: 0, output: '' }) },
                {
                    list: async () => [
                        {
                            name: 'sammo:release-controller',
                            status: 'online',
                            cwd: path.join(await fs.realpath(target), 'controller/app/release-controller'),
                        },
                    ],
                    start: async () => {},
                    stop: async () => {},
                    delete: async () => {},
                },
                config
            );

            await controller.cleanupStaleWorkspaces();

            expect(cleanupCalls[0]?.protectedPaths).toContain(managedPaths[0]);
            expect(cleanupCalls[0]?.protectedPaths).not.toContain(managedPaths[1]);
        } finally {
            await fs.rm(root, { recursive: true, force: true });
        }
    });

    it('cleans expired unreferenced Gateway frontend releases with the managed daily policy', async () => {
        const workspace = await createReleaseWorkspace();
        const artifactRoot = path.join(workspace, 'artifact-cleanup-volume');
        const sourceRoot = path.join(workspace, 'gateway-cleanup-dist');
        await fs.mkdir(sourceRoot, { recursive: true });
        const manager = new FrontendArtifactManager(artifactRoot);
        const stage = async (marker: string, commitSha: string) => {
            await fs.writeFile(path.join(sourceRoot, 'index.html'), `<div>${marker}</div>`);
            return manager.stage({ frontendKey: 'gateway', sourceRoot, commitSha });
        };
        const active = await stage('active', OLD_SHA);
        await manager.activate('gateway', active.releaseId);
        const cacheOne = await stage('cache-one', '3'.repeat(40));
        const cacheTwo = await stage('cache-two', '4'.repeat(40));
        const stale = await stage('stale', '5'.repeat(40));
        const now = new Date('2026-08-23T00:00:00.000Z');
        const old = new Date(now.getTime() - 72 * 60 * 60 * 1_000);
        for (const artifact of [active, cacheOne, cacheTwo, stale]) {
            await fs.utimes(artifact.releasePath, old, old);
        }
        await fs.utimes(cacheTwo.releasePath, new Date(old.getTime() + 2_000), new Date(old.getTime() + 2_000));
        await fs.utimes(cacheOne.releasePath, new Date(old.getTime() + 1_000), new Date(old.getTime() + 1_000));
        const harness = createRepository();
        const controller = new GatewayReleaseController(
            harness.repository,
            {
                listManagedWorkspaces: async () => [],
                cleanup: async () => ({ removed: [], skipped: [] }),
            } as unknown as GitWorkspaceManager,
            { run: async () => ({ ok: true, exitCode: 0, output: '' }) },
            {
                list: async () => [],
                start: async () => {},
                stop: async () => {},
                delete: async () => {},
            },
            {
                ...config,
                frontendServeMode: 'static',
                frontendArtifactRoot: artifactRoot,
            },
            () => now
        );

        const result = await controller.cleanupStaleResources();

        expect(result.workspaces).toEqual({ removed: [], skipped: [] });
        expect(result.artifacts.removed).toEqual([stale.releasePath]);
        expect(result.artifacts.retained).toEqual(
            expect.arrayContaining([active.releasePath, cacheOne.releasePath, cacheTwo.releasePath])
        );
        expect(DEFAULT_FRONTEND_ARTIFACT_RETENTION_MS).toBe(24 * 60 * 60 * 1_000);
        expect(DEFAULT_FRONTEND_ARTIFACT_KEEP_NEWEST).toBe(2);
    });

    it('builds, migrates, switches all gateway roles, verifies readiness, and publishes atomically', async () => {
        const workspace = await createReleaseWorkspace();
        const harness = createRepository();
        const commandGroups: string[][] = [];
        const running = new Map(gatewayNames.map((name) => [name, '/srv/sammo/old']));
        const processManager: ProcessManager = {
            list: async () =>
                [...running].map(([name, cwd]) => ({ name, cwd, status: 'online', script: path.join(cwd, 'dist.js') })),
            start: async (definition) => {
                running.set(definition.name, definition.cwd);
            },
            stop: async () => {},
            delete: async (name) => {
                running.delete(name);
            },
        };
        const buildRunner: BuildRunner = {
            run: async (commands) => {
                commandGroups.push(commands.map((command) => command.args.join(' ')));
                return { ok: true, exitCode: 0, output: '' };
            },
        };
        const workspaceManager = {
            resolveCommit: async () => SHA,
            prepare: async () => ({ root: workspace, created: true, needsInstall: true }),
        } as unknown as GitWorkspaceManager;
        const controller = new GatewayReleaseController(
            harness.repository,
            workspaceManager,
            buildRunner,
            processManager,
            config,
            () => new Date('2026-08-01T00:00:00.000Z'),
            async () => new Response('', { status: 200 })
        );

        await controller.runOnce();

        expect(commandGroups).toHaveLength(2);
        expect(commandGroups[0]?.[0]).toBe('install --frozen-lockfile');
        expect(commandGroups[0]?.[1]).toContain('turbo run build');
        expect(commandGroups[0]?.[1]).toContain('--cache-dir=/srv/sammo/controller/.turbo/release-cache');
        expect(commandGroups[0]?.[1]).toContain('--filter=@sammo-ts/gateway-api');
        expect(commandGroups[0]?.[1]).not.toContain('--filter=@sammo-ts/gateway-frontend');
        expect(commandGroups[0]?.[2]).toContain('turbo run build:release');
        expect(commandGroups[0]?.[2]).toContain('--filter=@sammo-ts/gateway-frontend');
        expect(commandGroups[0]?.[2]).toContain('--concurrency=1');
        expect(commandGroups[1]).toEqual(['--filter @sammo-ts/infra prisma:migrate:deploy:gateway']);
        expect([...running.keys()].sort()).toEqual([...gatewayNames].sort());
        expect(harness.published).toEqual([
            { commitSha: SHA, workspace, previousCommitSha: OLD_SHA, previousWorkspace: '/srv/sammo/old' },
        ]);
        expect(harness.completions).toEqual(['SUCCEEDED']);
        expect(harness.logs.map((entry) => entry.phase)).toEqual(
            expect.arrayContaining([
                'claim',
                'resolve',
                'workspace',
                'build',
                'migration',
                'switch',
                'readiness',
                'publish',
            ])
        );
    });

    it('runs release builds remotely while keeping Gateway migration on the runtime runner', async () => {
        const workspace = await createReleaseWorkspace();
        const tokenFile = path.join(workspace, 'builder-token.fixture');
        await fs.writeFile(tokenFile, 't'.repeat(64), { mode: 0o600 });
        const harness = createRepository();
        const localCommandGroups: string[][] = [];
        const remoteRequests: Array<{ commands: Array<{ args: string[] }> }> = [];
        const running = new Map(gatewayNames.map((name) => [name, '/srv/sammo/old']));
        const localRunner: BuildRunner = {
            run: async (commands) => {
                localCommandGroups.push(commands.map((command) => command.args.join(' ')));
                return { ok: true, exitCode: 0, output: '' };
            },
        };
        const controller = new GatewayReleaseController(
            harness.repository,
            {
                resolveCommit: async () => SHA,
                prepare: async () => ({ root: workspace, created: true, needsInstall: true }),
            } as unknown as GitWorkspaceManager,
            localRunner,
            {
                list: async () =>
                    [...running].map(([name, cwd]) => ({
                        name,
                        cwd,
                        status: 'online',
                        restartCount: 0,
                        script: path.join(cwd, 'dist.js'),
                    })),
                start: async (definition) => {
                    running.set(definition.name, definition.cwd);
                },
                stop: async () => {},
                delete: async (name) => {
                    running.delete(name);
                },
            },
            {
                ...config,
                releaseBuilderUrl: 'http://builder:15100',
                baseEnv: { ...config.baseEnv, RELEASE_BUILDER_TOKEN_FILE: tokenFile },
            },
            () => new Date('2026-08-01T00:00:00.000Z'),
            async (input, init) => {
                if (String(input) === 'http://builder:15100/v1/builds') {
                    expect(new Headers(init?.headers).get('x-release-builder-token')).toBe('t'.repeat(64));
                    remoteRequests.push(JSON.parse(String(init?.body)) as { commands: Array<{ args: string[] }> });
                    return new Response(`${JSON.stringify({ result: { ok: true, exitCode: 0, output: '' } })}\n`, {
                        status: 200,
                        headers: { 'content-type': 'application/x-ndjson' },
                    });
                }
                return new Response('', { status: 200 });
            }
        );

        await controller.runOnce();

        expect(remoteRequests).toHaveLength(1);
        expect(remoteRequests[0]?.commands.map((command) => command.args.join(' '))).toEqual(
            expect.arrayContaining([
                expect.stringContaining('install --frozen-lockfile'),
                expect.stringContaining('turbo run build'),
                expect.stringContaining('turbo run build:release'),
            ])
        );
        expect(localCommandGroups).toEqual([['--filter @sammo-ts/infra prisma:migrate:deploy:gateway']]);
        expect(harness.completions).toEqual(['SUCCEEDED']);
    });

    it('restores the previous gateway processes when the new process set cannot start', async () => {
        const workspace = await createReleaseWorkspace();
        const harness = createRepository();
        const started: ProcessDefinition[] = [];
        const running = new Map(gatewayNames.map((name) => [name, '/srv/sammo/old']));
        const processManager: ProcessManager = {
            list: async () => [...running].map(([name, cwd]) => ({ name, cwd, status: 'online' })),
            start: async (definition) => {
                if (definition.cwd.startsWith(workspace) && definition.name === 'sammo:gateway-api') {
                    throw new Error('new gateway failed');
                }
                started.push(definition);
                running.set(definition.name, definition.cwd);
            },
            stop: async () => {},
            delete: async (name) => {
                running.delete(name);
            },
        };
        const workspaceManager = {
            resolveCommit: async () => SHA,
            prepare: async () => ({ root: workspace, created: true, needsInstall: false }),
        } as unknown as GitWorkspaceManager;
        const controller = new GatewayReleaseController(
            harness.repository,
            workspaceManager,
            { run: async () => ({ ok: true, exitCode: 0, output: '' }) },
            processManager,
            config,
            () => new Date('2026-08-01T00:00:00.000Z'),
            async () => new Response('', { status: 200 })
        );

        await controller.runOnce();

        expect(started.filter((definition) => definition.cwd.startsWith('/srv/sammo/old'))).toHaveLength(3);
        expect(harness.published).toEqual([]);
        expect(harness.completions).toEqual(['FAILED']);
        expect(harness.errors.at(-1)).toContain('new gateway failed');
    });

    it('redacts configured credentials and URI passwords from persisted build output', async () => {
        const workspace = await createReleaseWorkspace();
        const harness = createRepository();
        const processManager: ProcessManager = {
            list: async () => gatewayNames.map((name) => ({ name, status: 'online', restartCount: 0 })),
            start: async () => {},
            stop: async () => {},
            delete: async () => {},
        };
        const buildRunner: BuildRunner = {
            run: async (_commands, onProgress) => {
                await onProgress?.({
                    type: 'OUTPUT',
                    stream: 'stdout',
                    message: 'bootstrap-secret-value postgresql://operator:visible-password@db.invalid/sammo',
                });
                return { ok: true, exitCode: 0, output: '' };
            },
        };
        const controller = new GatewayReleaseController(
            harness.repository,
            {
                resolveCommit: async () => SHA,
                prepare: async () => ({ root: workspace, created: true, needsInstall: false }),
            } as unknown as GitWorkspaceManager,
            buildRunner,
            processManager,
            config,
            () => new Date('2026-08-01T00:00:00.000Z'),
            async () => new Response('', { status: 200 })
        );

        await controller.runOnce();

        const persisted = harness.logs.map((entry) => entry.message).join('\n');
        expect(persisted).not.toContain('bootstrap-secret-value');
        expect(persisted).not.toContain('visible-password');
        expect(persisted).toContain('[REDACTED]');
    });
});

describe('resolveReleaseControllerConfig', () => {
    it('applies the configured gateway schema to the controller database URL', () => {
        const resolved = resolveReleaseControllerConfig({
            GATEWAY_DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/sammo?schema=wrong',
            REDIS_URL: 'redis://127.0.0.1:6379/0',
            GATEWAY_DB_SCHEMA: 'gateway_release',
            RELEASE_CONTROLLER_WORKSPACE_ROOT: '/srv/sammo/controller',
        });

        expect(new URL(resolved.gatewayDatabaseUrl).searchParams.get('schema')).toBe('gateway_release');
        expect(resolved.postgresPoolMax).toBe(2);
    });

    it('applies a dedicated release-controller pool budget', () => {
        const resolved = resolveReleaseControllerConfig({
            GATEWAY_DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/sammo',
            REDIS_URL: 'redis://127.0.0.1:6379/0',
            RELEASE_CONTROLLER_POSTGRES_POOL_MAX: '3',
        });

        expect(resolved.postgresPoolMax).toBe(3);
    });

    it('removes PM2 metadata from the inherited controller environment', () => {
        const resolved = resolveReleaseControllerConfig({
            GATEWAY_DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/sammo',
            REDIS_URL: 'redis://127.0.0.1:6379/0',
            RELEASE_CONTROLLER_WORKSPACE_ROOT: '/srv/sammo/controller',
            args: 'daemon',
            pm_id: '3',
            name: 'sammo:release-controller',
            axm_monitor: '{}',
        });

        expect(resolved.baseEnv).toMatchObject({
            GATEWAY_DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/sammo',
            REDIS_URL: 'redis://127.0.0.1:6379/0',
            RELEASE_CONTROLLER_WORKSPACE_ROOT: '/srv/sammo/controller',
        });
        expect(resolved.baseEnv).not.toHaveProperty('pm_id');
        expect(resolved.baseEnv).not.toHaveProperty('args');
        expect(resolved.baseEnv).not.toHaveProperty('name');
        expect(resolved.baseEnv).not.toHaveProperty('axm_monitor');
    });

    it('rejects a controller environment that cannot start Redis-backed Gateway processes', () => {
        expect(() =>
            resolveReleaseControllerConfig({
                GATEWAY_DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/sammo',
                RELEASE_CONTROLLER_WORKSPACE_ROOT: '/srv/sammo/controller',
            })
        ).toThrow('REDIS_URL is required.');
    });
});

describe('upgradeReleaseController', () => {
    it('does not forward the old controller PM2 identity to its replacement', () => {
        const definition = buildReleaseControllerDefinition('/srv/sammo/release', {
            ...config,
            baseEnv: {
                DATABASE_URL: 'postgresql://integration.invalid/sammo',
                name: 'sammo:release-controller',
                pm_id: '3',
                pm_exec_path: '/srv/old-controller.js',
            },
        });

        expect(definition.env).toMatchObject({ DATABASE_URL: 'postgresql://integration.invalid/sammo' });
        expect(definition.env).toHaveProperty('RELEASE_CONTROLLER_WORKSPACE_ROOT', config.workspaceRoot);
        expect(definition.env).toHaveProperty('POSTGRES_POOL_MAX', '2');
        expect(definition.env).not.toHaveProperty('pm_id');
        expect(definition.env).not.toHaveProperty('pm_exec_path');
        expect(definition.env).not.toHaveProperty('name');
    });

    it('switches the controller daemon from a separately invoked CLI process', async () => {
        const workspace = await createReleaseWorkspace();
        const running = new Map([['sammo:release-controller', '/srv/sammo/old/app/release-controller']]);
        const starts: ProcessDefinition[] = [];
        const processManager: ProcessManager = {
            list: async () => [...running].map(([name, cwd]) => ({ name, cwd, status: 'online' })),
            start: async (definition) => {
                starts.push(definition);
                running.set(definition.name, definition.cwd);
            },
            stop: async () => {},
            delete: async (name) => {
                running.delete(name);
            },
        };
        const workspaceManager = {
            resolveCommit: async () => SHA,
            prepare: async () => ({ root: workspace, created: true, needsInstall: true }),
        } as unknown as GitWorkspaceManager;
        const commandGroups: string[][] = [];

        await expect(
            upgradeReleaseController({
                sourceMode: 'COMMIT',
                sourceRef: SHA,
                workspaceManager,
                buildRunner: {
                    run: async (commands) => {
                        commandGroups.push(commands.map((command) => command.args.join(' ')));
                        return { ok: true, exitCode: 0, output: '' };
                    },
                },
                processManager,
                config,
                readinessTimeoutMs: 10,
            })
        ).resolves.toEqual({ commitSha: SHA, workspace });

        expect(commandGroups).toHaveLength(2);
        expect(commandGroups[0]?.at(-1)).toContain('turbo run build --filter=@sammo-ts/release-controller');
        expect(starts.at(-1)).toMatchObject({
            name: 'sammo:release-controller',
            cwd: path.join(workspace, 'app', 'release-controller'),
        });
        expect(starts.at(-1)?.args).toBeUndefined();
    });

    it('restores the old controller definition when the new daemon cannot start', async () => {
        const workspace = await createReleaseWorkspace();
        const starts: ProcessDefinition[] = [];
        const running = new Map([['sammo:release-controller', '/srv/sammo/old/app/release-controller']]);
        const processManager: ProcessManager = {
            list: async () => [...running].map(([name, cwd]) => ({ name, cwd, status: 'online' })),
            start: async (definition) => {
                if (definition.cwd.startsWith(workspace)) throw new Error('new controller failed');
                starts.push(definition);
                running.set(definition.name, definition.cwd);
            },
            stop: async () => {},
            delete: async (name) => {
                running.delete(name);
            },
        };
        const workspaceManager = {
            resolveCommit: async () => SHA,
            prepare: async () => ({ root: workspace, created: true, needsInstall: false }),
        } as unknown as GitWorkspaceManager;

        await expect(
            upgradeReleaseController({
                sourceMode: 'COMMIT',
                sourceRef: SHA,
                workspaceManager,
                buildRunner: { run: async () => ({ ok: true, exitCode: 0, output: '' }) },
                processManager,
                config,
                readinessTimeoutMs: 10,
            })
        ).rejects.toThrow('new controller failed');
        expect(starts.at(-1)?.cwd).toBe('/srv/sammo/old/app/release-controller');
    });
});

const guideTarget = { target: 'PLAYER_DOCS' };
const guideOperation: GatewayReleaseOperationRecord = { ...operation, payload: guideTarget };

const makeGuide = async (root: string, pages: readonly string[] = playerGuidePages) => {
    const source = path.join(root, 'app/gateway-frontend/.player-docs/dist');
    const manifestFile = path.join(root, 'release-manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    await fs.writeFile(
        manifestFile,
        JSON.stringify({ ...manifest, controllerProtocol: 3, components: [...manifest.components, 'player-docs'] })
    );
    await fs.mkdir(path.join(source, 'assets/chunks'), { recursive: true });
    const html = `<meta http-equiv="Content-Security-Policy" content="script-src 'self';"><script src="/docs/assets/app.12345678.js"></script>`;
    await fs.writeFile(path.join(source, '404.html'), html);
    await fs.writeFile(path.join(source, 'vp-icons.css'), '');
    await fs.writeFile(path.join(source, 'assets/app.12345678.js'), '// guide');
    await fs.writeFile(path.join(source, 'assets/chunks/@localSearchIndexroot.12345678.js'), '// search');
    const map: Record<string, string> = {};
    for (const page of pages) {
        const name = `${page}.md`;
        map[name] = '12345678';
        await fs.writeFile(path.join(source, `${page}.html`), html + page);
        for (const suffix of ['.js', '.lean.js'])
            await fs.writeFile(path.join(source, `assets/${name}.12345678${suffix}`), '// test');
    }
    await fs.writeFile(path.join(source, 'hashmap.json'), JSON.stringify(map));
    return source;
};

const createGuideHarness = async (
    payload: GatewayReleaseOperationRecord = guideOperation,
    pages: readonly string[] = playerGuidePages
) => {
    const root = await createReleaseWorkspace();
    const source = await makeGuide(root, pages);
    const artifactRoot = path.join(root, 'volume');
    const manager = new FrontendArtifactManager(artifactRoot);
    const repository = createRepository(payload);
    const requests: string[] = [];
    const commands: string[] = [];
    const running = new Map<string, string>();
    const list = vi.fn(async () =>
        [...running].map(([name, cwd]) => ({ name, cwd, status: 'online', restartCount: 0 }))
    );
    const start = vi.fn(async (definition: ProcessDefinition) => {
        running.set(definition.name, definition.cwd);
    });
    const stop = vi.fn(async () => {});
    const remove = vi.fn(async (name: string) => {
        running.delete(name);
    });
    const workspace = new GitWorkspaceManager({ repoRoot: root, worktreeRoot: root });
    vi.spyOn(workspace, 'resolveCommit').mockResolvedValue(SHA);
    vi.spyOn(workspace, 'prepare').mockResolvedValue({ root, created: true, needsInstall: false });
    const run: BuildRunner['run'] = async (entries) => {
        commands.push(...entries.map((entry) => entry.args.join(' ')));
        return { ok: true, exitCode: 0, output: '' };
    };
    const options = { badResponse: false, buildFails: false };
    const controller = new GatewayReleaseController(
        repository.repository,
        workspace,
        {
            run: async (entries) =>
                options.buildFails ? { ok: false, exitCode: 1, output: 'bootstrap-secret-value' } : run(entries),
        },
        { list, start, stop, delete: remove },
        { ...config, frontendServeMode: 'static', frontendArtifactRoot: artifactRoot, readinessTimeoutMs: 1000 },
        () => new Date(),
        async (input) => {
            const url = new URL(String(input));
            requests.push(url.pathname);
            if (!url.pathname.startsWith('/docs/')) return new Response('ok');
            if (url.pathname === '/docs/admin-console') return new Response(null, { status: 404 });
            if (options.badResponse) return new Response('stale');
            const page = url.pathname.slice(6);
            return new Response(
                await fs.readFile(
                    path.join(
                        artifactRoot,
                        'docs/current',
                        !page ? 'index.html' : page === 'time-and-turns' ? 'time-and-turns.html' : page
                    ),
                    'utf8'
                )
            );
        }
    );
    return {
        root,
        source,
        manager,
        controller,
        repository,
        requests,
        commands,
        workspace,
        list,
        start,
        stop,
        remove,
        options,
    };
};

describe('player guide publication', () => {
    it('rejects incomplete expansions and mismatched page maps', async () => {
        for (const missing of ['faq.html', 'npc-policy.html', 'scenarios.html', 'time-and-turns.html', 'map-entry']) {
            const h = await createGuideHarness();
            if (missing === 'map-entry') {
                const target = path.join(h.source, 'hashmap.json');
                const map = JSON.parse(await fs.readFile(target, 'utf8'));
                delete map['scenarios.md'];
                await fs.writeFile(target, JSON.stringify(map));
            } else {
                await fs.unlink(path.join(h.source, missing));
            }
            await h.controller.runOnce();
            expect(h.repository.completions).toEqual(['FAILED']);
            expect(await h.manager.readCurrentReleaseId('docs')).toBeNull();
        }
    });
    it('keeps the published sets intact and rejects an additional non-player page', async () => {
        expect(originalPlayerGuidePages).toHaveLength(11);
        expect(previousPlayerGuidePages).toHaveLength(22);
        expect([...playerGuidePages].sort()).toEqual([...previousPlayerGuidePages, 'faq', 'npc-policy'].sort());
        const h = await createGuideHarness(guideOperation, [...playerGuidePages, 'admin-console']);
        await h.controller.runOnce();
        expect(h.repository.completions).toEqual(['FAILED']);
        expect(await h.manager.readCurrentReleaseId('docs')).toBeNull();
    });
    it('only builds docs and leaves Gateway, processes and migrations untouched', async () => {
        const h = await createGuideHarness();
        await h.controller.runOnce();
        expect(h.repository.completions).toEqual(['SUCCEEDED']);
        expect(h.commands).toEqual(['docs:build:player']);
        expect(h.repository.published).toEqual([]);
        expect(h.list).not.toHaveBeenCalled();
        expect(h.start).not.toHaveBeenCalled();
        expect(h.stop).not.toHaveBeenCalled();
        expect(h.remove).not.toHaveBeenCalled();
        expect(h.requests).toContain('/docs/time-and-turns');
        expect(await h.manager.readCurrentReleaseId('docs')).toMatch(new RegExp(`^${SHA}-`));
        expect(await h.manager.readCurrentReleaseId('gateway')).toBeNull();
    });
    it.each([true, false])('honors combined Gateway deployment choice: %s', async (include) => {
        const h = await createGuideHarness({
            ...operation,
            sourceMode: 'COMMIT',
            sourceRef: SHA,
            payload: include ? { includePlayerDocs: true } : {},
        });
        await h.controller.runOnce();
        expect(h.repository.completions).toEqual(['SUCCEEDED']);
        expect(h.repository.published).toHaveLength(1);
        expect(h.commands.includes('docs:build:player')).toBe(include);
        expect(h.commands.some((command) => command.includes('prisma:migrate'))).toBe(true);
        expect(Boolean(await h.manager.readCurrentReleaseId('docs'))).toBe(include);
        expect(await h.manager.readCurrentReleaseId('gateway')).toBeTruthy();
    });
    it('retains both previous pointers when readiness returns stale HTML', async () => {
        const h = await createGuideHarness();
        const first = await h.manager.stageAndActivate({
            frontendKey: 'docs',
            sourceRoot: h.source,
            commitSha: '3'.repeat(40),
        });
        const second = await h.manager.stageAndActivate({
            frontendKey: 'docs',
            sourceRoot: h.source,
            commitSha: OLD_SHA,
        });
        h.options.badResponse = true;
        await h.controller.runOnce();
        expect(h.repository.completions).toEqual(['FAILED']);
        expect(h.repository.errors).toEqual([]);
        expect(await h.manager.readCurrentReleaseId('docs')).toBe(second.releaseId);
        expect(await h.manager.readPreviousReleaseId('docs')).toBe(first.releaseId);
    });
    it('rejects private pages and does not touch running services on a bad combined build', async () => {
        const h = await createGuideHarness({
            ...operation,
            sourceMode: 'COMMIT',
            sourceRef: SHA,
            payload: { includePlayerDocs: true },
        });
        await fs.writeFile(path.join(h.source, 'admin-console.html'), 'private');
        await h.controller.runOnce();
        expect(h.repository.completions).toEqual(['FAILED']);
        expect(h.commands.some((command) => command.includes('prisma:migrate'))).toBe(false);
        expect(h.list).not.toHaveBeenCalled();
        expect(await h.manager.readCurrentReleaseId('docs')).toBeNull();
    });
    it('keeps an existing guide after a builder error and redacts the reason', async () => {
        const h = await createGuideHarness();
        const active = await h.manager.stageAndActivate({
            frontendKey: 'docs',
            sourceRoot: h.source,
            commitSha: OLD_SHA,
        });
        h.options.buildFails = true;
        await h.controller.runOnce();
        expect(h.repository.completions).toEqual(['FAILED']);
        expect(await h.manager.readCurrentReleaseId('docs')).toBe(active.releaseId);
        expect(JSON.stringify(h.repository.logs)).not.toContain('bootstrap-secret-value');
    });
    it.each(['ok', 'previous-edition', 'original-edition', 'tampered', 'stale'])(
        'rolls back only intact matching artifacts without Git or a rebuild: %s',
        async (mode) => {
            const payload: GatewayReleaseOperationRecord['payload'] = { ...guideTarget };
            const pages =
                mode === 'original-edition'
                    ? originalPlayerGuidePages
                    : mode === 'previous-edition'
                      ? previousPlayerGuidePages
                      : playerGuidePages;
            const legacy = pages !== playerGuidePages;
            const h = await createGuideHarness({ ...operation, type: 'ROLLBACK', sourceRef: OLD_SHA, payload }, pages);
            const previous = await h.manager.stageAndActivate({
                frontendKey: 'docs',
                sourceRoot: h.source,
                commitSha: OLD_SHA,
            });
            if (legacy) await makeGuide(h.root);
            const current = await h.manager.stageAndActivate({
                frontendKey: 'docs',
                sourceRoot: h.source,
                commitSha: SHA,
            });
            payload.expectedCurrent = mode === 'stale' ? previous.releaseId : current.releaseId;
            payload.releaseId = previous.releaseId;
            if (mode === 'tampered') await fs.writeFile(path.join(previous.releasePath, 'index.html'), 'modified');
            await h.controller.runOnce();
            const success = mode === 'ok' || legacy;
            expect(h.repository.completions).toEqual([success ? 'SUCCEEDED' : 'FAILED']);
            expect(await h.manager.readCurrentReleaseId('docs')).toBe(success ? previous.releaseId : current.releaseId);
            expect(h.commands).toEqual([]);
            expect(h.workspace.prepare).not.toHaveBeenCalled();
            expect(h.workspace.resolveCommit).not.toHaveBeenCalled();
            expect(h.repository.published).toEqual([]);
        }
    );
});
