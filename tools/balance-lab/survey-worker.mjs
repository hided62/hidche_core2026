import { parentPort, workerData } from 'node:worker_threads';
import { measureGroup, prepareSurvey } from './survey-engine.mjs';

const { resource, axes, maxTechLevel, conditions, samples, seed, ids } = workerData;
const engine = await prepareSurvey(resource, axes, maxTechLevel, conditions);
for (const id of ids) {
    const group = engine.catalog.groups.find((group) => group.id === id);
    parentPort.postMessage({ id, rows: measureGroup(engine, group, seed, samples) });
}
