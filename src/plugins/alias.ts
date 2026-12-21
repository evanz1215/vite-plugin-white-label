import type { Plugin } from "vite";
import path from "path";
import type { ResolvedBrandOptions } from "../types";
import { normalizePath } from "../options";

/** @brand 系列 alias(指向 shadow 合成目錄)+ 使用者自訂 alias */
export const brandAliases = (
  ctx: ResolvedBrandOptions,
): Record<string, string> => ({
  "@brand": ctx.runtimeDir,
  "@brand-components": path.join(ctx.runtimeDir, "components"),
  "@brand-router": path.join(ctx.runtimeDir, "extra-router"),
  "@brand-assets": path.join(ctx.runtimeDir, "assets"),
  ...ctx.aliases,
});

/** Tailwind 會處理的 CSS 模組:.css 檔,以及 SFC 的 <style> 區塊 */
const isCss = (id: string) =>
  /\.css(?:\?|$)/.test(id) || id.includes("&lang.css");

/**
 * `@source "<alias>"`、`@source "<alias>/sub"`、`@source not "<alias>"`。
 * 路徑一律是引號包住的字串;`@source inline(...)` 不是路徑,不會被比對到。
 */
const SOURCE_RE = /(@source\s+(?:not\s+)?)(["'])([^"']+)\2/g;

/**
 * 把 Tailwind v4 `@source` 裡的 alias 換成絕對路徑。
 *
 * Tailwind 自己解析 `@source`,不經過 Vite 的 alias:寫 `@source "@brand"` 不會報錯,
 * 只是什麼都掃不到,品牌檔案用到的 class 靜靜從 CSS 裡消失。少了這一步,使用者只能
 * 在 CSS 裡寫死 runtime 目錄的相對路徑(`@source "../.runtime/brand"`)。
 * `@import "@brand/tailwind.css"` 不必處理:Tailwind 的 Vite 外掛解析 @import 時
 * 會經過 Vite 的 alias。
 *
 * 只換絕對路徑的 alias:值是套件名的 alias(使用者自訂)交給 Tailwind 自己處理。
 */
export const rewriteSourceAliases = (
  code: string,
  aliases: Record<string, string>,
): string | undefined => {
  if (!code.includes("@source")) return;
  // 長的在前:@brand-components 不能被 @brand 先比對走
  const keys = Object.keys(aliases)
    .filter((key) => path.isAbsolute(aliases[key]))
    .sort((a, b) => b.length - a.length);

  let changed = false;
  const out = code.replace(
    SOURCE_RE,
    (match, head: string, quote: string, spec: string) => {
      const key = keys.find((k) => spec === k || spec.startsWith(`${k}/`));
      if (!key) return match;
      changed = true;
      const target = normalizePath(
        path.join(aliases[key], spec.slice(key.length)),
      );
      return `${head}${quote}${target}${quote}`;
    },
  );
  return changed ? out : undefined;
};

/** `@source` 與 `@import` 後面引號包住的路徑 */
const CSS_PATH_RE = /@(source|import)\s+(?:not\s+)?(["'])([^"']+)\2/g;

const isInside = (base: string, target: string) => {
  const rel = path.relative(base, target);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
};

/**
 * 找出 CSS 裡用路徑直接指進合成目錄、卻不在當前品牌目錄裡的 `@source` / `@import`
 * (舊版的寫法:`@source "../.runtime/brand"`),回傳第一個這樣的語句。
 *
 * 合成目錄改成每個品牌一個之後,舊路徑不再存在。`@import` 會直接失敗,但訊息只有
 * 「找不到檔案」;`@source` 則不會報錯,只是品牌的 class 靜靜從 CSS 裡消失 ——
 * 所以要主動擋下來,告訴使用者改寫成 alias。
 */
export const findRuntimePath = (
  code: string,
  file: string,
  ctx: Pick<ResolvedBrandOptions, "runtimeRoot" | "brandRuntimeDir">,
): string | undefined => {
  if (!code.includes("@source") && !code.includes("@import")) return;
  for (const [statement, , , spec] of code.matchAll(CSS_PATH_RE)) {
    if (!spec.startsWith(".") && !path.isAbsolute(spec)) continue;
    const target = path.resolve(path.dirname(file), spec);
    if (
      isInside(ctx.runtimeRoot, target) &&
      !isInside(ctx.brandRuntimeDir, target)
    ) {
      return statement;
    }
  }
};

/**
 * 注入 @brand 系列 alias + 使用者自訂 alias,並讓 Tailwind 的 `@source` 也能用這些 alias。
 * 移植自 .xgi/core/vite/plugins/xgi-plugin-alias。
 * 原版的專案私有 alias(@views、@stores…)不進套件,由使用者以 options.aliases 傳入。
 */
export const aliasPlugin = (getCtx: () => ResolvedBrandOptions): Plugin => ({
  name: "vite-plugin-white-label:alias",
  enforce: "pre",
  config() {
    return { resolve: { alias: brandAliases(getCtx()) } };
  },
  transform: {
    // Tailwind 的 transform 也是 enforce: "pre",plugin 之間依設定檔裡的先後執行。
    // hook 自己的 order: "pre" 才能保證排在它前面,不管使用者把兩個 plugin 怎麼排
    order: "pre",
    handler(code, id) {
      if (!isCss(id)) return;
      const ctx = getCtx();
      const file = id.replace(/[?#].*$/, "");
      const stale = findRuntimePath(code, file, ctx);
      if (stale) {
        const at = stale.startsWith("@source") ? "@source" : "@import";
        this.error(
          `[vite-plugin-white-label] ${file} refers to the runtime directory by path: ${stale}\n` +
            `Each brand now has its own runtime directory, so that path no longer holds the active brand. ` +
            `Use the alias instead: ${at === "@source" ? '@source "@brand";' : '@import "@brand/<file>";'} ` +
            `(vite-brand migrate rewrites these for you).`,
        );
      }
      const out = rewriteSourceAliases(code, brandAliases(ctx));
      // 只改了路徑字串,行數不變:不產生 sourcemap
      return out === undefined ? undefined : { code: out, map: null };
    },
  },
});
