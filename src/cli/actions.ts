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
  normalizePath,
  readBrandConfig,
} from "../options";
import type { BrandConfig } from "../types";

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
    } else if (configs.get(parent)?.extends) {
      add(
        name,
        "warning",
        `extends "${parent}", which itself extends "${configs.get(parent)!.extends}": inheritance is one level deep, so files from "${configs.get(parent)!.extends}" are not used`,
      );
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

export const listBrands = async (brandsDir: string) => {
  if (!existsSync(brandsDir)) return [];
  const entries = await fs.readdir(brandsDir, { withFileTypes: true });
  // readdir 的順序依檔案系統而定(ext4 是雜湊順序),選單編號要穩定就得排序
  return entries
    .filter((e) => e.isDirectory() && isBrandName(e.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((e) => ({
      name: e.name,
      config: readBrandConfig(brandsDir, e.name),
    }));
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
const copyBrandFiles = (srcDir: string, destDir: string, overwrite: boolean) =>
  fs.cp(srcDir, destDir, {
    recursive: true,
    force: overwrite,
    errorOnExist: false,
    // 比對基準是相對於來源品牌目錄的路徑,srcDir 自身(rel === "")一律放行
    filter: (src) => {
      const rel = path.relative(srcDir, src);
      return rel === "" || !isIgnored(DEFAULT_IGNORE, rel);
    },
  });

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
  const rows = src.split("\n");
  const at = rows.findIndex((row) =>
    row.trimStart().startsWith(ctx.envKey + "="),
  );

  if (at >= 0) {
    rows[at] = line;
    writeFileSync(ctx.envFile, rows.join("\n"));
    return;
  }
  // 沒有這個 key:附加到結尾,原內容一字不動
  const tail = src === "" || src.endsWith("\n") ? "" : "\n";
  writeFileSync(ctx.envFile, src + tail + line + "\n");
};

/**
 * create:建立新品牌。
 * - 繼承模式(預設):只建 config.jsonc { title, extends: from } 的薄品牌,差異檔之後再加
 *   - from 本身也有 extends 時,繼承只解析一層,extends: from 會漏掉 from 的上層檔案
 *     → 改為複製 from 自己的檔案,並直接繼承 from 的上層(效果等同 from,但之後 from
 *     的修改不會再流到新品牌)
 * - isolate 模式:完整複製 from 品牌(含其 extends 一層的補檔),不設 extends
 *
 * @param title 新品牌的頁面標題,預設為品牌名稱
 * @returns extends 為新品牌實際繼承的品牌(isolate 時為 undefined)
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

  const fromConfig = readBrandConfig(ctx.brandsDir, from);
  await fs.mkdir(target, { recursive: true });

  if (!isolate && !fromConfig.extends) {
    writeBrandConfig(ctx.brandsDir, name, { title, extends: from });
    // 全新檔案,沒有註解可失
    return { commentsLost: false, extends: from as string | undefined };
  }

  await copyBrandFiles(path.join(ctx.brandsDir, from), target, true);
  if (isolate && fromConfig.extends) {
    await copyBrandFiles(
      path.join(ctx.brandsDir, fromConfig.extends),
      target,
      false,
    );
  }

  // 繼承模式走到這裡代表 from 有上層:沿用 from 的 extends,新品牌就是兩層而非三層
  const config: BrandConfig = { ...fromConfig, title };
  if (isolate) delete config.extends;
  return {
    commentsLost: writeBrandConfig(ctx.brandsDir, name, config),
    extends: config.extends,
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
 * extends 同義(品牌有就用品牌的,沒有才退回來源),每個品牌一份 tsconfig 即可各自檢查。
 *
 * 只在需要時產生,以下情況回傳 undefined 且不寫任何檔案:
 * - 專案沒有 tsconfig(JS 專案)或沒有安裝 typescript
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
  // 套件提供的設定),只有 TypeScript 自己合併後的結果才可靠。typescript 是選用的
  // peer dependency:專案沒裝就無從做型別檢查,也就不需要這個檔案
  const ts = await import("typescript").then(
    (m) => m.default,
    () => undefined,
  );
  const options = ts?.getParsedCommandLineOfConfigFile(
    path.join(cwd, base),
    {},
    {
      ...ts.sys,
      readDirectory: () => [], // 只需要 compilerOptions,不必掃 include 的檔案
      onUnRecoverableConfigFileDiagnostic: () => {},
    },
  )?.options;
  if (!options?.paths) return;

  // paths 的基準目錄:有 baseUrl 用 baseUrl,否則是「定義 paths 的那個設定檔」所在
  // 目錄 —— TypeScript 記在 pathsBasePath,執行期存在但不在公開型別裡
  const { pathsBasePath } = options as { pathsBasePath?: string };
  const pathsRoot = options.baseUrl ?? pathsBasePath ?? cwd;
  // 產生的檔案放在 cwd:baseUrl 會被繼承下來,沒有 baseUrl 時基準就變成 cwd
  const outRoot = options.baseUrl ?? cwd;

  /** 絕對路徑指向 brands/<既有品牌>/<tail> 時回傳 tail,否則 undefined */
  const brandTail = (abs: string) => {
    const [brand, ...tail] = path.relative(brandsDir, abs).split(path.sep);
    return brand && brand !== ".." && existsSync(path.join(brandsDir, brand))
      ? tail.join("/")
      : undefined;
  };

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
          ...[name, ...(from ? [from] : [])].map((brand) =>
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

/** isolate:把 extends 中未被覆蓋的檔案實體複製進品牌,並移除 extends 設定 */
export const isolateBrand = async (ctx: CliContext, brand: string) => {
  assertBrandName(brand);
  const config = readBrandConfig(ctx.brandsDir, brand);
  if (!config.extends) {
    throw new Error(
      `Brand ${brand} has no extends setting, so there is nothing to isolate`,
    );
  }

  await copyBrandFiles(
    path.join(ctx.brandsDir, config.extends),
    path.join(ctx.brandsDir, brand),
    false,
  );

  delete config.extends;
  return { commentsLost: writeBrandConfig(ctx.brandsDir, brand, config) };
};
