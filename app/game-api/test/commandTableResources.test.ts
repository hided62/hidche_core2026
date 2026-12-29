import { expect, it, vi } from 'vitest';
import * as units from '@sammo-ts/game-engine/scenario/unitSetLoader.js';
import { loadCommandTableResources } from '../src/turns/commandTableResources.js';

it('reuses only matching scenario resources and retries the next read after a failure', async () => {
    const load = vi.spyOn(units, 'loadUnitSetDefinitionByName');
    const world = { scenarioCode: '1', config: { environment: { unitSet: 'che' } } };
    try {
        load.mockRejectedValueOnce(new Error('temporary failure'));
        await expect(loadCommandTableResources(world, 'che')).rejects.toThrow('temporary failure');
        const [first, concurrent] = await Promise.all([
            loadCommandTableResources(world, 'che'),
            loadCommandTableResources(world, 'hwe'),
        ]);
        expect(first).toBe(concurrent);
        expect(load).toHaveBeenCalledTimes(2);
        const modified = await loadCommandTableResources(
            { ...world, config: { map: { scenarioEffect: 'event_StrongAttacker' } } },
            'che'
        );
        expect(modified.moduleBundle).not.toBe(first.moduleBundle);
        const other = await loadCommandTableResources(
            { scenarioCode: '2701', config: { map: { scenarioEffect: 'event_StrongAttacker' } } },
            'che'
        );
        expect(other).not.toBe(modified);
        await expect(loadCommandTableResources({ ...world, config: {} }, 'no-such-unit-set')).rejects.toThrow();
        await expect(
            loadCommandTableResources({ ...world, config: { environment: { scenarioEffect: 'invalid' } } }, 'che')
        ).rejects.toThrow('Unknown scenario effect');
    } finally {
        load.mockRestore();
    }
});
