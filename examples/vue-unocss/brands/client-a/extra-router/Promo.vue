<script setup lang="ts">
import logo from "@brand-assets/logo.svg";
import { brand } from "@shared/brand";
</script>

<template>
  <section class="flex items-center gap-6 rounded-card bg-brand-soft p-8">
    <img :src="logo" alt="" class="size-20 rounded-full bg-brand p-2" />
    <div>
      <h2 class="font-display text-3xl font-bold text-brand">Spring sale</h2>
      <p class="mt-2">
        30% off every {{ brand.name }} plan until the end of the month. Only
        client-a has this page: it lives in brands/client-a/extra-router.
      </p>
    </div>
  </section>
</template>
