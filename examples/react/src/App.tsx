// The whole page frame (header, navigation, footer) is a brand component,
// so each brand can use a different layout. This file never knows which
// brand is active.
import Layout from "@brand-components/Layout";
import { brand } from "@shared/brand";
import type { NavItem } from "@shared/nav";
import { lazy, Suspense } from "react";
import { routes, type NavHandle } from "./routes";

const links: NavItem[] = routes.map((route) => ({
  path: route.path!,
  label: (route.handle as NavHandle).label,
}));

// DEV is replaced with false in a build, so the minifier drops this import
// and the panel never reaches a production bundle
const DebugPanel =
  DEV && brand.features.debugPanel
    ? lazy(() => import("./components/DebugPanel"))
    : null;

export default function App() {
  return (
    <>
      <Layout links={links} />
      {DebugPanel && (
        <Suspense>
          <DebugPanel />
        </Suspense>
      )}
    </>
  );
}
