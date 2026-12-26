<script setup lang="ts">
import { computed, ref } from 'vue';
import GuidePanel from './GuidePanel.vue';

const cases = [
    {
        rice: 50,
        train: 90,
        morale: 85,
        reason: 0,
        explanation:
            '병력 5,000명의 100분의 1은 50입니다. 쌀이 50 이하면 수비 순서 계산에서 제외됩니다. 딱 50이므로 부족합니다.',
    },
    {
        rice: 200,
        train: 90,
        morale: 69,
        reason: 1,
        explanation: '훈련은 70 이상이지만 사기가 69입니다. 둘 중 하나만 기준에 못 미쳐도 제외됩니다.',
    },
    {
        rice: 51,
        train: 70,
        morale: 70,
        reason: 2,
        explanation:
            '쌀은 50을 넘고 훈련·사기는 각각 70 이상입니다. 이 세 조건은 통과합니다. 전투에 실제로 나서는 순서는 별도로 정해집니다.',
    },
];
const answers = ['군량 부족', '훈련·사기 미달', '세 조건 통과'];
const current = ref(0);
const choice = ref<number>();
const row = computed(() => cases[current.value]!);
const next = (index: number) => {
    current.value = index;
    choice.value = undefined;
};
</script>

<template>
    <GuidePanel
        title="이 장수는 수비에 설 수 있을까요?"
        caption="수비 참여를 켠 아군 장수 · 병력 5,000명 · 수비 기준 70"
        reset="다시 풀기"
        @reset="next(0)"
    >
        <div class="guide-block">
            <strong>상황 {{ current + 1 }} / {{ cases.length }}</strong>
            <div class="readings">
                <div>
                    쌀<strong>{{ row.rice }}</strong>
                </div>
                <div>
                    훈련<strong>{{ row.train }}</strong>
                </div>
                <div>
                    사기<strong>{{ row.morale }}</strong>
                </div>
            </div>
            <div class="guide-actions">
                <button
                    v-for="(label, i) in answers"
                    :key="label"
                    type="button"
                    :aria-pressed="i === choice"
                    @click="choice = i"
                >
                    {{ label }}
                </button>
            </div>
        </div>
        <div v-if="choice !== undefined" role="status" class="guide-status">
            <strong :class="choice === row.reason ? 'guide-color' : 'guide-error'">{{
                choice === row.reason ? '맞았습니다.' : '다시 살펴보세요.'
            }}</strong>
            {{ row.explanation }}
        </div>
        <div v-if="choice === row.reason" class="guide-actions">
            <button type="button" class="guide-main" @click="next((current + 1) % cases.length)">
                {{ current === cases.length - 1 ? '첫 상황으로' : '다음 상황' }}
            </button>
        </div>
    </GuidePanel>
</template>
<style scoped>
.readings {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    margin-block: 16px;
}
.readings div {
    border-left: 2px solid var(--guide-line);
    padding-left: 10px;
    color: var(--guide-note);
}
.readings strong {
    display: block;
    color: var(--guide-accent);
    font-size: 22px;
}
</style>
