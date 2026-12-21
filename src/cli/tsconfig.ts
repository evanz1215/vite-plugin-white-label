/**
 * 讀出 tsconfig(含 extends 鏈)裡 create 需要的四個值,不依賴 TypeScript 的 JS API。
 *
 * TypeScript 7 起 npm 上的 typescript 不再提供 JS 編譯器 API,所以這裡自己照 TS 5.x
 * 的規則(src/compiler/commandLineParser.ts)解析,只重現用得到的部分:
 * - extends:相對路徑(可省略 .json)、套件(exports、package.json 的 tsconfig 欄位、
 *   套件內的 tsconfig.json)、陣列(後面的蓋前面的)、循環時該層不貢獻任何設定
 * - baseUrl / tsBuildInfoFile:相對於定義它的那個檔案所在目錄
 * - paths:整個由最後定義它的檔案決定,基準目錄記為 pathsBasePath(定義檔所在目錄)
 * - ${configDir}:最後一律換成最上層 tsconfig 所在目錄
 *
 * 一致性由 test/tsconfig.test.ts 以同一份設定對照 TS API 的結果驗證。
 */
import { readFileSync, realpathSync, statSync } from "fs";
import { createRequire } from "module";
import path from "path";
import json5 from "json5";

export interface TsconfigPaths {
  paths?: Record<string, string[]>;
  /** 絕對路徑 */
  baseUrl?: string;
  /** paths 的基準目錄(定義 paths 的檔案所在目錄),絕對路徑 */
  pathsBasePath?: string;
  /** 絕對路徑 */
  tsBuildInfoFile?: string;
}

const CONFIG_DIR = "${configDir}";

const startsWithConfigDir = (value: string) =>
  value.toLowerCase().startsWith(CONFIG_DIR.toLowerCase());

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 檔案路徑型選項:${configDir} 開頭的先保留,最後再換;其餘相對於所在目錄 */
const filePathOption = (value: unknown, dir: string) => {
  if (typeof value !== "string") return undefined;
  return startsWithConfigDir(value) ? value : path.resolve(dir, value);
};

/**
 * paths 只接受「字串陣列」的項目,其餘略過。TS 會原樣保留這些壞項目(只報錯),
 * 但產生 tsconfig 時沒辦法換算,略過比較安全
 */
const pathsOption = (value: unknown) => {
  if (!isRecord(value)) return undefined;
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string[]] =>
        Array.isArray(entry[1]) && entry[1].every((t) => typeof t === "string"),
    ),
  );
};

/** 與 TS 的 fileExists 相同:目錄不算 */
const isFile = (file: string) =>
  statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

/**
 * 讀不到(不存在、沒有權限)或語法錯誤回傳 undefined。只吞這兩類錯誤:
 * 其他例外(例如程式錯誤造成的遞迴過深)要照常拋出,不能被當成「沒有設定」
 */
const readJson = (file: string): unknown => {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code) return undefined;
    throw e;
  }
  try {
    return json5.parse(text);
  } catch (e) {
    if (e instanceof SyntaxError) return undefined;
    throw e;
  }
};

/** 從 dir 往上找 node_modules/<name> 的套件目錄 */
const findPackageDir = (name: string, dir: string) => {
  for (let d = dir; ; d = path.dirname(d)) {
    const candidate = path.join(d, "node_modules", name);
    if (isFile(path.join(candidate, "package.json"))) return candidate;
    if (path.dirname(d) === d) return undefined;
  }
};

