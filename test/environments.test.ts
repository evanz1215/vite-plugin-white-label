/**
 * 品牌檔案的熱更新要送到 dev server 的每一個環境:瀏覽器(client)、SSR,以及框架
 * 自己加的環境(Cloudflare 的 workerd、RSC 的 rsc 等,這裡用 edge 代表)。
 *
 * 用真實的 Vite dev server 與 module runner 驗證「伺服器端讀到的內容」,不只看有沒有
 * 呼叫 API。client 的模組圖先載入過,模擬瀏覽器開著頁面:舊的 server.reloadModule
 * 在這種情況下只更新 client,SSR 會一直讀到舊內容。
 */
import { describe, expect, it, onTestFinished, vi } from "vitest";
import fs from "fs/promises";
import { realpathSync } from "fs";
import path from "path";
import { createServer, createServerModuleRunner } from "vite";
import { whiteLabel } from "../src";
import { tempDir } from "./helpers";

const SERVER_ENVS = ["ssr", "edge"] as const;

const setup = async ({ hmr }: { hmr?: false } = {}) => {
  // 專案路徑經過連結:macOS 的暫存目錄 /var 本來就是 /private/var 的連結,這裡在每個
  // 平台都刻意做一層(Windows 用 junction,不需要系統管理員權限)。Vite 的模組圖用
  // 真實路徑,plugin 若拿 root 底下的路徑去查就找不到模組,熱更新會靜靜失效
  // 真實路徑:Windows runner 的暫存目錄是 8.3 短檔名(RUNNER~1),Vite 比對 fs.allow
  // 時用的是展開後的路徑
  const real = realpathSync.native(await tempDir("vpt-env-"));
  const root = `${real}-link`;
  await fs.symlink(real, root, "junction");
  onTestFinished(() => fs.rm(root, { force: true, recursive: false }));
  const write = async (rel: string, content: string) => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  };
  const at = (rel: string) => path.join(root, rel);

  await write("brands/base/config.jsonc", `{ "title": "Base" }`);
  await write("brands/base/msg.ts", `export default "base-msg";`);
  await write("brands/alt/config.jsonc", `{ "title": "Alt" }`);
  await write("brands/alt/msg.ts", `export default "alt-msg";`);
  await write("brands/client/config.jsonc", `{ "extends": "base" }`);
  await write("brands/client/only.ts", `export default "only";`);
  await write(
    "src/entry.ts",
    `import msg from "@brand/msg";\nexport default msg;\n`,
  );
  await write(
    "src/only.ts",
    `import only from "@brand/only";\nexport default only;\n`,
  );

  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    appType: "custom",
    plugins: [whiteLabel({ defaultBrand: "client" })],
    server: {
      middlewareMode: true,
      ws: false,
      hmr,
      watch: null,
      // Vite 6/7 把檔案解析成真實路徑後,會檢查它在不在允許的目錄內,只允許 root
      // (連結路徑)時,連沒有 plugin 的專案也載入失敗
      fs: { allow: [real] },
    },
    environments: { edge: { consumer: "server" } },
  });
  const runners = Object.fromEntries(
    SERVER_ENVS.map((name) => [
      name,
      createServerModuleRunner(server.environments[name]),
    ]),
  );
  // 在 tempDir 的清理之前執行:onTestFinished 依註冊的相反順序執行
  onTestFinished(async () => {
    await Promise.all(Object.values(runners).map((r) => r.close()));
    await server.close();
  });

  // 瀏覽器開著頁面:client 的模組圖裡有 entry 與它引用的品牌模組
  const client = server.environments.client;
  for (const url of ["/src/entry.ts", "/src/only.ts"]) {
    await client.transformRequest(url);
  }
  // 迭代途中新增的模組(被引用的品牌模組)也會被走到
  for (const id of client.moduleGraph.idToModuleMap.keys()) {
    await client.transformRequest(id);
  }

  const sends = Object.fromEntries(
    Object.entries(server.environments).map(([name, env]) => [
      name,
      vi.spyOn(env.hot, "send"),
    ]),
  );

  /** 每個伺服器端環境實際執行後拿到的值 */
  const read = async (url: string) =>
    Object.fromEntries(
      await Promise.all(
        SERVER_ENVS.map(async (name) => [
          name,
          (await runners[name].import(url)).default,
        ]),
      ),
    );

  const emit = (evt: string, rel: string) =>
    server.watcher.emit("all", evt, at(rel));

  return { root, write, at, server, read, sends, emit };
};

