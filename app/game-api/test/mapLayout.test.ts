import { describe, expect, it, vi } from 'vitest';

import { loadRegionDisplayMapByName } from '../src/maps/mapDefinition.js';
import { loadMapLayout, loadWorldMapLayout } from '../src/maps/mapLayout.js';

describe('map layout resource adapter', () => {
    it('prefers installed settings over the scenario file and profile alias', async () => {
        const config = { environment: { mapName: 'miniche' }, map: { mapName: 'che' } };
        const world = { scenarioCode: '917', config };
        expect((await loadWorldMapLayout(world, 'default')).mapName).toBe('miniche');
        const missing = { scenarioCode: '999999', config };
        expect((await loadWorldMapLayout(missing, missing.scenarioCode)).mapName).toBe('miniche');
        config.environment.mapName = ' ';
        expect((await loadWorldMapLayout(world, 'default')).mapName).toBe('che');
        expect((await loadWorldMapLayout({ scenarioCode: '917', config: {} }, 'default')).mapName).toBe('miniche');
        expect((await loadWorldMapLayout(null, 'scenario_1.json')).mapName).toBe('miniche');
        expect((await loadWorldMapLayout(null, 'default')).mapName).toBe('che');
    });

    it('rejects invalid installed resource names before loading a map', async () => {
        const config = { environment: { mapName: '../che' } };
        await expect(loadWorldMapLayout({ config, scenarioCode: '917' }, 'default')).rejects.toThrow(
            'Invalid map name'
        );
    });

    it('loads the Ref theme region labels from the shared resource', async () => {
        await expect(loadRegionDisplayMapByName('che')).resolves.toMatchObject({ 1: '하북', 8: '동이' });
        await expect(loadRegionDisplayMapByName('chess')).resolves.toMatchObject({ 1: '킹', 7: '빈칸' });
    });

    it('resolves the scenario map through the shared runtime loaders', async () => {
        const loadScenario = vi.fn().mockResolvedValue({
            config: { environment: { mapName: 'custom-map' } },
        });
        const loadMap = vi.fn().mockResolvedValue({
            cities: [
                {
                    id: 7,
                    name: '테스트 도시',
                    level: 3,
                    region: 2,
                    position: { x: 11, y: 13 },
                    connections: [8],
                },
            ],
        });

        const loadRegionMap = vi.fn().mockResolvedValue({ 2: '테스트권역' });

        await expect(loadMapLayout('scenario_2601.json', { loadScenario, loadMap, loadRegionMap })).resolves.toEqual({
            mapName: 'custom-map',
            cityList: [
                {
                    id: 7,
                    name: '테스트 도시',
                    level: 3,
                    region: 2,
                    x: 11,
                    y: 13,
                    path: [8],
                },
            ],
            regionMap: { 2: '테스트권역' },
            levelMap: { 1: '수', 2: '진', 3: '관', 4: '이', 5: '소', 6: '중', 7: '대', 8: '특' },
        });
        expect(loadScenario).toHaveBeenCalledWith(2601);
        expect(loadMap).toHaveBeenCalledWith('custom-map');
        expect(loadRegionMap).toHaveBeenCalledWith('custom-map');
    });

    it('retains the che fallback for unknown preserved scenarios', async () => {
        const loadMap = vi.fn().mockResolvedValue({ cities: [] });

        await expect(
            loadMapLayout('custom-runtime', {
                loadScenario: vi.fn(),
                loadMap,
                loadRegionMap: vi.fn().mockResolvedValue({}),
            })
        ).resolves.toMatchObject({ mapName: 'che' });
        expect(loadMap).toHaveBeenCalledWith('che');
    });
});
