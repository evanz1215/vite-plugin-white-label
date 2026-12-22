/**
 * 多層繼承:premium → client → base。每個使用繼承的地方都要照整條鏈來,
 * 而不是只看品牌自己和它直接繼承的那一個。
 * 檔案內容是「品牌/檔名」,讀內容就知道連到鏈上的哪一層。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import fs from "fs/promises";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { PassThrough } from "stream";
import { build } from "vite";
import type { Rollup } from "vite";
import { whiteLabel } from "../src";
import {
  createBrand,
  isolateBrand,
  writeBrandTsconfig,
} from "../src/cli/actions";
import { run } from "../src/cli/run";
import {
  MAX_EXTENDS_DEPTH,
  readBrandChain,
  readBrandConfig,
  resolveBrandConfig,
  resolveOptions,
  resolveTitle,
} from "../src/options";
import {
  createPublicShadow,
  createShadow,
  createShadowHandler,
  createWatchHandler,
  publicLayers,
  shadowPlugin,
} from "../src/plugins/shadow";
import { tailwindPlugin } from "../src/plugins/tailwind";
import { tempDir } from "./helpers";

/**
 * base:      a.txt b.txt c.txt
 * client:          b.txt c.txt   (extends base)
 * premium:               c.txt   (extends client)
 */
const setup = async () => {
  const root = await tempDir("vpt-chain-");
  const at = (rel: string) => path.join(root, rel);
  const write = async (rel: string, content = rel) => {
    await fs.mkdir(path.dirname(at(rel)), { recursive: true });
    await fs.writeFile(at(rel), content);
  };
  await write("brands/base/config.jsonc", `{ "title": "Base" }`);
  await write("brands/client/config.jsonc", `{ "extends": "base" }`);
  await write("brands/premium/config.jsonc", `{ "extends": "client" }`);
  for (const [brand, files] of [
    ["base", ["a.txt", "b.txt", "c.txt"]],
    ["client", ["b.txt", "c.txt"]],
    ["premium", ["c.txt"]],
  ] as const) {
    for (const f of files) await write(`brands/${brand}/${f}`, `${brand}/${f}`);
  }

  const brandsDir = at("brands");
  const ctx = resolveOptions({}, { VITE_BRAND: "premium" }, root, at("public"));
  const config = () => readBrandConfig(brandsDir, "premium");
  const runtime = (rel: string) =>
    fs.readFile(path.join(ctx.runtimeDir, rel), "utf8");
  return { root, at, write, brandsDir, ctx, config, runtime };
};

