import {
    asRecord,
    canPairPersonalStrategy,
    GUARD_TURNS,
    STRATEGY_LABEL,
    type PersonalStrategy,
} from '@sammo-ts/common';
import { PersonalStrategyConfigSchema, type PersonalStrategyRules } from '../resources/scenarioSchema.js';
import { DIPLOMACY_STATE } from '../diplomacy/constants.js';
import type { GeneralMeta } from '../domain/entities.js';

export type { PersonalStrategyRules } from '../resources/scenarioSchema.js';

export const resolvePersonalStrategyRules = (config: unknown): PersonalStrategyRules | undefined => {
    const raw = asRecord(asRecord(config).const).personalStrategy;
    if (raw === undefined) return undefined;
    const parsed = PersonalStrategyConfigSchema.safeParse(raw);
    return parsed.success && parsed.data.enabled ? parsed.data : undefined;
};

export const STRATEGY_WAR_STATES = [DIPLOMACY_STATE.WAR, DIPLOMACY_STATE.DECLARATION] as const;
export const isStrategyWar = (state: number): boolean => STRATEGY_WAR_STATES.some((code) => state === code);

export const strategyMonthlyCharge = (rules: PersonalStrategyRules, nationId: number, atWar: boolean): number =>
    nationId <= 0 ? 0 : atWar ? rules.warCharge : rules.peaceCharge;

const readCounter = (value: unknown, max: number, fallback = 0): number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? Math.min(max, value) : fallback;

export const readPersonalStrategy = (meta: unknown, rules: PersonalStrategyRules) => {
    const data = asRecord(asRecord(meta).personalStrategy);
    return {
        energy: readCounter(data.energy, rules.capacity),
        lastMonth: readCounter(data.lastMonth, Number.MAX_SAFE_INTEGER, -1),
        guardTurns: readCounter(data.guardTurns, GUARD_TURNS),
    };
};

export type PersonalStrategyState = ReturnType<typeof readPersonalStrategy>;

// 월 경계는 전월 소속과 선포/전쟁 여부로 한 번만 정산한다. 재야·상한도 정산 월을 기록한다.
export const rechargePersonalStrategy = (
    meta: unknown,
    rules: PersonalStrategyRules,
    month: number,
    nationId: number,
    atWar: boolean
): PersonalStrategyState => {
    const state = readPersonalStrategy(meta, rules);
    if (month <= state.lastMonth) return state;
    const amount = strategyMonthlyCharge(rules, nationId, atWar);
    return { ...state, energy: Math.min(rules.capacity, state.energy + amount), lastMonth: month };
};

// 한 개인 명령에만 존재하는 실행 기록이다. 부수 효과가 실제로 일어난 경우에만 실행 후 차감한다.
export class PersonalStrategyTurn {
    readonly active?: PersonalStrategy;
    private fought = false;
    private extraDevelopment = 0;
    private readonly defending = new Set<number>();

    constructor(
        readonly rules: PersonalStrategyRules,
        private readonly reserved: PersonalStrategy | undefined,
        state: PersonalStrategyState,
        action: string,
        replaced: boolean
    ) {
        if (reserved && !replaced && state.energy >= rules.cost && canPairPersonalStrategy(action, reserved)) {
            this.active = reserved;
        }
    }

    develop(current: number, appliedScore: number, maximum: number, base: number): number {
        if (this.active !== 'domestic') return base;
        const boosted = Math.min(maximum, Math.round(current + appliedScore * (1 + this.rules.domesticPercent / 100)));
        this.extraDevelopment = Math.max(0, boosted - base);
        return base + this.extraDevelopment;
    }

    // 수비 후보 선정만으로 소진하지 않는다. 첫 피해 판정에서 소진해도 같은 출병의 남은 페이즈는 보호한다.
    damageAgainstGeneral(damage: number, defender: { id: number; meta: GeneralMeta }, onGuard: () => void): number {
        this.fought = true;
        if (!this.defending.has(defender.id)) {
            const state = readPersonalStrategy(defender.meta, this.rules);
            if (state.guardTurns > 0) {
                defender.meta.personalStrategy = { ...state, guardTurns: 0 };
                this.defending.add(defender.id);
                onGuard();
            }
        }
        const attack = this.active === 'attack' ? 100 + this.rules.attackPercent : 100;
        const defence = this.defending.has(defender.id) ? 100 - this.rules.guardPercent : 100;
        if (attack === 100 && defence === 100) return damage;
        return (damage * attack * defence) / 10_000;
    }

    settle(meta: GeneralMeta, completed: boolean, log: (message: string) => void): GeneralMeta {
        if (!this.reserved) return meta;
        const state = readPersonalStrategy(meta, this.rules);
        const label = STRATEGY_LABEL[this.reserved];
        const skip = (reason: string): GeneralMeta => {
            log(`${label} 전략 생략 · ${reason}`);
            return meta;
        };
        if (!completed) return skip('예약한 명령이 실행되지 않았습니다.');
        if (state.energy < this.rules.cost) return skip(`에너지 부족 (필요 ${this.rules.cost}, 보유 ${state.energy})`);
        if (!this.active) return skip('적용할 수 없는 명령입니다.');
        let detail: string;
        switch (this.active) {
            case 'attack':
                if (!this.fought) return skip('상대 장수와 교전하지 않았습니다.');
                detail = `장수 상대 피해 +${this.rules.attackPercent}%`;
                break;
            case 'guard':
                if (state.guardTurns > 0) return skip(`수비 전략이 ${state.guardTurns}턴 남았습니다.`);
                state.guardTurns = GUARD_TURNS;
                detail = `${GUARD_TURNS}턴 내 첫 방어전 피해 −${this.rules.guardPercent}%`;
                break;
            case 'domestic':
                if (!this.extraDevelopment) return skip('추가 개발량이 없습니다.');
                detail = `개발량 추가 +${this.extraDevelopment}`;
                break;
        }
        state.energy -= this.rules.cost;
        log(`${label} 전략 발동 · ${detail} · 에너지 −${this.rules.cost} (잔량 ${state.energy})`);
        return { ...meta, personalStrategy: state };
    }
}
