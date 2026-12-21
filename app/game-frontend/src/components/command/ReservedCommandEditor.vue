<script setup lang="ts">
import { useClockDisplay } from '../../composables/useClockDisplay';
const { accelerated, label: clockLabel, toggle: toggleClock, mode: clockDisplayMode } = useClockDisplay();
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import CommandArgumentForm from '../main/CommandArgumentForm.vue';
import CommandSelectForm from '../main/CommandSelectForm.vue';
import {
    isCommandTargetSearchField,
    useCommandTargetSearchEnabled,
} from '../../composables/useCommandTargetSearchEnabled';
import {
    formatPersonalStrategyName,
    STRATEGY_LABEL,
    type PersonalStrategy,
} from '@sammo-ts/common/game/personalStrategy';
import PersonalStrategyPicker from './PersonalStrategyPicker.vue';
import DragSelect from './DragSelect.vue';
import RecruitmentCommandForm from './RecruitmentCommandForm.vue';
import {
    amplifyPattern,
    CommandStorage,
    extractPattern,
    moveQueueRange,
    prepareCommandPattern,
    normalizedSelection,
    selectStep,
} from './commandQueue';
import type {
    CommandAvailability,
    CommandMapData,
    CommandMapLayout,
    CommandPatternEntry,
    CommandTable,
    ReservedCommandRow,
    PersonalStrategyStatus,
    StrategyRequest,
} from './types';
import { formatReservedCommandBrief } from './reservedCommandBrief';

const props = withDefaults(
    defineProps<{
        scope: 'general' | 'nation';
        strategy?: PersonalStrategyStatus;
        revision?: number;
        rows: ReservedCommandRow[];
        commandTable: CommandTable | null;
        loading: boolean;
        storageKey: string;
        editModeStorageKey?: string;
        maxPushTurn?: number;
        maxShiftTurn?: number;
        compact?: boolean;
        mobile?: boolean;
        title?: string;
        name?: string | null;
        currentTime?: string;
        mapData?: CommandMapData | null;
        mapLayout?: CommandMapLayout | null;
        autonomousUntil?: string | null;
    }>(),
    {
        strategy: undefined,
        revision: 0,
        editModeStorageKey: undefined,
        maxPushTurn: 6,
        maxShiftTurn: 6,
        compact: false,
        mobile: false,
        title: '',
        name: null,
        currentTime: '--:--:--',
        mapData: null,
        mapLayout: null,
        autonomousUntil: null,
    }
);

const emit = defineEmits<{
    (event: 'set-strategy', request: StrategyRequest): void;
    (event: 'reserve-bulk', entries: CommandPatternEntry[], complete?: (success: boolean) => void): void;
    (event: 'shift', amount: number): void;
    (event: 'repeat', amount: number): void;
}>();

const strategy = computed(() => (props.scope === 'general' ? props.strategy : undefined));
const reservedCount = computed(() => (strategy.value ? props.rows.filter((row) => row.personalStrategy).length : 0));
const strategyPending = ref(false);
const strategyFailed = ref(false);
const pickerRevision = ref(0);
// 비책은 현재 입력창에서만 선택한다. 다음 턴의 기본 분류는 마지막 일반 명령을 유지한다.
const strategyOpen = ref(false);
const storage = shallowRef<CommandStorage | null>(null);
const editMode = ref(false);
const activeCategory = ref('');
const selected = ref(new Set<number>());
const previousSelected = ref(new Set<number>([0]));
const dragKind = ref<'replace' | 'toggle' | null>(null);
const quickTarget = ref<number | null>(null);
const pickerOpen = ref(false);
const selectedCommand = ref<CommandAvailability | null>(null);
const commandInputSnapshot = shallowRef<{
    options: CommandTable['inputOptions'];
    mapData: CommandMapData | null;
    mapLayout: CommandMapLayout | null;
} | null>(null);
const commandArgs = ref<Record<string, unknown>>({});
const commandArgsValid = ref(false);
const expanded = ref(false);
const menuRevision = ref(0);
const pendingReservation = ref<{ requestId: number; entry: CommandPatternEntry } | null>(null);
let reservationRequestId = 0;

const editorElement = ref<HTMLElement | null>(null);
const pickerElement = ref<HTMLElement | null>(null);
const collapsedRowCount = 15;

const loadStorage = (key: string, editModeKey: string | undefined) => {
    storage.value = new CommandStorage(key, { editModeKey });
    editMode.value = storage.value.editMode;
    activeCategory.value = storage.value.activeCategory;
};

onMounted(() => {
    loadStorage(props.storageKey, props.editModeStorageKey);
});

watch(
    () => [props.storageKey, props.editModeStorageKey] as const,
    ([key, editModeKey], [previousKey, previousEditModeKey]) => {
        if (key !== previousKey || editModeKey !== previousEditModeKey) loadStorage(key, editModeKey);
    }
);

watch([editMode, activeCategory], ([editing], [wasEditing]) => {
    if (!storage.value) return;
    storage.value.editMode = editMode.value;
    storage.value.activeCategory = activeCategory.value;
    storage.value.saveState();
    if (editing !== wasEditing && strategyOpen.value) closePicker();
    else if (editing && !wasEditing) quickTarget.value = null;
});

const scopedTable = computed<CommandTable | null>(() => {
    if (!props.commandTable) return null;
    return {
        ...props.commandTable,
        general: props.scope === 'general' ? props.commandTable.general : [],
        nation: props.scope === 'nation' ? props.commandTable.nation : [],
    };
});
const labelMap = computed(() => {
    const map = new Map<string, string>([['휴식', '휴식']]);
    const groups = props.commandTable?.[props.scope] ?? [];
    for (const group of groups) for (const command of group.values) map.set(command.key, command.name);
    return map;
});
const displayRows = computed(() =>
    props.rows.slice(0, expanded.value || props.compact ? props.rows.length : collapsedRowCount)
);
const quickPickerStyle = ref<Record<string, string> | undefined>();
const isRecruitmentCommand = computed(
    () => selectedCommand.value?.key === 'che_징병' || selectedCommand.value?.key === 'che_모병'
);
// Ref는 인자가 필요한 명령을 고르면 v_processing.php로 화면 전체를 옮긴다. Core는 URL을
// 유지하되 같은 범위의 인자 입력을 body 위 전체화면 overlay로 연다. 명령 목록은 기존 popup이다.
const isArgumentOverlay = computed(() => Boolean(selectedCommand.value?.reqArg));
const isArgumentOverlayOpen = computed(() => pickerOpen.value && isArgumentOverlay.value);
const targetSearchEnabled = useCommandTargetSearchEnabled();
const hasSearchableFields = computed(
    () => selectedCommand.value?.inputFields.some(isCommandTargetSearchField) ?? false
);
const MAX_TITLE_TURNS = 8;
const overlayTurnLabel = computed(() => {
    if (quickTarget.value !== null) return `${quickTarget.value + 1}턴`;
    const turns = selectedIndices().map((index) => index + 1);
    const shown = turns.slice(0, MAX_TITLE_TURNS).join(', ');
    return turns.length > MAX_TITLE_TURNS ? `${shown} 외 ${turns.length - MAX_TITLE_TURNS}개 턴` : `${shown}턴`;
});
const commandBrief = (entry: { action: string; args: unknown; label?: string }): string =>
    formatReservedCommandBrief(props.scope, entry.action, entry.args, props.commandTable) ||
    entry.label ||
    labelMap.value.get(entry.action) ||
    entry.action;
