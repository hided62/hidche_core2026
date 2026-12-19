import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { isSymbolicLink, resolveRealPath } from './realPath.js';

export interface WorkspaceManagerOptions {
    repoRoot: string;
    worktreeRoot: string;
    baseEnv?: Record<string, string>;
    now?: () => Date;
}

export interface WorkspaceInfo {
    root: string;
    created: boolean;
    needsInstall: boolean;
}

export interface ManagedWorkspaceInfo {
    root: string;
    /** 목록을 만든 시점에 링크를 푼 경로. 그 뒤 링크가 바뀌었는지 삭제 직전에 확인하는 데 쓴다. */
    realPath: string;
    commitSha: string;
    lastUsedAt: Date;
}

export interface ManagedWorkspaceCleanupOptions {
    /** 보호 여부를 판단할 때 쓴 목록. 생략하면 새로 조회한다. */
    workspaces?: readonly ManagedWorkspaceInfo[];
    protectedPaths?: readonly string[];
    retentionMs: number;
    keepNewest: number;
}

export interface ManagedWorkspaceCleanupResult {
    removed: string[];
    skipped: string[];
}

export const DEFAULT_MANAGED_WORKSPACE_RETENTION_MS = 24 * 60 * 60 * 1_000;
export const DEFAULT_MANAGED_WORKSPACE_KEEP_NEWEST = 2;

