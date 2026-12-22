/**
 * 用真的 Vite 建置驗證合成結果:都是「不報錯、但結果不對」的情況,只測內部函式看不出來。
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import fs from "fs/promises";
import { existsSync, readdirSync, readFileSync, realpathSync } from "fs";
import path from "path";
import { build, type InlineConfig } from "vite";
import { whiteLabel } from "../src";
import { createBrand, listBrands, switchBrand } from "../src/cli/actions";
import { assertSafeOutDir } from "../src/cli/build";
import { run } from "../src/cli/run";
import { Writable } from "stream";
import { tempDir } from "./helpers";

afterEach(() => vi.unstubAllEnvs());

const project = async (files: Record<string, string>) => {
  const root = realpathSync.native(await tempDir("vpt-audit-"));
  const write = async (rel: string, content: string) => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  };
  const all = {
    "package.json": `{ "type": "module" }`,
    "index.html": `<!doctype html><html><head><title>%VITE_TITLE%</title></head><body><script type="module" src="/main.js"></script></body></html>`,
    "main.js": "",
    "brands/base/a.js": `export default "A1";`,
    "brands/client/config.jsonc": `{ "extends": "base", "title": "T" }`,
    ...files,
  };
  for (const [rel, content] of Object.entries(all)) await write(rel, content);
  const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");
  /** dist 裡所有 JS、CSS 的內容 */
  const bundle = () => {
    const dir = path.join(root, "dist/assets");
    if (!existsSync(dir)) return "";
    return readdirSync(dir)
      .map((f) => readFileSync(path.join(dir, f), "utf8"))
      .join("\n");
  };
  const viteConfig: InlineConfig = {
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [whiteLabel({ defaultBrand: "client" })],
  };
  return { root, write, read, bundle, viteConfig };
};

describe("合成結果", { timeout: 30_000 }, () => {
  it("品牌裡較深的 public/ 是一般檔案;最上層的 public/ 才不進品牌目錄", async () => {
    const p = await project({
      "main.js": `import "@brand/views/public/Home.js";`,
      "brands/base/views/public/Home.js": `console.log("public-home");`,
      "brands/base/public/logo.svg": "logo",
    });
    await build(p.viteConfig);

    expect(p.bundle()).toContain("public-home");
    expect(p.read("dist/logo.svg")).toBe("logo");
    const brand = path.join(p.root, ".runtime/client/brand");
    expect(existsSync(path.join(brand, "public"))).toBe(false);
  });

  it("標題裡的 $ 照原樣輸出", async () => {
    const p = await project({
      "brands/client/config.jsonc": `{ "title": "Cash$$ A$&B" }`,
    });
    await build(p.viteConfig);
    expect(p.read("dist/index.html")).toContain(
      "<title>Cash$$ A$&amp;B</title>",
    );
  });

  it("只差大小寫的覆蓋檔:不分大小寫的檔案系統上,一定是品牌自己的贏", async () => {
    const p = await project({
      "brands/base/public/Logo.svg": "BASE",
      "brands/client/public/logo.svg": "CLIENT",
    });
    for (let i = 0; i < 8; i++) {
      await fs.rm(path.join(p.root, ".runtime"), {
        recursive: true,
        force: true,
      });
      await build(p.viteConfig);
      expect(p.read("dist/logo.svg")).toBe("CLIENT");
    }
    // 分大小寫的檔案系統(Linux)上是兩個不同的檔案,都要在
    const names = readdirSync(path.join(p.root, "dist"));
    const insensitive = existsSync(path.join(p.root, "DIST"));
    expect(names.filter((n) => n.toLowerCase() === "logo.svg").sort()).toEqual(
      insensitive ? ["logo.svg"] : ["Logo.svg", "logo.svg"],
    );
  });

  it("連結的檔案與目錄跟著走;指回上層的連結不會走不完", async () => {
    const p = await project({
      "main.js": `import "@brand/linked/s.js";`,
      "outside/s.js": `console.log("linked-dir");`,
      "outside/worker.js": "worker",
      "public/x.txt": "x",
    });
    const at = (rel: string) => path.join(p.root, rel);
    await fs.symlink(at("outside"), at("brands/base/linked"), "junction");
    await fs.symlink(at("brands/base"), at("brands/base/loop"), "junction");
    // Windows 沒有開發人員模式時不能建立檔案連結,其他平台一定要測到
    const linked = await fs
      .symlink("../outside/worker.js", at("public/worker.js"), "file")
      .then(
        () => true,
        (err) => {
          if (process.platform !== "win32") throw err;
          return false;
        },
      );
    await build(p.viteConfig);

    expect(p.bundle()).toContain("linked-dir");
    if (linked) expect(p.read("dist/worker.js")).toBe("worker");
  });
});