const rowLabel = (row: ReservedCommandRow): string => commandBrief(row);
const visibleRowLabel = (row: ReservedCommandRow) =>
    strategy.value && row.personalStrategy
        ? formatReservedCommandBrief(props.scope, row.action, row.args, props.commandTable, true)
        : rowLabel(row);
const selectedIndices = () => normalizedSelection(selected.value, previousSelected.value, props.rows.length);
const pattern = () => extractPattern(props.rows, selectedIndices());
const touchMenus = () => (menuRevision.value += 1);

const releaseSelection = () => {
    if (selected.value.size) previousSelected.value = new Set(selected.value);
    selected.value = new Set();
};
const setSelection = (next: Set<number>) => (selected.value = new Set(next));
const toggleSelection = (next: Set<number>) => {
    const result = new Set(selected.value);
    for (const index of next) {
        if (result.has(index)) result.delete(index);
        else result.add(index);
    }
    selected.value = result;
};
const finishDrag = (next: Set<number>) => {
    if (dragKind.value === 'toggle') toggleSelection(next);
    else setSelection(next);
    dragKind.value = null;
};

// 명령 목록 popup은 편집기(사령부에서는 자기 수뇌 열) 안에서 위치를 잡는다. 턴을 누르면 Ref
// commandQuickReserveFormAnchor처럼 그 행 바로 아래에 붙이고, 사령부 고급 모드의 턴 미지정 목록은 Ref 편집 모드
// CommandSelectForm(`bottom: 0`)처럼 턴 표 하단에 맞춰 위로 펼친다. 모바일 사령부와 장수 턴 미지정은 CSS 기본 위치다.
const anchoredPickerStyle = (turnIndex?: number): Record<string, string> | undefined => {
    const editor = editorElement.value;
    if (!editor || (props.compact && props.mobile)) return undefined;
    const editorRect = editor.getBoundingClientRect();
    if (turnIndex !== undefined) {
        const row = editor.querySelector<HTMLElement>(`[data-turn-index="${turnIndex}"]`);
        return row ? { top: `${row.getBoundingClientRect().top - editorRect.top + 30}px` } : undefined;
    }
    if (!props.compact) return undefined;
    const queue = editor.querySelector<HTMLElement>('.queue-area');
    return queue ? { top: 'auto', bottom: `${editorRect.bottom - queue.getBoundingClientRect().bottom}px` } : undefined;
};
const openPicker = (turnIndex: number | undefined, showStrategy: boolean) => {
    strategyOpen.value = showStrategy;
    pickerRevision.value = props.revision;
    strategyFailed.value = false;
    quickPickerStyle.value = anchoredPickerStyle(turnIndex);
    quickTarget.value = turnIndex ?? null;
    pickerOpen.value = true;
    selectedCommand.value = null;
    commandInputSnapshot.value = null;
    commandArgs.value = {};
    commandArgsValid.value = false;
};
const closePicker = () => {
    pickerOpen.value = false;
    strategyOpen.value = false;
    quickTarget.value = null;
    selectedCommand.value = null;
    commandInputSnapshot.value = null;
};

let previousBodyOverflow: string | null = null;
const restoreBodyScroll = () => {
    if (previousBodyOverflow === null) return;
    document.body.style.overflow = previousBodyOverflow;
    previousBodyOverflow = null;
};

// 브라우저·모바일 Back은 페이지를 떠나지 않고 overlay만 닫는다. 같은 URL의 history entry를
// 하나 넣고, 버튼·Esc·입력 완료로 닫을 때는 그 entry를 직접 소비해 Back 횟수를 늘리지 않는다.
const OVERLAY_HISTORY_KEY = 'samCommandInputOverlay';
let overlayHistoryPushed = false;
let pendingOverlayHistoryBacks = 0;
const onOverlayPopState = () => {
    if (pendingOverlayHistoryBacks > 0) {
        pendingOverlayHistoryBacks -= 1;
        return;
    }
    if (!overlayHistoryPushed) return;
    overlayHistoryPushed = false;
    closePicker();
};
const pushOverlayHistory = () => {
    if (overlayHistoryPushed) return;
    const state: unknown = window.history.state;
    const base = state && typeof state === 'object' ? (state as Record<string, unknown>) : {};
    // vue-router의 position/current 값을 보존해야 popstate를 같은 위치의 이동으로 해석한다.
    window.history.pushState({ ...base, [OVERLAY_HISTORY_KEY]: true }, '', window.location.href);
    overlayHistoryPushed = true;
};
const consumeOverlayHistory = () => {
    if (!overlayHistoryPushed) return;
    overlayHistoryPushed = false;
    pendingOverlayHistoryBacks += 1;
    window.history.back();
};

onMounted(() => window.addEventListener('popstate', onOverlayPopState));

watch(isArgumentOverlayOpen, async (open) => {
    if (!open) {
        restoreBodyScroll();
        consumeOverlayHistory();
        return;
    }
    pushOverlayHistory();
    if (previousBodyOverflow === null) previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    await nextTick();
    pickerElement.value?.querySelector<HTMLElement>('[data-picker-close]')?.focus();
});

onBeforeUnmount(() => {
    restoreBodyScroll();
    window.removeEventListener('popstate', onOverlayPopState);
    // route 이동 중 unmount되면 history를 되돌리지 않는다. 남은 entry는 같은 URL이라 무해하다.
    overlayHistoryPushed = false;
});

