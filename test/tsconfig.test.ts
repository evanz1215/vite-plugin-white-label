/**
 * readTsconfigPaths 對照測試:同一份 tsconfig 交給 TypeScript 的 API 與自己的解析器,
 * create 用到的四個值(paths / baseUrl / pathsBasePath / tsBuildInfoFile)必須完全相同。
 *
 * typescript 5.x 留在 devDependencies 就是為了這個對照;升到 TS 7(沒有 JS API)時
 * 要改成把 TS 5 的結果寫成固定的預期值。
 */
import { describe, expect, it } from "vitest";
import fs from "fs/promises";
import { realpathSync } from "fs";
import path from "path";
import ts from "typescript";
import { readTsconfigPaths, type TsconfigPaths } from "../src/cli/tsconfig";
import { tempDir } from "./helpers";

type Files = Record<string, unknown>;

const setup = async (files: Files) => {
  // 用真實路徑:macOS 的 /var 是 /private/var 的連結、Windows CI 的暫存目錄是短檔名,
  // 套件設定經過 realpath 後才能和預期值比對
  const root = realpathSync.native(await tempDir("vpt-tsconfig-"));
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(root, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(
      file,
      typeof content === "string" ? content : JSON.stringify(content, null, 2),
    );
  }
  return root;
};

/** 路徑統一成 path.resolve 的形式(TS 回傳正斜線),相對的 paths 項目維持原字串 */
const normalize = (c: TsconfigPaths | undefined) => {
  if (!c) return undefined;
  const abs = (p?: string) => (p === undefined ? undefined : path.resolve(p));
  return {
    paths:
      c.paths &&
      Object.fromEntries(
        Object.entries(c.paths).map(([alias, targets]) => [
          alias,
          targets.map((t) => (path.isAbsolute(t) ? path.resolve(t) : t)),
        ]),
      ),
    baseUrl: abs(c.baseUrl),
    pathsBasePath: abs(c.pathsBasePath),
    tsBuildInfoFile: abs(c.tsBuildInfoFile),
  };
};

/** 原本 writeBrandTsconfig 的做法:TypeScript 自己合併後的結果 */
const viaTypeScript = (file: string) => {
  const options = ts.getParsedCommandLineOfConfigFile(
    file,
    {},
    {
      ...ts.sys,
      readDirectory: () => [],
      onUnRecoverableConfigFileDiagnostic: () => {},
    },
  )?.options;
  if (!options) return undefined;
  const { pathsBasePath } = options as { pathsBasePath?: string };
  return normalize({
    paths: options.paths,
    baseUrl: options.baseUrl,
    pathsBasePath,
    tsBuildInfoFile: options.tsBuildInfoFile,
  });
};

/** 對照兩者,並回傳結果讓個別測試再確認「確實讀到了東西」 */
const compare = (file: string) => {
  const ours = normalize(readTsconfigPaths(file));
  expect(ours).toEqual(viaTypeScript(file));
  return ours!;
};

const brandPaths = { "@brand/*": ["./brands/base/*"] };