const runGit = (args: string[], cwd: string, env?: Record<string, string>): Promise<{ ok: boolean; output: string }> =>
    new Promise((resolve) => {
        const child = spawn('git', args, {
            cwd,
            env,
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

const ensureDir = (dir: string): void => {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
};

const hasInstallMarker = (dir: string): boolean => fs.existsSync(path.join(dir, 'node_modules', '.pnpm'));
const GIT_REF_PATTERN = /^[0-9A-Za-z._/-]+$/;
const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const PERSISTENT_RELEASE_REF_PATTERN = /^refs\/sammo\/[a-z0-9][a-z0-9._/-]{0,127}$/u;
const NULL_COMMIT_SHA = '0'.repeat(40);

const assertGitRef = (value: string): string => {
    const ref = value.trim();
    if (!ref || ref.startsWith('-') || ref.includes('..') || !GIT_REF_PATTERN.test(ref)) {
        throw new Error('Invalid git ref.');
    }
    return ref;
};

// git은 worktree를 실제 경로로 보고하므로 비교할 때만 상위 폴더의 링크를 푼다. 마지막 항목은
// 풀지 않아, commit 이름을 가진 링크가 바깥 폴더를 가리켜도 관리 대상이 되지 않는다.
const resolveWorkspaceEntry = (workspacePath: string): string => {
    const resolved = path.resolve(workspacePath);
    return path.join(resolveRealPath(path.dirname(resolved)), path.basename(resolved));
};

export class GitWorkspaceManager {
    private readonly repoRoot: string;
    private readonly worktreeRoot: string;
    private readonly baseEnv?: Record<string, string>;
    private readonly now: () => Date;

    constructor(options: WorkspaceManagerOptions) {
        this.repoRoot = options.repoRoot;
        this.worktreeRoot = options.worktreeRoot;
        this.baseEnv = options.baseEnv;
        this.now = options.now ?? (() => new Date());
    }

    async resolveCommit(sourceMode: 'BRANCH' | 'COMMIT', sourceRef: string): Promise<string> {
        const ref = assertGitRef(sourceRef);
        if (sourceMode === 'BRANCH') {
            const fetched = await runGit(['fetch', '--all', '--prune'], this.repoRoot, this.baseEnv);
            if (!fetched.ok) {
                throw new Error(fetched.output || 'Failed to fetch git branches.');
            }
        }
        const candidates =
            sourceMode === 'BRANCH'
                ? [`refs/remotes/origin/${ref}^{commit}`, `refs/heads/${ref}^{commit}`]
                : [`${ref}^{commit}`];
        const resolveCandidates = async (): Promise<string | undefined> => {
            for (const candidate of candidates) {
                const result = await runGit(['rev-parse', '--verify', candidate], this.repoRoot, this.baseEnv);
                const commitSha = result.output.trim().split('\n')[0];
                if (result.ok && /^[0-9a-f]{40}$/i.test(commitSha)) {
                    return commitSha;
                }
            }
            return undefined;
        };
        const localCommit = await resolveCandidates();
        if (localCommit) return localCommit;
        if (sourceMode === 'COMMIT') {
            const fetched = await runGit(['fetch', '--all', '--tags'], this.repoRoot, this.baseEnv);
            if (!fetched.ok) {
                throw new Error(fetched.output || 'Failed to fetch git commits.');
            }
            const fetchedCommit = await resolveCandidates();
            if (fetchedCommit) return fetchedCommit;
        }
        throw new Error(`${sourceMode === 'BRANCH' ? 'Branch' : 'Commit'} not found.`);
    }

    async readPersistentReleaseRef(ref: string): Promise<string | null> {
        if (!PERSISTENT_RELEASE_REF_PATTERN.test(ref)) {
            throw new Error('Persistent release ref must be below refs/sammo/.');
        }
        const result = await runGit(['rev-parse', '--verify', `${ref}^{commit}`], this.repoRoot, this.baseEnv);
        if (!result.ok) return null;
        const commitSha = result.output.trim().split('\n')[0];
        if (!COMMIT_SHA_PATTERN.test(commitSha)) {
            throw new Error(`Persistent release ref does not resolve to a commit: ${ref}`);
        }
        return commitSha.toLowerCase();
    }

    async compareAndSwapPersistentReleaseRef(
        ref: string,
        expectedCommitSha: string | null,
        nextCommitSha: string | null
    ): Promise<void> {
        if (!PERSISTENT_RELEASE_REF_PATTERN.test(ref)) {
            throw new Error('Persistent release ref must be below refs/sammo/.');
        }
        for (const commitSha of [expectedCommitSha, nextCommitSha]) {
            if (commitSha !== null && !COMMIT_SHA_PATTERN.test(commitSha)) {
                throw new Error('Persistent release ref commit must be a full SHA.');
            }
        }
        if (nextCommitSha) {
            const exists = await runGit(['cat-file', '-e', `${nextCommitSha}^{commit}`], this.repoRoot, this.baseEnv);
            if (!exists.ok) throw new Error(`Persistent release commit is unavailable: ${nextCommitSha}`);
        }
        const args = nextCommitSha
            ? ['update-ref', ref, nextCommitSha, expectedCommitSha ?? NULL_COMMIT_SHA]
            : ['update-ref', '-d', ref, expectedCommitSha ?? NULL_COMMIT_SHA];
        const updated = await runGit(args, this.repoRoot, this.baseEnv);
        if (!updated.ok) {
            throw new Error(
                `Failed to update persistent release ref ${ref}${updated.output ? `: ${updated.output.trim()}` : ''}`
            );
        }
    }

    async prepare(commitSha: string): Promise<WorkspaceInfo> {
        if (!COMMIT_SHA_PATTERN.test(commitSha)) {
            throw new Error('Invalid commit SHA.');
        }
        const workspacePath = path.join(this.worktreeRoot, commitSha);
        ensureDir(this.worktreeRoot);

        const exists = fs.existsSync(workspacePath);
        if (!exists) {
            const hasCommit = await runGit(['cat-file', '-e', `${commitSha}^{commit}`], this.repoRoot, this.baseEnv);
            if (!hasCommit.ok) {
                await runGit(['fetch', '--all', '--tags'], this.repoRoot, this.baseEnv);
            }
            const result = await runGit(
                ['worktree', 'add', '--detach', workspacePath, commitSha],
                this.repoRoot,
                this.baseEnv
            );
            if (!result.ok) {
                throw new Error(result.output || 'Failed to create git worktree.');
            }
        } else {
            await this.assertReusableWorkspace(workspacePath, commitSha);
        }
        const usedAt = this.now();
        fs.utimesSync(workspacePath, usedAt, usedAt);

        return {
            root: workspacePath,
            created: !exists,
            needsInstall: !hasInstallMarker(workspacePath),
        };
    }

    async remove(workspacePath: string): Promise<boolean> {
        const resolved = this.assertManagedWorkspacePath(workspacePath);
        if (!fs.existsSync(resolved)) {
            return false;
        }
        await this.assertRegisteredWorkspace(resolved);
        const status = await runGit(['status', '--porcelain'], resolved, this.baseEnv);
        if (!status.ok) {
            throw new Error(status.output || 'Failed to inspect managed workspace.');
        }
        if (status.output.trim()) {
            throw new Error('Managed workspace has uncommitted changes.');
        }
        const result = await runGit(['worktree', 'remove', '--force', resolved], this.repoRoot, this.baseEnv);
        if (!result.ok) {
            throw new Error(result.output || 'Failed to remove git worktree.');
        }
        return true;
    }

    workspacePathForCommit(commitSha: string): string {
        if (!COMMIT_SHA_PATTERN.test(commitSha)) {
            throw new Error('Invalid commit SHA.');
        }
        return path.join(this.worktreeRoot, commitSha);
    }

    async listManagedWorkspaces(): Promise<ManagedWorkspaceInfo[]> {
        const listed = await runGit(['worktree', 'list', '--porcelain'], this.repoRoot, this.baseEnv);
        if (!listed.ok) {
            throw new Error(listed.output || 'Failed to inspect git worktrees.');
        }
        // root를 확인할 수 없으면 빈 목록으로 오인하지 않도록 먼저 예외를 낸다.
        resolveRealPath(this.worktreeRoot);
        const workspaces: ManagedWorkspaceInfo[] = [];
        for (const block of listed.output.split(/\n\n+/)) {
            const lines = block.split('\n');
            const worktreeLine = lines.find((line) => line.startsWith('worktree '));
            const headLine = lines.find((line) => line.startsWith('HEAD '));
            if (!worktreeLine || !headLine) continue;
            const workspacePath = path.resolve(worktreeLine.slice('worktree '.length));
            const commitSha = headLine.slice('HEAD '.length);
            let managedPath: string;
            try {
                managedPath = this.assertManagedWorkspacePath(workspacePath);
            } catch {
                continue;
            }
            if (!COMMIT_SHA_PATTERN.test(commitSha) || !fs.existsSync(workspacePath)) continue;
            workspaces.push({
                // 저장된 profile 경로와 비교되도록 설정한 root 아래의 경로로 돌려준다.
                root: path.join(path.resolve(this.worktreeRoot), path.basename(managedPath)),
                realPath: managedPath,
                commitSha,
                lastUsedAt: fs.statSync(workspacePath).mtime,
            });
        }
        return workspaces;
    }

    async cleanup(options: ManagedWorkspaceCleanupOptions): Promise<ManagedWorkspaceCleanupResult> {
        if (!Number.isFinite(options.retentionMs) || options.retentionMs < 0) {
            throw new Error('Workspace retention must be a non-negative duration.');
        }
        if (!Number.isInteger(options.keepNewest) || options.keepNewest < 0) {
            throw new Error('Workspace keepNewest must be a non-negative integer.');
        }
        // 관리 대상은 모두 `<root>/<commit>`이므로 commit 이름으로 보호한다. 저장된 경로가 다른 링크를
        // 거치거나 더는 확인할 수 없어도 보호가 유지되고, 그 때문에 정리 전체가 멈추지도 않는다.
        const protectedCommits = new Set(
            (options.protectedPaths ?? []).map((item) => path.basename(path.resolve(item)).toLowerCase())
        );
        const isProtected = (workspace: ManagedWorkspaceInfo): boolean =>
            protectedCommits.has(path.basename(workspace.realPath).toLowerCase());
        const workspaces = options.workspaces ?? (await this.listManagedWorkspaces());
        const unprotectedNewest = [...workspaces]
            .filter((workspace) => !isProtected(workspace))
            .sort((left, right) => right.lastUsedAt.getTime() - left.lastUsedAt.getTime())
            .slice(0, options.keepNewest);
        const retainedNewestPaths = new Set(unprotectedNewest.map((workspace) => workspace.root));
        const cutoff = this.now().getTime() - options.retentionMs;
        const removed: string[] = [];
        const skipped: string[] = [];

        for (const workspace of workspaces) {
            if (
                isProtected(workspace) ||
                retainedNewestPaths.has(workspace.root) ||
                workspace.lastUsedAt.getTime() > cutoff
            ) {
                skipped.push(workspace.root);
                continue;
            }
            try {
                // 목록을 만든 뒤 root 링크가 바뀌었으면 실제 경로가 root 밖이 되어 거부된다.
                if (await this.remove(workspace.realPath)) {
                    removed.push(workspace.root);
                } else {
                    skipped.push(workspace.root);
                }
            } catch {
                skipped.push(workspace.root);
            }
        }

        // prune은 폴더가 안 보이는 worktree의 등록을 지운다. root를 확인할 수 없으면 중단하고,
        // 아직 만들지 않았거나 상위 볼륨이 빠져 root가 없으면 등록을 그대로 둔다.
        if (!fs.existsSync(resolveRealPath(this.worktreeRoot))) {
            return { removed, skipped };
        }
        const pruned = await runGit(['worktree', 'prune', '--expire', 'now'], this.repoRoot, this.baseEnv);
        if (!pruned.ok) {
            throw new Error(pruned.output || 'Failed to prune git worktree metadata.');
        }
        return { removed, skipped };
    }

    private assertManagedWorkspacePath(workspacePath: string): string {
        const resolved = resolveWorkspaceEntry(workspacePath);
        const root = resolveRealPath(this.worktreeRoot);
        const relative = path.relative(root, resolved);
        if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
            throw new Error('Workspace path must be a child of the configured worktree root.');
        }
        if (relative.includes(path.sep) || !COMMIT_SHA_PATTERN.test(relative)) {
            throw new Error('Workspace path is not a managed commit workspace.');
        }
        if (isSymbolicLink(resolved)) {
            throw new Error('Workspace path must not be a symbolic link.');
        }
        return resolved;
    }

    private async assertRegisteredWorkspace(workspacePath: string, expectedCommitSha?: string): Promise<void> {
        const listed = await runGit(['worktree', 'list', '--porcelain'], this.repoRoot, this.baseEnv);
        if (!listed.ok) {
            throw new Error(listed.output || 'Failed to inspect git worktrees.');
        }
        const blocks = listed.output.split(/\n\n+/);
        const matchingBlock = blocks.find((block) => {
            const worktreeLine = block.split('\n').find((line) => line.startsWith('worktree '));
            if (!worktreeLine) return false;
            try {
                return resolveWorkspaceEntry(worktreeLine.slice('worktree '.length)) === workspacePath;
            } catch {
                // 같은 저장소의 무관한 worktree를 확인할 수 없어도 대상 worktree의 판단은 계속한다.
                return false;
            }
        });
        if (!matchingBlock) {
            throw new Error('Workspace is not registered as a git worktree.');
        }
        if (expectedCommitSha) {
            const headLine = matchingBlock.split('\n').find((line) => line.startsWith('HEAD '));
            if (headLine?.slice('HEAD '.length).toLowerCase() !== expectedCommitSha.toLowerCase()) {
                throw new Error('Existing workspace HEAD does not match the requested commit.');
            }
        }
    }

    private async assertReusableWorkspace(workspacePath: string, expectedCommitSha: string): Promise<void> {
        const resolved = this.assertManagedWorkspacePath(workspacePath);
        await this.assertRegisteredWorkspace(resolved, expectedCommitSha);
        const status = await runGit(['status', '--porcelain'], resolved, this.baseEnv);
        if (!status.ok) {
            throw new Error(status.output || 'Failed to inspect existing workspace.');
        }
        if (status.output.trim()) {
            throw new Error('Existing workspace has uncommitted changes.');
        }
    }
}
