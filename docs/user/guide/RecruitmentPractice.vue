<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import RecruitmentAmount from '../../../app/game-frontend/src/components/command/RecruitmentAmount.vue';
import {
    estimateRecruitmentGold,
    recruitmentAmount,
} from '../../../app/game-frontend/src/components/command/recruitmentAmount';
import GuidePanel from './GuidePanel.vue';
import { personnel, stats, technology } from '../.generated/practice.json';

const regular = personnel.find((unit) => unit.name === '보병')!;
const groups = [...new Set(personnel.map((unit) => unit.group))];
const id = ref(regular.id);
const mercenary = ref(false);
const leadership = ref(60);
const existing = ref(1500);
const level = ref(0);
const tech = computed(() => technology[level.value]!);
const unit = computed(() => {
    const current = personnel.find((item) => item.id === id.value)!;
    return { ...current, baseCost: current.cost * tech.value.cost };
});
// 소형은 정수 기본 단가에 소수 둘째 자리까지의 기술 계수를 곱한다.
// 표시 단가만 0.01금 단위로 다루고 게임 견적에는 보정한 원래 값을 전달한다.
const priceHundredths = computed(() => Math.round(unit.value.baseCost * 100));
const capacity = computed(() => ({
    fullLeadership: leadership.value,
    currentCrewTypeId: regular.id,
    crew: existing.value,
}));
const amount = ref(1);
const fill = () => {
    amount.value = recruitmentAmount('fill', capacity.value, id.value);
};
watch([capacity, id], fill, { immediate: true });
const valid = computed(
    () => Number.isSafeInteger(amount.value * 100) && Number.isInteger(amount.value) && amount.value > 0
);
const roundingDifferences = computed(() => {
    if (!valid.value) return [];
    const differences: string[] = [];
    for (const hire of [false, true]) {
        const total = amount.value * priceHundredths.value * (hire ? 2 : 1);
        const quote = estimateRecruitmentGold(amount.value, unit.value.baseCost, hire);
        // 예: 보병 2등급 20칸은 234.00000000000003금을 올려 235금으로 표시한다.
        if (Number.isSafeInteger(total) && total % 100 === 0 && quote === total / 100 + 1) {
            differences.push(`${hire ? '모병' : '징병'} ${(total / 100).toLocaleString('ko-KR')}금`);
        }
    }
    return differences;
});
const changed = computed(() => existing.value > 0 && id.value !== regular.id);
const room = computed(() => leadership.value * 100 - (changed.value ? 0 : existing.value));
const reset = () => {
    id.value = regular.id;
    mercenary.value = false;
    leadership.value = 60;
    existing.value = 1500;
    level.value = 0;
    fill();
};
</script>

