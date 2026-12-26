<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import GuidePanel from './GuidePanel.vue';
import type { GuideCollection, GuideEntry } from './fieldGuide';

const props = defineProps<{
    title: string;
    collection: GuideCollection;
    placeholder: string;
    mode?: 'scenarios' | 'troops' | 'equipment' | 'nation' | 'commands';
}>();
const navigation = inject<Ref<number> | null>('guideNavigation', null);
const { shelves, entries } = props.collection;
const scenarios = props.mode === 'scenarios';
const batch = scenarios ? 5 : props.mode === 'commands' ? 3 : 8;
const shelf = ref(shelves[0]);
const group = ref('');
const tag = ref('');
const query = ref('');
const limit = ref(batch);
const selected = ref<GuideEntry[]>([]);
const focused = ref('');
const comparison = ref<HTMLElement>();
let trigger: HTMLElement | null = null;
let scrollFrame = 0;

const normalize = (text: string) =>
    text
        .normalize('NFC')
        .toLowerCase()
        .replace(/[\s·【】()]/gu, '');
const words = computed(() => query.value.trim().split(/\s+/u).map(normalize));
const index = entries.map((entry) => ({
    entry,
    text: normalize(
        [entry.name, entry.summary, entry.group, ...entry.tags, ...Object.entries(entry.facts).flat()].join(' ')
    ),
}));
const matches = computed(() => index.filter(({ text }) => words.value.every((word) => text.includes(word))));
const active = computed(() => entries.filter((entry) => !shelf.value || entry.shelves.includes(shelf.value)));
const groups = computed(() => [...new Set(active.value.map((entry) => entry.group))]);
const tags = computed(() => [...new Set(active.value.flatMap((entry) => entry.tags))]);
const results = computed(() =>
    matches.value.filter(
        ({ entry }) =>
            active.value.includes(entry) &&
            (!group.value || group.value === entry.group) &&
            (!tag.value || entry.tags.includes(tag.value))
    )
);
const shown = computed(() => new Set(results.value.slice(0, limit.value).map(({ entry }) => entry.id)));
const fields = computed(() => [...new Set(selected.value.flatMap((entry) => Object.keys(entry.facts)))]);
const otherHits = computed(
    () => query.value.trim() && shelf.value && matches.value.some(({ entry }) => !active.value.includes(entry))
);

const clearFilters = (next = shelves[0]) => {
    query.value = group.value = tag.value = focused.value = '';
    shelf.value = next;
    limit.value = batch;
};
const reset = () => {
    clearFilters();
    selected.value = [];
};
const pickShelf = (next: string) => {
    group.value = tag.value = '';
    shelf.value = next;
};
watch(
    [query, shelf, group, tag],
    () => {
        limit.value = batch;
        focused.value = '';
    },
    { flush: 'sync' }
);

const chosen = (entry: GuideEntry) => selected.value.some((current) => current.id === entry.id);
const compare = async (entry: GuideEntry, event: MouseEvent) => {
    if (scenarios) {
        selected.value = [entries[0]!, entry];
    } else if (chosen(entry)) {
        selected.value = selected.value.filter((current) => current.id !== entry.id);
    } else {
        selected.value = [...selected.value.slice(-1), entry];
    }
    if (selected.value.length === 2) {
        trigger = event.currentTarget as HTMLElement;
        await nextTick();
        comparison.value?.focus({ preventScroll: true });
        comparison.value?.scrollIntoView({ block: 'start' });
    }
};
const closeComparison = () => {
    selected.value = [];
    trigger?.focus();
    trigger = null;
};

// 검색 결과와 공유 링크는 접혀 있거나 다른 구성에 있는 항목도 바로 연다.
const openTarget = async () => {
    cancelAnimationFrame(scrollFrame);
    focused.value = '';
    let hash: string;
    try {
        hash = decodeURIComponent(location.hash.slice(1)).normalize('NFC');
    } catch {
        return;
    }
    const entry = entries.find((candidate) => candidate.id === hash);
    if (!entry) return;
    if (!shown.value.has(entry.id)) {
        clearFilters(entry.shelves[0]);
        query.value = entry.name;
        const position = results.value.findIndex((row) => row.entry.id === hash);
        limit.value = Math.max(batch, position + 1);
    }
    focused.value = hash;
    await nextTick();
    const target = document.getElementById(hash);
    const details = target?.querySelector('details');
    if (details) details.open = true;
    // VitePress는 접힌 SSR 행의 위치로 다음 프레임에 스크롤한다. 펼친 뒤의 실제 위치를 쓴다.
    scrollFrame = requestAnimationFrame(() => {
        if (target?.isConnected && focused.value === hash) target.scrollIntoView({ block: 'start' });
    });
};
if (navigation) watch(navigation, openTarget, { flush: 'post' });
onMounted(() => {
    if (!navigation) return;
    const army = new URLSearchParams(location.search).get('army');
    if (props.mode === 'troops' && army && shelves.includes(army)) pickShelf(army);
    void openTarget();
    window.addEventListener('hashchange', openTarget);
});
onBeforeUnmount(() => {
    cancelAnimationFrame(scrollFrame);
    window.removeEventListener('hashchange', openTarget);
});
</script>

