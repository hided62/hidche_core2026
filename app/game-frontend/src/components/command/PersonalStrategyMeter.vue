<script setup lang="ts">
import { computed } from 'vue';
import { STRATEGY_LABEL } from '@sammo-ts/common/game/personalStrategy';
import type { PersonalStrategyStatus } from './types';

const props = defineProps<{ status: PersonalStrategyStatus }>();
const remaining = computed(() => {
    const { energy, monthlyCharge, cost, capacity } = props.status;
    if (energy === capacity) return '기력 회복 완료';
    if (!monthlyCharge) return '재야 · 회복 없음';
    return `매월 +${monthlyCharge} · 다음 1회분까지 ${Math.ceil((cost - (energy % cost)) / monthlyCharge)}개월`;
});
</script>

<template>
    <section class="strategy-meter" aria-label="비책과 기력">
        <div>
            <strong>기력</strong>
            <b>{{ status.energy }} / {{ status.capacity }}</b>
            <span>비책 {{ Math.floor(status.energy / status.cost) }}회분</span>
            <span v-if="status.guardTurns" class="guard-active"
                >{{ STRATEGY_LABEL.guard }} {{ status.guardTurns }}턴 남음</span
            >
        </div>
        <progress :value="status.energy" :max="status.capacity" aria-label="현재 기력" />
        <div class="charge-info">
            <span>{{ remaining }}</span>
            <span>평시 +{{ status.peaceCharge }} · 선포/전쟁 +{{ status.warCharge }}</span>
        </div>
        <small>턴 편집에서 예약 · 비책 발동 시 기력 {{ status.cost }} 소모</small>
    </section>
</template>

<style scoped>
.strategy-meter {
    display: grid;
    gap: 4px;
    padding: 6px 8px;
    background: #0c1a41;
    color: #fff;
    font-variant-numeric: tabular-nums;
}
.strategy-meter > div {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 3px 8px;
}
.strategy-meter b {
    color: #7bf1d6;
}
.guard-active {
    color: #a8ddff;
}
.strategy-meter progress {
    width: 100%;
    height: 6px;
    border: 0;
    appearance: none;
    background: #33486a;
}
.strategy-meter progress::-webkit-progress-bar {
    background: #33486a;
}
.strategy-meter progress::-webkit-progress-value {
    background: #55d4b8;
}
.strategy-meter progress::-moz-progress-bar {
    background: #55d4b8;
}
.charge-info,
.strategy-meter small {
    font-size: var(--sammo-font-size-small);
    color: #cedbec;
}
.strategy-meter small {
    text-align: start;
}
</style>
