import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { parseArgs } from 'node:util';
import { buildEngine, root, sourceDigest } from './runtime.mjs';
import { AXES, SURVEY_VERSION, battleCases } from './survey-design.mjs';
import { compareScores, scoreSurvey, validateWeights } from './opportunities.mjs';
import { renderReport } from './survey-report.mjs';

const string = { type: 'string' };
const { values } = parseArgs({
    options: {
        axes: string,
        unitset: string,
        'max-tech': string,
        samples: string,
        seed: string,
        jobs: string,
        wins: string,
        'attack-goal': string,
        weights: string,
        baseline: string,
        from: string,
        out: string,
        plan: { type: 'boolean' },
        help: { type: 'boolean' },
    },
});
if (values.help) {
    console.log(`pnpm balance:survey --out <새 디렉터리> [--plan] [--axes ${AXES.join(',')}]
  [--unitset che] [--max-tech 12] [--seed balance-v1] [--samples 16] [--jobs 2]
  [--wins 0] [--attack-goal exchange|loss|line-loss]
  [--weights <JSON>] [--baseline <비교할 실행 디렉터리>]
pnpm balance:survey --from <기존 실행 디렉터리> --out <새 디렉터리> [--weights <JSON>] [--baseline <디렉터리>]`);
    process.exit(0);
}
const integer = (name, fallback, min, max) => {
    const n = Number(values[name] ?? fallback);
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`--${name} must be ${min}..${max}`);
    return n;
};
const read = async (name) => JSON.parse(await readFile(path.resolve(root, name), 'utf8'));
const digest = (text) => createHash('sha256').update(text).digest('hex');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const out = path.resolve(root, values.out ?? 'test-results/balance-lab/survey');
const save = (file, data) =>
    writeFile(path.join(out, file), typeof data === 'string' ? data : JSON.stringify(data, null, 2));
const config = values.weights ? await read(values.weights) : {};

async function load(directory) {
    const manifest = await read(path.join(directory, 'manifest.json'));
    if (!manifest.completed || manifest.version !== SURVEY_VERSION || manifest.mode !== 'measure')
        throw new Error('Expected a completed survey measurement');
    const raw = await readFile(path.resolve(root, directory, 'measurements.json'), 'utf8');
    if (digest(raw) !== manifest.digest) throw new Error('Survey checksum mismatch');
    return JSON.parse(raw);
}

function checkComparable(left, right) {
    const protocol = ({ catalog, run, plan }) => ({
        version: run.version,
        seed: run.seed,
        samples: run.samples,
        unitSet: catalog.unitSet,
        maxTechLevel: catalog.maxTechLevel,
        fixedTech: catalog.fixedTech,
        builds: catalog.builds,
        plan,
        groups: catalog.groups.map((g) => [g.id, g.choices.map((c) => [c.key, c.unit, c.tech, c.control, c.hidden])]),
    });
    if (JSON.stringify(protocol(left)) !== JSON.stringify(protocol(right)))
        throw new Error('Incompatible survey design, seed or samples');
}

async function measure(catalog, options, jobs) {
    const groups = catalog.groups;
    const bins = Array.from({ length: Math.min(jobs, groups.length) }, () => ({ ids: [], load: 0 }));
    // 후보가 많은 슬롯을 먼저 나누되 결과 순서와 seed에는 worker 수를 쓰지 않는다.
    for (const group of groups.toSorted((a, b) => b.choices.length - a.choices.length)) {
        const bin = bins.reduce((a, b) => (a.load <= b.load ? a : b));
        bin.ids.push(group.id);
        bin.load += group.choices.length;
    }
    const rows = new Map();
    const workers = bins.map(
        ({ ids }) =>
            new Worker(new URL('./survey-worker.mjs', import.meta.url), {
                workerData: { ...options, ids },
            })
    );
    try {
        await Promise.all(
            workers.map(
                (worker) =>
                    new Promise((resolve, reject) => {
                        worker.on('message', ({ id, rows: result }) => {
                            rows.set(id, result);
                            console.error(`[${rows.size}/${groups.length}] ${id}`);
                        });
                        worker.once('error', reject);
                        worker.once('exit', (code) =>
                            code === 0 ? resolve() : reject(new Error(`Worker exit ${code}`))
                        );
                    })
            )
        );
    } finally {
        await Promise.all(workers.map((worker) => worker.terminate()));
    }
    if (rows.size !== groups.length) throw new Error('Missing comparison group');
    return Object.fromEntries(groups.map((g) => [g.id, rows.get(g.id)]));
}

