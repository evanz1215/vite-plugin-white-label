<script setup lang="ts">
// The whole page frame (header, navigation, footer) is a brand component,
// so each brand can use a different layout. This file never knows which
// brand is active.
import Layout from "@brand-components/Layout.vue";
import { brand } from "@shared/brand";
import type { NavItem } from "@shared/nav";
import { defineAsyncComponent } from "vue";
import { routes } from "./router";

const links: NavItem[] = routes.map((route) => ({
  path: route.path,
  label: route.meta?.label ?? route.path,
}));

// DEV is replaced with false in a build, so the minifier drops this import
// and the panel never reaches a production bundle
const DebugPanel =
  DEV && brand.features.debugPanel
    ? defineAsyncComponent(() => import("./components/DebugPanel.vue"))
    : null;
</script>

<template>
  <Layout :links="links" />
  <component :is="DebugPanel" v-if="DebugPanel" />
</template>
