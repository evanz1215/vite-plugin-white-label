import { describe, expect, it } from "vitest";
import fs from "fs/promises";
import { existsSync, readFileSync } from "fs";
import os from "os";
import path from "path";
import { PassThrough } from "stream";
import {
  createBrand,
  isolateBrand,
  listBrands,
  switchBrand,
  writeBrandTsconfig,
  type CliContext,
} from "../src/cli/actions";
import { run } from "../src/cli/run";
import { buildBrands } from "../src/cli/build";
import {
  assertBrandName,
  assertInside,
  readBrandConfig,
  resolveOptions,
} from "../src/options";

const setup = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vpt-cli-"));
  const write = async (rel: string, content: string) => {
    const p = path.join(root, rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content);
  };

  await write("brands/base/config.jsonc", `{ "title": "Base" }`);
  await write("brands/base/components/Logo.vue", "base-logo");
  await write("brands/base/views/Home.vue", "base-home");
  await write("brands/base/public/favicon.ico", "icon");
  await write(
    "brands/client/config.jsonc",
    `{ "title": "Client", "extends": "base" }`,
  );
  await write("brands/client/components/Logo.vue", "client-logo");

  const ctx: CliContext = {
    brandsDir: path.join(root, "brands"),
    envFile: path.join(root, ".env.development"),
    envKey: "VITE_BRAND",
  };
  return { root, ctx };
};

/** 帶假輸入/輸出跑 run(),回傳輸出文字 */
const runCli = async (argv: string[], stdin = "") => {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on("data", (c) => chunks.push(c));
  if (stdin) input.write(stdin);
  await run(argv, { input, output });
  return Buffer.concat(chunks).toString();
};