async function main() {
    const start = Date.now();
    const sourceHash = await sourceDigest();
    const manifest = {
        version: SURVEY_VERSION,
        mode: values.from ? 'rescore' : values.plan ? 'plan' : 'measure',
        commit: git('rev-parse', 'HEAD'),
        dirty: Boolean(git('status', '--porcelain')),
        node: process.version,
        sourceHash,
        config,
        completed: false,
    };
    const previous = values.baseline ? await load(values.baseline) : null;
    let data, options;
    if (values.from) {
        if (
            ['axes', 'unitset', 'max-tech', 'samples', 'seed', 'jobs', 'wins', 'attack-goal', 'plan'].some((k) =>
                Object.hasOwn(values, k)
            )
        )
            throw new Error('--from reuses all measurement settings');
        data = await load(values.from);
    } else {
        const unitSet = values.unitset ?? 'che';
        const axes = (values.axes ?? AXES.join(',')).split(',');
        if (!/^[a-z0-9_]+$/.test(unitSet) || new Set(axes).size !== axes.length || axes.some((a) => !AXES.includes(a)))
            throw new Error('Unknown unitset or axis');
        const maxTechLevel = integer('max-tech', 12, 1, 100);
        const samples = integer('samples', 16, 2, 512);
        const jobs = integer('jobs', 2, 1, 8);
        const seed = values.seed ?? 'balance-v1';
        const conditions = {
            wins: integer('wins', 0, 0, Number.MAX_SAFE_INTEGER),
            attackGoal: values['attack-goal'] ?? 'exchange',
        };
        if (!['exchange', 'loss', 'line-loss'].includes(conditions.attackGoal))
            throw new Error('Unknown --attack-goal');
        const resource = await read(`resources/unitset/unitset_${unitSet}.json`);
        buildEngine();
        const { prepareSurvey } = await import('./survey-engine.mjs');
        const engine = await prepareSurvey(resource, axes, maxTechLevel, conditions);
        const { catalog } = engine;
        const plan = catalog.groups.map((group) => ({
            id: group.id,
            probes: engine
                .probes(group.choices[0], ['plan-0', 'plan-1'])
                .map(({ id, need, direction, values }) => ({ id, need, direction, sampled: values.length > 1 })),
            battles: battleCases(catalog, group.axis),
        }));
        validateWeights(
            config,
            plan.flatMap((p) => [...p.probes, ...p.battles])
        );
        const battles = plan.reduce(
            (sum, p, i) => sum + p.battles.length * catalog.groups[i].choices.length * samples,
            0
        );
        const run = {
            version: SURVEY_VERSION,
            commit: manifest.commit,
            dirty: manifest.dirty,
            node: process.version,
            sourceHash,
            seed,
            samples,
            battles,
        };
        data = { run, catalog, plan };
        options = { resource, axes, maxTechLevel, conditions, samples, seed, jobs };
    }
    if (previous) checkComparable(data, previous);
    const { run, catalog, plan } = data;
    Object.assign(manifest, { run, baseline: previous?.run });
    await mkdir(path.dirname(out), { recursive: true });
    await mkdir(out);
    await save('manifest.json', manifest);
    await save('plan.json', { run, catalog, plan });
    if (values.plan) {
        console.log(JSON.stringify({ out, groups: catalog.groups.length, battles: run.battles }));
        return;
    }
    if (!values.from) {
        data.measurements = await measure(catalog, options, options.jobs);
        const raw = JSON.stringify(data);
        manifest.digest = digest(raw);
        await save('measurements.json', raw);
    }
    const score = (d) => {
        for (const { id, probes, battles } of d.plan) {
            const rows = d.measurements[id];
            const expected = [...probes, ...battles];
            if (
                rows.length !== expected.length ||
                expected.some((spec, index) => {
                    const row = rows[index];
                    const count = spec.metric || spec.sampled ? d.run.samples : 1;
                    return (
                        row.id !== spec.id ||
                        row.need !== spec.need ||
                        row.direction !== spec.direction ||
                        row.margin !== (spec.margin ?? 0) ||
                        Object.values(row.values).some((values) => values.length !== count)
                    );
                })
            )
                throw new Error(`Incomplete measurement plan: ${id}`);
        }
        return scoreSurvey(d.catalog, d.measurements, config, d.run.samples);
    };
    const groups = score(data);
    if (previous) compareScores(groups, score(previous));
    const report = { catalog, run, baseline: previous?.run, config, groups };
    await save('report.json', report);
    await save('report.md', renderReport(report));
    if ((await sourceDigest()) !== sourceHash) throw new Error('Sources changed during survey');
    manifest.completed = true;
    manifest.seconds = (Date.now() - start) / 1000;
    await save('manifest.json', manifest);
    console.log(
        JSON.stringify({
            out,
            groups: groups.length,
            battles: values.from ? 0 : run.battles,
            seconds: manifest.seconds,
        })
    );
}

await main();
