/**
 * 每個品牌有自己的合成目錄:<runtimeDir>/<brand>/brand 與 <runtimeDir>/<brand>/public。
 */
import { describe, expect, it } from "vitest";
import fs from "fs/promises";
import { existsSync, readdirSync, readFileSync, realpathSync } from "fs";
import path from "path";
import { build } from "vite";
import { whiteLabel } from "../src";
import { findRuntimePath } from "../src/plugins/alias";
import {
  createPublicShadow,
  createShadow,
  MARKER,
} from "../src/plugins/shadow";
import { resolveOptions } from "../src/options";
import { tempDir } from "./helpers";

const setup = async () => {
  const root = await tempDir("vpt-pb-");
  const write = async (rel: string, content: string) => {
    const p = path.join(root, rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content);
  };
  const at = (rel: string) => path.join(root, rel);
  const read = (rel: string) => fs.readFile(at(rel), "utf8");
  await write("brands/a/file.txt", "a");
  await write("brands/a/only-a.txt", "a");
  await write("brands/a/public/logo.txt", "a-logo");
  await write("brands/b/file.txt", "b");
  await write("brands/b/public/logo.txt", "b-logo");
  const ctxOf = (brand: string, options = {}) =>
    resolveOptions(options, { VITE_BRAND: brand }, root);
  const compose = async (brand: string) => {
    const ctx = ctxOf(brand);
    await createShadow(ctx, {});
    await createPublicShadow(ctx, {});
    return ctx;
  };
  return { root, write, at, read, ctxOf, compose };
};

describe("品牌各自的合成目錄", () => {
  it("兩個品牌並存:建立另一個品牌不會動到前一個的目錄", async () => {
    const { at, read, compose } = await setup();
    await compose("a");
    const before = (await fs.stat(at(".runtime/a/brand/file.txt"))).ino;

    await compose("b");

    expect(await read(".runtime/a/brand/file.txt")).toBe("a");
    expect(await read(".runtime/a/brand/only-a.txt")).toBe("a");
    expect(await read(".runtime/a/public/logo.txt")).toBe("a-logo");
    expect((await fs.stat(at(".runtime/a/brand/file.txt"))).ino).toBe(before);
    expect(await read(".runtime/b/brand/file.txt")).toBe("b");
    expect(existsSync(at(".runtime/b/brand/only-a.txt"))).toBe(false);
    expect(await read(".runtime/b/public/logo.txt")).toBe("b-logo");
    // 品牌目錄底下只有這三項
    expect(readdirSync(at(".runtime/b")).sort()).toEqual(
      [MARKER, "brand", "public"].sort(),
    );
  });

  it("同時建立兩個品牌:結果與逐一建立相同", async () => {
    const { read, compose } = await setup();
    await Promise.all([compose("a"), compose("b"), compose("a"), compose("b")]);

    expect(await read(".runtime/a/brand/file.txt")).toBe("a");
    expect(await read(".runtime/b/brand/file.txt")).toBe("b");
    expect(await read(".runtime/a/public/logo.txt")).toBe("a-logo");
    expect(await read(".runtime/b/public/logo.txt")).toBe("b-logo");
  });

  it("品牌被刪掉後,它的合成目錄在下次啟動時清掉;不是本套件建的目錄不動", async () => {
    const { root, write, at, compose } = await setup();
    await compose("a");
    await compose("b");
    await write(".runtime/notes/keep.txt", "mine"); // 沒有 marker
    await write(".runtime/readme.txt", "mine"); // 不是目錄
    await fs.rm(path.join(root, "brands/a"), { recursive: true });

    await compose("b");

    expect(existsSync(at(".runtime/a"))).toBe(false);
    expect(existsSync(at(".runtime/b/brand/file.txt"))).toBe(true);
    expect(existsSync(at(".runtime/notes/keep.txt"))).toBe(true);
    expect(existsSync(at(".runtime/readme.txt"))).toBe(true);
  });
});

describe("從單一合成目錄(舊版)升級", () => {
  /** 舊版留下的 .runtime/brand(品牌檔案)與 .runtime/public(public 合成目錄) */
  const oldLayout = async (
    write: (rel: string, c: string) => Promise<void>,
  ) => {
    await write(`.runtime/brand/${MARKER}`, "");
    await write(".runtime/brand/file.txt", "old");
    await write(".runtime/brand/components/Logo.vue", "old");
    await write(`.runtime/public/${MARKER}`, "");
    await write(".runtime/public/public/logo.txt", "old");
  };

  it("預設設定:舊的 .runtime/brand 與 .runtime/public 自動清掉", async () => {
    const { write, at, read, compose } = await setup();
    await oldLayout(write);

    await compose("a");

    expect(existsSync(at(".runtime/brand"))).toBe(false);
    expect(existsSync(at(".runtime/public"))).toBe(false);
    expect(await read(".runtime/a/brand/file.txt")).toBe("a");
  });

  it("品牌剛好叫 brand:舊的合成結果換成新結構,不留舊檔案", async () => {
    const { write, at, read, compose } = await setup();
    await write("brands/brand/file.txt", "new");
    await oldLayout(write);

    await compose("brand");

    expect(readdirSync(at(".runtime/brand")).sort()).toEqual(
      [MARKER, "brand", "public"].sort(),
    );
    expect(await read(".runtime/brand/brand/file.txt")).toBe("new");
    expect(existsSync(at(".runtime/brand/brand/components"))).toBe(false);
  });

  it("runtimeDir 還指著舊的品牌目錄 → 報錯說明新的意義,舊檔案不動", async () => {
    const { write, at, ctxOf } = await setup();
    await oldLayout(write);
    const ctx = ctxOf("a", { runtimeDir: "./.runtime/brand" });

    await expect(createShadow(ctx, {})).rejects.toThrow(
      /holds the runtime files of an older version.*one directory per brand.*vite-brand migrate/s,
    );
    expect(existsSync(at(".runtime/brand/file.txt"))).toBe(true);
    expect(existsSync(at(".runtime/brand/a"))).toBe(false);
  });

  it("publicRuntimeDir 選項已移除 → 報錯,設成 undefined 也一樣(選項還寫在設定裡)", async () => {
    const { ctxOf } = await setup();
    for (const value of ["./.runtime/public", undefined]) {
      expect(() => ctxOf("a", { publicRuntimeDir: value } as object)).toThrow(
        /publicRuntimeDir option was removed.*<runtimeDir>\/<brand>\/public/,
      );
    }
  });
});

