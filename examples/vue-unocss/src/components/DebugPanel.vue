<script setup lang="ts">
import { brand } from "@shared/brand";

const activeBrand = import.meta.env.VITE_BRAND;
</script>

<template>
  <details
    class="fixed right-4 bottom-4 rounded-lg bg-slate-900 px-4 py-2 font-mono text-xs text-slate-100 shadow-lg"
  >
    <summary class="cursor-pointer text-slate-400">
      debug: {{ activeBrand }}
    </summary>
    <p class="mt-2 text-slate-400">Dev server only (see App.vue)</p>
    <pre class="mt-2">{{ JSON.stringify(brand.features, null, 2) }}</pre>
  </details>
</template>
