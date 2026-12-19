import type { RouteObject } from "react-router";
// Pages only some brands have: each brand's extra-router/index.tsx exports them
import brandRoutes from "@brand-router/index";
import { brand } from "@shared/brand";
import Home from "./pages/Home";

/** Put on a route's `handle` to list it in the navigation bar */
export interface NavHandle {
  label: string;
}

const coreRoutes: RouteObject[] = [
  { path: "/", Component: Home, handle: { label: "Home" } satisfies NavHandle },
];

// A page every brand has the code for, switched on per brand in brand.json
if (brand.features.pricing) {
  coreRoutes.push({
    path: "/pricing",
    lazy: async () => ({
      Component: (await import("./pages/Pricing")).default,
    }),
    handle: { label: "Pricing" } satisfies NavHandle,
  });
}

/** The pages shown in the navigation bar */
export const routes: RouteObject[] = [...coreRoutes, ...brandRoutes];
