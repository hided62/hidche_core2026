import type * as ChildProcess from 'node:child_process';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { resolveWorkspaceRoot } from '../src/orchestrator/workspaceRoot.js';
import type * as ScenarioCatalog from '../src/scenario/scenarioCatalog.js';
import {
    hasProfileReleaseBuildTasks,
    listScenarioPreviews,
    resolveGitCommitSha,
    supportsProfileReleaseBuild,
} from '../src/scenario/scenarioCatalog.js';

// 실제 git을 그대로 실행하면서 호출만 기록한다.
vi.mock('node:child_process', async (importOriginal) => {
    const actual = await importOriginal<typeof ChildProcess>();
    return { ...actual, spawn: vi.fn(actual.spawn) };
});

// 앞선 테스트가 채운 목록 cache를 쓰지 않도록 모듈을 새로 불러온다.
const loadFreshCatalog = async (): Promise<typeof ScenarioCatalog> => {
    vi.resetModules();
    return import('../src/scenario/scenarioCatalog.js');
};

describe('scenarioCatalog git ref support', () => {
    it('rejects a pinned release whose frontend predates the current build contract', async () => {
        expect(hasProfileReleaseBuildTasks({ tasks: { build: {} } }, { scripts: { build: 'vite build' } })).toBe(false);
        expect(await supportsProfileReleaseBuild('HEAD')).toBe(true);
    });
    it.each([undefined, 'HEAD'])('publishes resolved start years for every scenario (%s)', async (gitRef) => {
        const previews = await listScenarioPreviews({ gitRef });
        expect(previews.every((scenario) => Number.isFinite(scenario.year))).toBe(true);
        expect(previews.find((scenario) => scenario.id === 2020)?.year).toBe(180);
        expect(previews.find((scenario) => scenario.id === 1031)?.year).toBe(192);
        expect(previews.find((scenario) => scenario.id === 915)?.year).toBe(180);
    });

    it('includes the CHE zero-season dawn scenario in the local catalog', async () => {
        const previews = await listScenarioPreviews();

        expect(previews.find((scenario) => scenario.id === 916)).toMatchObject({
            id: 916,
            title: '【공백지】 여명',
            year: 180,
        });
    });

    it('offers the CHE 5 event separately from the original small blank map', async () => {
        const previews = await listScenarioPreviews();
        const base = previews.find((scenario) => scenario.id === 1)!;
        expect(base.title).toBe('【공백지】 소형');
        expect(previews.find((scenario) => scenario.id === 917)).toMatchObject({
            title: '【이벤트】 체 5기 · 개인 전략',
            year: base.year,
            defaultStatTotal: base.defaultStatTotal,
        });
    });

    it('resolves HEAD to a commit hash', async () => {
        const commitSha = await resolveGitCommitSha('HEAD');
        expect(commitSha).toMatch(/^[0-9a-f]{40}$/i);
    });

    it('loads scenario previews from a git ref', async () => {
        const previews = await listScenarioPreviews({ gitRef: 'HEAD' });
        expect(previews.length).toBeGreaterThan(0);
        const ids = previews.map((scenario) => scenario.id);
        const sorted = [...ids].sort((a, b) => a - b);
        expect(ids).toEqual(sorted);
        expect(previews.every((scenario) => scenario.defaultStatTotal > 0)).toBe(true);
        expect(previews.every((scenario) => scenario.fiction === null || Number.isInteger(scenario.fiction))).toBe(
            true
        );
        expect(previews.find((scenario) => scenario.id === 916)).toMatchObject({
            id: 916,
            title: '【공백지】 여명',
            year: 180,
        });
    });

    it('builds the same catalog from a git ref as from files, reading each file once', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sammo-scenario-catalog-'));
        try {
            // 작업 트리에 commit하지 않은 시나리오 수정이 있어도 같은 내용을 비교하도록
            // HEAD의 파일을 임시 폴더에 풀어 기준으로 쓴다.
            const git = {
                cwd: resolveWorkspaceRoot(process.env.GATEWAY_WORKSPACE_ROOT ?? import.meta.dirname),
                env: { ...process.env, GIT_INDEX_FILE: path.join(root, 'index') },
            };
            execFileSync('git', ['read-tree', 'HEAD:resources/scenario'], git);
            execFileSync('git', ['checkout-index', '--all', `--prefix=${root}/resources/scenario/`], git);
            fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), '');
            vi.stubEnv('GATEWAY_WORKSPACE_ROOT', root);
            const expected = await (await loadFreshCatalog()).listScenarioPreviews();
            vi.unstubAllEnvs();

            const catalog = await loadFreshCatalog();
            vi.mocked(spawn).mockClear();
            const previews = await catalog.listScenarioPreviews({ gitRef: 'HEAD' });
            const reads = vi
                .mocked(spawn)
                .mock.calls.map(([, args]) => args)
                .filter((args) => args[0] === 'show')
                .map((args) => args[1]);

            expect(previews).toEqual(expected);
            expect(reads.length).toBeGreaterThan(previews.length);
            expect(reads.filter((file, index) => reads.indexOf(file) !== index)).toEqual([]);
        } finally {
            vi.unstubAllEnvs();
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it('rejects without crashing when git cannot be spawned', async () => {
        const originalPath = process.env.PATH;
        process.env.PATH = '/nonexistent';
        try {
            await expect(resolveGitCommitSha('HEAD')).rejects.toThrow('git ref not found.');
        } finally {
            process.env.PATH = originalPath;
        }
    });
});
