import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import type { FrontendArtifactManager } from './frontendArtifactManager.js';
import { playerGuidePages, previousPlayerGuidePages, originalPlayerGuidePages } from './playerGuidePages.js';
import { RELEASE_CONTROLLER_PROTOCOL } from './releaseManifest.js';
import { resolveWorkspaceRoot } from './workspaceRoot.js';

const execute = promisify(execFile);

// 같은 출처에서 JS를 실행하므로 검토된 main 이력을 확인한 직후 전체 SHA로 고정한다.
export async function resolvePlayerGuideSource(
    mode: 'BRANCH' | 'COMMIT',
    ref: string,
    cwd = resolveWorkspaceRoot(process.env.GATEWAY_WORKSPACE_ROOT ?? import.meta.dirname)
): Promise<string> {
    if (mode === 'BRANCH' ? ref !== 'main' : !/^[0-9a-f]{40}$/u.test(ref)) {
        throw new Error('Invalid guide source.');
    }
    const git = async (...args: string[]) =>
        (
            await execute('git', args, {
                cwd,
                timeout: 15000,
                maxBuffer: 256 * 1024,
                env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
            })
        ).stdout.trim();
    await git('fetch', '--quiet', '--no-tags', 'origin', 'refs/heads/main:refs/remotes/origin/main');
    const head = await git('rev-parse', '--verify', 'refs/remotes/origin/main^{commit}');
    const sha = mode === 'BRANCH' ? head : ref;
    if (sha !== head) {
        if ((await git('cat-file', '-t', sha)) !== 'commit') throw new Error('Expected a guide commit.');
        await git('merge-base', '--is-ancestor', sha, head);
    }
    const manifest: unknown = JSON.parse(await git('show', `${sha}:release-manifest.json`));
    if (
        !manifest ||
        typeof manifest !== 'object' ||
        !('controllerProtocol' in manifest) ||
        manifest.controllerProtocol !== RELEASE_CONTROLLER_PROTOCOL ||
        !('components' in manifest) ||
        !Array.isArray(manifest.components) ||
        !manifest.components.includes('player-docs')
    ) {
        throw new Error('Guide build not supported.');
    }
    return sha;
}

const pageSets = [playerGuidePages, previousPlayerGuidePages, originalPlayerGuidePages].map((pages) => ({
    pages,
    files: new Set(['404.html', 'vp-icons.css', 'hashmap.json', ...pages.map((page) => `${page}.html`)]),
}));
const asset = /^assets\/(?:chunks\/)?[@A-Za-z0-9_.-]+\.[A-Za-z0-9_-]{8}(?:\.lean)?\.(?:js|css|woff2)$/u;

export interface VerifiedPlayerDocs {
    releaseId: string;
    home: string;
    page: string;
    js: string;
    script: string;
}

// 실제 게시될 복사본에서 파일과 검색용 자산을 검사한다. 전체판의 dist를 잘못 지정해도 공개하지 않는다.
export async function verifyPlayerDocs(
    manager: FrontendArtifactManager,
    releaseId: string
): Promise<VerifiedPlayerDocs> {
    const { releasePath, files } = await manager.verifyRelease('docs', releaseId);
    const set = new Set(files);
    const edition = pageSets.find(({ files: required }) => [...required].every((name) => set.has(name)));
    if (!edition) throw new Error('Missing guide files.');
    for (const file of files) {
        if (!edition.files.has(file) && !asset.test(file)) throw new Error(`Unexpected guide file: ${file}`);
        if (file.endsWith('.woff2')) continue;
        const content = await fs.readFile(path.join(releasePath, file), 'utf8');
        if (
            /\/(?:developer|architecture)\/|\/(?:release-operations|admin-console|play-audit-operations)\b|packages\/logic\/src|내부 키/u.test(
                content
            )
        ) {
            throw new Error(`Non-player content in ${file}`);
        }
        if (file.endsWith('.html')) {
            if (!content.includes(`http-equiv="Content-Security-Policy" content="script-src 'self';`)) {
                throw new Error(`Missing guide script policy in ${file}`);
            }
            for (const [, attrs, body] of content.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/giu)) {
                const src = attrs?.match(/\bsrc="\/docs\/(assets\/[^"]+\.js)"/u)?.[1];
                if (!src || !set.has(src) || body) throw new Error(`Invalid guide script in ${file}`);
            }
        }
    }
    const read = (filename: string) => fs.readFile(path.join(releasePath, filename), 'utf8');
    const map: unknown = JSON.parse(await read('hashmap.json'));
    if (!map || typeof map !== 'object' || Object.keys(map).length !== edition.pages.length)
        throw new Error('Invalid guide page map.');
    for (const page of edition.pages) {
        const filename = `${page}.md`;
        const hash = Object.getOwnPropertyDescriptor(map, filename)?.value;
        if (
            typeof hash !== 'string' ||
            !set.has(`assets/${filename}.${hash}.js`) ||
            !set.has(`assets/${filename}.${hash}.lean.js`)
        ) {
            throw new Error(`Invalid guide page bundle: ${page}`);
        }
    }
    if (!files.some((file) => file.startsWith('assets/chunks/@localSearchIndexroot.')))
        throw new Error('Missing guide search index.');
    const home = await read('index.html');
    const js = home.match(/<script\b[^>]*\bsrc="\/docs\/(assets\/app\.[\w-]+\.js)"/u)?.[1];
    if (!js || !set.has(js)) throw new Error('Missing guide application bundle.');
    return { releaseId, home, page: await read('time-and-turns.html'), js, script: await read(js) };
}
