import { describe, expect, it, onTestFinished, vi } from "vitest";
import fs from "fs/promises";
import path from "path";
import { existsSync } from "fs";
import { createShadow, MARKER, TMP_PREFIX } from "../src/plugins/shadow";
import { readBrandConfig, resolveOptions } from "../src/options";
import { tempDir } from "./helpers";

const setup = async () => {
  const root = await tempDir("vpt-");
  const write = async (rel: string, content: string) => {
    const p = path.join(root, rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content);
  };

  await write("brands/base/components/Logo.vue", "base-logo");
  await write("brands/base/views/Home.vue", "base-home");
  await write("brands/base/public/favicon.ico", "icon");
  await write("brands/client/components/Logo.vue", "client-logo");

  const ctx = resolveOptions({}, { VITE_BRAND: "client" }, root);
  return { root, ctx };
};

describe("createShadow", () => {
  it("客戶檔案覆蓋 extends,缺檔由 extends 補上,public 不進 shadow", async () => {
    const { root, ctx } = await setup();

    await createShadow(ctx, { extends: "base" });

    const read = (rel: string) =>
      fs.readFile(path.join(ctx.runtimeDir, rel), "utf8");

    expect(await read("components/Logo.vue")).toBe("client-logo"); // 覆蓋
    expect(await read("views/Home.vue")).toBe("base-home"); // 繼承補鏈
    await expect(read("public/favicon.ico")).rejects.toThrow(); // ignore

    // hard link:同 inode,改來源內容 runtime 立即同步
    await fs.writeFile(
      path.join(root, "brands/client/components/Logo.vue"),
      "client-logo-v2",
    );
    expect(await read("components/Logo.vue")).toBe("client-logo-v2");
  });

  it("品牌不存在 → 丟出列出可用品牌的錯誤,且不動 runtime 目錄", async () => {
    const { root } = await setup();
    const ctx = resolveOptions({}, {}, root); // 沒設品牌 → "default"
    // 品牌目錄同時是 package 時會有 node_modules,不能列為品牌
    await fs.mkdir(path.join(root, "brands/node_modules"));

    await expect(createShadow(ctx, {})).rejects.toThrow(
      /Brand "default" not found.*Available brands: base, client/,
    );
    expect(existsSync(ctx.runtimeDir)).toBe(false);

    const noDir = resolveOptions({ brandsDir: "./nope" }, {}, root);
    await expect(createShadow(noDir, {})).rejects.toThrow(
      "Brands directory not found",
    );
  });

  it("extends 指向不存在的品牌 → 丟錯", async () => {
    const { ctx } = await setup();

    await expect(createShadow(ctx, { extends: "ghost" })).rejects.toThrow(
      'extends "ghost", which does not exist',
    );
  });

  it("extends 品牌本身也有 extends → 警告只繼承一層,仍照常建立", async () => {
    const { root, ctx } = await setup();
    await fs.writeFile(
      path.join(root, "brands/base/config.jsonc"),
      `{ "extends": "client" }`,
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      await createShadow(ctx, { extends: "base" });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('"base" itself extends "client"'),
      );
      expect(existsSync(path.join(ctx.runtimeDir, "views/Home.vue"))).toBe(
        true,
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("無 extends 時只鋪當前品牌", async () => {
    const { ctx } = await setup();

    await createShadow(ctx, {});

    const files = await fs.readdir(ctx.runtimeDir, { recursive: true });
    expect(
      files
        .map(String)
        .map((f) => f.replaceAll("\\", "/"))
        .sort(),
    ).toEqual(["components", "components/Logo.vue"].sort());
    // marker 在品牌檔案的上一層,不混在品牌檔案裡
    expect(existsSync(path.join(ctx.brandRuntimeDir, MARKER))).toBe(true);
  });
});

// 每個品牌有自己的合成目錄,切換品牌不再共用同一個目錄;但同一個目錄仍會被重建
// (dev server 重啟、改了 extends)。這裡固定目錄、換來源品牌,測的是重建的做法
describe("重建時差異同步(同一個目錄換內容不閃斷)", () => {
  const ino = async (p: string) => (await fs.stat(p, { bigint: true })).ino;

  /** base 有兩個共用檔,a / b 兩個品牌各自覆蓋 Logo,a 另有自己獨有的 Promo */
  const setupSwitch = async () => {
    const { root, ctx } = await setup();
    const write = async (rel: string, content: string) => {
      const p = path.join(root, rel);
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, content);
    };
    await write("brands/a/components/Logo.vue", "a-logo");
    await write("brands/a/extra/Promo.vue", "a-promo");
    await write("brands/b/components/Logo.vue", "b-logo");
    const as = (brand: string) => ({ ...ctx, brand });
    const rt = (rel: string) => path.join(ctx.runtimeDir, rel);
    const marker = path.join(ctx.brandRuntimeDir, MARKER);
    return { root, ctx, as, rt, marker };
  };

  it("兩個品牌共用的檔案:inode 不變(不產生任何事件),其餘換成新品牌的", async () => {
    const { as, rt, marker } = await setupSwitch();
    await createShadow(as("a"), { extends: "base" });
    const sharedBefore = await ino(rt("views/Home.vue"));
    const markerBefore = (await fs.stat(marker)).mtimeMs;
    // 重連到同一個來源 inode 也不變,所以另外確認共用檔根本沒被重連
    const link = vi.spyOn(fs, "link");
    onTestFinished(() => link.mockRestore());

    await createShadow(as("b"), { extends: "base" });

    const relinked = link.mock.calls.map(([src]) => path.basename(String(src)));
    expect(relinked).toEqual(["Logo.vue"]);

    expect(await ino(rt("views/Home.vue"))).toBe(sharedBefore);
    expect((await fs.stat(marker)).mtimeMs).toBe(markerBefore);
    expect(await fs.readFile(rt("components/Logo.vue"), "utf8")).toBe("b-logo");
    // 舊品牌獨有的檔案與空掉的目錄都清掉
    expect(existsSync(rt("extra"))).toBe(false);
    // 沒有殘留暫存檔
    const files = await fs.readdir(rt("."), { recursive: true });
    expect(files.map(String).filter((f) => f.includes(TMP_PREFIX))).toEqual([]);
  });

  it("切換過程中,兩個品牌都有的路徑一刻都不會消失", async () => {
    const { as, rt } = await setupSwitch();
    await createShadow(as("a"), { extends: "base" });

    // 原本的做法(先清空再連結)在這裡一定抓得到空窗
    const watched = ["views/Home.vue", "components/Logo.vue"].map(rt);
    // 輪詢只看得到跨過 event loop 的空窗;另外直接確認共用路徑從來沒被刪除過
    const deleted: string[] = [];
    const realUnlink = fs.unlink;
    const realRm = fs.rm;
    const spies = [
      vi.spyOn(fs, "unlink").mockImplementation(async (p) => {
        deleted.push(path.resolve(String(p)));
        return realUnlink(p);
      }),
      vi.spyOn(fs, "rm").mockImplementation(async (p, opts) => {
        deleted.push(path.resolve(String(p)));
        return realRm(p, opts);
      }),
    ];
    onTestFinished(() => spies.forEach((s) => s.mockRestore()));
    const missing = new Set<string>();
    let polling = true;
    const poll = (async () => {
      while (polling) {
        for (const f of watched) if (!existsSync(f)) missing.add(f);
        await new Promise((r) => setImmediate(r));
      }
    })();

    for (let i = 0; i < 10; i++) {
      await createShadow(as(i % 2 ? "a" : "b"), { extends: "base" });
    }
    polling = false;
    await poll;

    expect([...missing]).toEqual([]);
    expect(deleted.filter((p) => watched.includes(p))).toEqual([]);
    // 確認監看有效:a 獨有的 extra/ 在切到 b 時確實被刪
    expect(deleted).toContain(rt("extra"));
  });

  it("檔案與同名目錄互換、上次中斷留下的暫存檔,都會被收拾乾淨", async () => {
    const { root, as, rt } = await setupSwitch();
    await createShadow(as("a"), { extends: "base" });
    // a 的 extra 是目錄;b 把 extra 做成檔案
    await fs.writeFile(path.join(root, "brands/b/extra"), "b-extra-file");
    await fs.writeFile(rt(`components/${TMP_PREFIX}1-0-Logo.vue`), "stale");

    await createShadow(as("b"), { extends: "base" });
    expect(await fs.readFile(rt("extra"), "utf8")).toBe("b-extra-file");
    expect(existsSync(rt(`components/${TMP_PREFIX}1-0-Logo.vue`))).toBe(false);

    // 再換回來:檔案變回目錄
    await createShadow(as("a"), { extends: "base" });
    expect(await fs.readFile(rt("extra/Promo.vue"), "utf8")).toBe("a-promo");
  });
});

describe("同一個目錄同時被兩邊同步", () => {
  it("暫存檔在 rename 之前被對方清掉:重做一次,不報錯也不留暫存檔", async () => {
    const { ctx } = await setup();
    // 模擬另一邊(同品牌的 dev server 或建置)清多餘檔案時刪掉我們的暫存檔:
    // 每個檔案的第一次 rename 之前,暫存檔都先消失
    const realRename = fs.rename;
    const seen = new Set<string>();
    let vanished = 0;
    const rename = vi
      .spyOn(fs, "rename")
      .mockImplementation(async (from, to) => {
        if (!seen.has(String(to))) {
          seen.add(String(to));
          vanished++;
          await fs.unlink(from);
        }
        return realRename(from, to);
      });
    onTestFinished(() => rename.mockRestore());

    await createShadow(ctx, { extends: "base" });

    expect(vanished).toBe(2); // Logo.vue 與 Home.vue
    const read = (rel: string) =>
      fs.readFile(path.join(ctx.runtimeDir, rel), "utf8");
    expect(await read("components/Logo.vue")).toBe("client-logo");
    expect(await read("views/Home.vue")).toBe("base-home");
    const files = await fs.readdir(ctx.runtimeDir, { recursive: true });
    expect(files.map(String).filter((f) => f.includes(TMP_PREFIX))).toEqual([]);
  });

  it("暫存檔一直被刪:試幾次後放棄並報錯,不會無限重試", async () => {
    const { ctx } = await setup();
    const realRename = fs.rename;
    const rename = vi
      .spyOn(fs, "rename")
      .mockImplementation(async (from, to) => {
        await fs.unlink(from);
        return realRename(from, to);
      });
    onTestFinished(() => rename.mockRestore());

    await expect(createShadow(ctx, {})).rejects.toThrow(/ENOENT/);
    // 只有一個檔案(Logo.vue):第一次加上 5 次重試
    expect(rename).toHaveBeenCalledTimes(6);
  });

  it("來源檔案也不見了(品牌檔案剛被刪):不重試,照原本的錯誤處理", async () => {
    const { root, ctx } = await setup();
    const realRename = fs.rename;
    const rename = vi
      .spyOn(fs, "rename")
      .mockImplementation(async (from, to) => {
        await fs.unlink(from);
        await fs.rm(path.join(root, "brands/client/components/Logo.vue"));
        return realRename(from, to);
      });
    onTestFinished(() => rename.mockRestore());

    await expect(createShadow(ctx, {})).rejects.toThrow(/ENOENT/);
    expect(rename).toHaveBeenCalledTimes(1);
  });
});

describe("runtimeDir 所有權防護", () => {
  it("拒絕清除不是本套件建立的 runtimeDir,原有內容不動", async () => {
    const { ctx } = await setup();
    await fs.mkdir(ctx.runtimeDir, { recursive: true });
    await fs.writeFile(path.join(ctx.runtimeDir, "precious.txt"), "keep me");

    await expect(createShadow(ctx, {})).rejects.toThrow("refusing to delete");
    expect(
      await fs.readFile(path.join(ctx.runtimeDir, "precious.txt"), "utf8"),
    ).toBe("keep me");
  });

  it("自己建立的 runtimeDir 可以重複重建(dev server 重啟)", async () => {
    const { ctx } = await setup();

    await createShadow(ctx, {});
    await expect(createShadow(ctx, {})).resolves.toBeUndefined();

    // marker 在重建後仍在
    expect(existsSync(path.join(ctx.brandRuntimeDir, MARKER))).toBe(true);
  });

  it("runtimeDir 存在但沒有 marker,內容卻是空的 → 視為可用(dev server 不被擋)", async () => {
    const { ctx } = await setup();
    await fs.mkdir(ctx.runtimeDir, { recursive: true });

    await expect(createShadow(ctx, {})).resolves.toBeUndefined();
    expect(existsSync(path.join(ctx.brandRuntimeDir, MARKER))).toBe(true);
  });
});

describe("原子替換的失敗處理", () => {
  const logo = (ctx: { runtimeDir: string }) =>
    path.join(ctx.runtimeDir, "components/Logo.vue");
  const tmpFiles = async (dir: string) =>
    (await fs.readdir(dir, { recursive: true }))
      .map(String)
      .filter((f) => f.includes(TMP_PREFIX));

  it("rename 暫時被占用(Windows EPERM)會重試,最後仍換成新內容", async () => {
    const { root, ctx } = await setup();
    await createShadow(ctx, {});
    await fs.writeFile(path.join(root, "brands/base/components/Logo.vue"), "x");
    await fs.rm(path.join(root, "brands/client/components/Logo.vue"));

    const realRename = fs.rename;
    let failures = 0;
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (failures < 2) {
        failures++;
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      }
      return realRename(from, to);
    });
    onTestFinished(() => spy.mockRestore());

    await createShadow(ctx, { extends: "base" });

    expect(failures).toBe(2);
    expect(await fs.readFile(logo(ctx), "utf8")).toBe("x");
    expect(await tmpFiles(ctx.runtimeDir)).toEqual([]);
  });

  it("rename 一直失敗:丟錯、刪掉暫存檔、原檔不動;下一次重建可以恢復", async () => {
    const { ctx } = await setup();
    await createShadow(ctx, {});

    // Home 立刻失敗(不重試的錯誤),Logo 一直被占用(重試到放棄)。
    // createShadow 必須等 Logo 也收完暫存檔才回報,不能在 Home 失敗時就先返回
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (_from, to) => {
      const code = String(to).endsWith("Home.vue") ? "EINVAL" : "EPERM";
      throw Object.assign(new Error(code), { code });
    });
    // base 的 Logo 被 client 覆蓋,換成「只有 base」時一定要替換它
    await expect(createShadow({ ...ctx, brand: "base" }, {})).rejects.toThrow(
      /EPERM|EINVAL/,
    );
    spy.mockRestore();

    expect(await fs.readFile(logo(ctx), "utf8")).toBe("client-logo");
    expect(await tmpFiles(ctx.runtimeDir)).toEqual([]);

    await createShadow({ ...ctx, brand: "base" }, {});
    expect(await fs.readFile(logo(ctx), "utf8")).toBe("base-logo");
  });

  it("跨磁碟無法 hard link(EXDEV)→ 改用複製並警告", async () => {
    const { ctx } = await setup();
    const spy = vi
      .spyOn(fs, "link")
      .mockRejectedValue(Object.assign(new Error("EXDEV"), { code: "EXDEV" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => {
      spy.mockRestore();
      warn.mockRestore();
    });

    await createShadow(ctx, {});

    expect(await fs.readFile(logo(ctx), "utf8")).toBe("client-logo");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cross-device"));
  });
});

describe("ignore 比對基準", () => {
  it("專案路徑本身含 public/ 時不得誤過濾整個品牌", async () => {
    // 重現 /var/www/public/myapp 這類部署路徑
    const tmp = await tempDir("vpt-pub-");
    const root = path.join(tmp, "public", "proj");
    const write = async (rel: string, content: string) => {
      const p = path.join(root, rel);
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, content);
    };
    await write("brands/base/components/Logo.vue", "base-logo");

    const ctx = resolveOptions({}, { VITE_BRAND: "base" }, root);
    await createShadow(ctx, {});

    expect(existsSync(path.join(ctx.runtimeDir, "components/Logo.vue"))).toBe(
      true,
    );
  });

  it("只是字尾像 ignore 項目的檔案不該被過濾", async () => {
    const { root, ctx } = await setup();
    await fs.writeFile(
      path.join(root, "brands/client/my.DS_Store_backup"),
      "x",
    );

    await createShadow(ctx, {});

    expect(existsSync(path.join(ctx.runtimeDir, "my.DS_Store_backup"))).toBe(
      true,
    );
  });
});

