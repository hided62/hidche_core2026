import {
    GENERAL_TURN_COMMAND_KEYS,
    NATION_TURN_COMMAND_KEYS,
    loadGeneralTurnCommandSpecs,
    loadNationTurnCommandSpecs,
} from '@sammo-ts/logic';
import { loadScenarioDefinitionById } from '@sammo-ts/game-engine/scenario/scenarioLoader.js';
import { describe, expect, it } from 'vitest';

import {
    assertReservedTurnArgsPassLegacyBasicValidation,
    buildEquipmentTradeItemOptions,
    loadEquipmentTradeItemOrder,
    loadTurnCommandSpecs,
    buildTurnCommandInputFields,
    parseReservedTurnArgs,
    sanitizeReservedTurnArgs,
} from '../src/turns/commandInput.js';

const buildShopItem = (key: string, name: string) => ({
    key,
    rawName: name,
    name,
    info: `${name}<br>설명`,
    slot: 'item' as const,
    cost: 100,
    buyable: true,
    consumable: false,
    reqSecu: 3000,
    unique: false,
});

describe('turn command argument input', () => {
    it('does not share scenario selection, ordering or groups across command tables', async () => {
        const read = (category: string, keys: string[]) =>
            loadTurnCommandSpecs({ availableGeneralCommand: { [category]: keys } });
        const first = await read('처음', ['휴식', 'che_농지개간']);
        const expected = first.general.map((entry) => entry.key);
        expect(expected).toHaveLength(2);
        first.general.pop();
        const next = await read('변경', ['휴식', 'che_농지개간']);
        expect(next.general.map((entry) => entry.key)).toEqual(expected);
        expect(next.generalGroups).not.toEqual(first.generalGroups);
        const other = await read('변경', ['che_농지개간', '휴식']);
        expect(other.general.map((entry) => entry.key)).toEqual([...expected].reverse());
    });

    it('builds supported fields for every argument-bearing command module', async () => {
        const [general, nation] = await Promise.all([
            loadGeneralTurnCommandSpecs([...GENERAL_TURN_COMMAND_KEYS]),
            loadNationTurnCommandSpecs([...NATION_TURN_COMMAND_KEYS]),
        ]);
        const argumentSpecs = [...general, ...nation].filter((spec) => spec.reqArg);
        const fields = argumentSpecs.map((spec) => ({
            key: spec.key,
            fields: buildTurnCommandInputFields(spec),
        }));
        const nationFields = nation
            .filter((spec) => spec.reqArg)
            .map((spec) => ({ key: spec.key, fields: buildTurnCommandInputFields(spec) }));

        expect(argumentSpecs).toHaveLength(44);
        expect(fields.every((entry) => entry.fields.length > 0)).toBe(true);
        expect(fields.find((entry) => entry.key === 'che_화계')?.fields).toMatchObject([
            { key: 'destCityId', kind: 'select', optionSource: 'cities' },
        ]);
        expect(fields.find((entry) => entry.key === 'che_물자원조')?.fields).toMatchObject([
            { key: 'destNationId', kind: 'select', optionSource: 'nations' },
            { key: 'amountList', kind: 'numberTuple' },
        ]);
        // Ref che_피장파장.vue: '전략 :' select에 자신을 뺀 전략 이름을 보인다.
        expect(fields.find((entry) => entry.key === 'che_피장파장')?.fields).toMatchObject([
            { key: 'destNationId', kind: 'select', optionSource: 'nations' },
            {
                key: 'commandType',
                label: '전략',
                kind: 'select',
                options: [
                    { value: 'che_필사즉생', label: '필사즉생' },
                    { value: 'che_백성동원', label: '백성동원' },
                    { value: 'che_수몰', label: '수몰' },
                    { value: 'che_허보', label: '허보' },
                    { value: 'che_의병모집', label: '의병모집' },
                    { value: 'che_이호경식', label: '이호경식' },
                    { value: 'che_급습', label: '급습' },
                ],
            },
        ]);
        // Ref che_숙련전환.vue: '감소 대상 숙련 :', '전환 대상 숙련 :'.
        expect(fields.find((entry) => entry.key === 'che_숙련전환')?.fields).toMatchObject([
            { key: 'srcArmType', label: '감소 대상 숙련', kind: 'select', optionSource: 'armTypes' },
            { key: 'destArmType', label: '전환 대상 숙련', kind: 'select', optionSource: 'armTypes' },
        ]);

        expect(
            nationFields
                .filter((entry) => entry.key !== 'che_발령')
                .flatMap((entry) =>
                    entry.fields
                        .filter((field) => field.optionSource === 'cities' || field.optionSource === 'nations')
                        .map((field) => `${entry.key}:${field.optionSource}`)
                )
                .sort()
        ).toEqual(
            [
                'che_급습:nations',
                'che_물자원조:nations',
                'che_백성동원:cities',
                'che_불가침제의:nations',
                'che_불가침파기제의:nations',
                'che_선전포고:nations',
                'che_수몰:cities',
                'che_이호경식:nations',
                'che_종전제의:nations',
                'che_천도:cities',
                'che_초토화:cities',
                'che_피장파장:nations',
                'che_허보:cities',
                'cr_인구이동:cities',
            ].sort()
        );
    });

    it('normalizes valid arguments and rejects malformed or wrong-scope commands', async () => {
        await expect(parseReservedTurnArgs('general', 'che_화계', { destCityId: 7 })).resolves.toEqual({
            destCityId: 7,
        });
        await expect(parseReservedTurnArgs('general', 'che_화계', { destCityId: '7' })).rejects.toBeDefined();
        await expect(
            parseReservedTurnArgs('nation', 'che_포상', {
                isGold: true,
                amount: 200,
                destGeneralId: 7,
            })
        ).resolves.toEqual({
            isGold: true,
            amount: 200,
            destGeneralId: 7,
        });
        await expect(parseReservedTurnArgs('general', 'che_포상', {})).rejects.toThrow('Unknown general turn command');
    });

    it('keeps Ref common validation separate from command-specific required fields', async () => {
        expect(() => assertReservedTurnArgsPassLegacyBasicValidation({})).not.toThrow();
        expect(() =>
            assertReservedTurnArgsPassLegacyBasicValidation({
                isGold: true,
                amount: '1',
                destGeneralId: 7,
            })
        ).toThrow('턴이 입력되지 않았습니다.');
        expect(() => assertReservedTurnArgsPassLegacyBasicValidation({ month: '12', year: 0 })).not.toThrow();
        expect(() => assertReservedTurnArgsPassLegacyBasicValidation({ nationName: '0' })).not.toThrow();
        expect(() => assertReservedTurnArgsPassLegacyBasicValidation({ nationName: '가나다라마바사아자차' })).toThrow(
            '국가명은 전각 9자 또는 반각 18자 이하여야 합니다.'
        );
        expect(() => assertReservedTurnArgsPassLegacyBasicValidation({ year: '0x10' })).toThrow(
            '턴이 입력되지 않았습니다.'
        );
        await expect(parseReservedTurnArgs('nation', 'che_국호변경', { nationName: '0' })).rejects.toBeDefined();
    });

    it('exposes the Ref fullwidth nation-name limit to command input clients', async () => {
        const specs = await loadGeneralTurnCommandSpecs(['che_건국']);
        expect(buildTurnCommandInputFields(specs[0]!)).toContainEqual(
            expect.objectContaining({ key: 'nationName', legacyWidthMax: 18 })
        );
    });

    it('preserves ampersands through reservation parsing and repeated sanitization', async () => {
        const args = { nationName: '풍년F&B', nested: ['A&B', '&amp;', '&lt;img&gt;'] };
        expect(sanitizeReservedTurnArgs(args)).toEqual(args);
        expect(sanitizeReservedTurnArgs(sanitizeReservedTurnArgs(args))).toEqual(args);
        await expect(parseReservedTurnArgs('nation', 'che_국호변경', args)).resolves.toEqual({
            nationName: '풍년F&B',
        });
        await expect(
            parseReservedTurnArgs('general', 'che_건국', {
                nationName: '풍년F&B',
                nationType: 'che_도적',
                colorType: 0,
            })
        ).resolves.toMatchObject({ nationName: '풍년F&B' });
        // 반각 18자 판정에 &amp;의 저장 길이가 끼어들지 않는다.
        const maxWidthName = '가나다라마바사아&B';
        expect(() => assertReservedTurnArgsPassLegacyBasicValidation({ nationName: maxWidthName })).not.toThrow();
        await expect(parseReservedTurnArgs('nation', 'che_국호변경', { nationName: maxWidthName })).resolves.toEqual({
            nationName: maxWidthName,
        });
    });

    it('retains Ref character removal and angle-bracket neutralization before command parsing', async () => {
        expect(
            sanitizeReservedTurnArgs({
                nationName: '  <신-국>#  ',
                nested: ['A/B', '0'],
            })
        ).toEqual({
            nationName: '&lt;신국&gt;',
            nested: ['AB', ''],
        });
        await expect(
            parseReservedTurnArgs('nation', 'che_국호변경', {
                nationName: '  <신-국>#  ',
            })
        ).resolves.toEqual({ nationName: '&lt;신국&gt;' });
        await expect(
            parseReservedTurnArgs('nation', 'che_피장파장', {
                destNationId: 2,
                commandType: 'che_-수몰',
            })
        ).resolves.toEqual({ destNationId: 2, commandType: 'che_수몰' });
    });

    it('rejects internal general commands before parsing their arguments or scenario overrides', async () => {
        await expect(parseReservedTurnArgs('general', 'che_NPC능동', {})).rejects.toThrow(
            'Unknown general turn command: che_NPC능동'
        );
        await expect(parseReservedTurnArgs('general', 'che_방랑', {})).rejects.toThrow(
            'Unknown general turn command: che_방랑'
        );
        await expect(
            parseReservedTurnArgs('general', 'che_등용수락', { destNationId: 1, destGeneralId: 2 })
        ).rejects.toThrow('Unknown general turn command: che_등용수락');

        await expect(
            parseReservedTurnArgs(
                'general',
                'che_NPC능동',
                { optionText: '순간이동', destCityId: 1 },
                {
                    availableGeneralCommand: {
                        내부: ['휴식', 'che_NPC능동'],
                    },
                }
            )
        ).rejects.toThrow('Unknown scenario general command key: che_NPC능동');
    });

    it('accepts and rejects reserved commands from the real 904/905/910/912 world config', async () => {
        const scenarioConsts = Object.fromEntries(
            await Promise.all(
                [904, 905, 910, 912].map(async (scenarioId) => [
                    scenarioId,
                    (await loadScenarioDefinitionById(scenarioId)).config.const,
                ])
            )
        ) as Record<number, Record<string, unknown>>;

        await expect(parseReservedTurnArgs('general', 'che_거병', {}, scenarioConsts[904])).rejects.toThrow(
            'Unknown general turn command: che_거병'
        );
        await expect(
            parseReservedTurnArgs('nation', 'che_선전포고', { destNationId: 2 }, scenarioConsts[904])
        ).rejects.toThrow('Unknown nation turn command: che_선전포고');

        await expect(
            parseReservedTurnArgs(
                'general',
                'che_무작위건국',
                { nationName: '신국', nationType: 'che_도적', colorType: 1 },
                scenarioConsts[905]
            )
        ).resolves.toEqual({ nationName: '신국', nationType: 'che_도적', colorType: 1 });
        await expect(parseReservedTurnArgs('nation', 'che_무작위수도이전', {}, scenarioConsts[905])).resolves.toEqual(
            {}
        );
        await expect(parseReservedTurnArgs('general', 'cr_맹훈련', {}, scenarioConsts[905])).rejects.toThrow(
            'Unknown general turn command: cr_맹훈련'
        );

        await expect(parseReservedTurnArgs('general', 'cr_맹훈련', {}, scenarioConsts[910])).resolves.toEqual({});
        await expect(
            parseReservedTurnArgs('nation', 'cr_인구이동', { destCityId: 7, amount: 1234 }, scenarioConsts[910])
        ).resolves.toEqual({ destCityId: 7, amount: 1234 });
        await expect(parseReservedTurnArgs('nation', 'che_무작위수도이전', {}, scenarioConsts[910])).rejects.toThrow(
            'Unknown nation turn command: che_무작위수도이전'
        );

        await expect(parseReservedTurnArgs('nation', 'event_대검병연구', {}, scenarioConsts[912])).resolves.toEqual({});
        await expect(parseReservedTurnArgs('nation', 'cr_인구이동', {}, scenarioConsts[912])).rejects.toThrow(
            'Unknown nation turn command: cr_인구이동'
        );
    });

    it('preserves scenario order while filtering unavailable catalog entries in every slot', () => {
        for (const slot of ['horse', 'weapon', 'book', 'item'] as const) {
            const items = buildEquipmentTradeItemOptions({
                configConst: {
                    allItems: { [slot]: { z_last_code: 0, missing: 0, unique: 1, blocked: 0, a_first_code: -1 } },
                },
                itemModules: [
                    { ...buildShopItem('a_first_code', '첫 코드'), slot },
                    { ...buildShopItem('z_last_code', '마지막 코드'), slot },
                    { ...buildShopItem('unique', '유니크'), slot },
                    { ...buildShopItem('blocked', '비매품'), slot, buyable: false },
                ],
                currentSecurity: 5000,
                generalGold: 1000,
                ownedItems: { horse: null, weapon: null, book: null, item: null },
            });
            expect(items[slot].map((item) => item.value)).toEqual(['None', 'z_last_code', 'a_first_code']);
        }
    });

    it('restores original scenario order after DB key reordering without restoring removed purchase permissions', async () => {
        const scenario = await loadScenarioDefinitionById(2701);
        const pool = scenario.config.const.allItems as Record<string, Record<string, number>>;
        const originalKeys = Object.keys(pool.item!);
        const buyableKeys = originalKeys.filter((key) => pool.item![key]! <= 0);
        const removedKey = buyableKeys[1]!;
        const reorderedPool = Object.fromEntries(Object.entries(pool.item!).reverse());
        reorderedPool[removedKey] = 1;
        reorderedPool.runtime_added = 0;
        const items = buildEquipmentTradeItemOptions({
            configConst: { allItems: { item: reorderedPool } },
            itemOrder: await loadEquipmentTradeItemOrder('scenario_2701.json'),
            itemModules: [...buyableKeys]
                .reverse()
                .concat('runtime_added')
                .map((key) => buildShopItem(key, key)),
            currentSecurity: 5000,
            generalGold: 1000,
            ownedItems: { horse: null, weapon: null, book: null, item: null },
        });
        expect(items.item.map((item) => item.value)).toEqual([
            'None',
            ...buyableKeys.filter((key) => key !== removedKey),
            'runtime_added',
        ]);
        expect((await loadEquipmentTradeItemOrder('1'))?.filter((key) => key.startsWith('che_치료'))).toEqual([
            'che_치료_환약',
        ]);
        expect(await loadEquipmentTradeItemOrder('unknown')).toBeUndefined();
        expect(await loadEquipmentTradeItemOrder('999999')).toBeUndefined();
    });

    it('keeps owned unique equipment sales outside the purchase pool in every slot', async () => {
        for (const slot of ['horse', 'weapon', 'book', 'item'] as const) {
            const owned = { ...buildShopItem('owned_unique', '보유 유니크'), slot, buyable: false, cost: 10001 };
            const items = buildEquipmentTradeItemOptions({
                configConst: {},
                itemModules: [owned],
                currentSecurity: 0,
                generalGold: 0,
                ownedItems: { horse: null, weapon: null, book: null, item: null, [slot]: owned.key },
            });
            expect(items[slot]).toEqual([
                { value: 'None', label: '보유 유니크 판매', description: '소유 물품 판매 · 판매가 5,000금' },
            ]);
            await expect(
                parseReservedTurnArgs('general', 'che_장비매매', { itemType: slot, itemCode: 'None' })
            ).resolves.toEqual({ itemType: slot, itemCode: 'None' });
        }
    });

    it('limits equipment trade options to the Ref default items when a scenario omits allItems', () => {
        const items = buildEquipmentTradeItemOptions({
            ownedItems: { horse: null, weapon: null, book: null, item: null },
            configConst: {},
            itemModules: [
                buildShopItem('event_전투특기_격노', '격노의 비급'),
                buildShopItem('che_계략_향낭', '향낭'),
                buildShopItem('che_계략_이추', '이추'),
                buildShopItem('che_훈련_청주', '청주'),
                buildShopItem('che_사기_탁주', '탁주'),
                buildShopItem('che_저격_수극', '수극'),
                buildShopItem('che_치료_환약', '환약'),
            ],
            currentSecurity: 5000,
            generalGold: 1000,
        });

        expect(items.item.map((item) => item.value)).toEqual([
            'None',
            'che_치료_환약',
            'che_저격_수극',
            'che_사기_탁주',
            'che_훈련_청주',
            'che_계략_이추',
            'che_계략_향낭',
        ]);
        expect(items.item[1]?.description).toBe('현재 구입 가능 · 가격 100 · 환약 · 설명');
        expect(items.item[1]?.availableNow).toBe(true);
        // Ref che_장비매매.vue: 소유하지 않은 종류의 판매는 불가로 표시한다.
        expect(items.item[0]?.availableNow).toBe(false);
    });

    it('shows only zero-count buyable items selected by an explicit scenario pool', () => {
        const items = buildEquipmentTradeItemOptions({
            ownedItems: { horse: null, weapon: null, book: null, item: null },
            configConst: {
                allItems: {
                    item: {
                        che_치료_환약: 1,
                        event_전투특기_격노: 0,
                    },
                },
            },
            itemModules: [buildShopItem('che_치료_환약', '환약'), buildShopItem('event_전투특기_격노', '격노의 비급')],
            currentSecurity: 2000,
            generalGold: 50,
        });

        expect(items.item.map((item) => item.value)).toEqual(['None', 'event_전투특기_격노']);
        expect(items.item[1]?.description).toContain('현재 구입 불가: 치안 3,000 필요');
        expect(items.item[1]?.availableNow).toBe(false);
    });
});
