import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import prettier from 'prettier';
import { composeScenarioResource } from '../../app/game-engine/src/scenario/scenarioComposition.ts';

const workspaceRoot = process.cwd();
const scopes = [
    {
        id: 'general',
        title: '장수 커맨드',
        directory: path.join(workspaceRoot, 'packages', 'logic', 'src', 'actions', 'turn', 'general'),
        registry: path.join(workspaceRoot, 'packages', 'logic', 'src', 'actions', 'turn', 'general', 'index.ts'),
        registryName: 'GENERAL_TURN_COMMAND_KEYS',
    },
    {
        id: 'nation',
        title: '국가 커맨드',
        directory: path.join(workspaceRoot, 'packages', 'logic', 'src', 'actions', 'turn', 'nation'),
        registry: path.join(workspaceRoot, 'packages', 'logic', 'src', 'actions', 'turn', 'nation', 'index.ts'),
        registryName: 'NATION_TURN_COMMAND_KEYS',
    },
];

const readQuoted = (source, pattern) => source.match(pattern)?.[1] ?? null;

const parseRegistry = (source, registryName) => {
    const arrayBody = source.match(new RegExp(`export const ${registryName} = \\[([\\s\\S]*?)\\] as const;`))?.[1];
    if (!arrayBody) {
        throw new Error(`명령 등록부를 찾을 수 없습니다: ${registryName}`);
    }
    return Array.from(arrayBody.matchAll(/['"]([^'"]+)['"]/g), (match) => match[1]);
};

