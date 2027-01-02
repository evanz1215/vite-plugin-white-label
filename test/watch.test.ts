import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import fs from "fs/promises";
import { existsSync } from "fs";
import { EventEmitter } from "events";
import path from "path";
import {
  createShadow,
  createShadowHandler,
  createWatchHandler,
  shadowPlugin,
  TMP_PREFIX,
} from "../src/plugins/shadow";
import { resolveOptions } from "../src/options";
import { tempDir } from "./helpers";

const setup = async () => {
  const root = await tempDir("vpt-watch-");
  const write = async (rel: string, content: string) => {
    const p = path.join(root, rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content);
  };

  await write("brands/base/views/Home.vue", "base-home");
  await write(
    "brands/client/config.jsonc",
    `{ "title": "Client", "extends": "base" }`,
  );

  const ctx = resolveOptions({}, { VITE_BRAND: "client" }, root);
  const brandConfig = { extends: "base" };
  await createShadow(ctx, brandConfig);

  return {
    root,
    ctx,
    write,
    handler: createShadowHandler(ctx, brandConfig),
    at: (rel: string) => path.join(root, rel),
    readRuntime: (rel: string) =>
      fs.readFile(path.join(ctx.runtimeDir, rel), "utf8"),
  };
};

describe("createShadowHandler", () => {
  it("brand 新增覆蓋檔 → 補鏈;刪除 → 回退連 extends 版本", async () => {
    const { write, handler, at, readRuntime } = await setup();

    expect(await readRuntime("views/Home.vue")).toBe("base-home");

    // 客戶新增覆蓋檔 → runtime 改連客戶版本
    await write("brands/client/views/Home.vue", "client-home");
    await handler("add", at("brands/client/views/Home.vue"));
    expect(await readRuntime("views/Home.vue")).toBe("client-home");

    // 客戶刪除覆蓋檔 → 回退連 extends 版本
    await fs.unlink(at("brands/client/views/Home.vue"));
    await handler("unlink", at("brands/client/views/Home.vue"));
    expect(await readRuntime("views/Home.vue")).toBe("base-home");
  });

  it("extends 新增/刪除:僅當 brand 沒有同名檔時才影響 runtime", async () => {
    const { ctx, write, handler, at, readRuntime } = await setup();

    // extends 新增檔案(客戶沒有)→ 補鏈
    await write("brands/base/views/About.vue", "base-about");
    await handler("add", at("brands/base/views/About.vue"));
    expect(await readRuntime("views/About.vue")).toBe("base-about");

    // extends 刪除檔案(客戶沒有)→ 斷鏈
    await fs.unlink(at("brands/base/views/About.vue"));
    await handler("unlink", at("brands/base/views/About.vue"));
    expect(existsSync(path.join(ctx.runtimeDir, "views/About.vue"))).toBe(
      false,
    );

    // 客戶有同名檔 → extends 的變動不影響 runtime
    await write("brands/client/views/Home.vue", "client-home");
    await handler("add", at("brands/client/views/Home.vue"));
    await write("brands/base/views/Home.vue", "base-home-v2");
    await handler("add", at("brands/base/views/Home.vue"));
    expect(await readRuntime("views/Home.vue")).toBe("client-home");
    await handler("unlink", at("brands/base/views/Home.vue"));
    expect(await readRuntime("views/Home.vue")).toBe("client-home");
  });

  it("change 事件:同 inode no-op;原子寫入換 inode 後重連", async () => {
    const { write, handler, at, readRuntime } = await setup();

    // 就地寫入:hard link 同 inode 天然同步,handler 不該重連
    // (重連到同一個來源 inode 也不變,所以直接看有沒有呼叫 link;重連會讓 watcher 多發事件)
    const link = vi.spyOn(fs, "link");
    await write("brands/base/views/Home.vue", "base-home-inplace");
    await handler("change", at("brands/base/views/Home.vue"));
    expect(await readRuntime("views/Home.vue")).toBe("base-home-inplace");
    expect(link).not.toHaveBeenCalled();
    link.mockRestore();

    // 原子寫入(temp + rename)換掉 inode → change 事件觸發重連
    await write("brands/base/views/Home.vue.tmp", "base-home-atomic");
    await fs.rename(
      at("brands/base/views/Home.vue.tmp"),
      at("brands/base/views/Home.vue"),
    );
    expect(await readRuntime("views/Home.vue")).toBe("base-home-inplace"); // 斷鏈,還是舊的
    await handler("change", at("brands/base/views/Home.vue"));
    expect(await readRuntime("views/Home.vue")).toBe("base-home-atomic"); // 重連後同步
  });

  it("extends 檔的 change:品牌已覆蓋就不動,沒覆蓋才重連", async () => {
    const { write, handler, at, readRuntime } = await setup();
    await write("brands/base/views/About.vue", "base-about");
    await handler("add", at("brands/base/views/About.vue"));
    await write("brands/client/views/Home.vue", "client-home");
    await handler("add", at("brands/client/views/Home.vue"));

    // 兩個 extends 檔都以原子寫入換掉 inode
    const atomic = async (rel: string, content: string) => {
      await write(`${rel}.tmp`, content);
      await fs.rename(at(`${rel}.tmp`), at(rel));
      await handler("change", at(rel));
    };
    await atomic("brands/base/views/About.vue", "base-about-v2");
    await atomic("brands/base/views/Home.vue", "base-home-v2");

    expect(await readRuntime("views/About.vue")).toBe("base-about-v2");
    expect(await readRuntime("views/Home.vue")).toBe("client-home");
  });

  it("ignore 清單、無關路徑一律 no-op", async () => {
    const { ctx, write, handler, at, readRuntime } = await setup();

    await handler("change", at("brands/client/views/Home.vue"));
    expect(await readRuntime("views/Home.vue")).toBe("base-home");

    // ignore 清單(.DS_Store、public/)
    await write("brands/client/.DS_Store", "junk");
    await handler("add", at("brands/client/.DS_Store"));
    await write("brands/client/public/favicon.ico", "icon");
    await handler("add", at("brands/client/public/favicon.ico"));
    expect(existsSync(path.join(ctx.runtimeDir, ".DS_Store"))).toBe(false);
    expect(existsSync(path.join(ctx.runtimeDir, "public/favicon.ico"))).toBe(
      false,
    );

    // brands 之外的路徑(server.watcher 會看到整個專案)
    await write("src/App.vue", "app");
    await handler("add", at("src/App.vue"));
    const runtimeFiles = await fs.readdir(ctx.runtimeDir, { recursive: true });
    expect(
      runtimeFiles
        .map(String)
        .map((f) => f.replaceAll("\\", "/"))
        .sort(),
    ).toEqual(["config.jsonc", "views", "views/Home.vue"].sort());
  });
});

