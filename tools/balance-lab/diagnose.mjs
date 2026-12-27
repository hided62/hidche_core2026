import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { comparisons } from './matchup-analysis.mjs';
import { nationPreferences } from './nation-preferences.mjs';
import { root } from './runtime.mjs';

const string = { type: 'string' };
const { values } = parseArgs({ options: { from: string, half: string, margin: string } });
if (!values.from) throw new Error('--from must point to a completed matchups or nation survey directory');
const read = (name) => readFile(path.resolve(root, values.from, name), 'utf8');
const manifest = JSON.parse(await read('manifest.json'));
if (!manifest.completed) throw new Error('Incomplete measurement');
const survey = manifest.mode === 'measure';
const raw = await read(survey ? 'measurements.json' : 'matchups.json');
if (createHash('sha256').update(raw).digest('hex') !== manifest.digest)
    throw new Error('Measurement checksum mismatch');
const data = JSON.parse(raw);
if (survey) {
    if (values.half !== undefined || values.margin !== undefined)
        throw new Error('Use --half and --margin with matchups only');
    console.log(JSON.stringify([nationPreferences(data, 2), nationPreferences(data, 3)], null, 2));
} else {
    const half = values.half === undefined ? null : Number(values.half);
    const margin = Number(values.margin ?? 0.02);
    if (![null, 0, 1].includes(half) || !Number.isFinite(margin) || margin < 0 || margin > 1)
        throw new Error('Expected --half 0 or 1 and --margin within 0..1');
    console.log(JSON.stringify(comparisons(data, { half, margin }), null, 2));
}
