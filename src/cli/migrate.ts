/**
 * `vite-brand migrate`:把為「單一合成目錄」(舊版的 .runtime/brand)寫的專案,
 * 改成每個品牌一個合成目錄的寫法。
 *
 * 能確定的才自動改:CSS 的 @import / @source 與 JS 的 import,只要路徑解析後落在
 * 舊的合成目錄裡,就換成 @brand alias —— alias 永遠指向當前品牌,不必知道目錄在哪。
 * 其餘提到舊路徑的地方(vite.config 的選項、.gitignore、tsconfig 的 paths…)只列出來:
 * 那些要改成什麼,得由人判斷。
 */
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { normalizePath } from "../options";
import { MARKER } from "../plugins/shadow";

/** 會被改寫的檔案:樣式、SFC、JS/TS */
const REWRITE_EXT = new Set([
  ".css",
  ".pcss",
  ".postcss",
  ".scss",
  ".sass",
  ".less",
  ".styl",
  ".vue",
  ".svelte",
  ".astro",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
]);

/** 只檢查、不改寫的檔案 */
const REPORT_EXT = new Set([".json", ".jsonc", ".json5", ".html", ".yml"]);
const REPORT_NAMES = new Set([".gitignore", ".dockerignore", ".eslintignore"]);

/**
 * 路徑一定在引號裡,前面是這幾種語法之一:
 * - CSS:`@import "…"`、`@import url("…")`、`@source "…"`、`@source not "…"`
 * - JS:`from "…"`、`import "…"`、`import("…")`、`require("…")`
 */
const SPEC_RE =
  /(@import\s+url\(\s*|@(?:import|source)\s+(?:not\s+)?|\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'])([^"'\n]+)\2/g;

export interface MigrateResult {
  /** 改寫過的檔案(相對於專案根目錄)與改了幾處 */
  rewritten: { file: string; count: number }[];
  /** 仍然提到舊路徑或舊選項、需要人工處理的地方 */
  manual: { file: string; line: number; text: string }[];
  /** 舊版留下、可以刪除的合成目錄(相對於專案根目錄) */
  removed: string[];
}

const isInside = (base: string, target: string) => {
  const rel = path.relative(base, target);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
};

/** 專案裡要看的檔案:略過 node_modules、輸出目錄與所有 . 開頭的目錄(.git、.runtime、.nuxt…) */
const walk = async (
  dir: string,
  skip: Set<string>,
  out: string[] = [],
): Promise<string[]> => {
  // 排序:readdir 的順序依檔案系統而定,回報的順序要固定
  const entries = await fs.readdir(dir, { withFileTypes: true });
  entries.sort((x, y) => (x.name < y.name ? -1 : 1));
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name.startsWith(".") || skip.has(abs)) continue;
      await walk(abs, skip, out);
    } else if (e.isFile()) {
      out.push(abs);
    }
  }
  return out;
};

export const migrate = async (opts: {
  cwd: string;
  /** 舊的 runtimeDir(品牌檔案的合成目錄) */
  oldRuntimeDir: string;
  /** 建置輸出目錄,不掃描 */
  outDir: string;
  dryRun: boolean;
}): Promise<MigrateResult> => {
  const { cwd, dryRun } = opts;
  const oldDir = path.resolve(cwd, opts.oldRuntimeDir);
  // 舊路徑在文字裡的樣子(.runtime/brand):用來找出沒辦法自動改的地方
  const needle = normalizePath(path.relative(cwd, oldDir));
  const skip = new Set([
    path.join(cwd, "node_modules"),
    path.resolve(cwd, opts.outDir),
  ]);

  const result: MigrateResult = { rewritten: [], manual: [], removed: [] };

  for (const file of await walk(cwd, skip)) {
    const ext = path.extname(file);
    const name = path.basename(file);
    const canRewrite = REWRITE_EXT.has(ext);
    if (!canRewrite && !REPORT_EXT.has(ext) && !REPORT_NAMES.has(name)) {
      continue;
    }
    const before = await fs.readFile(file, "utf8");
    let count = 0;
    const after = canRewrite
      ? before.replace(
          SPEC_RE,
          (match, head: string, quote: string, spec: string) => {
            if (!spec.startsWith(".")) return match;
            const target = path.resolve(path.dirname(file), spec);
            if (!isInside(oldDir, target)) return match;
            count++;
            const rest = normalizePath(path.relative(oldDir, target));
            return `${head}${quote}@brand${rest ? `/${rest}` : ""}${quote}`;
          },
        )
      : before;

    const rel = normalizePath(path.relative(cwd, file));
    if (count > 0) {
      result.rewritten.push({ file: rel, count });
      if (!dryRun) await fs.writeFile(file, after);
    }

    const isConfig = /^(vite|vitest|nuxt|astro|svelte)\.config\./.test(name);
    after.split("\n").forEach((text, i) => {
      if (
        text.includes(needle) ||
        text.includes("publicRuntimeDir") ||
        (isConfig && /\bruntimeDir\s*:/.test(text))
      ) {
        result.manual.push({ file: rel, line: i + 1, text: text.trim() });
      }
    });
  }

  // 舊版的合成目錄是產生出來的(有 marker 才算),新版不會再用到
  for (const dir of [oldDir, path.join(path.dirname(oldDir), "public")]) {
    if (!existsSync(path.join(dir, MARKER))) continue;
    result.removed.push(normalizePath(path.relative(cwd, dir)));
    if (!dryRun) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }

  return result;
};
