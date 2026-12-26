<script setup lang="ts">
import { computed } from 'vue';
import {
    ATTACK_TURNS,
    GUARD_TURNS,
    PERSONAL_STRATEGIES,
    STRATEGY_LABEL,
    type PersonalStrategy,
} from '@sammo-ts/common/game/personalStrategy';
import type { PersonalStrategyStatus, ReservedCommandRow } from './types';

const props = defineProps<{
    status: PersonalStrategyStatus;
    rows: ReservedCommandRow[];
    shortageCount: number;
    pending: boolean;
    failed: boolean;
    stale: boolean;
}>();
const emit = defineEmits<{ choose: [strategy: PersonalStrategy | null] }>();
const domesticTargets = '농지 개간·상업 투자·치안 강화·수비 강화·성벽 보수·주민 선정·정착 장려·기술 연구';
const selected = (key: PersonalStrategy) => props.rows.every((row) => row.personalStrategy === key);
const count = computed(() => props.rows.filter((row) => row.personalStrategy).length);
const hint = computed(() => {
    if (props.pending) return '비책 저장 중…';
    if (props.stale) return `${props.failed ? '저장 실패 · ' : ''}턴이 변경되었습니다. 다시 열어 주세요.`;
    if (props.failed) return '저장 실패 · 최신 턴 목록을 확인해 주세요.';
    return '자율행동 포함, 실행 조건이 맞을 때만 기력 소모';
});
const guardEffect = computed(
    () => `받는 피해 −${props.status.guardPercent}% · 주는 피해 +${props.status.guardPercent}%`
);
const description = (key: PersonalStrategy): string => {
    switch (key) {
        case 'attack':
            return `발동 턴 포함 ${ATTACK_TURNS}턴 내 첫 출병 · 장수·성벽에 주는 피해 +${props.status.attackPercent}% · 출병 없이 만료 시 기력 전액 환급`;
        case 'guard':
            return `${GUARD_TURNS}턴 내 첫 방어전 · ${guardEffect.value}`;
        case 'domestic':
            return `${domesticTargets} 성공 확정 (보상·연속 성공 포함) · 증가량 +${props.status.domesticPercent}%`;
    }
};
</script>

<template>
    <div class="strategy-picker" role="group" aria-label="비책">
        <div class="strategy-heading">
            <strong
                >비책<span v-if="rows.length > 1"> · {{ rows.length }}칸</span
                ><span v-else-if="rows[0]"> · {{ rows[0].index + 1 }}턴</span></strong
            >
            <span>기력 {{ status.energy }} / {{ status.capacity }} · 1회 {{ status.cost }}</span>
        </div>
        <div class="strategy-buttons">
            <button
                v-for="key in PERSONAL_STRATEGIES"
                :key="key"
                type="button"
                :aria-pressed="selected(key)"
                :title="description(key)"
                :disabled="pending || stale || selected(key)"
                @click="emit('choose', key)"
            >
                {{ STRATEGY_LABEL[key] }}
            </button>
            <button type="button" :disabled="pending || stale || count === 0" @click="emit('choose', null)">
                비책만 취소
            </button>
        </div>
        <div role="status" :class="{ warning: failed || stale }">{{ hint }}</div>
        <template v-if="!pending && !failed && !stale">
            <div class="strategy-effects">
                <div>
                    {{ STRATEGY_LABEL.attack }} · {{ ATTACK_TURNS }}턴 내 첫 출병<br />장수·성벽 피해 +{{
                        status.attackPercent
                    }}% · 만료 시 전액 환급
                </div>
                <div>{{ STRATEGY_LABEL.guard }} · {{ GUARD_TURNS }}턴 내 첫 방어전<br />{{ guardEffect }}</div>
                <div>
                    {{ STRATEGY_LABEL.domestic }} · 성공 확정, 증가량 +{{ status.domesticPercent }}%<br />
                    {{ domesticTargets }}
                </div>
            </div>
            <div v-if="shortageCount" class="warning">
                예약 후 {{ shortageCount }}칸 부족 예상 · 기력 부족 시 비책만 생략
            </div>
        </template>
    </div>
</template>

<style scoped>
.strategy-picker {
    display: grid;
    gap: 4px;
    border: 1px solid #486478;
    padding: 6px;
    margin-top: 6px;
    background: #0b203b;
    color: #dfefff;
    font-size: var(--sammo-font-size-small);
    line-height: 1.35;
    text-align: left;
    white-space: normal;
}
.strategy-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 3px;
    font-variant-numeric: tabular-nums;
}
.strategy-heading strong {
    color: #8aefda;
    font-size: var(--sammo-font-size-normal);
}
.strategy-buttons {
    display: grid;
    grid-template-columns: repeat(3, 1fr) 1.8fr;
    gap: 3px;
}
.strategy-buttons button {
    min-height: 32px;
    display: grid;
    place-items: center;
    border: 1px solid #5378a0;
    border-radius: 3px;
    padding: 2px;
    color: white;
    background: #24517d;
    font: inherit;
    font-size: var(--sammo-font-size-normal);
    font-weight: bold;
    cursor: pointer;
}
.strategy-buttons button:last-child {
    background: #434854;
    border-color: #6c7786;
}
.strategy-buttons button:disabled {
    background: #1b2d43;
    color: #95a4b9;
    border-color: #32455b;
    cursor: default;
}
.strategy-buttons button[aria-pressed='true'] {
    color: #bcffed;
    border-color: #74ebcb;
    background: #185448;
}
.strategy-buttons button:enabled:hover {
    background: #156c66;
}
.strategy-buttons button:enabled:active {
    background: #105752;
}
.strategy-buttons button:focus-visible {
    outline: 2px solid #ffe396;
    outline-offset: 1px;
}
.strategy-effects {
    display: grid;
    gap: 3px;
}

.warning {
    color: #ffcd80;
}
</style>
