import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { GitWorkspaceManager } from '../src/orchestrator/workspaceManager.js';

const temporaryRoots: string[] = [];

// 개발자 PC의 commit 서명과 hook 설정, 환경 변수로 전달된 git 설정, git hook 안에서
// 물려받는 저장소 경로가 임시 저장소에 섞이지 않게 한다. GitWorkspaceManager도 이
// 환경을 상속한다. GIT_EXEC_PATH는 git 실행 파일의 위치이므로 남긴다.
for (const name of Object.keys(process.env)) {
    if (name.startsWith('GIT_') && name !== 'GIT_EXEC_PATH') {
        delete process.env[name];
    }
}
process.env.GIT_CONFIG_GLOBAL = os.devNull;
process.env.GIT_CONFIG_NOSYSTEM = '1';

const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Sammo Test',
            GIT_AUTHOR_EMAIL: 'sammo-test@example.invalid',
            GIT_COMMITTER_NAME: 'Sammo Test',
            GIT_COMMITTER_EMAIL: 'sammo-test@example.invalid',
        },
    }).trim();

const createRepositoryFixture = (): {
    source: string;
    checkout: string;
    worktrees: string;
    firstCommit: string;
} => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sammo-workspace-manager-')));
    temporaryRoots.push(root);
    const remote = path.join(root, 'remote.git');
    const source = path.join(root, 'source');
    const checkout = path.join(root, 'checkout');
    const worktrees = path.join(root, 'worktrees');

    fs.mkdirSync(source);
    git(root, 'init', '--bare', remote);
    git(source, 'init', '-b', 'main');
    fs.writeFileSync(path.join(source, 'version.txt'), 'first\n');
    git(source, 'add', 'version.txt');
    git(source, 'commit', '-m', 'first');
    const firstCommit = git(source, 'rev-parse', 'HEAD');
    git(source, 'remote', 'add', 'origin', remote);
    git(source, 'push', '-u', 'origin', 'main');
    git(root, 'clone', '--branch', 'main', remote, checkout);
    return { source, checkout, worktrees, firstCommit };
};

afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

