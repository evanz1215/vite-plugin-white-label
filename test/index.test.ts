import { describe, expect, it } from "vitest";
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { resolveConfig } from "vite";
import type { ConfigEnv, Plugin, UserConfig } from "vite";
import { whiteLabel, type BrandOptions } from "../src";
import { tempDir } from "./helpers";

/** 模擬 Vite:依序執行各 plugin 的 config hook,回傳 plugin 名稱 → 該 hook 的回傳值 */
const runConfigHooks = (
  plugins: Plugin[],
  viteConfig: UserConfig = {},
  env: ConfigEnv = { mode: "development", command: "serve" },
): Record<string, any> =>
  Object.fromEntries(
    plugins.map((p) => [
      p.name.replace("vite-plugin-white-label:", ""),
      (p.config as Function | undefined)?.(viteConfig, env),
    ]),
  );

/**
 * 跑完 config hook 後 plugin 採用的品牌:虛擬模組輸出的 name。
 * 是從外部觀察「plugin 解析出哪個品牌」最直接的出口。
 */
const brandAfterConfig = (
  plugins: Plugin[],
  viteConfig: UserConfig = {},
  env?: ConfigEnv,
): string => {
  runConfigHooks(plugins, viteConfig, env);
  const virtual = plugins.find((p) => p.name.endsWith(":virtual"))!;
  const code = (virtual.load as Function)("\0virtual:white-label") as string;
  return JSON.parse(code.replace(/^export default /, "").replace(/;\s*$/, ""))
    .name;
};

/**
 * 以真正的 Vite resolveConfig 解析。root 只經 inline config 傳入(等同 CLI 的
 * --root),品牌選項都用相對路徑的預設值 —— 必須以 root 為基準才找得到品牌。
 */
const resolveIn = (
  root: string,
  options: BrandOptions,
  user: UserConfig = {},
) =>
  resolveConfig(
    {
      ...user,
      plugins: [whiteLabel(options)],
      root,
      configFile: false,
      logLevel: "silent",
    },
    "serve",
  );

describe("whiteLabel", () => {
  it("回傳五個 plugin,context 排在最前面負責解析品牌設定", () => {
    const plugins = whiteLabel();

    expect(plugins.map((p) => p.name)).toEqual([
      "vite-plugin-white-label:context",
      "vite-plugin-white-label:alias",
      "vite-plugin-white-label:shadow",
      "vite-plugin-white-label:tailwind",
      "vite-plugin-white-label:virtual",
    ]);

    // 品牌設定在 context 的 config hook 才解析,在那之前取用要明確報錯
    expect(() => (plugins[1].config as Function)()).toThrow("not resolved yet");

    // alias plugin 注入 @brand 系列
    expect(Object.keys(runConfigHooks(plugins).alias.resolve.alias)).toEqual([
      "@brand",
      "@brand-components",
      "@brand-router",
      "@brand-assets",
    ]);
  });
});

describe("shadowReady", () => {
  it("createShadow 失敗時 tailwind 的等待被 reject;同一組 plugin 重新解析後可再成功", async () => {
    const root = await tempDir("vpt-ready-");
    // 品牌的合成目錄是 <runtimeDir>/<brand>:那裡已經有別人的檔案
    await fs.mkdir(path.join(root, "occupied/base"), { recursive: true });
    await fs.writeFile(path.join(root, "occupied/base/precious.txt"), "keep");
    await fs.mkdir(path.join(root, "brands/base"), { recursive: true });

    const plugins = whiteLabel({
      runtimeDir: "occupied",
      tailwind: true,
      defaultBrand: "base",
    });
    const shadow = plugins.find((p) => p.name.endsWith(":shadow"))!;
    const tailwind = plugins.find((p) => p.name.endsWith(":tailwind"))!;

    // tailwind 先進入等待,再讓 shadow 失敗
    runConfigHooks(plugins, { root });
    const waiting = (tailwind.configResolved as Function)();
    await expect((shadow.configResolved as Function)({})).rejects.toThrow(
      "refusing to delete",
    );
    await expect(waiting).rejects.toThrow("refusing to delete");

    // 排除障礙後以同一組實例再解析一次(dev server 重啟):等待的是新的一輪,
    // 不會卡在上一輪已經 reject 的結果
    await fs.rm(path.join(root, "occupied"), { recursive: true });
    runConfigHooks(plugins, { root });
    const waitingAgain = (tailwind.configResolved as Function)();
    await (shadow.configResolved as Function)({});
    await expect(waitingAgain).resolves.toBeUndefined();
  });
});

describe("自訂 envKey", () => {
  it("非 VITE_ 前綴的 envKey 也能從 env 檔讀到品牌", async () => {
    const root = await tempDir("vpt-envkey-");
    await fs.writeFile(path.join(root, ".env.development"), "BRAND=client-a\n");

    const plugins = whiteLabel({ envKey: "BRAND", defaultBrand: "base" });
    expect(brandAfterConfig(plugins, { root })).toBe("client-a");
  });
});

