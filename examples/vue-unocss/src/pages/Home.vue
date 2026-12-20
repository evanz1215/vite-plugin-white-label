<script setup lang="ts">
import { brand } from "@shared/brand";

const parts = [
  ["Logo", "assets/logo.svg, imported via @brand-assets"],
  [
    "Colours, fonts, corners",
    "theme.css, CSS variables named in uno.config.ts",
  ],
  ["Page layout and footer", "components/, imported via @brand-components"],
  ["Name, email and feature flags", "brand.json, imported via @brand"],
  ["Extra pages", "extra-router/, imported via @brand-router"],
  ["Tab title", "title in config.jsonc"],
  ["Favicon", "public/, only when the brand has its own"],
];
</script>

<template>
  <h2 class="font-display text-3xl font-bold">Welcome to {{ brand.name }}</h2>
  <p class="mt-2 text-slate-600">
    This page is shared by every brand. Switch brands to see what changes:
  </p>
  <ul
    class="mt-6 divide-y divide-slate-200 rounded-card border border-slate-200 bg-white"
  >
    <li
      v-for="[what, where] in parts"
      :key="what"
      class="flex justify-between gap-4 px-4 py-3"
    >
      <span class="font-medium">{{ what }}</span>
      <code class="rounded bg-brand-soft px-2 text-sm text-brand">{{
        where
      }}</code>
    </li>
  </ul>
</template>
