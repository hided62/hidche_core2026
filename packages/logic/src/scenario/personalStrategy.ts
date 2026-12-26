import {
    asRecord,
    ATTACK_TURNS,
    canActivatePersonalStrategy,
    formatPersonalStrategyName,
    GUARD_TURNS,
    recoverStrategyEnergy,
    type PersonalStrategy,
} from '@sammo-ts/common';
import { PersonalStrategyConfigSchema, type PersonalStrategyRules } from '../resources/scenarioSchema.js';
import { DIPLOMACY_STATE } from '../diplomacy/constants.js';
import { developCityValue } from '../economy/cityDevelopment.js';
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
    const attackTurns = readCounter(data.attackTurns, ATTACK_TURNS - 1);
    // 준비 중에는 이미 비용을 냈다. 환급으로 넘칠 수 있는 기력은 최대 한 번의 비용이다.
    const maximum = attackTurns > 0 ? rules.capacity : rules.capacity + rules.cost;
    return {
        energy: readCounter(data.energy, maximum),
        lastMonth: readCounter(data.lastMonth, Number.MAX_SAFE_INTEGER, -1),
        // 맹공은 본인 턴 종료 시 정산하므로 저장되는 값은 앞으로 출병할 수 있는 턴 수다.
        attackTurns,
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
    return { ...state, energy: recoverStrategyEnergy(state.energy, amount, rules.capacity), lastMonth: month };
};

// 한 개인 명령에만 존재하는 실행 기록이다. 부수 효과가 실제로 일어난 경우에만 실행 후 차감한다.
export class PersonalStrategyTurn {
    readonly active?: PersonalStrategy;
    readonly hasPreparedAttack: boolean;
    private sortied = false;
    private extraDevelopment = 0;
    private forcedSuccess = false;
    private readonly defending = new Set<number>();

    constructor(
        readonly rules: PersonalStrategyRules,
        private readonly reserved: PersonalStrategy | undefined,
        state: PersonalStrategyState,
        private readonly action: string
    ) {
        this.hasPreparedAttack = state.attackTurns > 0;
        if (reserved && state.energy >= rules.cost && canActivatePersonalStrategy(action, reserved)) {
            this.active = reserved;
        }
    }

    // 보너스는 장수 보상과 분리한다. 상한·반올림 뒤 실제 이득이 있어야 추가 개발로 인정한다.
    boostDomestic(
        gain: number,
        forcedSuccess = false,
        apply: (gain: number) => number = (value) => value,
        base = apply(gain)
    ): number {
        if (this.active !== 'domestic') return base;
        this.forcedSuccess = forcedSuccess;
        const boosted = apply(gain * (1 + this.rules.domesticPercent / 100));
        this.extraDevelopment = Math.max(0, boosted - base);
        return Math.max(base, boosted);
    }

    develop(current: number, appliedScore: number, maximum: number, base: number, forcedSuccess = false): number {
        return this.boostDomestic(
            appliedScore,
            forcedSuccess,
            (gain) => developCityValue(current, maximum, gain),
            base
        );
    }

    get domesticApplied(): boolean {
        return this.forcedSuccess || this.extraDevelopment > 0;
    }

    get guardEffect(): string {
        return `받는 피해 −${this.rules.guardPercent}% · 주는 피해 +${this.rules.guardPercent}%`;
    }

    // 경로 탐색 실패와 아군 도시 이동은 출병이 아니다. 실제 진격은 피해 계산 없이 끝나도 한 번이다.
    beginSortie(): void {
        this.sortied = this.action === 'che_출병';
    }

    // 성벽에는 맹공만 적용한다. 응전은 첫 교전에서 소진해도 같은 출병의 남은 페이즈까지 유지한다.
    applyBattleDamage(
        deadDefender: number,
        deadAttacker: number,
        defender: { id: number; meta: GeneralMeta } | null,
        onGuard: () => void
    ): { deadDefender: number; deadAttacker: number } {
        if (defender && !this.defending.has(defender.id)) {
            const state = readPersonalStrategy(defender.meta, this.rules);
            if (state.guardTurns > 0) {
                defender.meta.personalStrategy = { ...state, guardTurns: 0 };
                this.defending.add(defender.id);
                onGuard();
            }
        }
        const attack =
            this.sortied && (this.hasPreparedAttack || this.active === 'attack') ? this.rules.attackPercent : 0;
        const guard = defender && this.defending.has(defender.id) ? this.rules.guardPercent : 0;
        // 125% × 80%처럼 상쇄되는 경우 부동소수점 오차로 올림 피해가 1 늘지 않도록 한다.
        const factor = (100 + attack) * (100 - guard);
        return {
            deadDefender: factor === 10_000 ? deadDefender : (deadDefender * factor) / 10_000,
            deadAttacker: guard ? (deadAttacker * (100 + guard)) / 100 : deadAttacker,
        };
    }

    settle(meta: GeneralMeta, completed: boolean, log: (message: string, activated: boolean) => void): GeneralMeta {
        const state = readPersonalStrategy(meta, this.rules);
        // 환급은 이 턴의 명령이 끝나고 지급한다. 이번 예약의 기력 판정에는 포함하지 않는다.
        const availableEnergy = state.energy;
        // 앞선 맹공은 이번 예약·기력과 무관하다. 실패한 명령도 기간에는 포함한다.
        if (this.hasPreparedAttack && state.attackTurns > 0) {
            const label = formatPersonalStrategyName('attack');
            if (completed && this.sortied) {
                state.attackTurns = 0;
                log(`${label} 소진 · 첫 출병`, false);
            } else if (--state.attackTurns === 0) {
                state.energy += this.rules.cost;
                log(`${label} 만료 · 기력 ${this.rules.cost} 환급`, false);
            }
            meta = { ...meta, personalStrategy: state };
        }
        if (!this.reserved) return meta;
        const label = formatPersonalStrategyName(this.reserved);
        const skip = (reason: string): GeneralMeta => {
            log(`${label} 생략 · ${reason}`, false);
            return meta;
        };
        if (!completed) return skip('장수 명령을 완료하지 못했습니다.');
        if (this.reserved === 'attack' && this.hasPreparedAttack) return skip('이미 맹공을 준비했습니다.');
        if (availableEnergy < this.rules.cost)
            return skip(`기력 부족 (필요 ${this.rules.cost}, 보유 ${availableEnergy})`);
        if (!this.active) {
            const action = this.action.replace(/^(?:che|cr)_/u, '');
            if (this.reserved === 'domestic')
                return skip(
                    `「${action}」 실행 · 농업·상업·치안·수비·성벽 개발, 주민 선정, 정착 장려 또는 기술 연구가 필요합니다.`
                );
            return skip('은퇴 시에는 전투 비책을 준비할 수 없습니다.');
        }
        switch (this.active) {
            case 'attack':
                state.attackTurns = this.sortied ? 0 : ATTACK_TURNS - 1;
                break;
            case 'guard':
                if (state.guardTurns > 0) return skip(`이미 응전 태세입니다. 남은 기간 ${state.guardTurns}턴`);
                state.guardTurns = GUARD_TURNS;
                break;
            case 'domestic':
                if (!this.domesticApplied) return skip('이미 성공했고 추가 개발량이 없습니다.');
                break;
        }
        state.energy -= this.rules.cost;
        log(`${label} 발동`, true);
        return { ...meta, personalStrategy: state };
    }
}
