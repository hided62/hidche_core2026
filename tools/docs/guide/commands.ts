import assert from 'node:assert/strict';
import type { ScenarioTurnCommandProfileResolution } from '@sammo-ts/logic/actions/turn/commandProfile.js';
import type { GuideCollection, GuideEntry } from '../../../docs/user/guide/fieldGuide.js';
import { collectCommandReference } from '../command-reference.mjs';
import { primary } from './catalogs.js';
import { commandNotes } from './command-notes.js';

type CommandScope = 'general' | 'nation';
interface Command {
    id: string;
    name: string;
    duration: string;
    needsInput: boolean;
}
interface Reference {
    groups: Record<string, string[]>;
    byKey: Map<string, Command>;
}
type ReferenceBook = Record<CommandScope, Reference>;

export async function readCommandBook(): Promise<ReferenceBook> {
    const { generated } = await collectCommandReference();
    const [general, nation] = generated;
    assert.ok(general?.scope.id === 'general' && nation?.scope.id === 'nation');
    return { general, nation };
}

export interface ScenarioOrders extends ScenarioTurnCommandProfileResolution {
    title: string;
}

// 일람 표와 같은 화면 이름·분류를 사용하되 실제 시나리오에 들어 있는 명령만 싣는다.
export function describeCommands(book: ReferenceBook, orders: ScenarioOrders[]): GuideCollection {
    const entries: GuideEntry[] = [];
    const extra = '특수 시나리오';
    const used = new Set<string>();
    for (const scope of ['general', 'nation'] as const) {
        const { byKey, groups } = book[scope];
        const basic = Object.values(groups).flat();
        const profiles = orders.map(({ profile, title, generalGroups, nationGroups }) => ({
            title,
            keys: new Set<string>(profile[scope]),
            menus: scope === 'general' ? generalGroups : nationGroups,
        }));
        assert.deepEqual(new Set(basic), profiles[0]?.keys);
        const all = new Set([...basic, ...profiles.flatMap((p) => [...p.keys])]);
        for (const key of all) {
            const command = byKey.get(key);
            assert.ok(command, `명령 정보 확인 필요: ${key}`);
            const { name, id, duration, needsInput } = command;
            const baseMenu = Object.entries(groups).find(([, keys]) => keys.includes(key))?.[0];
            const present = profiles.filter((p) => p.keys.has(key));
            const category =
                baseMenu ?? present[0]?.menus?.find((group) => group.commands.some((item) => item === key))?.category;
            assert.ok(category, `명령 분류 확인 필요: ${key}`);
            const facts: Record<string, string> = {
                분류: category,
                입력: needsInput ? '필요' : '없음',
                소요: duration,
            };
            if (!baseMenu) facts['시나리오'] = present.map((p) => p.title).join(' · ');
            if (baseMenu) {
                const others = profiles.filter((p) => !p.keys.has(key));
                const replacements = others.filter((p) =>
                    [...p.keys].some((candidate) => byKey.get(candidate)?.name === name)
                );
                const missing = others.filter((p) => !replacements.includes(p));
                if (missing.length) facts['제외'] = missing.map((p) => p.title).join(' · ');
                if (replacements.length) facts['규칙 변경'] = replacements.map((p) => p.title).join(' · ');
            }
            const research = key.startsWith('event_') && name.endsWith(' 연구');
            const summary = research
                ? `${name.slice(0, -3)} 병종을 개방하는 국가 연구입니다. 군주가 금과 쌀을 준비해 ${duration} 연속으로 진행합니다. 완료 뒤에도 모집에 필요한 기술과 영토 조건을 확인하세요.`
                : commandNotes[key];
            assert.ok(summary, `명령 설명 확인 필요: ${key}`);
            used.add(key);
            entries.push({
                id,
                name,
                group: scope === 'general' ? '장수 명령' : '국가 명령',
                summary,
                facts,
                shelves: [baseMenu ? primary : extra],
                tags: [category],
            });
        }
    }
    for (const key of Object.keys(commandNotes)) assert.ok(used.has(key), `명령이 사라졌습니다: ${key}`);
    return { shelves: [primary, extra], entries };
}
