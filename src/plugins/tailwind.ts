import type { Plugin } from "vite";
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import type { ResolvedBrandOptions } from "../types";
import { normalizePath, PARALLEL_ENV, readBrandChain } from "../options";

const TW_CONFIG = "tailwind.config.ts";
const EMPTY_PRESET = `export default {};
`;

/**
 * Tailwind 品牌 preset 同步(Tailwind v3 用;v4 的 CSS-first 設定直接走 shadow)。
 *
 * 使用端的根 tailwind.config.ts 引用 ctx.tailwind.presetPath。
 *
 * 來源刻意直接讀 brands/ 而非 shadow 出來的 runtimeDir:runtimeDir 由 shadow
 * 的事件佇列非同步重建,從那裡讀就得跟它競速 —— 品牌設定剛被刪除時很容易複製到
 * 還沒斷鏈的舊內容。自己解析繼承鏈只是多讀幾個 config.jsonc,卻讓這個 plugin
 * 完全不依賴 shadow 的時序。
 */
export const tailwindPlugin = (
  getCtx: () => ResolvedBrandOptions,
  shadowReady: () => Promise<void>,
): Plugin => {
  /** 依繼承鏈由近到遠的優先序找出品牌設定檔,都沒有則回傳 null */
  const resolveSource = (ctx: ResolvedBrandOptions): string | null => {
    // 不丟錯:鏈有問題時 shadow plugin 已經在啟動時報過了
    const chain = readBrandChain(ctx.brandsDir, ctx.brand, undefined, false);
    for (const { name } of chain) {
      const p = path.join(ctx.brandsDir, name, TW_CONFIG);
      if (existsSync(p)) return p;
    }
    return null;
  };

  const sync = async () => {
    const ctx = getCtx();
    const tw = ctx.tailwind;
    if (!tw) return;
    await fs.mkdir(path.dirname(tw.presetPath), { recursive: true });

    // 沒有任何品牌設定(或剛被移除)→ 一律寫回空 preset:讓根設定的 import 不會
    // 失敗,也不會留著前一個品牌的殘留。
    const src = resolveSource(ctx);
    const next = src ? await fs.readFile(src) : Buffer.from(EMPTY_PRESET);
    // 內容沒變就不寫:preset 是 Tailwind 設定的依賴,每寫一次都會讓它重新載入。
    // 切換品牌重啟 dev server 時舊 server 還在跑,沒必要的寫入只會多一輪重建
    const current = await fs.readFile(tw.presetPath).catch(() => undefined);
    if (current?.equals(next)) return;
    await fs.writeFile(tw.presetPath, next);
  };

  return {
    name: "vite-plugin-white-label:tailwind",
    enforce: "post",

    async configResolved() {
      if (!getCtx().tailwind) return;
      // preset 是所有品牌共用的一個檔案:同時建置(或同時開 dev server)的品牌會互相
      // 覆蓋,CSS 可能用到別的品牌的設定,而且不會有任何錯誤訊息
      if (process.env[PARALLEL_ENV]) {
        throw new Error(
          `[vite-plugin-white-label] The tailwind option (Tailwind v3 preset sync) cannot be used when several brands run at the same time: ` +
            `every brand writes the same preset file. Build with --concurrency 1, and start one brand at a time with vite-brand dev.`,
        );
      }
      // 來源已不是 runtimeDir,這裡等待只是避免 shadow 失敗時仍寫出 preset
      await shadowReady();
      await sync();
    },

    // vite build --watch:每次重建前重新同步(shadow plugin 負責觸發重建)
    async buildStart() {
      if (this.meta.watchMode) await sync();
    },

    configureServer(server) {
      const ctx = getCtx();
      if (!ctx.tailwind) return;
      // 監看整個 brandsDir:繼承來源可能是任一品牌,且 extends 本身也會被改
      server.watcher.add(ctx.brandsDir);

      const base = normalizePath(ctx.brandsDir) + "/";
      server.watcher.on("all", (_evt, file) => {
        const p = normalizePath(file);
        if (!p.startsWith(base)) return;

        // 設定檔本身,或 config.jsonc(extends 換了就等於換了來源)
        const name = p.slice(p.lastIndexOf("/") + 1);
        if (
          name !== TW_CONFIG &&
          name !== "config.jsonc" &&
          name !== "config.json"
        ) {
          return;
        }

        void sync().catch((err) =>
          console.error("[vite-plugin-white-label]", err),
        );
      });
    },
  };
};
