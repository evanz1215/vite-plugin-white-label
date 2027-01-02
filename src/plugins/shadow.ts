import fs from "fs/promises";
import {
  existsSync,
  readdirSync,
  realpathSync,
  statSync,
  watch as watchDir,
  type BigIntStats,
} from "fs";
import path from "path";
import type { DevEnvironment, FSWatcher, Plugin, ViteDevServer } from "vite";
import type { ResolvedBrandOptions, BrandConfig } from "../types";
import {
  isBrandName,
  isIgnored,
  normalizePath,
  readBrandChain,
  readBrandConfig,
  resolveTitle,
} from "../options";

/**
 * Shadow plugin:建立並維護 .runtime/<brand>/ 硬連結合成目錄(品牌檔案與 public)。
 * 移植自 .xgi/core/vite/plugins/xgi-plugin-shadow;
 * dev 監聽改用 Vite 自帶的 server.watcher(生命週期由 Vite 管理),不另起 chokidar。
 */

/**
 * 品牌合成目錄(<runtimeDir>/<brand>)的所有權標記。runtimeDir 是使用者可設定的選項,
 * 而同步時會刪掉其中多餘的一切 —— 誤設成專案根目錄,名為 src 的品牌就等於刪光原始碼。
 * 有此標記才視為本套件所建。標記放在品牌檔案與 public 的上一層,不能跟 public 檔案
 * 放一起:Vite 建置時會把 public 目錄整個複製進 outDir,標記會跟著出現在網站上。
 */
export const MARKER = ".vite-plugin-white-label";

/**
 * 替換檔案時的暫存檔前綴。暫存檔放在目的檔同一個目錄:rename 只有在同一個
 * 檔案系統內才是原子的。重建時沒被用到的暫存檔(行程中斷留下的)會被當成多餘檔案清掉。
 */
export const TMP_PREFIX = ".wl-tmp-";

/** title 會被塞進 index.html,插入前先跳脫;來源雖是本機 config.jsonc,仍不該原樣注入標記 */
const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;"); // 單引號屬性 content='…' 同樣要擋

/**
 * 列出 dir 底下所有檔案,連結(檔案或目錄)跟著走,與 Vite 複製 public 的做法一致。
 * readdir 的 recursive 不跟連結,連結的檔案會靜靜消失。
 *
 * node_modules 例外,不跟連結:品牌目錄本身是 package 時,pnpm 在裡面放的是連到整個
 * 相依套件樹的連結。
 */
const listFiles = async (dir: string) => {
  const found: { rel: string; src: string }[] = [];
  const visit = async (current: string, parents: string[]) => {
    const real = realpathSync.native(current);
    if (parents.includes(real)) return; // 連結指回上層:不擋會無限走下去
    for (const e of await fs.readdir(current, { withFileTypes: true })) {
      const src = path.join(current, e.name);
      if (e.name === "node_modules" && !e.isFile()) {
        const files = await fs.readdir(src, {
          recursive: true,
          withFileTypes: true,
        });
        for (const f of files) {
          if (!f.isFile()) continue;
          const file = path.join(f.parentPath, f.name);
          found.push({ rel: path.relative(dir, file), src: file });
        }
        continue;
      }
      // 連結已經斷掉時 stat 不到,略過
      const kind = e.isSymbolicLink()
        ? statSync(src, { throwIfNoEntry: false })
        : e;
      if (kind?.isDirectory()) await visit(src, [...parents, real]);
      else if (kind?.isFile())
        found.push({ rel: path.relative(dir, src), src });
    }
  };
  await visit(dir, []);
  return found;
};

/**
 * 相對路徑 → 來源;後放的蓋掉先放的。檔案系統不分大小寫(Windows、macOS)時,只差大小寫的
 * 兩個路徑是同一個檔案:不當成同一項的話,兩邊會搶著寫同一個目的檔,結果每次都可能不同。
 */
const createFileMap = (ctx: ResolvedBrandOptions) => {
  const wanted = new Map<string, string>();
  const caseInsensitive = existsSync(
    path.join(ctx.brandRuntimeDir, MARKER.toUpperCase()),
  );
  const actual = new Map<string, string>();
  const set = (rel: string, src: string) => {
    if (caseInsensitive) {
      const key = rel.toLowerCase();
      const previous = actual.get(key);
      if (previous !== undefined) wanted.delete(previous);
      actual.set(key, rel);
    }
    wanted.set(rel, src);
  };
  return { wanted, set };
};

/** 品牌合成目錄底下由本套件管理的項目 */
const OWNED = new Set([MARKER, "brand", "public"]);

const hasMarker = (dir: string) => existsSync(path.join(dir, MARKER));

/**
 * 確認當前品牌的合成目錄可以由本套件管理,並放上 marker;拒絕動不是自己建立的目錄。
 * marker 已存在就不再寫:每寫一次都是一個檔案事件。
 */
