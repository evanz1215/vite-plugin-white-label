/**
 * CLI 核心邏輯(無互動,可單元測試)。
 * 移植自 .xgi/core/cli/theme/{switch,create,isolate}。
 */
import fs from "fs/promises";
import { existsSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import {
  assertBrandName,
  DEFAULT_IGNORE,
  isBrandName,
  isIgnored,
  MAX_EXTENDS_DEPTH,
  normalizePath,
  PUBLIC_IGNORE,
  readBrandChain,
  readBrandConfig,
} from "../options";
import type { BrandConfig } from "../types";
import { readTsconfigPaths } from "./tsconfig";

export interface CliContext {
  /** brands 目錄(絕對路徑) */
  brandsDir: string;
  envFile: string;
  envKey: string;
}

export interface BrandIssue {
  brand: string;
  level: "error" | "warning";
  message: string;
}

/**
 * 檢查所有品牌的設定,回傳問題清單(不丟錯,讓呼叫端一次列出全部)。
 * 逐一讀取而不經過 listBrands:那裡任何一個品牌的 config 壞掉就整個丟錯。
 */
export const checkBrands = async (
  ctx: CliContext,
  activeBrand?: string,
): Promise<BrandIssue[]> => {
  if (!existsSync(ctx.brandsDir)) {
    throw new Error(`Brands directory not found: ${ctx.brandsDir}`);
  }
  const issues: BrandIssue[] = [];
  const add = (brand: string, level: BrandIssue["level"], message: string) =>
    issues.push({ brand, level, message });

  const entries = (await fs.readdir(ctx.brandsDir, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const names = new Set(
    entries.filter((e) => isBrandName(e.name)).map((e) => e.name),
  );

  const configs = new Map<string, BrandConfig>();
  for (const { name } of entries) {
    if (!isBrandName(name)) {
      // node_modules、.cache 這類目錄本來就不是品牌(monorepo 的共用品牌 package)
      if (!name.startsWith(".") && name !== "node_modules") {
        add(
          name,
          "warning",
          "Not a valid brand name (lowercase letters, digits and - only), so it is ignored",
        );
      }
      continue;
    }
    const dir = path.join(ctx.brandsDir, name);
    if (
      existsSync(path.join(dir, "config.jsonc")) &&
      existsSync(path.join(dir, "config.json"))
    ) {
      add(
        name,
        "warning",
        "Has both config.jsonc and config.json; config.json is ignored",
      );
    }
    try {
      configs.set(name, readBrandConfig(ctx.brandsDir, name));
    } catch (err) {
      add(name, "error", err instanceof Error ? err.message : String(err));
    }
  }

  for (const [name, config] of configs) {
    const parent = config.extends;
    if (!parent) continue;
    if (parent === name) {
      add(name, "error", "extends itself");
    } else if (!names.has(parent)) {
      add(name, "error", `extends "${parent}", which does not exist`);
    } else {
      // 沿著鏈往上走。上層的 config 讀不到(語法錯誤,上面已經回報)就停在那裡
      const seen = [name];
      let next: string | undefined = parent;
      while (next && names.has(next)) {
        if (seen.includes(next)) {
          add(
            name,
            "error",
            `has a circular extends: ${[...seen, next].join(" → ")}`,
          );
          break;
        }
        seen.push(next);
        if (seen.length > MAX_EXTENDS_DEPTH + 1) {
          add(
            name,
            "error",
            `extends more than ${MAX_EXTENDS_DEPTH} levels deep: ${seen.join(" → ")}`,
          );
          break;
        }
        next = configs.get(next)?.extends;
      }
    }
  }

  if (activeBrand !== undefined && !names.has(activeBrand)) {
    add(
      activeBrand,
      "error",
      `Is the active brand (${ctx.envKey} in ${path.basename(ctx.envFile)}) but does not exist`,
    );
  }

  return issues;
};

/**
 * 所有品牌。config 讀不到的品牌也列出來,錯誤放在 error:一個品牌壞掉不該擋住對其他
 * 品牌的操作。要用到那個品牌時,各指令會自己再讀一次並丟出錯誤。
 */
export const listBrands = async (brandsDir: string) => {
  if (!existsSync(brandsDir)) return [];
  const entries = await fs.readdir(brandsDir, { withFileTypes: true });
  // readdir 的順序依檔案系統而定(ext4 是雜湊順序),選單編號要穩定就得排序
  return entries
    .filter((e) => e.isDirectory() && isBrandName(e.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((e) => {
      let config: BrandConfig = {};
      /** 繼承鏈上的品牌名,由近到遠,不含自己。鏈有問題時到出問題之前為止(check 會回報) */
      let inherits: string[] = [];
      let error: string | undefined;
      try {
        config = readBrandConfig(brandsDir, e.name);
        inherits = readBrandChain(brandsDir, e.name, config, false)
          .slice(1)
          .map((link) => link.name);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      return { name: e.name, config, inherits, error };
    });
};

/**
 * 行首註解偵測。只看行首是刻意的:行尾註解要正確判斷得先剖析字串字面量
 * (避免把 "https://..." 誤判成註解),為了一句警告不值得。
 */
const hasJsoncComment = (src: string) =>
  src.split("\n").some((row) => {
    const t = row.trimStart();
    return t.startsWith("//") || t.startsWith("/*");
  });

/**
 * 寫回 config.jsonc。回傳原檔是否帶有註解 —— JSON.stringify 寫不回註解,
 * 呼叫端要據此提醒使用者。
 */
const writeBrandConfig = (
  brandsDir: string,
  brand: string,
  config: BrandConfig,
): boolean => {
  const file = path.join(brandsDir, brand, "config.jsonc");
  const commentsLost =
    existsSync(file) && hasJsoncComment(readFileSync(file, "utf8"));

  writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
  return commentsLost;
};

/** 複製 srcDir 下的檔案到 destDir;overwrite=false 時已存在的檔案跳過 */
/**
 * 複製品牌檔案。public 也會被合併,所以一起複製;只有 withPublic 為 false 時略過
 * (品牌的 public 設成 "replace",本來就用不到 extends 品牌的 public)。
 */
const copyBrandFiles = (
  srcDir: string,
  destDir: string,
  overwrite: boolean,
  withPublic = true,
) => {
  const ignore = withPublic
    ? DEFAULT_IGNORE.filter((item) => item !== PUBLIC_IGNORE)
    : DEFAULT_IGNORE;
  return fs.cp(srcDir, destDir, {
    recursive: true,
    // 複製出來的品牌要能獨立存在:連結換成它指的內容
    dereference: true,
    force: overwrite,
    errorOnExist: false,
    // 比對基準是相對於來源品牌目錄的路徑,srcDir 自身(rel === "")一律放行
    filter: (src) => {
      const rel = path.relative(srcDir, src);
      return rel === "" || !isIgnored(ignore, rel);
    },
  });
};

/**
 * switch:就地替換 env 檔中品牌變數所在的那一行,其餘位元組完全不動。
 *
 * 不可用 parseEnv 再整份寫回 —— 那會丟掉註解、空行與 key 順序,且未加引號的
 * 值會在 # 處被當成註解截斷(https://a.com/#hash 會變成 https://a.com/)。
 */
export const switchBrand = (ctx: CliContext, brand: string) => {
  assertBrandName(brand); // 寫進 env 的值之後會成為 path.join 的輸入

  const line = ctx.envKey + "=" + brand;
  const src = existsSync(ctx.envFile) ? readFileSync(ctx.envFile, "utf8") : "";

  // 同一個 key 有好幾行時全部改:dotenv 以最後一行為準,只改第一行等於沒切換
  const key = ctx.envKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const row = new RegExp(
    `^[ \\t]*(export[ \\t]+)?${key}[ \\t]*=.*?(\\r?)$`,
    "gm",
  );
  let found = false;
  const next = src.replace(row, (_, exported = "", cr = "") => {
    found = true;
    return `${exported}${line}${cr}`;
  });
  if (found) {
    writeFileSync(ctx.envFile, next);
    return;
  }
  // 沒有這個 key:附加到結尾,原內容一字不動
  const tail = src === "" || src.endsWith("\n") ? "" : "\n";
  writeFileSync(ctx.envFile, src + tail + line + "\n");
};

/**
 * 把品牌變成不靠繼承也一樣的內容:鏈上每個品牌的檔案由近到遠補進 target(已有的不覆蓋),
 * 回傳合併後的 config(不含 extends)。
 *
 * config 也要合併:title 與自訂欄位都會沿著鏈繼承,只留自己的那一份的話,
 * 拿掉 extends 之後這些值就不見了。public 與 publicExclude 不繼承,只留品牌自己的。
 */
const flattenInto = async (
  brandsDir: string,
  brand: string,
  target: string,
): Promise<BrandConfig> => {
  const [own, ...inherited] = readBrandChain(brandsDir, brand);
  for (const link of inherited) {
    await copyBrandFiles(
      path.join(brandsDir, link.name),
      target,
      false,
      own.config.public !== "replace",
    );
  }
  const merged: BrandConfig = Object.assign(
    {},
    ...inherited
      .reverse()
      .map(({ config: { public: _p, publicExclude: _e, ...rest } }) => rest),
    own.config,
  );
  delete merged.extends;
  return merged;
};

/**
 * create:建立新品牌。
 * - 繼承模式(預設):只建 config.jsonc { title, extends: from } 的薄品牌,差異檔之後再加。
 *   from 本身有 extends 也一樣,新品牌就是繼承鏈上多的一層
 * - isolate 模式:完整複製 from 品牌(含它整條繼承鏈補進來的檔案),不設 extends
 *
 * @param title 新品牌的頁面標題,預設為品牌名稱
 * @returns extends 為新品牌繼承的品牌(isolate 時為 undefined)
 */
export const createBrand = async (
  ctx: CliContext,
  name: string,
  from: string,
  isolate: boolean,
  title: string = name,
) => {
  assertBrandName(name);
  assertBrandName(from);

  const target = path.join(ctx.brandsDir, name);
  if (existsSync(target)) {
    throw new Error(`Brand already exists: ${name}`);
  }
  if (!existsSync(path.join(ctx.brandsDir, from))) {
    throw new Error(`Source brand does not exist: ${from}`);
  }

  if (!isolate) {
    await fs.mkdir(target, { recursive: true });
    writeBrandConfig(ctx.brandsDir, name, { title, extends: from });
    // 全新檔案,沒有註解可失
    return { commentsLost: false, extends: from as string | undefined };
  }

  // 先確認來源的繼承鏈沒問題,再動檔案系統
  readBrandChain(ctx.brandsDir, from);
  await fs.mkdir(target, { recursive: true });
  await copyBrandFiles(path.join(ctx.brandsDir, from), target, true);
  const config = await flattenInto(ctx.brandsDir, from, target);
  return {
    commentsLost: writeBrandConfig(ctx.brandsDir, name, { ...config, title }),
    extends: undefined as string | undefined,
  };
};

/**
 * 絕對路徑 → tsconfig 裡相對於 from 的寫法。
 * 跨磁碟時 path.relative 回傳的仍是絕對路徑,原樣使用。
 */
const tsconfigPath = (from: string, to: string) => {
  const rel = normalizePath(path.relative(from, to));
  return path.isAbsolute(rel) ? rel : `./${rel}`;
};

/**
 * create 的附帶步驟:替新品牌產生型別檢查用的 tsconfig.brand-<name>.json。
 *
 * tsc 不經過 Vite,看不到 shadow 的組合結果:專案若把 @brand 系列 alias 的 paths
 * 直接指向某個品牌目錄,型別檢查就永遠只看那個品牌。paths 的多重 fallback 與
 * extends 同義(品牌有就用品牌的,沒有才沿著繼承鏈往上退),每個品牌一份 tsconfig 即可各自檢查。
 * 繼承鏈是產生當下的:之後鏈上某個品牌改了 extends,這份檔案不會跟著變。
 *
 * 只在需要時產生,以下情況回傳 undefined 且不寫任何檔案:
 * - 專案沒有 tsconfig(JS 專案),或 tsconfig 讀不到、語法錯誤
 * - paths 沒有任何項目指向品牌目錄(例如指向 runtimeDir 的專案)
 * - tsconfig.brand-<name>.json 已存在
 *
 * @param from 繼承來源;isolate 模式不繼承,不傳
 */
export const writeBrandTsconfig = async (
  cwd: string,
  brandsDir: string,
  name: string,
  from?: string,
) => {
  const base = ["tsconfig.app.json", "tsconfig.json"].find((f) =>
    existsSync(path.join(cwd, f)),
  );
  const file = `tsconfig.brand-${name}.json`;
  if (!base || existsSync(path.join(cwd, file))) return;

  // paths 可能定義在 extends 鏈上的任何一個檔案(monorepo 共用的 tsconfig.base.json、
  // 套件提供的設定),要照 TypeScript 的規則合併後才可靠。自己解析而不呼叫 TS 的 API:
  // TypeScript 7 起 typescript 套件不再提供 JS API
  const options = readTsconfigPaths(path.join(cwd, base));
  if (!options?.paths) return;

  // paths 的基準目錄:有 baseUrl 用 baseUrl,否則是「定義 paths 的那個設定檔」所在目錄
  const pathsRoot = options.baseUrl ?? options.pathsBasePath ?? cwd;
  // 產生的檔案放在 cwd:baseUrl 會被繼承下來,沒有 baseUrl 時基準就變成 cwd
  const outRoot = options.baseUrl ?? cwd;

  /** 絕對路徑指向 brands/<既有品牌>/<tail> 時回傳 tail,否則 undefined */
  const brandTail = (abs: string) => {
    const [brand, ...tail] = path.relative(brandsDir, abs).split(path.sep);
    return brand && brand !== ".." && existsSync(path.join(brandsDir, brand))
      ? tail.join("/")
      : undefined;
  };

  // from 與它自己的繼承鏈,由近到遠
  const inherited = from
    ? readBrandChain(brandsDir, from, undefined, false).map((l) => l.name)
    : [];

  let needed = false;
  // extends 會整個取代 paths 而非合併,非品牌的項目也要帶過來;基準目錄可能已經
  // 不同,所以每個 target 都重算相對路徑,不能照抄
  const paths = Object.fromEntries(
    Object.entries(options.paths).map(([alias, targets]) => {
      const abs = targets.map((t) => path.resolve(pathsRoot, t));
      const tail = abs.map(brandTail).find((t) => t !== undefined);
      if (tail === undefined) {
        return [alias, abs.map((t) => tsconfigPath(outRoot, t))];
      }

      needed = true;
      return [
        alias,
        [
          ...[name, ...inherited].map((brand) =>
            path.join(brandsDir, brand, tail),
          ),
          ...abs.filter((t) => brandTail(t) === undefined),
        ].map((t) => tsconfigPath(outRoot, t)),
      ];
    }),
  );
  if (!needed) return;

  const config = {
    extends: `./${base}`,
    compilerOptions: {
      // 繼承來的 tsBuildInfoFile 會讓 -b 模式下兩個專案寫同一個檔
      ...(options.tsBuildInfoFile && {
        tsBuildInfoFile: tsconfigPath(
          cwd,
          path.join(
            path.dirname(options.tsBuildInfoFile),
            `tsconfig.brand-${name}.tsbuildinfo`,
          ),
        ),
      }),
      paths,
    },
  };
  writeFileSync(path.join(cwd, file), JSON.stringify(config, null, 2) + "\n");

  // 根 tsconfig 是嚴格 JSON 才改寫:帶註解的檔案 JSON.stringify 寫不回去,
  // 不存在或不是 references 結構也一樣不動,交給呼叫端提示使用者
  let referenced = false;
  if (base !== "tsconfig.json") {
    const rootFile = path.join(cwd, "tsconfig.json");
    try {
      const root = JSON.parse(readFileSync(rootFile, "utf8"));
      if (Array.isArray(root.references)) {
        root.references.push({ path: `./${file}` });
        writeFileSync(rootFile, JSON.stringify(root, null, 2) + "\n");
        referenced = true;
      }
    } catch {
      // 維持 referenced = false
    }
  }

  return { file, referenced };
};

/** isolate:把繼承鏈上未被覆蓋的檔案實體複製進品牌,並移除 extends 設定 */
export const isolateBrand = async (ctx: CliContext, brand: string) => {
  assertBrandName(brand);
  const config = readBrandConfig(ctx.brandsDir, brand);
  if (!config.extends) {
    throw new Error(
      `Brand ${brand} has no extends setting, so there is nothing to isolate`,
    );
  }

  const flat = await flattenInto(
    ctx.brandsDir,
    brand,
    path.join(ctx.brandsDir, brand),
  );
  return { commentsLost: writeBrandConfig(ctx.brandsDir, brand, flat) };
};
