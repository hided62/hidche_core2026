import { mkdir, writeFile } from 'node:fs/promises';
import { checkCollection, traitCollections } from './catalogs.js';
import { scenarioCollections } from './scenarios.js';

const [traits, { collections, practice, maps }] = await Promise.all([traitCollections(), scenarioCollections()]);
const directory = 'docs/user/.generated';
await mkdir(directory, { recursive: true });
const save = (name: string, value: unknown) => writeFile(`${directory}/${name}.json`, JSON.stringify(value) + '\n');
for (const [name, collection] of Object.entries({ ...traits, ...collections })) {
    checkCollection(collection);
    await save(name, collection);
    console.log(`${name}: ${collection.entries.length}`);
}
await save('practice', practice);
await save('maps', maps);
