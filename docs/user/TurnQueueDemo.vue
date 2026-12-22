<script setup lang="ts">
import { computed, ref } from 'vue';

const choices = ['모병', '훈련', '사기 진작', '농지 개간', '휴식'];
const initial = () => choices.slice(0, 3);
const queue = ref(initial());
const elapsed = ref(0);
const lastTurn = ref('');
const times = computed(() =>
    queue.value.map((_, index) => {
        const minute = (14 * 60 + 3 + (elapsed.value + index) * 10) % 1440;
        return [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, '0')).join(':');
    })
);

function moveUp(index: number): void {
    if (index < 1 || index >= queue.value.length) return;
    const previous = queue.value[index - 1];
    queue.value[index - 1] = queue.value[index];
    queue.value[index] = previous;
}

function advance(): void {
    lastTurn.value = `${times.value[0]} · ${queue.value[0]} 순서가 지났습니다.`;
    queue.value = [...queue.value.slice(1), '휴식'];
    elapsed.value += 1;
}

function reset(): void {
    queue.value = initial();
    elapsed.value = 0;
    lastTurn.value = '';
}
</script>

<template>
    <section class="turn-demo vp-raw" aria-label="예턴 연습">
        <div class="demo-heading">
            <strong>예턴 연습</strong>
            <span>10분 간격 · 3칸 예시</span>
        </div>
        <div class="demo-slots">
            <div v-for="(time, index) in times" :key="index" class="demo-slot">
                <time :datetime="time">{{ time }}</time>
                <select v-model="queue[index]" :aria-label="`${index + 1}번째 명령`">
                    <option v-for="choice in choices" :key="choice">{{ choice }}</option>
                </select>
                <button
                    type="button"
                    :disabled="index === 0"
                    :aria-label="`${index + 1}번째 명령을 위로`"
                    @click="moveUp(index)"
                >
                    ↑ 위로
                </button>
            </div>
        </div>
        <div class="demo-actions">
            <button type="button" class="advance" @click="advance">한 턴 진행</button>
            <button type="button" @click="reset">처음으로</button>
        </div>
        <div class="demo-result" role="status">
            <div v-if="lastTurn">{{ lastTurn }}</div>
            다음 차례는 <b>{{ times[0] }} · {{ queue[0] }}</b
            >입니다.
        </div>
        <small>순서만 연습합니다. 실제 게임에 저장되거나 자원이 바뀌지 않습니다.</small>
    </section>
</template>

<style scoped>
.turn-demo {
    margin: 20px 0 24px;
    border: 1px solid var(--vp-c-divider);
    border-radius: 12px;
    padding: 16px;
    background: var(--vp-c-bg-soft);
    color: var(--vp-c-text-1);
    font-size: 15px;
}
.demo-heading,
.demo-actions,
.demo-slot {
    display: flex;
    align-items: center;
    gap: 8px;
}
.demo-heading {
    justify-content: space-between;
    flex-wrap: wrap;
}
.demo-heading span,
small {
    color: var(--vp-c-text-2);
    font-size: 13px;
}
.demo-slots {
    display: grid;
    gap: 8px;
    margin: 14px 0;
}
.demo-slot time {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    min-width: 50px;
}
.demo-slot:first-child time {
    color: var(--vp-c-brand-1);
}
.turn-demo button,
.turn-demo select {
    border-radius: 7px;
    padding: 6px 12px;
    border: 1px solid var(--vp-c-divider);
    background: var(--vp-c-bg);
    color: var(--vp-c-text-1);
    min-height: 40px;
    cursor: pointer;
    white-space: nowrap;
}
.turn-demo select {
    appearance: auto;
    flex: 1;
    min-width: 0;
    font-size: 16px;
}
.turn-demo button:disabled {
    opacity: 0.45;
    cursor: default;
}
.turn-demo button:not(:disabled):hover,
.turn-demo select:hover {
    border-color: var(--vp-c-brand-1);
}
.turn-demo :is(select, button):focus-visible {
    outline: 2px solid var(--vp-c-brand-1);
    outline-offset: 2px;
}
.turn-demo button.advance {
    background: var(--vp-button-brand-bg);
    color: var(--vp-button-brand-text);
    border-color: transparent;
    font-weight: 600;
}
.turn-demo button.advance:hover {
    background: var(--vp-button-brand-hover-bg);
}
.demo-result {
    margin-top: 12px;
}
small {
    display: block;
    line-height: 1.65;
    margin-top: 6px;
}
@media (max-width: 400px) {
    .turn-demo {
        padding: 12px;
    }
    .turn-demo button,
    .turn-demo select {
        padding: 5px 8px;
    }
}
</style>
