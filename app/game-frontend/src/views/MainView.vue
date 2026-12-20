<script setup lang="ts">
import CityOfficeRequestNotice from '../components/personnel/CityOfficeRequestNotice.vue';
import { formatServerDateTime } from '@sammo-ts/common/time/ServerDateTime';
import type { RuntimeNavigationConfig } from '@sammo-ts/common/navigation/menuConfig';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useMediaQuery } from '@vueuse/core';
import PanelCard from '../components/ui/PanelCard.vue';
import SkeletonLines from '../components/ui/SkeletonLines.vue';
import MapViewer from '../components/main/MapViewer.vue';
import CommandListPanel from '../components/main/CommandListPanel.vue';
import GeneralInformationPanel from '../components/main/GeneralInformationPanel.vue';
import CityBasicCard from '../components/main/CityBasicCard.vue';
import NationBasicCard from '../components/main/NationBasicCard.vue';
import MessagePanel from '../components/main/MessagePanel.vue';
import RecordPanel from '../components/main/RecordPanel.vue';
import MainFrontStatus from '../components/main/MainFrontStatus.vue';
import MainGlobalMenu from '../components/main/MainGlobalMenu.vue';
import MainNationMenu from '../components/main/MainNationMenu.vue';
import MainMobileBottomBar from '../components/main/MainMobileBottomBar.vue';
import MainTurnControls from '../components/main/MainTurnControls.vue';
import MainAutorunStatus from '../components/main/MainAutorunStatus.vue';
import {
    defaultGlobalNavigation,
    type MainNavigationEntry,
    type MainNavigationLink,
    type QuickNavigationItem,
} from '../components/main/mainNavigation';
import { formatLog } from '../utils/formatLog';
import { hasRecordTimeSuffix } from '../utils/recordTime';
import { useSessionStore } from '../stores/session';
import { useMainDashboardStore } from '../stores/mainDashboard';
import { useGameFeedback } from '../composables/useGameFeedback';
import { trpc } from '../utils/trpc';
import type { CommandPatternEntry } from '../components/command/types';
import { gameFrontendRuntimeConfig } from '../config/runtimeConfig';
import {
    loadMobileMainPanelOrder,
    MOBILE_MAIN_PANEL_ORDER_CHANGED_EVENT,
    MOBILE_MAIN_PANEL_ORDER_STORAGE_KEY,
    type MobileMainPanelId,
} from '../utils/mobileMainPanelOrder';
import { SCREEN_MODE_MOBILE_MEDIA_QUERY } from '../utils/screenModeViewport';

const session = useSessionStore();
const dashboard = useMainDashboardStore();
const { info: showInfoToast } = useGameFeedback();
const isMobile = useMediaQuery(SCREEN_MODE_MOBILE_MEDIA_QUERY);

const npcMode = ref(0);
const globalNavigation = ref<MainNavigationEntry[]>(defaultGlobalNavigation);
const versionDialog = ref<HTMLDialogElement | null>(null);
const buildCommitSha = gameFrontendRuntimeConfig.buildCommitSha;
const mobilePanelOrder = ref(loadMobileMainPanelOrder());
const navigationUrl = gameFrontendRuntimeConfig.gatewayApiUrl.replace(/\/trpc\/?$/u, '/navigation');

const reloadMobilePanelOrder = () => {
    mobilePanelOrder.value = loadMobileMainPanelOrder();
};
const handleMobilePanelStorage = (event: StorageEvent) => {
    if (event.key === MOBILE_MAIN_PANEL_ORDER_STORAGE_KEY) reloadMobilePanelOrder();
};
const isFlushMobilePanel = (panelId: MobileMainPanelId, index: number): boolean => {
    const previous = mobilePanelOrder.value[index - 1];
    return (panelId === 'general' && previous === 'nation') || (panelId === 'city' && previous === 'general');
};

const {
    loading,
    refreshing,
    error,
    recordsError,
    frontStatusError,
    realtimeEnabled,
    lobbyInfo,
    general,
    city,
    nation,
    worldMap,
    mapLayout,
    commandTable,
    messages,
    boardAccess,
    reservedGeneralTurns,
    reservedGeneralRevision,
    reservedGeneralAutorunLimit,
    globalRecords,
    generalRecords,
    worldHistory,
    frontStatus,
    tournamentStage,
    tournamentType,
    surveyNotice,
    privateMessageNotice,
    diplomacyMessageNotice,
    messageDraftText,
    targetMailbox,
    mailboxGroups,
} = storeToRefs(dashboard);