describe("readBrandChain", () => {
  it("由近到遠回傳整條鏈與各自的 config;沒有 extends 的品牌只有自己", async () => {
    const { brandsDir } = await setup();

    expect(readBrandChain(brandsDir, "premium")).toEqual([
      { name: "premium", config: { extends: "client" } },
      { name: "client", config: { extends: "base" } },
      { name: "base", config: { title: "Base" } },
    ]);
    expect(readBrandChain(brandsDir, "base").map((l) => l.name)).toEqual([
      "base",
    ]);
  });

  it("傳入的 config 取代品牌自己的檔案(dev 期間用剛讀好的那一份)", async () => {
    const { brandsDir } = await setup();

    expect(
      readBrandChain(brandsDir, "premium", { extends: "base" }).map(
        (l) => l.name,
      ),
    ).toEqual(["premium", "base"]);
  });

  it("循環:丟出列出整條路徑的錯誤;非 strict 回傳到繞回去之前為止", async () => {
    const { brandsDir, write } = await setup();
    await write("brands/base/config.jsonc", `{ "extends": "premium" }`);

    expect(() => readBrandChain(brandsDir, "premium")).toThrow(
      '[vite-plugin-white-label] Brand "premium" has a circular extends: premium → client → base → premium',
    );
    expect(
      readBrandChain(brandsDir, "premium", undefined, false).map((l) => l.name),
    ).toEqual(["premium", "client", "base"]);

    // 自己繼承自己是最短的循環
    await write("brands/solo/config.jsonc", `{ "extends": "solo" }`);
    expect(() => readBrandChain(brandsDir, "solo")).toThrow(
      'Brand "solo" has a circular extends: solo → solo',
    );
  });

  it("鏈上某一層指向不存在的品牌:錯誤指出是哪個品牌的 extends 寫錯", async () => {
    const { brandsDir, write } = await setup();
    await write("brands/client/config.jsonc", `{ "extends": "nope" }`);

    expect(() => readBrandChain(brandsDir, "premium")).toThrow(
      'Brand "client" extends "nope", which does not exist',
    );
    expect(
      readBrandChain(brandsDir, "premium", undefined, false).map((l) => l.name),
    ).toEqual(["premium", "client"]);

    // 同名的檔案不算品牌
    await write("brands/nope", "a file");
    expect(() => readBrandChain(brandsDir, "premium")).toThrow(
      "which does not exist",
    );
  });

  it(`最多 ${MAX_EXTENDS_DEPTH} 層 extends,再多就丟錯`, async () => {
    const { brandsDir, write } = await setup();
    // l0 → l1 → ... → l<n>:n 層 extends
    const make = async (levels: number) => {
      for (let i = 0; i <= levels; i++) {
        await write(
          `brands/l${i}/config.jsonc`,
          i < levels ? `{ "extends": "l${i + 1}" }` : `{}`,
        );
      }
    };

    await make(MAX_EXTENDS_DEPTH);
    expect(readBrandChain(brandsDir, "l0")).toHaveLength(MAX_EXTENDS_DEPTH + 1);

    await make(MAX_EXTENDS_DEPTH + 1);
    expect(() => readBrandChain(brandsDir, "l0")).toThrow(
      `Brand "l0" extends more than ${MAX_EXTENDS_DEPTH} levels deep: l0 → l1 →`,
    );
    expect(readBrandChain(brandsDir, "l0", undefined, false)).toHaveLength(
      MAX_EXTENDS_DEPTH + 1,
    );
  });
});

describe("createShadow:三層", () => {
  it("每個檔案連到鏈上最近的那一層", async () => {
    const { ctx, config, runtime } = await setup();

    await createShadow(ctx, config());

    expect(await runtime("a.txt")).toBe("base/a.txt"); // 只有最上層有
    expect(await runtime("b.txt")).toBe("client/b.txt"); // 中間層蓋過最上層
    expect(await runtime("c.txt")).toBe("premium/c.txt"); // 三層都有:品牌自己的
  });

  it("鏈壞掉時丟錯,且不動 runtime 目錄", async () => {
    const { ctx, write, config } = await setup();
    await write("brands/client/config.jsonc", `{ "extends": "nope" }`);

    await expect(createShadow(ctx, config())).rejects.toThrow(
      'Brand "client" extends "nope", which does not exist',
    );
    expect(existsSync(ctx.runtimeRoot)).toBe(false);
  });

  it("真的建置:從三層各取一個檔案", async () => {
    const { root, write } = await setup();
    await write(
      "main.js",
      [
        `import a from "@brand/a.txt?raw";`,
        `import b from "@brand/b.txt?raw";`,
        `import c from "@brand/c.txt?raw";`,
        `console.log(a, b, c);`,
      ].join("\n"),
    );

    const out = (await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [whiteLabel({ defaultBrand: "premium" })],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: path.join(root, "main.js") },
      },
    })) as Rollup.RollupOutput;

    const code = out.output.map((o) => ("code" in o ? o.code : "")).join("\n");
    expect(code).toContain("base/a.txt");
    expect(code).toContain("client/b.txt");
    expect(code).toContain("premium/c.txt");
    expect(code).not.toContain("base/b.txt");
    expect(code).not.toContain("client/c.txt");
  });
});

