/**
 * CLI 解析與指令分派(可測試:錯誤用 throw,互動用 io 注入)。
 * list / check / switch / create / isolate / dev / build / migrate,全用 node:util parseArgs + readline,零依賴。
 */
import path from "path";
import { existsSync, readFileSync } from "fs";
import { parseArgs, parseEnv, styleText } from "node:util";
import readline from "node:readline";
import {
  checkBrands,
  createBrand,
  isolateBrand,
  listBrands,
  switchBrand,
  writeBrandTsconfig,
  type CliContext,
} from "./actions";
import { assertBrandName, DEFAULT_ENV_KEY } from "../options";
import { buildBrands, resolveConcurrency } from "./build";
import { devBrands, resolvePort, type DevServerInfo } from "./dev";
import { migrate } from "./migrate";

export interface RunIO {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  /** dev:中止時關掉所有 dev server(預設:這個行程收到 SIGINT / SIGTERM 時) */
  signal?: AbortSignal;
  /** dev:所有 dev server 都起來之後呼叫一次 */
  onDevReady?: (servers: DevServerInfo[]) => void;
}

const HELP = `vite-brand <command>

Commands:
  list               List the brands, what each extends and which one is active.
                     --json prints them as JSON
  check              Check every brand's config: config.jsonc syntax, extends targets,
                     brand names and the active brand. Exits with 1 on an error
  switch [brand]     Switch the active brand (rewrites the brand variable in the env file)
  create [brand]     Create a brand. --from/-f <source>; --isolate/-i copies everything
                     instead of inheriting; --title/-t <title> sets the page title
                     (default: the brand name). Also writes tsconfig.brand-<brand>.json
                     when the tsconfig paths point at a brand directory
  isolate [brand]    Turn an inheriting brand into a standalone one
  dev <brands..>     Start one dev server per brand, all at the same time, without
                     changing the env file. --all starts every brand;
                     --port <n> is the first brand's port (default: 5173), each
                     next brand gets the next one; --mode <mode> sets Vite's mode
  build <brands..>   Build each brand into <out-dir>/<brand>/.
                     --all builds every brand; --mode <mode> sets Vite's mode;
                     --concurrency <n|auto> builds that many brands at the same
                     time, each in its own process (default: 1)
  migrate            Update a project written for the single runtime directory of
                     earlier versions: rewrites paths into it (CSS @import/@source,
                     JS imports) to the @brand alias, deletes the old runtime
                     directories and lists what is left to change by hand.
                     --dry-run only reports; --runtime-dir <dir> is the old
                     runtimeDir (default: ./.runtime/brand)

Options:
  --dir            Brands directory (default: ./brands)
  --env-file       Env file holding the brand variable (default: .env.development,
                   or .env.development.local when it already defines the variable)
  --env-key        Name of the brand variable (default: VITE_BRAND)
  --out-dir, -o    Output root for build (default: dist)
  --config, -c     Vite config file for dev and build (default: found automatically)
  --help, -h       Show this help
`;

/** env 檔中 key 的值;檔案不存在或沒有這個 key 時為 undefined */
const readEnv = (file: string, key: string): string | undefined =>
  existsSync(file) ? parseEnv(readFileSync(file, "utf8"))[key] : undefined;

/**
 * 未指定 --env-file 時的寫入目標。Vite 在 dev 模式下 .env.development.local 優先於
 * .env.development:前者已定義品牌變數時,寫後者會被蓋掉而切換無效,所以改寫前者。
 */
const defaultEnvFile = (envKey: string) => {
  const local = ".env.development.local";
  return readEnv(path.resolve(local), envKey) === undefined
    ? ".env.development"
    : local;
};

const green = (s: string) => styleText("green", s);
const yellow = (s: string) => styleText("yellow", s);

