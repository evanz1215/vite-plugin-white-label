/**
 * vite-brand dev:每個品牌一個 dev server,同時開著。
 *
 * 品牌是透過 process.env 傳給 plugin 的,同一個行程只能有一個,所以每個品牌一個
 * 子行程。每個品牌有自己的合成目錄(<runtimeDir>/<brand>);相依套件預先打包的快取
 * 也要分開(見 src/index.ts 的 cacheDir),否則幾個 server 會同時改寫同一個目錄。
 */
import { spawn, type ChildProcess } from "child_process";
import { existsSync } from "fs";
import path from "path";
import { styleText } from "node:util";
import { assertBrandName, PARALLEL_ENV } from "../options";
import { resolveVite } from "./build";

/**
 * 子行程執行的程式。Ctrl+C 會送給整個行程群組:子行程不自己結束,等父行程通知
 * (或父行程不見了)才關,這樣父行程才分得出「被要求停止」和「自己掛掉」
 */
const CHILD_SCRIPT = `
const { createServer } = await import(process.env.WHITE_LABEL_VITE);
const server = await createServer(JSON.parse(process.env.WHITE_LABEL_DEV));
await server.listen();
process.send({ urls: server.resolvedUrls });
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  server.close().finally(() => process.exit(0));
};
process.on("message", (message) => message === "stop" && stop());
process.on("disconnect", stop);
process.on("SIGINT", () => {});
`;

/** 子行程收到停止通知後,多久還沒結束就強制結束 */
const STOP_TIMEOUT = 3000;
const DEFAULT_PORT = 5173;
const COLORS = ["cyan", "magenta", "yellow", "green", "blue"] as const;

/** --port 的值:1–65535 的整數 */
export const resolvePort = (value: string | undefined): number => {
  if (value === undefined) return DEFAULT_PORT;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(
      `--port must be an integer from 1 to 65535, got ${JSON.stringify(value)}`,
    );
  }
  return n;
};

export interface DevServerInfo {
  brand: string;
  /** Vite 回報的網址(server.resolvedUrls.local 的第一個) */
  url: string | undefined;
}

export const devBrands = async (opts: {
  brandsDir: string;
  brands: string[];
  envKey: string;
  configFile?: string;
  /** Vite 的 mode(--mode);預設由 Vite 決定(development) */
  mode?: string;
  /** 第一個品牌的 port,之後每個品牌加 1;被占用時 Vite 會自己往後找 */
  port?: number;
  /** 中止時關掉所有 dev server,devBrands 隨之結束 */
  signal?: AbortSignal;
  /** 所有 dev server 都起來之後呼叫一次 */
  onReady?: (servers: DevServerInfo[]) => void;
  /** 輸出(測試用);預設寫到 stdout */
  log?: (text: string) => void;
}) => {
  const log = opts.log ?? ((text: string) => void process.stdout.write(text));

  for (const brand of opts.brands) {
    assertBrandName(brand);
    if (!existsSync(path.join(opts.brandsDir, brand))) {
      throw new Error(`Brand does not exist: ${brand}`);
    }
  }
  const brands = [...new Set(opts.brands)];
  const basePort = opts.port ?? DEFAULT_PORT;
  if (basePort + brands.length - 1 > 65535) {
    throw new Error(
      `--port ${basePort} leaves no room for ${brands.length} brand(s): ports end at 65535`,
    );
  }

  const viteUrl = resolveVite();
  const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
  const width = Math.max(...brands.map((b) => b.length));
  const tagOf = (brand: string, index: number) => {
    const tag = `[${brand}]`.padEnd(width + 2);
    return color ? styleText(COLORS[index % COLORS.length], tag) : tag;
  };

  const children: ChildProcess[] = [];
  const exited: Promise<void>[] = [];
  const urls = new Map<string, string | undefined>();
  const failed: string[] = [];
  let stopping = false;

  const stopAll = () => {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      if (child.connected) child.send("stop", () => {});
      // unref:別讓這個計時器拖住已經沒事可做的行程
      setTimeout(() => child.kill(), STOP_TIMEOUT).unref();
    }
  };

  brands.forEach((brand, index) => {
    const tag = tagOf(brand, index);
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", CHILD_SCRIPT],
      {
        env: {
          ...process.env,
          [opts.envKey]: brand,
          // 只有一個品牌時不必分開:和直接跑 vite 一樣
          ...(brands.length > 1 ? { [PARALLEL_ENV]: "1" } : {}),
          WHITE_LABEL_VITE: viteUrl,
          WHITE_LABEL_DEV: JSON.stringify({
            mode: opts.mode,
            configFile: opts.configFile
              ? path.resolve(process.cwd(), opts.configFile)
              : undefined,
            server: { port: basePort + index },
          }),
          ...(color ? { FORCE_COLOR: "1" } : {}),
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      },
    );
    children.push(child);

    // 一行一行加上品牌標籤:幾個 server 的輸出會混在一起,但每一行都看得出是誰的
    let pending = "";
    const onData = (chunk: Buffer) => {
      const lines = (pending + chunk.toString()).split("\n");
      pending = lines.pop()!;
      for (const line of lines) log(`${tag} ${line}\n`);
    };
    child.stdout!.on("data", onData);
    child.stderr!.on("data", onData);

    child.on("message", (message: { urls?: { local?: string[] } }) => {
      urls.set(brand, message.urls?.local?.[0]);
      if (urls.size < brands.length || stopping) return;
      const servers = brands.map((b) => ({ brand: b, url: urls.get(b) }));
      log(`\n[vite-plugin-white-label] Dev servers:\n`);
      for (const [i, s] of servers.entries()) {
        log(`  ${tagOf(s.brand, i)} ${s.url ?? "(no local URL)"}\n`);
      }
      log(`\n`);
      opts.onReady?.(servers);
    });

    exited.push(
      new Promise<void>((resolve) => {
        const end = (ok: boolean, note?: string) => {
          if (pending) log(`${tag} ${pending}\n`);
          pending = "";
          if (note) log(`${tag} ${note}\n`);
          // 沒被要求停止卻結束了(設定檔錯誤、port 用完⋯):其他的也一起關掉
          if (!ok && !stopping) {
            failed.push(brand);
            stopAll();
          }
          resolve();
        };
        child.on("error", (err) => end(false, String(err)));
        child.on("close", (code) => end(code === 0));
      }),
    );
  });

  if (opts.signal?.aborted) stopAll();
  opts.signal?.addEventListener("abort", stopAll, { once: true });
  try {
    await Promise.all(exited);
  } finally {
    opts.signal?.removeEventListener("abort", stopAll);
  }

  if (failed.length > 0) {
    throw new Error(`Dev server stopped for: ${failed.join(", ")}`);
  }
};