const trapOverlayFocus = (event: KeyboardEvent) => {
    if (!isArgumentOverlayOpen.value || event.key !== 'Tab' || !pickerElement.value) return;
    const focusable = [
        ...pickerElement.value.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]'
        ),
    ].filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
};
const togglePicker = (turnIndex?: number, showStrategy = false) => {
    if (pickerOpen.value && quickTarget.value === (turnIndex ?? null)) {
        // 같은 턴의 연필과 배지를 오갈 때도 처음 읽은 예약 버전으로 충돌을 검사한다.
        if (strategyOpen.value !== showStrategy) strategyOpen.value = showStrategy;
        else closePicker();
        return;
    }
    openPicker(turnIndex, showStrategy);
};
// 행 바로 아래의 위치를 유지한 채 화면 밖이나 모바일 빠른 메뉴에 가려진 부분만 드러낸다.
watch(
    [strategyOpen, quickTarget],
    ([open]) => {
        if (open) pickerElement.value?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    },
    { flush: 'post' }
);

const hiddenStrategyCount = computed(() =>
    strategy.value && !expanded.value
        ? props.rows.slice(collapsedRowCount).filter((row) => row.personalStrategy).length
        : 0
);
const strategyRows = computed(() =>
    (quickTarget.value === null ? selectedIndices() : [quickTarget.value]).flatMap((index) => props.rows[index] ?? [])
);
const saveStrategy = (personalStrategy: PersonalStrategy | null) => {
    const rows = strategyRows.value;
    if (strategyPending.value || !strategy.value || !rows.length || props.revision !== pickerRevision.value) return;
    const turnList = rows.map((row) => row.index);
    const recent = extractPattern(props.rows, turnList);
    strategyPending.value = true;
    strategyFailed.value = false;
    emit('set-strategy', {
        turnList,
        personalStrategy,
        expectedRevision: pickerRevision.value,
        complete: (success) => {
            strategyPending.value = false;
            if (!success) {
                strategyFailed.value = true;
                return;
            }
            for (const entry of recent) storage.value?.pushRecent({ ...entry, personalStrategy, turnList: [0] });
            touchMenus();
            releaseSelection();
            closePicker();
        },
    });
};

const selectCommand = (commandKey: string) => {
    if (strategyPending.value) return;
    const table = props.commandTable;
    const command = table?.[props.scope].flatMap((group) => group.values).find((entry) => entry.key === commandKey);
    if (!table || !command) return;
    selectedCommand.value = command;
    // Ref opens argument commands on a separate processing page. Keep the same
    // isolation while this inline form is open: patching a focused <select>
    // during a realtime refresh can reset an iOS/Android native picker before
    // its tentative wheel selection has emitted `change`.
    commandInputSnapshot.value = {
        options: table.inputOptions,
        mapData: props.mapData,
        mapLayout: props.mapLayout,
    };
    commandArgs.value = {};
    commandArgsValid.value = !command.reqArg;
    if (!command.reqArg) submitCommand();
};
const submitCommand = () => {
    const command = selectedCommand.value;
    if (!command || !commandArgsValid.value || pendingReservation.value) return;
    const turnList = quickTarget.value === null ? selectedIndices() : [quickTarget.value];
    const entry = { turnList, action: command.key, args: { ...commandArgs.value }, label: command.name };
    const requestId = ++reservationRequestId;
    pendingReservation.value = { requestId, entry };

    emit('reserve-bulk', [entry], (success) => {
        const pending = pendingReservation.value;
        if (!pending || pending.requestId !== requestId) return;

        pendingReservation.value = null;
        if (!success) return;

        // 같은 명령을 다시 입력하면 서버가 기존 비책을 보존한다. 서로 다른 비책은 최근 명령도 나눈다.
        const strategies = new Set(
            turnList.map((index) => {
                const row = props.rows[index];
                return strategy.value && row?.action === entry.action ? row.personalStrategy : undefined;
            })
        );
        for (const personalStrategy of strategies) {
            storage.value?.pushRecent({ ...entry, ...(personalStrategy ? { personalStrategy } : {}), turnList: [0] });
        }
        touchMenus();
        releaseSelection();
        closePicker();
    });
};
const returnToCommandList = () => {
    selectedCommand.value = null;
    commandInputSnapshot.value = null;
};

const reservePattern = (entries: CommandPatternEntry[]) =>
    emit('reserve-bulk', prepareCommandPattern(entries, Boolean(strategy.value)));

const applyPattern = (raw: CommandPatternEntry[] | undefined) => {
    if (!raw?.length) return;
    const entries = amplifyPattern(raw, selectedIndices(), props.rows.length);
    if (entries.length) reservePattern(entries);
    releaseSelection();
};
const copy = () => {
    storage.value?.saveClipboard(pattern());
    releaseSelection();
    touchMenus();
};
const cut = () => {
    storage.value?.saveClipboard(pattern());
    clearSelection();
    touchMenus();
};
const paste = () => applyPattern(storage.value?.clipboard);
const clearSelection = () => {
    reservePattern([{ turnList: selectedIndices(), action: '휴식', args: {}, label: '휴식' }]);
    releaseSelection();
};
const repeatPattern = () => {
    const indexes = selectedIndices();
    if (!indexes.length) return;
    const first = indexes[0] ?? 0;
    const last = indexes.at(-1) ?? first;
    const anchors: number[] = [];
    for (let index = first; index < props.rows.length; index += last - first + 1) anchors.push(index);
    const entries = amplifyPattern(pattern(), anchors, props.rows.length);
    if (entries.length) reservePattern(entries);
    releaseSelection();
    previousSelected.value = new Set(Array.from({ length: last - first + 1 }, (_, i) => first + i));
};
const rearrange = (direction: 'pull' | 'push') => {
    reservePattern(moveQueueRange(props.rows, selectedIndices(), direction));
    releaseSelection();
};
const textCopy = async () => {
    const lines = selectedIndices().map((index) => {
        const row = props.rows[index];
        const badge = strategy.value && row?.personalStrategy ? ` [${STRATEGY_LABEL[row.personalStrategy]}]` : '';
        return `${index + 1}턴 ${row ? rowLabel(row) : ''}${badge}`;
    });
    await navigator.clipboard.writeText(lines.join('\n'));
    releaseSelection();
};
const saveTemplate = () => {
    const raw = pattern();
    const fallback = raw
        .flatMap((entry) =>
            entry.turnList.map((index) => [index, (entry.label ?? entry.action).replace(/^che_|^cr_/, '')[0] ?? ''])
        )
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map((entry) => entry[1])
        .join('');
    const name = window.prompt('선택한 턴들의 별명을 지어주세요', fallback)?.trim();
    if (!name) return;
    storage.value?.setTemplate(name, raw);
    releaseSelection();
    touchMenus();
};

const clickOutsideMenu = (event: Event) => {
    const details = (event.currentTarget as HTMLElement).closest('details');
    if (details instanceof HTMLDetailsElement) details.open = false;
};
</script>

