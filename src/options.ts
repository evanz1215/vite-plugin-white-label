import path from "path";
import { existsSync, readFileSync, statSync } from "fs";
import json5 from "json5";
import type {
  ResolvedBrandOptions,
  BrandConfig,
  BrandOptions,
  PublicMode,
} from "./types";

/** 品牌的 public 目錄:只有品牌最上層那一個。views/public/ 之類是一般的品牌檔案 */
export const PUBLIC_IGNORE = "/public/";

export const DEFAULT_IGNORE = [".DS_Store", PUBLIC_IGNORE];

export const DEFAULT_ENV_KEY = "VITE_BRAND";

/**
 * vite-brand build 平行建置、vite-brand dev 同時開幾個品牌時,設在子行程上的環境變數。plugin 以此判斷自己是不是
 * 跟別的品牌同時在跑:擋下還共用同一份檔案的功能(見 tailwind plugin),dev 時把快取目錄分開。
 */
export const PARALLEL_ENV = "VITE_PLUGIN_WHITE_LABEL_PARALLEL";

export const PUBLIC_MODES: readonly PublicMode[] = [
  "merge",
  "brand",
  "replace",
];

/** 設定值來自使用者手寫的 vite.config 或 config.jsonc,打錯字要明確報錯而不是靜默忽略 */
const checkPublicOptions = (where: string, mode: unknown, exclude: unknown) => {
  if (mode !== undefined && !PUBLIC_MODES.includes(mode as PublicMode)) {
    throw new Error(
      `public in ${where} must be one of ${PUBLIC_MODES.map((m) => `"${m}"`).join(", ")}, got ${JSON.stringify(mode)}`,
    );
  }
  if (
    exclude !== undefined &&
    !(Array.isArray(exclude) && exclude.every((e) => typeof e === "string"))
  ) {
    throw new Error(`publicExclude in ${where} must be an array of strings`);
  }
};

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
  /** 使用者的 Vite publicDir 設定(未解析) */
  publicDir?: string | false,
): ResolvedBrandOptions => {
  const envKey = options.envKey ?? DEFAULT_ENV_KEY;
  // 變數有寫但沒填值(.env 裡的 `VITE_BRAND=`)。不退回 defaultBrand:
  // CI 變數漏設時,默默建置出別的品牌比報錯更糟
  if (env[envKey]?.trim() === "") {
    throw new Error(
      `[vite-plugin-white-label] ${envKey} is set but empty. ` +
        `Set it to a brand name (${envKey}=<brand>), or remove it to use the default brand. ` +
        `Check the .env files and the environment variables of the shell or CI.`,
    );
  }
  // brand 來自 env 檔或使用者設定,是 path.join 的直接輸入 → 邊界驗證
  const brand = assertBrandName(
    env[envKey] ?? options.defaultBrand ?? "default",
  );
  checkPublicOptions(
    "the whiteLabel options",
    options.public,
    options.publicExclude,
  );

  // 舊版的選項:public 合成目錄現在固定在品牌的合成目錄底下
  if ("publicRuntimeDir" in options) {
    throw new Error(
      `[vite-plugin-white-label] The publicRuntimeDir option was removed: the public directory is now composed in <runtimeDir>/<brand>/public. ` +
        `Remove the option (see "Migrating to per-brand runtime directories" in the README).`,
    );
  }
  const runtimeRoot = path.resolve(root, options.runtimeDir ?? "./.runtime");
  const brandRuntimeDir = path.join(runtimeRoot, brand);
  // 與 Vite 相同:false 或空字串代表不用 public 目錄,相對路徑以 root 解析
  const projectPublicDir =
    publicDir === false || publicDir === ""
      ? undefined
      : path.resolve(root, publicDir ?? "public");

  // 合成目錄在專案 public 裡面的話(publicDir: "."),合併時會把自己也讀進來
  if (projectPublicDir && relInOrSame(projectPublicDir, runtimeRoot)) {
    throw new Error(
      `[vite-plugin-white-label] runtimeDir (${runtimeRoot}) is inside the public directory (${projectPublicDir}). ` +
        `Point publicDir at a dedicated directory, or move runtimeDir outside it.`,
    );
  }

  return {
    brandsDir: path.resolve(root, options.brandsDir ?? "./brands"),
    runtimeRoot,
    brandRuntimeDir,
    runtimeDir: path.join(brandRuntimeDir, "brand"),
    publicRuntimeDir: path.join(brandRuntimeDir, "public"),
    brand,
    ignore: options.ignore ?? DEFAULT_IGNORE,
    public: options.public ?? "merge",
    publicExclude: options.publicExclude ?? [],
    // 指向合成目錄本身的話(框架把上一次解析的設定帶進來)不能再當來源,否則會自己合併自己
    projectPublicDir:
      projectPublicDir && relInOrSame(runtimeRoot, projectPublicDir)
        ? undefined
        : projectPublicDir,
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

/** target 是 base 本身或在 base 之下 */
const relInOrSame = (base: string, target: string) => {
  const rel = path.relative(base, target);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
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
      checkPublicOptions(`brand ${brand}`, config.public, config.publicExclude);
      return config;
    }
  }
  return {};
};

