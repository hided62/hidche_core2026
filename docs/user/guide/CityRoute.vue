<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { PracticeCity } from './fieldGuide';
import { supplyRoute } from './supplyRoute';

const { cities } = defineProps<{ cities: PracticeCity[] }>();
const byId = new Map(cities.map((c) => [c.id, c]));
const city = (id: number) => byId.get(id)!;
const all = new Set(byId.keys());
const sorted = [...cities].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
const edges = cities.flatMap((a) => a.links.filter((id) => a.id < id).map((id) => ({ a, b: city(id) })));
const initialStart = cities[0]!.id;
const initialEnd = (cities[5] ?? cities.at(-1))!.id;
const start = ref(initialStart);
const end = ref(initialEnd);
const lost = ref(0);
const alternate = ref(false);
const close = ref(true);

const route = computed(() => supplyRoute(byId, start.value, end.value, all));
const middle = computed(() => route.value.slice(1, -1));
const owned = computed(() => {
    const land = new Set(alternate.value ? all : route.value);
    land.delete(lost.value);
    return land;
});
const path = computed(() => supplyRoute(byId, start.value, end.value, owned.value));
const pathText = computed(() => path.value.map((id) => city(id).name).join(' → '));
const points = (steps: number[]) => steps.map((id) => `${city(id).x},${city(id).y}`).join(' ');
const bounds = computed(() => {
    const focus = close.value ? [start.value, end.value, ...route.value, ...path.value].map(city) : cities;
    const xs = focus.map((location) => location.x);
    const ys = focus.map((location) => location.y);
    const left = Math.min(...xs),
        right = Math.max(...xs),
        top = Math.min(...ys),
        bottom = Math.max(...ys);
    const labelWidth = Math.max(city(start.value).name.length, city(end.value).name.length) * 18;
    const width = Math.max((right - left) / (1 - Math.min(0.7, (labelWidth + 18) / 460)), (bottom - top) * 2.55, 210);
    return {
        box: [(left + right - width) / 2, (top + bottom - width / 1.7) / 2, width, width / 1.7].join(' '),
        scale: width / 460,
    };
});
watch(
    [start, end],
    () => {
        lost.value = 0;
        alternate.value = false;
    },
    { flush: 'sync' }
);
const reset = () => {
    start.value = initialStart;
    end.value = initialEnd;
    lost.value = 0;
    alternate.value = false;
    close.value = true;
};
defineExpose({ reset });
</script>