describe("readTsconfigPaths 與 TypeScript API 一致", () => {
  it("單一檔案:沒有 baseUrl 時,paths 的基準是檔案所在目錄", async () => {
    const root = await setup({
      "tsconfig.json": { compilerOptions: { paths: brandPaths } },
    });
    const c = compare(path.join(root, "tsconfig.json"));
    expect(c.paths).toEqual(brandPaths);
    expect(c.pathsBasePath).toBe(root);
    expect(c.baseUrl).toBeUndefined();
  });

  it("baseUrl 與 tsBuildInfoFile 相對於定義它的檔案", async () => {
    const root = await setup({
      "tsconfig.json": {
        compilerOptions: {
          baseUrl: "./src",
          tsBuildInfoFile: "./node_modules/.tmp/app.tsbuildinfo",
          paths: brandPaths,
        },
      },
    });
    const c = compare(path.join(root, "tsconfig.json"));
    expect(c.baseUrl).toBe(path.join(root, "src"));
    expect(c.tsBuildInfoFile).toBe(
      path.join(root, "node_modules/.tmp/app.tsbuildinfo"),
    );
  });

  it("註解與結尾逗號(JSONC)", async () => {
    const root = await setup({
      "tsconfig.json": `{
        // 註解
        "compilerOptions": {
          /* 區塊註解 */
          "paths": { "@brand/*": ["./brands/base/*"], },
        },
      }`,
    });
    expect(compare(path.join(root, "tsconfig.json")).paths).toEqual(brandPaths);
  });

  it("paths 繼承自其他目錄的檔案,extends 省略 .json", async () => {
    const root = await setup({
      "configs/base.json": { compilerOptions: { paths: brandPaths } },
      "tsconfig.json": { extends: "./configs/base" },
    });
    const c = compare(path.join(root, "tsconfig.json"));
    expect(c.paths).toEqual(brandPaths);
    expect(c.pathsBasePath).toBe(path.join(root, "configs"));
  });

  it("extends 省略 .json 且同名目錄存在:用 .json 檔,不是目錄", async () => {
    const root = await setup({
      "configs/other.json": {
        compilerOptions: { paths: { "@x/*": ["./x/*"] } },
      },
      "configs.json": { compilerOptions: { paths: brandPaths } },
      "tsconfig.json": { extends: "./configs" },
    });
    expect(compare(path.join(root, "tsconfig.json")).paths).toEqual(brandPaths);
  });

  it("多層 extends:各層分別定義 baseUrl / paths / tsBuildInfoFile", async () => {
    const root = await setup({
      "configs/base.json": {
        compilerOptions: { paths: brandPaths, baseUrl: "." },
      },
      "configs/mid/mid.json": {
        extends: "../base.json",
        compilerOptions: { baseUrl: "../.." },
      },
      "tsconfig.json": {
        extends: "./configs/mid/mid.json",
        compilerOptions: { tsBuildInfoFile: "./x.tsbuildinfo" },
      },
    });
    const c = compare(path.join(root, "tsconfig.json"));
    expect(c.baseUrl).toBe(root);
    expect(c.pathsBasePath).toBe(path.join(root, "configs"));
    expect(c.tsBuildInfoFile).toBe(path.join(root, "x.tsbuildinfo"));
  });

  it("子設定的 paths 整個取代繼承來的,基準目錄也跟著換", async () => {
    const root = await setup({
      "configs/base.json": {
        compilerOptions: { paths: { "@x/*": ["./x/*"], ...brandPaths } },
      },
      "tsconfig.json": {
        extends: "./configs/base.json",
        compilerOptions: { paths: { "@brand/*": ["./brands/a/*"] } },
      },
    });
    const c = compare(path.join(root, "tsconfig.json"));
    expect(c.paths).toEqual({ "@brand/*": ["./brands/a/*"] });
    expect(c.pathsBasePath).toBe(root);
  });

  it("extends 陣列:後面的蓋前面的,沒蓋到的保留", async () => {
    const root = await setup({
      "a.json": {
        compilerOptions: { baseUrl: "./from-a", paths: { "@a/*": ["./a/*"] } },
      },
      "configs/b.json": { compilerOptions: { paths: brandPaths } },
      "tsconfig.json": { extends: ["./a.json", "./configs/b.json"] },
    });
    const c = compare(path.join(root, "tsconfig.json"));
    expect(c.paths).toEqual(brandPaths);
    expect(c.pathsBasePath).toBe(path.join(root, "configs"));
    expect(c.baseUrl).toBe(path.join(root, "from-a"));
  });

  it("${configDir}:換成最上層 tsconfig 所在目錄,不是定義它的檔案", async () => {
    const root = await setup({
      "shared/base.json": {
        compilerOptions: {
          baseUrl: "${configDir}/src",
          tsBuildInfoFile: "${configDir}/node_modules/.tmp/app.tsbuildinfo",
          paths: { "@brand/*": ["${configDir}/brands/base/*", "./fallback/*"] },
        },
      },
      "app/tsconfig.json": { extends: "../shared/base.json" },
    });
    const c = compare(path.join(root, "app/tsconfig.json"));
    expect(c.baseUrl).toBe(path.join(root, "app/src"));
    expect(c.tsBuildInfoFile).toBe(
      path.join(root, "app/node_modules/.tmp/app.tsbuildinfo"),
    );
    expect(c.paths!["@brand/*"]).toEqual([
      path.join(root, "app/brands/base/*"),
      "./fallback/*",
    ]);
  });

  it("extends 套件:exports 指定的子路徑", async () => {
    const root = await setup({
      "node_modules/@acme/tsconfig/package.json": {
        name: "@acme/tsconfig",
        exports: { "./app.json": "./configs/app.json" },
      },
      "node_modules/@acme/tsconfig/configs/app.json": {
        compilerOptions: { paths: brandPaths },
      },
      "tsconfig.json": { extends: "@acme/tsconfig/app.json" },
    });
    const c = compare(path.join(root, "tsconfig.json"));
    expect(c.pathsBasePath).toBe(
      path.join(root, "node_modules/@acme/tsconfig/configs"),
    );
  });

  it("extends 套件:沒有 exports 時的子路徑(可省略 .json,同名 .js 不算)", async () => {
    const root = await setup({
      "node_modules/plain-config/package.json": { name: "plain-config" },
      // 同名 .js 存在時 Node 會先解析到它;TS 只找 .json
      "node_modules/plain-config/strict.js": "module.exports = {};",
      "node_modules/plain-config/strict.json": {
        compilerOptions: { paths: brandPaths },
      },
      "tsconfig.json": { extends: "plain-config/strict" },
    });
    expect(compare(path.join(root, "tsconfig.json")).paths).toEqual(brandPaths);
  });

  it("extends 套件:只寫套件名稱,用 package.json 的 tsconfig 欄位", async () => {
    const root = await setup({
      "node_modules/field-config/package.json": {
        name: "field-config",
        tsconfig: "./conf/base.json",
      },
      "node_modules/field-config/conf/base.json": {
        compilerOptions: { baseUrl: ".", paths: brandPaths },
      },
      "tsconfig.json": { extends: "field-config" },
    });
    expect(compare(path.join(root, "tsconfig.json")).baseUrl).toBe(
      path.join(root, "node_modules/field-config/conf"),
    );
  });

  it("extends 套件:只寫套件名稱,退回套件內的 tsconfig.json", async () => {
    const root = await setup({
      "node_modules/default-config/package.json": { name: "default-config" },
      "node_modules/default-config/tsconfig.json": {
        compilerOptions: { paths: brandPaths },
      },
      "packages/app/tsconfig.json": { extends: "default-config" },
    });
    expect(
      compare(path.join(root, "packages/app/tsconfig.json")).paths,
    ).toEqual(brandPaths);
  });

  it("循環 extends:造成循環的那一層不貢獻設定", async () => {
    const root = await setup({
      "a.json": { extends: "./b.json", compilerOptions: { paths: brandPaths } },
      "b.json": { extends: "./a.json", compilerOptions: { baseUrl: "./b" } },
      "tsconfig.json": { extends: "./a.json" },
    });
    const c = compare(path.join(root, "tsconfig.json"));
    expect(c.paths).toEqual(brandPaths);
    expect(c.baseUrl).toBe(path.join(root, "b"));
  });

  it("extends 找不到或語法錯誤:略過那一層,自己的設定照常", async () => {
    const root = await setup({
      "broken.json": "{ not json",
      "tsconfig.json": {
        extends: ["./missing.json", "missing-package", "./broken.json"],
        compilerOptions: { paths: brandPaths },
      },
    });
    expect(compare(path.join(root, "tsconfig.json")).paths).toEqual(brandPaths);
  });

  it("baseUrl / tsBuildInfoFile 型別不對:忽略", async () => {
    const root = await setup({
      "tsconfig.json": {
        compilerOptions: {
          baseUrl: 1,
          tsBuildInfoFile: true,
          paths: brandPaths,
        },
      },
    });
    const c = compare(path.join(root, "tsconfig.json"));
    expect(c.baseUrl).toBeUndefined();
    expect(c.tsBuildInfoFile).toBeUndefined();
  });

  it.each(["vue", "react", "vue-unocss"])(
    "範例 %s 的真實 tsconfig",
    (example) => {
      const dir = path.resolve(__dirname, "../examples", example);
      for (const file of ["tsconfig.json", "tsconfig.app.json"]) {
        compare(path.join(dir, file));
      }
      expect(compare(path.join(dir, "tsconfig.app.json")).paths).toBeDefined();
    },
  );
});

describe("readTsconfigPaths 自己的行為", () => {
  it("paths 裡不是字串陣列的項目:略過(TS 會原樣保留,舊版 create 因此當掉)", async () => {
    const root = await setup({
      "tsconfig.json": {
        compilerOptions: {
          paths: { ...brandPaths, "@bad/*": "./bad/*", "@num/*": [1] },
        },
      },
    });
    const file = path.join(root, "tsconfig.json");
    expect(readTsconfigPaths(file)?.paths).toEqual(brandPaths);
    // 差異是刻意的:TS 回傳的 paths 帶著這兩個壞項目
    const raw = ts.getParsedCommandLineOfConfigFile(
      file,
      {},
      {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: () => {},
      },
    )?.options.paths;
    expect(raw).toHaveProperty("@bad/*", "./bad/*");
  });

  it("檔案不存在或最上層語法錯誤:回傳 undefined", async () => {
    const root = await setup({ "tsconfig.json": "{ not json" });
    expect(readTsconfigPaths(path.join(root, "tsconfig.json"))).toBeUndefined();
    expect(readTsconfigPaths(path.join(root, "missing.json"))).toBeUndefined();
  });
});