<template>
    <article
        ref="editorElement"
        class="reserved-command-editor"
        :class="{
            compact: props.compact,
            mobile: props.mobile,
            'edit-mode': editMode,
            'picker-open': pickerOpen,
        }"
        :data-command-scope="props.scope"
    >
        <header v-if="props.compact && !props.mobile" class="identity legacy-bg1">
            <span>{{ props.title }} :</span><strong>{{ props.name ?? '-' }}</strong>
        </header>

        <div class="editor-layout">
            <aside class="control-pad">
                <div v-if="props.mobile && props.compact" class="mobile-identity legacy-bg1">
                    <strong>{{ props.name ?? '-' }}</strong
                    ><span>{{ props.title }}</span>
                </div>
                <button type="button" @click="editMode = !editMode">{{ editMode ? '일반 모드' : '고급 모드' }}</button>
                <button
                    type="button"
                    class="clock"
                    data-command-current-time
                    :class="{ 'clock--real': accelerated && clockDisplayMode === 'real' }"
                    :disabled="!accelerated"
                    :title="accelerated ? `${clockLabel} · 클릭하여 변경` : clockLabel"
                    :aria-label="`현재 시각 · ${clockLabel}`"
                    @click="toggleClock"
                >
                    {{ props.currentTime }}
                </button>
                <details class="legacy-menu">
                    <summary>반복</summary>
                    <div class="menu-items">
                        <button
                            v-for="amount in props.maxPushTurn"
                            :key="amount"
                            @click="
                                emit('repeat', amount);
                                clickOutsideMenu($event);
                            "
                        >
                            {{ amount }}턴
                        </button>
                    </div>
                </details>

                <template v-if="editMode">
                    <details class="legacy-menu range-menu">
                        <summary>범위</summary>
                        <div class="menu-items">
                            <button
                                @click="
                                    setSelection(new Set());
                                    clickOutsideMenu($event);
                                "
                            >
                                해제
                            </button>
                            <button
                                @click="
                                    setSelection(new Set(props.rows.map((_, i) => i)));
                                    clickOutsideMenu($event);
                                "
                            >
                                모든턴
                            </button>
                            <button
                                @click="
                                    setSelection(selectStep(props.rows.length, 0, 2));
                                    clickOutsideMenu($event);
                                "
                            >
                                홀수턴
                            </button>
                            <button
                                @click="
                                    setSelection(selectStep(props.rows.length, 1, 2));
                                    clickOutsideMenu($event);
                                "
                            >
                                짝수턴
                            </button>
                            <hr class="menu-divider" />
                            <template v-for="step in [3, 4, 5, 6, 7]" :key="step">
                                <small>{{ step }}턴 간격</small>
                                <div class="step-buttons">
                                    <button
                                        v-for="begin in step"
                                        :key="begin"
                                        @click="
                                            setSelection(selectStep(props.rows.length, begin - 1, step));
                                            clickOutsideMenu($event);
                                        "
                                    >
                                        {{ begin }}
                                    </button>
                                </div>
                            </template>
                        </div>
                    </details>
                    <details class="legacy-menu">
                        <summary>보관함</summary>
                        <div :key="`templates:${menuRevision}`" class="menu-items">
                            <div
                                v-for="[templateName, entries] in storage?.templates"
                                :key="`${menuRevision}:${templateName}`"
                                class="template-row"
                            >
                                <button
                                    @click="
                                        applyPattern(entries);
                                        clickOutsideMenu($event);
                                    "
                                >
                                    {{ templateName }}
                                </button>
                                <button
                                    aria-label="보관 명령 삭제"
                                    @click="
                                        storage?.deleteTemplate(templateName);
                                        touchMenus();
                                    "
                                >
                                    삭제
                                </button>
                            </div>
                            <span v-if="!storage?.templates.size" class="empty-menu">비어 있음</span>
                        </div>
                    </details>
                    <details class="legacy-menu">
                        <summary>최근{{ props.compact ? '' : ' 실행' }}</summary>
                        <div :key="`recent:${menuRevision}`" class="menu-items">
                            <button
                                v-for="entry in [...(storage?.recent.values() ?? [])].reverse()"
                                :key="JSON.stringify([entry.action, entry.args, entry.personalStrategy])"
                                @click="
                                    applyPattern([entry]);
                                    clickOutsideMenu($event);
                                "
                            >
                                {{ commandBrief(entry) }}
                                <span v-if="strategy && entry.personalStrategy"
                                    >[{{ STRATEGY_LABEL[entry.personalStrategy] }}]</span
                                >
                            </button>
                            <span v-if="!storage?.recent.size" class="empty-menu">비어 있음</span>
                        </div>
                    </details>
                </template>

                <details v-if="props.compact" class="legacy-menu compact-shift-menu">
                    <summary>당기기</summary>
                    <div class="menu-items">
                        <button
                            v-for="amount in props.maxShiftTurn"
                            :key="amount"
                            @click="
                                emit('shift', -amount);
                                clickOutsideMenu($event);
                            "
                        >
                            {{ amount }}턴
                        </button>
                    </div>
                </details>
                <details v-if="props.compact" class="legacy-menu compact-shift-menu">
                    <summary>미루기</summary>
                    <div class="menu-items">
                        <button
                            v-for="amount in props.maxShiftTurn"
                            :key="amount"
                            @click="
                                emit('shift', amount);
                                clickOutsideMenu($event);
                            "
                        >
                            {{ amount }}턴
                        </button>
                    </div>
                </details>
            </aside>

            <div v-if="editMode" class="advanced-actions">
                <details class="legacy-menu selected-menu">
                    <summary>선택한 턴을</summary>
                    <div class="menu-items">
                        <button
                            @click="
                                cut();
                                clickOutsideMenu($event);
                            "
                        >
                            잘라내기
                        </button>
                        <button
                            @click="
                                copy();
                                clickOutsideMenu($event);
                            "
                        >
                            복사하기
                        </button>
                        <button
                            @click="
                                paste();
                                clickOutsideMenu($event);
                            "
                        >
                            붙여넣기
                        </button>
                        <hr class="menu-divider" />
                        <button
                            @click="
                                textCopy();
                                clickOutsideMenu($event);
                            "
                        >
                            텍스트 복사
                        </button>
                        <hr class="menu-divider" />
                        <button
                            @click="
                                saveTemplate();
                                clickOutsideMenu($event);
                            "
                        >
                            보관하기
                        </button>
                        <button
                            @click="
                                repeatPattern();
                                clickOutsideMenu($event);
                            "
                        >
                            반복하기
                        </button>
                        <hr class="menu-divider" />
                        <button
                            @click="
                                clearSelection();
                                clickOutsideMenu($event);
                            "
                        >
                            비우기
                        </button>
                        <button
                            @click="
                                rearrange('pull');
                                clickOutsideMenu($event);
                            "
                        >
                            지우고 당기기
                        </button>
                        <button
                            @click="
                                rearrange('push');
                                clickOutsideMenu($event);
                            "
                        >
                            뒤로 밀기
                        </button>
                    </div>
                </details>
                <button
                    type="button"
                    class="legacy-button legacy-button--info legacy-button--fixed-height select-command"
                    @click="togglePicker()"
                >
                    명령 선택 ▾
                </button>
            </div>

            <div class="queue-area">
                <div class="queue-grid" :class="{ advanced: editMode, 'with-strategy': strategy }">
                    <DragSelect
                        v-if="editMode"
                        v-slot="{ selected: draggingSelection }"
                        class="index-column"
                        @drag-start="dragKind = 'toggle'"
                        @drag-done="finishDrag"
                    >
                        <button
                            v-for="row in displayRows"
                            :key="row.index"
                            type="button"
                            :data-turn-index="row.index"
                            :class="{
                                selected: selected.has(row.index),
                                previous: !selected.size && previousSelected.has(row.index),
                                preview: draggingSelection.has(row.index),
                            }"
                        >
                            {{ row.index + 1 }}
                        </button>
                    </DragSelect>
                    <DragSelect
                        v-slot="{ selected: draggingSelection }"
                        class="date-column"
                        :disabled="!editMode"
                        @drag-start="dragKind = 'replace'"
                        @drag-done="finishDrag"
                    >
                        <div
                            v-for="row in displayRows"
                            :key="row.index"
                            :data-turn-index="row.index"
                            :class="{ preview: draggingSelection.has(row.index) }"
                        >
                            <template v-if="props.compact">{{ row.time ?? '--:--' }}</template>
                            <template v-else>{{ row.year ? `${row.year}年 ${row.month}月` : '' }}</template>
                        </div>
                    </DragSelect>
                    <div v-if="!props.compact" class="time-column">
                        <div v-for="row in displayRows" :key="row.index">{{ row.time ?? '--:--' }}</div>
                    </div>
                    <div class="action-column">
                        <div
                            v-for="row in displayRows"
                            :key="row.index"
                            :title="row.autonomous ? undefined : rowLabel(row)"
                            :data-autorun-tooltip="
                                row.autonomous && props.autonomousUntil
                                    ? `자율 행동: ${props.autonomousUntil}`
                                    : undefined
                            "
                            :tabindex="row.autonomous && props.autonomousUntil ? 0 : undefined"
                            :aria-label="
                                row.autonomous && props.autonomousUntil
                                    ? `${rowLabel(row)}. 자율 행동: ${props.autonomousUntil}`
                                    : undefined
                            "
                            :class="{ autonomous: row.autonomous, 'has-strategy': strategy && row.personalStrategy }"
                        >
                            <span
                                :class="{
                                    recruitment:
                                        strategy &&
                                        row.personalStrategy &&
                                        (row.action === 'che_모병' || row.action === 'che_징병'),
                                }"
                                >{{ visibleRowLabel(row) }}</span
                            >
                            <small v-if="row.autonomous && row.action === '휴식'">(자율 행동)</small>
                            <button
                                v-if="strategy && row.personalStrategy"
                                class="strategy-badge"
                                type="button"
                                :data-strategy="row.personalStrategy"
                                :aria-label="`${row.index + 1}턴 ${formatPersonalStrategyName(row.personalStrategy)} 예약 · 변경 또는 취소`"
                                :title="`${formatPersonalStrategyName(row.personalStrategy)} 예약`"
                                @click="togglePicker(row.index, true)"
                            >
                                {{ STRATEGY_LABEL[row.personalStrategy] }}
                            </button>
                        </div>
                    </div>
                    <div v-if="!editMode" class="edit-column">
                        <button
                            v-for="row in displayRows"
                            :key="row.index"
                            type="button"
                            :aria-label="`${row.index + 1}턴 명령 입력`"
                            @click="togglePicker(row.index)"
                        >
                            ✎
                        </button>
                    </div>
                </div>

                <div v-if="!props.compact" class="bottom-actions">
                    <div v-for="direction in [-1, 1]" :key="direction" class="bottom-shift-control">
                        <button
                            class="legacy-button legacy-button--secondary shift-main"
                            type="button"
                            :title="direction < 0 ? '1턴 당기기' : '1턴 미루기'"
                            @click="emit('shift', direction)"
                        >
                            {{ direction < 0 ? '당기기' : '미루기' }}
                        </button>
                        <details class="legacy-menu bottom-shift-menu">
                            <summary
                                class="legacy-button legacy-button--secondary"
                                role="button"
                                :aria-label="direction < 0 ? '당길 턴 수 선택' : '미룰 턴 수 선택'"
                            >
                                <span aria-hidden="true">▾</span>
                            </summary>
                            <div class="menu-items">
                                <button
                                    v-for="amount in props.maxShiftTurn"
                                    :key="amount"
                                    type="button"
                                    @click="
                                        emit('shift', direction * amount);
                                        clickOutsideMenu($event);
                                    "
                                >
                                    {{ amount }}턴
                                </button>
                            </div>
                        </details>
                    </div>
                    <button class="legacy-button legacy-button--secondary" type="button" @click="expanded = !expanded">
                        {{ expanded ? '접기' : '펼치기' }}
                        <small v-if="hiddenStrategyCount" class="hidden-strategies"
                            >비책 {{ hiddenStrategyCount }}</small
                        >
                    </button>
                </div>
            </div>
        </div>

        <Teleport to="body" :disabled="!isArgumentOverlay">
            <div
                v-if="pickerOpen"
                ref="pickerElement"
                class="command-picker"
                :class="{ 'argument-overlay': isArgumentOverlay, 'recruitment-picker': isRecruitmentCommand }"
                data-testid="command-picker"
                :style="isArgumentOverlay ? undefined : quickPickerStyle"
                :role="isArgumentOverlay ? 'dialog' : undefined"
                :aria-modal="isArgumentOverlay ? 'true' : undefined"
                :aria-label="
                    isArgumentOverlay ? `${selectedCommand?.name ?? ''} ${overlayTurnLabel} 명령 입력` : undefined
                "
                @keydown.esc.stop.prevent="closePicker"
                @keydown="trapOverlayFocus"
            >
                <header v-if="isArgumentOverlay" class="argument-overlay-bar" data-testid="command-input-top-bar">
                    <button
                        data-picker-close
                        type="button"
                        class="legacy-button legacy-button--navigation overlay-cancel"
                        @click="closePicker"
                    >
                        명령 취소
                    </button>
                    <button
                        type="button"
                        class="legacy-button legacy-button--secondary overlay-reselect"
                        :disabled="Boolean(pendingReservation)"
                        @click="returnToCommandList"
                    >
                        명령 다시 선택
                    </button>
                    <h2 class="overlay-title">
                        {{ selectedCommand?.name }}<small>{{ overlayTurnLabel }}</small>
                    </h2>
                    <button
                        v-if="hasSearchableFields"
                        type="button"
                        class="legacy-button legacy-button--secondary overlay-search"
                        :aria-pressed="targetSearchEnabled"
                        @click="targetSearchEnabled = !targetSearchEnabled"
                    >
                        {{ targetSearchEnabled ? '검색 켜짐' : '검색 꺼짐' }}
                    </button>
                </header>
                <header v-else>
                    <strong>{{ quickTarget === null ? '선택한 턴' : `${quickTarget + 1}턴` }} 명령 입력</strong
                    ><button data-picker-close type="button" aria-label="명령 입력 닫기" @click="closePicker">×</button>
                </header>
                <template v-if="!selectedCommand">
                    <CommandSelectForm
                        v-model:strategy-open="strategyOpen"
                        :command-table="scopedTable"
                        :loading="props.loading"
                        :scope="props.scope"
                        :active-category="activeCategory"
                        :allow-blocked="true"
                        @update:active-category="activeCategory = $event"
                        @select="selectCommand"
                    >
                        <template v-if="strategy" #strategy>
                            <PersonalStrategyPicker
                                :status="strategy"
                                :reserved-count="reservedCount"
                                :rows="strategyRows"
                                :pending="strategyPending"
                                :failed="strategyFailed"
                                :stale="pickerRevision !== revision"
                                @choose="saveStrategy"
                            />
                        </template>
                    </CommandSelectForm>
                </template>
                <template v-else>
                    <div v-if="!isArgumentOverlay || selectedCommand.reason" class="selected-command">
                        <strong v-if="!isArgumentOverlay">{{ selectedCommand.name }}</strong>
                        <small v-if="selectedCommand.reason"
                            >현재 상태: {{ selectedCommand.reason }} · 예약 입력은 가능합니다.</small
                        >
                    </div>
                    <RecruitmentCommandForm
                        v-if="
                            isRecruitmentCommand &&
                            commandInputSnapshot?.options.recruitment &&
                            (selectedCommand.key === 'che_징병' || selectedCommand.key === 'che_모병')
                        "
                        :command-key="selectedCommand.key"
                        :info="commandInputSnapshot.options.recruitment"
                        @update:args="commandArgs = $event"
                        @update:valid="commandArgsValid = $event"
                        @submit="submitCommand"
                    />
                    <CommandArgumentForm
                        v-else-if="commandInputSnapshot && selectedCommand.reqArg"
                        :command-key="selectedCommand.key"
                        :fields="selectedCommand.inputFields"
                        :options="commandInputSnapshot.options"
                        :map-data="commandInputSnapshot.mapData"
                        :map-layout="commandInputSnapshot.mapLayout"
                        @update:args="commandArgs = $event"
                        @update:valid="commandArgsValid = $event"
                    />
                    <div class="picker-actions">
                        <button
                            v-if="!isArgumentOverlay"
                            :disabled="Boolean(pendingReservation)"
                            @click="returnToCommandList"
                        >
                            명령 다시 선택</button
                        ><button
                            type="button"
                            class="legacy-button legacy-button--primary command-submit"
                            :disabled="!commandArgsValid || Boolean(pendingReservation)"
                            @click="submitCommand"
                        >
                            {{ pendingReservation ? '저장 중' : `${selectedCommand.name} 입력` }}
                        </button>
                    </div>
                </template>
            </div>
        </Teleport>
    </article>