describe("vite build --watch", { timeout: 60_000 }, () => {
  it("就地修改、換檔存檔、新增與刪除覆蓋檔、CSS、public、標題都會重建", async () => {
    const p = await project({
      "main.js": `import a from "@brand/a.js"; import "./style.css"; console.log(a);`,
      "style.css": `@import "@brand/theme.css";`,
      "brands/base/theme.css": `.x { --v: css-one }`,
      "brands/base/public/logo.txt": "logo-one",
    });
    const watcher = await build({
      ...p.viteConfig,
      build: { watch: {}, minify: false },
    });
    if (!("on" in watcher)) throw new Error("expected a watcher");
    onTestFinished(() => watcher.close());
    let starts = 0;
    watcher.on("event", (e: { code: string }) => {
      if (e.code === "BUNDLE_START") starts++;
    });

    const until = (check: () => void) =>
      vi.waitFor(check, { timeout: 10_000, interval: 50 });
    const bundled = (text: string) =>
      until(() => expect(p.bundle()).toContain(text));
    await bundled("A1");

    await p.write("brands/base/a.js", `export default "IN-PLACE";`);
    await bundled("IN-PLACE");

    await p.write("tmp.js", `export default "ATOMIC";`);
    await fs.rename(
      path.join(p.root, "tmp.js"),
      path.join(p.root, "brands/base/a.js"),
    );
    await bundled("ATOMIC");

    await p.write("brands/client/a.js", `export default "OVERRIDE";`);
    await bundled("OVERRIDE");

    await fs.rm(path.join(p.root, "brands/client/a.js"));
    await bundled("ATOMIC");

    await p.write("brands/base/theme.css", `.x { --v: css-two }`);
    await bundled("css-two");

    await p.write("brands/base/public/logo.txt", "logo-two");
    await until(() => expect(p.read("dist/logo.txt")).toBe("logo-two"));

    await p.write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "title": "New" }`,
    );
    await until(() =>
      expect(p.read("dist/index.html")).toContain("<title>New</title>"),
    );

    // 沒有變動就要停下來,不能自己觸發自己
    await new Promise((r) => setTimeout(r, 1000));
    const settled = starts;
    await new Promise((r) => setTimeout(r, 1500));
    expect(starts).toBe(settled);
  });
});

describe(
  "vite build --watch 與 Tailwind v3 preset",
  { timeout: 30_000 },
  () => {
    it("品牌的 tailwind.config.ts 改了,preset 跟著更新", async () => {
      const p = await project({
        "brands/base/tailwind.config.ts": "export default { a: 1 };",
      });
      const watcher = await build({
        ...p.viteConfig,
        plugins: [whiteLabel({ defaultBrand: "client", tailwind: true })],
        build: { watch: {} },
      });
      if (!("on" in watcher)) throw new Error("expected a watcher");
      onTestFinished(() => watcher.close());
      const preset = (text: string) =>
        vi.waitFor(
          () => expect(p.read(".brand-env/tailwind.preset.ts")).toContain(text),
          { timeout: 10_000 },
        );
      await preset("a: 1");
      await vi.waitFor(
        () => expect(p.read("dist/index.html")).toContain("<title>T</title>"),
        { timeout: 10_000 },
      );
      await p.write(
        "brands/base/tailwind.config.ts",
        "export default { a: 2 };",
      );
      await preset("a: 2");
    });
  },
);

describe("CLI", () => {
  const cli = async (root: string, ...argv: string[]) => {
    let text = "";
    const output = new Writable({
      write: (chunk, _enc, done) => {
        text += chunk;
        done();
      },
    });
    const cwd = process.cwd();
    process.chdir(root);
    try {
      await run(argv, { output });
    } finally {
      process.chdir(cwd);
    }
    return text;
  };

  it("build 拒絕會清掉原始碼的 --out-dir,檔案都還在", async () => {
    const p = await project({ "docs/guide.md": "keep" });
    await fs.mkdir(path.join(p.root, "brands/docs"));

    await expect(cli(p.root, "build", "docs", "-o", ".")).rejects.toThrow(
      "it is the project root",
    );
    await expect(cli(p.root, "build", "base", "-o", "brands")).rejects.toThrow(
      "it overlaps brands",
    );
    expect(p.read("docs/guide.md")).toBe("keep");
    expect(p.read("brands/base/a.js")).toContain("A1");
  });

  it("--out-dir 的判斷:原始碼目錄不行,專用的目錄可以", () => {
    const cwd = path.resolve("/project");
    const brandsDir = path.join(cwd, "packages/brands");
    const check = (outDir: string, ...brands: string[]) =>
      assertSafeOutDir(cwd, outDir, brandsDir, brands);

    for (const bad of [
      ".",
      "./dist/..",
      "src",
      "public",
      "packages/brands",
      "packages/brands/x",
    ]) {
      expect(() => check(bad, "base"), bad).toThrow("is not safe");
    }
    // <out-dir>/<brand> 包住品牌目錄
    expect(() => check("packages", "brands")).toThrow("is not safe");
    for (const ok of [
      "dist",
      "build/out",
      "app/dist",
      "src-dist",
      "packages",
    ]) {
      expect(check(ok, "base"), ok).toBe(path.join(cwd, ok));
    }
  });

  it("switch:同一個 key 有好幾行、有 export 或空白時,Vite 讀到的都是新品牌", async () => {
    const p = await project({});
    const envFile = path.join(p.root, ".env.development");
    const ctx = {
      brandsDir: path.join(p.root, "brands"),
      envFile,
      envKey: "VITE_BRAND",
    };
    await p.write(
      ".env.development",
      "# VITE_BRAND=x\r\nVITE_BRAND=client\r\nMY_VITE_BRAND=keep\nexport VITE_BRAND=client\n  VITE_BRAND = client # note\nVITE_BRAND_2=keep\n",
    );
    switchBrand(ctx, "base");
    expect(p.read(".env.development")).toBe(
      "# VITE_BRAND=x\r\nVITE_BRAND=base\r\nMY_VITE_BRAND=keep\nexport VITE_BRAND=base\nVITE_BRAND=base\nVITE_BRAND_2=keep\n",
    );
  });

  it("一個品牌的 config 壞掉:list 標示它,其他品牌照常切換;用到它的指令才失敗", async () => {
    const p = await project({ "brands/broken/config.jsonc": "{" });

    const text = await cli(p.root, "list");
    expect(text).toMatch(/broken .*Invalid config\.jsonc in brand broken/);
    expect(text).toContain("extends base");
    const rows = JSON.parse(await cli(p.root, "list", "--json"));
    expect(rows.map((r: any) => [r.name, r.error === null])).toEqual([
      ["base", true],
      ["broken", false],
      ["client", true],
    ]);

    await cli(p.root, "switch", "base");
    expect(p.read(".env.development")).toBe("VITE_BRAND=base\n");
    await expect(cli(p.root, "switch", "broken")).rejects.toThrow(
      "Invalid config.jsonc in brand broken",
    );
    await expect(cli(p.root, "build", "--all")).rejects.toThrow(
      "Invalid config.jsonc in brand broken",
    );
    expect(existsSync(path.join(p.root, "dist"))).toBe(false);
  });

  it("create --isolate:連結換成實際內容,較深的 public/ 也複製", async () => {
    const p = await project({
      "outside/s.js": "linked",
      "brands/base/views/public/Home.js": "home",
      "brands/base/config.jsonc": `{ "public": "replace" }`,
    });
    const brandsDir = path.join(p.root, "brands");
    await fs.symlink(
      path.join(p.root, "outside"),
      path.join(brandsDir, "base/linked"),
      "junction",
    );
    await createBrand(
      { brandsDir, envFile: "", envKey: "VITE_BRAND" },
      "copy",
      "base",
      true,
    );
    expect(p.read("brands/copy/views/public/Home.js")).toBe("home");
    expect(p.read("brands/copy/linked/s.js")).toBe("linked");
    const stat = await fs.lstat(path.join(brandsDir, "copy/linked"));
    expect(stat.isSymbolicLink()).toBe(false);
    expect((await listBrands(brandsDir)).map((b) => b.name)).toContain("copy");
  });
});