const claimRuntimeDir = async (ctx: ResolvedBrandOptions) => {
  // 舊版的 runtimeDir 就是品牌檔案的目錄,marker 直接放在裡面。設定沒改的話
  // (runtimeDir: "./.runtime/brand"),新版會把品牌目錄建在舊的合成結果裡面
  if (hasMarker(ctx.runtimeRoot)) {
    throw new Error(
      `[vite-plugin-white-label] runtimeDir (${ctx.runtimeRoot}) holds the runtime files of an older version. ` +
        `runtimeDir is now the directory that holds one directory per brand (default "./.runtime"): ` +
        `remove the runtimeDir option or point it one level up, then delete ${ctx.runtimeRoot}. ` +
        `Run vite-brand migrate to update the paths in your project.`,
    );
  }
  const dir = ctx.brandRuntimeDir;
  if (existsSync(dir)) {
    // 空目錄接手沒有任何損失,不必有 marker 也放行 —— 否則 git checkout 之後
    // 留下的空目錄會直接擋住 dev server。
    const entries = await fs.readdir(dir);
    if (!entries.includes(MARKER)) {
      const all = await fs.readdir(dir, {
        recursive: true,
        withFileTypes: true,
      });
      if (all.every((e) => e.isDirectory())) entries.length = 0;
    }
    if (entries.length > 0 && !entries.includes(MARKER)) {
      throw new Error(
        `[vite-plugin-white-label] ${dir} already exists and was not created by vite-plugin-white-label, refusing to delete it.` +
          `\nTo use this directory anyway, empty it yourself first.`,
      );
    }
    // 不屬於新結構的項目:舊版留在 .runtime/brand、.runtime/public 裡的合成結果
    // (品牌剛好叫 brand 或 public 時會落在這裡)
    await Promise.all(
      entries
        .filter((name) => !OWNED.has(name))
        .map((name) =>
          fs.rm(path.join(dir, name), {
            recursive: true,
            force: true,
            maxRetries: 5,
          }),
        ),
    );
  }
  await fs.mkdir(dir, { recursive: true });
  const marker = path.join(dir, MARKER);
  if (!existsSync(marker)) await fs.writeFile(marker, "");
};

/**
 * 刪掉已經不存在的品牌留下的合成目錄。只刪有 marker 的:runtimeDir 底下其他東西不是
 * 本套件建的。舊版的 .runtime/brand 與 .runtime/public 也有 marker,會在這裡一併清掉。
 *
 * 其他品牌的目錄一律不動:同一個專案的不同品牌可能正在別的行程裡建置或開著 dev server。
 */
const removeStaleBrandDirs = async (ctx: ResolvedBrandOptions) => {
  const entries = await fs
    .readdir(ctx.runtimeRoot, { withFileTypes: true })
    .catch(() => []);
  await Promise.all(
    entries.map((e) => {
      const dir = path.join(ctx.runtimeRoot, e.name);
      if (!e.isDirectory() || !hasMarker(dir)) return;
      if (isDir(path.join(ctx.brandsDir, e.name))) return;
      return fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }),
  );
};

let tmpSeq = 0;

/** Windows 上目的檔被其他程序(防毒、索引、編輯器)暫時開著時 rename 會失敗,稍候即可 */
const RENAME_RETRY = new Set(["EPERM", "EACCES", "EBUSY"]);

const renameOver = async (tmp: string, dest: string) => {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(tmp, dest);
      return;
    } catch (err: any) {
      if (attempt >= 5 || !RENAME_RETRY.has(err?.code)) throw err;
      await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
    }
  }
};

/**
 * 讓 dest 成為 src 的 hard link(跨分割區時 fallback 為 copy)。
 *
 * - 已經是同一個 inode 就什麼都不做:不產生任何檔案事件
 * - 否則先在旁邊建暫存連結,再 rename 蓋過去 —— 替換是一步完成的,
 *   過程中 dest 不會有「不存在」的空窗。先 unlink 再 link 的話,dev server
 *   剛好在那一刻讀檔就會 404,瀏覽器報「Failed to reload」
 */
