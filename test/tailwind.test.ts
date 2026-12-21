import { describe, expect, it, onTestFinished, vi } from "vitest";
import fs from "fs/promises";
import { existsSync, readFileSync } from "fs";
import { EventEmitter } from "events";
import path from "path";
import { tailwindPlugin } from "../src/plugins/tailwind";
import { resolveOptions } from "../src/options";
import { tempDir } from "./helpers";

const setup = async (tailwind: boolean | { presetPath?: string } = true) => {
  const root = await tempDir("vpt-tw-");
  const write = async (rel: string, content: string) => {
    const p = path.join(root, rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content);
  };
  const ctx = resolveOptions({ tailwind }, { VITE_BRAND: "client" }, root);
  return {
    root,
    ctx,
    write,
    presetPath: ctx.tailwind ? ctx.tailwind.presetPath : "",
  };
};

describe("tailwindPlugin", () => {
  it("等 shadowReady 後才同步:品牌有設定檔就複製", async () => {
    const { ctx, write, presetPath } = await setup();
    await write("brands/client/tailwind.config.ts", "export default { a: 1 };");

    let ready!: () => void;
    const shadowReady = new Promise<void>((r) => (ready = r));
    const plugin = tailwindPlugin(
      () => ctx,
      () => shadowReady,
    );

    let resolved = false;
    const p = (plugin.configResolved as Function)().then(
      () => (resolved = true),
    );
    await new Promise((r) => setImmediate(r));
    expect(resolved).toBe(false); // shadow 未完成前不動作
    expect(existsSync(presetPath)).toBe(false);

    ready();
    await p;
    expect(readFileSync(presetPath, "utf8")).toBe("export default { a: 1 };");
  });

  it("品牌沒有設定檔:一律寫回空 preset(不保留前一個品牌的殘留)", async () => {
    const { ctx, presetPath } = await setup();
    const plugin = tailwindPlugin(
      () => ctx,
      () => Promise.resolve(),
    );

    await (plugin.configResolved as Function)();
    expect(readFileSync(presetPath, "utf8")).toBe("export default {};\n");

    // 舊行為是「已存在就不覆蓋」,會讓切換品牌後舊 preset 繼續生效
    await fs.writeFile(presetPath, "export default { stale: true };");
    await (plugin.configResolved as Function)();
    expect(readFileSync(presetPath, "utf8")).toBe("export default {};\n");
  });

  it("內容沒變就不重寫 preset(避免切換品牌時 Tailwind 多重載一輪)", async () => {
    const { ctx, write, presetPath } = await setup();
    await write("brands/client/tailwind.config.ts", "export default { a: 1 };");
    const plugin = tailwindPlugin(
      () => ctx,
      () => Promise.resolve(),
    );

    await (plugin.configResolved as Function)();
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(presetPath, old, old);
    await (plugin.configResolved as Function)();
    expect((await fs.stat(presetPath)).mtimeMs).toBe(old.getTime());

    // 內容變了照樣寫
    await write("brands/client/tailwind.config.ts", "export default { a: 2 };");
    await (plugin.configResolved as Function)();
    expect(readFileSync(presetPath, "utf8")).toBe("export default { a: 2 };");
  });

  it("tailwind: false 時完全不動作", async () => {
    const { ctx, root } = await setup(false);
    const plugin = tailwindPlugin(
      () => ctx,
      () => Promise.resolve(),
    );

    await (plugin.configResolved as Function)();
    const watcher = Object.assign(new EventEmitter(), { add: vi.fn() });
    (plugin.configureServer as Function)({ watcher });

    expect(watcher.add).not.toHaveBeenCalled();
    expect(existsSync(path.join(root, ".brand-env"))).toBe(false);
  });

  it("dev:server.watcher 收到品牌 tailwind.config.ts 變更時重新同步", async () => {
    const { ctx, write, presetPath } = await setup();
    await write("brands/client/tailwind.config.ts", "export default { v: 1 };");

    const plugin = tailwindPlugin(
      () => ctx,
      () => Promise.resolve(),
    );
    await (plugin.configResolved as Function)();
    expect(readFileSync(presetPath, "utf8")).toContain("v: 1");

    const watcher = Object.assign(new EventEmitter(), { add: vi.fn() });
    (plugin.configureServer as Function)({ watcher });
    const brandTwConfig = path.join(
      ctx.brandsDir,
      "client",
      "tailwind.config.ts",
    );
    expect(watcher.add).toHaveBeenCalledWith(ctx.brandsDir);

    // 品牌設定內容變更 → 事件觸發重新複製
    await write("brands/client/tailwind.config.ts", "export default { v: 2 };");
    watcher.emit("all", "change", brandTwConfig);
    await vi.waitFor(() =>
      expect(readFileSync(presetPath, "utf8")).toContain("v: 2"),
    );

    // 無關檔案的事件不觸發。sync 一開始就同步呼叫 fs.mkdir,所以 emit 之後立刻檢查
    // 就知道有沒有被觸發,不必靠固定的等待時間
    const mkdir = vi.spyOn(fs, "mkdir");
    onTestFinished(() => mkdir.mockRestore());
    watcher.emit("all", "change", path.join(ctx.brandsDir, "client/other.ts"));
    watcher.emit("all", "change", path.join(ctx.brandsDir, "../src/App.vue"));
    expect(mkdir).not.toHaveBeenCalled();

    // config.jsonc 也會觸發(extends 換了就等於換了來源)
    watcher.emit(
      "all",
      "change",
      path.join(ctx.brandsDir, "client/config.jsonc"),
    );
    expect(mkdir).toHaveBeenCalledOnce();
  });
});

