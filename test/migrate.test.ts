/**
 * vite-brand migrate:把指進舊合成目錄(.runtime/brand)的路徑改成 @brand alias。
 */
import { describe, expect, it, onTestFinished } from "vitest";
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { PassThrough } from "stream";
import { run } from "../src/cli/run";
import { migrate } from "../src/cli/migrate";
import { MARKER } from "../src/plugins/shadow";
import { tempDir } from "./helpers";

const setup = async () => {
  const root = await tempDir("vpt-mig-");
  const write = async (rel: string, content: string) => {
    const p = path.join(root, rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content);
  };
  const read = (rel: string) => fs.readFile(path.join(root, rel), "utf8");
  const go = (opts: { dryRun?: boolean; oldRuntimeDir?: string } = {}) =>
    migrate({
      cwd: root,
      oldRuntimeDir: opts.oldRuntimeDir ?? "./.runtime/brand",
      outDir: "dist",
      dryRun: opts.dryRun ?? false,
    });
  return { root, write, read, go };
};

const STYLE = [
  `@import "tailwindcss" source(none);`,
  `@import "../.runtime/brand/tailwind.css";`,
  `@import url('../.runtime/brand/fonts.css');`,
  `@source "../src";`,
  `@source "../.runtime/brand";`,
  `@source not "../.runtime/brand/legacy";`,
  ``,
].join("\n");

describe("migrate", () => {
  it("CSS 的 @import / @source 與 JS 的 import 改成 @brand,其他內容不動", async () => {
    const { write, read, go } = await setup();
    await write("src/style.css", STYLE);
    await write(
      "src/deep/a/main.ts",
      [
        `import Logo from "../../../.runtime/brand/components/Logo.vue";`,
        `import "../../../.runtime/brand/side-effect";`,
        `const lazy = () => import('../../../.runtime/brand/views/Home.vue');`,
        `const cfg = require("../../../.runtime/brand/config.jsonc");`,
        `import other from "../other";`,
        `const text = "../../../.runtime/brand/not-an-import";`,
        ``,
      ].join("\n"),
    );
    await write(
      "src/App.vue",
      `<script setup>\nimport x from "../.runtime/brand/x";\n</script>\n<style>\n@import "../.runtime/brand/app.css";\n</style>\n`,
    );

    const result = await go();

    expect(await read("src/style.css")).toBe(
      [
        `@import "tailwindcss" source(none);`,
        `@import "@brand/tailwind.css";`,
        `@import url('@brand/fonts.css');`,
        `@source "../src";`,
        `@source "@brand";`,
        `@source not "@brand/legacy";`,
        ``,
      ].join("\n"),
    );
    expect(await read("src/deep/a/main.ts")).toBe(
      [
        `import Logo from "@brand/components/Logo.vue";`,
        `import "@brand/side-effect";`,
        `const lazy = () => import('@brand/views/Home.vue');`,
        `const cfg = require("@brand/config.jsonc");`,
        `import other from "../other";`,
        `const text = "../../../.runtime/brand/not-an-import";`,
        ``,
      ].join("\n"),
    );
    expect(await read("src/App.vue")).toContain(`from "@brand/x"`);
    expect(await read("src/App.vue")).toContain(`@import "@brand/app.css"`);

    expect(result.rewritten).toEqual([
      { file: "src/App.vue", count: 2 },
      { file: "src/deep/a/main.ts", count: 4 },
      { file: "src/style.css", count: 4 },
    ]);
    // 不是 import 的字串不會自動改,列出來給人看
    expect(result.manual).toEqual([
      {
        file: "src/deep/a/main.ts",
        line: 6,
        text: `const text = "../../../.runtime/brand/not-an-import";`,
      },
    ]);
  });

  it("只認解析後真的落在舊目錄裡的路徑:同名但不同位置的不動", async () => {
    const { write, read, go } = await setup();
    const css = [
      `@source "./.runtime/brand";`, // src/.runtime/brand,不是專案根目錄那個
      `@source "../.runtime/brandx";`,
      `@source "../.runtime";`,
      `@import ".runtime/brand/a.css";`, // 不是相對路徑寫法
      ``,
    ].join("\n");
    await write("src/style.css", css);

    const result = await go();

    expect(await read("src/style.css")).toBe(css);
    expect(result.rewritten).toEqual([]);
  });

  it("vite.config 的選項、.gitignore、tsconfig 只列出來,不改", async () => {
    const { write, read, go } = await setup();
    const config = [
      `export default defineConfig({`,
      `  plugins: [whiteLabel({`,
      `    runtimeDir: "./.cache/brand",`,
      `    publicRuntimeDir: "./.cache/public",`,
      `  })],`,
      `});`,
      ``,
    ].join("\n");
    await write("vite.config.ts", config);
    await write(".gitignore", "node_modules\n.runtime/brand\n");
    await write(
      "tsconfig.json",
      `{ "compilerOptions": { "paths": { "@brand/*": ["./.runtime/brand/*"] } } }\n`,
    );
    await write("src/a.ts", `const runtimeDir: string = "x";\n`); // 不是設定檔

    const result = await go();

    expect(await read("vite.config.ts")).toBe(config);
    expect(result.rewritten).toEqual([]);
    expect(result.manual.map((m) => `${m.file}:${m.line}`)).toEqual([
      ".gitignore:2",
      "tsconfig.json:1",
      "vite.config.ts:3",
      "vite.config.ts:4",
    ]);
  });

  it("略過 node_modules、輸出目錄與 . 開頭的目錄", async () => {
    const { write, read, go } = await setup();
    const css = `@source "../../.runtime/brand";\n`;
    for (const dir of ["node_modules/pkg", "dist/assets", ".nuxt/x"]) {
      await write(`${dir}/style.css`, css);
    }
    // 合成目錄裡的檔案是連到 brands/ 的硬連結,更不能改
    await write(".runtime/brand/theme.css", `@import "../brand/x.css";\n`);

    const result = await go();

    expect(result.rewritten).toEqual([]);
    expect(result.manual).toEqual([]);
    expect(await read("node_modules/pkg/style.css")).toBe(css);
  });

  it("舊的合成目錄有 marker 才刪;沒有 marker 的留著", async () => {
    const { root, write, go } = await setup();
    await write(`.runtime/brand/${MARKER}`, "");
    await write(".runtime/brand/a.txt", "x");
    await write(".runtime/public/public/mine.txt", "x"); // 沒有 marker

    const result = await go();

    expect(result.removed).toEqual([".runtime/brand"]);
    expect(existsSync(path.join(root, ".runtime/brand"))).toBe(false);
    expect(existsSync(path.join(root, ".runtime/public/public/mine.txt"))).toBe(
      true,
    );
  });

  it("--dry-run:回報相同的結果,但不寫檔、不刪目錄", async () => {
    const { root, write, read, go } = await setup();
    await write("src/style.css", STYLE);
    await write(`.runtime/brand/${MARKER}`, "");
    await write(`.runtime/public/${MARKER}`, "");

    const result = await go({ dryRun: true });

    expect(result.rewritten).toEqual([{ file: "src/style.css", count: 4 }]);
    expect(result.removed).toEqual([".runtime/brand", ".runtime/public"]);
    expect(await read("src/style.css")).toBe(STYLE);
    expect(existsSync(path.join(root, ".runtime/brand"))).toBe(true);
  });

  it("自訂的舊 runtimeDir", async () => {
    const { write, read, go } = await setup();
    await write(
      "src/style.css",
      `@source "../.cache/shadow";\n@source "../.runtime/brand";\n`,
    );

    await go({ oldRuntimeDir: "./.cache/shadow" });

    expect(await read("src/style.css")).toBe(
      `@source "@brand";\n@source "../.runtime/brand";\n`,
    );
  });
});

