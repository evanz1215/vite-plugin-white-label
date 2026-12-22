/**
 * Nuxt module:`modules: ["vite-plugin-white-label/nuxt"]`,選項放在 `whiteLabel`。
 *
 * 做的事都是「在 Nuxt 裡手動設定 plugin 時要自己補的」:
 * - 把 plugin 加進 Nuxt 的 Vite 設定。路徑以專案根目錄(rootDir)解析,而不是
 *   Nuxt 4 的 Vite root(app/)
 * - 把 @brand 系列 alias 與 client 型別交給 Nuxt,讓它寫進自己產生的 tsconfig
 * - 讓 Nitro 提供合併後的 public 目錄:Nuxt 的 public 是 Nitro 管的,不經過 Vite,
 *   所以只靠 plugin 的話 `nuxt build` 的輸出不會有品牌的 public 檔案
 *
 * 刻意不依賴 @nuxt/kit:module 就是一個收 (inlineOptions, nuxt) 的函式,用到的只有
 * nuxt.options 與 nuxt.hook。
 */
import path from "path";
import type { Plugin } from "vite";
import { whiteLabel } from "./index";
import { DEFAULT_ENV_KEY, readBrandConfig, resolveOptions } from "./options";
import { brandAliases } from "./plugins/alias";
import { createShadow } from "./plugins/shadow";
import type { BrandOptions } from "./types";

export type { BrandOptions } from "./types";

/** 用到的 Nuxt 介面(避免為了型別依賴 nuxt) */
interface NuxtLike {
  options: {
    rootDir: string;
    dir?: { public?: string };
    alias: Record<string, string>;
    vite: { plugins?: unknown[] };
  };
  hook(name: string, fn: (...args: any[]) => void): void;
}

interface PublicAsset {
  dir?: string;
  [key: string]: unknown;
}

const META = {
  name: "vite-plugin-white-label",
  configKey: "whiteLabel",
} as const;

const samePath = (a: string, b: string) => path.relative(a, b) === "";

/**
 * 參數的型別照 Nuxt 的 NuxtModule<BrandOptions> 寫(第一個參數就是選項的型別):
 * Nuxt 產生型別時由此推導出 nuxt.config 裡 whiteLabel 的型別。
 * 實際呼叫時,沒有用 [module, options] 形式的話 inlineOptions 是 undefined
 */
const module = (inlineOptions: BrandOptions, nuxt: NuxtLike): Promise<void> => {
  const { rootDir } = nuxt.options;
  const user: BrandOptions = {
    ...(nuxt.options as { whiteLabel?: BrandOptions }).whiteLabel,
    ...(inlineOptions as BrandOptions | undefined),
  };
  const abs = (p: string) => path.resolve(rootDir, p);

  // plugin 以 Vite root 解析相對路徑,在 Nuxt 4 是 app/。這裡先以專案根目錄解析成
  // 絕對路徑:brands/ 與 .runtime/ 就和一般 Vite 專案一樣放在專案根目錄
  const options: BrandOptions = {
    ...user,
    brandsDir: abs(user.brandsDir ?? "./brands"),
    runtimeDir: abs(user.runtimeDir ?? "./.runtime"),
    ...(user.tailwind
      ? {
          tailwind: {
            presetPath: abs(
              (typeof user.tailwind === "object" && user.tailwind.presetPath) ||
                "./.brand-env/tailwind.preset.ts",
            ),
          },
        }
      : {}),
    ...(user.aliases
      ? {
          aliases: Object.fromEntries(
            Object.entries(user.aliases).map(([find, to]) => [
              find,
              /^\.\.?(?:[\\/]|$)/.test(to) ? abs(to) : to,
            ]),
          ),
        }
      : {}),
  };

  // Nuxt 在載入設定檔之前就把 .env 讀進 process.env 了,品牌以它為準。plugin 自己
  // 還會去讀 Vite root 底下的 .env.* 檔;把解析出來的品牌寫回 process.env,
  // 兩邊才保證是同一個(process.env 優先於 env 檔)
  const envKey = options.envKey ?? DEFAULT_ENV_KEY;
  const publicDir = abs(nuxt.options.dir?.public ?? "public");
  const ctx = resolveOptions(options, process.env, rootDir, publicDir);
  process.env[envKey] = ctx.brand;

  // 專案的 public 目錄:Nuxt 沒有設 Vite 的 publicDir,plugin 會以為是 app/public
  const projectPublic: Plugin = {
    name: "vite-plugin-white-label:nuxt-public",
    enforce: "pre",
    config: () => ({ publicDir }),
  };
  nuxt.options.vite.plugins = [
    ...(nuxt.options.vite.plugins ?? []),
    projectPublic,
    ...whiteLabel(options),
  ];

  // 型別檢查:Nuxt 把 alias 寫進它產生的 tsconfig 的 paths。使用者自己設的同名 alias 優先
  nuxt.options.alias = { ...brandAliases(ctx), ...nuxt.options.alias };
  nuxt.hook("prepare:types", ({ references }: { references: unknown[] }) => {
    references.push({ types: "vite-plugin-white-label/client" });
  });

  // public:合併後的目錄已經包含專案 public 該出現的檔案(依 public 模式),
  // 所以取代專案的 public 目錄,而不是加在旁邊 —— 否則 "brand" / "replace" 模式
  // 排除掉的專案檔案,又會從專案的 public 目錄被提供出來
  nuxt.hook("nitro:config", (nitroConfig: { publicAssets?: PublicAsset[] }) => {
    const assets = (nitroConfig.publicAssets ??= []);
    const merged: PublicAsset = { dir: ctx.publicRuntimeDir };
    const index = assets.findIndex(
      (asset) => asset.dir && samePath(asset.dir, publicDir),
    );
    if (index === -1) assets.push(merged);
    else assets[index] = merged;
  });

  // nuxt prepare / typecheck 不啟動 Vite,乾淨的 checkout 就沒有合成目錄可檢查。
  // 不能放在 prepare:types:Nuxt 在那之前就看目錄在不在,決定 tsconfig 要不要寫
  // "@brand/*"。Nuxt 會等 module 完成才往下走,不會和 Vite 啟動時的合成撞在一起
  return createShadow(ctx, readBrandConfig(ctx.brandsDir, ctx.brand)).then(
    () => {},
  );
};

module.meta = META;
module.getMeta = () => Promise.resolve(META);

// 具名匯出讓 CJS 版本的型別也正確(只有 default 的話,CJS 會變成 module.exports =)
export { module as whiteLabelModule };
export default module;
