<script setup lang="ts">
import { computed, ref } from 'vue';
import {
    amplifyPattern,
    extractPattern,
    moveQueueRange,
} from '../../app/game-frontend/src/components/command/commandQueue';
import type { CommandPatternEntry } from '../../app/game-frontend/src/components/command/types';
import GuidePanel from './guide/GuidePanel.vue';

const choices = ['모병', '훈련', '사기 진작', '농지 개간', '휴식'];
const initial = () => [...choices.slice(0, 3), '휴식', '휴식', '휴식'];
const queue = ref(initial());
const elapsed = ref(0);
const lastTurn = ref('');
const advanced = ref(false);
const selected = ref<number[]>([]);
const clipboard = ref<CommandPatternEntry[]>([]);
const feedback = ref('');
const times = computed(() =>
    queue.value.slice(0, advanced.value ? 6 : 3).map((_, index) => {
        const minute = (14 * 60 + 3 + (elapsed.value + index) * 10) % 1440;
        return [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, '0')).join(':');
    })
);
const selection = computed(() => selected.value.toSorted((a, b) => a - b));
const rows = computed(() => queue.value.map((action, index) => ({ action, index, args: {} })));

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
    selected.value = [];
    feedback.value = '';
}

function toggleMode() {
    advanced.value = !advanced.value;
    selected.value = advanced.value ? [0, 1] : [];
    feedback.value = '';
}

function edit(operation: '복사하기' | '붙여넣기' | '반복하기' | '지우고 당기기' | '뒤로 밀기') {
    const indexes = selection.value;
    if (!indexes.length) return;
    const pattern = extractPattern(rows.value, indexes);
    if (operation === '복사하기') {
        clipboard.value = pattern;
    } else {
        const size = queue.value.length;
        const entries =
            operation === '반복하기'
                ? amplifyPattern(pattern, times.value.map((_, index) => index).slice(indexes[0]), size)
                : operation === '붙여넣기'
                  ? amplifyPattern(clipboard.value, indexes, size)
                  : moveQueueRange(rows.value, indexes, operation === '뒤로 밀기' ? 'push' : 'pull');
        for (const { turnList, action } of entries) {
            for (const index of turnList) queue.value[index] = action;
        }
    }
    feedback.value = `${indexes.map((index) => index + 1).join(', ')}번째 칸 · ${operation} 완료`;
    selected.value = [];
}

function reset(): void {
    queue.value = initial();
    elapsed.value = 0;
    lastTurn.value = '';
    advanced.value = false;
    selected.value = [];
    clipboard.value = [];
    feedback.value = '';
}
</script>

<template>
    <GuidePanel
        class="turn-demo"
        title="예턴 연습"
        :caption="`10분 간격 · ${times.length}칸 예시`"
        reset="처음으로"
        @reset="reset"
    >
        <div class="demo-slots">
            <div v-for="(time, index) in times" :key="index" class="demo-slot">
                <label>
                    <input
                        v-if="advanced"
                        v-model="selected"
                        type="checkbox"
                        :value="index"
                        :aria-label="`${index + 1}번째 칸 선택`"
                    />
                    <time :datetime="time">{{ time }}</time>
                </label>
                <select v-model="queue[index]" :aria-label="`${index + 1}번째 명령`">
                    <option v-for="choice in choices" :key="choice">{{ choice }}</option>
                </select>
                <button
                    v-if="!advanced"
                    type="button"
                    :disabled="index === 0"
                    :aria-label="`${index + 1}번째 명령을 위로`"
                    @click="moveUp(index)"
                >
                    ↑ 위로
                </button>
            </div>
        </div>
        <div v-if="advanced" class="guide-block">
            <strong>선택한 턴을</strong>
            <div class="guide-actions">
                <button
                    v-for="option in ['복사하기', '붙여넣기', '반복하기', '지우고 당기기', '뒤로 밀기'] as const"
                    :key="option"
                    type="button"
                    :disabled="!selected.length || (option === '붙여넣기' && !clipboard.length)"
                    @click="edit(option)"
                >
                    {{ option }}
                </button>
            </div>
            <div class="guide-hint" aria-live="polite">
                {{ feedback || '첫 두 칸을 선택해 두었습니다. 반복하기를 눌러 보세요.' }}
                {{ selected.length }}칸 선택 중
            </div>
        </div>
        <div class="guide-actions">
            <button type="button" class="guide-main" @click="advance">한 턴 진행</button>
            <button type="button" @click="toggleMode">{{ advanced ? '일반 모드' : '고급 모드' }}</button>
        </div>
        <div class="guide-status" role="status">
            <div v-if="lastTurn">{{ lastTurn }}</div>
            다음 차례는 <b>{{ times[0] }} · {{ queue[0] }}</b
            >입니다.
        </div>
        <div class="guide-hint">
            일반 모드에는 앞 3칸만 보입니다. 순서와 편집만 연습하며 실제 게임에 저장되거나 자원이 바뀌지 않습니다.
        </div>
    </GuidePanel>
</template>

<style scoped>
.demo-slots {
    display: grid;
    gap: 8px;
    margin: 14px 0;
}
.demo-slot,
.demo-slot label {
    display: flex;
    align-items: center;
    gap: 8px;
}
.demo-slot time {
    font-weight: 600;
    min-width: 46px;
}
.demo-slot:first-child time {
    color: var(--guide-accent);
}
.guide-ui .demo-slot select {
    flex: 1;
    margin: 0;
    padding-inline: 5px;
}
.guide-ui .demo-slot button {
    white-space: nowrap;
    padding-inline: 8px;
}
.guide-ui .demo-slot input {
    appearance: auto;
    width: 20px;
    height: 20px;
    min-height: 20px;
    margin: 0;
    padding: 0;
    accent-color: var(--guide-accent);
    cursor: pointer;
}
</style>
