import {
  createRouter,
  createWebHistory,
  type RouteRecordRaw,
} from "vue-router";
// Pages only some brands have: each brand's extra-router/index.ts exports them
import brandRoutes from "@brand-router/index";
import { brand } from "@shared/brand";
import Home from "./pages/Home.vue";

const coreRoutes: RouteRecordRaw[] = [
  { path: "/", component: Home, meta: { label: "Home" } },
];

// A page every brand has the code for, switched on per brand in brand.json
if (brand.features.pricing) {
  coreRoutes.push({
    path: "/pricing",
    component: () => import("./pages/Pricing.vue"),
    meta: { label: "Pricing" },
  });
}

/** The pages shown in the navigation bar */
export const routes = [...coreRoutes, ...brandRoutes];

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [...routes, { path: "/:pathMatch(.*)*", redirect: "/" }],
});
