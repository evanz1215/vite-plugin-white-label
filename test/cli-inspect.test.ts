import { describe, expect, it } from "vitest";
import fs from "fs/promises";
import { readdirSync, readFileSync } from "fs";
import path from "path";
import { PassThrough } from "stream";
import { run } from "../src/cli/run";
import { tempDir } from "./helpers";

/** brands/base、extends base 的 brands/client,與指向 client 的 env 檔 */
const setup = async () => {
  const root = await tempDir("vpt-inspect-");
  const write = async (rel: string, content: string) => {
    const p = path.join(root, rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content);
  };
  await write("brands/base/config.jsonc", `{ "title": "Base" }`);
  await write(
    "brands/client/config.jsonc",
    `{ "title": "Client", "extends": "base" }`,
  );
  await write(".env.development", "VITE_BRAND=client\n");

  const args = [
    "--dir",
    path.join(root, "brands"),
    "--env-file",
    path.join(root, ".env.development"),
  ];
  /** 跑 CLI,回傳輸出;丟錯時連同已輸出的內容一起回傳。argv 放在預設參數之後,可以覆寫 --dir */
  const cli = async (...argv: string[]) => {
    const output = new PassThrough();
    let printed = "";
    output.on("data", (c) => (printed += c));
    try {
      await run([...args, ...argv], { input: new PassThrough(), output });
      return { printed, error: undefined };
    } catch (err) {
      return { printed, error: (err as Error).message };
    }
  };
  return { root, write, cli };
};

describe("vite-brand list", () => {
  it("列出品牌、繼承關係,並標出目前使用的品牌", async () => {
    const { cli } = await setup();
    const { printed, error } = await cli("list");

    expect(error).toBeUndefined();
    const lines = printed.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^ {2}base$/);
    expect(lines[1]).toMatch(/●.* client {2}extends base$/);
  });

  it("--json 給腳本用(例如產生 CI 的建置矩陣)", async () => {
    const { cli } = await setup();
    const { printed } = await cli("list", "--json");

    expect(JSON.parse(printed)).toEqual([
      {
        name: "base",
        extends: null,
        chain: ["base"],
        title: "Base",
        active: false,
        error: null,
      },
      {
        name: "client",
        extends: "base",
        chain: ["client", "base"],
        title: "Client",
        active: true,
        error: null,
      },
    ]);
  });

  it("env 檔指向不存在的品牌時提出警告;沒有品牌時明說", async () => {
    const { write, cli } = await setup();
    await write(".env.development", "VITE_BRAND=ghost\n");
    expect((await cli("list")).printed).toContain(
      "The active brand ghost (VITE_BRAND) does not exist",
    );

    const empty = await tempDir("vpt-inspect-empty-");
    const { printed } = await cli("list", "--dir", empty);
    expect(printed).toContain("No brands found");
  });
});