</template>

<style scoped>
.reserved-command-editor {
    position: relative;
    width: 100%;
    min-width: 0;
    color: #fff;
    background: #1d1d1d;
    font: var(--sammo-font-size-normal)/1.05 var(--sammo-font-sans);
}
.reserved-command-editor.picker-open {
    z-index: 50;
}
.identity {
    box-sizing: border-box;
    height: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    font-size: var(--sammo-font-size-emphasis);
    font-weight: 400;
}
.identity strong {
    font-weight: 400;
}
.editor-layout {
    display: flex;
    flex-direction: column;
}
.control-pad {
    order: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    padding: 3px 0;
}
.queue-area {
    order: 2;
}
.control-pad > button,
.clock,
.control-pad > .legacy-menu > summary,
.advanced-actions .legacy-menu > summary {
    box-sizing: border-box;
    min-height: 34px;
    border: 0;
    border-radius: 4px;
    display: grid;
    place-items: center;
    padding: 4px;
    background: #444;
    color: #fff;
    font: inherit;
    font-weight: 700;
    cursor: pointer;
    list-style: none;
}
.select-command {
    --legacy-button-height: 34px;
    display: grid;
    place-items: center;
    padding: 4px;
}
.control-pad > .clock {
    background: #345c85;
    font-variant-numeric: tabular-nums;
}
.clock:disabled {
    opacity: 1;
    cursor: default;
}
.control-pad > .clock--real {
    background: #386b45;
}
.legacy-menu {
    position: relative;
    min-width: 0;
}
.legacy-menu > summary::-webkit-details-marker {
    display: none;
}
.menu-items {
    position: absolute;
    z-index: 60;
    top: 100%;
    left: 0;
    min-width: 130px;
    max-height: 330px;
    overflow: auto;
    padding: 4px;
    border: 1px solid #777;
    background: #292929;
    box-shadow: 0 4px 12px #000;
}
.menu-items > button,
.template-row button {
    box-sizing: border-box;
    width: 100%;
    min-height: 30px;
    border: 0;
    padding: 5px 8px;
    background: transparent;
    color: #fff;
    text-align: left;
    cursor: pointer;
}
.menu-items > button:hover,
.template-row button:hover {
    background: #147a64;
}
.menu-items small,
.empty-menu {
    display: block;
    padding: 5px 8px;
    color: #bbb;
}
.menu-divider {
    width: 100%;
    height: 0;
    margin: 4px 0;
    border: 0;
    border-top: 1px solid #444;
    opacity: 1;
}
.step-buttons,
.template-row {
    display: flex;
}
.step-buttons button {
    flex: 1;
    min-width: 28px;
    min-height: 28px;
}
.template-row button:first-child {
    flex: 1;
}
.template-row button:last-child {
    width: auto;
    color: #ffaaa0;
}
.queue-grid {
    display: grid;
    grid-template-columns: 75px 40px minmax(0, 1fr) 38px;
}
.queue-grid.advanced {
    grid-template-columns: 34px 75px 40px minmax(0, 1fr);
}
/* 비책을 켠 시나리오에서는 날짜와 HH:mm의 양쪽 여백을 확보하고 모드 전환 시 명령 열 폭을 유지한다. */
.queue-grid.with-strategy {
    grid-template-columns: 77px 46px minmax(0, 1fr) 34px;
}
.queue-grid.with-strategy.advanced {
    grid-template-columns: 34px 77px 46px minmax(0, 1fr);
}
.index-column,
.date-column,
.time-column,
.action-column,
.edit-column {
    display: grid;
    grid-auto-rows: 34.4px;
    min-width: 0;
}
.edit-mode .index-column,
.edit-mode .date-column,
.edit-mode .time-column,
.edit-mode .action-column {
    grid-auto-rows: 29.35px;
}
.index-column button,
.date-column > div,
.time-column > div,
.action-column > div,
.edit-column button {
    min-width: 0;
    min-height: 0;
    border: 0;
    display: grid;
    place-items: center;
    overflow: hidden;
    padding: 2px;
    color: #fff;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.index-column button {
    margin: 2px;
    border-radius: 3px;
    background: #006f98;
}
.index-column button.selected {
    background: #18a9ce;
    color: #00151d;
}
.index-column button.previous {
    background: #168e58;
}
.index-column button.preview {
    background: #eefcff;
    color: #00151d;
}
.date-column > div {
    background: #153c68;
}
.date-column > div.preview {
    color: #00ffff;
}
.time-column > div {
    background: #000;
    font-variant-numeric: tabular-nums;
}
.action-column > div {
    background: #0c1a41;
}
.action-column > div:nth-child(even) {
    background: #071638;
}
.hidden-strategies {
    color: #a8ffed;
    font-size: var(--sammo-font-size-smaller);
    margin-inline-start: 3px;
}
.action-column > div.has-strategy {
    grid-template-columns: minmax(0, 1fr) 36px;
    column-gap: 1px;
}
/* 긴 명령은 배지와 시각을 침범하지 않고 기존 행 안에서 두 줄까지 읽을 수 있다. */
.queue-grid.with-strategy .action-column > div:not(:has(small)) {
    padding-block: 0;
}
.queue-grid.with-strategy .action-column > div:not(:has(small)) > span {
    min-width: 0;
    max-width: 100%;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    white-space: normal;
    text-align: center;
    text-wrap: balance;
    word-break: keep-all;
    overflow-wrap: anywhere;
    line-height: 14px;
    padding-block: 1px;
}
.queue-grid.with-strategy.advanced .action-column > div:not(:has(small)) > span {
    line-height: 13px;
    padding-block: 2px 1px;
}
.action-column > div.has-strategy > span.recruitment {
    font-size: var(--sammo-font-size-small);
    letter-spacing: -0.3px;
}
.action-column > div.has-strategy > small {
    grid-column: 1;
}
.action-column > div.has-strategy:has(small) .strategy-badge {
    grid-row: 1 / span 2;
}
.action-column .strategy-badge {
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
.action-column > div.autonomous {
    color: #aaffff;
}
.action-column > div.autonomous[data-autorun-tooltip] {
    position: relative;
    overflow: visible;
    outline-offset: -2px;
}
.action-column > div.autonomous[data-autorun-tooltip] > span {
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
}
.action-column > div.autonomous[data-autorun-tooltip]::after {
    content: attr(data-autorun-tooltip);
    position: absolute;
    z-index: 30;
    right: 0;
    bottom: calc(100% + 3px);
    box-sizing: border-box;
    width: min(200px, calc(100vw - 16px));
    padding: 5px 7px;
    border: 1px solid #2d6574;
    border-radius: 3px;
    background: #102c35;
    box-shadow: 0 3px 8px #000;
    color: #aaffff;
    font-size: var(--sammo-font-size-small);
    font-weight: 400;
    line-height: 1.35;
    text-align: left;
    white-space: normal;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition:
        opacity 80ms ease-out,
        visibility 80ms ease-out;
}
.action-column > div.autonomous[data-autorun-tooltip]:hover,
.action-column > div.autonomous[data-autorun-tooltip]:focus {
    z-index: 25;
}
.action-column > div.autonomous[data-autorun-tooltip]:hover::after,
.action-column > div.autonomous[data-autorun-tooltip]:focus::after {
    opacity: 1;
    visibility: visible;
}
.action-column small {
    line-height: 1;
}
.reserved-command-editor.mobile .action-column > div.autonomous:not(.has-strategy) {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: center;
}
.reserved-command-editor.mobile .action-column > div.autonomous > small {
    flex: 0 0 auto;
}
.edit-column button {
    background: #444;
    cursor: pointer;
}
.advanced-actions {
    display: grid;
    grid-template-columns: 5fr 7fr;
    order: 1;
}
.bottom-actions {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding-top: 3px;
}
.bottom-shift-control {
    display: flex;
    min-width: 0;
}
.shift-main {
    flex: 1;
    min-width: 0;
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
}
.bottom-shift-menu {
    flex: 0 0 28px;
}
.bottom-shift-menu > summary {
    width: 100%;
    padding-inline: 0;
    border-left: 0;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
}
.bottom-shift-menu .menu-items {
    left: auto;
    right: 0;
}
.command-picker {
    position: absolute;
    z-index: 80;
    inset: 38px 0 auto 0;
    box-sizing: border-box;
    max-height: calc(100% - 38px);
    overflow: auto;
    padding: 6px;
    border: 1px solid #888;
    background: #303030;
    box-shadow: 0 6px 16px #000;
}
.reserved-command-editor:not(.compact) .command-picker {
    max-height: none;
    overflow: visible;
}
.mobile .command-picker {
    scroll-margin-block-end: calc(61px + env(safe-area-inset-bottom));
}
.command-picker > header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 32px;
}
.command-picker > header button {
    width: 32px;
    height: 28px;
}
.selected-command {
    display: grid;
    gap: 3px;
    padding: 6px;
    background: #0d204d;
}
.selected-command small {
    color: #ffe0a0;
}
.picker-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    margin-top: 6px;
}
.picker-actions button {
    min-height: 34px;
}
/* 녹색은 Ref TopBackBar `돌아가기`와 같은 이동 버튼 색이다. 제출은 Ref 처리 화면의 primary(파랑) 버튼처럼
   명령명을 붙여 이동 버튼과 구분한다. */