describe("cli actions", () => {
  it("switchBrand 改寫品牌變數並保留其他 key", async () => {
    const { root, ctx } = await setup();
    await fs.writeFile(ctx.envFile, "VITE_BRAND=base\nVITE_OTHER=keep\n");

    switchBrand(ctx, "client");

    const env = readFileSync(ctx.envFile, "utf8");
    expect(env).toContain("VITE_BRAND=client");
    expect(env).toContain("VITE_OTHER=keep");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("switchBrand:env 檔不存在時直接建立", async () => {
    const { root, ctx } = await setup();

    switchBrand(ctx, "client");

    expect(readFileSync(ctx.envFile, "utf8")).toBe("VITE_BRAND=client\n");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("createBrand 繼承模式:只建 config.jsonc", async () => {
    const { root, ctx } = await setup();

    await createBrand(ctx, "client-b", "base", false);

    expect(readBrandConfig(ctx.brandsDir, "client-b")).toEqual({
      title: "client-b",
      extends: "base",
    });
    const files = await fs.readdir(path.join(ctx.brandsDir, "client-b"));
    expect(files).toEqual(["config.jsonc"]);

    await fs.rm(root, { recursive: true, force: true });
  });

  it("createBrand 繼承模式:來源本身有 extends → 複製來源的檔案並改繼承其上層", async () => {
    const { root, ctx } = await setup();

    // 繼承只解析一層:若設成 extends: client,base 的 views/Home.vue 會整個消失
    const created = await createBrand(ctx, "client-c", "client", false, "C");

    expect(created.extends).toBe("base");
    expect(readBrandConfig(ctx.brandsDir, "client-c")).toEqual({
      title: "C",
      extends: "base",
    });
    const read = (rel: string) =>
      readFileSync(path.join(ctx.brandsDir, "client-c", rel), "utf8");
    expect(read("components/Logo.vue")).toBe("client-logo"); // 來源自己的檔案
    // 上層的檔案不複製,照常透過 extends 繼承
    expect(existsSync(path.join(ctx.brandsDir, "client-c/views"))).toBe(false);

    await fs.rm(root, { recursive: true, force: true });
  });

  it("createBrand isolate 模式:完整複製含 extends 補檔,不設 extends", async () => {
    const { root, ctx } = await setup();

    await createBrand(ctx, "client-full", "client", true);

    const read = (rel: string) =>
      readFileSync(path.join(ctx.brandsDir, "client-full", rel), "utf8");
    expect(read("components/Logo.vue")).toBe("client-logo"); // 來源覆蓋優先
    expect(read("views/Home.vue")).toBe("base-home"); // extends 補檔
    const config = readBrandConfig(ctx.brandsDir, "client-full");
    expect(config.extends).toBeUndefined();
    expect(config.title).toBe("client-full");
    expect(existsSync(path.join(ctx.brandsDir, "client-full", "public"))).toBe(
      false,
    );

    await fs.rm(root, { recursive: true, force: true });
  });

  it("isolateBrand 實體化 extends 並移除設定;已存在的品牌不接受重複建立", async () => {
    const { root, ctx } = await setup();

    await isolateBrand(ctx, "client");

    const read = (rel: string) =>
      readFileSync(path.join(ctx.brandsDir, "client", rel), "utf8");
    expect(read("components/Logo.vue")).toBe("client-logo"); // 自己的覆蓋檔不被蓋掉
    expect(read("views/Home.vue")).toBe("base-home"); // 補進來
    expect(readBrandConfig(ctx.brandsDir, "client").extends).toBeUndefined();

    await expect(createBrand(ctx, "client", "base", false)).rejects.toThrow(
      "Brand already exists",
    );
    await expect(isolateBrand(ctx, "base")).rejects.toThrow("has no extends");

    expect((await listBrands(ctx.brandsDir)).map((t) => t.name)).toEqual([
      "base",
      "client",
    ]);

    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("writeBrandTsconfig", () => {
  const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

  it("paths 指向品牌目錄:產生 fallback tsconfig 並加入 references", async () => {
    const { root, ctx } = await setup();
    // tsconfig.app.json 帶註解(Vite 範本如此),根 tsconfig 是嚴格 JSON
    await fs.writeFile(
      path.join(root, "tsconfig.app.json"),
      `{
        "compilerOptions": {
          "tsBuildInfoFile": "./node_modules/.tmp/tsconfig.app.tsbuildinfo",
          /* alias */
          "paths": {
            "@/*": ["./src/*"],
            "@brand-components/*": ["./brands/base/components/*"],
          },
        },
      }`,
    );
    await fs.writeFile(
      path.join(root, "tsconfig.json"),
      `{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }`,
    );

    expect(
      await writeBrandTsconfig(root, ctx.brandsDir, "client", "base"),
    ).toEqual({
      file: "tsconfig.brand-client.json",
      referenced: true,
    });

    expect(readJson(path.join(root, "tsconfig.brand-client.json"))).toEqual({
      extends: "./tsconfig.app.json",
      compilerOptions: {
        tsBuildInfoFile:
          "./node_modules/.tmp/tsconfig.brand-client.tsbuildinfo",
        paths: {
          "@/*": ["./src/*"], // extends 會取代整個 paths,非品牌項目要帶過來
          "@brand-components/*": [
            "./brands/client/components/*",
            "./brands/base/components/*",
          ],
        },
      },
    });
    expect(readJson(path.join(root, "tsconfig.json")).references).toEqual([
      { path: "./tsconfig.app.json" },
      { path: "./tsconfig.brand-client.json" },
    ]);

    await fs.rm(root, { recursive: true, force: true });
  });

  it("isolate(無 from)只指向自己;baseUrl 為基準;根 tsconfig 帶註解則不改寫", async () => {
    const { root, ctx } = await setup();
    await fs.writeFile(
      path.join(root, "tsconfig.app.json"),
      `{ "compilerOptions": { "baseUrl": "src", "paths": {
        "@brand/*": ["../brands/base/*", "./fallback/*"]
      } } }`,
    );
    const rootTsconfig = `{
      // solution
      "references": [{ "path": "./tsconfig.app.json" }]
    }`;
    await fs.writeFile(path.join(root, "tsconfig.json"), rootTsconfig);

    expect(await writeBrandTsconfig(root, ctx.brandsDir, "client")).toEqual({
      file: "tsconfig.brand-client.json",
      referenced: false,
    });

    expect(
      readJson(path.join(root, "tsconfig.brand-client.json")).compilerOptions,
    ).toEqual({
      paths: { "@brand/*": ["./../brands/client/*", "./fallback/*"] },
    });
    expect(readFileSync(path.join(root, "tsconfig.json"), "utf8")).toBe(
      rootTsconfig,
    );

    await fs.rm(root, { recursive: true, force: true });
  });

  it("paths 繼承自 extends 鏈上的其他檔案:一樣偵測得到,路徑換算成相對於新檔案", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vpt-tsext-"));
    const app = path.join(root, "app");
    const brandsDir = path.join(app, "brands");
    await fs.mkdir(path.join(brandsDir, "base"), { recursive: true });
    await fs.mkdir(path.join(brandsDir, "client"));

    // monorepo 常見結構:paths 寫在上層共用的 base,專案的 tsconfig 隔兩層才繼承到
    await fs.writeFile(
      path.join(root, "tsconfig.base.json"),
      `{ "compilerOptions": { "paths": {
        "@brand/*": ["./app/brands/base/*"],
        "@shared/*": ["./shared/*"]
      } } }`,
    );
    await fs.writeFile(
      path.join(app, "tsconfig.shared.json"),
      `{ "extends": "../tsconfig.base.json" }`,
    );
    await fs.writeFile(
      path.join(app, "tsconfig.json"),
      `{ "extends": "./tsconfig.shared.json" }`,
    );

    expect(await writeBrandTsconfig(app, brandsDir, "client", "base")).toEqual({
      file: "tsconfig.brand-client.json",
      referenced: false,
    });
    expect(readJson(path.join(app, "tsconfig.brand-client.json"))).toEqual({
      extends: "./tsconfig.json",
      compilerOptions: {
        paths: {
          "@brand/*": ["./brands/client/*", "./brands/base/*"],
          // 原本相對於 root 的 ./shared/*,搬到 app 底下的檔案後要多退一層
          "@shared/*": ["./../shared/*"],
        },
      },
    });

    await fs.rm(root, { recursive: true, force: true });
  });

  it("不需要時不產生:無 tsconfig / paths 未指向品牌 / 檔案已存在", async () => {
    const { root, ctx } = await setup();
    const target = path.join(root, "tsconfig.brand-client.json");

    expect(
      await writeBrandTsconfig(root, ctx.brandsDir, "client", "base"),
    ).toBeUndefined();

    // 指向 runtimeDir、brands 根目錄、不存在的品牌,都不算指向品牌目錄
    await fs.writeFile(
      path.join(root, "tsconfig.json"),
      `{ "compilerOptions": { "paths": {
        "@brand/*": ["./.runtime/brand/*"],
        "@brands/*": ["./brands/*"],
        "@gone/*": ["./brands/gone/*"]
      } } }`,
    );
    expect(
      await writeBrandTsconfig(root, ctx.brandsDir, "client", "base"),
    ).toBeUndefined();
    expect(existsSync(target)).toBe(false);

    await fs.writeFile(
      path.join(root, "tsconfig.json"),
      `{ "compilerOptions": { "paths": { "@brand/*": ["./brands/base/*"] } } }`,
    );
    await fs.writeFile(target, "mine");
    expect(
      await writeBrandTsconfig(root, ctx.brandsDir, "client", "base"),
    ).toBeUndefined();
    expect(readFileSync(target, "utf8")).toBe("mine");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("create 指令:單一 tsconfig 專案產生檔案並提示自行納入檢查", async () => {
    const { root } = await setup();
    await fs.writeFile(
      path.join(root, "tsconfig.json"),
      `{ "compilerOptions": { "paths": { "@brand/*": ["./brands/base/*"] } } }`,
    );

    const cwd = process.cwd();
    process.chdir(root); // create 以 process.cwd() 為專案根目錄
    try {
      const out = await runCli(["create", "client-b", "-f", "base"]);
      expect(out).toContain("Wrote tsconfig.brand-client-b.json");
      expect(out).toContain("tsc -p tsconfig.brand-client-b.json");
    } finally {
      process.chdir(cwd);
    }

    expect(
      readJson(path.join(root, "tsconfig.brand-client-b.json")).compilerOptions
        .paths,
    ).toEqual({ "@brand/*": ["./brands/client-b/*", "./brands/base/*"] });

    await fs.rm(root, { recursive: true, force: true });
  });

  it("create -f 來源本身有 extends:提示改繼承上層,tsconfig 以上層為 fallback", async () => {
    const { root } = await setup();
    await fs.writeFile(
      path.join(root, "tsconfig.json"),
      `{ "compilerOptions": { "paths": { "@brand/*": ["./brands/base/*"] } } }`,
    );

    const cwd = process.cwd();
    process.chdir(root);
    try {
      const out = await runCli(["create", "client-c", "-f", "client"]);
      expect(out).toContain("client itself extends base");
      expect(out).toContain("made client-c extend base");
    } finally {
      process.chdir(cwd);
    }

    expect(
      readJson(path.join(root, "tsconfig.brand-client-c.json")).compilerOptions
        .paths,
    ).toEqual({ "@brand/*": ["./brands/client-c/*", "./brands/base/*"] });

    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("cli run", () => {
  it("listBrands 略過名稱不合法的目錄(共用品牌 package 的 node_modules)", async () => {
    const { root, ctx } = await setup();
    await fs.mkdir(path.join(ctx.brandsDir, "node_modules/vue"), {
      recursive: true,
    });
    await fs.mkdir(path.join(ctx.brandsDir, ".cache"));

    expect((await listBrands(ctx.brandsDir)).map((t) => t.name)).toEqual([
      "base",
      "client",
    ]);

    await fs.rm(root, { recursive: true, force: true });
  });

  it("互動詢問時輸入已結束 → 丟錯而不是無限重問", async () => {
    const { root, ctx } = await setup();
    const input = new PassThrough();
    const output = new PassThrough();
    let printed = "";
    output.on("data", (c) => (printed += c));
    input.end(); // stdin 已關閉(CI、管線)

    await expect(
      run(["switch", "--dir", ctx.brandsDir, "--env-file", ctx.envFile], {
        input,
        output,
      }),
    ).rejects.toThrow("Input has ended");
    expect(printed.match(/Invalid option/g)).toBeNull();

    await fs.rm(root, { recursive: true, force: true });
  });

  it("無指令或 --help 印出用法", async () => {
    expect(await runCli([])).toContain("vite-brand <command>");
    expect(await runCli(["--help"])).toContain("vite-brand <command>");
  });

  it("未知指令 / 不存在的品牌 / 空 build 皆丟錯", async () => {
    const { root, ctx } = await setup();
    const base = ["--dir", ctx.brandsDir, "--env-file", ctx.envFile];

    await expect(runCli(["nope", ...base])).rejects.toThrow("Unknown command");
    await expect(runCli(["switch", "ghost", ...base])).rejects.toThrow(
      "Brand does not exist: ghost",
    );
    await expect(runCli(["build", ...base])).rejects.toThrow(
      "build needs at least one brand",
    );
    await expect(runCli(["build", "ghost", ...base])).rejects.toThrow(
      "Brand does not exist: ghost",
    );

    await fs.rm(root, { recursive: true, force: true });
  });

  it("switch <brand>:非互動直接切換", async () => {
    const { root, ctx } = await setup();

    const out = await runCli([
      "switch",
      "client",
      "--dir",
      ctx.brandsDir,
      "--env-file",
      ctx.envFile,
    ]);

    expect(out).toContain("Switched to brand client");
    expect(readFileSync(ctx.envFile, "utf8")).toContain("VITE_BRAND=client");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("switch 未指定 --env-file:寫 Vite 實際會採用的那個 env 檔", async () => {
    const { root } = await setup();
    const local = path.join(root, ".env.development.local");
    const plain = path.join(root, ".env.development");

    const cwd = process.cwd();
    process.chdir(root); // 預設 env 檔以 process.cwd() 為基準
    try {
      // .local 沒有品牌變數 → 維持預設的 .env.development
      await fs.writeFile(local, "VITE_OTHER=keep\n");
      expect(await runCli(["switch", "client"])).toContain(
        "Switched to brand client (.env.development)",
      );
      expect(readFileSync(plain, "utf8")).toBe("VITE_BRAND=client\n");
      expect(readFileSync(local, "utf8")).toBe("VITE_OTHER=keep\n");

      // .local 已定義品牌變數 → 它優先於 .env.development,寫後者會無效
      await fs.writeFile(local, "VITE_BRAND=client\n");
      expect(await runCli(["switch", "base"])).toContain(
        "Switched to brand base (.env.development.local)",
      );
      expect(readFileSync(local, "utf8")).toBe("VITE_BRAND=base\n");
      expect(readFileSync(plain, "utf8")).toBe("VITE_BRAND=client\n");

      // 互動選單的「當前品牌」也讀同一個檔:base 不可選
      expect(await runCli(["switch"], "1\n2\n")).toContain(
        "That option cannot be chosen",
      );
      expect(readFileSync(local, "utf8")).toBe("VITE_BRAND=client\n");

      // 明確指定 --env-file 時照指定的寫
      await runCli(["switch", "base", "--env-file", ".env.development"]);
      expect(readFileSync(plain, "utf8")).toBe("VITE_BRAND=base\n");
      expect(readFileSync(local, "utf8")).toBe("VITE_BRAND=client\n");
    } finally {
      process.chdir(cwd);
    }

    await fs.rm(root, { recursive: true, force: true });
  });

  it("switch 互動選單:列出全部品牌,當前品牌標示且不可選", async () => {
    const { root, ctx } = await setup();
    await fs.writeFile(ctx.envFile, "VITE_BRAND=base\n");

    // 當前是 base → 照列但選 1 被拒 → 改選 2(client)
    const out = await runCli(
      ["switch", "--dir", ctx.brandsDir, "--env-file", ctx.envFile],
      "1\n2\n",
    );

    expect(out).toContain("1) base (current)");
    expect(out).toContain("2) client");
    expect(out).toContain("That option cannot be chosen");
    expect(readFileSync(ctx.envFile, "utf8")).toContain("VITE_BRAND=client");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("互動選單:無效編號要求重輸", async () => {
    const { root, ctx } = await setup();

    const out = await runCli(
      ["switch", "--dir", ctx.brandsDir, "--env-file", ctx.envFile],
      "99\n2\n",
    );

    expect(out).toContain("Invalid option");
    expect(readFileSync(ctx.envFile, "utf8")).toContain("VITE_BRAND=client");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("create <name> -f <from>:建立繼承品牌並提示 public", async () => {
    const { root, ctx } = await setup();

    const out = await runCli([
      "create",
      "client-b",
      "-f",
      "base",
      "--dir",
      ctx.brandsDir,
      "--env-file",
      ctx.envFile,
    ]);

    expect(out).toContain("Created brand client-b (source: base)");
    expect(out).toContain("neither copied nor inherited");
    expect(readBrandConfig(ctx.brandsDir, "client-b").extends).toBe("base");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("create 互動:名稱驗證失敗要求重輸,-i 走 isolate 模式", async () => {
    const { root, ctx } = await setup();

    // "AB" 不合法(大寫、太短)→ 重輸 "client-c";來源選單選 2(client)
    const out = await runCli(
      ["create", "-i", "--dir", ctx.brandsDir, "--env-file", ctx.envFile],
      "AB\nclient-c\n2\nClient C\n",
    );

    expect(out).toContain("lowercase letters, digits and - only");
    expect(out).toContain("Page title (press Enter to use client-c)");
    const config = readBrandConfig(ctx.brandsDir, "client-c");
    expect(config.title).toBe("Client C");
    expect(config.extends).toBeUndefined(); // isolate 不繼承
    expect(
      readFileSync(path.join(ctx.brandsDir, "client-c/views/Home.vue"), "utf8"),
    ).toBe("base-home"); // extends 一層補檔

    await fs.rm(root, { recursive: true, force: true });
  });

  it("create 互動:標題直接 Enter 使用品牌名稱", async () => {
    const { root, ctx } = await setup();

    await runCli(
      ["create", "--dir", ctx.brandsDir, "--env-file", ctx.envFile],
      "client-d\n1\n\n",
    );

    expect(readBrandConfig(ctx.brandsDir, "client-d").title).toBe("client-d");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("create --title:指定頁面標題,指令列模式不詢問", async () => {
    const { root, ctx } = await setup();

    const out = await runCli([
      "create",
      "client-e",
      "-f",
      "base",
      "-t",
      "Client E",
      "--dir",
      ctx.brandsDir,
      "--env-file",
      ctx.envFile,
    ]);

    expect(out).not.toContain("Page title");
    expect(readBrandConfig(ctx.brandsDir, "client-e")).toEqual({
      title: "Client E",
      extends: "base",
    });

    await fs.rm(root, { recursive: true, force: true });
  });

  it("isolate:互動選單只列出有 extends 的品牌", async () => {
    const { root, ctx } = await setup();

    const out = await runCli(
      ["isolate", "--dir", ctx.brandsDir, "--env-file", ctx.envFile],
      "1\n",
    );

    expect(out).toContain("1) client");
    expect(out).not.toContain("1) base");
    expect(out).toContain("Brand client is now standalone");
    expect(readBrandConfig(ctx.brandsDir, "client").extends).toBeUndefined();

    await fs.rm(root, { recursive: true, force: true });
  });

  it("isolate:沒有可獨立的品牌時丟錯", async () => {
    const { root, ctx } = await setup();
    await isolateBrand(ctx, "client"); // 先把唯一有 extends 的獨立掉

    await expect(
      runCli(["isolate", "--dir", ctx.brandsDir, "--env-file", ctx.envFile]),
    ).rejects.toThrow("No brand to isolate");

    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("路徑邊界", () => {
  it("assertBrandName 只接受小寫英數與 -,擋掉所有路徑字元", () => {
    expect(assertBrandName("client-a")).toBe("client-a");
    expect(assertBrandName("a1")).toBe("a1");

    const bad = [
      "../outside",
      "..",
      ".",
      "a/b",
      "a\b",
      "/abs",
      "C:/x",
      "Client",
      "_x",
      "-x",
      "",
    ];
    for (const name of bad) {
      expect(() => assertBrandName(name), name).toThrow("Invalid brand name");
    }
  });

  it("assertInside 擋住解析後逃出 base 的路徑", () => {
    const base = path.resolve(os.tmpdir(), "vpt-inside");
    const inside = path.join(base, "dist", "a");

    expect(assertInside(base, inside)).toBe(inside);
    expect(assertInside(base, base)).toBe(base); // base 自身視為在內

    expect(() => assertInside(base, path.resolve(base, ".."))).toThrow(
      "Path escapes its base",
    );
    expect(() => assertInside(base, path.resolve(base, "../sibling"))).toThrow(
      "Path escapes its base",
    );
  });

  it("build 擋下逃出 brandsDir 的品牌名,目標目錄不受影響", async () => {
    const { root, ctx } = await setup();
    await fs.mkdir(path.join(root, "src"), { recursive: true });
    await fs.writeFile(path.join(root, "src/keep.ts"), "precious");

    const cwd = process.cwd();
    process.chdir(root); // 讓 outDir 解析鎖在 tmpdir 內,測試本身無破壞性
    try {
      await expect(
        buildBrands({
          brandsDir: ctx.brandsDir,
          brands: ["../src"],
          outDir: "dist",
          envKey: "VITE_BRAND",
        }),
      ).rejects.toThrow("Invalid brand name");
    } finally {
      process.chdir(cwd);
    }

    expect(readFileSync(path.join(root, "src/keep.ts"), "utf8")).toBe(
      "precious",
    );

    await fs.rm(root, { recursive: true, force: true });
  });

  it("build 擋下逃出專案根的 out-dir", async () => {
    const { root, ctx } = await setup();

    const cwd = process.cwd();
    process.chdir(root);
    try {
      await expect(
        buildBrands({
          brandsDir: ctx.brandsDir,
          brands: ["base"],
          outDir: "..",
          envKey: "VITE_BRAND",
        }),
      ).rejects.toThrow("Path escapes its base");
    } finally {
      process.chdir(cwd);
    }

    await fs.rm(root, { recursive: true, force: true });
  });

  it("create 的 positional 名稱不再繞過驗證,--from 同樣受檢", async () => {
    const { root, ctx } = await setup();
    const base = ["--dir", ctx.brandsDir, "--env-file", ctx.envFile];

    await expect(
      runCli(["create", "../outside", "-f", "base", ...base]),
    ).rejects.toThrow("Invalid brand name");
    expect(existsSync(path.join(root, "outside"))).toBe(false);

    await expect(
      createBrand(ctx, "ok-name", "../../etc", false),
    ).rejects.toThrow("Invalid brand name");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("switch / isolate 的品牌名走同一道驗證", async () => {
    const { root, ctx } = await setup();
    const base = ["--dir", ctx.brandsDir, "--env-file", ctx.envFile];

    await expect(runCli(["switch", "../x", ...base])).rejects.toThrow(
      "Invalid brand name",
    );
    await expect(runCli(["isolate", "../x", ...base])).rejects.toThrow(
      "Invalid brand name",
    );

    await fs.rm(root, { recursive: true, force: true });
  });

  it("resolveOptions 擋下由 env 注入的逃逸品牌名", () => {
    expect(() =>
      resolveOptions({}, { VITE_BRAND: "../../etc" }, "/proj"),
    ).toThrow("Invalid brand name");
    expect(() => resolveOptions({ defaultBrand: "../x" }, {}, "/proj")).toThrow(
      "Invalid brand name",
    );
  });
});

describe("build 的 envKey", () => {
  it("build 設定的是自訂 envKey 而非硬編的 VITE_BRAND", async () => {
    const { root, ctx } = await setup();
    delete process.env.BRAND;

    const cwd = process.cwd();
    process.chdir(root);
    try {
      // tmpdir 沒有 index.html,vite build 必然失敗;此處只驗證失敗前已設對環境變數
      await buildBrands({
        brandsDir: ctx.brandsDir,
        brands: ["base"],
        outDir: "dist",
        envKey: "BRAND",
      }).catch(() => {});
    } finally {
      process.chdir(cwd);
    }

    expect(process.env.BRAND).toBe("base");
    delete process.env.BRAND;

    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("switchBrand 就地替換", () => {
  it("保留註解、空行、順序與未加引號的 # 值", async () => {
    const { root, ctx } = await setup();
    const original = [
      "# 品牌設定",
      "VITE_BRAND=base",
      "",
      "# API",
      "VITE_API=https://a.com/#hash",
      'VITE_MSG="hello world"',
      "",
    ].join("\n");
    await fs.writeFile(ctx.envFile, original);

    switchBrand(ctx, "client");

    // 完整字串比對:註解、順序、# 值、引號任何一項壞掉都會被抓到
    expect(readFileSync(ctx.envFile, "utf8")).toBe(
      original.replace("VITE_BRAND=base", "VITE_BRAND=client"),
    );

    await fs.rm(root, { recursive: true, force: true });
  });

  it("env 檔沒有該 key 時附加到結尾,不動既有內容", async () => {
    const { root, ctx } = await setup();
    await fs.writeFile(ctx.envFile, "# 只有註解\nVITE_OTHER=keep\n");

    switchBrand(ctx, "client");

    expect(readFileSync(ctx.envFile, "utf8")).toBe(
      "# 只有註解\nVITE_OTHER=keep\nVITE_BRAND=client\n",
    );

    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("JSONC 註解遺失警告", () => {
  it("isolate 覆寫含註解的 config.jsonc 時提出警告", async () => {
    const { root, ctx } = await setup();
    await fs.writeFile(
      path.join(ctx.brandsDir, "client/config.jsonc"),
      '// 客戶 A 專用\n{ "title": "Client", "extends": "base" }',
    );

    const out = await runCli([
      "isolate",
      "client",
      "--dir",
      ctx.brandsDir,
      "--env-file",
      ctx.envFile,
    ]);

    expect(out).toContain("comments");

    await fs.rm(root, { recursive: true, force: true });
  });

  it("原本沒有註解時不發出警告", async () => {
    const { root, ctx } = await setup();

    const out = await runCli([
      "isolate",
      "client",
      "--dir",
      ctx.brandsDir,
      "--env-file",
      ctx.envFile,
    ]);

    expect(out).not.toContain("comments");

    await fs.rm(root, { recursive: true, force: true });
  });
});