describe("root / envDir / mode 以 Vite 的設定為準,不看 process.cwd()", () => {
  const setup = async () => {
    const root = await tempDir("vpt-root-");
    return { root, plugins: whiteLabel({ defaultBrand: "base" }) };
  };

  it("相對路徑選項以 root 為基準;env 檔預設從 root 讀", async () => {
    const { root, plugins } = await setup();
    await fs.writeFile(
      path.join(root, ".env.development"),
      "VITE_BRAND=client-a\n",
    );

    const hooks = runConfigHooks(plugins, { root });
    expect(hooks.alias.resolve.alias["@brand"]).toBe(
      path.join(root, ".runtime/client-a/brand"),
    );
    expect(brandAfterConfig(plugins, { root })).toBe("client-a");
  });

  it("envDir:相對於 root 解析,設了就不讀 root 的 env 檔", async () => {
    const { root, plugins } = await setup();
    await fs.writeFile(
      path.join(root, ".env.development"),
      "VITE_BRAND=client-a\n",
    );
    await fs.mkdir(path.join(root, "env"));
    await fs.writeFile(
      path.join(root, "env/.env.development"),
      "VITE_BRAND=client-b\n",
    );

    expect(brandAfterConfig(plugins, { root, envDir: "env" })).toBe("client-b");

    // envDir: false → 不讀任何 env 檔,退回 defaultBrand
    expect(brandAfterConfig(plugins, { root, envDir: false })).toBe("base");
  });

  it("mode 取 config hook 收到的最終值(含 --mode 與設定檔的 mode)", async () => {
    const { root, plugins } = await setup();
    await fs.writeFile(
      path.join(root, ".env.development"),
      "VITE_BRAND=client-a\n",
    );
    await fs.writeFile(
      path.join(root, ".env.staging"),
      "VITE_BRAND=client-b\n",
    );

    expect(
      brandAfterConfig(
        plugins,
        { root },
        { mode: "staging", command: "build" },
      ),
    ).toBe("client-b");
  });
});

describe("DEV 常數(經 Vite resolveConfig 實際解析)", () => {
  const user: UserConfig = { define: { DEV: '"mine"' } };

  it("預設注入 DEV = (mode === development),並蓋過使用者自己的 define.DEV", async () => {
    const root = await tempDir("vpt-dev-");
    // 未設定品牌時使用 "default",品牌目錄必須存在
    await fs.mkdir(path.join(root, "brands/default"), { recursive: true });

    expect((await resolveIn(root, {}, user)).define?.DEV).toBe(true);
    expect(
      (await resolveIn(root, {}, { mode: "production" })).define?.DEV,
    ).toBe(false);
  });

  it("defineDev: false 時不注入,使用者自己的 define.DEV 保留", async () => {
    const root = await tempDir("vpt-dev-");
    // 未設定品牌時使用 "default",品牌目錄必須存在
    await fs.mkdir(path.join(root, "brands/default"), { recursive: true });

    expect(
      (await resolveIn(root, { defineDev: false }, user)).define?.DEV,
    ).toBe('"mine"');
  });
});

describe("vite preview(整組 plugin 停用)", () => {
  /** Vite 的 preview() 就是這樣呼叫 resolveConfig:serve + production + isPreview */
  const resolvePreview = (root: string, options: BrandOptions) =>
    resolveConfig(
      {
        plugins: [whiteLabel(options)],
        root,
        configFile: false,
        logLevel: "silent",
      },
      "serve",
      "production",
      "production",
      true,
    );

  it("品牌目錄不存在也能啟動,不建立 runtimeDir", async () => {
    const root = await tempDir("vpt-preview-");

    // 對照組:同樣的專案在 dev / build 會因為找不到品牌而停下來
    await expect(resolveIn(root, {})).rejects.toThrow(
      "Brands directory not found",
    );

    const config = await resolvePreview(root, {});
    expect(existsSync(path.join(root, ".runtime"))).toBe(false);
    // alias 與 DEV 也不注入:preview 不編譯任何原始碼
    expect(config.resolve.alias.some((a) => a.find === "@brand")).toBe(false);
    expect(config.define?.DEV).toBeUndefined();
  });

  it("不動既有的 runtimeDir 與 Tailwind preset(dev server 可能正在用)", async () => {
    const root = await tempDir("vpt-preview-");
    await fs.mkdir(path.join(root, "brands/base"), { recursive: true });
    await fs.mkdir(path.join(root, "brands/other"), { recursive: true });
    await fs.writeFile(path.join(root, "brands/base/only-base.txt"), "base");
    await fs.writeFile(
      path.join(root, "brands/base/tailwind.config.ts"),
      "export default { base: true };\n",
    );
    await fs.writeFile(path.join(root, "brands/other/only-other.txt"), "o");
    const runtime = path.join(root, ".runtime/base/brand");
    const preset = path.join(root, ".brand-env/tailwind.preset.ts");

    // dev server 以 base 品牌啟動
    await resolveIn(root, { defaultBrand: "base", tailwind: true });
    expect(existsSync(path.join(runtime, "only-base.txt"))).toBe(true);
    expect(await fs.readFile(preset, "utf8")).toContain("base: true");

    // 之後以另一個品牌啟動 preview:runtime 與 preset 都維持 base 的內容
    await resolvePreview(root, { defaultBrand: "other", tailwind: true });
    expect(existsSync(path.join(runtime, "only-base.txt"))).toBe(true);
    expect(existsSync(path.join(runtime, "only-other.txt"))).toBe(false);
    // preview 的品牌也不會另外建立自己的合成目錄
    expect(existsSync(path.join(root, ".runtime/other"))).toBe(false);
    expect(await fs.readFile(preset, "utf8")).toContain("base: true");
  });
});
