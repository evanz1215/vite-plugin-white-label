import type { RouteObject } from "react-router";

// Replaces base's empty list: only client-a has the /promo page
const routes: RouteObject[] = [
  {
    path: "/promo",
    lazy: async () => ({ Component: (await import("./Promo")).default }),
    handle: { label: "Spring sale" },
  },
];

export default routes;