<template>
    <GuidePanel
        :title="title"
        hide-title
        :caption="
            scenarios ? '공백지 소형과 다른 점을 나란히 볼 수 있습니다.' : '두 항목의 비교 버튼을 차례로 누르세요.'
        "
        reset="초기화"
        @reset="reset"
    >
        <label class="guide-label">
            이름·효과 검색
            <input v-model="query" type="search" :placeholder="placeholder" autocomplete="off" />
        </label>
        <div class="guide-grid" :class="{ three: shelves.length > 1 && tags.length > 0 }">
            <label v-if="shelves.length > 1">
                구성
                <select :value="shelf" @change="pickShelf(($event.target as HTMLSelectElement).value)">
                    <option v-for="option in shelves" :key="option" :value="option">{{ option }}</option>
                    <option value="">모든 구성</option>
                </select>
            </label>
            <label>
                분류
                <select v-model="group">
                    <option value="">전체 분류</option>
                    <option v-for="option in groups" :key="option" :value="option">{{ option }}</option>
                </select>
            </label>
            <label v-if="tags.length">
                {{ mode === 'commands' ? '메뉴' : '특징' }}
                <select v-model="tag">
                    <option value="">{{ mode === 'commands' ? '모든 메뉴' : '모든 특징' }}</option>
                    <option v-for="option in tags" :key="option" :value="option">{{ option }}</option>
                </select>
            </label>
        </div>
        <div class="guide-split result-count" role="status">
            <span>{{ results.length }}개 일치 · {{ shown.size }}개 표시</span>
            <button v-if="otherHits" type="button" class="guide-quiet" @click="pickShelf('')">다른 구성도 검색</button>
        </div>
        <div v-if="selected.length === 1" class="guide-status" role="status">
            <strong>{{ selected[0]?.name }}</strong> 선택됨 · 비교할 항목을 하나 더 고르세요.
        </div>
        <section
            v-if="selected.length === 2"
            ref="comparison"
            class="comparison guide-block"
            tabindex="-1"
            aria-label="선택한 항목 비교"
        >
            <div class="guide-split">
                <strong>나란히 비교</strong>
                <button type="button" class="guide-quiet" @click="closeComparison">비교 닫기</button>
            </div>
            <div class="compare-row heading">
                <strong v-for="entry in selected" :key="entry.id">
                    {{ entry.name }}
                    <small>{{ mode === 'troops' ? entry.shelves.join(' · ') : entry.group }}</small>
                </strong>
            </div>
            <div class="compare-row">
                <div v-for="entry in selected" :key="entry.id" class="summary">{{ entry.summary }}</div>
            </div>
            <div v-for="field in fields" :key="field" class="comparison-field">
                <b>{{ field }}</b>
                <div class="compare-row" :class="{ changed: selected[0]?.facts[field] !== selected[1]?.facts[field] }">
                    <span v-for="entry in selected" :key="entry.id">{{ entry.facts[field] ?? '—' }}</span>
                </div>
            </div>
        </section>
        <div v-if="!results.length" class="guide-block">
            일치하는 항목이 없습니다. 분류와 특징을 풀거나 짧은 이름으로 검색해 보세요.
        </div>
        <article
            v-for="entry in entries"
            v-show="shown.has(entry.id)"
            :id="entry.id"
            :key="entry.id"
            class="guide-block catalog-row"
            :class="{ targeted: focused === entry.id }"
        >
            <div class="entry-line">
                <div class="entry-copy">
                    <div class="classifier">
                        {{ entry.group }}<template v-if="!shelf"> · {{ entry.shelves.join(' · ') }}</template>
                    </div>
                    <h4>
                        <a :href="'#' + entry.id" class="entry-title">{{ entry.name }}</a>
                    </h4>
                    <div class="summary">{{ entry.summary }}</div>
                </div>
                <span v-if="scenarios && entry === entries[0]" class="reference">기준</span>
                <button
                    v-else
                    type="button"
                    class="guide-quiet"
                    :aria-label="entry.name + (scenarios ? ' 소형과 비교' : ' 비교')"
                    :aria-pressed="scenarios ? undefined : chosen(entry)"
                    @click="compare(entry, $event)"
                >
                    {{ scenarios ? '소형과 비교' : chosen(entry) ? '선택 해제' : '비교' }}
                </button>
            </div>
            <div v-if="entry.map && entry.army" class="guide-actions guide-hint">
                <a :href="`./map-and-supply?map=${encodeURIComponent(entry.map)}#practice`"
                    >{{ entry.map }} 지도 열기</a
                >
                <a :href="`./troops?army=${encodeURIComponent(entry.army)}#find`">병종표 열기</a>
            </div>
            <details v-if="scenarios || mode === 'nation'" :open="entry === entries[0]">
                <summary>{{ scenarios ? '초기 설정과 명령' : '보정 수치 예시' }}</summary>
                <dl class="scenario-facts">
                    <div v-for="(value, label) in entry.facts" :key="label">
                        <dt>{{ label }}</dt>
                        <dd>{{ value }}</dd>
                    </div>
                </dl>
            </details>
            <dl v-else-if="mode" class="facts">
                <div v-for="(value, label) in entry.facts" :key="label" :class="{ wide: label === '모집' }">
                    <dt>{{ label }}</dt>
                    <dd>{{ value }}</dd>
                </div>
            </dl>
        </article>
        <div v-if="shown.size < results.length" class="guide-actions">
            <button type="button" @click="limit += batch">
                다음 {{ Math.min(batch, results.length - shown.size) }}개 더 보기
            </button>
            <button type="button" @click="limit = results.length">모두 펼치기</button>
        </div>
    </GuidePanel>