<template>
    <div class="guide-grid">
        <label
            >수도
            <select v-model="start">
                <option v-for="item in sorted" :key="item.id" :value="item.id">{{ item.name }}</option>
            </select>
        </label>
        <label
            >확인할 도시
            <select v-model="end">
                <option v-for="item in sorted" :key="item.id" :value="item.id">{{ item.name }}</option>
            </select>
        </label>
    </div>
    <div class="map">
        <svg
            :viewBox="bounds.box"
            role="img"
            :aria-label="path.length ? '연결된 보급로 ' + pathText : '보급로가 끊어짐'"
        >
            <line
                v-for="{ a, b } in edges"
                :key="a.id + '-' + b.id"
                :x1="a.x"
                :y1="a.y"
                :x2="b.x"
                :y2="b.y"
                class="road"
            />
            <polyline v-if="lost" :points="points(route)" class="interrupted" />
            <polyline v-if="path.length > 1" :points="points(path)" class="supply" />
            <circle
                v-for="item in cities"
                :key="item.id"
                class="point"
                :class="{ owned: owned.has(item.id), onpath: path.includes(item.id) }"
                :cx="item.x"
                :cy="item.y"
                :r="(path.includes(item.id) ? 5 : 3) * bounds.scale"
                @click="end = item.id"
            >
                <title>{{ item.name }}</title>
            </circle>
            <g
                v-if="lost"
                :transform="'translate(' + city(lost).x + ' ' + city(lost).y + ') scale(' + bounds.scale + ')'"
            >
                <path d="M-7 -7 L7 7 M-7 7 L7 -7" class="lost" />
            </g>
            <g
                v-for="(id, i) in [...new Set([start, end])]"
                :key="id"
                :transform="'translate(' + city(id).x + ' ' + city(id).y + ') scale(' + bounds.scale + ')'"
            >
                <circle r="8" class="endpoint" />
                <text
                    :y="(i === 0 ? city(start).y <= city(end).y : city(end).y < city(start).y) ? -18 : 31"
                    text-anchor="middle"
                >
                    {{ city(id).name }}
                </text>
            </g>
        </svg>
        <div class="guide-split">
            <span>실선은 연결된 길, ×는 잃은 도시</span>
            <button type="button" class="guide-quiet" @click="close = !close">
                {{ close ? '전체 지도' : '경로 확대' }}
            </button>
        </div>
    </div>
    <div class="guide-hint">
        {{ city(end).name }} · <template v-if="city(end).region !== '-'">{{ city(end).region }} · </template
        >{{ city(end).level }}성 <br />인접 도시 ·
        {{
            city(end)
                .links.map((id) => city(id).name)
                .join(', ')
        }}
    </div>
    <template v-if="middle.length">
        <div class="guide-divider">
            <label class="guide-label"
                >경로에서 잃은 도시
                <select v-model="lost">
                    <option :value="0">모두 유지</option>
                    <option v-for="id in middle" :key="id" :value="id">{{ city(id).name }}</option>
                </select>
            </label>
            <div class="guide-actions">
                <button type="button" :aria-pressed="!alternate" @click="alternate = false">원래 경로만 소유</button>
                <button type="button" :aria-pressed="alternate" @click="alternate = true">나머지 도시도 소유</button>
            </div>
        </div>
    </template>
    <div role="status" class="guide-status">
        <template v-if="start === end"><strong>수도입니다.</strong> 다른 도시를 선택해 보세요.</template>
        <template v-else-if="path.length">
            <strong>{{ lost ? '우회로 연결' : '보급 연결' }} · 연결선 {{ path.length - 1 }}개</strong>
            <div>{{ pathText }}</div>
            <span v-if="path.length === 2">바로 이웃한 두 도시라 중간에 끊을 도시가 없습니다.</span>
        </template>
        <template v-else>
            <strong class="guide-error">보급 단절</strong>
            <div>
                소유한 도시만으로는 수도에 닿지 않습니다.
                {{
                    alternate
                        ? '잃은 도시를 되찾아 보세요.'
                        : '다른 도시를 더 소유할 때 우회할 수 있는지 확인해 보세요.'
                }}
            </div>
        </template>
    </div>
    <details class="guide-divider city-facts">
        <summary>{{ city(end).name }}의 초기 수치와 한도</summary>
        <dl>
            <div v-for="field in city(end).limits" :key="field.title">
                <dt>{{ field.title }}</dt>
                <dd>{{ field.initial.toLocaleString('ko-KR') }} / {{ field.maximum.toLocaleString('ko-KR') }}</dd>
            </div>
        </dl>
        <div class="guide-hint">
            선택한 지도의 초기값 / 한도입니다. 기수 설정이나 도시 개발에 따라 게임에서는 달라집니다.
        </div>
    </details>
</template>

<style scoped>
.map {
    background: var(--guide-canvas);
    border: 1px solid var(--guide-line);
    border-radius: var(--guide-radius);
    overflow: hidden;
    margin-bottom: 12px;
}
.map svg {
    display: block;
    width: 100%;
    aspect-ratio: 1.7;
    background: radial-gradient(circle, var(--guide-wash), transparent 76%);
}
.map .guide-split {
    padding: 8px 12px;
    border-top: 1px solid var(--guide-line);
    font-size: 13px;
    color: var(--guide-note);
}
.road,
.supply,
.interrupted {
    vector-effect: non-scaling-stroke;
    stroke: var(--guide-line);
    fill: none;
}
.road {
    stroke-width: 1.5px;
}
.interrupted {
    stroke: var(--guide-alert);
    stroke-width: 2px;
    stroke-dasharray: 5 5;
}
.supply {
    stroke: var(--guide-accent);
    stroke-width: 4px;
    stroke-linejoin: round;
}
.map circle {
    fill: var(--guide-note);
    opacity: 0.5;
}
.map .point {
    cursor: pointer;
}
.map .point:hover {
    fill: var(--guide-alert);
    opacity: 1;
}
.map :is(text, .endpoint, .lost) {
    pointer-events: none;
}
.city-facts summary {
    font-weight: 600;
    color: var(--guide-accent);
}
.city-facts dl {
    margin: 8px 0;
}
.city-facts dl > div {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 14px;
}
.city-facts dd {
    margin: 0;
}
.map circle.owned {
    fill: var(--guide-accent);
    opacity: 0.8;
}
.map circle.onpath,
.map circle.endpoint {
    opacity: 1;
    stroke: var(--guide-canvas);
    stroke-width: 1.6;
}
.map circle.endpoint {
    fill: var(--guide-accent);
    stroke-width: 2.5;
}
.lost {
    stroke: var(--guide-alert);
    stroke-width: 5;
    stroke-linecap: round;
}
.map text {
    font-size: 18px;
    font-weight: 700;
    fill: var(--vp-c-text-1);
    stroke: var(--guide-canvas);
    stroke-width: 5;
    paint-order: stroke;
}
</style>