const linkFile = async (src: string, dest: string) => {
  let srcStat: BigIntStats;
  try {
    srcStat = await fs.stat(src, { bigint: true });
  } catch {
    return; // 來源已消失(編輯器暫存檔在 link 前被 rename 走)→ 略過,後續事件會處理
  }
  const destStat = await fs
    .lstat(dest, { bigint: true })
    .catch(() => undefined);
  if (
    destStat?.isFile() &&
    destStat.ino === srcStat.ino &&
    destStat.dev === srcStat.dev
  ) {
    return;
  }
  if (destStat?.isDirectory()) {
    await fs.rm(dest, { recursive: true, force: true, maxRetries: 5 });
  }

  // 同一個目錄可能同時被兩邊同步(同一個品牌一邊開 dev server、一邊建置):對方清多餘
  // 檔案時,會把我們還沒 rename 的暫存檔當成上次中斷留下的刪掉。暫存檔不見了就重做一次
  for (let attempt = 0; ; attempt++) {
    await fs.mkdir(path.dirname(dest), { recursive: true });
    // 來源是連結時要連到它指的檔案:Linux 的 link() 連到的是連結本身,相對的連結
    // 搬到別的目錄就斷了
    const from = await fs.realpath(src).catch(() => src);
    const tmp = path.join(
      path.dirname(dest),
      `${TMP_PREFIX}${process.pid}-${tmpSeq++}-${path.basename(dest)}`,
    );
    try {
      await fs.link(from, tmp);
    } catch (err: any) {
      if (err?.code === "ENOENT" && !existsSync(src)) return; // 同上,stat 之後才消失
      if (err?.code !== "EXDEV") throw err;
      // ponytail: 跨 volume 無法 hard link,copy fallback(此模式下內容修改不會自動同步)
      console.warn(
        `[vite-plugin-white-label] hard link failed (cross-device), copied instead: ${dest}`,
      );
      await fs.copyFile(from, tmp);
    }
    try {
      await renameOver(tmp, dest);
      return;
    } catch (err: any) {
      const vanished = err?.code === "ENOENT" && !existsSync(tmp);
      if (vanished && attempt < 5 && existsSync(src)) continue;
      await fs.rm(tmp, { force: true });
      throw err;
    }
  }
};

/**
 * 刪掉 runtimeDir 中不在 wanted(相對路徑 → 來源)裡的檔案與目錄。
 * 只刪多餘的:仍然需要的檔案留在原地,交給 linkFile 判斷要不要換。
 */
const pruneRuntimeDir = async (
  runtimeDir: string,
  wanted: Map<string, string>,
) => {
  const wantedDirs = new Set<string>();
  for (const rel of wanted.keys()) {
    for (let d = path.dirname(rel); d !== "."; d = path.dirname(d)) {
      wantedDirs.add(d);
    }
  }
  const entries = await fs.readdir(runtimeDir, {
    recursive: true,
    withFileTypes: true,
  });
  await Promise.all(
    entries.map((e) => {
      const abs = path.join(e.parentPath, e.name);
      const rel = path.relative(runtimeDir, abs);
      // 檔案換成同名目錄(或反過來)時,舊的那一個在這裡被刪掉
      const keep = e.isDirectory() ? wantedDirs.has(rel) : wanted.has(rel);
      if (keep) return;
      return fs.rm(abs, { recursive: true, force: true, maxRetries: 5 });
    }),
  );
};

const isDir = (p: string) =>
  statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;

/**
 * 品牌與 extends 目錄必須存在。不擋的話 runtime 目錄會是空的,錯誤只會以一堆
 * 「找不到 .runtime/brand/...」出現,看不出原因是品牌沒設好(常見於 build 讀的是
 * .env.production,而品牌只寫在 .env.development)。
 *
 * 繼承鏈在這裡一併檢查(循環、指向不存在的品牌、層數過多),回傳由近到遠的鏈。
 */
const checkBrandDirs = (
  ctx: ResolvedBrandOptions,
  brandConfig: BrandConfig,
) => {
  if (!isDir(ctx.brandsDir)) {
    throw new Error(
      `[vite-plugin-white-label] Brands directory not found: ${ctx.brandsDir}`,
    );
  }
  if (!isDir(path.join(ctx.brandsDir, ctx.brand))) {
    const brands = readdirSync(ctx.brandsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && isBrandName(e.name))
      .map((e) => e.name);
    throw new Error(
      `[vite-plugin-white-label] Brand "${ctx.brand}" not found in ${ctx.brandsDir}. ` +
        `Available brands: ${brands.join(", ") || "(none)"}. ` +
        `The brand comes from the env files of the current mode (a build reads .env.production, not .env.development); ` +
        `when none sets it, defaultBrand is used. You can also build with vite-brand build <brand>.`,
    );
  }
  return readBrandChain(ctx.brandsDir, ctx.brand, brandConfig);
};

/**
 * 繼承鏈上每個品牌的目錄,由近到遠(第一個是當前品牌自己)。
 * 不丟錯:啟動時 createShadow 已經檢查過,這裡是給 dev 期間的事件用的。
 */
export const chainDirs = (
  ctx: ResolvedBrandOptions,
  brandConfig: BrandConfig,
) =>
  readBrandChain(ctx.brandsDir, ctx.brand, brandConfig, false).map((link) =>
    path.join(ctx.brandsDir, link.name),
  );

