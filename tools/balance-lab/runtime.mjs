import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const root = fileURLToPath(new URL('../../', import.meta.url));

export function buildEngine() {
    // Build before importing; a previous branch's dist must never become measurement evidence.
    for (const pkg of ['common', 'logic']) {
        execFileSync('pnpm', ['--filter', `@sammo-ts/${pkg}`, 'build'], {
            cwd: root,
            stdio: ['ignore', 'ignore', 'pipe'],
        });
    }
}

async function hashTree(directories) {
    const hash = createHash('sha256');
    const walk = async (relative) => {
        for (const entry of (await readdir(path.join(root, relative), { withFileTypes: true })).sort((a, b) =>
            a.name.localeCompare(b.name)
        )) {
            const child = path.join(relative, entry.name);
            if (entry.isDirectory()) await walk(child);
            else if (entry.isFile()) hash.update(child).update(await readFile(path.join(root, child)));
        }
    };
    for (const dir of directories) await walk(dir);
    return hash.digest('hex');
}

export const sourceDigest = () =>
    hashTree(['packages/common/src', 'packages/logic/src', 'resources/unitset', 'tools/balance-lab']);
