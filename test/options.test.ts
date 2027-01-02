import { describe, expect, it } from "vitest";
import fs from "fs/promises";
import path from "path";
import {
  normalizePath,
  readBrandConfig,
  resolveOptions,
  resolveTitle,
} from "../src/options";
import { tempDir } from "./helpers";

describe("resolveOptions", () => {
  const root = "/proj";

  it("預設值:路徑解析為絕對、brand 讀 VITE_BRAND、tailwind 關閉", () => {
    const ctx = resolveOptions({}, { VITE_BRAND: "client" }, root);

    expect(ctx.brandsDir).toBe(path.resolve(root, "./brands"));
    // 每個品牌自己的合成目錄:品牌檔案與 public 各一個子目錄
    expect(ctx.runtimeRoot).toBe(path.resolve(root, "./.runtime"));
    expect(ctx.brandRuntimeDir).toBe(path.resolve(root, "./.runtime/client"));
    expect(ctx.runtimeDir).toBe(path.resolve(root, "./.runtime/client/brand"));
    expect(ctx.publicRuntimeDir).toBe(
      path.resolve(root, "./.runtime/client/public"),
    );
    expect(ctx.brand).toBe("client");
    expect(ctx.ignore).toEqual([".DS_Store", "/public/"]);
    expect(ctx.tailwind).toBe(false);
    expect(ctx.aliases).toEqual({});
  });

  it("自訂 envKey 與 defaultBrand fallback", () => {
    expect(
      resolveOptions({ envKey: "MY_BRAND" }, { MY_BRAND: "a" }, root).brand,
    ).toBe("a");
    expect(resolveOptions({ defaultBrand: "base" }, {}, root).brand).toBe(
      "base",
    );
    expect(resolveOptions({}, {}, root).brand).toBe("default");
  });

  it("品牌變數有寫但沒填值時,錯誤要指出是哪個變數,不默默退回 defaultBrand", () => {
    for (const value of ["", "  "]) {
      expect(() =>
        resolveOptions({ defaultBrand: "base" }, { VITE_BRAND: value }, root),
      ).toThrow("VITE_BRAND is set but empty");
    }
    expect(() =>
      resolveOptions({ envKey: "MY_BRAND" }, { MY_BRAND: "" }, root),
    ).toThrow("MY_BRAND is set but empty");
  });

  it("tailwind:true 與空物件用預設 presetPath,presetPath 可自訂", () => {
    const preset = (tailwind: boolean | { presetPath?: string }) => {
      const tw = resolveOptions({ tailwind }, {}, root).tailwind;
      return tw ? tw.presetPath : tw;
    };

    const defaultPath = path.resolve(root, "./.brand-env/tailwind.preset.ts");
    expect(preset(true)).toBe(defaultPath);
    expect(preset({})).toBe(defaultPath);
    expect(preset({ presetPath: "./tw/preset.ts" })).toBe(
      path.resolve(root, "./tw/preset.ts"),
    );
    expect(preset(false)).toBe(false);
  });

  it("自訂 brandsDir / runtimeDir / ignore / aliases", () => {
    const ctx = resolveOptions(
      {
        brandsDir: "./skins",
        runtimeDir: "./.tmp/t",
        ignore: ["x/"],
        aliases: { "@stores": "./src/stores" },
      },
      {},
      root,
    );

    expect(ctx.brandsDir).toBe(path.resolve(root, "./skins"));
    // runtimeDir 選項是根目錄,品牌目錄在它底下
    expect(ctx.runtimeRoot).toBe(path.resolve(root, "./.tmp/t"));
    expect(ctx.runtimeDir).toBe(path.resolve(root, "./.tmp/t/default/brand"));
    expect(ctx.ignore).toEqual(["x/"]);
    expect(ctx.aliases).toEqual({
      "@stores": path.resolve(root, "./src/stores"),
    });
  });

  it("aliases:相對路徑以 root 解析,套件名與絕對路徑原樣保留", () => {
    const abs = path.resolve(root, "abs/dir");
    const ctx = resolveOptions(
      {
        aliases: {
          "@up": "../shared",
          "@dot": ".",
          "@pkg": "lodash-es",
          "@scoped": "@org/pkg",
          "@abs": abs,
          "@dotfile": ".hidden",
        },
      },
      {},
      root,
    );

    expect(ctx.aliases).toEqual({
      "@up": path.resolve(root, "../shared"),
      "@dot": path.resolve(root),
      "@pkg": "lodash-es",
      "@scoped": "@org/pkg",
      "@abs": abs,
      "@dotfile": ".hidden",
    });
  });
});

describe("readBrandConfig", () => {
  it("讀 config.jsonc(可含註解),沒有時 fallback 到 config.json,都沒有回傳 {}", async () => {
    const root = await tempDir("vpt-opt-");
    const write = async (rel: string, content: string) => {
      const p = path.join(root, rel);
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, content);
    };

    await write(
      "brands/a/config.jsonc",
      `{\n  // 註解\n  "title": "A",\n  "extends": "base",\n}`,
    );
    await write("brands/a/config.json", `{ "title": "ignored" }`); // jsonc 優先
    await write("brands/b/config.json", `{ "title": "B" }`);
    await fs.mkdir(path.join(root, "brands/c"), { recursive: true });

    const brandsDir = path.join(root, "brands");
    expect(readBrandConfig(brandsDir, "a")).toEqual({
      title: "A",
      extends: "base",
    });
    expect(readBrandConfig(brandsDir, "b")).toEqual({ title: "B" });
    expect(readBrandConfig(brandsDir, "c")).toEqual({});
    expect(readBrandConfig(brandsDir, "missing")).toEqual({});
  });
});

describe("resolveTitle", () => {
  it("自己的 title 優先,沒有時沿用 extends 品牌的,都沒有回傳 undefined", async () => {
    const root = await tempDir("vpt-title-");
    const brandsDir = path.join(root, "brands");
    await fs.mkdir(path.join(brandsDir, "base"), { recursive: true });
    await fs.writeFile(
      path.join(brandsDir, "base/config.jsonc"),
      `{ "title": "Base" }`,
    );

    expect(resolveTitle(brandsDir, "a", { title: "A", extends: "base" })).toBe(
      "A",
    );
    expect(resolveTitle(brandsDir, "a", { extends: "base" })).toBe("Base");
    expect(resolveTitle(brandsDir, "a", {})).toBeUndefined();
    // extends 的品牌不存在也不丟錯
    expect(
      resolveTitle(brandsDir, "a", { extends: "missing" }),
    ).toBeUndefined();
  });
});

describe("normalizePath", () => {
  it("反斜線統一成 posix 分隔符", () => {
    expect(normalizePath("a\\b\\c.vue")).toBe("a/b/c.vue");
    expect(normalizePath("a/b/c.vue")).toBe("a/b/c.vue");
  });
});
