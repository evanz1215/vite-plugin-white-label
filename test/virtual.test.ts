import { describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import path from "path";
import { build, createServer } from "vite";
import type { Rollup } from "vite";
import { whiteLabel } from "../src";
import { resolveBrandConfig } from "../src/options";
import { tempDir } from "./helpers";

/** brands/base 與 extends base 的 brands/client-a,各自有 config.jsonc */
const makeProject = async () => {
  const root = await tempDir("vpt-virtual-");
  const write = async (rel: string, content: string) => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  };
  await write(
    "brands/base/config.jsonc",
    `{
      // 註解:config.jsonc 允許 JSON5 語法
      "title": "Base",
      "supportPhone": "0800-000-000",
      "features": { "chat": false, "coupons": true },
    }`,
  );
  await write(
    "brands/client-a/config.jsonc",
    `{ "extends": "base", "features": { "chat": true } }`,
  );
  await write("brands/solo/config.jsonc", `{ "theme": "dark" }`);
  await write(
    "main.js",
    // 整個物件都用到:Rollup(Vite 6/7)會把沒讀到的屬性 tree-shake 掉
    `import brand from "virtual:white-label";\nconsole.log(JSON.stringify(brand));\n`,
  );
  return root;
};

describe("resolveBrandConfig", () => {
  it("extends 的欄位在下、自己的在上,巢狀物件整個取代;extends 不進合併結果", async () => {
    const root = await makeProject();
    const brandsDir = path.join(root, "brands");

    expect(resolveBrandConfig(brandsDir, "client-a")).toEqual({
      extends: "base",
      chain: ["client-a", "base"],
      config: {
        title: "Base",
        supportPhone: "0800-000-000",
        features: { chat: true },
      },
    });
    expect(resolveBrandConfig(brandsDir, "solo")).toEqual({
      extends: undefined,
      chain: ["solo"],
      config: { theme: "dark" },
    });
    // 沒有 config.jsonc 的品牌
    expect(resolveBrandConfig(brandsDir, "nope")).toEqual({
      extends: undefined,
      chain: ["nope"],
      config: {},
    });
  });
});

describe("virtual:white-label", () => {
  it("dev:輸出 plugin 實際採用的品牌(defaultBrand 也一樣),改 config.jsonc 後重新 load", async () => {
    const root = await makeProject();
    // 不設 VITE_BRAND,品牌由 defaultBrand 決定 —— import.meta.env 在這情況讀不到
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [whiteLabel({ defaultBrand: "client-a" })],
      server: { middlewareMode: true, ws: false, watch: null },
    });

    try {
      const { default: brand } = await server.ssrLoadModule(
        "virtual:white-label",
      );
      expect(brand).toEqual({
        name: "client-a",
        extends: "base",
        chain: ["client-a", "base"],
        title: "Base",
        config: {
          title: "Base",
          supportPhone: "0800-000-000",
          features: { chat: true },
        },
      });

      const load = async () =>
        (await server.ssrLoadModule("virtual:white-label")).default;
      // shadow plugin 收到 config 變更會非同步重建再送 full-reload;等它做完,
      // 避免關閉 server、刪掉暫存目錄時它還在跑
      const send = vi.spyOn(server.ws, "send");
      const shadowSettled = () =>
        vi.waitFor(() =>
          expect(send).toHaveBeenCalledWith({ type: "full-reload" }),
        );

      // 先改檔案但只送無關的事件:不該讓快取失效,讀到的仍是舊值
      const baseConfig = path.join(root, "brands/base/config.jsonc");
      await fs.writeFile(baseConfig, `{ "title": "Base 2" }`);
      for (const unrelated of [
        "brands/base/settings.json", // 檔名不對
        "brands/base/nested/config.jsonc", // 不在品牌目錄第一層
        "config.jsonc", // 不在 brandsDir 底下
      ]) {
        server.watcher.emit("all", "change", path.join(root, unrelated));
      }
      expect((await load()).title).toBe("Base");

      // 改 extends 品牌的 config:client-a 的合併結果也要跟著變
      server.watcher.emit("all", "change", baseConfig);
      const next = await load();
      expect(next.title).toBe("Base 2");
      expect(next.config).toEqual({
        title: "Base 2",
        features: { chat: true },
      });
      await shadowSettled();
    } finally {
      await server.close();
    }
  });

  it("build:品牌資訊成為打包內的常數", async () => {
    const root = await makeProject();
    const output = (await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [whiteLabel({ defaultBrand: "solo" })],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: path.join(root, "main.js") },
      },
    })) as Rollup.RollupOutput;

    const code = output.output
      .filter((c): c is Rollup.OutputChunk => c.type === "chunk")
      .map((c) => c.code)
      .join("\n");
    expect(code).toContain('"solo"');
    expect(code).toContain('"dark"');
    // 虛擬模組被內聯,打包結果不再 import 它(rolldown 只留下來源註解)
    expect(code).not.toMatch(/from\s*["']virtual:white-label/);
  });
});
