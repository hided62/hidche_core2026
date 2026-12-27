import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { buildEngine, root, sourceDigest } from './runtime.mjs';
import { choiceSets, makeRunner, matchupPlan, suites } from './matchup-design.mjs';

async function run() {
    const string = { type: 'string' };
    const { values } = parseArgs({
        options: {
            out: string,
            samples: string,
            seed: string,
            jobs: string,
            suite: string,
            tech: string,
            gold: string,
        },
    });
    const { suite = 'field', seed = 'niches-v1' } = values;
    const samples = Number(values.samples ?? 64);
    const jobs = Number(values.jobs ?? 2);
    const list = (input) => input.split(',').map((s) => (/^\d+$/.test(s) ? Number(s) : NaN));
    const techs = list(values.tech ?? '0,1000,2000,3000');
    const gold = values.gold === undefined ? undefined : list(values.gold);
    if (!Object.hasOwn(suites, suite)) throw new Error('Unknown suite');
    if (!Number.isSafeInteger(samples) || samples < 2 || samples > 1024) throw new Error('--samples must be 2..1024');
    if (!Number.isSafeInteger(jobs) || jobs < 1 || jobs > 8) throw new Error('--jobs must be 1..8');
    if (techs.some((n) => !Number.isInteger(n) || n < 0 || n > 12000) || new Set(techs).size !== techs.length)
        throw new Error('Invalid tech levels');
    const out = path.resolve(root, values.out ?? 'test-results/balance-lab/matchups');
    const mapPath = path.join(root, 'resources/map/map_che.json');
    const sourceHash = await sourceDigest();
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    const commit = git('rev-parse', 'HEAD');
    const dirty = Boolean(git('status', '--porcelain'));
    buildEngine();
    const logic = await import('../../packages/logic/dist/index.js');
    const mapText = await readFile(mapPath, 'utf8');
    const map = JSON.parse(mapText);
    const unitSet = logic.parseUnitSetDefinition(
        JSON.parse(await readFile(path.join(root, 'resources/unitset/unitset_che.json'), 'utf8'))
    );
    const stages = techs.map((tech) => choiceSets(logic, unitSet, map, tech));
    const plan = matchupPlan(stages, suite, gold);
    const digest = (s) => createHash('sha256').update(s).digest('hex');
    const manifest = {
        version: 'che-matchups-v1',
        suite,
        seed,
        samples,
        techs,
        gold,
        cells: plan.length,
        battles: plan.length * samples,
        commit,
        dirty,
        node: process.version,
        sourceHash,
        mapHash: digest(mapText),
        fields: ['attackerDead', 'defenderDead', 'attackerRice', 'defenderRice', 'wallDamage', 'conquered'],
        completed: false,
    };
    await mkdir(path.dirname(out), { recursive: true });
    await mkdir(out);
    const save = () => writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
    await save();
    console.error(JSON.stringify(manifest));
    const rows = new Array(plan.length);
    let done = 0;
    const workers = Array.from(
        { length: jobs },
        (_, k) =>
            new Worker(new URL(import.meta.url), {
                workerData: {
                    unitSet,
                    samples,
                    seed,
                    plan: plan.flatMap((cell, i) => (i % jobs === k ? [{ i, cell }] : [])),
                },
            })
    );
    try {
        await Promise.all(
            workers.map(
                (worker) =>
                    new Promise((resolve, reject) => {
                        worker.on('message', ({ i, row }) => {
                            rows[i] = row;
                            if (++done % 250 === 0) console.error(done, '/', plan.length);
                        });
                        worker.once('error', reject);
                        worker.once('exit', (code) => (code ? reject(new Error('Worker exit ' + code)) : resolve()));
                    })
            )
        );
    } finally {
        await Promise.all(workers.map((w) => w.terminate()));
    }
    if (done !== rows.length || rows.includes(undefined)) throw new Error('Missing results');
    if (sourceHash !== (await sourceDigest()) || mapText !== (await readFile(mapPath, 'utf8')))
        throw new Error('Simulation sources changed during measurement');
    const raw = JSON.stringify({ stages, units: unitSet.crewTypes.filter((u) => u.armType > 0), rows });
    await writeFile(path.join(out, 'matchups.json'), raw);
    manifest.digest = digest(raw);
    manifest.completed = true;
    await save();
    console.error('Completed', manifest.battles, manifest.digest);
}

if (isMainThread) await run();
else {
    const logic = await import('../../packages/logic/dist/index.js');
    const { CommandResolver } = await import('../../packages/logic/dist/src/actions/turn/general/che_징병.js');
    const { unitSet, samples, seed, plan } = workerData;
    const runner = await makeRunner(logic, CommandResolver, unitSet);
    for (const { i, cell } of plan) parentPort.postMessage({ i, row: runner.measure(cell, seed, samples) });
}
