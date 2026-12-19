<script setup lang="ts">
// client-b is a full copy of base (no "extends"), so it can drop files too:
// this sidebar layout has no Footer, and client-b ships none.
import logo from "@brand-assets/logo.svg";
import { brand } from "@shared/brand";
import type { NavItem } from "@shared/nav";

defineProps<{ links: NavItem[] }>();
</script>

<template>
  <div class="flex min-h-screen bg-stone-100 text-stone-800">
    <aside
      class="sticky top-0 flex h-screen w-60 shrink-0 flex-col bg-stone-900 px-4 py-6 text-stone-300"
    >
      <div class="flex items-center gap-3 px-2">
        <img :src="logo" alt="" class="size-9" />
        <span class="font-display text-lg font-bold text-white">{{
          brand.name
        }}</span>
      </div>
      <nav class="mt-10 flex flex-col gap-1">
        <RouterLink
          v-for="link in links"
          :key="link.path"
          :to="link.path"
          class="border-l-4 border-transparent px-3 py-2 text-sm hover:bg-stone-800 hover:text-white"
          exact-active-class="border-brand! bg-stone-800 text-white"
        >
          {{ link.label }}
        </RouterLink>
      </nav>
      <div class="mt-auto px-2 text-xs text-stone-500">
        <p>{{ brand.tagline }}</p>
        <a :href="`mailto:${brand.supportEmail}`" class="mt-2 block text-brand">
          {{ brand.supportEmail }}
        </a>
      </div>
    </aside>
    <main class="flex-1 px-10 py-10">
      <div class="max-w-3xl">
        <RouterView />
      </div>
    </main>
  </div>
</template>