<template>
    <GuidePanel
        title="징병·모병 견적 연습"
        caption="공백지 소형 · 부상, 성격, 특기, 장비 보정은 뺀 예입니다."
        reset="초기화"
        @reset="reset"
    >
        <div class="guide-grid">
            <label
                >병종
                <select v-model="id">
                    <optgroup v-for="group in groups" :key="group" :label="group">
                        <option
                            v-for="item in personnel.filter((row) => row.group === group)"
                            :key="item.id"
                            :value="item.id"
                        >
                            {{ item.name }}
                        </option>
                    </optgroup>
                </select>
            </label>
            <label
                >국가 기술
                <select v-model="level">
                    <option v-for="row in technology" :key="row.level" :value="row.level">{{ row.level }}등급</option>
                </select>
            </label>
            <label
                >최대 통솔
                <select v-model="leadership">
                    <option v-for="n in stats.max - stats.min + 1" :key="n" :value="stats.min + n - 1">
                        {{ stats.min + n - 1 }}
                    </option>
                </select>
            </label>
            <label
                >현재 병력
                <select v-model="existing">
                    <option :value="0">없음</option>
                    <option :value="1500">보병 1,500명</option>
                </select>
            </label>
        </div>
        <div class="guide-block">
            <div class="guide-split">
                <strong>{{ unit.name }}</strong>
                <span>공격 {{ unit.attack + tech.ability }} · 방어 {{ unit.defence + tech.ability }}</span>
            </div>
            <div class="guide-hint">
                징병 단가 {{ priceHundredths / 100 }}금 ({{ unit.cost }}금 ×
                {{ tech.cost.toLocaleString('ko-KR') }})<br />
                모병 단가 {{ (priceHundredths * 2) / 100 }}금 (징병 단가의 2배)
            </div>
            <div class="guide-grid">
                <button type="button" :aria-pressed="!mercenary" @click="mercenary = false">징병</button>
                <button type="button" :aria-pressed="mercenary" @click="mercenary = true">모병</button>
            </div>
            <RecruitmentAmount v-model:amount="amount" :unit="unit" :capacity="capacity" :mercenary="mercenary" />
            <div class="guide-hint">숫자 한 칸이 100명입니다. 입력한 수에 대해 예상 금액을 올림해 표시합니다.</div>
        </div>
        <div class="guide-status" role="status">
            <div v-if="!valid" class="guide-error">병력을 1 이상의 정수로 입력하세요.</div>
            <template v-else>
                <strong
                    >{{ unit.name }} {{ (amount * 100).toLocaleString('ko-KR') }}명
                    {{ mercenary ? '모병' : '징병' }} 예약 예시</strong
                >
                <div>
                    같은 수를 {{ mercenary ? '징병' : '모병' }}하면 예상
                    {{ estimateRecruitmentGold(amount, unit.baseCost, !mercenary).toLocaleString('ko-KR') }}금입니다.
                </div>
                <div v-if="roundingDifferences.length" class="guide-hint">
                    표시 단가로 계산하면 {{ roundingDifferences.join(' · ') }}입니다. 이 경우 게임 견적은 소수 계산
                    오차까지 올려 1금 높게 표시됩니다.
                </div>
                <div v-if="changed" class="guide-error">병종이 바뀌므로 기존 보병은 소집 해제됩니다.</div>
                <div v-if="amount * 100 > room" class="guide-error">
                    통솔로 받아들일 수 있는 추가 병력은 최대 {{ room.toLocaleString('ko-KR') }}명입니다.
                </div>
                <div v-if="unit.tech > level * 1000" class="guide-error">
                    기술력 {{ unit.tech.toLocaleString('ko-KR') }} 이상 필요 · 현재 등급이 낮습니다.
                </div>
                <div v-if="unit.conditions.length">따로 확인할 조건 · {{ unit.conditions.join(' · ') }}</div>
            </template>
        </div>
    </GuidePanel>
</template>

<style scoped>
@container guide (max-width: 290px) {
    .guide-ui .guide-grid select {
        padding-inline: 3px;
        font-size: 14px;
    }
}
.guide-ui :deep(.amount-panel label) {
    gap: 5px;
    margin-top: 8px;
}
.guide-ui :deep(.amount-panel input) {
    margin: 0;
}
.guide-ui :deep(.amount-panel output) {
    background: var(--guide-wash);
    color: var(--guide-accent);
    font-weight: 700;
    padding: 6px 8px;
    border-radius: 6px;
}
.guide-ui :deep(.quick-buttons) {
    gap: 6px;
}
.guide-ui :deep(.quick-buttons button) {
    min-height: 40px;
    color: var(--vp-c-text-1);
    background: var(--guide-paper);
    border-color: var(--guide-line);
    padding-inline: 2px;
}
.guide-ui :deep(.quick-buttons button:hover) {
    background-color: var(--guide-wash);
    color: var(--guide-accent);
}
@container guide (max-width: 365px) {
    .guide-ui :deep(.amount-panel label) {
        grid-template-columns: auto minmax(0, 1fr) auto;
    }
    .guide-ui :deep(.amount-panel output) {
        grid-column: 1 / -1;
    }
}
</style>