/** extends 指向套件時的解析:比照 TS 的 config lookup,只接受 .json 檔 */
const resolvePackageConfig = (spec: string, dir: string) => {
  const require = createRequire(path.join(dir, "tsconfig.json"));
  const tryResolve = (request: string) => {
    try {
      const file = require.resolve(request);
      // 與 TS 相同用 native realpath:Windows 的短檔名(RUNNER~1)也會展開
      return file.endsWith(".json") ? realpathSync.native(file) : undefined;
    } catch {
      return undefined;
    }
  };

  const [scopeOrName, maybeName] = spec.split("/");
  const name = spec.startsWith("@")
    ? `${scopeOrName}/${maybeName}`
    : scopeOrName;
  if (name === spec) {
    // 只寫套件名稱:先看 package.json 的 tsconfig 欄位,再退回套件內的 tsconfig.json
    const pkgDir = findPackageDir(name, dir);
    const pkg = pkgDir
      ? readJson(path.join(pkgDir, "package.json"))
      : undefined;
    if (pkgDir && isRecord(pkg) && typeof pkg.tsconfig === "string") {
      const file = path.join(pkgDir, pkg.tsconfig);
      if (isFile(file)) return realpathSync.native(file);
    }
    return tryResolve(`${spec}/tsconfig.json`);
  }
  return (
    tryResolve(spec) ??
    tryResolve(`${spec}.json`) ??
    tryResolve(`${spec}/tsconfig.json`)
  );
};

const resolveExtends = (spec: string, dir: string) => {
  const normalized = spec.replaceAll("\\", "/");
  if (
    path.isAbsolute(normalized) ||
    normalized.startsWith("./") ||
    normalized.startsWith("../")
  ) {
    // 檔案不存在且沒寫 .json 時補上 .json 再試一次
    const file = path.resolve(dir, normalized);
    if (isFile(file)) return file;
    return !file.endsWith(".json") && isFile(`${file}.json`)
      ? `${file}.json`
      : undefined;
  }
  return spec ? resolvePackageConfig(spec, dir) : undefined;
};

/**
 * 解析單一設定檔(含它的 extends),回傳合併後的選項;讀不到或語法錯誤回傳 undefined。
 * stack 是目前的 extends 路徑,遇到循環時該層不貢獻設定(與 TS 相同)。
 */
const parseConfig = (
  file: string,
  stack: string[],
): TsconfigPaths | undefined => {
  if (stack.includes(file)) return undefined;
  const json = readJson(file);
  if (!isRecord(json)) return undefined;

  const dir = path.dirname(file);
  const raw = isRecord(json.compilerOptions) ? json.compilerOptions : {};
  const own: TsconfigPaths = {};
  const baseUrl = filePathOption(raw.baseUrl, dir);
  if (baseUrl !== undefined) own.baseUrl = baseUrl;
  const tsBuildInfoFile = filePathOption(raw.tsBuildInfoFile, dir);
  if (tsBuildInfoFile !== undefined) own.tsBuildInfoFile = tsBuildInfoFile;
  const paths = pathsOption(raw.paths);
  if (paths !== undefined) {
    own.paths = paths;
    own.pathsBasePath = dir;
  }

  const specs =
    typeof json.extends === "string"
      ? [json.extends]
      : Array.isArray(json.extends)
        ? json.extends.filter((s): s is string => typeof s === "string")
        : [];
  const inherited: TsconfigPaths = {};
  for (const spec of specs) {
    const target = resolveExtends(spec, dir);
    const parent = target && parseConfig(target, [...stack, file]);
    if (parent) Object.assign(inherited, parent);
  }
  return { ...inherited, ...own };
};

const substituteConfigDir = (value: string, root: string) =>
  startsWithConfigDir(value)
    ? path.resolve(root, `./${value.slice(CONFIG_DIR.length)}`)
    : value;

/** 讀出 file(tsconfig)合併 extends 後的 paths / baseUrl / pathsBasePath / tsBuildInfoFile */
export const readTsconfigPaths = (file: string): TsconfigPaths | undefined => {
  const config = parseConfig(path.resolve(file), []);
  if (!config) return undefined;

  const root = path.dirname(path.resolve(file));
  const result: TsconfigPaths = { ...config };
  if (config.baseUrl)
    result.baseUrl = substituteConfigDir(config.baseUrl, root);
  if (config.tsBuildInfoFile) {
    result.tsBuildInfoFile = substituteConfigDir(config.tsBuildInfoFile, root);
  }
  if (config.paths) {
    result.paths = Object.fromEntries(
      Object.entries(config.paths).map(([alias, targets]) => [
        alias,
        targets.map((t) => substituteConfigDir(t, root)),
      ]),
    );
  }
  return result;
};
