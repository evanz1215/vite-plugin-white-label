/**
 * Tailwind v4 的 `@source` 可以寫 @brand 系列 alias。
 *
 * Tailwind 自己解析 @source,alias 沒被換成路徑時不會報錯,只是掃不到品牌檔案、
 * 少產生 class —— 所以除了單元測試,還用真正的 Tailwind 建置確認產出的 CSS。
 */
import { describe, expect, it } from "vitest";
import fs from "fs/promises";
import { readdirSync, readFileSync, realpathSync } from "fs";
import path from "path";
import tailwindcss from "@tailwindcss/vite";
import { build, type Plugin } from "vite";
import { whiteLabel } from "../src";
import { aliasPlugin, rewriteSourceAliases } from "../src/plugins/alias";
import { resolveOptions } from "../src/options";
import { tempDir } from "./helpers";

const ALIASES = {
  "@brand": "/app/.runtime/brand",
  "@brand-components": "/app/.runtime/brand/components",
  "@shared": "/app/src/shared",
  // 名稱含斜線、且是另一個 alias 的子路徑:要比 @shared 優先
  "@shared/icons": "/app/vendor/icons",
  "@pkg": "some-package", // 不是絕對路徑:不處理
};
// Windows 上 "/app/..." 不算絕對路徑,測試用的 alias 值改成帶磁碟代號
const abs = (p: string) => (process.platform === "win32" ? `C:${p}` : p);
const aliases = Object.fromEntries(
  Object.entries(ALIASES).map(([k, v]) => [k, v.startsWith("/") ? abs(v) : v]),
);

describe("rewriteSourceAliases", () => {
  it("alias 本身、子路徑、not、單引號都換成絕對路徑", () => {
    expect(
      rewriteSourceAliases(
        [
          `@source "@brand";`,
          `@source '@brand/views';`,
          `@source not "@brand/legacy";`,
          `@source "@shared/**/*.vue";`,
        ].join("\n"),
        aliases,
      ),
    ).toBe(
      [
        `@source "${abs("/app/.runtime/brand")}";`,
        `@source '${abs("/app/.runtime/brand/views")}';`,
        `@source not "${abs("/app/.runtime/brand/legacy")}";`,
        `@source "${abs("/app/src/shared/**/*.vue")}";`,
      ].join("\n"),
    );
  });

  it("@brand-components 不會被當成 @brand;名稱含斜線的 alias 比它的前綴優先", () => {
    expect(rewriteSourceAliases(`@source "@brand-components";`, aliases)).toBe(
      `@source "${abs("/app/.runtime/brand/components")}";`,
    );
    expect(rewriteSourceAliases(`@source "@shared/icons/svg";`, aliases)).toBe(
      `@source "${abs("/app/vendor/icons/svg")}";`,
    );
    // @brand-x 不是任何 alias,也不是 @brand 的子路徑
    expect(
      rewriteSourceAliases(`@source "@brand-x";`, aliases),
    ).toBeUndefined();
  });

  it("不是 alias 的路徑、套件名 alias、inline()、其他 at-rule 都不動", () => {
    for (const css of [
      `@source "../src";`,
      `@source "@pkg/dist";`,
      `@source inline("@brand");`,
      `@import "@brand/tailwind.css";`,
      `.a { content: "@brand"; }`,
    ]) {
      expect(rewriteSourceAliases(css, aliases)).toBeUndefined();
    }
  });
});

describe("alias plugin 的 transform hook", () => {
  const setup = async () => {
    const root = await tempDir("vpt-alias-");
    const ctx = resolveOptions(
      { aliases: { "@shared": "./src/shared" } },
      {},
      root,
    );
    const plugin = aliasPlugin(() => ctx);
    const transform = plugin.transform as {
      order: string;
      handler: (code: string, id: string) => unknown;
    };
    return { ctx, transform };
  };

  it("order 是 pre:不管 plugin 在設定檔裡的先後,都排在 Tailwind 之前", async () => {
    const { transform } = await setup();
    expect(transform.order).toBe("pre");
  });

  it("只處理 CSS(.css、帶 query、SFC 的 style 區塊),其他模組不動", async () => {
    const { ctx, transform } = await setup();
    const css = `@source "@brand";`;
    const expected = {
      code: `@source "${ctx.runtimeDir.replaceAll("\\", "/")}";`,
      map: null,
    };
    for (const id of [
      "/app/src/style.css",
      "/app/src/style.css?direct",
      "/app/src/App.vue?vue&type=style&index=0&lang.css",
      // lang.css 不在結尾(後面還有其他參數)
      "/app/src/App.vue?vue&type=style&index=0&lang.css&inline",
    ]) {
      expect(transform.handler(css, id)).toEqual(expected);
    }
    for (const id of ["/app/src/main.ts", "/app/src/App.vue", "/app/a.scss"]) {
      expect(transform.handler(css, id)).toBeUndefined();
    }
    // 沒有可換的內容:不回傳,Vite 沿用原本的程式碼
    expect(transform.handler(`a{}`, "/app/src/style.css")).toBeUndefined();
  });
});

