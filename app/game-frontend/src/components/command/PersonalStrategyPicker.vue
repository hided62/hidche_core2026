<script setup lang="ts">
import { computed } from 'vue';
import {
    canPairPersonalStrategy,
    GUARD_TURNS,
    PERSONAL_STRATEGIES,
    STRATEGY_LABEL,
    type PersonalStrategy,
} from '@sammo-ts/common/game/personalStrategy';
import type { PersonalStrategyStatus, ReservedCommandRow } from './types';

const props = defineProps<{
    status: PersonalStrategyStatus;
    rows: ReservedCommandRow[];
    reservedCount: number;
    pending: boolean;
    failed: boolean;
    stale: boolean;
}>();
const emit = defineEmits<{ choose: [strategy: PersonalStrategy | null] }>();
const compatible = (key: PersonalStrategy) => props.rows.every((row) => canPairPersonalStrategy(row.action, key));
const selected = (key: PersonalStrategy) => props.rows.every((row) => row.personalStrategy === key);
const count = computed(() => props.rows.filter((row) => row.personalStrategy).length);
// 회복량이나 전투 성공 여부는 확정할 수 없어 현재 기력을 기준으로만 안내한다.
const plannedCount = computed(() => props.reservedCount - count.value + props.rows.length);
const hint = computed(() => {
    if (props.pending) return '비책 저장 중…';
    if (props.stale) return `${props.failed ? '저장 실패 · ' : ''}턴이 변경되었습니다. 다시 열어 주세요.`;
    if (props.failed) return '저장 실패 · 최신 턴 목록을 확인해 주세요.';
    if (!compatible('guard')) return '은퇴에는 비책을 쓸 수 없습니다.';
    if (props.rows.length > 1 && !compatible('attack') && !compatible('domestic')) {
        return '맹공은 출병만, 독려는 도시 개발만 선택하세요.';
    }
    if (compatible('attack'))
        return `${STRATEGY_LABEL.attack} · 장수·성벽 피해 +${props.status.attackPercent}% (돌격 중첩)`;
    if (compatible('domestic'))
        return `${STRATEGY_LABEL.domestic} · 성공 확정, 개발량 +${props.status.domesticPercent}%`;
    return '맹공은 출병에, 독려는 도시 개발에 쓸 수 있습니다.';
});
const guardEffect = computed(
    () => `받는 피해 −${props.status.guardPercent}% · 주는 피해 +${props.status.guardPercent}%`
);
const description = (key: PersonalStrategy): string => {
    switch (key) {
        case 'attack':
            return `출병 시 모든 상대(장수·성벽)에게 주는 피해 +${props.status.attackPercent}% · 돌격과 중첩`;
        case 'guard':
            return `${GUARD_TURNS}턴 내 첫 방어전 · ${guardEffect.value}`;
        case 'domestic':
            return `농업·상업·치안·수비·성벽 성공 확정 (보상·연속 성공 포함) · 개발량 +${props.status.domesticPercent}%`;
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
                :disabled="pending || stale || !compatible(key) || selected(key)"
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
            <div v-if="compatible('guard')">
                {{ STRATEGY_LABEL.guard }} · {{ GUARD_TURNS }}턴 내 첫 방어전<br />{{ guardEffect }}
            </div>
            <div v-if="status.energy < plannedCount * status.cost" class="warning">
                예약 후 {{ plannedCount }}칸 · 기력 부족 시 비책만 생략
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
.warning {
    color: #ffcd80;
}
</style>
