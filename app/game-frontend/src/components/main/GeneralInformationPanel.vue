<script setup lang="ts">
import GeneralBasicCard, { type GeneralBasicCardData, type GeneralBasicCardPreview } from './GeneralBasicCard.vue';
import GeneralBattleSummary, { type GeneralBattleSummaryData } from './GeneralBattleSummary.vue';
import PersonalStrategyMeter from '../command/PersonalStrategyMeter.vue';
import type { PersonalStrategyStatus } from '../command/types';
import LegacyGeneralProgress from '../ui/LegacyGeneralProgress.vue';

type BasicProgression = NonNullable<GeneralBasicCardData['progression']>;

export type GeneralInformationPanelData = GeneralBasicCardData & {
    personalStrategy?: PersonalStrategyStatus;
    progression: BasicProgression & {
        statExperience: NonNullable<BasicProgression['statExperience']>;
        statUpgradeLimit: number;
        dex: number[];
    };
};

const props = withDefaults(
    defineProps<{
        general: GeneralInformationPanelData | null;
        preview?: GeneralBasicCardPreview;
        summary: GeneralBattleSummaryData | null;
        loading: boolean;
        showDetails?: boolean;
        showProficiency?: boolean;
        nationColor?: string | null;
        defenceText?: string | null;
        killTurn?: number | null;
        remainingMinutes?: number | null;
        troopText?: string | null;
        penaltyText?: string | number | null;
    }>(),
    {
        showDetails: true,
        showProficiency: true,
        preview: undefined,
        nationColor: '#173d27',
        defenceText: null,
        killTurn: null,
        remainingMinutes: null,
        troopText: null,
        penaltyText: null,
    }
);
</script>

<template>
    <GeneralBasicCard
        :preview="props.preview"
        data-general-information-panel
        :general="props.general"
        :loading="props.loading"
        :nation-color="props.nationColor"
        :defence-text="props.defenceText"
        :kill-turn="props.killTurn"
        :remaining-minutes="props.remainingMinutes"
        :troop-text="props.troopText"
        :penalty-text="props.penaltyText"
    >
        <template v-if="$slots.stat" #stat="stat"><slot name="stat" v-bind="stat" /></template>
        <template v-if="$slots.extra" #extra><slot name="extra" /></template>
        <template v-if="props.general && (props.showDetails || props.general.personalStrategy)" #details>
            <PersonalStrategyMeter v-if="props.general.personalStrategy" :status="props.general.personalStrategy" />
            <GeneralBattleSummary v-if="props.showDetails && props.summary" :summary="props.summary" show-win-rate />
            <LegacyGeneralProgress
                v-if="props.showDetails && props.showProficiency"
                :general="props.general"
                :show-primary="false"
            />
        </template>
    </GeneralBasicCard>
</template>