/**
 * 把 shadow 目錄同步成當前品牌(+ extends)的內容:
 * 0. 確認品牌與繼承鏈上的目錄存在(見 checkBrandDirs)
 * 1. 算出每個相對路徑該連到哪個來源:從鏈上最遠的品牌放起,越近的越後放、蓋掉前面的 —— 順序即優先級
 * 2. 刪掉多餘的檔案,其餘逐檔 linkFile(已是同一個 inode 的不動,不同的原子替換)
 *
 * 不先清空整個目錄:切換品牌時 dev server 重啟,新 server 在這裡重建的同時
 * 舊 server 還在服務請求,清空會讓兩個品牌共用的檔案也消失一段時間,
 * 剛好落在空窗的請求就會 404。
 */
export const createShadow = async (
  ctx: ResolvedBrandOptions,
  brandConfig: BrandConfig,
) => {
  const chain = checkBrandDirs(ctx, brandConfig);
  await claimRuntimeDir(ctx);
  await removeStaleBrandDirs(ctx);

  const { wanted, set } = createFileMap(ctx);
  for (const { name } of [...chain].reverse()) {
    for (const { rel, src } of await listFiles(
      path.join(ctx.brandsDir, name),
    )) {
      if (!isIgnored(ctx.ignore, rel)) set(rel, src);
    }
  }

  await syncDir(ctx.runtimeDir, wanted);
  return wanted;
};

/** 讓 dir 的內容剛好是 wanted(相對路徑 → 來源):刪多餘的,其餘逐檔 linkFile */
const syncDir = async (dir: string, wanted: Map<string, string>) => {
  await fs.mkdir(dir, { recursive: true });
  await pruneRuntimeDir(dir, wanted);
  // 每個目的路徑互不重疊,可平行處理。用 allSettled 等全部結束才回報失敗:
  // Promise.all 會在第一個失敗時就 reject,其他檔案還在重試 rename,
  // 呼叫端(下一次重建、測試)會跟還沒收完的暫存檔與遲到的 rename 撞在一起
  const results = await Promise.allSettled(
    [...wanted].map(([rel, src]) => linkFile(src, path.join(dir, rel))),
  );
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
};

/** 品牌實際採用的 public 設定:品牌 config.jsonc 覆蓋 plugin 選項,不繼承 extends 品牌的 */
export const publicSettings = (
  ctx: ResolvedBrandOptions,
  brandConfig: BrandConfig,
) => ({
  mode: brandConfig.public ?? ctx.public,
  exclude: [...ctx.publicExclude, ...(brandConfig.publicExclude ?? [])],
});

/** public 的來源目錄,優先順序高的在後(與 createShadow 的 collect 順序相同) */
export const publicLayers = (
  ctx: ResolvedBrandOptions,
  brandConfig: BrandConfig,
) => {
  const { mode } = publicSettings(ctx, brandConfig);
  const layers: string[] = [];
  if (mode === "merge" && ctx.projectPublicDir) {
    layers.push(ctx.projectPublicDir);
  }
  const [own, ...inherited] = chainDirs(ctx, brandConfig);
  if (mode !== "replace") {
    layers.push(...inherited.reverse().map((dir) => path.join(dir, "public")));
  }
  layers.push(path.join(own, "public"));
  return layers;
};

/**
 * public 檔案(相對於 public 目錄)是否不放進合成目錄:publicExclude 的 glob,
 * 以及 ignore 的檔名項目(.DS_Store)。"public/" 與開頭帶 / 的項目是給品牌 shadow 用的,
 * 在這裡套用的話,public 底下名為 public 的子目錄會被誤刪
 */
const isPublicExcluded = (
  ctx: ResolvedBrandOptions,
  exclude: string[],
  rel: string,
) => {
  const p = normalizePath(rel);
  return (
    exclude.some((pattern) => path.posix.matchesGlob(p, pattern)) ||
    isIgnored(
      ctx.ignore.filter((item) => item !== "public/" && !item.startsWith("/")),
      p,
    )
  );
};

/**
 * 把 public 合成目錄同步成各來源逐檔合併的結果(見 publicLayers),做法與 createShadow 相同。
 */
export const createPublicShadow = async (
  ctx: ResolvedBrandOptions,
  brandConfig: BrandConfig,
) => {
  await claimRuntimeDir(ctx);
  const { exclude } = publicSettings(ctx, brandConfig);

  const { wanted, set } = createFileMap(ctx);
  for (const dir of publicLayers(ctx, brandConfig)) {
    if (!isDir(dir)) continue;
    for (const { rel, src } of await listFiles(dir)) {
      if (!isPublicExcluded(ctx, exclude, rel)) set(rel, src);
    }
  }
  await syncDir(ctx.publicRuntimeDir, wanted);
  return wanted;
};

/**
 * dev 模式:任一來源的 public 檔案有變動,就重新決定這個路徑該連到哪個來源
 * (優先順序最高、檔案還在的那一層),都沒有就從合成目錄移除。
 * 回傳 false 表示 file 不在任何 public 來源裡。
 */
