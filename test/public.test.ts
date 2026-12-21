/**
 * public 目錄的逐檔合併:品牌 → extends 品牌 → 專案的 public。
 * 經過 Vite 真正的 resolveConfig / build,驗證 Vite 拿到的目錄與裡面的檔案。
 */
import { describe, expect, it } from "vitest";
import fs from "fs/promises";
import { existsSync, readFileSync, realpathSync } from "fs";
import path from "path";
import { build, normalizePath, resolveConfig, type UserConfig } from "vite";
import { whiteLabel, type BrandOptions } from "../src";
import {
  createPublicShadow,
  createWatchHandler,
  MARKER,
  servedPublicDir,
} from "../src/plugins/shadow";
import { readBrandConfig, resolveOptions } from "../src/options";
import { tempDir } from "./helpers";

/**
 * 專案 public:a.png、b.png、sub/s.png
 * base 品牌 public:d.png、b.png
 * client 品牌(extends base)public:b.png、c.png
 * 每個檔案的內容是「來源/檔名」,讀內容就知道合成目錄連到哪一層
 */
const setup = async () => {
  // Vite 會把 publicDir 轉成真實路徑;Windows runner 的暫存目錄是 8.3 短檔名
  const root = realpathSync.native(await tempDir("vpt-public-"));
  const write = async (rel: string, content = rel) => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  };
  await write("public/a.png", "project/a");
  await write("public/b.png", "project/b");
  await write("public/sub/s.png", "project/s");
  await write("brands/base/config.jsonc", `{ "title": "Base" }`);
  await write("brands/base/public/b.png", "base/b");
  await write("brands/base/public/d.png", "base/d");
  await write("brands/client/config.jsonc", `{ "extends": "base" }`);
  await write("brands/client/public/b.png", "client/b");
  await write("brands/client/public/c.png", "client/c");

  const resolveIn = (options: BrandOptions, user: UserConfig = {}) =>
    resolveConfig(
      {
        ...user,
        plugins: [whiteLabel({ defaultBrand: "client", ...options })],
        root,
        configFile: false,
        logLevel: "silent",
      },
      "serve",
    );

  /** 合成目錄的內容:相對路徑 → 檔案內容 */
  const contents = async (dir: string) => {
    const out: Record<string, string> = {};
    for (const f of await fs.readdir(dir, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!f.isFile()) continue;
      const abs = path.join(f.parentPath, f.name);
      out[normalizePath(path.relative(dir, abs))] = readFileSync(abs, "utf8");
    }
    return out;
  };

  /** 解析設定(會建好合成目錄),回傳 Vite 的 publicDir 與其內容 */
  const publicOf = async (options: BrandOptions = {}, user?: UserConfig) => {
    const config = await resolveIn(options, user);
    return {
      publicDir: config.publicDir,
      files: await contents(config.publicDir),
    };
  };

  const at = (rel: string) => normalizePath(path.join(root, rel));
  return { root, write, publicOf, contents, at };
};