.picker-actions > .command-submit {
    font-weight: bold;
}

.compact .editor-layout {
    display: flex;
    flex-direction: column;
}
.compact .queue-area {
    order: 1;
}
.compact .control-pad {
    order: 2;
    min-height: 79px;
    grid-template-columns: repeat(3, 1fr);
}
.compact:not(.mobile) .control-pad {
    order: 3;
    grid-template-columns: repeat(6, minmax(0, 1fr));
}
.compact:not(.mobile) .control-pad > * {
    grid-column: span 2;
}
.compact:not(.mobile) .control-pad > .compact-shift-menu {
    grid-column: span 3;
}
.compact .queue-grid {
    grid-template-columns: 40px minmax(0, 1fr) 38px;
}
.compact .queue-grid.advanced {
    grid-template-columns: 40px 32px minmax(0, 1fr);
}
.compact .date-column,
.compact .action-column,
.compact .edit-column,
.compact .index-column {
    grid-auto-rows: 30px;
}
.compact:not(.mobile) .advanced-actions {
    position: static;
    order: 2;
}
.compact .command-picker {
    top: 54px;
    height: 344px;
    max-height: 344px;
}

.command-picker.argument-overlay {
    --argument-overlay-header-height: 44px;
    --argument-overlay-content-width: 1000px;
    position: fixed;
    z-index: 1100;
    inset: 0;
    display: flex;
    flex-direction: column;
    width: 100vw;
    height: 100vh;
    height: 100dvh;
    max-height: none;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0;
    border: 0;
    background: #1d1d1d;
    box-shadow: none;
    transform: none;
}
/* Ref TopBackBar: 돌아가기 · 명령명 · 검색 켜짐/꺼짐을 1000px 폭의 한 줄에 둔다. */
.command-picker.argument-overlay > .argument-overlay-bar {
    position: sticky;
    z-index: 30;
    top: 0;
    display: grid;
    grid-template-columns: max-content max-content minmax(0, 1fr) max-content;
    gap: 6px;
    align-items: center;
    box-sizing: border-box;
    height: var(--argument-overlay-header-height);
    min-height: 0;
    padding: 6px max(8px, calc((100% - var(--argument-overlay-content-width)) / 2 + 8px));
    border-bottom: 1px solid #777;
    background: #302016 var(--sammo-texture-walnut);
}
.command-picker.argument-overlay > .argument-overlay-bar > button {
    width: auto;
    min-width: 90px;
    height: 32px;
    padding: 0 10px;
    white-space: nowrap;
    cursor: pointer;
}
.command-picker.argument-overlay > .argument-overlay-bar > .overlay-search {
    grid-column: 4;
}
.argument-overlay-bar > .overlay-title {
    grid-column: 3;
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 8px;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    font-size: var(--sammo-font-size-title);
    font-weight: normal;
    line-height: 1.2;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.overlay-title small {
    overflow: hidden;
    color: #ffe0a0;
    text-overflow: ellipsis;
}
.command-picker.argument-overlay .selected-command,
.command-picker.argument-overlay :deep(.recruitment-command-form),
.command-picker.argument-overlay :deep(.command-argument-form),
.command-picker.argument-overlay .picker-actions {
    box-sizing: border-box;
    width: min(100%, var(--argument-overlay-content-width));
    margin-right: auto;
    margin-left: auto;
}
.command-picker.argument-overlay :deep(.recruitment-command-form),
.command-picker.argument-overlay :deep(.command-argument-form) {
    flex: 0 0 auto;
}
.command-picker.argument-overlay .picker-actions {
    position: sticky;
    z-index: 30;
    bottom: 0;
    grid-template-columns: 1fr;
    margin-top: 0;
    padding: 6px;
    border-top: 1px solid #777;
    background: #302016 var(--sammo-texture-walnut);
}
.command-picker.argument-overlay .picker-actions > .command-submit {
    justify-self: center;
    width: min(100%, 360px);
    min-height: 40px;
}

/* Ref 1000px 문서 폭을 기본으로 두고, 지도 입력만 원본 지도와 목록 열을 함께 담도록 넓힌다. */
@media (min-width: 1120px) {
    .command-picker.argument-overlay:has(.command-argument-form.has-map) {
        --argument-overlay-content-width: 1120px;
    }
}

/* 좁은 화면은 제목을 첫 줄에 두고 조작 버튼을 둘째 줄에 같은 폭으로 나눈다. */
@media (max-width: 620px) {
    .command-picker.argument-overlay {
        --argument-overlay-header-height: 76px;
    }
    .command-picker.argument-overlay > .argument-overlay-bar {
        grid-template-columns: repeat(3, minmax(0, 1fr));
        grid-template-rows: 28px 32px;
        gap: 4px;
        padding: 4px 6px;
    }
    .command-picker.argument-overlay > .argument-overlay-bar > button {
        min-width: 0;
        padding: 0 4px;
    }
    .command-picker.argument-overlay > .argument-overlay-bar > .overlay-cancel {
        grid-column: 1;
        grid-row: 2;
    }
    .command-picker.argument-overlay > .argument-overlay-bar > .overlay-reselect {
        grid-column: 2;
        grid-row: 2;
    }
    .command-picker.argument-overlay > .argument-overlay-bar > .overlay-search {
        grid-column: 3;
        grid-row: 2;
    }
    .argument-overlay-bar > .overlay-title {
        grid-column: 1 / -1;
        grid-row: 1;
        font-size: var(--sammo-font-size-emphasis);
    }
}

.mobile.compact .editor-layout {
    min-height: 370px;
    display: grid;
    grid-template-columns: 109px 391px;
    grid-template-rows: auto auto;
}
.mobile.compact .control-pad {
    order: initial;
    grid-column: 1;
    grid-row: 1 / -1;
    min-height: 0;
    padding: 0;
    grid-template-columns: 1fr;
    align-content: start;
}
.mobile.compact .queue-area {
    order: initial;
    grid-column: 2;
    grid-row: 1;
    padding-top: 10px;
}
.mobile.compact .queue-grid {
    grid-template-columns: 74px minmax(0, 1fr) 53px;
}
.mobile.compact .queue-grid.advanced {
    grid-template-columns: 74px 53px minmax(0, 1fr);
}
.mobile-identity {
    min-height: 60px;
    display: grid;
    place-items: center;
}
.mobile.compact .command-picker {
    top: 30px;
    left: 130px;
    width: 370px;
    height: 327px;
}
.mobile.compact .advanced-actions {
    position: static;
    grid-column: 2;
    grid-row: 2;
}
</style>