export const run = async (argv: string[], io: RunIO = {}) => {
  const output = io.output ?? process.stdout;

  // 整個 run 共用一個 readline,以其內建的 async iterator 取行:
  // iterator 本身就會緩衝「還沒被消費」的行(rl.question 才會丟掉),
  // 不需要自己再刻一份 lines/waiters 佇列
  let rl: readline.Interface | undefined;
  let lineIter: AsyncIterator<string> | undefined;
  const question = async (q: string) => {
    if (!rl) {
      rl = readline.createInterface({
        input: io.input ?? process.stdin,
        output,
      });
      lineIter = rl[Symbol.asyncIterator]();
    }
    output.write(q);
    const { value, done } = await lineIter!.next();
    // 輸入已關閉(CI、管線)時不能回傳空字串:選單會判定無效並無限重問
    if (done) {
      output.write("\n");
      throw new Error(
        "Input has ended, so the question cannot be asked; pass the value as an argument instead (see vite-brand --help)",
      );
    }
    return value;
  };

  /** 數字選單(inquirer list 的原生替代);disabled 項照列但不可選 */
  const pick = async (
    message: string,
    choices: { name: string; hint?: string; disabled?: boolean }[],
  ): Promise<string> => {
    output.write(`\n${message}\n`);
    choices.forEach((c, i) => {
      const hint = c.hint ? ` ${c.hint}` : "";
      output.write(`  ${i + 1}) ${c.name}${hint}\n`);
    });
    for (;;) {
      const answer = await question("Enter a number: ");
      const choice = choices[Number(answer) - 1];
      if (choice && !choice.disabled) return choice.name;
      const msg = choice
        ? "That option cannot be chosen, try again\n"
        : "Invalid option, try again\n";
      output.write(msg);
    }
  };

  /** 文字輸入 + 驗證 */
  const ask = async (
    message: string,
    validate: (input: string) => true | string,
  ): Promise<string> => {
    for (;;) {
      const answer = await question(`${message}: `);
      const result = validate(answer);
      if (result === true) return answer;
      output.write(`${result}\n`);
    }
  };
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dir: { type: "string", default: "./brands" },
      "env-file": { type: "string" },
      "env-key": { type: "string", default: DEFAULT_ENV_KEY },
      from: { type: "string", short: "f" },
      isolate: { type: "boolean", short: "i", default: false },
      title: { type: "string", short: "t" },
      "out-dir": { type: "string", short: "o", default: "dist" },
      config: { type: "string", short: "c" },
      all: { type: "boolean", short: "a", default: false },
      mode: { type: "string", short: "m" },
      concurrency: { type: "string" },
      port: { type: "string", short: "p" },
      json: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      "runtime-dir": { type: "string", default: "./.runtime/brand" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  const [command, ...args] = positionals;
  if (values.help || !command) {
    output.write(HELP);
    return;
  }

  const ctx: CliContext = {
    brandsDir: path.resolve(process.cwd(), values.dir),
    envFile: path.resolve(
      values["env-file"] ?? defaultEnvFile(values["env-key"]),
    ),
    envKey: values["env-key"],
  };

  const requireBrands = async () => {
    const brands = await listBrands(ctx.brandsDir);
    if (brands.length === 0) {
      throw new Error(`No brands found in ${ctx.brandsDir}`);
    }
    return brands;
  };

  /** dev / build 的品牌清單:位置參數(空白或逗號分隔),或 --all */
  const brandArgs = async (name: string) => {
    const named = args.flatMap((t) => t.split(",")).filter(Boolean);
    if (values.all && named.length > 0) {
      throw new Error(`${name} takes either brand names or --all, not both`);
    }
    const all = values.all ? await requireBrands() : [];
    // 先擋下來:不然會跑到那個品牌才失敗
    const broken = all.find((t) => t.error);
    if (broken) throw new Error(broken.error);
    const brands = values.all ? all.map((t) => t.name) : named;
    if (brands.length === 0) {
      throw new Error(`${name} needs at least one brand, or --all`);
    }
    return brands;
  };

  try {
    switch (command) {
      case "list": {
        const brands = await listBrands(ctx.brandsDir);
        const active = readEnv(ctx.envFile, ctx.envKey);
        const rows = brands.map((t) => ({
          name: t.name,
          extends: t.config.extends ?? null,
          chain: [t.name, ...t.inherits],
          title: t.config.title ?? null,
          active: t.name === active,
          error: t.error ?? null,
        }));
        if (values.json) {
          output.write(`${JSON.stringify(rows, null, 2)}\n`);
          break;
        }
        if (rows.length === 0) {
          output.write(`No brands found in ${ctx.brandsDir}\n`);
          break;
        }
        const width = Math.max(...rows.map((r) => r.name.length));
        for (const r of rows) {
          const mark = r.active ? green("●") : " ";
          const parent = r.error
            ? `${styleText("red", "✖")} ${r.error}`
            : r.extends
              ? `extends ${[r.extends, ...r.chain.slice(2)].join(" → ")}`
              : "";
          output.write(
            `${mark} ${r.name.padEnd(width)}  ${parent}`.trimEnd() + "\n",
          );
        }
        if (active !== undefined && !rows.some((r) => r.active)) {
          output.write(
            `${yellow("!")} The active brand ${active} (${ctx.envKey}) does not exist\n`,
          );
        }
        break;
      }

      case "check": {
        const active = readEnv(ctx.envFile, ctx.envKey);
        const issues = await checkBrands(ctx, active);
        for (const issue of issues) {
          const tag =
            issue.level === "error" ? styleText("red", "✖") : yellow("!");
          output.write(`${tag} ${issue.brand}: ${issue.message}\n`);
        }
        const errors = issues.filter((i) => i.level === "error").length;
        const warnings = issues.length - errors;
        if (errors > 0) {
          throw new Error(
            `Found ${errors} error(s) and ${warnings} warning(s)`,
          );
        }
        output.write(
          warnings > 0
            ? `\n${green("✔")} No errors (${warnings} warning(s))\n`
            : `${green("✔")} All brands are valid\n`,
        );
        break;
      }

      case "switch": {
        const brands = await requireBrands();
        const current = readEnv(ctx.envFile, ctx.envKey);

        const brand =
          args[0] ??
          (await pick(
            "Choose the brand to switch to",
            brands.map((t) => ({
              name: t.name,
              hint: t.name === current ? "(current)" : "",
              disabled: t.name === current,
            })),
          ));

        assertBrandName(brand);
        const chosen = brands.find((t) => t.name === brand);
        if (!chosen) throw new Error(`Brand does not exist: ${brand}`);
        if (chosen.error) throw new Error(chosen.error);
        switchBrand(ctx, brand);
        output.write(
          `\n${green("✔")} Switched to brand ${brand} (${path.relative(process.cwd(), ctx.envFile)})\n`,
        );
        break;
      }

      case "create": {
        const interactive = args[0] === undefined;
        const name = assertBrandName(
          args[0] ??
            (await ask(
              "Brand name",
              (input) =>
                /^[a-z0-9][a-z0-9-]{2,}$/.test(input) ||
                "At least 3 characters: lowercase letters, digits and - only",
            )),
        );

        const brands = await requireBrands();
        const from =
          values.from ??
          (await pick(
            "Choose the source brand",
            brands.map((t) => ({
              name: t.name,
              hint: t.config.extends ? `(extends ${t.config.extends})` : "",
            })),
          ));

        // 名稱是互動輸入的,標題也一併詢問;指令列模式不多問,維持可腳本化
        const title =
          values.title ??
          (interactive
            ? (await ask(
                `Page title (press Enter to use ${name})`,
                () => true,
              )) || name
            : name);

        const created = await createBrand(
          ctx,
          name,
          from,
          values.isolate,
          title,
        );
        output.write(
          `\n${green("✔")} Created brand ${name} (source: ${from})\n`,
        );
        if (created.commentsLost) {
          output.write(
            `${yellow("!")} The comments in the source config.jsonc were not kept\n`,
          );
        }
        const tsconfig = await writeBrandTsconfig(
          process.cwd(),
          ctx.brandsDir,
          name,
          created.extends,
        );
        if (tsconfig?.referenced) {
          output.write(
            `${green("✔")} Wrote ${tsconfig.file} and added it to the references in tsconfig.json\n`,
          );
        } else if (tsconfig) {
          output.write(
            `${green("✔")} Wrote ${tsconfig.file}\n` +
              `${yellow("!")} Add it to the references in tsconfig.json, or check it with tsc -p ${tsconfig.file}\n`,
          );
        }
        break;
      }

      case "isolate": {
        const brands = await requireBrands();
        const candidates = brands.filter((t) => t.config.extends);
        if (args[0] === undefined && candidates.length === 0) {
          throw new Error("No brand to isolate (none has an extends setting)");
        }

        const brand = assertBrandName(
          args[0] ??
            (await pick(
              "Choose the brand to isolate",
              candidates.map((t) => ({
                name: t.name,
                hint: `(extends ${t.config.extends})`,
              })),
            )),
        );

        const isolated = await isolateBrand(ctx, brand);
        output.write(`\n${green("✔")} Brand ${brand} is now standalone\n`);
        if (isolated.commentsLost) {
          output.write(
            `${yellow("!")} The comments in config.jsonc were not kept\n`,
          );
        }
        break;
      }

      case "dev": {
        const brands = await brandArgs("dev");
        const port = resolvePort(values.port);
        // Ctrl+C / 被終止:先把子行程的 dev server 關好再結束
        const controller = new AbortController();
        const abort = () => controller.abort();
        const signal = io.signal ?? controller.signal;
        if (!io.signal) {
          process.once("SIGINT", abort);
          process.once("SIGTERM", abort);
        }
        try {
          await devBrands({
            brandsDir: ctx.brandsDir,
            brands,
            envKey: ctx.envKey,
            configFile: values.config,
            mode: values.mode,
            port,
            signal,
            onReady: io.onDevReady,
            log: (text) => void output.write(text),
          });
        } finally {
          process.off("SIGINT", abort);
          process.off("SIGTERM", abort);
        }
        break;
      }

      case "build": {
        const brands = await brandArgs("build");
        await buildBrands({
          brandsDir: ctx.brandsDir,
          brands,
          outDir: values["out-dir"],
          envKey: ctx.envKey,
          configFile: values.config,
          mode: values.mode,
          concurrency: resolveConcurrency(values.concurrency, brands.length),
          log: (text) => void output.write(text),
        });
        break;
      }

      case "migrate": {
        const dryRun = values["dry-run"];
        const { rewritten, manual, removed } = await migrate({
          cwd: process.cwd(),
          oldRuntimeDir: values["runtime-dir"],
          outDir: values["out-dir"],
          dryRun,
        });
        const did = (done: string, would: string) => (dryRun ? would : done);
        for (const r of rewritten) {
          output.write(
            `${green("✔")} ${r.file}: ${did("rewrote", "would rewrite")} ${r.count} path(s) to @brand\n`,
          );
        }
        for (const dir of removed) {
          output.write(
            `${green("✔")} ${did("Deleted", "Would delete")} the old runtime directory ${dir}\n`,
          );
        }
        if (manual.length > 0) {
          output.write(
            `\n${yellow("!")} Still refers to the old runtime directory, change by hand:\n`,
          );
          for (const m of manual) {
            output.write(`  ${m.file}:${m.line}  ${m.text}\n`);
          }
          output.write(
            `\n  runtimeDir is now the directory holding one directory per brand\n` +
              `  (default ./.runtime): remove the option, or point it one level up.\n` +
              `  publicRuntimeDir was removed. Ignore the whole runtime directory in\n` +
              `  .gitignore (.runtime/), not only .runtime/brand.\n`,
          );
        }
        if (rewritten.length + removed.length + manual.length === 0) {
          output.write(`${green("✔")} Nothing to migrate\n`);
        }
        break;
      }

      default:
        throw new Error(`Unknown command: ${command}\n\n${HELP}`);
    }
  } finally {
    rl?.close();
  }
};
