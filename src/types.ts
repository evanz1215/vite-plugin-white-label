/**
 * public 目錄的來源(優先順序由左至右):
 * - "merge":品牌 → 繼承鏈上的品牌(由近到遠) → 專案的 public,逐檔合併
 * - "brand":品牌 → 繼承鏈上的品牌,略過專案的 public
 * - "replace":只用品牌自己的 public
 */
export type PublicMode = "merge" | "brand" | "replace";

export interface BrandOptions {
  /** 品牌目錄,相對於專案根目錄。預設 "./brands" */
  brandsDir?: string;
  /**
   * 合成目錄的根目錄,每個品牌在底下有自己的目錄:
   * `<runtimeDir>/<brand>/brand`(品牌檔案)與 `<runtimeDir>/<brand>/public`。
   * 預設 "./.runtime"
   */
  runtimeDir?: string;
  /** 讀取當前品牌的環境變數名。預設 "VITE_BRAND" */
  envKey?: string;
  /** 找不到環境變數時的預設品牌。預設 "default" */
  defaultBrand?: string;
  /**
   * shadow 忽略清單(檔名或路徑片段;結尾的 / 代表目錄,開頭的 / 代表只看品牌目錄最上層)。
   * 預設 [".DS_Store", "/public/"]
   */
  ignore?: string[];
  /** 所有品牌 public 目錄的預設來源,品牌的 config.jsonc 可以覆蓋。預設 "merge" */
  public?: PublicMode;
  /**
   * 合併後要排除的 public 檔案(glob,相對於 public 目錄,例如 "a.png"、"legacy/**")。
   * 品牌 config.jsonc 的 publicExclude 會加在這份清單之後。預設 []
   */
  publicExclude?: string[];
  /** Tailwind v3 品牌 preset 同步(v4 CSS-first 不需要,品牌 CSS 直接走 shadow)。預設 false */
  tailwind?: boolean | { presetPath?: string };
  /**
   * 額外注入的 resolve.alias(專案私有 alias 放這裡,套件只內建 @brand 系列)。
   * ./ 或 ../ 開頭的值以 Vite root 解析;套件名與絕對路徑原樣使用。
   */
  aliases?: Record<string, string>;
  /**
   * 是否注入全域常數 DEV(= mode === "development")。預設 true。
   * DEV 是很通用的識別字,且會蓋掉使用者自己的 define.DEV —— 有衝突時設 false。
   */
  defineDev?: boolean;
}

export interface ResolvedBrandOptions {
  brandsDir: string;
  /** 合成目錄的根目錄(runtimeDir 選項),底下每個品牌一個目錄 */
  runtimeRoot: string;
  /** 當前品牌的合成目錄 `<runtimeRoot>/<brand>`,所有權 marker 放在這一層 */
  brandRuntimeDir: string;
  /** 當前品牌的檔案 `<brandRuntimeDir>/brand`,@brand 系列 alias 指向這裡 */
  runtimeDir: string;
  /** Vite 實際使用的 public 目錄 `<brandRuntimeDir>/public` */
  publicRuntimeDir: string;
  brand: string;
  ignore: string[];
  public: PublicMode;
  publicExclude: string[];
  /** 專案自己的 public 目錄(使用者的 publicDir,預設 <root>/public);publicDir: false 時為 undefined */
  projectPublicDir: string | undefined;
  tailwind: false | { presetPath: string };
  aliases: Record<string, string>;
}

/** brands/<name>/config.jsonc */
export interface BrandConfig {
  /** 頁面標題,取代 index.html 中的 =VITE_TITLE=;沒有時沿用繼承鏈上最近一個有 title 的 */
  title?: string;
  /** 繼承的品牌名稱。那個品牌可以再繼承別的品牌,最多 MAX_EXTENDS_DEPTH 層 */
  extends?: string;
  /** 這個品牌 public 目錄的來源,覆蓋 plugin 的 public 選項。不繼承自 extends 品牌 */
  public?: PublicMode;
  /** 這個品牌額外排除的 public 檔案,加在 plugin 的 publicExclude 之後。不繼承自 extends 品牌 */
  publicExclude?: string[];
  [key: string]: unknown;
}
