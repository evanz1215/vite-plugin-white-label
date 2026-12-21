import active from "virtual:white-label";
import { brand } from "@shared/brand";

export default function DebugPanel() {
  return (
    <details className="fixed right-4 bottom-4 rounded-lg bg-slate-900 px-4 py-2 font-mono text-xs text-slate-100 shadow-lg">
      <summary className="cursor-pointer text-slate-400">
        debug: {active.name}
        {active.extends && ` (extends ${active.extends})`}
      </summary>
      <p className="mt-2 text-slate-400">Dev server only (see App.tsx)</p>
      <pre className="mt-2">{JSON.stringify(brand.features, null, 2)}</pre>
    </details>
  );
}