describe("config.jsonc 驗證", () => {
  it("extends 不得逃出 brandsDir", async () => {
    const root = await tempDir("vpt-ext-");
    await fs.mkdir(path.join(root, "secret"), { recursive: true });
    await fs.writeFile(
      path.join(root, "secret/leak.txt"),
      "should not be linked",
    );
    await fs.mkdir(path.join(root, "brands/client"), { recursive: true });
    await fs.writeFile(
      path.join(root, "brands/client/config.jsonc"),
      `{ "extends": "../secret" }`,
    );

    expect(() => readBrandConfig(path.join(root, "brands"), "client")).toThrow(
      "Invalid brand name",
    );
  });

  it("非字串的 extends / title 在讀取時就被拒絕,不會炸在 transformIndexHtml", async () => {
    const r = await tempDir("vpt-title-");
    const write = async (brand: string, content: string) => {
      await fs.mkdir(path.join(r, "brands", brand), { recursive: true });
      await fs.writeFile(
        path.join(r, "brands", brand, "config.jsonc"),
        content,
      );
    };
    await write("a", `{ "title": 123 }`);
    await write("b", `{ "extends": ["base"] }`);

    expect(() => readBrandConfig(path.join(r, "brands"), "a")).toThrow(
      "title in brand a must be a string",
    );
    expect(() => readBrandConfig(path.join(r, "brands"), "b")).toThrow(
      "extends in brand b must be a string",
    );
  });
});
