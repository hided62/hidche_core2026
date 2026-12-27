import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Parser } from 'htmlparser2';
import { build } from 'vitepress';
import { generateCommandReference } from './command-reference.mjs';
import { pages } from './player-config.mjs';
import { catalogPages } from './guide-search.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(here, '../../docs/user');
const root = await fs.mkdtemp(path.join(here, '.player-'));
const target = path.resolve(here, '../../app/gateway-frontend/.player-docs/dist');

// VitePress의 테마 초기화와 페이지 데이터를 외부 파일로 분리해 인라인 JS 없이 실행한다.
const externalizeScripts = async (html, dist) => {
    const assets = new Map();
    const document = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/giu, (tag, attrs, body) => {
        if (/\bsrc=/iu.test(attrs)) return tag;
        if (
            !/^(?: id="check-(?:dark-mode|mac-os)")?$/u.test(attrs) ||
            (!attrs && !body.startsWith('window.__VP_HASH_MAP__='))
        ) {
            throw new Error('Unexpected inline guide script');
        }
        const digest = createHash('sha256').update(body).digest('hex');
        const file = `init-${digest.slice(0, 16)}.${digest.slice(16, 24)}.js`;
        assets.set(file, body);
        return `<script${attrs} src="/docs/assets/${file}"></script>`;
    });
    await Promise.all([...assets].map(([file, body]) => fs.writeFile(path.join(dist, 'assets', file), body)));
    const policy = "script-src 'self'; object-src 'none'; base-uri 'none'";
    return document.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`);
};

// 공개 HTML과 VitePress 로컬 검색에서 실제로 이동할 수 있는 페이지와 앵커를 비교한다.
// 검색 모듈은 빌드 컨테이너에서만 읽으며 운영 controller는 빌드 결과의 코드를 실행하지 않는다.
const verifyLinks = async (dist) => {
    const origin = 'https://guide.invalid';
    const anchors = new Map();
    const links = new Set();
    for (const page of pages) {
        const pathname = page === 'index' ? '/docs/' : '/docs/' + page;
        const ids = new Set();
        const parser = new Parser({
            onopentag(name, attrs) {
                if (attrs.id) ids.add(attrs.id.normalize('NFC'));
                if (name !== 'a' || !attrs.href) return;
                const url = new URL(attrs.href, origin + pathname);
                if (url.protocol !== 'https:' || url.username || url.password)
                    throw new Error(`Invalid link in ${page}`);
                if (url.origin !== origin || url.pathname === '/gateway/') return;
                links.add(url.pathname + url.hash);
            },
        });
        parser.end(await fs.readFile(path.join(dist, page + '.html'), 'utf8'));
        anchors.set(pathname, ids);
    }
    const chunks = path.join(dist, 'assets/chunks');
    const matches = (await fs.readdir(chunks)).filter((file) => /^@localSearchIndexroot\.[\w-]{8}\.js$/u.test(file));
    if (matches.length !== 1) throw new Error('Expected one local guide index');
    const { default: searchIndex } = await import(pathToFileURL(path.join(chunks, matches[0])).href);
    const results = Object.values(JSON.parse(searchIndex).documentIds);
    if (new Set(results.map((url) => url.split('#')[0])).size !== pages.length)
        throw new Error('Incomplete guide search index');
    const indexed = new Set(results.map((url) => decodeURI(url).normalize('NFC')));
    for (const page of catalogPages) {
        const { entries } = JSON.parse(await fs.readFile(path.join(source, '.generated', page + '.json'), 'utf8'));
        for (const { id } of entries) {
            if (!indexed.has(`/docs/${page}#${id}`)) throw new Error(`Missing catalog search result: ${page}#${id}`);
        }
    }
    for (const target of new Set([...links, ...results])) {
        const [pathname, hash] = target.split('#');
        if (!anchors.has(pathname) || (hash && !anchors.get(pathname).has(decodeURIComponent(hash).normalize('NFC')))) {
            throw new Error(`Broken or non-player link: ${target}`);
        }
    }
    console.log(`Guide links: ${links.size}, search entries: ${results.length}`);
};

try {
    const configDir = path.join(root, '.vitepress');
    await fs.mkdir(configDir);
    await fs.writeFile(path.join(configDir, 'config.mjs'), "export { default } from '../../player-config.mjs';");
    await fs.cp(path.join(here, 'theme'), path.join(configDir, 'theme'), { recursive: true });
    for (const name of pages) {
        const output = path.join(root, `${name}.md`);
        if (name === 'command-catalog.generated') {
            await generateCommandReference(output, { player: true });
            continue;
        }
        const input = path.join(source, `${name}.md`);
        if (!(await fs.lstat(input)).isFile()) throw new Error(`Invalid player page: ${name}`);
        let text = await fs.readFile(input, 'utf8');
        if (name === 'sources') {
            const parts = text.split('<!-- handbook-only -->');
            if (parts.length !== 2) throw new Error('Missing handbook boundary in sources.md');
            text = parts[0];
        }
        if (/<!--\s*@include:|(?:packages|app)\/(?:game-|logic\/)|\.\.\//u.test(text)) {
            throw new Error(`Unexpected internal reference in ${name}`);
        }
        await fs.writeFile(output, text);
    }
    await build(root);
    const dist = path.join(configDir, 'dist');
    // 아이콘이 없을 때도 VitePress가 이 파일을 링크한다. 호스트는 빈 200을 404로 처리한다.
    const icons = path.join(dist, 'vp-icons.css');
    if ((await fs.stat(icons)).size === 0) await fs.writeFile(icons, '@charset "UTF-8";\n');

    const htmlFiles = (await fs.readdir(dist)).filter((file) => file.endsWith('.html')).sort();
    const expected = [...pages, '404'].map((name) => `${name}.html`).sort();
    if (htmlFiles.join(',') !== expected.join(',')) throw new Error('Unexpected player guide pages');
    for (const name of htmlFiles) {
        const file = path.join(dist, name);
        const html = await fs.readFile(file, 'utf8');
        if (!html.includes('src="/docs/assets/')) throw new Error(`Invalid guide base: ${name}`);
        await fs.writeFile(file, await externalizeScripts(html, dist));
    }
    await verifyLinks(dist);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.rm(target, { recursive: true, force: true });
    await fs.rename(dist, target);
    console.log(`Player guide: ${pages.length} pages built at ${path.relative(process.cwd(), target)}`);
} finally {
    await fs.rm(root, { recursive: true, force: true });
}