/** extends 最多幾層。設定寫壞(例如每個品牌都指向下一個)時給出明確的錯誤,而不是一路讀下去 */
export const MAX_EXTENDS_DEPTH = 10;

export interface BrandLink {
  name: string;
  config: BrandConfig;
}

/**
 * 品牌的繼承鏈,由近到遠:[品牌自己, extends, extends 的 extends, ...]。
 * 檔案、public、title、config 的繼承都照這個順序,越前面的優先。
 *
 * 鏈有問題時(循環、指向不存在的品牌、超過 MAX_EXTENDS_DEPTH):
 * - strict(預設)丟錯,用在啟動與 CLI,要使用者修好設定
 * - 非 strict 回傳到出問題之前為止的鏈,用在 dev 期間:config.jsonc 改到一半是壞的,
 *   每個檔案事件都丟錯沒有幫助
 *
 * @param own 已經讀好的品牌 config,省一次讀檔
 */
export const readBrandChain = (
  brandsDir: string,
  brand: string,
  own: BrandConfig = readBrandConfig(brandsDir, brand),
  strict = true,
): BrandLink[] => {
  const chain: BrandLink[] = [{ name: brand, config: own }];
  for (;;) {
    const last = chain[chain.length - 1];
    const parent = last.config.extends;
    if (!parent) return chain;

    const names = chain.map((link) => link.name);
    let problem: string | undefined;
    if (names.includes(parent)) {
      problem = `Brand "${brand}" has a circular extends: ${[...names, parent].join(" → ")}`;
    } else if (
      !statSync(path.join(brandsDir, parent), {
        throwIfNoEntry: false,
      })?.isDirectory()
    ) {
      problem = `Brand "${last.name}" extends "${parent}", which does not exist`;
    } else if (chain.length > MAX_EXTENDS_DEPTH) {
      problem = `Brand "${brand}" extends more than ${MAX_EXTENDS_DEPTH} levels deep: ${[...names, parent].join(" → ")}`;
    }
    if (problem) {
      if (strict) throw new Error(`[vite-plugin-white-label] ${problem}`);
      return chain;
    }
    chain.push({ name: parent, config: readBrandConfig(brandsDir, parent) });
  }
};

/**
 * 品牌的頁面標題:自己沒有 title 時沿用繼承鏈上最近一個有 title 的品牌,
 * 與檔案的繼承規則一致。
 */
export const resolveTitle = (
  brandsDir: string,
  brand: string,
  config: BrandConfig,
): string | undefined =>
  readBrandChain(brandsDir, brand, config, false).find(
    (link) => link.config.title !== undefined,
  )?.config.title;

/**
 * 品牌合併後的設定:繼承鏈上越遠的品牌欄位在越下面、自己的欄位在最上面,淺合併
 * (巢狀物件整個取代,與檔案「整個覆蓋」的繼承方式一致)。extends 只屬於各自的
 * config,不進合併結果。合併結果的 title 與 resolveTitle 一致。
 *
 * @returns extends 是直接繼承的品牌;chain 是整條鏈的品牌名(含自己,由近到遠)
 */
export const resolveBrandConfig = (
  brandsDir: string,
  brand: string,
): {
  extends: string | undefined;
  chain: string[];
  config: Omit<BrandConfig, "extends">;
} => {
  const chain = readBrandChain(brandsDir, brand, undefined, false);
  const merged: BrandConfig = Object.assign(
    {},
    ...[...chain].reverse().map((link) => link.config),
  );
  delete merged.extends;
  return {
    extends: chain[0].config.extends,
    chain: chain.map((link) => link.name),
    config: merged,
  };
};

/** 統一使用 posix 分隔符,修掉 Windows 上 watcher 回傳 `\` 造成 replace 失效的問題 */
export const normalizePath = (p: string) => p.replaceAll("\\", "/");

/**
 * ignore 比對必須以「相對於品牌目錄」的路徑為基準。
 * 早期版本拿絕對路徑做 includes,專案只要放在含 public/ 的路徑下
 * (/var/www/public/app),整個品牌就會被靜默過濾成空 shadow。
 *
 * - 尾端帶 / 的項目視為目錄,匹配目錄本身與其下所有內容
 * - 開頭帶 / 的項目只匹配品牌目錄的最上層(與 .gitignore 相同)
 * - 其餘視為檔名,做完整片段比對(不會誤傷 my.DS_Store_backup)
 */
export const isIgnored = (ignore: string[], rel: string): boolean => {
  const p = normalizePath(rel);
  return ignore.some((item) => {
    if (item.startsWith("/")) {
      const top = item.slice(1).replace(/\/$/, "");
      return p === top || p.startsWith(`${top}/`);
    }
    if (item.endsWith("/")) {
      const dir = item.slice(0, -1);
      return p === dir || p.startsWith(item) || p.includes(`/${item}`);
    }
    return p === item || p.endsWith(`/${item}`);
  });
};
