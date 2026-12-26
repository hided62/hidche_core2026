<script setup lang="ts">
import { computed, ref } from 'vue';
import '../../app/game-frontend/src/assets/styles/tokens.css';
import '../../app/game-frontend/src/assets/styles/legacy-controls.css';
import CityBasicCard from '../../app/game-frontend/src/components/main/CityBasicCard.vue';
import CommandSelectForm from '../../app/game-frontend/src/components/main/CommandSelectForm.vue';
import type { CommandGroup } from '../../app/game-frontend/src/components/command/types';

const city = {
    id: 1,
    name: '성도',
    level: 5,
    levelName: '대도시',
    regionName: '익주',
    nationId: 1,
    nationName: '촉',
    nationColor: '#226449',
    population: 32000,
    populationMax: 60000,
    trust: 85,
    trade: 100,
    agriculture: 300,
    agricultureMax: 800,
    commerce: 600,
    commerceMax: 800,
    security: 720,
    securityMax: 900,
    defence: 450,
    defenceMax: 600,
    wall: 500,
    wallMax: 700,
    supplyState: 1,
    frontState: 0,
};

const choices = [
    { name: '정착 장려', field: 'population', label: '주민', after: 34000, hint: '도시에 사는 주민이 늘어납니다.' },
    {
        name: '농지 개간',
        field: 'agriculture',
        label: '농업',
        after: 400,
        hint: '농업을 높이면 7월에 거둘 쌀이 늘어납니다.',
    },
    { name: '상업 투자', field: 'commerce', label: '상업', after: 700, hint: '상업은 1월에 거두는 금과 관련됩니다.' },
    {
        name: '치안 강화',
        field: 'security',
        label: '치안',
        after: 820,
        hint: '치안이 높으면 높은 세율로 인한 인구 감소를 줄일 수 있습니다.',
    },
] as const;
const general: CommandGroup[] = [
    {
        category: '내정',
        values: choices.map(({ name }) => ({
            key: name,
            name,
            possible: true,
            status: 'available',
            reqArg: false,
            inputFields: [],
        })),
    },
];
const selected = ref('');
const choice = computed(() => choices.find(({ name }) => name === selected.value));
const preview = computed(() => (choice.value ? { ...city, [choice.value.field]: choice.value.after } : city));
</script>

<template>
    <section class="city-demo vp-raw" aria-label="내정 연습">
        <div class="demo-heading">
            <strong>내정 연습</strong>
            <button type="button" :disabled="!choice" @click="selected = ''">처음으로</button>
        </div>
        <div class="game-preview" :data-changed="choice?.label">
            <CityBasicCard :city="preview" :loading="false" />
            <CommandSelectForm :command-table="{ general, nation: [] }" :loading="false" @select="selected = $event" />
        </div>
        <div class="result" role="status">
            <template v-if="choice">
                <strong
                    >{{ choice.name }} · {{ choice.label }} {{ city[choice.field].toLocaleString('ko-KR') }} →
                    {{ choice.after.toLocaleString('ko-KR') }}</strong
                >
                <div>{{ choice.hint }}</div>
            </template>
            <template v-else>내정 명령을 선택하면 바뀌는 수치를 보여 드립니다.</template>
        </div>
        <small>증가량은 설명을 위한 예시입니다. 실제 게임에 저장되지 않습니다.</small>
    </section>
</template>

<style scoped>
.city-demo {
    margin: 20px 0 24px;
    padding: 16px;
    border: 1px solid var(--vp-c-divider);
    border-radius: 12px;
    background: var(--vp-c-bg-soft);
    font-size: 15px;
    word-break: keep-all;
    container-type: inline-size;
}
.demo-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
}
.demo-heading button {
    color: var(--vp-c-brand-1);
    padding: 4px 8px;
    font-size: 14px;
    font-weight: 600;
}
.demo-heading button:disabled,
small {
    color: var(--vp-c-text-2);
}
.game-preview {
    --sammo-texture-walnut: none;
    --sammo-texture-blue: none;
    background: #141414;
    color: var(--sammo-color-text);
    font: var(--sammo-font-size-normal)/1.5 var(--sammo-font-sans);
}
.game-preview :deep(.category-list) {
    grid-template-columns: 1fr;
}
[data-changed='주민'] :deep([data-city-progress='주민']),
[data-changed='농업'] :deep([data-city-progress='농업']),
[data-changed='상업'] :deep([data-city-progress='상업']),
[data-changed='치안'] :deep([data-city-progress='치안']) {
    background-color: #735018;
    outline: 2px solid #ffda75;
    outline-offset: -2px;
    color: #fff6cf;
}
/* 공개 가이드는 게임 이미지 서버에 요청하지 않고 게이지의 실제 너비만 사용한다. */
.game-preview :deep(.legacy-progress) {
    background-color: #0a1428;
    background-image: none !important;
}
.game-preview :deep(.legacy-progress__fill) {
    background-color: #55b9eb;
    background-image: none !important;
}
.result {
    margin: 12px 0 4px;
    min-height: 3em;
    line-height: 1.5;
}
.result strong {
    color: var(--vp-c-brand-1);
}
small {
    display: block;
    line-height: 1.5;
}
@container (max-width: 520px) {
    .game-preview :deep(.city-grid) {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        font-size: var(--sammo-font-size-small);
    }
    .game-preview :deep(.city-officer) {
        grid-area: auto;
    }
}
</style>
