import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

export const catalogPages = [
    'personalities',
    'traits',
    'national-traits',
    'equipment',
    'troops',
    'scenarios',
    'commands-and-timing',
];

// VitePress의 로컬 검색은 Vue의 SSR 결과를 읽지 않는다. 도감과 같은 자료로 검색용 절을 만든다.
// 각 결과의 실재 여부는 공개 빌드가 완성된 HTML의 id와 대조한다.
export async function renderGuideSearch(source, env, md) {
    const html = md.render(source, env);
    if (env.frontmatter?.search === false) return '';
    const page = basename(env.relativePath, '.md');
    if (!catalogPages.includes(page) || !source.includes('<GuideCatalog')) return html;
    const file = new URL(`../../docs/user/.generated/${page}.json`, import.meta.url);
    const { entries } = JSON.parse(await readFile(file, 'utf8'));
    const escape = md.utils.escapeHtml;
    return (
        html +
        entries
            .map(({ id, name, group, summary, facts, shelves, tags }) => {
                let label = name;
                if (page === 'scenarios') label = name.replace(/^【[^】]+】\s*/u, '');
                if (
                    page === 'troops' &&
                    !shelves.includes('기본 병종') &&
                    entries.some((row) => row.name === name && row.id !== id)
                )
                    label = `${name} · ${shelves.join('·')}`;
                if (page === 'commands-and-timing')
                    label = `${name} · ${name === '건국' && facts['시나리오'] ? facts['시나리오'] : group}`;
                const body = [group, name, summary, ...tags, ...shelves, ...Object.values(facts)].join(' ');
                return `<h2>${escape(label)}<a href="#${escape(id)}"></a></h2><p>${escape(body)}</p>`;
            })
            .join('')
    );
}
