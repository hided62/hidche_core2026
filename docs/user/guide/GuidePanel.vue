<script setup lang="ts">
import './guide-controls.css';

defineProps<{ title: string; caption?: string; reset?: string; pristine?: boolean; hideTitle?: boolean }>();
defineEmits<{ reset: [] }>();
</script>

<template>
    <section class="guide-ui" :aria-label="title">
        <header class="guide-head">
            <div>
                <strong v-if="!hideTitle">{{ title }}</strong>
                <div v-if="caption">{{ caption }}</div>
            </div>
            <button v-if="reset" type="button" :disabled="pristine" class="guide-quiet" @click="$emit('reset')">
                {{ reset }}
            </button>
        </header>
        <slot />
    </section>
</template>