describe("vite-brand check", () => {
  it("全部正確時通過", async () => {
    const { cli } = await setup();
    const { printed, error } = await cli("check");

    expect(error).toBeUndefined();
    expect(printed).toContain("All brands are valid");
  });

  it("一次列出所有錯誤與警告,有錯誤時失敗", async () => {
    const { root, write, cli } = await setup();
    // 錯誤
    await write("brands/broken/config.jsonc", `{ "title": "x", }}`);
    await write("brands/orphan/config.jsonc", `{ "extends": "nope" }`);
    await write("brands/selfish/config.jsonc", `{ "extends": "selfish" }`);
    await write("brands/numbered/config.jsonc", `{ "title": 1 }`);
    await write("brands/listy/config.jsonc", `["base"]`);
    await write("brands/loop-a/config.jsonc", `{ "extends": "loop-b" }`);
    await write("brands/loop-b/config.jsonc", `{ "extends": "loop-a" }`);
    // 沒問題:繼承可以有好幾層
    await write("brands/chained/config.jsonc", `{ "extends": "client" }`);
    // 警告
    await write("brands/both/config.jsonc", `{}`);
    await write("brands/both/config.json", `{}`);
    await fs.mkdir(path.join(root, "brands/Client_A"));
    // 不是品牌、也不該警告的目錄
    await fs.mkdir(path.join(root, "brands/node_modules/vue"), {
      recursive: true,
    });
    await fs.mkdir(path.join(root, "brands/.cache"));

    const { printed, error } = await cli("check");

    expect(error).toBe("Found 7 error(s) and 2 warning(s)");
    const line = (brand: string) =>
      printed.split("\n").find((l) => l.includes(` ${brand}: `)) ?? "";
    expect(line("broken")).toMatch(/✖.*Invalid config\.jsonc in brand broken/);
    expect(line("orphan")).toMatch(/✖.*extends "nope", which does not exist/);
    expect(line("selfish")).toMatch(/✖.*extends itself/);
    expect(line("numbered")).toMatch(/✖.*title in brand numbered/);
    expect(line("listy")).toMatch(/✖.*must hold an object/);
    expect(line("loop-a")).toMatch(
      /✖.*has a circular extends: loop-a → loop-b → loop-a/,
    );
    expect(line("loop-b")).toMatch(
      /✖.*has a circular extends: loop-b → loop-a → loop-b/,
    );
    expect(line("chained")).toBe("");
    expect(line("both")).toMatch(/!.*config\.json is ignored/);
    expect(line("Client_A")).toMatch(/!.*Not a valid brand name/);
    expect(printed).not.toContain("node_modules");
    expect(printed).not.toContain(".cache");
  });

  it("只有警告時通過,並報出警告數", async () => {
    const { write, cli } = await setup();
    await write("brands/both/config.jsonc", `{}`);
    await write("brands/both/config.json", `{}`);

    const { printed, error } = await cli("check");
    expect(error).toBeUndefined();
    expect(printed).toContain("No errors (1 warning(s))");
  });

  it("目前使用的品牌不存在是錯誤:dev server 會起不來", async () => {
    const { write, cli } = await setup();
    await write(".env.development", "VITE_BRAND=ghost\n");

    const { printed, error } = await cli("check");
    expect(error).toBe("Found 1 error(s) and 0 warning(s)");
    expect(printed).toContain(
      "ghost: Is the active brand (VITE_BRAND in .env.development) but does not exist",
    );
  });

  it("品牌目錄不存在時直接報錯", async () => {
    const { root, cli } = await setup();
    const { error } = await cli("check", "--dir", path.join(root, "missing"));
    expect(error).toContain("Brands directory not found");
  });
});

describe("vite-brand build --all / --mode", () => {
  it("品牌名稱與 --all 不能同時給,兩者都沒有也不行", async () => {
    const { cli } = await setup();
    expect((await cli("build", "base", "--all")).error).toBe(
      "build takes either brand names or --all, not both",
    );
    expect((await cli("build")).error).toBe(
      "build needs at least one brand, or --all",
    );

    const empty = await tempDir("vpt-inspect-empty-");
    expect((await cli("build", "--all", "--dir", empty)).error).toContain(
      "No brands found",
    );
  });

  it("--all 建置每個品牌,--mode 傳給 Vite", async () => {
    const { root, write, cli } = await setup();
    await write(
      "index.html",
      `<!doctype html><script type="module" src="/main.js"></script>`,
    );
    await write(
      "main.js",
      "console.log(import.meta.env.MODE, import.meta.env.VITE_BRAND);\n",
    );

    const cwd = process.cwd();
    process.chdir(root);
    try {
      const { error } = await cli("build", "--all", "--mode", "staging");
      expect(error).toBeUndefined();
    } finally {
      process.chdir(cwd);
    }

    const bundle = (brand: string) => {
      const dir = path.join(root, "dist", brand, "assets");
      return readdirSync(dir)
        .map((f) => readFileSync(path.join(dir, f), "utf8"))
        .join("\n");
    };
    expect(readdirSync(path.join(root, "dist")).sort()).toEqual([
      "base",
      "client",
    ]);
    for (const brand of ["base", "client"]) {
      // 字串常數的引號依打包工具而定(rolldown 用反引號)
      expect(bundle(brand)).toMatch(/["'`]staging["'`]/);
      expect(bundle(brand)).toMatch(new RegExp(`["'\`]${brand}["'\`]`));
    }
  });
});