describe("extends 的 tailwind 設定", () => {
  it("當前品牌沒有設定時,採用 extends 品牌的", async () => {
    const { ctx, write, presetPath } = await setup();
    await write("brands/client/config.jsonc", `{ "extends": "base" }`);
    await write(
      "brands/base/tailwind.config.ts",
      "export default { from: 'base' };",
    );

    const plugin = tailwindPlugin(
      () => ctx,
      () => Promise.resolve(),
    );
    await (plugin.configResolved as Function)();

    expect(readFileSync(presetPath, "utf8")).toContain("base");
  });

  it("當前品牌的設定優先於 extends", async () => {
    const { ctx, write, presetPath } = await setup();
    await write("brands/client/config.jsonc", `{ "extends": "base" }`);
    await write(
      "brands/base/tailwind.config.ts",
      "export default { from: 'base' };",
    );
    await write(
      "brands/client/tailwind.config.ts",
      "export default { from: 'client' };",
    );

    const plugin = tailwindPlugin(
      () => ctx,
      () => Promise.resolve(),
    );
    await (plugin.configResolved as Function)();

    expect(readFileSync(presetPath, "utf8")).toContain("client");
  });

  it("extends 品牌的設定變更也會觸發同步", async () => {
    const { ctx, write, presetPath } = await setup();
    await write("brands/client/config.jsonc", `{ "extends": "base" }`);
    await write("brands/base/tailwind.config.ts", "export default { v: 1 };");

    const plugin = tailwindPlugin(
      () => ctx,
      () => Promise.resolve(),
    );
    await (plugin.configResolved as Function)();
    expect(readFileSync(presetPath, "utf8")).toContain("v: 1");

    const watcher = Object.assign(new EventEmitter(), { add: vi.fn() });
    (plugin.configureServer as Function)({ watcher });

    await write("brands/base/tailwind.config.ts", "export default { v: 2 };");
    watcher.emit(
      "all",
      "change",
      path.join(ctx.brandsDir, "base", "tailwind.config.ts"),
    );

    await vi.waitFor(() =>
      expect(readFileSync(presetPath, "utf8")).toContain("v: 2"),
    );
  });

  it("config.jsonc 改掉 extends 之後 preset 跟著換來源", async () => {
    const { ctx, write, presetPath } = await setup();
    await write("brands/client/config.jsonc", `{ "extends": "base" }`);
    await write("brands/base/tailwind.config.ts", "export default { v: 1 };");
    await write(
      "brands/base-v2/tailwind.config.ts",
      "export default { v: 2 };",
    );

    const plugin = tailwindPlugin(
      () => ctx,
      () => Promise.resolve(),
    );
    await (plugin.configResolved as Function)();
    expect(readFileSync(presetPath, "utf8")).toContain("v: 1");

    const watcher = Object.assign(new EventEmitter(), { add: vi.fn() });
    (plugin.configureServer as Function)({ watcher });

    await write("brands/client/config.jsonc", `{ "extends": "base-v2" }`);
    watcher.emit(
      "all",
      "change",
      path.join(ctx.brandsDir, "client", "config.jsonc"),
    );

    await vi.waitFor(() =>
      expect(readFileSync(presetPath, "utf8")).toContain("v: 2"),
    );
  });
});
