import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
    defaultGlobalNavigation,
    nationNavigation,
    quickNavigation,
} from '../../app/game-frontend/src/components/main/mainNavigation.js';

void test('메인 메뉴 안내에 펼침 메뉴와 모바일 빠른 이동을 포함한 기본 항목이 모두 있다', async () => {
    const guide = await readFile(new URL('../../docs/user/nation-and-features.md', import.meta.url), 'utf8');
    const compact = (label: string) => label.replaceAll(/\s/gu, '');
    const text = compact(guide);
    const check = (label: string) => assert.ok(text.includes(compact(label)), label);
    for (const entry of [...defaultGlobalNavigation, ...nationNavigation]) {
        check(entry.kind === 'split' ? entry.main.label : entry.label);
        if (entry.kind === 'link') continue;
        for (const item of entry.items) {
            if (item.kind === 'link') check(item.label);
        }
    }
    for (const item of quickNavigation) {
        if (item.label) check(item.label);
    }
});
