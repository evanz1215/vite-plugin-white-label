import type { RouteRecordRaw } from "vue-router";

// Replaces base's empty list: only client-a has the /promo page
const routes: RouteRecordRaw[] = [
  {
    path: "/promo",
    component: () => import("./Promo.vue"),
    meta: { label: "Spring sale" },
  },
];

export default routes;
