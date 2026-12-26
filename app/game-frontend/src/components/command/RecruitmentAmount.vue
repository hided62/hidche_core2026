<script setup lang="ts">
import { computed } from 'vue';
import {
    estimateRecruitmentGold,
    recruitmentAmount,
    type RecruitmentCapacity,
    type RecruitmentPreset,
} from './recruitmentAmount';
import type { RecruitmentCrewType } from './types';

const props = defineProps<{
    capacity: RecruitmentCapacity;
    unit: Pick<RecruitmentCrewType, 'id' | 'name' | 'baseCost'>;
    amount: number;
    mercenary: boolean;
    inline?: boolean;
}>();

const emit = defineEmits<{
    select: [];
    'update:amount': [amount: number];
}>();

const estimatedGold = computed(() => estimateRecruitmentGold(props.amount, props.unit.baseCost, props.mercenary));
const choose = (preset: RecruitmentPreset) => {
    emit('select');
    emit('update:amount', recruitmentAmount(preset, props.capacity, props.unit.id));
};
const update = (event: Event) => {
    emit('select');
    const value = Number((event.currentTarget as HTMLInputElement).value);
    emit('update:amount', Number.isFinite(value) ? value : 0);
};
</script>

<template>
    <component :is="inline ? 'span' : 'div'" class="amount-panel">
        <component :is="inline ? 'span' : 'div'" class="quick-buttons">
            <button type="button" @click="choose('half')">절반</button>
            <button type="button" @click="choose('fill')">채우기</button>
            <button type="button" @click="choose('full')">가득</button>
        </component>
        <label>
            <span>병력</span>
            <input :value="amount" type="number" min="1" step="1" @focus="emit('select')" @input="update" />
            <span>00명</span>
            <output :aria-label="inline ? `${unit.name} 예상 자금` : undefined"
                >{{ estimatedGold.toLocaleString() }}금</output
            >
        </label>
    </component>
</template>

<style scoped>
.quick-buttons {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
}
.quick-buttons button {
    min-height: 28px;
    border: 1px solid #777;
    background: #444;
    color: #fff;
}
.amount-panel label {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto minmax(76px, auto);
    align-items: center;
}
.amount-panel input {
    min-width: 0;
    height: 28px;
    box-sizing: border-box;
    text-align: right;
}
.amount-panel output {
    box-sizing: border-box;
    min-width: 0;
    padding: 4px;
    background: #ddd;
    color: #303030;
    text-align: right;
}
@media (max-width: 939px) {
    .mobile-selected-panel .amount-panel label {
        grid-template-columns: auto minmax(0, 1fr) auto 85px;
    }
    .mobile-selected-panel output {
        min-width: 0;
    }
}
@media (max-width: 440px) {
    .mobile-selected-panel .amount-panel label {
        grid-template-columns: auto minmax(34px, 1fr) auto;
    }
    .mobile-selected-panel output {
        grid-column: 1 / -1;
        min-height: 22px;
        padding: 2px 4px;
    }
    .mobile-selected-panel .quick-buttons button {
        min-height: 32px;
    }
}
</style>
