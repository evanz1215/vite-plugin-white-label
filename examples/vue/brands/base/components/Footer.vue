<script setup lang="ts">
// A brand that inherits this footer still shows its own name and email:
// brand.json comes from the active brand, wherever this file comes from.
import { brand } from "@shared/brand";
</script>

<template>
  <footer class="border-t border-slate-200 px-6 py-4 text-sm text-slate-500">
    © {{ brand.name }} · Support:
    <a :href="`mailto:${brand.supportEmail}`" class="text-brand">{{
      brand.supportEmail
    }}</a>
  </footer>
</template>