export const syncPublicFile = async (
  ctx: ResolvedBrandOptions,
  brandConfig: BrandConfig,
  file: string,
) => {
  const layers = publicLayers(ctx, brandConfig);
  const rel = layers
    .map((dir) => relIn(dir, file))
    .find((r): r is string => r !== null);
  if (!rel) return false;
  const { exclude } = publicSettings(ctx, brandConfig);
  if (isPublicExcluded(ctx, exclude, rel)) return true;

  const target = path.join(ctx.publicRuntimeDir, rel);
  for (const dir of [...layers].reverse()) {
    const src = path.join(dir, rel);
    if (statSync(src, { throwIfNoEntry: false })?.isFile()) {
      await linkFile(src, target);
      return true;
    }
  }
  if (statSync(target, { throwIfNoEntry: false })?.isFile()) {
    await fs.unlink(target);
  }
  return true;
};

/**
 * dev 模式:處理繼承鏈上各品牌目錄的檔案事件,維護 runtime 連結。
 * 回傳的 handler 掛在 Vite server.watcher 的 "all" 事件上,非相關路徑一律 no-op。
 *
 * 不分事件種類、也不分檔案在鏈上的哪一層,一律重新決定這個相對路徑該連到誰:
 * 鏈上由近到遠第一個有這個檔案的品牌。都沒有就移除 runtime 檔。
 * - 新增、刪除覆蓋檔 → 換成新的贏家;直接換過去、不先刪,中間不會有檔案不存在的空窗
 * - 被更近的品牌蓋住的檔案有變動 → 贏家沒變,linkFile 比對 inode 後什麼都不做
 * - change → 就地寫入因同 inode 天然生效;原子寫入(先寫 temp 檔再 rename
 *            覆蓋,JetBrains safe write 等編輯器預設)會換 inode,linkFile 比對後重連
 */
/** file 在 dir 之下時回傳相對路徑,否則 null */
const relIn = (dir: string, file: string) => {
  const rel = path.relative(dir, file);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : null;
};

/** file 在 dirs 的某一個之下時回傳相對路徑,否則 null */
const relInAny = (dirs: string[], file: string) => {
  for (const dir of dirs) {
    const rel = relIn(dir, file);
    if (rel) return rel;
  }
  return null;
};

export const createShadowHandler = (
  ctx: ResolvedBrandOptions,
  brandConfig: BrandConfig,
) => {
  const dirs = chainDirs(ctx, brandConfig);

  return async (evt: string, file: string) => {
    if (evt !== "add" && evt !== "unlink" && evt !== "change") return;
    const rel = relInAny(dirs, file);
    if (!rel || isIgnored(ctx.ignore, rel)) return;

    const runtimeFile = path.join(ctx.runtimeDir, rel);
    for (const dir of dirs) {
      const src = path.join(dir, rel);
      if (statSync(src, { throwIfNoEntry: false })?.isFile()) {
        await linkFile(src, runtimeFile);
        return;
      }
    }
    if (existsSync(runtimeFile)) await fs.unlink(runtimeFile);
  };
};

/** createWatchHandler 需要的 server 能力,抽成介面讓事件流程可單元測試 */
export interface ShadowWatchDeps {
  /** 對 runtime 檔對應的模組觸發 HMR */
  reload: (runtimeFile: string) => void | Promise<void>;
  /** 整頁重載(繼承鏈變動時細粒度 HMR 沒有意義) */
  fullReload: () => void;
  /**
   * runtime 檔被移除且沒有 extends 版本可退回。Vite 對 runtime 檔的刪除事件
   * 已被 hotUpdate 抑制,由這裡讓引用它的頁面重載,把 import 錯誤顯示出來。
   */
  removed: (runtimeFile: string) => void | Promise<void>;
}

/**
 * dev 事件總管:維護連結、處理 config.jsonc 變更、觸發 HMR。
 *
 * 兩件事必須在這裡集中處理:
 * 1. 事件序列化 —— 原子寫入會連續丟出 unlink + add,各開一條 async 鏈的話會交錯,
 *    linkFile 的 stat → link → rename 也就被插隊(TOCTOU)。
 * 2. config.jsonc 熱更新 —— brandConfig 原本只在 configResolved 讀一次,
 *    改 extends 後舊的繼承 handler 會繼續維護錯誤的連結。
 */
