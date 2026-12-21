/**
 * 多品牌批次打包。
 * 移植自 .xgi/core/cli/themeBuilder.ts:每個品牌設 VITE_BRAND 後呼叫 Vite build API,
 * 輸出到 <outDir>/<brand>/。依序執行:品牌由 process.env 傳給 plugin,同一個行程一次只能有一個。
 */
import path from "path";
import { existsSync } from "fs";
import { assertBrandName, assertInside } from "../options";

export const buildBrands = async (opts: {
  brandsDir: string;
  brands: string[];
  outDir: string;
  envKey: string;
  configFile?: string;
  /** Vite 的 mode(--mode),決定讀哪組 .env 檔;預設由 Vite 決定(production) */
  mode?: string;
}) => {
  // 動態載入:switch/create/isolate 不需要 vite
  const { build } = await import("vite");

  // 先圍籬再開工:outDir 與品牌名都會流進 emptyOutDir 的清除範圍
  const cwd = process.cwd();
  const outRoot = assertInside(cwd, path.resolve(cwd, opts.outDir));

  for (const brand of opts.brands) {
    assertBrandName(brand);
    if (!existsSync(path.join(opts.brandsDir, brand))) {
      throw new Error(`Brand does not exist: ${brand}`);
    }
  }

  for (const brand of opts.brands) {
    console.log(
      `\n[vite-plugin-white-label] ======== build: ${brand} ========\n`,
    );
    // plugin 的 loadEnv 會讀 process.env,優先於 .env 檔
    process.env[opts.envKey] = brand;

    await build({
      mode: opts.mode,
      configFile: opts.configFile
        ? path.resolve(process.cwd(), opts.configFile)
        : undefined,
      build: {
        outDir: path.join(outRoot, brand),
        emptyOutDir: true,
      },
    });
  }

  console.log(
    `\n[vite-plugin-white-label] ✔ Built ${opts.brands.length} brand(s) into ${opts.outDir}/<brand>/\n`,
  );
};
