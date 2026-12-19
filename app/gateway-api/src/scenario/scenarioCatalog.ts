import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { composeScenarioResource } from '@sammo-ts/game-engine/scenario/scenarioComposition.js';
import { loadScenarioDefinitionById } from '@sammo-ts/game-engine/scenario/scenarioLoader.js';
import {
    resolveScenarioStartYear,
    parseScenarioDefaults,
    parseScenarioDefinition,
    type ScenarioDefaults,
} from '@sammo-ts/logic';
import { resolveWorkspaceRoot } from '../orchestrator/workspaceRoot.js';

export interface ScenarioNationPreview {
    id: number;
    name: string;
    color: string;
    cities: string[];
    generals: number;
    generalsEx: number;
    generalsNeutral: number;
}

export interface ScenarioPreview {
    id: number;
    title: string;
    year: number | null;
    defaultStatTotal: number;
    fiction: number | null;
    npcCount: number;
    npcExCount: number;
    npcNeutralCount: number;
    nations: ScenarioNationPreview[];
}

const SCENARIO_FILE_PATTERN = /^scenario_(\d+)\.json$/i;
const CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_CACHE_KEY = 'local';
const GIT_REF_PATTERN = /^[0-9A-Za-z._/-]+$/;
const SCENARIO_ROOT = path.join('resources', 'scenario');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = resolveWorkspaceRoot(process.env.GATEWAY_WORKSPACE_ROOT ?? __dirname);
const SCENARIO_RESOURCE_ROOT = path.resolve(REPO_ROOT, SCENARIO_ROOT);

const previewCache = new Map<string, { loadedAt: number; data: ScenarioPreview[] }>();
const defaultsCache = new Map<string, ScenarioDefaults>();

const resolveScenarioRoot = (): string => SCENARIO_RESOURCE_ROOT;

