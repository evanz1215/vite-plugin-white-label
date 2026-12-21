/**
 * vite-brand dev:每個品牌一個子行程的 dev server,同時開著。
 * 這裡真的會開子行程跑 Vite dev server,專案的 vite.config 載入的是本 repo 的 plugin 原始碼。
 */
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { resolveConfig } from "vite";
import fs from "fs/promises";
import { existsSync, readFileSync, realpathSync } from "fs";
import net from "net";
import path from "path";
import { PassThrough } from "stream";
import { run } from "../src/cli/run";
import { whiteLabel } from "../src/index";
import { resolvePort, type DevServerInfo } from "../src/cli/dev";
import { tempDir } from "./helpers";

/** 連續 n 個都沒人用的 port 的第一個 */
const freePorts = async (n: number) => {
  const free = (port: number) =>
    new Promise<boolean>((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "localhost", () => server.close(() => resolve(true)));
    });
  for (let base = 20000 + Math.floor(Math.random() * 20000); ; base += n) {
    const all = await Promise.all(
      Array.from({ length: n }, (_, i) => free(base + i)),
    );
    if (all.every(Boolean)) return base;
  }
};

const project = async (
  pluginOptions = "{}",
  viteOptions = "",
  withPackageJson = true,
) => {
  const root = realpathSync.native(await tempDir("vpt-dev-"));
  const write = async (rel: string, content: string) => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  };
  // 見 build-parallel.test.ts:設定檔要用相對路徑引入 plugin 原始碼
  await fs.symlink(
    realpathSync.native(path.resolve("src")),
    path.join(root, "plugin-src"),
    "junction",
  );
  // probe:把每個品牌解析出來的 cacheDir 與要求的 port 記下來;WL_TEST_FAIL 指定的品牌啟動時失敗
  await write(
    "vite.config.mjs",
    `import fs from "node:fs";
import { whiteLabel } from "./plugin-src/index.ts";
const probe = {
  name: "probe",
  configResolved(config) {
    const brand = process.env.VITE_BRAND;
    fs.mkdirSync("probe", { recursive: true });
    fs.writeFileSync("probe/" + brand + ".cache", config.cacheDir);
    fs.writeFileSync("probe/" + brand + ".port", String(config.server.port));
    if (process.env.WL_TEST_FAIL === brand) throw new Error("boom in " + brand);
  },
};
export default { ${viteOptions} plugins: [whiteLabel(${pluginOptions}), probe] };
`,
  );
  await write(
    "index.html",
    `<script type="module" src="/src/main.js"></script>`,
  );
  await write(
    "src/main.js",
    `import name from "@brand/name.js";\nconsole.log(name);\n`,
  );
  for (const brand of ["a", "b", "c"]) {
    await write(`brands/${brand}/name.js`, `export default "brand-${brand}";`);
    await write(`brands/${brand}/public/who.txt`, `public-${brand}`);
  }
  await write(".env.development", "VITE_BRAND=c\n");
  if (withPackageJson) await write("package.json", `{ "type": "module" }`);

  /**
   * 執行 vite-brand dev。所有 server 都起來後呼叫 ready(servers),它結束後中止;
   * 回傳印出的內容、servers 與錯誤訊息(沒有錯誤時為 undefined)
   */
  const dev = async (
    args: string[],
    ready: (servers: DevServerInfo[]) => Promise<void> | void = () => {},
  ) => {
    const output = new PassThrough();
    let printed = "";
    output.on("data", (chunk) => (printed += chunk));
    const controller = new AbortController();
    let servers: DevServerInfo[] | undefined;
    let readyError: unknown;
    const cwd = process.cwd();
    process.chdir(root);
    let error: string | undefined;
    try {
      await run(
        [
          "--dir",
          path.join(root, "brands"),
          "--env-file",
          path.join(root, ".env.development"),
          "dev",
          ...args,
        ],
        {
          input: new PassThrough(),
          output,
          signal: controller.signal,
          onDevReady: (s) => {
            servers = s;
            Promise.resolve(ready(s))
              .catch((err) => (readyError = err))
              .finally(() => controller.abort());
          },
        },
      );
    } catch (err) {
      error = (err as Error).message;
    } finally {
      process.chdir(cwd);
    }
    if (readyError) throw readyError;
    return { printed, servers, error };
  };
  return { root, write, dev };
};

const text = async (url: string) => (await fetch(url)).text();

describe("resolvePort", () => {
  it("沒給:5173", () => {
    expect(resolvePort(undefined)).toBe(5173);
  });

  it("1–65535 的整數", () => {
    expect(resolvePort("1")).toBe(1);
    expect(resolvePort("8080")).toBe(8080);
    expect(resolvePort("65535")).toBe(65535);
  });

  it.each(["0", "65536", "-1", "80.5", "abc", ""])("%j:報錯", (value) => {
    expect(() => resolvePort(value)).toThrow(
      `--port must be an integer from 1 to 65535, got ${JSON.stringify(value)}`,
    );
  });
});