export const createWatchHandler = (
  ctx: ResolvedBrandOptions,
  initialConfig: BrandConfig,
  deps: ShadowWatchDeps,
) => {
  let brandConfig = initialConfig;
  let handler = createShadowHandler(ctx, brandConfig);
  /** 繼承鏈上的品牌目錄。鏈只會因為其中某個 config.jsonc 變動而改變,所以跟著 brandConfig 一起更新 */
  let dirs = chainDirs(ctx, brandConfig);

  /** 鏈上每個品牌的 config 檔:任何一個變了,繼承關係、title、public 設定都可能不同 */
  const configFiles = () =>
    dirs.flatMap((dir) =>
      ["config.jsonc", "config.json"].map((f) =>
        normalizePath(path.join(dir, f)),
      ),
    );

  const onEvent = async (evt: string, file: string) => {
    if (configFiles().includes(normalizePath(file))) {
      brandConfig = readBrandConfig(ctx.brandsDir, ctx.brand);
      await createShadow(ctx, brandConfig);
      await createPublicShadow(ctx, brandConfig);
      handler = createShadowHandler(ctx, brandConfig);
      dirs = chainDirs(ctx, brandConfig);
      deps.fullReload();
      return;
    }

    // public 檔案不經過模組圖,Vite 直接從 public 目錄提供:同步好就完成了。
    // 只看檔案事件:整個目錄被移走時,chokidar 也會對底下每個檔案發 unlink
    if (evt === "add" || evt === "change" || evt === "unlink") {
      await syncPublicFile(ctx, brandConfig, file);
    }

    await handler(evt, file);

    // 模組圖掛的是 runtime 路徑,brands/ 的事件 Vite 不會自己觸發 HMR;
    // 且原子寫入存檔可能以 unlink+add 而非 change 呈現 —— 因此在連結
    // 維護完成後,由這裡統一對 runtime 模組觸發 reload。
    const rel = relInAny(dirs, file);
    if (!rel || isIgnored(ctx.ignore, rel)) return;

    const runtimeFile = path.join(ctx.runtimeDir, rel);
    if (existsSync(runtimeFile)) {
      await deps.reload(runtimeFile);
    } else if (evt === "unlink") {
      await deps.removed(runtimeFile);
    }
  };

  // ponytail: 全域序列化佇列,dev 場景事件量小;要平行化才需要改成 per-file lock
  let queue: Promise<void> = Promise.resolve();

  return {
    enqueue: (evt: string, file: string) => {
      queue = queue
        .then(() => onEvent(evt, file))
        .catch((err) => console.error("[vite-plugin-white-label]", err));
      return queue;
    },
    getConfig: () => brandConfig,
    getDirs: () => dirs,
  };
};

/**
 * `vite build --watch`:品牌來源有變動時,更新合成目錄並觸發重建。
 *
 * Rollup / Rolldown 監看的是合成目錄裡的檔案,而變動發生在 brands/ 底下的另一個路徑,
 * 所以它們收不到事件。這裡自己監看來源,重新同步整個合成目錄(不靠個別事件推算,
 * 各平台回報的事件不一致),再讓變動出現在它們監看的路徑上:
 * - 就地修改的檔案重新連結一次:引用它的模組與 CSS 的轉譯快取才會失效
 * - 任何變動都更新 marker(登記為監看檔案):標題、public、新增檔案沒有對應的模組
 */
const createBuildWatcher = (
  ctx: ResolvedBrandOptions,
  onConfig: (config: BrandConfig) => void,
) => {
  type Snapshot = Map<string, { src: string; sign: string }>;
  const marker = path.join(ctx.brandRuntimeDir, MARKER);

  // 不能看 ctime:重新連結會改變來源的連結數與 ctime,會變成自己觸發自己
  const signOf = (file: string) => {
    const s = statSync(file, { bigint: true, throwIfNoEntry: false });
    return s ? `${s.ino}-${s.size}-${s.mtimeNs}` : "";
  };

  const sync = async (): Promise<Snapshot> => {
    const snapshot: Snapshot = new Map();
    // 所有品牌的 config:被更近的品牌蓋住的不會連進合成目錄,但 title 等欄位會繼承。
    // 一定要在讀內容之前記:先讀再記的話,中間改了檔就會記成新的,之後以為沒有變動
    for (const brand of readdirSync(ctx.brandsDir)) {
      for (const name of ["config.jsonc", "config.json"]) {
        const src = path.join(ctx.brandsDir, brand, name);
        snapshot.set(src, { src, sign: signOf(src) });
      }
    }
    const config = readBrandConfig(ctx.brandsDir, ctx.brand);
    const files = [
      [ctx.runtimeDir, await createShadow(ctx, config)],
      [ctx.publicRuntimeDir, await createPublicShadow(ctx, config)],
    ] as const;
    // 記的是實際連進來的那一份:來源剛好在連結之後被換掉時,下一次才看得出不同
    for (const [dir, wanted] of files) {
      for (const [rel, src] of wanted) {
        const dest = path.join(dir, rel);
        snapshot.set(dest, { src, sign: signOf(dest) });
      }
    }
    onConfig(config);
    return snapshot;
  };

  let current: Snapshot = new Map();
  const update = async () => {
    const next = await sync();
    let changed = next.size !== current.size;
    for (const [dest, { src, sign }] of next) {
      const before = current.get(dest);
      if (before?.src === src && before.sign === sign) continue;
      changed = true;
      if (before?.src === src && dest !== src) {
        // 同一個檔案的兩個連結互相 rename 在 POSIX 上什麼都不做,所以要先刪掉
        await fs.rm(dest, { force: true });
        await linkFile(src, dest);
      }
    }
    current = next;
    if (changed) await fs.writeFile(marker, "");
  };

  const report = (err: unknown) =>
    console.error("[vite-plugin-white-label]", err);
  let queue: Promise<void> = sync()
    .then((snapshot) => void (current = snapshot))
    .catch(report);
  let timer: NodeJS.Timeout | undefined;
  const watchers = [ctx.brandsDir, ctx.projectPublicDir]
    .filter((dir): dir is string => dir !== undefined && isDir(dir))
    .map((dir) =>
      watchDir(dir, { recursive: true }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          queue = queue.then(update).catch(report);
        }, 50);
      }).on("error", report),
    );

  return {
    marker,
    /** 進行中的同步結束:重建要等它,否則會讀到換到一半的檔案 */
    idle: () => queue,
    close: () => {
      clearTimeout(timer);
      for (const w of watchers) w.close();
      return queue;
    },
  };
};

