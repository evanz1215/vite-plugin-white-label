import { defineConfig } from "tsdown";

export default defineConfig([
  {
    // nuxt:Nuxt module(vite-plugin-white-label/nuxt),與 index 共用同一份程式碼
    entry: { index: "src/index.ts", nuxt: "src/nuxt.ts" },
    format: ["esm", "cjs"],
    dts: true,
    clean: true,
    platform: "node",
    target: "node24",
    // package.json 是 "type": "module":ESM 輸出 .js / .d.ts,CJS 輸出 .cjs / .d.cts
    fixedExtension: false,
  },
  {
    entry: { cli: "src/cli/index.ts" },
    format: ["esm"],
    dts: false,
    clean: false,
    platform: "node",
    target: "node24",
    fixedExtension: false,
  },
]);