const nationAccess = computed(() => ({
    permission: boardAccess.value?.permission ?? -1,
    officerLevel: general.value?.officerLevel ?? 0,
    nationLevel: nation.value?.level ?? 0,
}));
const nationColor = computed(() => nation.value?.color ?? '#000000');
const generalPanel = computed(() => {
    const current = general.value;
    if (!current) return null;
    return {
        ...current,
        progression: {
            experienceLevel: current.progression?.experienceLevel ?? 0,
            dedicationLevel: current.progression?.dedicationLevel ?? 0,
            dedicationText: current.progression?.dedicationText ?? '-',
            statExperience: current.progression?.statExperience ?? {
                leadership: 0,
                strength: 0,
                intelligence: 0,
            },
            statUpgradeLimit: current.progression?.statUpgradeLimit ?? 30,
            dex: current.progression?.dex ?? [0, 0, 0, 0, 0],
        },
    };
});
const generalSummary = computed(() =>
    general.value
        ? {
              available: true,
              experience: general.value.experience,
              dedicationText: general.value.progression?.dedicationText,
              bill: general.value.bill,
              warnum: general.value.records?.battles,
              wins: general.value.records?.wins,
              losses: general.value.records?.losses,
              strategies: general.value.records?.strategies,
              serviceYears: general.value.records?.serviceYears,
              killCrew: general.value.records?.killedCrew,
              deathCrew: general.value.records?.lostCrew,
              recentWar: general.value.recentWar,
          }
        : null
);
const voteActive = computed(() => Boolean(frontStatus.value?.latestVote));
const profileLabels: Record<string, string> = {
    che: '체',
    kwe: '퀘',
    pwe: '풰',
    twe: '퉤',
    nya: '냐',
    pya: '퍄',
    hwe: '훼',
};
const gameProfileLabel = computed(() => {
    const profile = lobbyInfo.value?.profile?.trim();
    return profile ? (profileLabels[profile] ?? profile) : '';
});
const gameTitle = computed(() => {
    const scenarioTitle = lobbyInfo.value?.scenarioTitle || '전장 현황';
    const profileLabel = gameProfileLabel.value;
    const gameIdx = lobbyInfo.value?.gameIdx;
    return profileLabel && typeof gameIdx === 'number' && Number.isInteger(gameIdx) && gameIdx >= 0
        ? `${scenarioTitle} ${profileLabel}섭 ${gameIdx}기`
        : scenarioTitle;
});
const formatRecord = (entry: { text: string; createdAt?: string | Date }, appendTime = false): string => {
    if (!appendTime || hasRecordTimeSuffix(entry.text)) return formatLog(entry.text);
    const time = formatServerDateTime(entry.createdAt, { format: 'hourMinute', fallback: '' });
    if (!time) return formatLog(entry.text);
    return formatLog(`${entry.text} <1>${time}</>`);
};

let surveyNoticeTimer: ReturnType<typeof setTimeout> | null = null;
let diplomacyMessageNoticeTimer: ReturnType<typeof setTimeout> | null = null;
let privateMessageNoticeTimer: ReturnType<typeof setTimeout> | null = null;
watch(surveyNotice, (notice) => {
    if (surveyNoticeTimer) {
        clearTimeout(surveyNoticeTimer);
        surveyNoticeTimer = null;
    }
    if (notice) {
        surveyNoticeTimer = setTimeout(() => dashboard.dismissSurveyNotice(), 60_000);
    }
});
watch(privateMessageNotice, (notice) => {
    if (privateMessageNoticeTimer) {
        clearTimeout(privateMessageNoticeTimer);
        privateMessageNoticeTimer = null;
    }
    if (notice) {
        privateMessageNoticeTimer = setTimeout(() => dashboard.dismissPrivateMessageNotice(), 10 * 60_000);
    }
});
watch(diplomacyMessageNotice, (notice) => {
    if (diplomacyMessageNoticeTimer) {
        clearTimeout(diplomacyMessageNoticeTimer);
        diplomacyMessageNoticeTimer = null;
    }
    if (notice) {
        diplomacyMessageNoticeTimer = setTimeout(() => dashboard.dismissDiplomacyMessageNotice(), 10 * 60_000);
    }
});
onUnmounted(() => {
    if (surveyNoticeTimer) {
        clearTimeout(surveyNoticeTimer);
    }
    if (privateMessageNoticeTimer) {
        clearTimeout(privateMessageNoticeTimer);
    }
    if (diplomacyMessageNoticeTimer) clearTimeout(diplomacyMessageNoticeTimer);
    dashboard.stopRealtime();
    window.removeEventListener('storage', handleMobilePanelStorage);
    document.removeEventListener(MOBILE_MAIN_PANEL_ORDER_CHANGED_EVENT, reloadMobilePanelOrder);
});

onMounted(() => {
    dashboard.startRealtime();
    window.addEventListener('storage', handleMobilePanelStorage);
    document.addEventListener(MOBILE_MAIN_PANEL_ORDER_CHANGED_EVENT, reloadMobilePanelOrder);
    void fetch(navigationUrl, { headers: { Accept: 'application/json' } })
        .then(async (response) => {
            if (!response.ok) throw new Error(`메뉴 설정 조회 실패: HTTP ${response.status}`);
            return (await response.json()) as RuntimeNavigationConfig;
        })
        .then((config) => {
            globalNavigation.value = config.game.items;
        })
        .catch((error: unknown) => {
            console.warn('운영 메뉴 설정을 불러오지 못해 기본 메뉴를 사용합니다.', error);
        });
});

const shiftGeneralTurns = (amount: number) => {
    void dashboard.shiftGeneralTurns(amount);
};

