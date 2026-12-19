<script setup lang="ts">
import { brand } from "@shared/brand";

const plans = [
  { name: "Starter", price: "$0" },
  { name: "Team", price: "$12" },
  { name: "Business", price: "$40" },
];
</script>

<template>
  <h2 class="font-display text-3xl font-bold">{{ brand.name }} pricing</h2>
  <p class="mt-2 text-slate-600">
    Only brands with <code>features.pricing</code> set in brand.json have this
    page.
  </p>
  <div class="mt-6 grid gap-4 sm:grid-cols-3">
    <div
      v-for="plan in plans"
      :key="plan.name"
      class="rounded-card border border-slate-200 bg-white p-6"
    >
      <h3 class="font-display font-semibold">{{ plan.name }}</h3>
      <p class="my-4 text-3xl font-bold">
        {{ plan.price
        }}<span class="text-sm font-normal text-slate-500">/month</span>
      </p>
      <button class="w-full rounded-card bg-brand py-2 text-brand-ink">
        Choose
      </button>
    </div>
  </div>
</template>