describe("vite-brand migrate(CLI)", () => {
  const cli = async (root: string, ...argv: string[]) => {
    const cwd = process.cwd();
    process.chdir(root);
    onTestFinished(() => process.chdir(cwd));
    const output = new PassThrough();
    let printed = "";
    output.on("data", (c) => (printed += c));
    await run(["migrate", ...argv], { input: new PassThrough(), output });
    process.chdir(cwd);
    return printed;
  };

  it("列出改了什麼、刪了什麼、還要手動改什麼", async () => {
    const { root, write, read } = await setup();
    await write("src/style.css", STYLE);
    await write(
      "vite.config.ts",
      `whiteLabel({ runtimeDir: "./.runtime/brand" })\n`,
    );
    await write(`.runtime/brand/${MARKER}`, "");

    const dry = await cli(root, "--dry-run");
    expect(dry).toContain("src/style.css: would rewrite 4 path(s) to @brand");
    expect(dry).toContain(
      "Would delete the old runtime directory .runtime/brand",
    );
    expect(await read("src/style.css")).toBe(STYLE);

    const printed = await cli(root);
    expect(printed).toContain("src/style.css: rewrote 4 path(s) to @brand");
    expect(printed).toContain(
      "Deleted the old runtime directory .runtime/brand",
    );
    expect(printed).toContain(
      `vite.config.ts:1  whiteLabel({ runtimeDir: "./.runtime/brand" })`,
    );
    expect(printed).toContain("remove the option, or point it one level up");
    expect(await read("src/style.css")).toContain(`@source "@brand";`);
  });

  it("沒有東西要改", async () => {
    const { root, write } = await setup();
    await write("src/style.css", `@source "@brand";\n`);
    expect(await cli(root)).toContain("Nothing to migrate");
  });

  it("--runtime-dir 指定舊的 runtimeDir", async () => {
    const { root, write, read } = await setup();
    await write("src/style.css", `@source "../.cache/shadow";\n`);
    await cli(root, "--runtime-dir", "./.cache/shadow");
    expect(await read("src/style.css")).toBe(`@source "@brand";\n`);
  });
});