describe("public:三層", () => {
  const withPublic = async () => {
    const s = await setup();
    await s.write("public/p.png", "project/p");
    await s.write("public/x.png", "project/x");
    await s.write("brands/base/public/x.png", "base/x");
    await s.write("brands/base/public/y.png", "base/y");
    await s.write("brands/client/public/y.png", "client/y");
    await s.write("brands/client/public/z.png", "client/z");
    await s.write("brands/premium/public/z.png", "premium/z");
    const pub = (rel: string) =>
      fs.readFile(path.join(s.ctx.publicRuntimeDir, rel), "utf8");
    return { ...s, pub };
  };

  it("merge:專案 → 最上層 → … → 品牌自己,越後面的優先", async () => {
    const { ctx, at, config, pub } = await withPublic();

    expect(publicLayers(ctx, config())).toEqual([
      at("public"),
      at("brands/base/public"),
      at("brands/client/public"),
      at("brands/premium/public"),
    ]);

    await createPublicShadow(ctx, config());
    expect(await pub("p.png")).toBe("project/p");
    expect(await pub("x.png")).toBe("base/x");
    expect(await pub("y.png")).toBe("client/y");
    expect(await pub("z.png")).toBe("premium/z");
  });

  it("brand:整條鏈都算,只略過專案;replace:只有品牌自己", async () => {
    const { ctx, at, write, config, pub } = await withPublic();

    await write(
      "brands/premium/config.jsonc",
      `{ "extends": "client", "public": "brand" }`,
    );
    expect(publicLayers(ctx, config())).toEqual([
      at("brands/base/public"),
      at("brands/client/public"),
      at("brands/premium/public"),
    ]);
    await createPublicShadow(ctx, config());
    await expect(pub("p.png")).rejects.toThrow();
    expect(await pub("x.png")).toBe("base/x");

    await write(
      "brands/premium/config.jsonc",
      `{ "extends": "client", "public": "replace" }`,
    );
    expect(publicLayers(ctx, config())).toEqual([at("brands/premium/public")]);
    await createPublicShadow(ctx, config());
    await expect(pub("y.png")).rejects.toThrow();
    expect(await pub("z.png")).toBe("premium/z");
  });

  it("public 與 publicExclude 只看品牌自己的,鏈上其他品牌的設定不繼承", async () => {
    const { ctx, write, config, pub } = await withPublic();
    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "public": "replace", "publicExclude": ["x.png"] }`,
    );

    await createPublicShadow(ctx, config());

    expect(await pub("p.png")).toBe("project/p"); // 還是 merge
    expect(await pub("x.png")).toBe("base/x"); // 沒被排除
  });

  it("dev:最上層的 public 檔案變動,會同步到合成目錄", async () => {
    const { ctx, at, write, config, pub } = await withPublic();
    await createShadow(ctx, config());
    await createPublicShadow(ctx, config());
    const watch = createWatchHandler(ctx, config(), {
      reload: () => {},
      fullReload: () => {},
      removed: () => {},
    });

    await write("brands/base/public/new.png", "base/new");
    await watch.enqueue("add", at("brands/base/public/new.png"));
    expect(await pub("new.png")).toBe("base/new");

    // 中間層刪掉 y.png → 退回最上層的
    await fs.unlink(at("brands/client/public/y.png"));
    await watch.enqueue("unlink", at("brands/client/public/y.png"));
    expect(await pub("y.png")).toBe("base/y");
  });
});

describe("createShadowHandler:三層", () => {
  const start = async () => {
    const s = await setup();
    await createShadow(s.ctx, s.config());
    const handler = createShadowHandler(s.ctx, s.config());
    /** 寫入(或刪除)來源檔並送出對應的事件 */
    const put = async (evt: "add" | "change", rel: string, content = rel) => {
      await s.write(`brands/${rel}`, content);
      await handler(evt, s.at(`brands/${rel}`));
    };
    const del = async (rel: string) => {
      await fs.unlink(s.at(`brands/${rel}`));
      await handler("unlink", s.at(`brands/${rel}`));
    };
    return { ...s, handler, put, del };
  };

  it("刪除覆蓋檔:退回鏈上下一個有這個檔案的品牌,一層一層往上,都沒有才移除", async () => {
    const { ctx, runtime, del } = await start();

    await del("premium/c.txt");
    expect(await runtime("c.txt")).toBe("client/c.txt"); // 不是直接跳到 base

    await del("client/c.txt");
    expect(await runtime("c.txt")).toBe("base/c.txt");

    await del("base/c.txt");
    expect(existsSync(path.join(ctx.runtimeDir, "c.txt"))).toBe(false);
  });

  it("中間層新增檔案:被更近的品牌蓋住就不影響,沒被蓋住才換過去", async () => {
    const { runtime, put } = await start();

    // a.txt 原本只有 base 有 → client 新增後換成 client 的
    await put("add", "client/a.txt");
    expect(await runtime("a.txt")).toBe("client/a.txt");

    // premium 再新增 → 換成 premium 的
    await put("add", "premium/a.txt");
    expect(await runtime("a.txt")).toBe("premium/a.txt");

    // 這時中間層或最上層再怎麼變,runtime 都還是 premium 的
    await put("add", "client/a.txt", "client/a.txt v2");
    await put("change", "base/a.txt", "base/a.txt v2");
    expect(await runtime("a.txt")).toBe("premium/a.txt");
  });

  it("中間層、最上層的檔案被刪:只有它是目前生效的那一份時才影響 runtime", async () => {
    const { ctx, runtime, del } = await start();

    // c.txt 生效的是 premium 的:刪 client、base 的都不影響
    await del("client/c.txt");
    await del("base/c.txt");
    expect(await runtime("c.txt")).toBe("premium/c.txt");

    // b.txt 生效的是 client 的:刪掉就退回 base
    await del("client/b.txt");
    expect(await runtime("b.txt")).toBe("base/b.txt");

    // a.txt 生效的是 base 的:刪掉就沒了
    await del("base/a.txt");
    expect(existsSync(path.join(ctx.runtimeDir, "a.txt"))).toBe(false);
  });

  it("最上層的檔案以原子寫入存檔(換 inode):沒被蓋住的重新連結,被蓋住的不動", async () => {
    const { at, runtime, handler } = await start();
    const atomicWrite = async (rel: string, content: string) => {
      await fs.writeFile(at(`brands/${rel}.tmp`), content);
      await fs.rename(at(`brands/${rel}.tmp`), at(`brands/${rel}`));
      await handler("change", at(`brands/${rel}`));
    };

    await atomicWrite("base/a.txt", "base/a.txt v2");
    expect(await runtime("a.txt")).toBe("base/a.txt v2");

    await atomicWrite("base/b.txt", "base/b.txt v2");
    expect(await runtime("b.txt")).toBe("client/b.txt");
  });

  it("鏈以外的品牌、ignore 清單裡的路徑都不處理", async () => {
    const { ctx, at, write, handler } = await start();

    await write("brands/other/a.txt", "other/a.txt");
    await handler("add", at("brands/other/a.txt"));
    await write("brands/base/public/logo.png", "logo");
    await handler("add", at("brands/base/public/logo.png"));
    await write("brands/base/.DS_Store", "x");
    await handler("add", at("brands/base/.DS_Store"));

    expect(readFileSync(path.join(ctx.runtimeDir, "a.txt"), "utf8")).toBe(
      "base/a.txt",
    );
    expect(existsSync(path.join(ctx.runtimeDir, "public"))).toBe(false);
    expect(existsSync(path.join(ctx.runtimeDir, ".DS_Store"))).toBe(false);
  });
});

describe("createWatchHandler:三層", () => {
  // enqueue 會把錯誤吞掉只印 console.error;不檢查的話重建失敗測試也照樣通過
  let errors: MockInstance;
  beforeEach(() => {
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errors.mockRestore();
  });

  const start = async () => {
    const s = await setup();
    await createShadow(s.ctx, s.config());
    const reloaded: string[] = [];
    const removed: string[] = [];
    let fullReloads = 0;
    const watch = createWatchHandler(s.ctx, s.config(), {
      reload: (f) => void reloaded.push(path.relative(s.ctx.runtimeDir, f)),
      fullReload: () => void (fullReloads += 1),
      removed: (f) => void removed.push(path.relative(s.ctx.runtimeDir, f)),
    });
    return { ...s, watch, reloaded, removed, fullReloads: () => fullReloads };
  };

  it("最上層的檔案變動:對 runtime 的模組觸發 reload", async () => {
    const { at, watch, reloaded } = await start();

    await watch.enqueue("change", at("brands/base/a.txt"));
    await watch.enqueue("change", at("brands/client/b.txt"));

    expect(reloaded).toEqual(["a.txt", "b.txt"]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("最上層刪掉唯一的那一份:回報 removed", async () => {
    const { at, watch, reloaded, removed } = await start();

    await fs.unlink(at("brands/base/a.txt"));
    await watch.enqueue("unlink", at("brands/base/a.txt"));

    expect(removed).toEqual(["a.txt"]);
    expect(reloaded).toEqual([]);
  });

  it("中間層的 config.jsonc 改了 extends:重建,之後聽的是新的鏈", async () => {
    const { at, write, watch, runtime, reloaded, fullReloads } = await start();
    await write("brands/base-v2/a.txt", "base-v2/a.txt");

    await write("brands/client/config.jsonc", `{ "extends": "base-v2" }`);
    await watch.enqueue("change", at("brands/client/config.jsonc"));

    expect(await runtime("a.txt")).toBe("base-v2/a.txt");
    expect(fullReloads()).toBe(1);
    expect(watch.getDirs()).toEqual([
      at("brands/premium"),
      at("brands/client"),
      at("brands/base-v2"),
    ]);

    // 新的最上層:事件要處理
    await write("brands/base-v2/new.txt", "base-v2/new.txt");
    await watch.enqueue("add", at("brands/base-v2/new.txt"));
    expect(await runtime("new.txt")).toBe("base-v2/new.txt");
    expect(reloaded).toEqual(["new.txt"]);

    // 舊的最上層已經不在鏈上:事件不處理
    await write("brands/base/old.txt", "base/old.txt");
    await watch.enqueue("add", at("brands/base/old.txt"));
    await expect(runtime("old.txt")).rejects.toThrow();
    expect(reloaded).toEqual(["new.txt"]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("最上層的 config.jsonc 變動也會重新整理(title、設定都可能來自那裡)", async () => {
    const { at, write, watch, fullReloads } = await start();

    await write("brands/base/config.jsonc", `{ "title": "Base 2" }`);
    await watch.enqueue("change", at("brands/base/config.jsonc"));
    expect(fullReloads()).toBe(1);

    // 鏈以外的品牌改 config 不關這個品牌的事
    await write("brands/other/config.jsonc", `{ "title": "Other" }`);
    await watch.enqueue("add", at("brands/other/config.jsonc"));
    expect(fullReloads()).toBe(1);
  });

  it("dev 期間把鏈改壞:記錄錯誤,之後的檔案事件照常處理,不會每個都丟錯", async () => {
    const { at, write, watch, runtime, fullReloads } = await start();

    await write("brands/client/config.jsonc", `{ "extends": "premium" }`);
    await watch.enqueue("change", at("brands/client/config.jsonc"));
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0][1])).toContain("circular extends");
    expect(fullReloads()).toBe(0);

    await write("brands/premium/c.txt", "premium/c.txt v2");
    await watch.enqueue("change", at("brands/premium/c.txt"));
    expect(await runtime("c.txt")).toBe("premium/c.txt v2");
    expect(errors).toHaveBeenCalledTimes(1);

    // 改回來就恢復
    await write("brands/client/config.jsonc", `{ "extends": "base" }`);
    await watch.enqueue("change", at("brands/client/config.jsonc"));
    expect(fullReloads()).toBe(1);
    expect(errors).toHaveBeenCalledTimes(1);
  });
});

describe("shadowPlugin:三層", () => {
  it("hotUpdate 抑制鏈上每一層的內容變更;鏈以外的品牌維持 Vite 預設", async () => {
    const { ctx, at, write } = await setup();
    await write("brands/other/a.txt");
    const plugin = shadowPlugin(() => ctx, vi.fn(), vi.fn());
    await (plugin.configResolved as Function)({});
    const hot = (file: string) =>
      (plugin.hotUpdate as Function)({ type: "update", file, modules: [] });

    expect(hot(at("brands/premium/c.txt"))).toEqual([]);
    expect(hot(at("brands/client/b.txt"))).toEqual([]);
    expect(hot(at("brands/base/a.txt"))).toEqual([]);
    expect(hot(at("brands/other/a.txt"))).toBeUndefined();
  });

  it("title 沿用鏈上最近一個有 title 的品牌", async () => {
    const { ctx, write, brandsDir, config } = await setup();
    const plugin = shadowPlugin(() => ctx, vi.fn(), vi.fn());
    await (plugin.configResolved as Function)({});
    const html = () =>
      (plugin.transformIndexHtml as Function)("<title>%VITE_TITLE%</title>");

    expect(html()).toBe("<title>Base</title>"); // 隔了一層
    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "title": "Client" }`,
    );
    expect(html()).toBe("<title>Client</title>");
    expect(resolveTitle(brandsDir, "premium", config())).toBe("Client");
  });
});