describe("findRuntimePath:CSS 裡用路徑指進合成目錄", () => {
  const root = path.resolve("/proj");
  const ctx = resolveOptions({}, { VITE_BRAND: "client" }, root);
  const css = path.join(root, "src/style.css");
  const find = (code: string, file = css) => findRuntimePath(code, file, ctx);

  it("舊寫法(.runtime/brand)與指到其他品牌目錄的路徑會被找出來", () => {
    expect(find(`@source "../.runtime/brand";`)).toBe(
      `@source "../.runtime/brand"`,
    );
    expect(find(`a{}\n@import '../.runtime/brand/tailwind.css';`)).toBe(
      `@import '../.runtime/brand/tailwind.css'`,
    );
    expect(find(`@source not "../.runtime/other/brand";`)).toBe(
      `@source not "../.runtime/other/brand"`,
    );
    // 絕對路徑
    const abs = path.join(root, ".runtime/brand").replaceAll("\\", "/");
    expect(find(`@source "${abs}";`)).toBe(`@source "${abs}"`);
    // 合成目錄的根目錄本身
    expect(find(`@source "../.runtime";`)).toBe(`@source "../.runtime"`);
  });

  it("當前品牌目錄裡的路徑、alias、套件、專案其他路徑都不算", () => {
    for (const code of [
      `@source "../.runtime/client/brand";`,
      `@source "@brand";`,
      `@import "@brand/tailwind.css";`,
      `@import "tailwindcss";`,
      `@source "../src";`,
      `@source "../.runtime-notes";`, // 只是名稱開頭相同
      `.a { content: "../.runtime/brand"; }`,
    ]) {
      expect(find(code)).toBeUndefined();
    }
    // 品牌自己的 CSS 在合成目錄裡,用相對路徑互相引用
    expect(
      find(
        `@import "./tokens.css";`,
        path.join(root, ".runtime/client/brand/theme.css"),
      ),
    ).toBeUndefined();
  });
});

describe("真正的建置", { timeout: 60_000 }, () => {
  const project = async () => {
    const root = realpathSync.native(await tempDir("vpt-pbb-"));
    const write = async (rel: string, content: string) => {
      await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
      await fs.writeFile(path.join(root, rel), content);
    };
    await write(
      "index.html",
      `<script type="module" src="/src/main.js"></script>`,
    );
    await write(
      "src/main.js",
      `import "./style.css";\nimport name from "@brand/name.js";\nconsole.log(name);\n`,
    );
    await write("src/style.css", `@import "@brand/theme.css";`);
    for (const brand of ["a", "b", "c"]) {
      await write(
        `brands/${brand}/name.js`,
        `export default "brand-${brand}";`,
      );
      await write(
        `brands/${brand}/theme.css`,
        `.brand { content: "css-${brand}"; }`,
      );
      await write(`brands/${brand}/public/who.txt`, `public-${brand}`);
    }
    const buildBrand = (brand: string) =>
      build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [whiteLabel({ defaultBrand: brand })],
        build: { outDir: `dist/${brand}`, emptyOutDir: true },
      });
    /** dist/<brand> 裡所有檔案的內容(檔名帶 hash,所以只看內容) */
    const output = (brand: string) => {
      const dir = path.join(root, "dist", brand);
      return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => readFileSync(path.join(e.parentPath, e.name), "utf8"))
        .join("\n");
    };
    return { root, write, buildBrand, output };
  };

  it("三個品牌同時建置:每個輸出只有自己品牌的 JS、CSS 與 public", async () => {
    const { buildBrand, output } = await project();

    await Promise.all(["a", "b", "c"].map(buildBrand));

    for (const brand of ["a", "b", "c"]) {
      const out = output(brand);
      expect(out).toContain(`brand-${brand}`);
      expect(out).toContain(`css-${brand}`);
      expect(out).toContain(`public-${brand}`);
      for (const other of ["a", "b", "c"].filter((x) => x !== brand)) {
        expect(out).not.toContain(`brand-${other}`);
        expect(out).not.toContain(`css-${other}`);
        expect(out).not.toContain(`public-${other}`);
      }
      expect(out).not.toContain(MARKER);
    }
  });

  it("CSS 還用路徑指進合成目錄 → 建置失敗,訊息指出該改成 alias", async () => {
    const { write, buildBrand } = await project();

    await write("src/style.css", `@import "../.runtime/brand/theme.css";`);
    await expect(buildBrand("a")).rejects.toThrow(
      /refers to the runtime directory by path: @import "\.\.\/\.runtime\/brand\/theme\.css".*@import "@brand\/<file>";.*vite-brand migrate/s,
    );

    await write(
      "src/style.css",
      `@import "@brand/theme.css";\n@source "../.runtime/brand";`,
    );
    await expect(buildBrand("a")).rejects.toThrow(
      /@source "\.\.\/\.runtime\/brand".*@source "@brand";/s,
    );
  });
});