describe("vite-brand dev", () => {
  it("兩個品牌各一個 dev server:各自提供自己的品牌,port 依序排", async () => {
    const { root, dev } = await project();
    const port = await freePorts(2);
    const seen: Record<string, { main: string; pub: string }> = {};

    const { printed, servers, error } = await dev(
      ["a", "b", "--port", String(port)],
      async (list) => {
        for (const { brand, url } of list) {
          seen[brand] = {
            main: await text(`${url}src/main.js`),
            pub: await text(`${url}who.txt`),
          };
        }
      },
    );

    expect(error, printed).toBeUndefined();
    expect(servers).toEqual([
      { brand: "a", url: `http://localhost:${port}/` },
      { brand: "b", url: `http://localhost:${port + 1}/` },
    ]);
    // 模組來自各自的合成目錄,public 也是各自的
    expect(seen.a.main).toContain("/.runtime/a/brand/name.js");
    expect(seen.b.main).toContain("/.runtime/b/brand/name.js");
    expect(seen.a.pub).toBe("public-a");
    expect(seen.b.pub).toBe("public-b");
    expect(printed).toContain(`[a] http://localhost:${port}/`);
    expect(printed).toContain(`[b] http://localhost:${port + 1}/`);
    // port 是照品牌順序指定的,不是靠 Vite 碰到占用才往後找(那樣誰拿到哪個看運氣)
    const asked = (brand: string) =>
      readFileSync(path.join(root, `probe/${brand}.port`), "utf8");
    expect([asked("a"), asked("b")]).toEqual([`${port}`, `${port + 1}`]);
    // 沒指定的品牌不會被啟動
    expect(existsSync(path.join(root, ".runtime/c"))).toBe(false);
  });

  it("不改 env 檔,也不改這個行程的品牌變數", async () => {
    const { root, dev } = await project();
    process.env.VITE_BRAND = "c";
    onTestFinished(() => void delete process.env.VITE_BRAND);

    const { error, printed } = await dev([
      "a",
      "b",
      "--port",
      String(await freePorts(2)),
    ]);

    expect(error, printed).toBeUndefined();
    expect(readFileSync(path.join(root, ".env.development"), "utf8")).toBe(
      "VITE_BRAND=c\n",
    );
    expect(process.env.VITE_BRAND).toBe("c");
  });

  it("中止之後所有 dev server 都關掉", async () => {
    const { dev } = await project();
    let urls: string[] = [];

    let aborted = 0;
    const { error, printed } = await dev(
      ["a", "b", "--port", String(await freePorts(2))],
      async (list) => {
        urls = list.map((s) => s.url!);
        for (const url of urls) expect((await fetch(url)).status).toBe(200);
        aborted = Date.now();
      },
    );
    const stopped = Date.now();

    expect(error, printed).toBeUndefined();
    expect(urls).toHaveLength(2);
    for (const url of urls) await expect(fetch(url)).rejects.toThrow();
    // 是通知子行程自己關好的,不是等逾時(3 秒)後強制結束
    expect(stopped - aborted).toBeLessThan(2000);
  });

  it("--all:每個品牌都啟動", async () => {
    const { dev } = await project();

    const { servers, error, printed } = await dev([
      "--all",
      "--port",
      String(await freePorts(3)),
    ]);

    expect(error, printed).toBeUndefined();
    expect(servers?.map((s) => s.brand)).toEqual(["a", "b", "c"]);
    expect(new Set(servers?.map((s) => s.url)).size).toBe(3);
  });

  it("幾個品牌同時開:相依套件的快取目錄每個品牌各一個", async () => {
    const { root, dev } = await project();

    const { error, printed } = await dev([
      "a",
      "b",
      "--port",
      String(await freePorts(2)),
    ]);

    expect(error, printed).toBeUndefined();
    const cache = (brand: string) =>
      readFileSync(path.join(root, `probe/${brand}.cache`), "utf8");
    expect(path.normalize(cache("a"))).toBe(
      path.join(root, "node_modules/.vite/a"),
    );
    expect(path.normalize(cache("b"))).toBe(
      path.join(root, "node_modules/.vite/b"),
    );
  });

  it("使用者自己設的 cacheDir:在它底下分品牌", async () => {
    const { root, dev } = await project("{}", `cacheDir: "my-cache",`);

    const { error, printed } = await dev([
      "a",
      "b",
      "--port",
      String(await freePorts(2)),
    ]);

    expect(error, printed).toBeUndefined();
    expect(
      path.normalize(readFileSync(path.join(root, "probe/b.cache"), "utf8")),
    ).toBe(path.join(root, "my-cache/b"));
  });

  it("專案沒有 package.json:Vite 的預設快取是 <root>/.vite,在它底下分品牌", async () => {
    const { root, dev } = await project("{}", "", false);

    const { error, printed } = await dev([
      "a",
      "b",
      "--port",
      String(await freePorts(2)),
    ]);

    expect(error, printed).toBeUndefined();
    expect(
      path.normalize(readFileSync(path.join(root, "probe/a.cache"), "utf8")),
    ).toBe(path.join(root, ".vite/a"));
  });

  it("平行建置不分快取目錄:只有 dev server 才需要", async () => {
    const { root } = await project();
    vi.stubEnv("VITE_BRAND", "a");
    vi.stubEnv("VITE_PLUGIN_WHITE_LABEL_PARALLEL", "1");
    const resolve = (command: "build" | "serve") =>
      resolveConfig(
        {
          root,
          configFile: false,
          plugins: [whiteLabel()],
          logLevel: "silent",
        },
        command,
      );

    expect(path.normalize((await resolve("build")).cacheDir)).toBe(
      path.join(root, "node_modules/.vite"),
    );
    expect(path.normalize((await resolve("serve")).cacheDir)).toBe(
      path.join(root, "node_modules/.vite/a"),
    );
  });

  it("只開一個品牌:和直接跑 vite 一樣,快取目錄不變", async () => {
    const { root, dev } = await project();

    const { servers, error, printed } = await dev([
      "a",
      "--port",
      String(await freePorts(1)),
    ]);

    expect(error, printed).toBeUndefined();
    expect(servers?.map((s) => s.brand)).toEqual(["a"]);
    expect(
      path.normalize(readFileSync(path.join(root, "probe/a.cache"), "utf8")),
    ).toBe(path.join(root, "node_modules/.vite"));
  });

  it("一個品牌啟動失敗:回報是哪一個並附上它的輸出,其他的也關掉", async () => {
    const { dev } = await project();
    process.env.WL_TEST_FAIL = "b";
    onTestFinished(() => void delete process.env.WL_TEST_FAIL);
    const port = await freePorts(2);

    const { error, printed, servers } = await dev([
      "a",
      "b",
      "--port",
      String(port),
    ]);

    expect(error).toBe("Dev server stopped for: b");
    expect(servers).toBeUndefined(); // 沒有全部起來
    // b 的錯誤輸出每一行都標了是誰的
    const lines = printed.split("\n").filter((l) => l.includes("boom in b"));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/^\[b\] /);
    await expect(fetch(`http://localhost:${port}/`)).rejects.toThrow();
  });

  it("重複的品牌名只啟動一次", async () => {
    const { dev } = await project();

    const { servers, error, printed } = await dev([
      "a",
      "a,b",
      "--port",
      String(await freePorts(2)),
    ]);

    expect(error, printed).toBeUndefined();
    expect(servers?.map((s) => s.brand)).toEqual(["a", "b"]);
  });

  it("--mode 傳給 Vite", async () => {
    const { write, dev } = await project();
    await write(
      "src/main.js",
      `import name from "@brand/name.js";\nconsole.log(name, import.meta.env.MODE);\n`,
    );
    let main = "";

    const { error, printed } = await dev(
      ["a", "--mode", "staging", "--port", String(await freePorts(1))],
      async ([{ url }]) => {
        main = await text(`${url}@vite/env`);
        main += await text(`${url}src/main.js`);
      },
    );

    expect(error, printed).toBeUndefined();
    expect(main).toContain(`"staging"`);
  });

  it("tailwind 選項(Tailwind v3 的 preset 是共用的):幾個品牌同時開會報錯,一次開一個可以", async () => {
    const { dev } = await project(`{ tailwind: true }`);

    const many = await dev(["a", "b", "--port", String(await freePorts(2))]);
    expect(many.error).toMatch(/^Dev server stopped for: /);
    expect(many.printed).toContain(
      "The tailwind option (Tailwind v3 preset sync) cannot be used when several brands run at the same time",
    );

    const one = await dev(["a", "--port", String(await freePorts(1))]);
    expect(one.error, one.printed).toBeUndefined();
  });

  it("沒給品牌、品牌不存在、--all 與品牌名並用、port 不合法:報錯,不啟動任何 server", async () => {
    const { root, dev } = await project();

    expect((await dev([])).error).toBe(
      "dev needs at least one brand, or --all",
    );
    expect((await dev(["a", "nope"])).error).toBe("Brand does not exist: nope");
    expect((await dev(["a", "--all"])).error).toBe(
      "dev takes either brand names or --all, not both",
    );
    expect((await dev(["a", "--port", "x"])).error).toBe(
      `--port must be an integer from 1 to 65535, got "x"`,
    );
    expect((await dev(["a", "b", "--port", "65535"])).error).toBe(
      "--port 65535 leaves no room for 2 brand(s): ports end at 65535",
    );
    expect(existsSync(path.join(root, ".runtime"))).toBe(false);
  });
});