describe("config 合併與 virtual:white-label:三層", () => {
  it("越遠的品牌欄位在越下面;chain 是整條鏈,extends 是直接繼承的那一個", async () => {
    const { brandsDir, write } = await setup();
    await write(
      "brands/base/config.jsonc",
      `{ "title": "Base", "phone": "base", "tier": "base", "only": "base" }`,
    );
    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "phone": "client", "tier": "client" }`,
    );
    await write(
      "brands/premium/config.jsonc",
      `{ "extends": "client", "tier": "premium" }`,
    );

    expect(resolveBrandConfig(brandsDir, "premium")).toEqual({
      extends: "client",
      chain: ["premium", "client", "base"],
      config: {
        title: "Base",
        only: "base",
        phone: "client",
        tier: "premium",
      },
    });
  });

  it("建置輸出的 brand.chain 與合併後的 config", async () => {
    const { root, write } = await setup();
    await write("brands/base/config.jsonc", `{ "title": "Base", "k": "base" }`);
    await write(
      "main.js",
      `import brand from "virtual:white-label";\nconsole.log(JSON.stringify(brand));\n`,
    );

    const out = (await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [whiteLabel({ defaultBrand: "premium" })],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: path.join(root, "main.js") },
      },
    })) as Rollup.RollupOutput;

    const code = out.output.map((o) => ("code" in o ? o.code : "")).join("\n");
    // 各打包工具輸出物件的寫法不同(引號、空白),所以逐一比對值而不是整段字串
    expect(code).toMatch(
      /chain["']?:\s*\[\s*["']premium["'],\s*["']client["'],\s*["']base["']/,
    );
    expect(code).toMatch(/extends["']?:\s*["']client["']/);
    expect(code).toMatch(/k["']?:\s*["']base["']/);
  });
});

describe("tailwind v3 preset:三層", () => {
  it("沿著鏈由近到遠找 tailwind.config.ts", async () => {
    const { root, write } = await setup();
    const ctx = resolveOptions(
      { tailwind: true },
      { VITE_BRAND: "premium" },
      root,
    );
    const presetPath = ctx.tailwind ? ctx.tailwind.presetPath : "";
    const plugin = tailwindPlugin(
      () => ctx,
      () => Promise.resolve(),
    );
    const sync = async () => {
      await (plugin.configResolved as Function)({});
      return readFileSync(presetPath, "utf8");
    };

    await write("brands/base/tailwind.config.ts", "base");
    expect(await sync()).toBe("base"); // 隔了一層

    await write("brands/client/tailwind.config.ts", "client");
    expect(await sync()).toBe("client");

    await write("brands/premium/tailwind.config.ts", "premium");
    expect(await sync()).toBe("premium");
  });
});

describe("CLI:三層", () => {
  const cliSetup = async () => {
    const s = await setup();
    await s.write(".env", "VITE_BRAND=premium\n");
    const ctx = {
      brandsDir: s.brandsDir,
      envFile: s.at(".env"),
      envKey: "VITE_BRAND",
    };
    const cli = async (...argv: string[]) => {
      const output = new PassThrough();
      let printed = "";
      output.on("data", (c) => (printed += c));
      try {
        await run(
          ["--dir", ctx.brandsDir, "--env-file", ctx.envFile, ...argv],
          { input: new PassThrough(), output },
        );
        return { printed, error: undefined };
      } catch (err) {
        return { printed, error: (err as Error).message };
      }
    };
    const brandFile = (rel: string) =>
      fs.readFile(s.at(`brands/${rel}`), "utf8");
    return { ...s, cliCtx: ctx, cli, brandFile };
  };

  it("check:多層繼承不是問題;超過層數上限是錯誤", async () => {
    const { cli, write } = await cliSetup();

    const ok = await cli("check");
    expect(ok.error).toBeUndefined();
    expect(ok.printed).not.toMatch(/warning|!/);

    for (let i = 0; i <= MAX_EXTENDS_DEPTH + 1; i++) {
      await write(
        `brands/l${i}/config.jsonc`,
        i <= MAX_EXTENDS_DEPTH ? `{ "extends": "l${i + 1}" }` : `{}`,
      );
    }
    const deep = await cli("check");
    // 只有 l0 超過;l1 以下的鏈比較短
    expect(deep.error).toBe("Found 1 error(s) and 0 warning(s)");
    expect(deep.printed).toMatch(
      new RegExp(`l0: extends more than ${MAX_EXTENDS_DEPTH} levels deep`),
    );
  });

  it("check:接到循環上的品牌也回報,因為它一樣起不來", async () => {
    const { cli, write } = await cliSetup();
    await write("brands/base/config.jsonc", `{ "extends": "client" }`);

    const { printed, error } = await cli("check");

    expect(error).toBe("Found 3 error(s) and 0 warning(s)");
    expect(printed).toContain(
      "premium: has a circular extends: premium → client → base → client",
    );
  });

  it("list:顯示整條鏈;--json 多一個 chain 欄位", async () => {
    const { cli } = await cliSetup();

    const text = (await cli("list")).printed;
    expect(text).toMatch(/^ {2}client {3}extends base$/m);
    expect(text).toMatch(/● premium {2}extends client → base$/m);

    const rows = JSON.parse((await cli("list", "--json")).printed);
    expect(rows.find((r: { name: string }) => r.name === "premium")).toEqual({
      name: "premium",
      extends: "client",
      chain: ["premium", "client", "base"],
      title: null,
      active: true,
      error: null,
    });
  });

  it("isolate:把整條鏈的檔案補進來,近的優先;config 也合併,public 設定只留自己的", async () => {
    const { cliCtx, write, brandsDir, brandFile } = await cliSetup();
    await write(
      "brands/base/config.jsonc",
      `{ "title": "Base", "phone": "base", "only": "base", "publicExclude": ["x"] }`,
    );
    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "phone": "client", "public": "brand" }`,
    );
    await write("brands/base/public/logo.png", "base/logo");
    await write("brands/client/public/logo.png", "client/logo");
    await write("brands/base/public/icon.png", "base/icon");

    await isolateBrand(cliCtx, "premium");

    expect(await brandFile("premium/a.txt")).toBe("base/a.txt");
    expect(await brandFile("premium/b.txt")).toBe("client/b.txt");
    expect(await brandFile("premium/c.txt")).toBe("premium/c.txt");
    expect(await brandFile("premium/public/logo.png")).toBe("client/logo");
    expect(await brandFile("premium/public/icon.png")).toBe("base/icon");
    // 不靠繼承也一樣:title、自訂欄位都還在
    expect(readBrandConfig(brandsDir, "premium")).toEqual({
      title: "Base",
      only: "base",
      phone: "client",
    });
    // 鏈上的其他品牌不受影響
    expect(readBrandConfig(brandsDir, "client").extends).toBe("base");
    expect(existsSync(path.join(brandsDir, "client/a.txt"))).toBe(false);
  });

  it("isolate:鏈壞掉時丟錯,不複製任何檔案", async () => {
    const { cliCtx, write, brandsDir } = await cliSetup();
    await write("brands/client/config.jsonc", `{ "extends": "nope" }`);

    await expect(isolateBrand(cliCtx, "premium")).rejects.toThrow(
      'Brand "client" extends "nope", which does not exist',
    );
    expect(existsSync(path.join(brandsDir, "premium/b.txt"))).toBe(false);
    expect(readBrandConfig(brandsDir, "premium").extends).toBe("client");
  });

  it("create:繼承模式多一層;isolate 模式複製來源整條鏈的結果", async () => {
    const { cliCtx, brandsDir, brandFile } = await cliSetup();

    const thin = await createBrand(cliCtx, "vip", "premium", false);
    expect(thin.extends).toBe("premium");
    expect(readBrandChain(brandsDir, "vip").map((l) => l.name)).toEqual([
      "vip",
      "premium",
      "client",
      "base",
    ]);

    const full = await createBrand(cliCtx, "standalone", "premium", true, "S");
    expect(full.extends).toBeUndefined();
    expect(await brandFile("standalone/a.txt")).toBe("base/a.txt");
    expect(await brandFile("standalone/b.txt")).toBe("client/b.txt");
    expect(await brandFile("standalone/c.txt")).toBe("premium/c.txt");
    expect(readBrandConfig(brandsDir, "standalone")).toEqual({ title: "S" });
  });

  it("create --isolate:來源的鏈壞掉時丟錯,不留下半成品的品牌目錄", async () => {
    const { cliCtx, write, brandsDir } = await cliSetup();
    await write("brands/client/config.jsonc", `{ "extends": "nope" }`);

    await expect(
      createBrand(cliCtx, "standalone", "premium", true),
    ).rejects.toThrow('Brand "client" extends "nope", which does not exist');
    expect(existsSync(path.join(brandsDir, "standalone"))).toBe(false);
  });

  it("writeBrandTsconfig:paths 依繼承鏈由近到遠列出每一層", async () => {
    const { root, brandsDir, write } = await cliSetup();
    await write(
      "tsconfig.json",
      `{ "compilerOptions": { "paths": { "@brand/*": ["./brands/base/*"] } } }`,
    );

    await writeBrandTsconfig(root, brandsDir, "vip", "premium");

    expect(
      JSON.parse(
        readFileSync(path.join(root, "tsconfig.brand-vip.json"), "utf8"),
      ).compilerOptions.paths,
    ).toEqual({
      "@brand/*": [
        "./brands/vip/*",
        "./brands/premium/*",
        "./brands/client/*",
        "./brands/base/*",
      ],
    });
  });
});