describe('GitWorkspaceManager source resolution', () => {
    it('keeps COMMIT pinned while BRANCH follows the latest remote head', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });

        expect(await manager.resolveCommit('COMMIT', fixture.firstCommit)).toBe(fixture.firstCommit);
        expect(await manager.resolveCommit('BRANCH', 'main')).toBe(fixture.firstCommit);

        fs.writeFileSync(path.join(fixture.source, 'version.txt'), 'second\n');
        git(fixture.source, 'add', 'version.txt');
        git(fixture.source, 'commit', '-m', 'second');
        const secondCommit = git(fixture.source, 'rev-parse', 'HEAD');
        git(fixture.source, 'push', 'origin', 'main');

        expect(await manager.resolveCommit('COMMIT', fixture.firstCommit)).toBe(fixture.firstCommit);
        expect(await manager.resolveCommit('BRANCH', 'main')).toBe(secondCommit);
    });

    it('fetches a remote commit that is not present in the controller checkout yet', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });

        fs.writeFileSync(path.join(fixture.source, 'version.txt'), 'remote-only\n');
        git(fixture.source, 'add', 'version.txt');
        git(fixture.source, 'commit', '-m', 'remote only');
        const remoteCommit = git(fixture.source, 'rev-parse', 'HEAD');
        git(fixture.source, 'push', 'origin', 'main');
        expect(() => git(fixture.checkout, 'cat-file', '-e', `${remoteCommit}^{commit}`)).toThrow();

        await expect(manager.resolveCommit('COMMIT', remoteCommit)).resolves.toBe(remoteCommit);
    });

    it('rejects option-like and range refs', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });

        await expect(manager.resolveCommit('BRANCH', '--upload-pack=bad')).rejects.toThrow('Invalid git ref');
        await expect(manager.resolveCommit('COMMIT', 'HEAD..main')).rejects.toThrow('Invalid git ref');
    });

    it('atomically publishes only refs below the managed release namespace', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });
        const releaseRef = 'refs/sammo/active-gateway';

        await expect(manager.readPersistentReleaseRef(releaseRef)).resolves.toBeNull();
        await manager.compareAndSwapPersistentReleaseRef(releaseRef, null, fixture.firstCommit);
        await expect(manager.readPersistentReleaseRef(releaseRef)).resolves.toBe(fixture.firstCommit);
        await expect(
            manager.compareAndSwapPersistentReleaseRef(releaseRef, 'f'.repeat(40), fixture.firstCommit)
        ).rejects.toThrow(/Failed to update persistent release ref/u);
        await manager.compareAndSwapPersistentReleaseRef(releaseRef, fixture.firstCommit, null);
        await expect(manager.readPersistentReleaseRef(releaseRef)).resolves.toBeNull();
        await expect(manager.readPersistentReleaseRef('refs/heads/main')).rejects.toThrow(/refs\/sammo/u);
    });

    it('reuses only a clean registered worktree at the requested commit', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });

        const created = await manager.prepare(fixture.firstCommit);
        expect(created.created).toBe(true);
        const reused = await manager.prepare(fixture.firstCommit);
        expect(reused).toMatchObject({ root: created.root, created: false });

        fs.writeFileSync(path.join(created.root, 'untracked.txt'), 'dirty\n');
        await expect(manager.prepare(fixture.firstCommit)).rejects.toThrow('uncommitted changes');
    });

    it('rejects an unregistered directory that occupies a commit workspace path', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });
        const occupied = path.join(fixture.worktrees, fixture.firstCommit);
        fs.mkdirSync(occupied, { recursive: true });

        await expect(manager.prepare(fixture.firstCommit)).rejects.toThrow('not registered as a git worktree');
    });

    it('removes only registered direct commit workspaces and never the root or sibling prefixes', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });
        const workspace = await manager.prepare(fixture.firstCommit);
        const siblingPrefix = `${fixture.worktrees}-outside`;
        fs.mkdirSync(siblingPrefix, { recursive: true });

        await expect(manager.remove(fixture.worktrees)).rejects.toThrow('must be a child');
        await expect(manager.remove(path.join(siblingPrefix, fixture.firstCommit))).rejects.toThrow('must be a child');
        expect(fs.existsSync(siblingPrefix)).toBe(true);
        await expect(manager.remove(workspace.root)).resolves.toBe(true);
        expect(fs.existsSync(workspace.root)).toBe(false);
    });

    it('rejects deletion of unregistered and nested paths under the worktree root', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });
        const unregistered = path.join(fixture.worktrees, fixture.firstCommit);
        fs.mkdirSync(unregistered, { recursive: true });

        await expect(manager.remove(unregistered)).rejects.toThrow('not registered as a git worktree');
        await expect(manager.remove(path.join(unregistered, 'nested'))).rejects.toThrow(
            'not a managed commit workspace'
        );
        expect(fs.existsSync(unregistered)).toBe(true);
    });

    it('cleans only expired unprotected worktrees beyond the newest cache and preserves dirty work', async () => {
        const fixture = createRepositoryFixture();
        const now = new Date('2026-08-20T12:00:00.000Z');
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
            now: () => now,
        });
        const workspaces = [await manager.prepare(fixture.firstCommit)];
        for (let index = 2; index <= 5; index += 1) {
            fs.writeFileSync(path.join(fixture.source, 'version.txt'), `version ${index}\n`);
            git(fixture.source, 'add', 'version.txt');
            git(fixture.source, 'commit', '-m', `version ${index}`);
            git(fixture.source, 'push', 'origin', 'main');
            const commit = await manager.resolveCommit('BRANCH', 'main');
            workspaces.push(await manager.prepare(commit));
        }
        const expired = new Date('2026-08-01T00:00:00.000Z');
        for (const workspace of workspaces) fs.utimesSync(workspace.root, expired, expired);
        fs.writeFileSync(path.join(workspaces[1]!.root, 'preserve-me.txt'), 'uncommitted\n');
        fs.utimesSync(workspaces[1]!.root, expired, expired);
        const recent = new Date('2026-08-20T11:00:00.000Z');
        fs.utimesSync(workspaces[4]!.root, recent, recent);

        const result = await manager.cleanup({
            protectedPaths: [workspaces[0]!.root],
            retentionMs: 24 * 60 * 60 * 1_000,
            keepNewest: 1,
        });
        expect(result.removed).toHaveLength(2);
        expect(result.removed).toEqual(expect.arrayContaining([workspaces[2]!.root, workspaces[3]!.root]));
        expect(result.skipped).toHaveLength(3);
        expect(result.skipped).toEqual(
            expect.arrayContaining([workspaces[0]!.root, workspaces[1]!.root, workspaces[4]!.root])
        );
        expect(fs.existsSync(workspaces[0]!.root)).toBe(true);
        expect(fs.existsSync(workspaces[1]!.root)).toBe(true);
        expect(fs.existsSync(workspaces[2]!.root)).toBe(false);
        expect(fs.existsSync(workspaces[3]!.root)).toBe(false);
        expect(fs.existsSync(workspaces[4]!.root)).toBe(true);
    });

    it('manages worktrees through a symlinked root without losing deletion protection', async () => {
        const fixture = createRepositoryFixture();
        const target = `${fixture.worktrees}-target`;
        fs.mkdirSync(target);
        fs.symlinkSync(target, fixture.worktrees, 'dir');
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });

        const created = await manager.prepare(fixture.firstCommit);
        expect(created.root).toBe(path.join(fixture.worktrees, fixture.firstCommit));
        await expect(manager.prepare(fixture.firstCommit)).resolves.toMatchObject({
            root: created.root,
            created: false,
        });
        // git은 실제 경로를 돌려주지만 호출자는 설정한 경로로 저장하고 비교한다.
        await expect(manager.listManagedWorkspaces()).resolves.toMatchObject([{ root: created.root }]);

        const expired = new Date('2026-08-01T00:00:00.000Z');
        fs.utimesSync(created.root, expired, expired);
        for (const protectedPath of [created.root, path.join(fs.realpathSync(target), fixture.firstCommit)]) {
            await expect(
                manager.cleanup({ protectedPaths: [protectedPath], retentionMs: 0, keepNewest: 0 })
            ).resolves.toEqual({ removed: [], skipped: [created.root] });
        }
        await expect(manager.remove(fixture.worktrees)).rejects.toThrow();
        await expect(manager.cleanup({ retentionMs: 0, keepNewest: 0 })).resolves.toEqual({
            removed: [created.root],
            skipped: [],
        });
        expect(fs.existsSync(created.root)).toBe(false);
        expect(fs.existsSync(target)).toBe(true);
    });

    it('never follows a commit entry that is itself a symlink', async () => {
        const fixture = createRepositoryFixture();
        const outside = `${fixture.worktrees}-outside`;
        fs.mkdirSync(outside);
        fs.mkdirSync(fixture.worktrees);
        const entry = path.join(fixture.worktrees, fixture.firstCommit);
        fs.symlinkSync(outside, entry, 'dir');
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });

        await expect(manager.remove(entry)).rejects.toThrow('symbolic link');
        expect(fs.existsSync(outside)).toBe(true);
    });

    it('never uses a registered worktree that was replaced by a symlink', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });
        const created = await manager.prepare(fixture.firstCommit);
        fs.rmSync(created.root, { recursive: true });
        fs.symlinkSync(fixture.source, created.root, 'dir');

        await expect(manager.prepare(fixture.firstCommit)).rejects.toThrow('symbolic link');
        await expect(manager.remove(created.root)).rejects.toThrow('symbolic link');
        await expect(manager.listManagedWorkspaces()).resolves.toEqual([]);
        expect(fs.existsSync(path.join(fixture.source, 'version.txt'))).toBe(true);
    });

    it('deletes nothing when the root symlink moves after the cleanup targets were listed', async () => {
        const fixture = createRepositoryFixture();
        const targets = ['a', 'b'].map((name) => `${fixture.worktrees}-${name}`);
        for (const target of targets) fs.mkdirSync(target);
        fs.symlinkSync(targets[0]!, fixture.worktrees, 'dir');
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });
        const { root } = await manager.prepare(fixture.firstCommit);
        const listed = await manager.listManagedWorkspaces();
        fs.unlinkSync(fixture.worktrees);
        fs.symlinkSync(targets[1]!, fixture.worktrees, 'dir');
        await manager.prepare(fixture.firstCommit);
        const expired = new Date('2026-08-01T00:00:00.000Z');
        for (const target of targets) fs.utimesSync(path.join(target, fixture.firstCommit), expired, expired);

        await expect(manager.cleanup({ workspaces: listed, retentionMs: 0, keepNewest: 0 })).resolves.toEqual({
            removed: [],
            skipped: [root],
        });
        for (const target of targets) expect(fs.existsSync(path.join(target, fixture.firstCommit))).toBe(true);
    });

    it('keeps git worktree registrations while the root symlink target is unavailable', async () => {
        const fixture = createRepositoryFixture();
        const target = `${fixture.worktrees}-volume`;
        fs.mkdirSync(target);
        fs.symlinkSync(target, fixture.worktrees, 'dir');
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });
        await manager.prepare(fixture.firstCommit);
        const listed = await manager.listManagedWorkspaces();
        // 링크가 가리키는 볼륨이 잠시 빠진 상황이다.
        fs.renameSync(target, `${target}-offline`);

        await expect(manager.cleanup({ retentionMs: 0, keepNewest: 0 })).rejects.toThrow('ENOENT');
        await expect(manager.cleanup({ workspaces: listed, retentionMs: 0, keepNewest: 0 })).rejects.toThrow('ENOENT');
        fs.renameSync(`${target}-offline`, target);
        await expect(manager.prepare(fixture.firstCommit)).resolves.toMatchObject({ created: false });
    });

    it('keeps git worktree registrations while the volume above the root is unmounted', async () => {
        const fixture = createRepositoryFixture();
        const volume = `${fixture.worktrees}-volume`;
        const link = `${fixture.worktrees}-data`;
        fs.mkdirSync(volume);
        fs.symlinkSync(volume, link, 'dir');
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: path.join(link, 'worktrees'),
        });
        await manager.prepare(fixture.firstCommit);
        // 볼륨이 빠져도 빈 마운트 폴더는 남아, root가 아직 만들지 않은 폴더처럼 보인다.
        fs.renameSync(volume, `${volume}-offline`);
        fs.mkdirSync(volume);

        await expect(manager.cleanup({ retentionMs: 0, keepNewest: 0 })).resolves.toEqual({ removed: [], skipped: [] });
        fs.rmdirSync(volume);
        fs.renameSync(`${volume}-offline`, volume);
        await expect(manager.prepare(fixture.firstCommit)).resolves.toMatchObject({ created: false });
    });

    it('keeps protecting by commit and cleans the rest when a protected path is a broken link', async () => {
        const fixture = createRepositoryFixture();
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });
        const first = await manager.prepare(fixture.firstCommit);
        fs.writeFileSync(path.join(fixture.source, 'version.txt'), 'second\n');
        git(fixture.source, 'commit', '-am', 'second');
        git(fixture.source, 'push', 'origin', 'main');
        const second = await manager.prepare(await manager.resolveCommit('BRANCH', 'main'));
        // 예전 볼륨을 가리키던 링크로 저장된 경로가 남아 있는 상황이다.
        const oldRoot = `${fixture.worktrees}-old`;
        fs.symlinkSync(`${oldRoot}-missing`, oldRoot, 'dir');

        await expect(
            manager.cleanup({
                protectedPaths: [path.join(oldRoot, fixture.firstCommit), oldRoot],
                retentionMs: 0,
                keepNewest: 0,
            })
        ).resolves.toEqual({ removed: [second.root], skipped: [first.root] });
    });

    it('protects the workspace even when the root symlink moves while cleanup is listing', async () => {
        const fixture = createRepositoryFixture();
        const targets = ['a', 'b'].map((name) => `${fixture.worktrees}-${name}`);
        for (const target of targets) fs.mkdirSync(target);
        const pointRootTo = (target: string): void => {
            fs.rmSync(fixture.worktrees, { force: true });
            fs.symlinkSync(target, fixture.worktrees, 'dir');
        };
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });
        for (const target of targets) {
            pointRootTo(target);
            await manager.prepare(fixture.firstCommit);
        }
        pointRootTo(targets[0]!);
        const list = manager.listManagedWorkspaces.bind(manager);
        manager.listManagedWorkspaces = async () => {
            pointRootTo(targets[1]!);
            return list();
        };
        const root = path.join(fixture.worktrees, fixture.firstCommit);

        await expect(manager.cleanup({ protectedPaths: [root], retentionMs: 0, keepNewest: 0 })).resolves.toEqual({
            removed: [],
            skipped: [root],
        });
        expect(fs.existsSync(root)).toBe(true);
    });

    it('ignores an unrelated worktree whose path cannot be resolved', async () => {
        const fixture = createRepositoryFixture();
        const unrelated = `${fixture.worktrees}-unrelated`;
        git(fixture.checkout, 'worktree', 'add', '--detach', path.join(unrelated, 'debug'), fixture.firstCommit);
        fs.rmSync(unrelated, { recursive: true });
        fs.symlinkSync(unrelated, unrelated, 'dir');
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });

        const { root } = await manager.prepare(fixture.firstCommit);
        await expect(manager.prepare(fixture.firstCommit)).resolves.toMatchObject({ created: false });
        await expect(manager.remove(root)).resolves.toBe(true);
    });

    it('stops cleanup when the worktree root cannot be resolved', async () => {
        const fixture = createRepositoryFixture();
        fs.symlinkSync(fixture.worktrees, fixture.worktrees, 'dir');
        const manager = new GitWorkspaceManager({
            repoRoot: fixture.checkout,
            worktreeRoot: fixture.worktrees,
        });

        await expect(manager.cleanup({ retentionMs: 0, keepNewest: 0 })).rejects.toThrow('ELOOP');
    });
});
