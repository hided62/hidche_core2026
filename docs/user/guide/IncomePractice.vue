<script setup lang="ts">
import { computed, ref } from 'vue';
import {
    getGoldIncome,
    getRiceIncome,
    getWallIncome,
    getOutcome,
    type CityIncomeSource,
} from '../../../packages/logic/src/economy/nationIncome';
import { resolvePassiveCityValue } from '../../../packages/logic/src/economy/cityDevelopment';
import GuidePanel from './GuidePanel.vue';

const rate = ref(20);
const officers = ref(0);
const bill = ref(100);
const trust = ref(80);
const supplied = ref(true);
const city = computed<CityIncomeSource>(() => ({
    id: 1,
    population: 150000,
    populationMax: 200000,
    trust: trust.value,
    supplyState: supplied.value ? 1 : 0,
    agriculture: 8000,
    agricultureMax: 10000,
    commerce: 6000,
    commerceMax: 10000,
    security: 5000,
    securityMax: 10000,
    defence: 4500,
    defenceMax: 9000,
    wall: 5000,
    wallMax: 10000,
    meta: {},
}));
const income = computed(() => {
    const args: Parameters<typeof getGoldIncome> = [
        { rate: rate.value },
        [city.value],
        new Map([[city.value.id, officers.value]]),
        null,
        1,
    ];
    const food = getRiceIncome(...args);
    const wall = getWallIncome(...args);
    return { gold: getGoldIncome(...args), rice: food + wall, food, wall };
});
// 수입은 현재 수치로 비교하고, 반기 변화는 한도 아래 상업과 민심만 별도로 보여 준다.
const after = computed(() => {
    const { commerce, commerceMax, trust } = city.value;
    const base = Math.round(commerce * 0.99);
    const adjustment = 20 - rate.value;
    return {
        commerce: resolvePassiveCityValue(base, commerceMax, base * (1 + adjustment / 200)),
        trust: Math.min(100, Math.max(0, trust + adjustment)),
    };
});
const generals = [{ dedication: 400 }, { dedication: 1600 }, { dedication: 4900 }];
const need = computed(() => getOutcome(bill.value, generals));
const fmt = (value: number) => value.toLocaleString('ko-KR');
const reset = () => {
    rate.value = 20;
    officers.value = 0;
    bill.value = 100;
    trust.value = 80;
    supplied.value = true;
};
</script>

<template>
    <GuidePanel
        title="세율과 지급률 실험"
        caption="주민 15만 명, 상업 6,000인 도시에서 장수 세 명이 일합니다."
        reset="초기화"
        @reset="reset"
    >
        <div class="guide-actions" role="group" aria-label="세율 바로 선택">
            <button
                v-for="value in [17, 18, 20]"
                :key="value"
                type="button"
                :aria-pressed="rate === value"
                @click="rate = value"
            >
                {{ value }}%
            </button>
        </div>
        <div class="guide-grid">
            <label
                >세율 {{ rate }}%
                <input v-model.number="rate" type="range" aria-label="세율" min="5" max="30" step="1" />
            </label>
            <label
                >지급률 {{ bill }}%
                <input v-model.number="bill" type="range" aria-label="지급률" min="20" max="200" step="5" />
            </label>
            <label
                >민심 {{ trust }}
                <input v-model.number="trust" type="range" aria-label="민심" min="0" max="100" step="5" />
            </label>
            <label
                >보급
                <select v-model="supplied">
                    <option :value="true">연결</option>
                    <option :value="false">단절</option>
                </select>
            </label>
        </div>
        <label class="guide-label"
            >임지에 있는 도시 관직자
            <select v-model="officers">
                <option v-for="count in [0, 1, 2, 3]" :key="count" :value="count">
                    {{ count }}명 · 수입 {{ (1.05 ** count).toLocaleString('ko-KR', { maximumFractionDigits: 5 }) }}배
                </option>
            </select>
        </label>
        <div class="guide-block" role="status">
            <div class="guide-hint">현재 도시 수치로 계산한 세수</div>
            <div class="guide-grid">
                <div class="money">
                    1월 금<strong>{{ fmt(income.gold) }}</strong>
                </div>
                <div class="money">
                    7월 쌀<strong>{{ fmt(income.rice) }}</strong>
                </div>
            </div>
            <div class="guide-hint">쌀 수입 · 농업 {{ fmt(income.food) }} + 수비와 성벽 {{ fmt(income.wall) }}</div>
            <div v-if="supplied" class="guide-status">
                <strong>반기 정산 때 도시 변화</strong>
                <div>상업 {{ fmt(city.commerce) }} → {{ fmt(after.commerce) }}</div>
                <div>민심 {{ trust }} → {{ after.trust }}</div>
            </div>
            <div class="guide-divider">
                한 번에 지급할 목표 총액 <strong>{{ fmt(need) }}</strong>
                <div class="guide-hint">
                    1월에는 금, 7월에는 쌀로 지급합니다. 실제 지급액은 국가의 보유량에 따라 줄어들 수 있습니다.
                </div>
            </div>
            <div v-if="!supplied" class="guide-status">
                보급이 끊기면 이 도시의 세수는 0이 됩니다. 목표 봉급은 그대로입니다.
            </div>
        </div>
        <details>
            <summary>예시에 사용한 도시와 장수</summary>
            <div>
                농업 80%, 상업 60%, 치안 50%, 수비 4,500, 성벽 50%인 일반 도시입니다. 수도와 국가 성향 보정은 뺐습니다.
            </div>
            <div>장수의 헌신은 400, 1,600, 4,900입니다. 관직을 비워도 세 사람 모두 봉급을 받습니다.</div>
            <div>
                세율과 관직의 효과를 비교하기 위해 세수는 지금 수치로 고정해 계산합니다. 실제 정산에서는
                인구·민심·내정치가 바뀐 뒤 세금을 걷습니다.
            </div>
        </details>
    </GuidePanel>
</template>

<style scoped>
.guide-ui [type='range'] {
    padding: 0;
    cursor: pointer;
    accent-color: var(--guide-accent);
}
.money {
    display: grid;
    gap: 3px;
    font-size: 14px;
}
.money strong {
    font-size: clamp(19px, 6cqw, 26px);
    line-height: 1.2;
    color: var(--guide-accent);
}
details {
    font-size: 14px;
    margin-top: 12px;
}
summary {
    color: var(--guide-accent);
    font-weight: 600;
}
details div {
    margin-top: 8px;
}
</style>
