<script setup lang="ts">
// Overrides base's layout: a large hero with a floating pill navigation.
// Footer.vue is not in client-a, so this imports base's.
import logo from "@brand-assets/logo.svg";
import Footer from "@brand-components/Footer.vue";
import { brand } from "@shared/brand";
import type { NavItem } from "@shared/nav";

defineProps<{ links: NavItem[] }>();
</script>

<template>
  <div class="flex min-h-screen flex-col bg-white text-slate-800">
    <header
      class="bg-linear-to-br from-brand to-rose-900 px-6 pt-14 pb-20 text-center text-brand-ink"
    >
      <img :src="logo" alt="" class="mx-auto size-16" />
      <h1 class="mt-4 font-display text-5xl font-bold">{{ brand.name }}</h1>
      <p class="mt-3 text-lg opacity-90">{{ brand.tagline }}</p>
      <RouterLink
        to="/promo"
        class="mt-8 inline-block rounded-full bg-white px-6 py-2.5 font-semibold text-brand shadow-lg"
      >
        Spring sale: 30% off →
      </RouterLink>
    </header>
    <nav class="sticky top-4 z-10 -mt-6 flex justify-center">
      <div
        class="flex gap-1 rounded-full bg-white p-1.5 shadow-lg ring-1 ring-slate-200"
      >
        <RouterLink
          v-for="link in links"
          :key="link.path"
          :to="link.path"
          class="rounded-full px-5 py-1.5 text-sm text-slate-600 hover:text-brand"
          exact-active-class="bg-brand text-brand-ink! hover:text-brand-ink"
        >
          {{ link.label }}
        </RouterLink>
      </div>
    </nav>
    <main class="mx-auto w-full max-w-3xl flex-1 px-6 py-14">
      <RouterView />
    </main>
    <Footer />
  </div>
</template>
