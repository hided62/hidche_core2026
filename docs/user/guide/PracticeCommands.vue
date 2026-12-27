<script setup lang="ts">
import { computed } from 'vue';
import { type CommandGroup } from '../../../app/game-frontend/src/components/command/types';
import CommandSelectForm from '../../../app/game-frontend/src/components/main/CommandSelectForm.vue';
import '../../../app/game-frontend/src/assets/styles/tokens.css';
import '../../../app/game-frontend/src/assets/styles/legacy-controls.css';

const props = defineProps<{ category: string; names: readonly string[]; target?: boolean }>();
defineEmits<{ select: [name: string] }>();

const general = computed<CommandGroup[]>(() => [
    {
        category: props.category,
        values: props.names.map((name) => ({
            key: name,
            name,
            possible: true,
            status: 'available',
            reqArg: Boolean(props.target),
            inputFields: [],
        })),
    },
]);
</script>

<template>
    <div class="practice-commands">
        <CommandSelectForm
            :command-table="{ general, nation: [] }"
            :loading="false"
            @select="$emit('select', $event)"
        />
    </div>
</template>

<style scoped>
.practice-commands {
    --sammo-texture-blue: none;
    --sammo-texture-walnut: none;
    color: var(--sammo-color-text);
    font: var(--sammo-font-size-normal)/1.5 var(--sammo-font-sans);
    background: #141414;
}
.practice-commands :deep(.category-list) {
    grid-template-columns: 1fr;
}
</style>