// 게임 명령표처럼 거리 등 조건에 따른 안내를 우선하고 고정 선행 턴에는 완료 턴을 더한다.
const readDuration = (source, key) => {
    const hint = readQuoted(source, /getTurnDurationHint\(\): string\s*\{\s*return '([^']+)'/);
    if (hint) return hint;
    const research = source.match(/\bpreReqTurn:\s*(\d+)/)?.[1];
    if (research) return `${Number(research) + 1}턴`;
    if (!source.includes('getPreReqTurn(')) return '1턴';
    const value = source.match(/getPreReqTurn\(\): number\s*\{\s*return (\w+);/)?.[1];
    const fixed = Number(
        value && (/^\d+$/.test(value) ? value : source.match(new RegExp(`const ${value} = (\\d+);`))?.[1])
    );
    if (!Number.isInteger(fixed)) throw new Error(`소요 턴을 확인할 수 없습니다: ${key}`);
    return `${fixed + 1}턴`;
};

const parseCommand = async (scope, key) => {
    const sourcePath = path.join(scope.directory, `${key}.ts`);
    const source = await fs.readFile(sourcePath, 'utf8');
    const actionName =
        readQuoted(source, /const ACTION_NAME\s*=\s*['"]([^'"]+)['"]/) ??
        readQuoted(source, /public (?:override )?readonly name(?:\s*:\s*string)?\s*=\s*['"]([^'"]+)['"]/) ??
        readQuoted(source, /const CONFIG[\s\S]*?\bname:\s*['"]([^'"]+)['"]/) ??
        readQuoted(source, /const DEFAULT_CONFIG[\s\S]*?\bname:\s*['"]([^'"]+)['"]/) ??
        readQuoted(source, /(?:super|createEventResearchCommand)\([\s\S]*?\{[\s\S]*?\bname:\s*['"]([^'"]+)['"]/);
    const category =
        readQuoted(source, /export const commandSpec[\s\S]*?\bcategory:\s*['"]([^'"]+)['"]/) ??
        (key.startsWith('event_') ? '특수' : null);
    const reqArg =
        source.match(/export const commandSpec[\s\S]*?\breqArg:\s*(true|false)/)?.[1] ??
        (key.startsWith('event_') ? 'false' : null);
    if (!actionName || !category || !reqArg) {
        throw new Error(
            `${path.relative(workspaceRoot, sourcePath)}에서 문서 메타데이터를 읽지 못했습니다: ` +
                JSON.stringify({ actionName, category, reqArg })
        );
    }

    const suffix = key === 'cr_건국' ? '-거울세계' : '';
    return {
        key,
        id: `${scope.id}-${actionName.replaceAll(' ', '')}${suffix}`,
        name: actionName,
        category,
        needsInput: reqArg === 'true',
        duration: readDuration(source, key),
    };
};

const escapeCell = (value) => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');

// 문서 전용 빌드는 API·엔진 번들 없이 실행된다. 화면 분류와 프로필이 어긋나면 누락시키지 않고 실패한다.
const readMenu = (source, scope) => {
    const name = `REF_${scope.toUpperCase()}_COMMAND_GROUPS`;
    const body = source.split(`const ${name} = [`)[1]?.split('] as const')[0];
    if (!body) throw new Error(`명령 선택기 분류를 찾을 수 없습니다: ${name}`);
    return Object.fromEntries(
        Array.from(body.matchAll(/category:\s*'([^']+)',\s*commands:\s*\[([^\]]+)\]/g), ([, category, keys]) => [
            category,
            Array.from(keys.matchAll(/'([^']+)'/g), ([, key]) => key),
        ])
    );
};

const readScenario = (id) =>
    composeScenarioResource(`scenario_${id}.json`, async (resource) =>
        JSON.parse(await fs.readFile(path.join(workspaceRoot, 'resources/scenario', resource), 'utf8'))
    );

const commandLink = ({ name, id, duration }) =>
    `[${escapeCell(duration === '1턴' ? name : `${name}(${duration})`)}](./commands-and-timing.md#${id})`;

const renderMenu = (groups, commands) => {
    const rows = Object.entries(groups).map(([category, keys]) => {
        const entries = keys.map((key) => commands.get(key));
        const column = (needsInput) =>
            entries
                .filter((command) => command.needsInput === needsInput)
                .map(commandLink)
                .join(', ') || '—';
        return `| ${category} | ${column(false)} | ${column(true)} |`;
    });
    return `| 분류 | 입력 없음 | 대상·수량 등 입력 |
| --- | --- | --- |
${rows.join('\n')}`;
};

const renderRegistry = ({ scope, commands }) => {
    const rows = commands.map(
        ({ key, name, category, needsInput, duration }) =>
            `| \`${escapeCell(key)}\` | ${escapeCell(name)} | ${category} | ${needsInput ? '필요' : '없음'} | ${duration} |`
    );
    return `::: details ${scope.title} 등록부 · ${commands.length}개

| 내부 키 | 화면 이름 | 정의 분류 | 입력 | 소요 턴 표시 |
| --- | --- | --- | --- | --- |
${rows.join('\n')}

:::`;
};

export const collectCommandReference = async () => {
    const defaults = JSON.parse(await fs.readFile('resources/turn-commands/default.json', 'utf8'));
    const menu = await fs.readFile('app/game-api/src/turns/commandTable.ts', 'utf8');
    const small = await readScenario(1);
    const generated = [];
    for (const scope of scopes) {
        const registrySource = await fs.readFile(scope.registry, 'utf8');
        const keys = parseRegistry(registrySource, scope.registryName);
        const commands = await Promise.all(keys.map((key) => parseCommand(scope, key)));
        const byKey = new Map(commands.map((command) => [command.key, command]));
        const override = small.const[scope.id === 'general' ? 'availableGeneralCommand' : 'availableChiefCommand'];
        const groups = override ?? readMenu(menu, scope.id);
        const ordered = Object.values(groups).flat();
        if (!override) assert.deepEqual([...ordered].sort(), [...defaults[scope.id]].sort(), scope.title);
        assert.equal(new Set(ordered).size, ordered.length, scope.title);
        for (const key of ordered) assert.ok(byKey.has(key), `등록되지 않은 명령: ${key}`);
        generated.push({ scope, commands, byKey, groups, count: ordered.length, table: renderMenu(groups, byKey) });
    }
    return { small, generated };
};

export const generateCommandReference = async (outputPath, { player = false } = {}) => {
    const { small, generated } = await collectCommandReference();
    const [general, nation] = generated;
    const research = (await readScenario(912)).const.availableChiefCommand.연구;
    const researchByDuration = Map.groupBy(
        research.map((key) => nation.byKey.get(key)),
        (command) => command.duration
    );
    const researchList = [...researchByDuration]
        .map(
            ([turns, commands]) =>
                `- **${turns} 연속** · ${commands.map(({ name, id }) => `[${name}](./commands-and-timing.md#${id})`).join(', ')}`
        )
        .join('\n');

    const markdown = `---
title: 커맨드 전체 목록
pageClass: command-catalog
---

${player ? '' : '<!-- 이 파일은 tools/docs/generate-command-reference.mjs가 생성합니다. 직접 수정하지 말아 주세요. -->\n\n'}# 커맨드 전체 목록

**${small.title}** 기준 · [장수 명령](#general) · [국가 명령](#nation) · [시나리오별 차이](#special)

이름을 누르면 명령의 용도와 조건을 볼 수 있습니다. 괄호는 완료에 필요한 턴 수이며, 표시가 없으면 1턴입니다.
[실행 조건](./commands-and-timing.md)은 신분과 자원, 시기에 따라 달라집니다.

## 장수 커맨드 · ${general.count}개 {#general}

쌀 수입을 늘리려면 **내정 → 농지 개간**, 병사를 모으려면 **군사 → 모병**을 고릅니다.
다른 도시로 가는 **이동**은 인사에 있습니다.

${general.table}

## 국가 커맨드 · ${nation.count}개 {#nation}

국가 예턴은 직책과 권한에 따라 사용할 수 있습니다. 소속 장수에게 금이나 쌀을 보내려면
**인사 → 포상**, 다른 국가에 보내려면 **외교 → 원조**를 고릅니다.

${nation.table}

## 시나리오별 차이 {#special}

**무작위 세계·거울세계·대리전**에서는 임관할 국가나 따라갈 장수를 지정할 수 없습니다.
**무작위 국가로 임관**은 남고 **등용**과 **부대 탈퇴 지시**는 빠집니다.
장수의 **물자조달**은 국가에서 내정으로 옮겨집니다.

### 무작위 세계

- 장수의 ${commandLink(general.byKey.get('che_무작위건국'))}이 일반 건국을 대신합니다. 건국할 도시는 조건에 맞는 후보 중에서 정해집니다.
- 국가의 ${commandLink(nation.byKey.get('che_무작위수도이전'))}은 남은 횟수가 있을 때 공백지 중 한 곳으로 수도를 옮깁니다. 기존 **천도**도 있습니다.

### 거울세계

- 장수의 ${commandLink(general.byKey.get('cr_맹훈련'))}은 훈련과 사기를 함께 올립니다. ${commandLink(general.byKey.get('cr_건국'))}은 이름이 같지만 현재 도시가 공백지인지 확인합니다.
- 국가의 ${commandLink(nation.byKey.get('cr_인구이동'))}은 보급이 이어진 인접 아군 도시로 주민을 옮깁니다. **증축·감축**은 목록에서 빠집니다.

### 다병종의 국가 연구 {#research}

다병종의 국가 명령에는 **병종 연구**가 있습니다. 장수의 내정 명령인 **기술 연구**와 구분하세요.
같은 연구를 완료 턴까지 연속으로 진행해야 합니다.

${researchList}

### 대리전

장수 명령에서 **거병·건국·선양·해산**이 빠집니다.
국가 명령에서도 선전포고·종전 제의 등 외교 항목을 사용할 수 없습니다.

## 기본 예턴 밖의 행동 {#other}

**등용 수락**은 받은 등용장에서, **접경 귀환**은 내 정보 화면에서 진행합니다.
훈련을 이어 가는 **전투태세**와 군주 자리를 노리는 **모반시도**는 별도 설정이 있어야 예턴에 표시됩니다.
${
    player
        ? ''
        : `
## 개발자용 명령 등록부

시나리오 설정과 관계없이 등록된 동작을 모두 담았습니다. 아래 정의 분류는 실제 메뉴와 다를 수 있습니다.
기본 목록은 \`resources/turn-commands/default.json\`과 시나리오 설정, 분류는
\`app/game-api/src/turns/commandTable.ts\`를 따릅니다.
\`packages/logic/src/actions/turn/\` 아래 명령을 수정한 뒤 \`pnpm docs:generate\`로 갱신하세요.

${generated.map(renderRegistry).join('\n\n')}
`
}`;
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, await prettier.format(markdown, { parser: 'markdown' }), 'utf8');
    console.log(
        `generated ${path.relative(workspaceRoot, outputPath)} (${small.title}: ${general.count} general, ${nation.count} nation)`
    );
};
