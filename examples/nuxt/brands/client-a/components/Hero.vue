<script setup lang="ts">
// ref and computed are not imported: Nuxt's auto-imports work in brand files too
const items = ref(2);
const doubled = computed(() => items.value * 2);
</script>

<template>
  <h1 id="hero">Client A hero ({{ doubled }} offers)</h1>
</template>
