import { describe, expect, it } from 'vitest';
import { canActivatePersonalStrategy } from '@sammo-ts/common';
import { developCityValue } from '../src/economy/cityDevelopment.js';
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
    capacity: 200,
    cost: 48,
    peaceCharge: 4,
    warCharge: 1,
    attackPercent: 25,
    guardPercent: 20,
    domesticPercent: 70,
} as const;
const full = { energy: rules.capacity, lastMonth: 0, attackTurns: 0, guardTurns: 0 };

describe('Bichaek personal strategy', () => {
    it('uses only validated scenario settings and fails closed for broken saves', () => {
        for (const patch of [
            { cost: 0 },
            { capacity: 47 },
            { warCharge: -1 },
            { peaceCharge: 0 },
            { guardPercent: 100 },
            { attackPercent: 0 },
            { attackPercent: 101 },
            { enabled: 1 },
            { unknown: true },
        ]) {
            const personalStrategy = { ...rules, ...patch };
            expect(PersonalStrategyConfigSchema.safeParse(personalStrategy).success).toBe(false);
            expect(resolvePersonalStrategyRules({ const: { personalStrategy } })).toBeUndefined();
        }
        expect(PersonalStrategyConfigSchema.safeParse({ ...rules, attackPercent: 5 }).success).toBe(true);
        const disabled = { ...rules, enabled: false };
        expect(PersonalStrategyConfigSchema.parse(disabled)).toEqual(disabled);
        expect(resolvePersonalStrategyRules({ const: { personalStrategy: disabled } })).toBeUndefined();
        expect(resolvePersonalStrategyRules({ const: { personalStrategy: { enabled: false } } })).toBeUndefined();
        expect(resolvePersonalStrategyRules({ const: {} })).toBeUndefined();
        expect(readPersonalStrategy({}, rules)).toEqual({ energy: 0, attackTurns: 0, guardTurns: 0, lastMonth: -1 });
        expect(
            readPersonalStrategy({ personalStrategy: { energy: 220, attackTurns: 2, guardTurns: -2 } }, rules)
        ).toMatchObject({
            energy: 200,
            guardTurns: 0,
        });
        expect(canActivatePersonalStrategy('che_기술연구', 'domestic')).toBe(true);
        expect(canActivatePersonalStrategy('che_정착장려', 'domestic')).toBe(true);
        expect(canActivatePersonalStrategy('che_주민선정', 'domestic')).toBe(true);
        expect(canActivatePersonalStrategy('che_물자조달', 'domestic')).toBe(false);
        expect(canActivatePersonalStrategy('che_은퇴', 'guard')).toBe(false);
        expect(canActivatePersonalStrategy('휴식', 'guard')).toBe(true);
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
        meta.personalStrategy = { ...full, energy: 199 };
        expect(tick(18, 1, false)).toBe(200);
        expect(tick(19, 1, true)).toBe(200);
        expect(meta.personalStrategy).toMatchObject({ lastMonth: 19 });
    });
    it('refunds exactly one cost, preserves overflow across months and resumes charging below capacity', () => {
        let meta: GeneralMeta = { killturn: 100, personalStrategy: full };
        const logs: string[] = [];
        const step = (order?: 'attack' | 'guard') => {
            const turn = new PersonalStrategyTurn(rules, order, readPersonalStrategy(meta, rules), '휴식');
            meta = turn.settle(meta, true, (line) => logs.push(line));
        };
        const month = (n: number) => {
            meta.personalStrategy = rechargePersonalStrategy(meta, rules, n, 1, false);
        };
        for (let cycle = 0; cycle < 4; cycle++) {
            step('attack');
            for (let i = 1; i <= 4; i++) {
                month(cycle * 5 + i);
                step();
            }
            month(cycle * 5 + 5);
            expect(meta.personalStrategy).toMatchObject({ energy: Math.min(216 + cycle * 16, 248), attackTurns: 0 });
        }
        expect(logs.filter((line) => line.includes('환급'))).toHaveLength(4);
        step('guard');
        month(21);
        expect(meta.personalStrategy).toMatchObject({ energy: 200, guardTurns: 3 });
        step('attack');
        month(22);
        expect(meta.personalStrategy).toMatchObject({ energy: 156, attackTurns: 4 });
    });

    it('does not spend the refund on an unfunded order in the expiring turn', () => {
        const state = { ...full, energy: 1, attackTurns: 1 };
        const logs: string[] = [];
        const turn = new PersonalStrategyTurn(rules, 'guard', state, '휴식');
        const meta = turn.settle({ killturn: 100, personalStrategy: state }, true, (line) => logs.push(line));
        expect(meta.personalStrategy).toMatchObject({ energy: 49, attackTurns: 0, guardTurns: 0 });
        expect(logs).toContain('비책 「응전」 생략 · 기력 부족 (필요 48, 보유 1)');
        const funded = { ...full, energy: 160, attackTurns: 1 };
        const guard = new PersonalStrategyTurn(rules, 'guard', funded, '휴식');
        expect(
            guard.settle({ killturn: 100, personalStrategy: funded }, true, () => {}).personalStrategy
        ).toMatchObject({
            energy: 160,
            attackTurns: 0,
            guardTurns: 3,
        });
    });

    it('checks the executed command and spends at most four times at capacity', () => {
        let meta: GeneralMeta = { killturn: 100, personalStrategy: full };
        const execute = (action = 'che_상업투자', current = 990, gain = 8) => {
            const turn = new PersonalStrategyTurn(rules, 'domestic', readPersonalStrategy(meta, rules), action);
            const value = turn.develop(current, gain, 1000, developCityValue(current, 1000, gain));
            meta = turn.settle(meta, true, () => {});
            return [value, readPersonalStrategy(meta, rules).energy];
        };
        expect(execute('휴식')).toEqual([998, 200]);
        expect(execute('che_상업투자', 1000, 1)).toEqual([1000, 200]);
        for (const remaining of [152, 104, 56, 8]) expect(execute()).toEqual([1001, remaining]);
        expect(execute()).toEqual([998, 8]);
    });
    it('protects every phase of the first battle only and charges once across multiple defenders', () => {
        const defender = { id: 2, meta: { killturn: 100, personalStrategy: { ...full, guardTurns: 1 } } };
        const actor = { killturn: 100, personalStrategy: full };
        const attack = new PersonalStrategyTurn(rules, 'attack', full, 'che_출병');
        attack.beginSortie();
        let count = 0;
        const onGuard = () => count++;
        for (let n = 0; n < 5; n++) {
            expect(attack.applyBattleDamage(100, 90, defender, onGuard)).toEqual({
                deadDefender: 100,
                deadAttacker: 108,
            });
        }
        expect(count).toBe(1);
        // 같은 출병의 다른 장수와 성벽까지 공격을 유지한다. 첫 수비자의 효과가 이들에게 넘어가지 않는다.
        const plain = { id: 3, meta: { killturn: 10 } };
        for (const target of [plain, null]) {
            expect(attack.applyBattleDamage(100, 90, target, onGuard)).toEqual({ deadDefender: 125, deadAttacker: 90 });
        }
        const logs: string[] = [];
        expect(attack.settle(actor, true, (text) => logs.push(text)).personalStrategy).toMatchObject({ energy: 152 });
        expect(logs).toEqual(['비책 「맹공」 발동']);
        const next = new PersonalStrategyTurn(rules, undefined, full, 'che_출병');
        expect(next.applyBattleDamage(100, 90, defender, onGuard)).toEqual({ deadDefender: 100, deadAttacker: 90 });
        const original = 7 / 7.19;
        expect(next.applyBattleDamage(original, original, defender, onGuard)).toEqual({
            deadDefender: original,
            deadAttacker: original,
        });
        expect(count).toBe(1);
    });
    it('uses the configured rates and consumes the first sortie even without a damage phase', () => {
        const actor = { killturn: 100, personalStrategy: full };
        const defender = { id: 2, meta: { killturn: 100, personalStrategy: { ...full, guardTurns: 3 } } };
        const attack = new PersonalStrategyTurn(
            { ...rules, attackPercent: 10, guardPercent: 30 },
            'attack',
            full,
            'che_출병'
        );
        attack.beginSortie();
        expect(attack.applyBattleDamage(100, 90, defender, () => {})).toEqual({ deadDefender: 77, deadAttacker: 117 });
        const noTargets = new PersonalStrategyTurn(rules, 'attack', full, 'che_출병');
        const messages: string[] = [];
        noTargets.beginSortie();
        expect(noTargets.settle(actor, true, (line) => messages.push(line)).personalStrategy).toMatchObject({
            energy: 152,
            attackTurns: 0,
        });
        expect(messages).toEqual(['비책 「맹공」 발동']);
    });

    it('uses a prepaid attack on turn five with another order and never on the next sortie', () => {
        let meta: GeneralMeta = { killturn: 100, personalStrategy: { ...full, energy: 96 } };
        const events: string[] = [];
        const log = (line: string) => events.push(line);
        const start = new PersonalStrategyTurn(rules, 'attack', readPersonalStrategy(meta, rules), '휴식');
        meta = start.settle(meta, true, log);
        expect(meta.personalStrategy).toMatchObject({ energy: 48, attackTurns: 4 });
        for (const [action, reserved, completed] of [
            ['che_출병', undefined, false],
            ['che_농지개간', 'attack', true],
            ['che_출병', undefined, true], // 경로 없음
        ] as const) {
            const turn = new PersonalStrategyTurn(rules, reserved, readPersonalStrategy(meta, rules), action);
            meta = turn.settle(meta, completed, log);
        }
        expect(meta.personalStrategy).toMatchObject({ energy: 48, attackTurns: 1 });
        const last = new PersonalStrategyTurn(rules, 'guard', readPersonalStrategy(meta, rules), 'che_출병');
        last.beginSortie();
        expect(last.applyBattleDamage(100, 100, null, () => {}).deadDefender).toBe(125);
        meta = last.settle(meta, true, log);
        expect(meta.personalStrategy).toMatchObject({ energy: 0, attackTurns: 0, guardTurns: 3 });
        expect(events).toEqual([
            '비책 「맹공」 발동',
            '비책 「맹공」 생략 · 이미 맹공을 준비했습니다.',
            '비책 「맹공」 소진 · 첫 출병',
            '비책 「응전」 발동',
        ]);
        const next = new PersonalStrategyTurn(rules, undefined, readPersonalStrategy(meta, rules), 'che_출병');
        next.beginSortie();
        expect(next.applyBattleDamage(100, 100, null, () => {}).deadDefender).toBe(100);
    });
    it('does not refresh a prepared attack on the sortie that consumes it', () => {
        const state = { ...full, attackTurns: 2 };
        const turn = new PersonalStrategyTurn(rules, 'attack', state, 'che_출병');
        turn.beginSortie();
        expect(turn.applyBattleDamage(100, 90, null, () => {}).deadDefender).toBe(125);
        const result = turn.settle({ killturn: 100, personalStrategy: state }, true, () => {});
        expect(result.personalStrategy).toEqual({ ...full, attackTurns: 0 });
    });
});