describe("shadowPlugin", () => {
  it("transformIndexHtml:品牌沒有 title 時沿用 extends 品牌的,並反映 dev 期間的修改", async () => {
    const { ctx, write } = await setup();
    await write("brands/base/config.jsonc", `{ "title": "Base" }`);
    await write("brands/client/config.jsonc", `{ "extends": "base" }`);

    const plugin = shadowPlugin(() => ctx, vi.fn(), vi.fn());
    await (plugin.configResolved as Function)({ mode: "development" });
    const html = () =>
      (plugin.transformIndexHtml as Function)("<title>%VITE_TITLE%</title>");

    expect(html()).toBe("<title>Base</title>");
    await write("brands/base/config.jsonc", `{ "title": "Base 2" }`);
    expect(html()).toBe("<title>Base 2</title>");
  });

  it("configResolved 建 shadow 並通知 ready;configureServer 掛上 watcher 維護連結", async () => {
    const { ctx, write, at, readRuntime } = await setup();

    const onReady = vi.fn();
    const plugin = shadowPlugin(() => ctx, onReady, vi.fn());

    // config:publicDir 一律指向 public 合成目錄(合併細節見 public.test.ts)
    expect((plugin.config as Function)()).toEqual({
      publicDir: ctx.publicRuntimeDir,
    });

    await fs.rm(ctx.runtimeDir, { recursive: true, force: true });
    await (plugin.configResolved as Function)({ mode: "development" });
    expect(onReady).toHaveBeenCalledOnce();
    expect(await readRuntime("views/Home.vue")).toBe("base-home");

    // transformIndexHtml:title 佔位符取代(config.jsonc 的 title)
    expect(
      (plugin.transformIndexHtml as Function)("<title>=VITE_TITLE=</title>"),
    ).toBe("<title>Client</title>");

    // configureServer:以假 watcher / moduleGraph 模擬 Vite server
    const watcher = Object.assign(new EventEmitter(), { add: vi.fn() });
    const runtime = (rel: string) =>
      ctx.runtimeDir.replaceAll("\\", "/") + "/" + rel;
    const mod = { id: "home" };
    const loaded = new Set([
      runtime("views/Home.vue"),
      runtime("views/Only.vue"),
    ]);
    const client = {
      moduleGraph: {
        getModulesByFile: (f: string) =>
          loaded.has(f) ? new Set([mod]) : undefined,
        invalidateAll: vi.fn(),
      },
      config: { server: {} },
      reloadModule: vi.fn(),
      hot: { send: vi.fn() },
    };
    const server = { watcher, environments: { client } };
    (plugin.configureServer as Function)(server);
    expect(watcher.add).toHaveBeenCalledWith(ctx.brandsDir);

    await write("brands/client/views/Home.vue", "client-home");
    watcher.emit("all", "add", at("brands/client/views/Home.vue"));
    await vi.waitFor(async () =>
      expect(await readRuntime("views/Home.vue")).toBe("client-home"),
    );
    // brands 事件 → 連結維護後主動 reload 對應的 runtime 模組
    await vi.waitFor(() =>
      expect(client.reloadModule).toHaveBeenCalledWith(mod),
    );

    // 沒有 extends 版本的檔案被刪掉,且頁面載入過它 → 整頁重新整理
    await write("brands/client/views/Only.vue", "only");
    watcher.emit("all", "add", at("brands/client/views/Only.vue"));
    await vi.waitFor(() =>
      expect(existsSync(runtime("views/Only.vue"))).toBe(true),
    );
    await fs.rm(at("brands/client/views/Only.vue"));
    watcher.emit("all", "unlink", at("brands/client/views/Only.vue"));
    await vi.waitFor(() =>
      expect(client.hot.send).toHaveBeenCalledWith({ type: "full-reload" }),
    );
    // 重載前先作廢模組快取,避免讀到換檔前的轉譯結果
    expect(client.moduleGraph.invalidateAll).toHaveBeenCalled();
  });

  it("多個 dev server 共用 plugin(Nuxt 的 client + SSR):每個都收到更新,事件只處理一次;關閉的 server 由下一個接手", async () => {
    const { ctx, write, at } = await setup();
    const plugin = shadowPlugin(() => ctx, vi.fn(), vi.fn());
    await (plugin.configResolved as Function)({ mode: "development" });

    const runtime = (rel: string) =>
      ctx.runtimeDir.replaceAll("\\", "/") + "/" + rel;
    // 每個檔案一個模組,reloadModule 的參數就能看出是哪個檔案觸發的
    const modOf = (f: string) => ({ id: f });
    const mods = new Map<string, { id: string }>();
    const fakeServer = () => {
      const watcher = Object.assign(new EventEmitter(), {
        add: vi.fn(),
        closed: false,
      });
      const client = {
        moduleGraph: {
          getModulesByFile: (f: string) => {
            if (!mods.has(f)) mods.set(f, modOf(f));
            return new Set([mods.get(f)!]);
          },
          invalidateAll: vi.fn(),
        },
        config: { server: {} },
        reloadModule: vi.fn(),
        hot: { send: vi.fn() },
      };
      // reloadModule 放在外層方便斷言;plugin 只透過 environments 呼叫
      return {
        watcher,
        environments: { client },
        reloadModule: client.reloadModule,
      };
    };
    const reloadsOf = (s: ReturnType<typeof fakeServer>, rel: string) =>
      s.reloadModule.mock.calls.filter(([m]) => m.id === runtime(rel)).length;
    /** 先送一個標記事件並等它的 reload:佇列是序列化的,之前的事件一定都處理完了 */
    let marks = 0;
    const settle = async (via: ReturnType<typeof fakeServer>) => {
      const rel = `views/Mark${++marks}.vue`;
      await write(`brands/client/${rel}`, "mark");
      via.watcher.emit("all", "add", at(`brands/client/${rel}`));
      await vi.waitFor(() =>
        expect(via.reloadModule).toHaveBeenCalledWith(mods.get(runtime(rel))),
      );
    };

    const client = fakeServer();
    const ssr = fakeServer();
    (plugin.configureServer as Function)(client);
    (plugin.configureServer as Function)(ssr);

    // 兩個 watcher 都會收到同一個檔案事件:兩個 server 都要 reload,但只處理一次
    await write("brands/client/views/Home.vue", "client-home");
    ssr.watcher.emit("all", "add", at("brands/client/views/Home.vue"));
    client.watcher.emit("all", "add", at("brands/client/views/Home.vue"));
    await settle(client);
    expect(reloadsOf(client, "views/Home.vue")).toBe(1);
    expect(reloadsOf(ssr, "views/Home.vue")).toBe(1);

    // 處理事件的 server 關閉後,改由還開著的 server 處理,也不再通知關閉的那個
    client.watcher.closed = true;
    await write("brands/client/views/Home.vue", "client-home-2");
    ssr.watcher.emit("all", "change", at("brands/client/views/Home.vue"));
    await settle(ssr);
    expect(reloadsOf(ssr, "views/Home.vue")).toBe(2);
    expect(reloadsOf(client, "views/Home.vue")).toBe(1);

    // Vite 重啟:新 server 的屬性被 Object.assign 到舊物件上。舊的那筆看的是舊
    // watcher(已關閉),不能因此把新 server 當成兩個而重複 reload
    const restarted = fakeServer();
    (plugin.configureServer as Function)(restarted);
    ssr.watcher.closed = true;
    Object.assign(ssr, restarted);
    await write("brands/client/views/Home.vue", "client-home-3");
    restarted.watcher.emit("all", "change", at("brands/client/views/Home.vue"));
    await settle(restarted);
    expect(reloadsOf(restarted, "views/Home.vue")).toBe(1);
  });

  it("hotUpdate:抑制 brands/runtime 的內容變更、runtime 刪除與暫存檔,放行 runtime 新增與無關檔案", async () => {
    const { ctx, at } = await setup();
    const plugin = shadowPlugin(
      () => ctx,
      () => {},
      vi.fn(),
    );
    await (plugin.configResolved as Function)({}); // 載入 brandConfig(extends: base)
    expect(plugin.handleHotUpdate).toBeUndefined(); // 只收得到 update,攔不到刪除
    const hot = (type: string, file: string) =>
      (plugin.hotUpdate as Function)({ type, file, modules: [{ id: "x" }] });

    const rt = (rel: string) =>
      ctx.runtimeDir.replaceAll("\\", "/") + "/" + rel;
    const brandHome = at("brands/client/views/Home.vue");

    expect(hot("update", brandHome)).toEqual([]);
    expect(hot("update", at("brands/base/views/Home.vue"))).toEqual([]);
    expect(hot("update", rt("views/Home.vue"))).toEqual([]);
    // 切換品牌時舊 server 收到的刪除:放行就會叫瀏覽器向正在關閉的 server 重抓
    expect(hot("delete", rt("views/Home.vue"))).toEqual([]);
    expect(hot("create", rt(`views/${TMP_PREFIX}1-0-Home.vue`))).toEqual([]);
    // Vite 靠 runtime 的 create 重試先前 import 失敗的模組
    expect(hot("create", rt("views/New.vue"))).toBeUndefined();
    // brands/ 的新增、刪除不在模組圖裡,維持 Vite 預設
    expect(hot("delete", brandHome)).toBeUndefined();
    expect(hot("update", "/other/src/App.vue")).toBeUndefined();
  });
});

