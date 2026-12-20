<script setup lang="ts">
import { computed } from 'vue';
import type { PersonalStrategyStatus } from './types';

const props = defineProps<{ status: PersonalStrategyStatus }>();
const remaining = computed(() => {
    const { energy, monthlyCharge, cost, capacity } = props.status;
    if (energy === capacity) return '충전 완료';
    if (!monthlyCharge) return '재야 · 충전 정지';
    return `월 +${monthlyCharge} · 다음 1회분까지 ${Math.ceil((cost - (energy % cost)) / monthlyCharge)}개월`;
});
</script>

<template>
    <section class="strategy-meter" aria-label="개인 전략 에너지">
        <div>
            <strong>개인 전략</strong>
            <b>{{ status.energy }} / {{ status.capacity }}</b>
            <span>지금 {{ Math.floor(status.energy / status.cost) }}회분</span>
            <span v-if="status.guardTurns" class="guard-active">수비 {{ status.guardTurns }}턴 남음</span>
        </div>
        <progress :value="status.energy" :max="status.capacity" aria-label="개인 전략 충전량" />
        <div class="charge-info">
            <span>{{ remaining }}</span>
            <span>평시 +{{ status.peaceCharge }} · 선포/전쟁 +{{ status.warCharge }}</span>
        </div>
        <small>턴 편집에서 예약 · 발동할 때마다 에너지 {{ status.cost }} 소모</small>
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