const runGit = (args: string[]): Promise<{ ok: boolean; output: string }> =>
    new Promise((resolve) => {
        const child = spawn('git', args, {
            cwd: REPO_ROOT,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        child.stdout.on('data', (chunk) => {
            output += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
            output += chunk.toString();
        });
        child.on('error', (error) => {
            resolve({ ok: false, output: `${output}${error.message}` });
        });
        child.on('close', (code) => {
            resolve({ ok: code === 0, output });
        });
    });

const normalizeGitRef = (value?: string | null): string | null => {
    if (!value) {
        return null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }
    if (trimmed.startsWith('-') || trimmed.includes('..') || !GIT_REF_PATTERN.test(trimmed)) {
        return null;
    }
    return trimmed;
};

export const resolveGitCommitSha = async (gitRef: string): Promise<string> => {
    const normalized = normalizeGitRef(gitRef);
    if (!normalized) {
        throw new Error('git ref is invalid.');
    }
    const resolveCommit = async (): Promise<{ ok: boolean; output: string }> =>
        runGit(['rev-parse', '--verify', `${normalized}^{commit}`]);
    let result = await resolveCommit();
    if (!result.ok) {
        await runGit(['fetch', '--all', '--tags']);
        result = await resolveCommit();
    }
    if (!result.ok) {
        throw new Error('git ref not found.');
    }
    const commit = result.output.trim().split('\n')[0];
    if (!commit) {
        throw new Error('git ref did not resolve to a commit.');
    }
    return commit;
};

export const resolveGitBranchCommitSha = async (branch: string): Promise<string> => {
    const normalized = normalizeGitRef(branch);
    if (!normalized) {
        throw new Error('git branch is invalid.');
    }
    await runGit(['fetch', '--all', '--prune']);
    for (const candidate of [`refs/remotes/origin/${normalized}`, `refs/heads/${normalized}`]) {
        const result = await runGit(['rev-parse', '--verify', `${candidate}^{commit}`]);
        const commit = result.output.trim().split('\n')[0];
        if (result.ok && /^[0-9a-f]{40}$/i.test(commit)) {
            return commit;
        }
    }
    throw new Error('git branch not found.');
};

const readGitFile = async (commitSha: string, relativePath: string): Promise<string> => {
    const result = await runGit(['show', `${commitSha}:${relativePath}`]);
    if (!result.ok) {
        throw new Error(`Failed to read ${relativePath} from ${commitSha}.`);
    }
    return result.output;
};

const readGitJson = async (commitSha: string, relativePath: string): Promise<unknown> => {
    const raw = await readGitFile(commitSha, relativePath);
    return JSON.parse(raw) as unknown;
};

const hasScript = (value: unknown, name: string): boolean => {
    if (!value || typeof value !== 'object' || !('scripts' in value)) return false;
    const scripts = value.scripts;
    return Boolean(scripts && typeof scripts === 'object' && name in scripts && typeof scripts[name as keyof typeof scripts] === 'string');
};

export const hasProfileReleaseBuildTasks = (turboConfig: unknown, frontendPackage: unknown): boolean => {
    if (!turboConfig || typeof turboConfig !== 'object' || !('tasks' in turboConfig)) return false;
    const tasks = turboConfig.tasks;
    return Boolean(
        tasks &&
            typeof tasks === 'object' &&
            'typecheck:release' in tasks &&
            'build:release' in tasks &&
            hasScript(frontendPackage, 'typecheck:release') &&
            hasScript(frontendPackage, 'build:release')
    );
};

export const supportsProfileReleaseBuild = async (commitSha: string): Promise<boolean> => {
    try {
        const [turboConfig, frontendPackage] = await Promise.all([
            readGitJson(commitSha, 'turbo.json'),
            readGitJson(commitSha, 'app/game-frontend/package.json'),
        ]);
        return hasProfileReleaseBuildTasks(turboConfig, frontendPackage);
    } catch {
        return false;
    }
};

const listScenarioIds = async (): Promise<number[]> => {
    const root = resolveScenarioRoot();
    const entries = await fs.readdir(root, { withFileTypes: true });
    const ids: number[] = [];
    for (const entry of entries) {
        if (!entry.isFile()) {
            continue;
        }
        const match = SCENARIO_FILE_PATTERN.exec(entry.name);
        if (!match) {
            continue;
        }
        const id = Number(match[1]);
        if (Number.isFinite(id)) {
            ids.push(id);
        }
    }
    return ids.sort((a, b) => a - b);
};

const listScenarioIdsFromGit = async (commitSha: string): Promise<number[]> => {
    const result = await runGit(['ls-tree', '-r', '--name-only', commitSha, SCENARIO_ROOT]);
    if (!result.ok) {
        throw new Error('Failed to list scenarios from git.');
    }
    const ids: number[] = [];
    result.output
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .forEach((entry) => {
            const fileName = path.basename(entry);
            const match = SCENARIO_FILE_PATTERN.exec(fileName);
            if (!match) {
                return;
            }
            const id = Number(match[1]);
            if (Number.isFinite(id)) {
                ids.push(id);
            }
        });
    return ids.sort((a, b) => a - b);
};

const buildNationIdResolver = (
    nations: Array<{ id: number; name: string }>
): ((value: number | string | null) => number | null) => {
    const byName = new Map(nations.map((nation) => [nation.name, nation.id]));
    return (value) => {
        if (typeof value === 'number' && Number.isFinite(value)) {
            return Math.floor(value);
        }
        if (typeof value === 'string') {
            return byName.get(value) ?? null;
        }
        return null;
    };
};

const countGeneralsByNation = (
    rows: Array<{ nation: number | string | null }>,
    resolveNationId: (value: number | string | null) => number | null
): Map<number, number> => {
    const counts = new Map<number, number>();
    for (const row of rows) {
        const nationId = resolveNationId(row.nation);
        if (nationId === null) {
            continue;
        }
        counts.set(nationId, (counts.get(nationId) ?? 0) + 1);
    }
    return counts;
};

const buildScenarioPreview = async (scenarioId: number): Promise<ScenarioPreview> => {
    const scenario = await loadScenarioDefinitionById(scenarioId, { scenarioRoot: SCENARIO_RESOURCE_ROOT });
    const resolveNationId = buildNationIdResolver(scenario.nations);

    const baseCounts = new Map(scenario.nations.map((nation) => [nation.id, 0]));
    const generalCounts = countGeneralsByNation(scenario.generals, resolveNationId);
    const generalExCounts = countGeneralsByNation(scenario.generalsEx, resolveNationId);
    const generalNeutralCounts = countGeneralsByNation(scenario.generalsNeutral, resolveNationId);

    const nations = scenario.nations.map((nation) => ({
        id: nation.id,
        name: nation.name,
        color: nation.color,
        cities: nation.cities,
        generals: generalCounts.get(nation.id) ?? baseCounts.get(nation.id) ?? 0,
        generalsEx: generalExCounts.get(nation.id) ?? baseCounts.get(nation.id) ?? 0,
        generalsNeutral: generalNeutralCounts.get(nation.id) ?? baseCounts.get(nation.id) ?? 0,
    }));

    return {
        id: scenarioId,
        title: scenario.title,
        year: resolveScenarioStartYear(scenario.startYear),
        defaultStatTotal: scenario.config.stat.total,
        fiction: scenario.fiction,
        npcCount: scenario.generals.length,
        npcExCount: scenario.generalsEx.length,
        npcNeutralCount: scenario.generalsNeutral.length,
        nations,
    };
};

const loadScenarioDefaultsFromGit = async (commitSha: string): Promise<ScenarioDefaults> => {
    const cached = defaultsCache.get(commitSha);
    if (cached) {
        return cached;
    }
    const rawDefaults = await readGitJson(commitSha, path.join(SCENARIO_ROOT, 'default.json'));
    const parsed = parseScenarioDefaults(rawDefaults);
    defaultsCache.set(commitSha, parsed);
    return parsed;
};

// 여러 시나리오가 같은 extension을 공유한다. commit의 파일은 바뀌지 않으므로 목록을
// 한 번 만드는 동안 경로마다 git process를 한 번만 띄우고, 객체 공유는 피한다.
const createGitJsonReader = (commitSha: string): ((relativePath: string) => Promise<unknown>) => {
    const files = new Map<string, Promise<string>>();
    return async (relativePath) => {
        let file = files.get(relativePath);
        if (!file) {
            file = readGitFile(commitSha, relativePath);
            files.set(relativePath, file);
        }
        return JSON.parse(await file) as unknown;
    };
};

const buildScenarioPreviewFromGit = async (
    commitSha: string,
    scenarioId: number,
    readJson: (relativePath: string) => Promise<unknown>
): Promise<ScenarioPreview> => {
    const defaults = await loadScenarioDefaultsFromGit(commitSha);
    const rawScenario = await composeScenarioResource(`scenario_${scenarioId}.json`, (relativePath) =>
        readJson(path.posix.join(SCENARIO_ROOT, relativePath))
    );
    const scenario = parseScenarioDefinition(rawScenario, defaults);
    const resolveNationId = buildNationIdResolver(scenario.nations);

    const baseCounts = new Map(scenario.nations.map((nation) => [nation.id, 0]));
    const generalCounts = countGeneralsByNation(scenario.generals, resolveNationId);
    const generalExCounts = countGeneralsByNation(scenario.generalsEx, resolveNationId);
    const generalNeutralCounts = countGeneralsByNation(scenario.generalsNeutral, resolveNationId);

    const nations = scenario.nations.map((nation) => ({
        id: nation.id,
        name: nation.name,
        color: nation.color,
        cities: nation.cities,
        generals: generalCounts.get(nation.id) ?? baseCounts.get(nation.id) ?? 0,
        generalsEx: generalExCounts.get(nation.id) ?? baseCounts.get(nation.id) ?? 0,
        generalsNeutral: generalNeutralCounts.get(nation.id) ?? baseCounts.get(nation.id) ?? 0,
    }));

    return {
        id: scenarioId,
        title: scenario.title,
        year: resolveScenarioStartYear(scenario.startYear),
        defaultStatTotal: scenario.config.stat.total,
        fiction: scenario.fiction,
        npcCount: scenario.generals.length,
        npcExCount: scenario.generalsEx.length,
        npcNeutralCount: scenario.generalsNeutral.length,
        nations,
    };
};

export const listScenarioPreviews = async (options?: { gitRef?: string | null }): Promise<ScenarioPreview[]> => {
    const rawGitRef = options?.gitRef ?? null;
    const gitRef = normalizeGitRef(rawGitRef);
    if (typeof rawGitRef === 'string' && rawGitRef.trim() && !gitRef) {
        throw new Error('git ref is invalid.');
    }
    if (!gitRef) {
        const cached = previewCache.get(DEFAULT_CACHE_KEY);
        if (cached && performance.now() - cached.loadedAt < CACHE_TTL_MS) {
            return cached.data;
        }
        const ids = await listScenarioIds();
        const previews = await Promise.all(ids.map((id) => buildScenarioPreview(id)));
        previewCache.set(DEFAULT_CACHE_KEY, {
            loadedAt: performance.now(),
            data: previews,
        });
        return previews;
    }

    const commitSha = await resolveGitCommitSha(gitRef);
    const cacheKey = commitSha;
    const cached = previewCache.get(cacheKey);
    if (cached && performance.now() - cached.loadedAt < CACHE_TTL_MS) {
        return cached.data;
    }
    const ids = await listScenarioIdsFromGit(commitSha);
    const previews: ScenarioPreview[] = [];
    const readJson = createGitJsonReader(commitSha);
    for (const id of ids) {
        previews.push(await buildScenarioPreviewFromGit(commitSha, id, readJson));
    }
    previewCache.set(cacheKey, {
        loadedAt: performance.now(),
        data: previews,
    });
    return previews;
};
