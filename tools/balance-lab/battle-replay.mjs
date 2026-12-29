import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { buildPlan, makePayload, nativeBuild } from './design.mjs';

// 두 checkout에서 같은 실험 설계를 쓴다. 게임 모듈과 자원만 현재 작업 디렉터리에서 읽는다.
const suites = ['families', 'tiers', 'interactions', 'units', 'traits', 'nations', 'items'];
const { values } = parseArgs({ options: { suite: { type: 'string' }, 'ref-fixtures': { type: 'boolean' } } });
if (values.suite !== undefined && ![...suites, 'unitsets'].includes(values.suite)) throw new Error('Unknown suite');
if (values['ref-fixtures'] && values.suite === 'unitsets') {
    throw new Error('The PHP battle trace uses the CHE unit set only.');
}
const build = async (name) => {
    execFileSync('pnpm', ['--filter', `@sammo-ts/${name}`, 'build'], { stdio: ['ignore', 'ignore', 'inherit'] });
    return import(pathToFileURL(path.resolve('packages', name, 'dist/index.js')).href);
};
const { RandUtil, LiteHashDRBG } = await build('common');
const logic = await build('logic');
const readUnitSet = async (file) =>
    logic.parseUnitSetDefinition(JSON.parse(await readFile(path.join('resources/unitset', file), 'utf8')));

function replay(unitSet, suite, cell) {
    const payload = makePayload(unitSet, cell, '');
    const seed = ['battle-replay-v1', suite, cell.id, cell.key].join('|');
    if (values['ref-fixtures']) {
        // PHP 추적기는 한 행에 한 전투를 실행하며 병종·전투 설정을 직접 읽는다.
        const { time, ...fixture } = payload;
        delete fixture.unitSet;
        delete fixture.config;
        console.log(JSON.stringify({ ...fixture, seed, startYear: time.startYear }));
        return;
    }

    // 첫 seed를 다시 실행해 한 요청 내의 상태 누출도 드러낸다.
    payload.seeds = [seed, seed + '-1', seed];
    payload.repeatCnt = payload.seeds.length;
    const digest = createHash('sha256');
    let battleDigest;
    let firstBattle;
    const record = (kind, data) => {
        const row = JSON.stringify([kind, data]) + '\n';
        digest.update(row);
        battleDigest?.update(row);
    };
    record('order', logic.processBattleSimJob({ ...payload, action: 'reorder' }));
    let battles = 0;
    const result = logic.processBattleSimJob(payload, {
        rngFactory(currentSeed) {
            assert.equal(currentSeed, payload.seeds[battles]);
            battleDigest = createHash('sha256');
            record('seed', currentSeed);
            const rng = LiteHashDRBG.build(currentSeed);
            const observe =
                (method) =>
                (...args) => {
                    const value = rng[method](...args);
                    record('rng', [method, args, value]);
                    return value;
                };
            return new RandUtil({
                getMaxInt: () => rng.getMaxInt(),
                nextBytes: observe('nextBytes'),
                nextBits: observe('nextBits'),
                nextInt: observe('nextInt'),
                nextFloat1: observe('nextFloat1'),
            });
        },
        trace: (event) => record('trace', event),
        onBattleResolved: (outcome) => {
            record('outcome', outcome);
            const hash = battleDigest.digest('hex');
            battleDigest = undefined;
            if (battles === 0) firstBattle = hash;
            if (battles === 2) assert.equal(hash, firstBattle, `Repeated seed diverged: ${seed}`);
            battles++;
        },
    });
    assert.equal(result.result, true);
    assert.equal(battles, payload.repeatCnt);
    record('summary', result);
    console.log(JSON.stringify({ suite, id: cell.id, key: cell.key, sha256: digest.digest('hex') }));
}

// CHE 전용 병종 번호나 장비를 가정하지 않고 세트마다 실제 존재하는 병종끼리 비교한다.
if (values.suite === 'unitsets') {
    const files = (await readdir('resources/unitset')).filter((file) => /^unitset_.+\.json$/.test(file)).sort();
    assert.ok(files.length);
    for (const file of files) {
        const unitSet = await readUnitSet(file);
        const units = unitSet.crewTypes.filter((unit) => unit.armType > 0);
        assert.ok(units.length, file);
        assert.ok(
            unitSet.crewTypes.some((unit) => unit.id === 1000 && unit.armType === 0),
            file
        );
        for (const { id: unit } of units) {
            const run = (opponent, mode) =>
                replay(unitSet, 'unitsets', {
                    id: `${unitSet.id}/${unit}/${mode}/${opponent}`,
                    key: unitSet.id,
                    unit,
                    opponent,
                    mode,
                    role: 'attack',
                    build: nativeBuild(unit),
                    opponentBuild: nativeBuild(opponent),
                });
            run(unit, 'siege');
            for (const { id: opponent } of units) {
                run(opponent, 'field');
                run(opponent, 'line');
            }
        }
    }
} else {
    const unitSet = await readUnitSet('unitset_che.json');
    const catalog = {
        units: unitSet.crewTypes.filter((unit) => unit.armType > 0),
        items: await logic.loadItemModules([...logic.ITEM_KEYS]),
        war: await logic.loadWarTraitModules([...logic.WAR_TRAIT_KEYS]),
        nations: await logic.loadNationTraitModules([...logic.NATION_TRAIT_KEYS]),
    };
    for (const suite of values.suite ? [values.suite] : suites) {
        const cells = buildPlan(catalog, suite);
        assert.ok(cells.length > 0, `Empty suite: ${suite}`);
        for (const cell of cells) replay(unitSet, suite, cell);
    }
}
