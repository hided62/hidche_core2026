<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue';
import tippy, { type Instance } from 'tippy.js';
import {
    formatPersonalStrategyName,
    STRATEGY_LABEL,
    type PersonalStrategy,
} from '@sammo-ts/common/game/personalStrategy';

const props = defineProps<{
    turn: number;
    strategy: PersonalStrategy;
    cost: number;
    shortageEnergy: number | undefined;
}>();
const button = ref<HTMLButtonElement | null>(null);
const label = computed(() => `${formatPersonalStrategyName(props.strategy)} 예약`);
const warning = computed(() =>
    props.shortageEnergy === undefined ? '' : `기력 부족 예상 · 실행 직전 ${props.shortageEnergy} / 필요 ${props.cost}`
);

// 배지 자체를 툴팁 대상으로 써서 탭 순서와 한 번 눌러 편집하는 동작을 유지한다.
let tip: Instance | undefined;
watchEffect((onCleanup) => {
    if (!button.value || !warning.value) return;
    tip = tippy(button.value, {
        theme: 'sammo-rich',
        content: warning.value,
        touch: ['hold', 500],
        aria: { content: null },
    });
    onCleanup(() => {
        tip?.destroy();
        tip = undefined;
    });
});

const dismiss = () => {
    tip?.clearDelayTimeouts();
    tip?.hide();
};
const finishTouch = (event: TouchEvent) => {
    // 길게 눌러 설명을 읽은 뒤 손을 떼면 편집창까지 열리는 합성 클릭만 막는다.
    if (tip?.state.isVisible && event.cancelable) event.preventDefault();
};
</script>

<template>
    <button
        ref="button"
        class="strategy-badge"
        type="button"
        :data-strategy="strategy"
        :class="{ 'energy-warning': warning }"
        :aria-label="`${turn}턴 ${label} · 변경 또는 취소`"
        :aria-description="warning || undefined"
        :title="warning ? '' : label"
        @touchend.capture="finishTouch"
        @touchcancel="dismiss"
        @keydown.esc="dismiss"
        @click="dismiss"
    >
        {{ STRATEGY_LABEL[strategy] }}
    </button>
</template>

<style scoped>
.strategy-badge {
    grid-column: 2;
    grid-row: 1;
    align-self: center;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    padding: 0;
    width: 36px;
    height: 24px;
    border-radius: 4px;
    line-height: 1;
    font-family: inherit;
    font-size: var(--sammo-font-size-small);
    font-weight: 700;
    color: #ffe1c1;
    border: 1px solid #ad664e;
    background: #66372c;
    cursor: pointer;
}
.strategy-badge[data-strategy='guard'] {
    background: #194e73;
    border-color: #5197c6;
    color: #d4efff;
}
.strategy-badge[data-strategy='domestic'] {
    background: #175549;
    border-color: #45967e;
    color: #abffe2;
}
.strategy-badge:hover {
    filter: brightness(1.2);
}
.strategy-badge:focus-visible {
    outline: 2px solid #ffe396;
}
.strategy-badge:active {
    filter: brightness(0.85);
}
.energy-warning {
    position: relative;
}
.energy-warning::after {
    content: '!';
    position: absolute;
    top: -3px;
    right: -2px;
    display: grid;
    place-items: center;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    color: #302200;
    background: #ffce63;
    font-size: var(--sammo-font-size-smaller);
    font-weight: 800;
    pointer-events: none;
}
</style>
