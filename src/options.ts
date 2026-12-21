import path from "path";
import { existsSync, readFileSync } from "fs";
import json5 from "json5";
import type { ResolvedBrandOptions, BrandConfig, BrandOptions } from "./types";

export const DEFAULT_IGNORE = [".DS_Store", "public/"];

export const DEFAULT_ENV_KEY = "VITE_BRAND";

/**
 * 品牌名只允許小寫英數與 -,不得含路徑分隔符、`..` 或磁碟代號。
 * 品牌名會直接進入 path.join(brandsDir, brand),不擋就等於開放路徑穿越
 * (`build ../src` 曾可讓 emptyOutDir 清空專案的 src)。
 */
const BRAND_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * 目錄名是否可能是品牌。品牌目錄若同時是一個 package(monorepo 共用品牌),
 * 底下會有 node_modules 等目錄,名稱不合法的一律不視為品牌。
 */
export const isBrandName = (name: string) => BRAND_NAME_RE.test(name);

export const assertBrandName = (name: string): string => {
  if (!BRAND_NAME_RE.test(name)) {
    throw new Error(
      `Invalid brand name: ${name} (lowercase letters, digits and - only, starting with a letter or digit)`,
    );
  }
  return name;
};

/** 確認 target 解析後仍在 base 之下(base 自身視為在內),否則丟錯 */
export const assertInside = (base: string, target: string): string => {
  const rel = path.relative(base, target);
  if (rel && (rel.startsWith("..") || path.isAbsolute(rel))) {
    throw new Error(`Path escapes its base: ${target} is not inside ${base}`);
  }
  return target;
};

export const resolveOptions = (
  options: BrandOptions,
  env: Record<string, string | undefined>,
  root: string,
): ResolvedBrandOptions => {
  const envKey = options.envKey ?? DEFAULT_ENV_KEY;
  // brand 來自 env 檔或使用者設定,是 path.join 的直接輸入 → 邊界驗證
  const brand = assertBrandName(
    env[envKey] ?? options.defaultBrand ?? "default",
  );

  return {
    brandsDir: path.resolve(root, options.brandsDir ?? "./brands"),
    runtimeDir: path.resolve(root, options.runtimeDir ?? "./.runtime/brand"),
    brand,
    ignore: options.ignore ?? DEFAULT_IGNORE,
    tailwind: options.tailwind
      ? {
          presetPath: path.resolve(
            root,
            (typeof options.tailwind === "object" &&
              options.tailwind.presetPath) ||
              "./.brand-env/tailwind.preset.ts",
          ),
        }
      : false,
    aliases: resolveAliases(options.aliases ?? {}, root),
  };
};

/**
 * 相對路徑(./、../ 開頭)以 Vite root 解析成絕對路徑;其餘(套件名、絕對路徑)原樣保留。
 * Vite 不會解析 alias 的相對替換值:"./src/stores" 會被當成相對於「引用端檔案」,
 * 建置直接失敗。
 */
const resolveAliases = (
  aliases: Record<string, string>,
  root: string,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(aliases).map(([find, replacement]) => [
      find,
      /^\.\.?(?:[\\/]|$)/.test(replacement)
        ? path.resolve(root, replacement)
        : replacement,
    ]),
  );

/**
 * 讀取 brands/<brand>/config.jsonc(或 config.json),不存在則回傳 {}。
 *
 * extends 也會成為 path.join(brandsDir, extends) 的輸入,和品牌名走同一道驗證 ——
 * 讀取是所有使用點的共同入口,擋在這裡就不必每個呼叫端各補一次。
 */
export const readBrandConfig = (
  brandsDir: string,
  brand: string,
): BrandConfig => {
  for (const file of ["config.jsonc", "config.json"]) {
    const p = path.join(brandsDir, brand, file);
    if (existsSync(p)) {
      let config: BrandConfig;
      try {
        config = json5.parse(readFileSync(p, "utf8"));
      } catch (err) {
        throw new Error(
          `Invalid ${file} in brand ${brand}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (
        typeof config !== "object" ||
        config === null ||
        Array.isArray(config)
      ) {
        throw new Error(`${file} in brand ${brand} must hold an object`);
      }
      if (config.extends !== undefined) {
        if (typeof config.extends !== "string") {
          throw new Error(`extends in brand ${brand} must be a string`);
        }
        assertBrandName(config.extends);
      }
      // title 會流進 transformIndexHtml 的字串處理,非字串會等到那裡才炸
      if (config.title !== undefined && typeof config.title !== "string") {
        throw new Error(`title in brand ${brand} must be a string`);
      }
      return config;
    }
  }
  return {};
};

/**
 * 品牌的頁面標題:自己沒有 title 時沿用 extends 品牌的 title,與檔案的繼承規則一致。
 * 只往上一層(extends 本身不遞迴解析)。
 */
export const resolveTitle = (
  brandsDir: string,
  config: BrandConfig,
): string | undefined =>
  config.title ??
  (config.extends
    ? readBrandConfig(brandsDir, config.extends).title
    : undefined);

/**
 * 品牌合併後的設定:extends 品牌的欄位在下、自己的欄位在上,淺合併(巢狀物件整個取代,
 * 與檔案「整個覆蓋」的繼承方式一致)。extends 只屬於各自的 config,不進合併結果。
 * 只往上一層,和 resolveTitle 相同 —— 合併結果的 title 與 resolveTitle 一致。
 */
export const resolveBrandConfig = (
  brandsDir: string,
  brand: string,
): { extends: string | undefined; config: Omit<BrandConfig, "extends"> } => {
  const { extends: parent, ...own } = readBrandConfig(brandsDir, brand);
  if (!parent) return { extends: undefined, config: own };
  const { extends: _upper, ...inherited } = readBrandConfig(brandsDir, parent);
  return { extends: parent, config: { ...inherited, ...own } };
};

/** 統一使用 posix 分隔符,修掉 Windows 上 watcher 回傳 `\` 造成 replace 失效的問題 */
export const normalizePath = (p: string) => p.replaceAll("\\", "/");

/**
 * ignore 比對必須以「相對於品牌目錄」的路徑為基準。
 * 早期版本拿絕對路徑做 includes,專案只要放在含 public/ 的路徑下
 * (/var/www/public/app),整個品牌就會被靜默過濾成空 shadow。
 *
 * - 尾端帶 / 的項目視為目錄,匹配目錄本身與其下所有內容
 * - 其餘視為檔名,做完整片段比對(不會誤傷 my.DS_Store_backup)
 */
export const isIgnored = (ignore: string[], rel: string): boolean => {
  const p = normalizePath(rel);
  return ignore.some((item) => {
    if (item.endsWith("/")) {
      const dir = item.slice(0, -1);
      return p === dir || p.startsWith(item) || p.includes(`/${item}`);
    }
    return p === item || p.endsWith(`/${item}`);
  });
};
