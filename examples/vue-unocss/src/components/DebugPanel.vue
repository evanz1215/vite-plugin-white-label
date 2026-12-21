<script setup lang="ts">
import active from "virtual:white-label";
import { brand } from "@shared/brand";

// The brand the plugin is using, even when it came from defaultBrand
const label = active.extends
  ? `${active.name} (extends ${active.extends})`
  : active.name;
</script>

<template>
  <details
    class="fixed right-4 bottom-4 rounded-lg bg-slate-900 px-4 py-2 font-mono text-xs text-slate-100 shadow-lg"
  >
    <summary class="cursor-pointer text-slate-400">debug: {{ label }}</summary>
    <p class="mt-2 text-slate-400">Dev server only (see App.vue)</p>
    <pre class="mt-2">{{ JSON.stringify(brand.features, null, 2) }}</pre>
  </details>
</template>
