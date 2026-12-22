/**
 * 多品牌批次打包:每個品牌設好品牌變數後呼叫 Vite 的 build API,輸出到 <outDir>/<brand>/。
 * 移植自 .xgi/core/cli/themeBuilder.ts。
 *
 * - concurrency 1(預設):在這個行程裡一個接一個建置
 * - concurrency > 1:每個品牌一個子行程,同時最多跑 concurrency 個。品牌是透過
 *   process.env 傳給 plugin 的,同一個行程一次只能有一個,所以要平行就得分行程;
 *   每個品牌有自己的合成目錄(<runtimeDir>/<brand>),彼此不會互相覆蓋
 */
import { spawn } from "child_process";
import { existsSync } from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";
import { assertBrandName, assertInside, PARALLEL_ENV } from "../options";

/** 子行程執行的程式:載入父行程解析好的 vite,用傳進來的設定建置 */
const CHILD_SCRIPT = `
const { build } = await import(process.env.WHITE_LABEL_VITE);
await build(JSON.parse(process.env.WHITE_LABEL_BUILD));
`;

type InlineBuild = {
  mode?: string;
  configFile?: string;
  build: { outDir: string; emptyOutDir: true };
};

export interface BuildOutput {
  log: (text: string) => void;
}

/** --concurrency 的值:正整數,或 auto(品牌數與 CPU 數取小的) */
export const resolveConcurrency = (
  value: string | undefined,
  brands: number,
): number => {
  if (value === undefined) return 1;
  if (value === "auto") {
    return Math.max(1, Math.min(brands, os.availableParallelism()));
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(
      `--concurrency must be a positive integer or "auto", got ${JSON.stringify(value)}`,
    );
  }
  return Math.min(n, brands);
};

/**
 * 每個品牌的輸出目錄(<out-dir>/<brand>)建置前會整個清空,所以不能碰到原始碼:
 * `--out-dir brands` 會清掉品牌本身,`--out-dir .` 會清掉與品牌同名的專案目錄。
 */
export const assertSafeOutDir = (
  cwd: string,
  outDir: string,
  brandsDir: string,
  brands: string[],
): string => {
  const outRoot = assertInside(cwd, path.resolve(cwd, outDir));
  const refuse = (why: string) => {
    throw new Error(
      `--out-dir ${outDir} is not safe: ${why}. ` +
        `Every <out-dir>/<brand>/ is emptied before the build; use a directory of its own, such as dist`,
    );
  };
  if (path.relative(cwd, outRoot) === "") refuse("it is the project root");

  const inside = (base: string, target: string) => {
    const rel = path.relative(base, target);
    return !rel.startsWith("..") && !path.isAbsolute(rel);
  };
  const sources = [
    brandsDir,
    ...["src", "app", "public", "node_modules", ".git"].map((d) =>
      path.join(cwd, d),
    ),
  ];
  for (const source of sources) {
    // 品牌目錄底下全是原始碼;其他目錄只擋它本身,app/dist 這種專用子目錄可以用
    const hit =
      (source === brandsDir
        ? inside(source, outRoot)
        : path.relative(source, outRoot) === "") ||
      brands.some((brand) => inside(path.join(outRoot, brand), source));
    if (hit) refuse(`it overlaps ${path.relative(cwd, source) || source}`);
  }
  return outRoot;
};

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** 在子行程裡建置一個品牌;輸出全部收起來,結束時一次交回(不同品牌的輸出不會交錯) */
const buildInChild = (
  brand: string,
  envKey: string,
  inline: InlineBuild,
  viteUrl: string,
  color: boolean,
) =>
  new Promise<{ ok: boolean; output: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", CHILD_SCRIPT],
      {
        env: {
          ...process.env,
          [envKey]: brand,
          [PARALLEL_ENV]: "1",
          WHITE_LABEL_VITE: viteUrl,
          WHITE_LABEL_BUILD: JSON.stringify(inline),
          ...(color ? { FORCE_COLOR: "1" } : {}),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (err) =>
      resolve({ ok: false, output: `${output}${String(err)}\n` }),
    );
    child.on("close", (code) => resolve({ ok: code === 0, output }));
  });

