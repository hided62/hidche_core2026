import {
    asRecord,
    canActivatePersonalStrategy,
    formatPersonalStrategyName,
    GUARD_TURNS,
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
    private forcedSuccess = false;
    private readonly defending = new Set<number>();

    constructor(
        readonly rules: PersonalStrategyRules,
        private readonly reserved: PersonalStrategy | undefined,
        state: PersonalStrategyState,
        private readonly action: string
    ) {
        if (reserved && state.energy >= rules.cost && canActivatePersonalStrategy(action, reserved)) {
            this.active = reserved;
        }
    }

    develop(current: number, appliedScore: number, maximum: number, base: number, forcedSuccess = false): number {
        if (this.active !== 'domestic') return base;
        // 도시 상한에 걸려도 실패·보통을 성공으로 바꾸면 장수 보상과 연속 기록에 이득이 생긴다.
        this.forcedSuccess = forcedSuccess;
        const boosted = Math.min(maximum, Math.round(current + appliedScore * (1 + this.rules.domesticPercent / 100)));
        this.extraDevelopment = Math.max(0, boosted - base);
        return base + this.extraDevelopment;
    }

    get guardEffect(): string {
        return `받는 피해 −${this.rules.guardPercent}% · 주는 피해 +${this.rules.guardPercent}%`;
    }

    // 성벽에는 맹공만 적용한다. 응전은 첫 교전에서 소진해도 같은 출병의 남은 페이즈까지 유지한다.
    applyBattleDamage(
        deadDefender: number,
        deadAttacker: number,
        defender: { id: number; meta: GeneralMeta } | null,
        onGuard: () => void
    ): { deadDefender: number; deadAttacker: number } {
        this.fought = true;
        if (defender && !this.defending.has(defender.id)) {
            const state = readPersonalStrategy(defender.meta, this.rules);
            if (state.guardTurns > 0) {
                defender.meta.personalStrategy = { ...state, guardTurns: 0 };
                this.defending.add(defender.id);
                onGuard();
            }
        }
        const attack = this.active === 'attack' ? this.rules.attackPercent : 0;
        const guard = defender && this.defending.has(defender.id) ? this.rules.guardPercent : 0;
        // 125% × 80%처럼 상쇄되는 경우 부동소수점 오차로 올림 피해가 1 늘지 않도록 한다.
        const factor = (100 + attack) * (100 - guard);
        return {
            deadDefender: factor === 10_000 ? deadDefender : (deadDefender * factor) / 10_000,
            deadAttacker: guard ? (deadAttacker * (100 + guard)) / 100 : deadAttacker,
        };
    }

    settle(meta: GeneralMeta, completed: boolean, log: (message: string) => void): GeneralMeta {
        if (!this.reserved) return meta;
        const state = readPersonalStrategy(meta, this.rules);
        const label = formatPersonalStrategyName(this.reserved);
        const skip = (reason: string): GeneralMeta => {
            log(`${label} 생략 · ${reason}`);
            return meta;
        };
        if (!completed) return skip('장수 명령을 완료하지 못했습니다.');
        if (state.energy < this.rules.cost) return skip(`기력 부족 (필요 ${this.rules.cost}, 보유 ${state.energy})`);
        if (!this.active) {
            const action = this.action.replace(/^(?:che|cr)_/u, '');
            if (this.reserved === 'attack') return skip(`「${action}」 실행 · 출병이 필요합니다.`);
            if (this.reserved === 'domestic')
                return skip(`「${action}」 실행 · 농업·상업·치안·수비·성벽 개발이 필요합니다.`);
            return skip('은퇴 시에는 응전할 수 없습니다.');
        }
        let detail: string;
        switch (this.active) {
            case 'attack':
                if (!this.fought) return skip('전투가 발생하지 않았습니다.');
                detail = `장수·성벽 상대 피해 +${this.rules.attackPercent}%`;
                break;
            case 'guard':
                if (state.guardTurns > 0) return skip(`이미 응전 태세입니다. 남은 기간 ${state.guardTurns}턴`);
                state.guardTurns = GUARD_TURNS;
                detail = `${GUARD_TURNS}턴 내 첫 방어전 ${this.guardEffect}`;
                break;
            case 'domestic':
                if (!this.forcedSuccess && !this.extraDevelopment) return skip('이미 성공했고 추가 개발량이 없습니다.');
                detail = this.extraDevelopment
                    ? `성공 확정 · 개발량 추가 +${this.extraDevelopment}`
                    : '성공 확정 · 개발 상한 도달';
                break;
        }
        state.energy -= this.rules.cost;
        log(`${label} 발동 · ${detail} · 기력 −${this.rules.cost} (남은 기력 ${state.energy})`);
        return { ...meta, personalStrategy: state };
    }
}
