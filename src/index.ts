import { existsSync } from "fs";
import path from "path";
import { loadEnv, type ConfigEnv, type Plugin, type UserConfig } from "vite";
import { DEFAULT_ENV_KEY, PARALLEL_ENV, resolveOptions } from "./options";
import { aliasPlugin } from "./plugins/alias";
import { shadowPlugin } from "./plugins/shadow";
import { tailwindPlugin } from "./plugins/tailwind";
import { virtualPlugin } from "./plugins/virtual";
import type { BrandOptions, ResolvedBrandOptions } from "./types";

export type { BrandOptions, BrandConfig } from "./types";

/**
 * 以 Vite 的 root / envDir / mode 解析品牌設定,規則與 Vite 的 resolveConfig 一致。
 *
 * 這三者要等 Vite 合併完 CLI 參數(--root、--mode)與設定檔才確定,所以只能在
 * config hook 裡解析。以 process.cwd() 為基準的話,從 monorepo 根目錄用
 * `vite --root packages/app` 啟動、或專案自訂 envDir 時,會讀錯 env 檔、找錯 brands 目錄。
 */
const resolveContext = (
  options: BrandOptions,
  config: UserConfig,
  mode: string,
): ResolvedBrandOptions => {
  const root = path.resolve(config.root ?? ".");
  // Vite 6 的型別還沒有 envDir: false(不讀任何 env 檔,只看 process.env)
  const { envDir } = config as { envDir?: string | false };

  // loadEnv 預設只回傳 VITE_ 前綴的變數,自訂 envKey 必須當作 prefix 傳入,
  // 否則 env[envKey] 永遠是 undefined,靜默 fallback 到 defaultBrand。
  // 不可傳空字串 —— 那會把整個 process.env 灌進來。
  const envKey = options.envKey ?? DEFAULT_ENV_KEY;
  const env =
    envDir === false
      ? process.env
      : loadEnv(mode, path.resolve(root, envDir ?? "."), envKey);

  return resolveOptions(options, env, root, config.publicDir);
};

/**
 * Vite 會用的 cacheDir(與 resolveConfig 的規則一致):使用者設的;沒設的話是最近一個
 * package.json 旁的 node_modules/.vite;連 package.json 都沒有就是 <root>/.vite
 */
const baseCacheDir = (config: UserConfig) => {
  const root = path.resolve(config.root ?? ".");
  if (config.cacheDir) return path.resolve(root, config.cacheDir);
  for (let dir = root; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, "package.json"))) {
      return path.join(dir, "node_modules/.vite");
    }
    if (dir === path.dirname(dir)) return path.join(root, ".vite");
  }
};

/**
 * `vite preview` 時整組 plugin 停用。preview 只把已建置好的 outDir 當靜態網站提供,
 * 用不到品牌;但 config / configResolved 在 preview 一樣會執行,不停用的話:
 * - preview 讀的是 production 的 env,沒設品牌就落到 defaultBrand,品牌目錄不存在時
 *   直接報錯,preview 起不來
 * - 就算品牌存在,也會清空重建 runtimeDir(與 Tailwind preset),把同時在跑的
 *   dev server 的檔案換掉
 * 四個一起停用:alias / shadow / tailwind 都依賴 context 解析出的品牌設定。
 */
const notPreview = (_config: UserConfig, env: ConfigEnv) => !env.isPreview;

/**
 * White-label plugin:解析當前品牌,建立 shadow 目錄並注入 @brand 系列 alias。
 *
 * ```ts
 * // vite.config.ts
 * export default defineConfig({
 *   plugins: [vue(), whiteLabel({ aliases: { "@stores": "./src/stores" } })],
 * });
 * ```
 */
export const whiteLabel = (options: BrandOptions = {}): Plugin[] => {
  // 以下狀態每次設定解析都由 context 的 config hook 重設:同一組 plugin 實例可能
  // 被用在多次解析上(以 inline config 傳入 plugin 後 dev server 重啟)
  let ctx: ResolvedBrandOptions | undefined;
  // shadow 建好後 resolve,tailwind plugin 以此排序(取代原本的輪詢 queue)
  let shadowReady = Promise.resolve();
  let onShadowReady = () => {};
  let onShadowFailed: (err: unknown) => void = () => {};

  const getCtx = () => {
    if (!ctx) {
      throw new Error(
        "[vite-plugin-white-label] Brand options are not resolved yet (the config hook has not run)",
      );
    }
    return ctx;
  };

  const plugins: Plugin[] = [
    {
      // 排在最前面:其餘 plugin 的 hook 都在它之後才執行
      name: "vite-plugin-white-label:context",
      enforce: "pre",
      config(config, { mode, command }) {
        ctx = resolveContext(options, config, mode);
        shadowReady = new Promise<void>((res, rej) => {
          onShadowReady = res;
          onShadowFailed = rej;
        });
        // tailwind 關閉時沒有人 await,吸收掉以免變成 unhandled rejection
        shadowReady.catch(() => {});

        return {
          // defineDev: false 時整個 define 都不放,讓使用者自己的 define.DEV 留著
          ...(options.defineDev === false
            ? {}
            : { define: { DEV: mode === "development" } }),
          // vite-brand dev 同時開幾個品牌的 dev server:相依套件預先打包的快取
          // (cacheDir/deps)是整個目錄換掉的,幾個 server 共用會互相蓋掉
          // (Windows 上直接 EPERM)。每個品牌用自己的子目錄
          ...(command === "serve" && process.env[PARALLEL_ENV]
            ? { cacheDir: path.join(baseCacheDir(config), ctx.brand) }
            : {}),
        };
      },
    },
    aliasPlugin(getCtx),
    shadowPlugin(
      getCtx,
      () => onShadowReady(),
      (err) => onShadowFailed(err),
    ),
    tailwindPlugin(getCtx, () => shadowReady),
    virtualPlugin(getCtx),
  ];

  return plugins.map((plugin) => ({ ...plugin, apply: notPreview }));
};