/**
 * 「這個套件看得到的」vite 的位置。import.meta.resolve 給的是 ESM 進入點;
 * 不支援它的執行環境(Vitest 搭配 Vite 6 的 module runner)改用 require.resolve
 */
export const resolveVite = () => {
  try {
    return import.meta.resolve("vite");
  } catch {
    return pathToFileURL(createRequire(import.meta.url).resolve("vite")).href;
  }
};

export const buildBrands = async (opts: {
  brandsDir: string;
  brands: string[];
  outDir: string;
  envKey: string;
  configFile?: string;
  /** Vite 的 mode(--mode),決定讀哪組 .env 檔;預設由 Vite 決定(production) */
  mode?: string;
  /** 同時建置的品牌數,預設 1 */
  concurrency?: number;
  /** 輸出(測試用);預設寫到 stdout */
  log?: (text: string) => void;
}) => {
  const log = opts.log ?? ((text: string) => void process.stdout.write(text));

  // 先圍籬再開工:outDir 與品牌名都會流進 emptyOutDir 的清除範圍
  const cwd = process.cwd();

  for (const brand of opts.brands) {
    assertBrandName(brand);
    if (!existsSync(path.join(opts.brandsDir, brand))) {
      throw new Error(`Brand does not exist: ${brand}`);
    }
  }
  const outRoot = assertSafeOutDir(
    cwd,
    opts.outDir,
    opts.brandsDir,
    opts.brands,
  );
  // 同一個品牌建置兩次只會互相覆蓋輸出(平行時還會同時寫同一個目錄)
  const brands = [...new Set(opts.brands)];

  const inlineOf = (brand: string): InlineBuild => ({
    mode: opts.mode,
    configFile: opts.configFile
      ? path.resolve(cwd, opts.configFile)
      : undefined,
    build: { outDir: path.join(outRoot, brand), emptyOutDir: true },
  });

  const concurrency = Math.min(opts.concurrency ?? 1, brands.length);
  const done = `\n[vite-plugin-white-label] ✔ Built ${brands.length} brand(s) into ${opts.outDir}/<brand>/\n\n`;

  if (concurrency <= 1) {
    // 動態載入:switch/create/isolate 不需要 vite
    const { build } = await import("vite");
    for (const brand of brands) {
      log(`\n[vite-plugin-white-label] ======== build: ${brand} ========\n\n`);
      // plugin 的 loadEnv 會讀 process.env,優先於 .env 檔
      process.env[opts.envKey] = brand;
      await build(inlineOf(brand));
    }
    log(done);
    return;
  }

  // 子行程要載入的是「這個套件看得到的」vite(使用者專案安裝的那一份),
  // 和上面的 import("vite") 是同一個;子行程自己解析的話是從 cwd 找
  const viteUrl = resolveVite();
  const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
  log(
    `\n[vite-plugin-white-label] Building ${brands.length} brand(s), ${concurrency} at a time\n`,
  );

  const queue = [...brands];
  const failed: string[] = [];
  const startedAll = Date.now();
  const worker = async () => {
    // 有品牌失敗就不再開始新的;已經在跑的讓它跑完
    while (queue.length > 0 && failed.length === 0) {
      const brand = queue.shift()!;
      const started = Date.now();
      const { ok, output } = await buildInChild(
        brand,
        opts.envKey,
        inlineOf(brand),
        viteUrl,
        color,
      );
      if (!ok) failed.push(brand);
      log(
        `\n[vite-plugin-white-label] ======== build: ${brand} (${ok ? "done" : "FAILED"} in ${seconds(Date.now() - started)}) ========\n\n` +
          (output.endsWith("\n") || !output ? output : `${output}\n`),
      );
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  if (failed.length > 0) {
    const skipped = queue.length ? `; not started: ${queue.join(", ")}` : "";
    throw new Error(`Build failed for: ${failed.join(", ")}${skipped}`);
  }
  log(done.trimEnd() + ` (${seconds(Date.now() - startedAll)})\n\n`);
};
