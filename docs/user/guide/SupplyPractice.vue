<script setup lang="ts">
import { onMounted, ref } from 'vue';
import GuidePanel from './GuidePanel.vue';
import CityRoute from './CityRoute.vue';
import maps from '../.generated/maps.json';

const current = ref(maps[0]!);
const route = ref<InstanceType<typeof CityRoute>>();
onMounted(() => {
    const target = new URLSearchParams(location.search).get('map');
    current.value = maps.find(({ name }) => name === target) ?? maps[0]!;
});
</script>

<template>
    <GuidePanel
        title="보급로 연결 연습"
        caption="지도별 연결선 · 도시 소유는 연습용으로 가정합니다."
        reset="초기화"
        @reset="route?.reset()"
    >
        <label class="guide-label"
            >지도 선택
            <select v-model="current">
                <option v-for="map in maps" :key="map.name" :value="map">
                    {{ map.name }} · {{ map.cities.length }}도시
                </option>
            </select>
        </label>
        <CityRoute ref="route" :key="current.name" :cities="current.cities" />
    </GuidePanel>
</template>
