<script setup lang="ts">
// Classic layout: one top bar with the logo and the navigation
import logo from "@brand-assets/logo.svg";
import Footer from "@brand-components/Footer.vue";
import { brand } from "@shared/brand";
import type { NavItem } from "@shared/nav";

defineProps<{ links: NavItem[] }>();
</script>

<template>
  <div class="flex min-h-screen flex-col bg-slate-50 text-slate-800">
    <header class="bg-brand text-brand-ink">
      <div class="mx-auto flex max-w-5xl items-center gap-4 px-6 py-4">
        <img :src="logo" alt="" class="size-9" />
        <div class="mr-auto">
          <p class="font-display text-lg leading-tight font-bold">
            {{ brand.name }}
          </p>
          <p class="text-xs opacity-80">{{ brand.tagline }}</p>
        </div>
        <nav class="flex gap-1">
          <RouterLink
            v-for="link in links"
            :key="link.path"
            :to="link.path"
            class="rounded px-3 py-1.5 text-sm hover:bg-white/15"
            exact-active-class="bg-white/25 font-semibold"
          >
            {{ link.label }}
          </RouterLink>
        </nav>
      </div>
    </header>
    <main class="mx-auto w-full max-w-5xl flex-1 px-6 py-10">
      <RouterView />
    </main>
    <Footer />
  </div>
</template>
