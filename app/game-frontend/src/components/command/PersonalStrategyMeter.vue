<script setup lang="ts">
import { computed } from 'vue';
import { STRATEGY_LABEL } from '@sammo-ts/common/game/personalStrategy';
import RichTooltip from '../ui/RichTooltip.vue';
import type { PersonalStrategyStatus } from './types';

const props = defineProps<{ status: PersonalStrategyStatus }>();
const uses = computed(() => Math.floor(props.status.energy / props.status.cost));
const attack = computed(() =>
    props.status.attackTurns ? `${STRATEGY_LABEL.attack} ${props.status.attackTurns}턴` : ''
);
const guard = computed(() => (props.status.guardTurns ? `${STRATEGY_LABEL.guard} ${props.status.guardTurns}턴` : ''));
const summary = computed(() => `기력 ${props.status.energy}/${props.status.capacity} · 비책 ${uses.value}회분`);
const remaining = computed(() => {
    const { energy, monthlyCharge, cost, capacity } = props.status;
    if (energy > capacity) return `환급으로 상한 초과 · 기력 ${capacity} 미만에서 회복 재개`;
    if (energy === capacity) return '기력 회복 완료';
    if (!monthlyCharge) return '재야 · 회복 없음';
    const nextUse = cost - (energy % cost);
    const remainingCapacity = capacity - energy;
    if (nextUse > remainingCapacity)
        return `매월 +${monthlyCharge} · 최대치까지 ${Math.ceil(remainingCapacity / monthlyCharge)}개월`;
    return `매월 +${monthlyCharge} · 다음 1회분까지 ${Math.ceil(nextUse / monthlyCharge)}개월`;
});
const details = computed(() => {
    const { peaceCharge, warCharge, cost } = props.status;
    return [
        ...(attack.value ? [`${attack.value} 남음 · 첫 출병에 소진`] : []),
        ...(guard.value ? [`${guard.value} 남음`] : []),
        remaining.value,
        `평시 +${peaceCharge} · 선포/전쟁 +${warCharge}`,
        `턴 편집에서 예약 · 비책 발동 시 기력 ${cost} 소모`,
    ];
});
</script>

<template>
    <span class="strategy-meter" role="region" aria-label="비책과 기력">
        <RichTooltip :title="summary" :description="details" test-id="personal-strategy" open-on-click>
            <span
                role="meter"
                aria-label="현재 기력"
                aria-valuemin="0"
                :aria-valuenow="status.energy"
                :aria-valuemax="Math.max(status.capacity, status.energy)"
                :aria-valuetext="summary"
            >
                {{ status.energy }}<span v-if="!attack && !guard" class="capacity">/{{ status.capacity }}</span>
            </span>
            <template v-if="attack && guard">
                <span class="attack-active">{{ STRATEGY_LABEL.attack }}{{ status.attackTurns }}</span>
                <span class="guard-active">{{ STRATEGY_LABEL.guard }}{{ status.guardTurns }}</span>
            </template>
            <template v-else>
                <span class="uses">({{ uses }}회)</span>
                <span v-if="attack" class="attack-active">{{ attack }}</span>
                <span v-if="guard" class="guard-active">{{ guard }}</span>
            </template>
        </RichTooltip>
    </span>
</template>

<style scoped>
.strategy-meter {
    display: block;
    height: 100%;
}

.strategy-meter :deep(.rich-tooltip-trigger) {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    height: 100%;
    line-height: 1;
}

.attack-active {
    color: #ffcc99;
}

.guard-active {
    color: #a8ddff;
}

@container (width < 84px) {
    .capacity,
    .uses:has(+ .attack-active, + .guard-active) {
        display: none;
    }
}
</style>