export const shadowPlugin = (
  getCtx: () => ResolvedBrandOptions,
  onReady: () => void,
  onFailed: (err: unknown) => void,
): Plugin => {
  let brandConfig: BrandConfig = {};
  let watch: ReturnType<typeof createWatchHandler> | undefined;
  let isBuildWatch = false;
  let buildWatcher: ReturnType<typeof createBuildWatcher> | undefined;
  /**
   * 共用這個 plugin 的 dev server。通常只有一個;Nuxt 預設替 client 與 SSR 各建一個
   * server、共用同一份 plugin,兩邊都要收到更新,否則瀏覽器的 HMR 會失效。
   * 記下登記當下的 watcher:Vite 重啟時會把新 server 的屬性 Object.assign 到舊的
   * server 物件上,只有舊 watcher 的 closed 能看出這筆已經失效。
   */
  const servers: { server: ViteDevServer; watcher: FSWatcher }[] = [];
  const liveServers = () => {
    for (let i = servers.length - 1; i >= 0; i--) {
      if ((servers[i].watcher as { closed?: boolean }).closed) {
        servers.splice(i, 1);
      }
    }
    return servers;
  };
  /**
   * 還開著的 server 的每一個環境:client、ssr,以及框架自己加的環境(Cloudflare 的
   * workerd、RSC 的 rsc 等)。不用 server.reloadModule / server.ws 這組舊 API:
   * reloadModule 只更新一個環境(有 client 模組就不管 ssr),瀏覽器開著頁面時
   * SSR 會一直讀到舊內容;ws 也只通知得到瀏覽器
   */
  const environments = () =>
    liveServers().flatMap(({ server }) => Object.values(server.environments));
  /** 一律讀最新設定:config.jsonc 可能在 dev 期間被改過 */
  const currentConfig = () => watch?.getConfig() ?? brandConfig;

  return {
    name: "vite-plugin-white-label:shadow",
    enforce: "pre",

    /**
     * publicDir 一律指向 public 合成目錄。使用者原本設定的 publicDir(或 Vite 預設的
     * <root>/public)成為合成的其中一層,在 context 解析時已記為 projectPublicDir。
     */
    config() {
      return { publicDir: getCtx().publicRuntimeDir };
    },

    async configResolved(config) {
      const ctx = getCtx();
      isBuildWatch = config.command === "build" && Boolean(config.build.watch);
      try {
        brandConfig = readBrandConfig(ctx.brandsDir, ctx.brand);
        await createShadow(ctx, brandConfig);
        await createPublicShadow(ctx, brandConfig);
      } catch (err) {
        onFailed(err); // 不轉發的話 tailwind 的 await shadowReady 會永久 pending
        throw err;
      }
      onReady();
    },

    // 每次重建都會執行;監看只建立一次
    async buildStart() {
      if (!isBuildWatch) return;
      buildWatcher ??= createBuildWatcher(getCtx(), (config) => {
        brandConfig = config;
      });
      await buildWatcher.idle();
      this.addWatchFile(buildWatcher.marker);
    },

    async closeWatcher() {
      await buildWatcher?.close();
      buildWatcher = undefined;
    },

    configureServer(server) {
      const ctx = getCtx();
      const { watcher } = server;
      watcher.add(ctx.brandsDir);
      // 專案的 public 通常在 root 底下,Vite 本來就監看;設在 root 以外時要另外加
      if (ctx.projectPublicDir) watcher.add(ctx.projectPublicDir);
      servers.push({ server, watcher });

      // Vite 的模組圖用真實路徑:專案路徑經過連結時(例如 macOS 的 /var 其實是
      // /private/var),runtime 檔的路徑要先換成真實路徑才查得到。檔案可能已被刪掉,
      // 所以只解析它所在的目錄
      const modulesOf = (env: DevEnvironment, runtimeFile: string) => {
        const found = new Set(
          env.moduleGraph.getModulesByFile(normalizePath(runtimeFile)),
        );
        try {
          const real = path.join(
            realpathSync.native(path.dirname(runtimeFile)),
            path.basename(runtimeFile),
          );
          for (const m of env.moduleGraph.getModulesByFile(
            normalizePath(real),
          ) ?? []) {
            found.add(m);
          }
        } catch {
          // 目錄也不在了:沒有模組可以更新
        }
        return found;
      };
      // 先作廢模組快取再重載:runtime 檔剛被換掉時,Vite 自己的 watcher 事件可能還沒
      // 到,快取裡還是舊檔案的轉譯結果,重載後會讀到舊內容
      const fullReload = () => {
        for (const env of environments()) {
          env.moduleGraph.invalidateAll();
          env.hot.send({ type: "full-reload" });
        }
      };
      // 每次都重建:Vite 重啟(例如切換品牌)會重跑 configResolved,ctx 與設定可能已變
      watch = createWatchHandler(ctx, brandConfig, {
        reload: async (runtimeFile) => {
          await Promise.all(
            environments().flatMap((env) =>
              [...modulesOf(env, runtimeFile)].map((m) =>
                // hmr 關掉時 reloadModule 什麼都不做,連快取都不作廢。Nuxt 的 SSR
                // server 就是這樣:只作廢,由 Nuxt 決定何時重跑
                env.config.server.hmr === false
                  ? env.moduleGraph.invalidateModule(m)
                  : env.reloadModule(m),
              ),
            ),
          );
        },
        fullReload,
        // 沒被任何頁面載入過的檔案,刪掉不影響畫面,不必重載
        removed: (runtimeFile) => {
          const loaded = environments().some(
            (env) => modulesOf(env, runtimeFile)?.size,
          );
          if (loaded) fullReload();
        },
      });

      // 每個 server 的 watcher 都會收到同一個檔案事件,只處理第一個還開著的那份,
      // 否則同一個變更會同步兩次、HMR 送兩次
      watcher.on("all", (evt, file) => {
        if (liveServers()[0]?.watcher === watcher) {
          void watch!.enqueue(evt, file);
        }
      });
    },

    /**
     * 以品牌 config.jsonc 的 title(沒有時沿用繼承鏈上最近一個有 title 的)取代標題佔位符。
     * 鏈上的 config 每次重讀:dev 期間它也可能被改。
     * %VITE_TITLE% 是 Vite 原生語法(建議用法);=VITE_TITLE= 為相容保留。
     */
    transformIndexHtml(html) {
      const ctx = getCtx();
      const title = resolveTitle(ctx.brandsDir, ctx.brand, currentConfig());
      // 空字串是明確設定的空標題,同樣要取代;只有整條鏈都沒設定才保留佔位符
      if (title === undefined) return html;
      const safe = escapeHtml(title);
      return (
        html
          // 用函式:字串形式的替換值裡,$$、$& 有特殊意義
          .replaceAll("%VITE_TITLE%", () => safe)
          .replaceAll("=VITE_TITLE=", () => safe)
      );
    },

    /**
     * HMR 統一由 createWatchHandler 觸發(reload/fullReload/removed),
     * 這裡抑制 Vite 的預設處理,避免雙重觸發(macOS 上同 inode 的變更會兩條路徑
     * 都發事件;框架無關,.vue/.tsx/css 通用):
     * - brands/ 與 runtime 檔的內容變更(update)
     * - runtime 檔的刪除(delete)。切換品牌時新 server 在同步 runtime 的同時,
     *   舊 server 還連著瀏覽器;放行的話舊 server 會叫瀏覽器重抓引用了被刪檔案的模組,
     *   請求打在正要關閉的 server 上就是「Failed to reload」與連線中斷
     * - linkFile 的暫存檔(任何事件)
     * runtime 檔的新增(create)放行:Vite 靠它重試先前 import 失敗的模組。
     *
     * 用 hotUpdate 而非 handleHotUpdate:後者只收得到 update,攔不到刪除。
     */
    hotUpdate({ type, file }) {
      const ctx = getCtx();
      if (relIn(ctx.runtimeDir, file)) {
        if (type !== "create" || path.basename(file).startsWith(TMP_PREFIX)) {
          return [];
        }
        return;
      }

      if (type !== "update") return;
      const dirs = watch?.getDirs() ?? chainDirs(ctx, brandConfig);
      if (relInAny(dirs, file)) return [];
    },
  };
};
