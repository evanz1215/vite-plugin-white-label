/**
 * vite-brand build --concurrency:每個品牌一個子行程,同時建置。
 * 這裡真的會開子行程跑 Vite 建置,專案的 vite.config 載入的是本 repo 的 plugin 原始碼。
 */
import { describe, expect, it, onTestFinished } from "vitest";
import fs from "fs/promises";
import { existsSync, readdirSync, readFileSync, realpathSync } from "fs";
import path from "path";
import { PassThrough } from "stream";
import { run } from "../src/cli/run";
import { resolveConcurrency } from "../src/cli/build";
import { tempDir } from "./helpers";

const BRANDS = ["a", "b", "c"];

const project = async (pluginOptions = "{}") => {
  const root = realpathSync.native(await tempDir("vpt-par-"));
  const write = async (rel: string, content: string) => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  };
  // 設定檔用相對路徑引入 plugin 原始碼,Vite 才會把它(TypeScript)一起打包;
  // Vite 6 / 7 不會打包用絕對路徑引入的檔案。plugin-src 是連到本 repo src/ 的連結
  // (Windows 用 junction,不需要權限),plugin 自己的相依套件仍從 repo 解析
  await fs.symlink(
    realpathSync.native(path.resolve("src")),
    path.join(root, "plugin-src"),
    "junction",
  );
  // barrier:設了 WL_TEST_BARRIER=n 時,每個建置開始後先等到共有 n 個品牌都開始了
  // 才繼續;等不到(代表其實是一個接一個跑)就留下 <brand>.alone
  await write(
    "vite.config.mjs",
    `import fs from "node:fs";
import { whiteLabel } from "./plugin-src/index.ts";
const barrier = {
  name: "barrier",
  async buildStart() {
    const n = Number(process.env.WL_TEST_BARRIER ?? 0);
    if (!n) return;
    fs.mkdirSync("timeline", { recursive: true });
    fs.writeFileSync("timeline/" + process.env.VITE_BRAND + ".started", "");
    const until = Date.now() + 8000;
    while (fs.readdirSync("timeline").filter((f) => f.endsWith(".started")).length < n) {
      if (Date.now() > until) {
        fs.writeFileSync("timeline/" + process.env.VITE_BRAND + ".alone", "");
        return;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  },
};
export default { plugins: [whiteLabel(${pluginOptions}), barrier] };
`,
  );
  await write(
    "index.html",
    `<script type="module" src="/src/main.js"></script>`,
  );
  await write(
    "src/main.js",
    `import name from "@brand/name.js";\nconsole.log(name, import.meta.env.MODE);\n`,
  );
  for (const brand of BRANDS) {
    await write(`brands/${brand}/name.js`, `export default "brand-${brand}";`);
    await write(`brands/${brand}/public/who.txt`, `public-${brand}`);
  }

  /** 在專案目錄裡跑 CLI,回傳輸出;丟錯時連同已輸出的內容一起回傳 */
  const cli = async (...argv: string[]) => {
    const cwd = process.cwd();
    process.chdir(root);
    onTestFinished(() => process.chdir(cwd));
    const output = new PassThrough();
    let printed = "";
    output.on("data", (c) => (printed += c));
    try {
      await run(["build", ...argv], { input: new PassThrough(), output });
      return { printed, error: undefined };
    } catch (err) {
      return { printed, error: (err as Error).message };
    } finally {
      process.chdir(cwd);
    }
  };
  /** dist/<brand> 裡所有檔案的內容(檔名帶 hash,所以只看內容) */
  const output = (brand: string) => {
    const dir = path.join(root, "dist", brand);
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => readFileSync(path.join(e.parentPath, e.name), "utf8"))
      .join("\n");
  };
  return { root, write, cli, output };
};

describe("resolveConcurrency", () => {
  it("沒給是 1;數字不超過品牌數;auto 取品牌數與 CPU 數較小的", () => {
    expect(resolveConcurrency(undefined, 5)).toBe(1);
    expect(resolveConcurrency("2", 5)).toBe(2);
    expect(resolveConcurrency("8", 3)).toBe(3);
    const auto = resolveConcurrency("auto", 1000);
    expect(auto).toBeGreaterThanOrEqual(1);
    expect(auto).toBeLessThan(1000);
    expect(resolveConcurrency("auto", 1)).toBe(1);
  });

  it("不是正整數就報錯", () => {
    for (const bad of ["0", "-1", "1.5", "many", ""]) {
      expect(() => resolveConcurrency(bad, 3)).toThrow(
        /--concurrency must be a positive integer or "auto"/,
      );
    }
  });
});