describe("public 目錄合併(經 Vite resolveConfig)", () => {
  it("預設 merge:品牌 → extends → 專案逐檔合併,publicDir 指向合成目錄", async () => {
    const { publicOf, at } = await setup();
    const { publicDir, files } = await publicOf();
    expect(publicDir).toBe(at(".runtime/public/public"));
    expect(files).toEqual({
      "a.png": "project/a", // 只有專案有
      "b.png": "client/b", // 三層都有:品牌優先
      "c.png": "client/c",
      "d.png": "base/d", // 繼承來源
      "sub/s.png": "project/s",
    });
  });

  it("所有權 marker 不在 Vite 的 publicDir 裡(建置時會被複製進網站)", async () => {
    const { publicOf, at } = await setup();
    const { publicDir } = await publicOf();
    expect(existsSync(path.join(publicDir, MARKER))).toBe(false);
    expect(existsSync(path.join(at(".runtime/public"), MARKER))).toBe(true);
  });

  it("使用者設定的 publicDir 是專案那一層;publicDir: false 就沒有專案層", async () => {
    const { publicOf, write } = await setup();
    await write("static/x.png", "static/x");
    expect((await publicOf({}, { publicDir: "static" })).files).toEqual({
      "b.png": "client/b",
      "c.png": "client/c",
      "d.png": "base/d",
      "x.png": "static/x",
    });
    expect((await publicOf({}, { publicDir: false })).files).toEqual({
      "b.png": "client/b",
      "c.png": "client/c",
      "d.png": "base/d",
    });
  });

  it('品牌 config 的 "brand" 略過專案層,"replace" 只用品牌自己的', async () => {
    const { publicOf, write } = await setup();
    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "public": "brand" }`,
    );
    expect((await publicOf()).files).toEqual({
      "b.png": "client/b",
      "c.png": "client/c",
      "d.png": "base/d",
    });

    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "public": "replace" }`,
    );
    expect((await publicOf()).files).toEqual({
      "b.png": "client/b",
      "c.png": "client/c",
    });
  });

  it("plugin 的 public 是預設值,品牌 config 可以覆蓋回 merge", async () => {
    const { publicOf, write } = await setup();
    expect((await publicOf({ public: "replace" })).files).toEqual({
      "b.png": "client/b",
      "c.png": "client/c",
    });

    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "public": "merge" }`,
    );
    expect(Object.keys((await publicOf({ public: "replace" })).files)).toEqual(
      expect.arrayContaining(["a.png", "d.png"]),
    );
  });

  it("extends 品牌的 public 設定不會被繼承", async () => {
    const { publicOf, write } = await setup();
    await write(
      "brands/base/config.jsonc",
      `{ "public": "replace", "publicExclude": ["a.png"] }`,
    );
    expect(Object.keys((await publicOf()).files).sort()).toEqual([
      "a.png",
      "b.png",
      "c.png",
      "d.png",
      "sub/s.png",
    ]);
  });

  it("publicExclude:plugin 的清單加上品牌的清單,支援 glob", async () => {
    const { publicOf, write } = await setup();
    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "publicExclude": ["sub/**"] }`,
    );
    expect((await publicOf({ publicExclude: ["a.png"] })).files).toEqual({
      "b.png": "client/b",
      "c.png": "client/c",
      "d.png": "base/d",
    });
  });

  it("沒有任何 public 目錄時,合成目錄是空的", async () => {
    const { publicOf, root } = await setup();
    await fs.rm(path.join(root, "public"), { recursive: true });
    await fs.rm(path.join(root, "brands/base/public"), { recursive: true });
    await fs.rm(path.join(root, "brands/client/public"), { recursive: true });
    expect((await publicOf()).files).toEqual({});
  });

  it(".DS_Store 不進合成目錄;public 底下名為 public 的子目錄照常保留", async () => {
    const { publicOf, write } = await setup();
    await write("brands/client/public/.DS_Store");
    await write("public/docs/public/p.png", "project/p");
    const { files } = await publicOf();
    expect(files[".DS_Store"]).toBeUndefined();
    expect(files["docs/public/p.png"]).toBe("project/p");
  });

  it("設定值打錯字會明確報錯", async () => {
    const { write, publicOf } = await setup();
    await expect(publicOf({ public: "merg" as never })).rejects.toThrow(
      'public in the whiteLabel options must be one of "merge", "brand", "replace"',
    );
    await expect(publicOf({ publicExclude: "a.png" as never })).rejects.toThrow(
      "publicExclude in the whiteLabel options",
    );

    await write("brands/client/config.jsonc", `{ "public": "copy" }`);
    await expect(publicOf()).rejects.toThrow("public in brand client");
    await write("brands/client/config.jsonc", `{ "publicExclude": [1] }`);
    await expect(publicOf()).rejects.toThrow("publicExclude in brand client");
  });

  it("publicDir 包含合成目錄(例如設成專案根目錄)會明確報錯", async () => {
    const { publicOf } = await setup();
    await expect(publicOf({}, { publicDir: "." })).rejects.toThrow(
      "is inside the public directory",
    );
  });

  it("前端拿到的 config 不含 public 與 publicExclude", async () => {
    const { write, root } = await setup();
    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "public": "brand", "publicExclude": ["a.png"], "x": 1 }`,
    );
    const plugins = whiteLabel({ defaultBrand: "client" });
    await resolveConfig(
      { plugins, root, configFile: false, logLevel: "silent" },
      "serve",
    );
    const virtual = plugins.find((p) => p.name.endsWith(":virtual"))!;
    const code = (virtual.load as Function)("\0virtual:white-label") as string;
    expect(code).toContain('"x":1');
    expect(code).not.toContain("publicExclude");
    expect(code).not.toContain('"public"');
  });
});

describe("建置", () => {
  it("dist 包含合併後的 public 檔案,不含 marker", async () => {
    const { root, write } = await setup();
    await write("index.html", "<!doctype html><title>t</title>");
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [whiteLabel({ defaultBrand: "client" })],
    });
    const dist = (rel: string) => path.join(root, "dist", rel);
    expect(readFileSync(dist("a.png"), "utf8")).toBe("project/a");
    expect(readFileSync(dist("b.png"), "utf8")).toBe("client/b");
    expect(readFileSync(dist("d.png"), "utf8")).toBe("base/d");
    expect(existsSync(dist(MARKER))).toBe(false);
  });
});

describe("dev:來源變動時同步合成目錄", () => {
  const devSetup = async () => {
    const base = await setup();
    const ctx = resolveOptions({ defaultBrand: "client" }, {}, base.root);
    let config = readBrandConfig(ctx.brandsDir, ctx.brand);
    await createPublicShadow(ctx, config);
    const watch = createWatchHandler(ctx, config, {
      reload: () => {},
      fullReload: () => {},
      removed: () => {},
    });
    const served = servedPublicDir(ctx);
    const event = (evt: string, rel: string) =>
      watch.enqueue(evt, path.join(base.root, rel));
    const files = () => base.contents(served);
    return { ...base, ctx, event, files, served };
  };

  it("品牌新增、修改、刪除;刪除後退回下一層", async () => {
    const { write, root, event, files } = await devSetup();

    // 新增:只有品牌有的新檔案
    await write("brands/client/public/new.png", "client/new");
    await event("add", "brands/client/public/new.png");
    expect((await files())["new.png"]).toBe("client/new");

    // 品牌覆蓋專案的 a.png
    await write("brands/client/public/a.png", "client/a");
    await event("add", "brands/client/public/a.png");
    expect((await files())["a.png"]).toBe("client/a");

    // 刪掉品牌的 b.png:退回 base 的
    await fs.rm(path.join(root, "brands/client/public/b.png"));
    await event("unlink", "brands/client/public/b.png");
    expect((await files())["b.png"]).toBe("base/b");

    // 再刪掉 base 的 b.png:退回專案的
    await fs.rm(path.join(root, "brands/base/public/b.png"));
    await event("unlink", "brands/base/public/b.png");
    expect((await files())["b.png"]).toBe("project/b");

    // 刪掉只有品牌有的檔案:從合成目錄移除
    await fs.rm(path.join(root, "brands/client/public/new.png"));
    await event("unlink", "brands/client/public/new.png");
    expect((await files())["new.png"]).toBeUndefined();
  });

  it("專案的 public 變動:沒被覆蓋的檔案跟著更新,被品牌覆蓋的不受影響", async () => {
    const { write, root, event, files } = await devSetup();

    // 原子寫入(換 inode)後的 change:重新連結
    await fs.rm(path.join(root, "public/a.png"));
    await write("public/a.png", "project/a2");
    await event("change", "public/a.png");
    expect((await files())["a.png"]).toBe("project/a2");

    // 被品牌覆蓋的 b.png:專案的變動不影響
    await fs.rm(path.join(root, "public/b.png"));
    await event("unlink", "public/b.png");
    expect((await files())["b.png"]).toBe("client/b");
  });

  it("排除的檔案即使在 dev 期間新增也不會出現", async () => {
    const base = await setup();
    const ctx = resolveOptions(
      { defaultBrand: "client", publicExclude: ["*.tmp"] },
      {},
      base.root,
    );
    const config = readBrandConfig(ctx.brandsDir, ctx.brand);
    await createPublicShadow(ctx, config);
    const watch = createWatchHandler(ctx, config, {
      reload: () => {},
      fullReload: () => {},
      removed: () => {},
    });
    await base.write("brands/client/public/x.tmp");
    await watch.enqueue(
      "add",
      path.join(base.root, "brands/client/public/x.tmp"),
    );
    expect(existsSync(path.join(servedPublicDir(ctx), "x.tmp"))).toBe(false);
  });

  it("改品牌 config.jsonc 的 public 設定:合成目錄整個重建", async () => {
    const { write, event, files } = await devSetup();
    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "public": "replace" }`,
    );
    await event("change", "brands/client/config.jsonc");
    expect(await files()).toEqual({ "b.png": "client/b", "c.png": "client/c" });
  });
});