</template>

<style scoped>
.result-count,
.classifier,
.comparison-field b,
.heading small {
    display: block;
    font-size: 13px;
    color: var(--guide-note);
}
.guide-ui .result-count {
    display: flex;
    flex-wrap: wrap;
}
.guide-ui .catalog-row,
.guide-ui .comparison {
    scroll-margin-top: calc(var(--vp-nav-height) + 68px);
}
.guide-ui .catalog-row.targeted,
.guide-ui .comparison {
    border-color: var(--guide-accent);
}
.entry-line {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 8px;
    align-items: center;
}
.entry-copy {
    display: contents;
}
.entry-line .summary {
    grid-column: 1/-1;
}
.guide-ui .entry-line h4 {
    margin: 0;
    line-height: 1.4;
}
.entry-line > :is(button, .reference) {
    grid-column: 2;
    grid-row: 1/3;
}
.guide-ui .entry-title {
    color: var(--vp-c-text-1);
    font-weight: 700;
    font-size: 17px;
    line-height: 1.45;
    text-decoration: none;
}
.guide-ui .entry-title:hover {
    color: var(--guide-accent);
    text-decoration: underline;
}
.reference {
    font-weight: 700;
    color: var(--guide-accent);
    background: var(--guide-wash);
    border-radius: 5px;
    padding: 2px 8px;
    white-space: nowrap;
}
.summary {
    white-space: pre-line;
    margin-top: 8px;
    font-size: 15px;
}
.guide-ui .facts,
.guide-ui .scenario-facts {
    display: flex;
    flex-wrap: wrap;
    gap: 5px 14px;
    margin: 10px 0 0;
    padding-top: 10px;
    border-top: 1px solid var(--guide-line);
    font-size: 14px;
}
.facts > div,
.scenario-facts > div {
    display: flex;
    gap: 6px;
}
.facts .wide,
.scenario-facts > div {
    width: 100%;
}
.guide-ui dt {
    color: var(--guide-note);
    font-weight: 500;
    flex-shrink: 0;
}
.scenario-facts dt {
    width: 6.4em;
}
.guide-ui dd {
    margin: 0;
}
.guide-ui details {
    margin: 10px 0 0;
}
.guide-ui summary {
    font-weight: 600;
    font-size: 14px;
    color: var(--guide-accent);
    padding-block: 4px;
}
.compare-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    font-size: 14px;
}
.heading {
    font-size: 16px;
    margin-top: 14px;
}
.heading small {
    font-weight: 500;
}
.comparison-field {
    padding-top: 8px;
    margin-top: 8px;
    border-top: 1px solid var(--guide-line);
}
.changed {
    color: var(--guide-accent);
    font-weight: 600;
}
@container guide (max-width: 400px) {
    .guide-ui .entry-title,
    .guide-ui .summary {
        font-size: 14px;
    }
    .compare-row {
        font-size: 13px;
        gap: 10px;
    }
}
</style>
