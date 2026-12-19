<script setup lang="ts">
import type { GeneralIconSource } from '../../utils/generalIcon';
import { resolveGeneralIconUrl, useDefaultGeneralIcon } from '../../utils/generalIcon';
import { generalInjuryPresentation } from '../../utils/generalInjury';
import { getNpcColor } from '../../utils/npcColor';

export type GeneralBarData = GeneralIconSource & {
    name: string;
    npcState?: number;
    injury?: number;
    ownerName?: string | null;
    cityName?: string;
    nationName?: string;
};

defineProps<{ general: GeneralBarData; card?: boolean }>();
</script>

<template>
    <span class="general-bar" :class="{ 'general-bar--card': card }">
        <img
            class="general-icon"
            loading="lazy"
            decoding="async"
            :src="resolveGeneralIconUrl(general)"
            alt=""
            @error="useDefaultGeneralIcon"
        />
        <span class="general-bar-title">
            <span
                class="general-bar-name"
                :title="general.name"
                :style="{ color: general.npcState == null ? undefined : getNpcColor(general.npcState) }"
                >{{ general.name }}</span
            >
            <small v-if="general.ownerName">({{ general.ownerName }})</small>
            <template v-if="card">
                <span>{{ general.cityName ?? general.nationName }}</span>
                <span v-if="general.injury != null" :style="{ color: generalInjuryPresentation(general.injury).color }">
                    {{ generalInjuryPresentation(general.injury).text }}
                </span>
            </template>
            <slot />
        </span>
    </span>
</template>

<style scoped>
.general-bar,
.general-bar-title {
    display: inline-flex;
    align-items: center;
    vertical-align: top;
    min-width: 0;
    max-width: 100%;
    gap: 4px;
    white-space: nowrap;
}
.general-icon {
    width: 18px;
    height: 18px;
    object-fit: contain;
}
.general-bar-name {
    overflow: hidden;
    text-overflow: ellipsis;
}
.general-bar--card {
    display: contents;
}
.general-bar--card .general-icon {
    width: 64px;
    height: 64px;
    grid-column: 1;
    grid-row: 1 / 3;
}
.general-bar--card .general-bar-title {
    grid-column: 2 / -1;
    justify-content: center;
    flex-wrap: wrap;
    white-space: normal;
    overflow-wrap: anywhere;
    font-weight: bold;
    font-size: var(--sammo-font-size-normal);
    border-bottom: 1px solid gray;
}
</style>
