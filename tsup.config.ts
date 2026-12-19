import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    dts: true,
    clean: true,
    target: "node24",
  },
  {
    entry: { cli: "src/cli/index.ts" },
    format: ["esm"],
    target: "node24",
  },
]);