describe("createWatchHandler", () => {
  // enqueue 會把錯誤吞掉只印 console.error;不檢查的話重建失敗測試也照樣通過
  let errors: MockInstance;
  beforeEach(() => {
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errors.mockRestore();
  });
  const expectNoErrors = () => expect(errors).not.toHaveBeenCalled();

  const deps = () => {
    const reloaded: string[] = [];
    const removed: string[] = [];
    let fullReloads = 0;
    return {
      reloaded,
      removed,
      counts: () => fullReloads,
      deps: {
        reload: (f: string) => {
          reloaded.push(f);
        },
        fullReload: () => {
          fullReloads += 1;
        },
        removed: (f: string) => {
          removed.push(f);
        },
      },
    };
  };

  it("config.jsonc 的 extends 變更會重讀設定並重建 shadow", async () => {
    const { ctx, write, at, readRuntime } = await setup();
    await write("brands/base-v2/views/Home.vue", "v2-home");

    const d = deps();
    const watch = createWatchHandler(ctx, { extends: "base" }, d.deps);
    expect(await readRuntime("views/Home.vue")).toBe("base-home");

    await write("brands/client/config.jsonc", `{ "extends": "base-v2" }`);
    await watch.enqueue("change", at("brands/client/config.jsonc"));

    expect(await readRuntime("views/Home.vue")).toBe("v2-home");
    expect(watch.getConfig().extends).toBe("base-v2");
    expect(d.counts()).toBe(1); // 繼承鏈換了,細粒度 HMR 沒有意義
    expectNoErrors();
  });

  it("config.jsonc 的 title 變更即時反映,不必重啟 dev server", async () => {
    const { ctx, write, at } = await setup();

    const watch = createWatchHandler(ctx, { extends: "base" }, deps().deps);

    await write(
      "brands/client/config.jsonc",
      `{ "title": "New", "extends": "base" }`,
    );
    await watch.enqueue("change", at("brands/client/config.jsonc"));

    expect(watch.getConfig().title).toBe("New");
    expectNoErrors();
  });

  it("刪除品牌檔:有 extends 版本就 reload 換過去的檔案,沒有才回報 removed", async () => {
    const { ctx, write, at, readRuntime } = await setup();
    await write("brands/client/views/Home.vue", "client-home");
    await write("brands/client/views/Only.vue", "client-only");
    await createShadow(ctx, { extends: "base" });

    const d = deps();
    const watch = createWatchHandler(ctx, { extends: "base" }, d.deps);
    const home = path.join(ctx.runtimeDir, "views/Home.vue");
    const only = path.join(ctx.runtimeDir, "views/Only.vue");
    const homeIno = (await fs.stat(home, { bigint: true })).ino;

    await fs.rm(at("brands/client/views/Home.vue"));
    await watch.enqueue("unlink", at("brands/client/views/Home.vue"));
    expect(await readRuntime("views/Home.vue")).toBe("base-home");
    expect((await fs.stat(home, { bigint: true })).ino).not.toBe(homeIno);
    expect(d.reloaded).toEqual([home]);

    await fs.rm(at("brands/client/views/Only.vue"));
    await watch.enqueue("unlink", at("brands/client/views/Only.vue"));
    expect(existsSync(only)).toBe(false);
    expect(d.removed).toEqual([only]);
    expect(d.reloaded).toEqual([home]);
    expectNoErrors();
  });

  it("事件依序處理:前一個事件處理完(含 reload)才開始下一個", async () => {
    const { ctx, write, at, readRuntime } = await setup();
    await write("brands/client/views/Home.vue", "client-home");

    // reload 故意拖慢;沒有序列化的話,第二個事件會在第一個 reload 結束前開始
    const order: string[] = [];
    const watch = createWatchHandler(
      ctx,
      { extends: "base" },
      {
        ...deps().deps,
        reload: async () => {
          order.push("start");
          await new Promise((r) => setTimeout(r, 30));
          order.push("end");
        },
      },
    );
    const file = at("brands/client/views/Home.vue");

    // 模擬 atomic write:watcher 連續丟出 unlink + add,兩者不等待彼此
    const a = watch.enqueue("unlink", file);
    const b = watch.enqueue("add", file);
    await Promise.all([a, b]);

    expect(order).toEqual(["start", "end", "start", "end"]);
    expect(await readRuntime("views/Home.vue")).toBe("client-home");
    expectNoErrors();
  });

  it("一個事件失敗只記錄錯誤,後面的事件照常處理", async () => {
    const { ctx, write, at, readRuntime } = await setup();
    const d = deps();
    let fail = true;
    const watch = createWatchHandler(
      ctx,
      { extends: "base" },
      {
        ...d.deps,
        reload: () => {
          if (fail) {
            fail = false;
            throw new Error("boom");
          }
        },
      },
    );

    await write("brands/client/views/A.vue", "a");
    await watch.enqueue("add", at("brands/client/views/A.vue"));
    await write("brands/client/views/B.vue", "b");
    await watch.enqueue("add", at("brands/client/views/B.vue"));

    expect(errors).toHaveBeenCalledOnce();
    expect(await readRuntime("views/B.vue")).toBe("b");
  });
});