describe("真正的 Tailwind 建置", { timeout: 60_000 }, () => {
  /**
   * 品牌 client(extends base)的元件用了一個只有它用到的 class;
   * base 的元件用另一個。兩者都只出現在品牌檔案裡,src/ 沒有。
   */
  const setup = async () => {
    // Tailwind 與 Vite 都會把路徑轉成真實路徑(Windows runner 的 8.3 短檔名)
    const root = realpathSync.native(await tempDir("vpt-tw-"));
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
      `import "./style.css";\nimport a from "@brand/a.js";\nimport b from "@brand/b.js";\nconsole.log(a, b, "mt-[11px] bg-brand");\n`,
    );
    // `@import "tailwindcss"` 從專案目錄往上找 node_modules,暫存目錄裡沒有:
    // 把本 repo 安裝的 tailwindcss 連結進去(Windows 用 junction,不需要權限)
    await fs.mkdir(path.join(root, "node_modules"));
    await fs.symlink(
      realpathSync.native(path.resolve("node_modules/tailwindcss")),
      path.join(root, "node_modules/tailwindcss"),
      "junction",
    );
    await write("brands/base/config.jsonc", `{}`);
    await write(
      "brands/base/tailwind.css",
      `@theme { --color-brand: #123456; }`,
    );
    await write("brands/base/a.js", `export default "pl-[23px]";`);
    await write("brands/base/b.js", `export default "pr-[29px]";`);
    await write("brands/client/config.jsonc", `{ "extends": "base" }`);
    await write("brands/client/a.js", `export default "pt-[31px]";`);
    // 另一個品牌:它的 class 不該出現在 client 的 CSS 裡
    await write("brands/other/config.jsonc", `{}`);
    await write("brands/other/a.js", `export default "pb-[37px]";`);

    const buildWith = async (css: string, plugins: Plugin[][]) => {
      await write("src/style.css", css);
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins,
        build: { emptyOutDir: true },
      });
      const dir = path.join(root, "dist/assets");
      return readdirSync(dir)
        .filter((f) => f.endsWith(".css"))
        .map((f) => readFileSync(path.join(dir, f), "utf8"))
        .join("\n");
    };
    return { buildWith };
  };

  const CSS = [
    `@import "tailwindcss" source(none);`,
    `@import "@brand/tailwind.css";`,
    `@source "../src";`,
    `@source "@brand";`,
  ].join("\n");

  /** class 名稱在 CSS 裡會被跳脫:pt-[31px] → .pt-\[31px\] */
  const has = (css: string, px: number) => css.includes(`${px}px`);

  it.each([
    ["whiteLabel 排在 Tailwind 後面", false],
    ["whiteLabel 排在 Tailwind 前面", true],
  ])("%s:掃到目前品牌與繼承來的檔案,掃不到其他品牌", async (_name, first) => {
    const { buildWith } = await setup();
    const wl = whiteLabel({ defaultBrand: "client" });
    const tw = tailwindcss() as Plugin[];
    const css = await buildWith(CSS, first ? [wl, tw] : [tw, wl]);

    expect(has(css, 11)).toBe(true); // src/
    expect(has(css, 31)).toBe(true); // 品牌自己的檔案
    expect(has(css, 29)).toBe(true); // 從 base 繼承來的檔案
    expect(has(css, 23)).toBe(false); // base 的 a.js 被品牌覆蓋,不在 runtime 目錄裡
    expect(has(css, 37)).toBe(false); // 其他品牌
    // @import "@brand/tailwind.css" 的 token(src/ 用了 bg-brand 才會輸出)
    expect(css).toContain("#123456");
  });
});