/** 等到每個伺服器端環境都讀到 expected,且 client 收到了新的 HMR 訊息 */
const settle = async (
  ctx: Awaited<ReturnType<typeof setup>>,
  url: string,
  expected: string,
  clientSendsBefore: number,
) => {
  await vi.waitFor(
    async () => {
      expect(await ctx.read(url)).toEqual({ ssr: expected, edge: expected });
      expect(ctx.sends.client.mock.calls.length).toBeGreaterThan(
        clientSendsBefore,
      );
    },
    { timeout: 5000 },
  );
};

// 真實的 dev server 與 module runner:比預設的 5 秒寬鬆,慢的 CI 機器也夠用
describe("每個環境都收到品牌檔案的更新", { timeout: 20_000 }, () => {
  it("改 extends 品牌的檔案、新增覆蓋檔、刪掉覆蓋檔退回 extends", async () => {
    const ctx = await setup();
    expect(await ctx.read("/src/entry.ts")).toEqual({
      ssr: "base-msg",
      edge: "base-msg",
    });

    // 品牌沒有覆蓋的檔案:extends 品牌改了要跟著變
    let before = ctx.sends.client.mock.calls.length;
    await ctx.write("brands/base/msg.ts", `export default "base-msg-2";`);
    ctx.emit("change", "brands/base/msg.ts");
    await settle(ctx, "/src/entry.ts", "base-msg-2", before);

    // 品牌新增覆蓋檔
    before = ctx.sends.client.mock.calls.length;
    await ctx.write("brands/client/msg.ts", `export default "client-msg";`);
    ctx.emit("add", "brands/client/msg.ts");
    await settle(ctx, "/src/entry.ts", "client-msg", before);

    // 刪掉覆蓋檔:退回 extends 品牌的版本
    before = ctx.sends.client.mock.calls.length;
    await fs.rm(ctx.at("brands/client/msg.ts"));
    ctx.emit("unlink", "brands/client/msg.ts");
    await settle(ctx, "/src/entry.ts", "base-msg-2", before);
  });

  // Nuxt 的 SSR server 就是 hmr: false,由 Nuxt 自己依模組圖的作廢紀錄決定要重跑什麼。
  // env.reloadModule 在這種 server 上什麼都不做,只靠它的話 SSR 會一直給舊內容
  it("server.hmr 是 false:不送 HMR 訊息,但每個環境的模組快取都要作廢", async () => {
    const ctx = await setup({ hmr: false });
    await ctx.read("/src/entry.ts");
    const code = async (name: string) => {
      const env = ctx.server.environments[name];
      const mod = [...env.moduleGraph.idToModuleMap.values()].find((m) =>
        m.file?.endsWith("/brand/msg.ts"),
      );
      return (await env.transformRequest(mod!.url))?.code;
    };
    expect(await code("ssr")).toContain("base-msg");

    await ctx.write("brands/base/msg.ts", `export default "base-msg-2";`);
    ctx.emit("change", "brands/base/msg.ts");
    await vi.waitFor(async () => {
      for (const name of ["client", ...SERVER_ENVS]) {
        expect(await code(name)).toContain("base-msg-2");
      }
    });
    // custom 是 module runner 自己的回應,不算
    for (const send of Object.values(ctx.sends)) {
      const types = send.mock.calls.map(([p]) => (p as { type?: string }).type);
      expect(types).not.toContain("update");
      expect(types).not.toContain("full-reload");
    }
  });

  it("刪掉沒有 extends 版本、且已被載入的檔案:每個環境都整頁重載", async () => {
    const ctx = await setup();
    expect(await ctx.read("/src/only.ts")).toEqual({
      ssr: "only",
      edge: "only",
    });

    await fs.rm(ctx.at("brands/client/only.ts"));
    ctx.emit("unlink", "brands/client/only.ts");
    await vi.waitFor(() => {
      for (const send of Object.values(ctx.sends)) {
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({ type: "full-reload" }),
        );
      }
    });
  });

  it("改 config.jsonc 的 extends:每個環境都重新載入,讀到新的 extends 品牌", async () => {
    const ctx = await setup();
    expect(await ctx.read("/src/entry.ts")).toEqual({
      ssr: "base-msg",
      edge: "base-msg",
    });

    const before = ctx.sends.client.mock.calls.length;
    await ctx.write("brands/client/config.jsonc", `{ "extends": "alt" }`);
    ctx.emit("change", "brands/client/config.jsonc");
    await settle(ctx, "/src/entry.ts", "alt-msg", before);
    for (const send of Object.values(ctx.sends)) {
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ type: "full-reload" }),
      );
    }
  });
});