describe("transformIndexHtml", () => {
  const html = (plugin: ReturnType<typeof shadowPlugin>, src: string) =>
    (plugin.transformIndexHtml as Function)(src) as string;

  it("title 做 HTML escape,不得注入可執行標記", async () => {
    const { ctx, write } = await setup();
    await write(
      "brands/client/config.jsonc",
      JSON.stringify({ title: "</title><script>alert(1)</script>" }),
    );

    const plugin = shadowPlugin(
      () => ctx,
      () => {},
      vi.fn(),
    );
    await (plugin.configResolved as Function)({ mode: "development" });

    const out = html(plugin, "<title>=VITE_TITLE=</title>");
    expect(out).not.toContain("<script>");
    expect(out).toContain("&lt;script&gt;");
  });

  it("品牌與 extends 都沒有 title 時,HTML 原樣保留", async () => {
    const { ctx, write } = await setup();
    await write("brands/client/config.jsonc", `{ "extends": "base" }`);

    const plugin = shadowPlugin(
      () => ctx,
      () => {},
      vi.fn(),
    );
    await (plugin.configResolved as Function)({ mode: "development" });

    expect(html(plugin, "<title>%VITE_TITLE%</title>")).toBe(
      "<title>%VITE_TITLE%</title>",
    );
  });

  it("title 是空字串時,佔位符換成空標題,也不沿用繼承的 title", async () => {
    const { ctx, write } = await setup();
    await write("brands/base/config.jsonc", `{ "title": "Base" }`);
    await write(
      "brands/client/config.jsonc",
      `{ "extends": "base", "title": "" }`,
    );

    const plugin = shadowPlugin(
      () => ctx,
      () => {},
      vi.fn(),
    );
    await (plugin.configResolved as Function)({ mode: "development" });

    expect(html(plugin, "<title>%VITE_TITLE%</title>")).toBe("<title></title>");
    expect(html(plugin, "<title>=VITE_TITLE=</title>")).toBe("<title></title>");
  });

  it("title 的單引號也要跳脫,否則單引號屬性可被逃逸", async () => {
    const { ctx, write } = await setup();
    await write(
      "brands/client/config.jsonc",
      JSON.stringify({ title: "a' onload='alert(1)" }),
    );

    const plugin = shadowPlugin(
      () => ctx,
      () => {},
      vi.fn(),
    );
    await (plugin.configResolved as Function)({ mode: "development" });

    const out = (plugin.transformIndexHtml as Function)(
      "<meta name='x' content='%VITE_TITLE%'>",
    ) as string;

    expect(out).not.toContain("onload='");
    expect(out).toContain("&#39;");
  });
});
