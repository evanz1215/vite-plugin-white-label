/**
 * Nuxt module(vite-plugin-white-label/nuxt)。
 * 這裡用一個只有 options 與 hook 的假 nuxt 物件:module 對 Nuxt 做的事就只有改
 * nuxt.options 與掛 hook。module 加進去的 Vite plugin 再交給真的 Vite 解析
 * (root 設成 Nuxt 4 的 app/),確認路徑是以專案根目錄解析的。
 * 真的 Nuxt(dev / build / typecheck)是手動測的,見 README 的 Nuxt 一節。
 */
import { describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import { existsSync, readFileSync, realpathSync } from "fs";
import path from "path";
import { resolveConfig, type PluginOption } from "vite";
import whiteLabelModule, { whiteLabelModule as named } from "../src/nuxt";
import type { BrandOptions } from "../src/types";
import { tempDir } from "./helpers";

type Hook = (...args: any[]) => void;

/** Nuxt 4 的目錄配置:專案根目錄下有 app/(Vite root)、public/、brands/ */
const project = async (files: Record<string, string> = {}) => {
  const root = realpathSync.native(await tempDir("vpt-nuxt-"));
  const all = {
    "app/app.vue": "<template><div /></template>",
    "brands/base/msg.js": `export default "base";`,
    "brands/base/public/logo.txt": "base-logo",
    "brands/client-a/config.jsonc": `{ "extends": "base" }`,
    "brands/client-a/public/shared.txt": "client-a-shared",
    "public/shared.txt": "project-shared",
    "public/robots.txt": "project-robots",
    ...files,
  };
  for (const [rel, content] of Object.entries(all)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
  return root;
};

const fakeNuxt = (
  root: string,
  options: {
    whiteLabel?: BrandOptions;
    alias?: Record<string, string>;
    plugins?: PluginOption[];
    dir?: { public?: string };
  } = {},
) => {
  const hooks: Record<string, Hook[]> = {};
  const nuxt = {
    options: {
      rootDir: root,
      dir: options.dir ?? { public: "public" },
      alias: options.alias ?? {},
      vite: { plugins: options.plugins } as { plugins?: PluginOption[] },
      whiteLabel: options.whiteLabel,
    },
    hook: (name: string, fn: Hook) => void (hooks[name] ??= []).push(fn),
  };
  const call = (name: string, ...args: unknown[]) => {
    for (const fn of hooks[name] ?? []) fn(...args);
  };
  return { nuxt, hooks, call };
};

/** 安裝 module,再用真的 Vite 解析它加進去的 plugin(會實際建立合成目錄) */
const install = async (
  root: string,
  options: Parameters<typeof fakeNuxt>[1] = {},
  inline?: BrandOptions,
) => {
  const fake = fakeNuxt(root, options);
  await whiteLabelModule(inline as BrandOptions, fake.nuxt);
  const config = await resolveConfig(
    {
      root: path.join(root, "app"),
      configFile: false,
      logLevel: "silent",
      plugins: fake.nuxt.options.vite.plugins,
    },
    "serve",
  );
  return { ...fake, config };
};

const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8");

describe("nuxt module", () => {
  it("可以被 Nuxt 當成 module:有 meta(名稱與 whiteLabel 設定鍵),default 與具名匯出是同一個", async () => {
    expect(named).toBe(whiteLabelModule);
    expect(whiteLabelModule.meta).toEqual({
      name: "vite-plugin-white-label",
      configKey: "whiteLabel",
    });
    expect(await whiteLabelModule.getMeta()).toEqual(whiteLabelModule.meta);
  });

  it("路徑以專案根目錄解析,不是 Vite root(app/):brands/ 與 .runtime/ 都在根目錄", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "client-a");

    await install(root);

    // 品牌檔案(含 extends 來的)合成在 <root>/.runtime/<brand>
    expect(read(root, ".runtime/client-a/brand/msg.js")).toBe(
      `export default "base";`,
    );
    expect(existsSync(path.join(root, "app/.runtime"))).toBe(false);
  });

  it("加進去的是 Vite plugin:原有的 plugin 留著,alias 指向合成目錄", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "client-a");
    const mine = { name: "mine" };

    const { config } = await install(root, { plugins: [mine] });

    expect(config.plugins.map((p) => p.name)).toContain("mine");
    const alias = Object.fromEntries(
      config.resolve.alias.map((a) => [String(a.find), a.replacement]),
    );
    expect(path.normalize(alias["@brand"])).toBe(
      path.join(root, ".runtime/client-a/brand"),
    );
  });

  it("alias 也交給 Nuxt(寫進它產生的 tsconfig);使用者自己設的同名 alias 優先", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "client-a");
    const runtime = path.join(root, ".runtime/client-a/brand");

    const { nuxt, config } = await install(root, {
      alias: { "@brand-assets": "/mine", "~keep": "/keep" },
      whiteLabel: { aliases: { "@shared": "./shared", pkg: "some-package" } },
    });

    expect(nuxt.options.alias).toEqual({
      "@brand": runtime,
      "@brand-components": path.join(runtime, "components"),
      "@brand-router": path.join(runtime, "extra-router"),
      "@brand-assets": "/mine",
      // 相對路徑以專案根目錄解析;套件名原樣保留
      "@shared": path.join(root, "shared"),
      pkg: "some-package",
      "~keep": "/keep",
    });
    // 交給 Vite 的也一樣:plugin 自己解析的話會以 app/ 為準
    const viteAlias = Object.fromEntries(
      config.resolve.alias.map((a) => [String(a.find), a.replacement]),
    );
    expect(path.normalize(viteAlias["@shared"])).toBe(
      path.join(root, "shared"),
    );
    expect(viteAlias.pkg).toBe("some-package");
  });

  // nuxt prepare / typecheck 不啟動 Vite。乾淨的 checkout 沒有 .runtime,而 Nuxt 產生
  // tsconfig 時看目錄在不在決定要不要寫 "@brand/*",所以 module 完成時就要建好
  it("module 完成時品牌目錄就已經建好,不必等 Vite 啟動", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "client-a");
    const { nuxt } = fakeNuxt(root);

    await whiteLabelModule(undefined as never, nuxt);

    expect(read(root, ".runtime/client-a/brand/msg.js")).toBe(
      `export default "base";`,
    );
  });

  it("client 型別交給 Nuxt:prepare:types 加上 reference", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "client-a");
    const { call } = await install(root);
    const references: unknown[] = [{ types: "other" }];

    call("prepare:types", { references });

    expect(references).toEqual([
      { types: "other" },
      { types: "vite-plugin-white-label/client" },
    ]);
  });

  it("public:專案的 public 是 <root>/public(不是 app/public),和品牌的逐檔合併", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "client-a");

    const { config } = await install(root);

    const merged = path.join(root, ".runtime/client-a/public");
    expect(path.normalize(config.publicDir)).toBe(merged);
    expect(read(merged, "shared.txt")).toBe("client-a-shared"); // 品牌蓋過專案
    expect(read(merged, "logo.txt")).toBe("base-logo"); // 來自 extends 的品牌
    expect(read(merged, "robots.txt")).toBe("project-robots"); // 來自專案
  });

  it("Nuxt 的 dir.public 改過:以它為專案的 public", async () => {
    const root = await project({ "static/only.txt": "from-static" });
    vi.stubEnv("VITE_BRAND", "client-a");

    await install(root, { dir: { public: "static" } });

    const merged = path.join(root, ".runtime/client-a/public");
    expect(read(merged, "only.txt")).toBe("from-static");
    expect(existsSync(path.join(merged, "robots.txt"))).toBe(false);
  });

  it("Nitro:合併後的 public 取代專案的 public 目錄,其他項目與順序不變", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "client-a");
    const { call } = await install(root);
    const nitroConfig = {
      publicAssets: [
        { dir: "/build/client", baseURL: "/_nuxt" },
        // Nuxt 給的路徑分隔符不一定和 path.join 的一樣
        { dir: path.join(root, "public").replaceAll("\\", "/") },
        { dir: "/layer/public" },
      ],
    };

    call("nitro:config", nitroConfig);

    expect(nitroConfig.publicAssets).toEqual([
      { dir: "/build/client", baseURL: "/_nuxt" },
      { dir: path.join(root, ".runtime/client-a/public") },
      { dir: "/layer/public" },
    ]);
  });

  it("Nitro:專案沒有 public 目錄(Nuxt 沒列出來)時,加上合併後的目錄", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "client-a");
    const { call } = await install(root);
    const withOthers = { publicAssets: [{ dir: "/build/client" }] };
    const empty: { publicAssets?: { dir?: string }[] } = {};

    call("nitro:config", withOthers);
    call("nitro:config", empty);

    const merged = { dir: path.join(root, ".runtime/client-a/public") };
    expect(withOthers.publicAssets).toEqual([{ dir: "/build/client" }, merged]);
    expect(empty.publicAssets).toEqual([merged]);
  });

  it("品牌來自 process.env(Nuxt 已把 .env 讀進來);沒設時用 defaultBrand,並寫回 process.env", async () => {
    const root = await project();
    // Vite root 底下的 env 檔指向別的品牌:plugin 不能被它帶走
    await fs.writeFile(path.join(root, "app/.env"), "VITE_BRAND=client-a\n");
    vi.stubEnv("VITE_BRAND", undefined);

    const { nuxt } = await install(root, {
      whiteLabel: { defaultBrand: "base" },
    });

    expect(process.env.VITE_BRAND).toBe("base");
    expect(nuxt.options.alias["@brand"]).toBe(
      path.join(root, ".runtime/base/brand"),
    );
    // plugin 實際合成的也是同一個品牌
    expect(existsSync(path.join(root, ".runtime/base/brand/msg.js"))).toBe(
      true,
    );
    expect(existsSync(path.join(root, ".runtime/client-a"))).toBe(false);
  });

  it("自訂 envKey:讀那個變數,寫回的也是那個變數", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "base");
    vi.stubEnv("MY_BRAND", "client-a");

    const { nuxt } = await install(root, {
      whiteLabel: { envKey: "MY_BRAND" },
    });

    expect(nuxt.options.alias["@brand"]).toBe(
      path.join(root, ".runtime/client-a/brand"),
    );
    expect(process.env.VITE_BRAND).toBe("base");

    // 沒設時:寫回的是 MY_BRAND,不是預設的 VITE_BRAND
    vi.stubEnv("MY_BRAND", undefined);
    await install(root, {
      whiteLabel: { envKey: "MY_BRAND", defaultBrand: "base" },
    });
    expect(process.env.MY_BRAND).toBe("base");
    expect(process.env.VITE_BRAND).toBe("base");
  });

  it("選項:nuxt.config 的 whiteLabel 與 [module, options] 的選項合併,後者優先;相對路徑以專案根目錄解析", async () => {
    const root = await project({
      "themes/x/msg.js": `export default "x";`,
      "themes/y/msg.js": `export default "y";`,
    });
    vi.stubEnv("VITE_BRAND", undefined);

    await install(
      root,
      { whiteLabel: { brandsDir: "./themes", defaultBrand: "x" } },
      { defaultBrand: "y", runtimeDir: "./.cache/brands" },
    );

    expect(read(root, ".cache/brands/y/brand/msg.js")).toBe(
      `export default "y";`,
    );
  });

  it("tailwind 選項(v3 preset):preset 路徑以專案根目錄解析", async () => {
    const root = await project({
      "brands/client-a/tailwind.config.ts": "export default { a: 1 };",
    });
    vi.stubEnv("VITE_BRAND", "client-a");

    await install(root, { whiteLabel: { tailwind: true } });
    expect(read(root, ".brand-env/tailwind.preset.ts")).toBe(
      "export default { a: 1 };",
    );

    await install(root, {
      whiteLabel: { tailwind: { presetPath: "./tw/preset.ts" } },
    });
    expect(read(root, "tw/preset.ts")).toBe("export default { a: 1 };");
    expect(existsSync(path.join(root, "app/.brand-env"))).toBe(false);
  });

  it("選項打錯(public 模式):安裝 module 時就報錯", async () => {
    const root = await project();
    vi.stubEnv("VITE_BRAND", "client-a");
    const { nuxt } = fakeNuxt(root, {
      whiteLabel: { public: "nope" as "merge" },
    });

    expect(() => whiteLabelModule(undefined as never, nuxt)).toThrow(
      'public in the whiteLabel options must be one of "merge", "brand", "replace", got "nope"',
    );
  });
});