const reserveGeneralTurns = async (entries: CommandPatternEntry[], complete?: (success: boolean) => void) => {
    const success = await dashboard.setGeneralTurns(entries);
    complete?.(success);
};

const repeatGeneralTurns = (amount: number) => {
    void dashboard.repeatGeneralTurns(amount);
};

const loadMainData = async () => {
    const [, worldState] = await Promise.all([dashboard.loadMainData(), trpc.world.getState.query().catch(() => null)]);
    npcMode.value = worldState?.config.npcMode ?? 0;
};

const requestManualRefresh = () => {
    if (refreshing.value) {
        showInfoToast('이미 정보를 갱신하고 있습니다.');
        return;
    }
    void loadMainData();
};

const moveQuick = (item: QuickNavigationItem) => {
    document.querySelector(item.selector)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

const acknowledgePrivateMessageNotice = async (moveToMessage: boolean) => {
    if (!(await dashboard.acknowledgePrivateMessageNotice())) return;
    if (!moveToMessage) return;
    await nextTick();
    document.querySelector('.PrivateTalk > .stickyAnchor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

const acknowledgeDiplomacyMessageNotice = async (moveToMessage: boolean) => {
    if (!(await dashboard.acknowledgeDiplomacyMessageNotice())) return;
    if (!moveToMessage) return;
    await nextTick();
    document.querySelector('.DiplomacyTalk > .stickyAnchor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

const handleNavigationAction = (action: NonNullable<MainNavigationLink['action']>) => {
    if (action === 'show-version') versionDialog.value?.showModal();
};

watch(
    () => [session.isReady, session.hasGeneral],
    ([ready, hasGeneral]) => {
        if (ready && hasGeneral) {
            void loadMainData();
        }
    },
    { immediate: true }
);
</script>

<template>
    <main class="game-shell main-page">
        <MainGlobalMenu
            data-menu-position="top"
            :npc-mode="npcMode"
            :vote-active="voteActive"
            :entries="globalNavigation"
            @action="handleNavigationAction"
        />

        <header class="game-shell__header">
            <h1 class="game-shell__title">
                {{ gameTitle }}
            </h1>
        </header>

        <section v-if="lobbyInfo" class="legacy-game-info" aria-label="게임 진행 정보">
            <span>현재: {{ lobbyInfo.year }}년 {{ lobbyInfo.month }}월</span>
            <span>턴: {{ lobbyInfo.turnTerm }}분</span>
            <span>등록 장수: {{ lobbyInfo.userCnt }} / {{ lobbyInfo.maxUserCnt }}</span>
            <span>NPC: {{ lobbyInfo.npcCnt }}</span>
            <span>국가: {{ lobbyInfo.nationCnt }}</span>
            <span>사실/가상: {{ lobbyInfo.fictionMode }}</span>
            <span>{{ lobbyInfo.otherTextInfo || '진행 정보 없음' }}</span>
            <MainAutorunStatus :autorun="lobbyInfo.autorunUser" />
        </section>

        <div v-if="error" class="game-feedback game-feedback--error" role="alert">{{ error }}</div>
        <div v-if="frontStatusError" class="front-status-error" role="alert">{{ frontStatusError }}</div>

        <div v-if="session.needsGeneral" class="warning">
            장수가 아직 생성되지 않았습니다. <RouterLink to="/join">장수 생성/빙의</RouterLink>
        </div>

        <div data-main-target="policy">
            <MainFrontStatus
                :status="frontStatus"
                :tournament-stage="tournamentStage"
                :server-time="lobbyInfo?.serverTime"
                :server-wall-time="lobbyInfo?.serverWallTime"
                :clock-mode="lobbyInfo?.clockMode"
                :clock-running="lobbyInfo?.clockRunning"
                :clock-starts-at="lobbyInfo?.clockStartsAt"
                :clock-recovery="lobbyInfo?.clockRecovery"
                :turn-engine-running="lobbyInfo?.turnEngineRunning"
            />
        </div>

        <CityOfficeRequestNotice :server-id="frontStatus?.serverId" :summary="frontStatus?.cityOfficeRequests" />
        <aside v-if="surveyNotice" class="survey-notice" role="status" aria-live="polite">
            <div class="survey-notice-title">
                <strong>설문조사 안내</strong>
                <button type="button" aria-label="설문조사 알림 닫기" @click="dashboard.dismissSurveyNotice">×</button>
            </div>
            <RouterLink to="/survey" target="_blank" rel="noopener noreferrer">새로운 설문조사가 있습니다.</RouterLink>
        </aside>

        <aside
            v-if="privateMessageNotice"
            class="private-message-notice"
            role="status"
            aria-live="polite"
            data-testid="private-message-notice"
        >
            <div class="private-message-notice-title">
                <strong>새로운 개인 메시지</strong>
                <button
                    type="button"
                    class="private-message-notice-close"
                    aria-label="개인 메시지 알림 닫기"
                    @click="dashboard.dismissPrivateMessageNotice"
                >
                    ×
                </button>
            </div>
            <p>새로운 개인 메시지가 도착했습니다.</p>
            <div class="private-message-notice-actions">
                <button type="button" @click="acknowledgePrivateMessageNotice(true)">보러가기</button>
                <button type="button" @click="acknowledgePrivateMessageNotice(false)">이미읽음</button>
            </div>
        </aside>

        <aside
            v-if="diplomacyMessageNotice"
            class="private-message-notice diplomacy-message-notice"
            :class="{ 'diplomacy-message-notice-stacked': privateMessageNotice }"
            role="status"
            aria-live="polite"
            data-testid="diplomacy-message-notice"
        >
            <div class="private-message-notice-title">
                <strong>새로운 외교 메시지</strong>
                <button
                    type="button"
                    class="private-message-notice-close"
                    aria-label="외교 메시지 알림 닫기"
                    @click="dashboard.dismissDiplomacyMessageNotice"
                >
                    ×
                </button>
            </div>
            <p>새로운 외교 메시지가 도착했습니다.</p>
            <div class="private-message-notice-actions">
                <button type="button" @click="acknowledgeDiplomacyMessageNotice(true)">보러가기</button>
                <button type="button" @click="acknowledgeDiplomacyMessageNotice(false)">이미읽음</button>
            </div>
        </aside>

        <section v-if="isMobile" class="layout-mobile">
            <template v-for="(panelId, panelIndex) in mobilePanelOrder" :key="panelId">
                <div v-if="panelId === 'commands'" class="mobile-panel" data-mobile-panel-id="commands">
                    <PanelCard title="명령 목록" aria-label="명령 목록" data-main-target="commands">
                        <CommandListPanel
                            :command-table="commandTable"
                            :loading="loading"
                            :reserved-general-turns="reservedGeneralTurns"
                            :revision="reservedGeneralRevision"
                            :general="generalPanel"
                            :current-year="lobbyInfo?.year"
                            :current-month="lobbyInfo?.month"
                            :turn-term-minutes="lobbyInfo?.turnTerm"
                            :server-time="lobbyInfo?.serverTime"
                            :server-wall-time="lobbyInfo?.serverWallTime"
                            :clock-mode="lobbyInfo?.clockMode"
                            :clock-running="lobbyInfo?.clockRunning"
                            :clock-starts-at="lobbyInfo?.clockStartsAt"
                            :clock-recovery="lobbyInfo?.clockRecovery"
                            :autorun-limit="reservedGeneralAutorunLimit"
                            :map-data="worldMap"
                            :map-layout="mapLayout"
                            mobile
                            @set-strategy="dashboard.setPersonalStrategy"
                            @set-general-turns="reserveGeneralTurns"
                            @shift-general-turns="shiftGeneralTurns"
                            @repeat-general-turns="repeatGeneralTurns"
                        />
                        <MainTurnControls
                            :realtime-enabled="realtimeEnabled"
                            :refreshing="refreshing"
                            @refresh="requestManualRefresh"
                            @toggle-realtime="dashboard.setRealtimeEnabled(!realtimeEnabled)"
                        />
                    </PanelCard>
                </div>

                <div v-else-if="panelId === 'nation-menu'" class="mobile-panel" data-mobile-panel-id="nation-menu">
                    <MainNationMenu
                        class="nation-menu-middle"
                        :access="nationAccess"
                        :tournament-stage="tournamentStage"
                        :tournament-type="tournamentType"
                        :nation-color="nationColor"
                    />
                </div>

                <div v-else-if="panelId === 'nation'" class="mobile-panel" data-mobile-panel-id="nation">
                    <PanelCard title="국가 정보" hide-header aria-label="국가 정보" data-main-target="nation">
                        <NationBasicCard :nation="nation" :loading="loading" />
                    </PanelCard>
                </div>

                <div
                    v-else-if="panelId === 'general'"
                    class="mobile-panel"
                    :class="{ 'mobile-panel--flush': isFlushMobilePanel(panelId, panelIndex) }"
                    data-mobile-panel-id="general"
                >
                    <PanelCard title="장수 스탯" hide-header aria-label="장수 정보" data-main-target="general">
                        <GeneralInformationPanel
                            :general="generalPanel"
                            :summary="generalSummary"
                            :show-details="false"
                            :loading="loading"
                            :nation-color="nation?.color"
                        />
                    </PanelCard>
                </div>

                <div
                    v-else-if="panelId === 'city'"
                    class="mobile-panel"
                    :class="{ 'mobile-panel--flush': isFlushMobilePanel(panelId, panelIndex) }"
                    data-mobile-panel-id="city"
                >
                    <PanelCard title="도시 정보" data-main-target="city">
                        <CityBasicCard :city="city" :loading="loading" />
                    </PanelCard>
                </div>

                <div v-else-if="panelId === 'map'" class="mobile-panel" data-mobile-panel-id="map">
                    <PanelCard title="지도" data-main-target="map">
                        <MapViewer
                            :map-data="worldMap"
                            :map-layout="mapLayout"
                            :loading="loading"
                            :show-selection-border="false"
                            show-title-tooltip
                        />
                    </PanelCard>
                </div>

                <div
                    v-else-if="panelId === 'records'"
                    class="mobile-panel record-zone-mobile"
                    data-mobile-panel-id="records"
                >
                    <RecordPanel title="장수 동향" data-main-target="global-records">
                        <SkeletonLines v-if="loading" :lines="4" />
                        <div v-else-if="recordsError" class="record-error" role="alert">{{ recordsError }}</div>
                        <div v-else class="record-list" data-record-bucket="global">
                            <!-- eslint-disable-next-line vue/no-v-html -->
                            <div
                                v-for="entry in globalRecords"
                                :key="entry.id"
                                class="record-line"
                                v-html="formatRecord(entry)"
                            />
                            <div v-if="globalRecords.length === 0" class="record-empty">기록이 없습니다.</div>
                        </div>
                    </RecordPanel>
                    <RecordPanel title="개인 기록" data-main-target="general-records">
                        <SkeletonLines v-if="loading" :lines="4" />
                        <div v-else-if="recordsError" class="record-error" role="alert">{{ recordsError }}</div>
                        <div v-else class="record-list" data-record-bucket="general">
                            <!-- eslint-disable-next-line vue/no-v-html -->
                            <div
                                v-for="entry in generalRecords"
                                :key="entry.id"
                                class="record-line"
                                v-html="formatRecord(entry, true)"
                            />
                            <div v-if="generalRecords.length === 0" class="record-empty">기록이 없습니다.</div>
                        </div>
                    </RecordPanel>
                    <RecordPanel title="중원 정세" data-main-target="world-history">
                        <SkeletonLines v-if="loading" :lines="4" />
                        <div v-else-if="recordsError" class="record-error" role="alert">{{ recordsError }}</div>
                        <div v-else class="record-list" data-record-bucket="history">
                            <!-- eslint-disable-next-line vue/no-v-html -->
                            <div
                                v-for="entry in worldHistory"
                                :key="entry.id"
                                class="record-line"
                                v-html="formatRecord(entry)"
                            />
                            <div v-if="worldHistory.length === 0" class="record-empty">기록이 없습니다.</div>
                        </div>
                    </RecordPanel>
                </div>

                <MainGlobalMenu
                    v-else-if="panelId === 'global-menu'"
                    class="common-menu-middle"
                    data-menu-position="middle"
                    data-mobile-panel-id="global-menu"
                    :npc-mode="npcMode"
                    :vote-active="voteActive"
                    :entries="globalNavigation"
                    @action="handleNavigationAction"
                />

                <div v-else class="mobile-panel" data-mobile-panel-id="messages">
                    <MessagePanel
                        class="mobile-message-panel"
                        :messages="messages"
                        :loading="loading"
                        :target-mailbox="targetMailbox"
                        :draft-text="messageDraftText"
                        :mailbox-groups="mailboxGroups"
                        :general-id="general?.id ?? 0"
                        :general-name="general?.name ?? ''"
                        :nation-id="general?.nationId ?? 0"
                        :can-respond-diplomacy="messages?.canRespondDiplomacy ?? false"
                        @update:target-mailbox="targetMailbox = $event"
                        @update:draft-text="messageDraftText = $event"
                        @send="dashboard.sendMessage"
                        @load-older="dashboard.loadOlderMessages"
                        @refresh="dashboard.refreshMessages"
                        @respond="dashboard.respondToMessage"
                        @read-latest="dashboard.readLatestMessage"
                        @delete="dashboard.deleteMessage"
                    />
                </div>
            </template>
        </section>

        <section v-else class="layout-desktop">
            <PanelCard title="지도" subtitle="실시간 지도 + 도시 상황" data-main-target="map">
                <MapViewer
                    :map-data="worldMap"
                    :map-layout="mapLayout"
                    :loading="loading"
                    :show-selection-border="false"
                    show-title-tooltip
                />
            </PanelCard>
            <PanelCard title="명령 목록" aria-label="명령 목록" data-main-target="commands">
                <CommandListPanel
                    :command-table="commandTable"
                    :loading="loading"
                    :reserved-general-turns="reservedGeneralTurns"
                    :revision="reservedGeneralRevision"
                    :general="generalPanel"
                    :current-year="lobbyInfo?.year"
                    :current-month="lobbyInfo?.month"
                    :turn-term-minutes="lobbyInfo?.turnTerm"
                    :server-time="lobbyInfo?.serverTime"
                    :server-wall-time="lobbyInfo?.serverWallTime"
                    :clock-mode="lobbyInfo?.clockMode"
                    :clock-running="lobbyInfo?.clockRunning"
                    :clock-starts-at="lobbyInfo?.clockStartsAt"
                    :clock-recovery="lobbyInfo?.clockRecovery"
                    :autorun-limit="reservedGeneralAutorunLimit"
                    :map-data="worldMap"
                    :map-layout="mapLayout"
                    @set-strategy="dashboard.setPersonalStrategy"
                    @set-general-turns="reserveGeneralTurns"
                    @shift-general-turns="shiftGeneralTurns"
                    @repeat-general-turns="repeatGeneralTurns"
                />
                <MainTurnControls
                    :realtime-enabled="realtimeEnabled"
                    :refreshing="refreshing"
                    @refresh="requestManualRefresh"
                    @toggle-realtime="dashboard.setRealtimeEnabled(!realtimeEnabled)"
                />
            </PanelCard>
            <PanelCard title="도시 정보" data-main-target="city">
                <CityBasicCard :city="city" :loading="loading" />
            </PanelCard>
            <PanelCard title="국가 정보" hide-header aria-label="국가 정보" data-main-target="nation">
                <NationBasicCard :nation="nation" :loading="loading" />
            </PanelCard>
            <PanelCard title="장수 스탯" hide-header aria-label="장수 정보" data-main-target="general">
                <GeneralInformationPanel
                    :general="generalPanel"
                    :summary="generalSummary"
                    :show-details="false"
                    :loading="loading"
                    :nation-color="nation?.color"
                />
            </PanelCard>
            <MainNationMenu
                class="nation-menu-middle"
                :access="nationAccess"
                :tournament-stage="tournamentStage"
                :tournament-type="tournamentType"
                :nation-color="nationColor"
            />
            <section class="record-zone">
                <RecordPanel title="장수 동향" data-main-target="global-records">
                    <SkeletonLines v-if="loading" :lines="4" />
                    <div v-else-if="recordsError" class="record-error" role="alert">{{ recordsError }}</div>
                    <div v-else class="record-list" data-record-bucket="global">
                        <!-- eslint-disable-next-line vue/no-v-html -->
                        <div
                            v-for="entry in globalRecords"
                            :key="entry.id"
                            class="record-line"
                            v-html="formatRecord(entry)"
                        />
                        <div v-if="globalRecords.length === 0" class="record-empty">기록이 없습니다.</div>
                    </div>
                </RecordPanel>
                <RecordPanel title="개인 기록" data-main-target="general-records">
                    <SkeletonLines v-if="loading" :lines="4" />
                    <div v-else-if="recordsError" class="record-error" role="alert">{{ recordsError }}</div>
                    <div v-else class="record-list" data-record-bucket="general">
                        <!-- eslint-disable-next-line vue/no-v-html -->
                        <div
                            v-for="entry in generalRecords"
                            :key="entry.id"
                            class="record-line"
                            v-html="formatRecord(entry, true)"
                        />
                        <div v-if="generalRecords.length === 0" class="record-empty">기록이 없습니다.</div>
                    </div>
                </RecordPanel>
                <RecordPanel class="world-history-panel" title="중원 정세" data-main-target="world-history">
                    <SkeletonLines v-if="loading" :lines="4" />
                    <div v-else-if="recordsError" class="record-error" role="alert">{{ recordsError }}</div>
                    <div v-else class="record-list" data-record-bucket="history">
                        <!-- eslint-disable-next-line vue/no-v-html -->
                        <div
                            v-for="entry in worldHistory"
                            :key="entry.id"
                            class="record-line"
                            v-html="formatRecord(entry)"
                        />
                        <div v-if="worldHistory.length === 0" class="record-empty">기록이 없습니다.</div>
                    </div>
                </RecordPanel>
            </section>
            <MainGlobalMenu
                class="common-menu-middle"
                data-menu-position="middle"
                :npc-mode="npcMode"
                :vote-active="voteActive"
                :entries="globalNavigation"
                @action="handleNavigationAction"
            />
            <MessagePanel
                class="desktop-message-panel"
                :messages="messages"
                :loading="loading"
                :target-mailbox="targetMailbox"
                :draft-text="messageDraftText"
                :mailbox-groups="mailboxGroups"
                :general-id="general?.id ?? 0"
                :general-name="general?.name ?? ''"
                :nation-id="general?.nationId ?? 0"
                :can-respond-diplomacy="messages?.canRespondDiplomacy ?? false"
                @update:target-mailbox="targetMailbox = $event"
                @update:draft-text="messageDraftText = $event"
                @send="dashboard.sendMessage"
                @load-older="dashboard.loadOlderMessages"
                @refresh="dashboard.refreshMessages"
                @respond="dashboard.respondToMessage"
                @read-latest="dashboard.readLatestMessage"
                @delete="dashboard.deleteMessage"
            />
        </section>

        <MainGlobalMenu
            class="common-menu-repeat"
            data-menu-position="bottom"
            :npc-mode="npcMode"
            :vote-active="voteActive"
            :entries="globalNavigation"
            @action="handleNavigationAction"
        />
    </main>
    <div v-if="isMobile" class="main-mobile-bottom-spacer" aria-hidden="true"></div>
    <MainMobileBottomBar
        v-if="isMobile"
        :access="nationAccess"
        :tournament-stage="tournamentStage"
        :tournament-type="tournamentType"
        :nation-color="nationColor"
        :npc-mode="npcMode"
        :realtime-enabled="realtimeEnabled"
        :refreshing="refreshing"
        :entries="globalNavigation"
        @refresh="requestManualRefresh"
        @toggle-realtime="dashboard.setRealtimeEnabled(!realtimeEnabled)"
        @quick="moveQuick"
        @action="handleNavigationAction"
    />
    <dialog
        ref="versionDialog"
        class="game-version-dialog viewport-centered-dialog"
        aria-labelledby="game-version-title"
    >
        <h2 id="game-version-title">게임 정보</h2>
        <p>{{ lobbyInfo?.scenarioTitle || 'Core2026' }}</p>
        <p>삼국지 모의전투 Core2026</p>
        <p class="game-version-dialog__commit">
            <span>빌드 커밋</span>
            <code>{{ buildCommitSha }}</code>
        </p>
        <form method="dialog"><button class="legacy-button legacy-button--navigation" type="submit">닫기</button></form>
    </dialog>
</template>

<style scoped>
button {
    font-family: inherit;
    background: none;
    border: none;
    color: inherit;
}

.game-version-dialog {
    box-sizing: border-box;
    width: min(420px, calc(100vw - 32px));
    border: 1px solid #555;
    border-radius: 4px;
    padding: 18px;
    background: #202020;
    color: #fff;
    text-align: center;
}

.game-version-dialog::backdrop {
    background: rgb(0 0 0 / 65%);
}

.game-version-dialog h2,
.game-version-dialog p {
    margin: 0 0 12px;
}

.game-version-dialog form {
    display: flex;
    justify-content: center;
}

.game-version-dialog__commit {
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.game-version-dialog__commit code {
    overflow-wrap: anywhere;
    color: #d7d7d7;
    font-size: var(--sammo-font-size-small);
}

/*
 * Ref's main document does not clip horizontally; the map panel below manages
 * its own overflow.
 */
.main-page {
    box-sizing: border-box;
    width: 100%;
    min-width: 500px;
    max-width: 1000px;
    margin: 0 auto;
    padding: 0;
    gap: 10px;
    background-color: transparent;
    background-image: var(--sammo-texture-walnut);
}

.game-shell__action.highlight {
    border-color: #f39c12;
    background: #8a5b13;
    color: #fff;
}

.game-shell__action.disabled {
    cursor: not-allowed;
    opacity: 0.5;
}

.front-status-error {
    color: #ff8a80;
    font-size: var(--sammo-font-size-normal);
}

.legacy-game-info {
    position: relative;
    z-index: 100;
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    box-sizing: border-box;
    height: 18px;
    overflow: visible;
    border-top: 1px solid #666;
    background: #302016 var(--sammo-texture-walnut);
    color: #fff;
    font-size: var(--sammo-font-size-small);
    line-height: 17px;
    text-align: center;
}

.legacy-game-info > span {
    overflow: hidden;
    border-right: 1px solid #666;
    white-space: nowrap;
}

.legacy-game-info > .main-autorun-status {
    overflow: visible;
}

.warning {
    color: #f5d08a;
    font-size: var(--sammo-font-size-normal);
}

.survey-notice {
    position: fixed;
    z-index: 1080;
    right: 16px;
    bottom: 16px;
    box-sizing: border-box;
    width: min(350px, calc(100vw - 32px));
    border: 1px solid rgba(255, 193, 7, 0.75);
    border-radius: 4px;
    background: rgba(32, 28, 16, 0.96);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
    color: #fff;
    font-size: var(--sammo-font-size-normal);
    line-height: 1.3;
}

.survey-notice-title {
    display: flex;
    min-height: 35px;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid rgba(255, 193, 7, 0.45);
    padding: 8px 12px;
    color: #ffc107;
}

.survey-notice-title button {
    padding: 0 4px;
    cursor: pointer;
    font-size: var(--sammo-font-size-title);
    line-height: 1;
}

.survey-notice > a {
    display: block;
    padding: 12px;
    color: #fff;
    text-decoration: none;
}

.survey-notice > a:hover,
.survey-notice > a:focus-visible {
    background: rgba(255, 193, 7, 0.12);
    text-decoration: underline;
}

.private-message-notice {
    position: fixed;
    z-index: 1080;
    top: 16px;
    right: 16px;
    box-sizing: border-box;
    width: min(350px, calc(100vw - 32px));
    border: 1px solid rgba(91, 145, 207, 0.85);
    border-radius: 4px;
    background: rgba(12, 12, 12, 0.96);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
    color: #fff;
    font-size: var(--sammo-font-size-normal);
    line-height: 1.3;
}

.diplomacy-message-notice-stacked {
    top: 180px;
}

.private-message-notice-title {
    display: flex;
    min-height: 35px;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid rgba(91, 145, 207, 0.55);
    padding: 8px 12px;
    color: #8cb9eb;
}

.private-message-notice-close {
    padding: 0 4px;
    cursor: pointer;
    font-size: var(--sammo-font-size-title);
    line-height: 1;
}

.private-message-notice > p {
    margin: 0;
    padding: 12px;
}

.private-message-notice-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 0 12px 12px;
}

.private-message-notice-actions button {
    border: 1px solid #8cb9eb;
    border-radius: 3px;
    padding: 5px 9px;
    color: #fff;
    background: rgba(91, 145, 207, 0.18);
    cursor: pointer;
}

.private-message-notice-actions button:hover,
.private-message-notice-actions button:focus-visible {
    background: rgba(91, 145, 207, 0.38);
}

.layout-desktop {
    display: grid;
    grid-template-columns: repeat(10, minmax(0, 1fr));
    grid-template-rows: 520px minmax(125px, auto) auto;
    gap: 0;
    align-items: start;
}

.layout-desktop > [data-main-target='map'] {
    grid-column: 1 / 8;
    grid-row: 1;
    height: 520px;
    overflow: visible;
}

.layout-desktop > [data-main-target='commands'] {
    grid-column: 8 / 11;
    grid-row: 1 / 3;
    align-self: stretch;
    min-height: 645px;
    width: 290px;
    margin-left: 10px;
    overflow: visible;
}

.layout-desktop > [data-main-target='city'] {
    grid-column: 1 / 8;
    grid-row: 2;
    align-self: stretch;
    min-height: 125px;
}

.layout-desktop > [data-main-target='nation'] {
    grid-column: 1 / 6;
    grid-row: 3;
    align-self: stretch;
    min-height: 193px;
}

.layout-desktop > [data-main-target='general'] {
    grid-column: 6 / 11;
    grid-row: 3;
    align-self: stretch;
    min-height: 193px;
}

.layout-desktop > [data-main-target],
.layout-mobile [data-main-target] {
    border: none;
    background-color: transparent;
    background-image: none;
}

.layout-desktop > [data-main-target='commands'],
.layout-mobile [data-main-target='commands'] {
    background-color: #222;
}

[data-main-target='commands'] :deep(.panel-header) {
    display: none;
}

.nation-menu-middle {
    grid-column: 1 / -1;
}

[data-main-target='map'] :deep(.panel-header),
[data-main-target='map'] :deep(.map-meta),
[data-main-target='map'] :deep(.map-footnote) {
    display: none;
}

[data-main-target='city'] :deep(.panel-header) {
    display: none;
}

[data-main-target='nation'] :deep(.panel-body),
[data-main-target='general'] :deep(.panel-body) {
    padding-inline: 0;
}

[data-main-target='map'] :deep(.panel-body),
[data-main-target='city'] :deep(.panel-body) {
    padding: 0;
}

[data-main-target='map'] :deep(.map-viewer),
[data-main-target='map'] :deep(.map-body) {
    gap: 0;
}

.desktop-message-panel {
    grid-column: 1 / -1;
}

.common-menu-middle {
    grid-column: 1 / -1;
}

.record-zone {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0;
    width: 100%;
}

.world-history-panel {
    grid-column: 1 / -1;
}

.record-list {
    min-height: 21px;
    line-height: 21px;
}

.record-line {
    box-sizing: border-box;
    height: 21px;
    margin: 0;
    overflow: hidden;
    overflow-wrap: normal;
    line-height: 21px;
    white-space: nowrap;
}

.record-line :deep(.small_war_log) {
    height: 21px;
    line-height: 21px;
    vertical-align: top;
}

.record-empty {
    color: #aaa;
}

.record-error {
    color: #ff8a80;
}

.record-zone-mobile {
    width: 500px;
    gap: 0;
}

.mobile-message-panel {
    width: 500px;
    min-width: 0;
}

.layout-mobile {
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.mobile-panel {
    display: flex;
    flex-direction: column;
    width: 500px;
    gap: 12px;
}

.mobile-panel.record-zone-mobile {
    gap: 0;
}

.layout-mobile > .mobile-panel--flush {
    margin-top: -4px;
}

.layout-mobile [data-main-target='commands'] {
    min-height: 645px;
    overflow: visible;
}

.layout-mobile [data-main-target='nation'],
.layout-mobile [data-main-target='general'] {
    min-height: 193px;
}

.layout-mobile [data-main-target='city'] {
    min-height: 147px;
}

.layout-mobile [data-main-target='map'] {
    height: 377px;
    overflow: visible;
}

.layout-mobile .record-zone-mobile {
    margin-top: 31px;
}

.placeholder {
    font-size: var(--sammo-font-size-normal);
    color: rgba(232, 221, 196, 0.7);
    display: flex;
    flex-direction: column;
    gap: 6px;
}

@media (max-width: 939.98px) {
    .main-mobile-bottom-spacer {
        height: calc(61px + env(safe-area-inset-bottom));
    }

    .main-page {
        width: 500px;
        min-height: 3688px;
    }

    .legacy-game-info {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        height: 156px;
        line-height: 40px;
    }

    .legacy-game-info > span {
        border-bottom: 1px solid #666;
    }

    .survey-notice {
        z-index: 90;
        bottom: 61px;
    }

    .private-message-notice {
        z-index: 1080;
        top: 16px;
    }

    .diplomacy-message-notice-stacked {
        top: 180px;
    }

    .layout-mobile [data-main-target='world-history'] {
        height: 359px;
        min-height: 0;
        overflow: hidden;
    }

    .mobile-message-panel {
        margin-bottom: -10px;
    }
}

@media (min-width: 940px) {
    .main-page {
        min-height: 2706px;
    }
}
</style>
