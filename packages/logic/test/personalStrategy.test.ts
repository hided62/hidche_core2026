import { describe, expect, it } from 'vitest';
import { canPairPersonalStrategy } from '@sammo-ts/common';
import { PersonalStrategyConfigSchema } from '../src/resources/scenarioSchema.js';
import {
    PersonalStrategyTurn,
    readPersonalStrategy,
    rechargePersonalStrategy,
    resolvePersonalStrategyRules,
} from '../src/scenario/personalStrategy.js';
import type { GeneralMeta } from '../src/domain/entities.js';

const rules = {
    enabled: true,
    capacity: 192,
    cost: 48,
    peaceCharge: 4,
    warCharge: 1,
    attackPercent: 10,
    guardPercent: 15,
    domesticPercent: 50,
} as const;
const full = { energy: 192, lastMonth: 0, guardTurns: 0 };

describe('CHE 5 personal strategy', () => {
    it('uses only validated scenario settings and fails closed for broken saves', () => {
        for (const patch of [
            { cost: 0 },
            { capacity: 47 },
            { warCharge: -1 },
            { peaceCharge: 0 },
            { guardPercent: 100 },
            { attackPercent: 5 },
            { enabled: 1 },
            { unknown: true },
        ]) {
            const personalStrategy = { ...rules, ...patch };
            expect(PersonalStrategyConfigSchema.safeParse(personalStrategy).success).toBe(false);
            expect(resolvePersonalStrategyRules({ const: { personalStrategy } })).toBeUndefined();
        }
        const disabled = { ...rules, enabled: false };
        expect(PersonalStrategyConfigSchema.parse(disabled)).toEqual(disabled);
        expect(resolvePersonalStrategyRules({ const: { personalStrategy: disabled } })).toBeUndefined();
        expect(resolvePersonalStrategyRules({ const: { personalStrategy: { enabled: false } } })).toBeUndefined();
        expect(resolvePersonalStrategyRules({ const: {} })).toBeUndefined();
        expect(readPersonalStrategy({}, rules)).toEqual({ energy: 0, guardTurns: 0, lastMonth: -1 });
        expect(readPersonalStrategy({ personalStrategy: { energy: 220, guardTurns: -2 } }, rules)).toMatchObject({
            energy: 192,
            guardTurns: 0,
        });
        expect(canPairPersonalStrategy('che_기술연구', 'domestic')).toBe(false);
        expect(canPairPersonalStrategy('che_은퇴', 'guard')).toBe(false);
        expect(canPairPersonalStrategy('휴식', 'guard')).toBe(true);
    });
    it('settles a month only once, including full and unaffiliated months, with no catch-up bonus', () => {
        let meta: GeneralMeta = { killturn: 100 };
        const tick = (month: number, nationId: number, atWar: boolean) => {
            const state = rechargePersonalStrategy(meta, rules, month, nationId, atWar);
            meta = { ...meta, personalStrategy: state };
            return state.energy;
        };
        for (let n = 1; n <= 11; n++) expect(tick(n, 1, false)).toBe(n * 4);
        expect(tick(11, 1, false)).toBe(44);
        expect(tick(12, 2, false)).toBe(48);
        expect(tick(15, 0, false)).toBe(48);
        expect(tick(15, 3, false)).toBe(48);
        expect(tick(16, 3, true)).toBe(49);
        expect(tick(14, 2, false)).toBe(49);
        meta.personalStrategy = { ...full, energy: 191 };
        expect(tick(18, 1, false)).toBe(192);
        expect(tick(19, 1, true)).toBe(192);
        expect(meta.personalStrategy).toMatchObject({ lastMonth: 19 });
    });
    it('spends four times at capacity but never for a substituted order or ineffective development', () => {
        let meta: GeneralMeta = { killturn: 100, personalStrategy: full };
        const execute = (replaced = false, current = 990) => {
            const turn = new PersonalStrategyTurn(
                rules,
                'domestic',
                readPersonalStrategy(meta, rules),
                'che_상업투자',
                replaced
            );
            const value = turn.develop(current, 8, 1000, Math.min(1000, current + 8));
            meta = turn.settle(meta, true, () => {});
            return [value, readPersonalStrategy(meta, rules).energy];
        };
        expect(execute(true)).toEqual([998, 192]);
        expect(execute(false, 992)).toEqual([1000, 192]);
        for (const remaining of [144, 96, 48, 0]) expect(execute()).toEqual([1000, remaining]);
        expect(execute()).toEqual([998, 0]);
    });
    it('protects every phase of the first battle only and charges once across multiple defenders', () => {
        const defender = { id: 2, meta: { killturn: 100, personalStrategy: { ...full, guardTurns: 1 } } };
        const actor = { killturn: 100, personalStrategy: full };
        const attack = new PersonalStrategyTurn(rules, 'attack', full, 'che_출병', false);
        let count = 0;
        for (let n = 0; n < 5; n++) expect(attack.damageAgainstGeneral(100, defender, () => count++)).toBe(93.5);
        expect(count).toBe(1);
        expect(attack.damageAgainstGeneral(100, { id: 3, meta: { killturn: 10 } }, () => count++)).toBe(110);
        expect(attack.settle(actor, true, () => {}).personalStrategy).toMatchObject({ energy: 144 });
        const next = new PersonalStrategyTurn(rules, undefined, full, 'che_출병', false);
        expect(next.damageAgainstGeneral(100, defender, () => count++)).toBe(100);
        // 무효과인 교전은 보정 전의 부동소수점 값까지 그대로 전달한다.
        const original = 7 / 7.19;
        expect(next.damageAgainstGeneral(original, defender, () => count++)).toBe(original);
        expect(count).toBe(1);
    });
});