describe("vite-brand build --concurrency", { timeout: 120_000 }, () => {
  it("三個品牌同時建置:每個輸出只有自己的品牌,--mode 也傳得進去", async () => {
    const { cli, output } = await project();

    const { printed, error } = await cli(
      "--all",
      "--concurrency",
      "3",
      "--mode",
      "staging",
    );

    expect(error, printed).toBeUndefined();
    for (const brand of BRANDS) {
      const out = output(brand);
      expect(out).toContain(`brand-${brand}`);
      expect(out).toContain(`public-${brand}`);
      expect(out).toMatch(/["'`]staging["'`]/);
      for (const other of BRANDS.filter((x) => x !== brand)) {
        expect(out).not.toContain(`brand-${other}`);
        expect(out).not.toContain(`public-${other}`);
      }
    }
    expect(printed).toContain("Building 3 brand(s), 3 at a time");
    expect(printed).toMatch(/✔ Built 3 brand\(s\) into dist\/<brand>\/ \(/);
  });

  it("真的同時進行:三個品牌的建置都開始之後才有任何一個結束", async () => {
    const { root, cli } = await project();
    process.env.WL_TEST_BARRIER = "3";
    onTestFinished(() => void delete process.env.WL_TEST_BARRIER);

    expect((await cli("--all", "--concurrency", "3")).error).toBeUndefined();

    expect(readdirSync(path.join(root, "timeline")).sort()).toEqual([
      "a.started",
      "b.started",
      "c.started",
    ]);
  });

  it("--concurrency 2:同時進行的不超過兩個", async () => {
    const { root, cli } = await project();
    // 等三個品牌都開始是等不到的:最多只有兩個同時在跑
    process.env.WL_TEST_BARRIER = "3";
    onTestFinished(() => void delete process.env.WL_TEST_BARRIER);

    expect((await cli("--all", "--concurrency", "2")).error).toBeUndefined();

    const alone = readdirSync(path.join(root, "timeline")).filter((f) =>
      f.endsWith(".alone"),
    );
    expect(alone.length).toBeGreaterThanOrEqual(2);
  });

  it("每個品牌的輸出各自成段,不會交錯", async () => {
    const { cli } = await project();
    const { printed } = await cli("--all", "--concurrency", "3");

    // 每個品牌一段:標題之後到下一個標題之前,只會提到自己的輸出目錄
    const sections = printed.split(
      /\n(?=\[vite-plugin-white-label\] =+ build: )/,
    );
    const byBrand = Object.fromEntries(
      sections
        .map((s) => [/build: (\w+) \(done in [\d.]+s\)/.exec(s)?.[1], s])
        .filter(([brand]) => brand),
    );
    expect(Object.keys(byBrand).sort()).toEqual(BRANDS);
    for (const brand of BRANDS) {
      expect(byBrand[brand]).toContain(`dist/${brand}/`);
      for (const other of BRANDS.filter((x) => x !== brand)) {
        expect(byBrand[brand]).not.toContain(`dist/${other}/`);
      }
    }
  });

  it("結果與逐一建置相同", async () => {
    const { root, cli } = await project();
    const snapshot = () =>
      Object.fromEntries(
        readdirSync(path.join(root, "dist"), {
          recursive: true,
          withFileTypes: true,
        })
          .filter((e) => e.isFile())
          .map((e) => {
            const abs = path.join(e.parentPath, e.name);
            return [
              path.relative(root, abs).replaceAll("\\", "/"),
              readFileSync(abs, "utf8"),
            ];
          }),
      );

    expect((await cli("--all")).error).toBeUndefined();
    const sequential = snapshot();
    await fs.rm(path.join(root, "dist"), { recursive: true });
    expect((await cli("--all", "--concurrency", "auto")).error).toBeUndefined();

    expect(Object.keys(sequential).length).toBeGreaterThan(6);
    expect(snapshot()).toEqual(sequential);
  });

  it("一個品牌失敗:回報是哪一個並附上它的錯誤輸出,其他品牌不受影響", async () => {
    const { root, write, cli } = await project();
    await write("brands/b/name.js", `export default "unterminated;`);

    const { printed, error } = await cli("a", "b", "c", "--concurrency", "3");

    expect(error).toBe("Build failed for: b");
    expect(printed).toMatch(/build: b \(FAILED in [\d.]+s\)/);
    expect(printed).toContain("name.js"); // Vite 的錯誤訊息有被印出來
    expect(printed).not.toContain("✔ Built");
    expect(existsSync(path.join(root, "dist/a/index.html"))).toBe(true);
    expect(existsSync(path.join(root, "dist/c/index.html"))).toBe(true);
    expect(existsSync(path.join(root, "dist/b/index.html"))).toBe(false);
  });

  it("失敗之後不再開始還沒輪到的品牌", async () => {
    const { root, write, cli } = await project();
    await write("brands/a/name.js", `export default "unterminated;`);
    await write("brands/b/name.js", `export default "unterminated;`);

    // 一次兩個:a 與 b 先跑,不管誰先結束都是失敗 → c 不會開始
    const { error } = await cli("a", "b", "c", "--concurrency", "2");

    expect(error).toMatch(/^Build failed for: (a, b|b, a); not started: c$/);
    expect(existsSync(path.join(root, "dist/c"))).toBe(false);
  });

  it("重複的品牌名只建置一次", async () => {
    const { cli } = await project();
    const { printed, error } = await cli("a", "a,b", "--concurrency", "4");

    expect(error).toBeUndefined();
    expect(printed).toContain("Building 2 brand(s), 2 at a time");
    expect(printed.match(/build: a \(/g)).toHaveLength(1);
  });

  it("tailwind 選項(Tailwind v3 的 preset 是共用的)不能平行建置:明確報錯;逐一建置照常", async () => {
    const { root, cli } = await project("{ tailwind: true }");

    const parallel = await cli("--all", "--concurrency", "2");
    expect(parallel.error).toMatch(/^Build failed for: /);
    expect(parallel.printed).toContain(
      "cannot be used when several brands run at the same time",
    );
    expect(parallel.printed).toContain("--concurrency 1");

    const sequential = await cli("--all");
    expect(sequential.error).toBeUndefined();
    expect(existsSync(path.join(root, "dist/c/index.html"))).toBe(true);
  });

  it("平行建置不會改到這個行程的品牌變數", async () => {
    const { cli } = await project();
    const before = process.env.VITE_BRAND;
    onTestFinished(() => {
      if (before === undefined) delete process.env.VITE_BRAND;
      else process.env.VITE_BRAND = before;
    });
    process.env.VITE_BRAND = "untouched";

    expect((await cli("a", "b", "--concurrency", "2")).error).toBeUndefined();
    expect(process.env.VITE_BRAND).toBe("untouched");
  });
});
