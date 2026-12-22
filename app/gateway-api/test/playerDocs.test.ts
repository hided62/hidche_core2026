import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';
import { resolvePlayerGuideSource } from '../src/orchestrator/playerDocs.js';
import { RELEASE_CONTROLLER_PROTOCOL } from '../src/orchestrator/releaseManifest.js';

it('pins the fetched main commit and verifies older guide commits against its history', async () => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'guide-source-'));
    const git = (args: string[], input?: string) =>
        execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
            cwd,
            encoding: 'utf8',
            input,
        }).trim();
    try {
        git(['init', '--bare', '--quiet', '--initial-branch=main']);
        git(['remote', 'add', 'origin', cwd]);
        const makeCommit = (protocol: number, name: string, parent?: string) => {
            const json = JSON.stringify({ controllerProtocol: protocol, components: ['player-docs'] });
            const blob = git(['hash-object', '-w', '--stdin'], json);
            const tree = git(['mktree'], `100644 blob ${blob}\trelease-manifest.json\n`);
            return git(['commit-tree', tree, '-m', name, ...(parent ? ['-p', parent] : [])]);
        };
        const old = makeCommit(RELEASE_CONTROLLER_PROTOCOL - 1, 'old');
        const supported = makeCommit(RELEASE_CONTROLLER_PROTOCOL, 'supported', old);
        const head = makeCommit(RELEASE_CONTROLLER_PROTOCOL, 'latest', supported);
        const side = makeCommit(RELEASE_CONTROLLER_PROTOCOL, 'off-main', supported);
        git(['update-ref', 'refs/heads/main', head]);
        await expect(resolvePlayerGuideSource('BRANCH', 'main', cwd)).resolves.toBe(head);
        await expect(resolvePlayerGuideSource('COMMIT', supported, cwd)).resolves.toBe(supported);
        await expect(resolvePlayerGuideSource('COMMIT', side, cwd)).rejects.toThrow();
        await expect(resolvePlayerGuideSource('COMMIT', old, cwd)).rejects.toThrow('not supported');
        await expect(resolvePlayerGuideSource('COMMIT', head.slice(0, 8), cwd)).rejects.toThrow('Invalid');
        await expect(resolvePlayerGuideSource('BRANCH', 'dev', cwd)).rejects.toThrow('Invalid');
        git(['remote', 'remove', 'origin']);
        await expect(resolvePlayerGuideSource('BRANCH', 'main', cwd)).rejects.toThrow();
    } finally {
        await fs.rm(cwd, { recursive: true, force: true });
    }
});
