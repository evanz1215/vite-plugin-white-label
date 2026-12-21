import type { Plugin } from "vite";
import path from "path";
import { normalizePath, resolveBrandConfig } from "../options";
import type { ResolvedBrandOptions } from "../types";

/** 業務程式碼 `import brand from "virtual:white-label"` 讀當前品牌與合併後的 config.jsonc */
export const VIRTUAL_ID = "virtual:white-label";
/** \0 前綴是 Rollup 慣例:告訴其他 plugin 這不是真實檔案,不要處理 */
const RESOLVED_ID = `\0${VIRTUAL_ID}`;

const CONFIG_FILES = new Set(["config.jsonc", "config.json"]);

/**
 * 產生虛擬模組 virtual:white-label。
 *
 * 前端原本只能讀 import.meta.env.VITE_BRAND:品牌由 defaultBrand 決定、或 envKey
 * 不是 VITE_ 開頭時,前端讀到的是 undefined;config.jsonc 的內容也讀不到。
 * 這裡直接輸出 plugin 實際採用的品牌與合併後的設定,建置時就是幾個常數。
 */
export const virtualPlugin = (getCtx: () => ResolvedBrandOptions): Plugin => ({
  name: "vite-plugin-white-label:virtual",

  resolveId(id) {
    return id === VIRTUAL_ID ? RESOLVED_ID : undefined;
  },

  load(id) {
    if (id !== RESOLVED_ID) return;
    const ctx = getCtx();
    // 每次 load 都重讀:dev 期間 config.jsonc 可能被改過
    const {
      extends: parent,
      chain,
      // 給 plugin 用的建置設定,不是品牌資料:不輸出給前端
      config: { public: _mode, publicExclude: _exclude, ...config },
    } = resolveBrandConfig(ctx.brandsDir, ctx.brand);
    const brand = {
      name: ctx.brand,
      extends: parent ?? null,
      chain,
      title: typeof config.title === "string" ? config.title : null,
      config,
    };
    // JSON 是合法的 JS 運算式;設定來自 JSON5,值只會是 JSON 型別
    return `export default ${JSON.stringify(brand)};\n`;
  },

  /**
   * 任何品牌的 config.jsonc 變動就讓虛擬模組失效。重新整理頁面由 shadow plugin
   * 負責(它處理 config 變更後會 full-reload),這裡只要確保下一次請求會重新 load,
   * 否則 Vite 會回傳快取的舊內容。這個 listener 是同步的,一定在 shadow 那條
   * async 佇列送出 full-reload 之前完成。
   */
  configureServer(server) {
    const { brandsDir } = getCtx();
    server.watcher.on("all", (_evt, file) => {
      if (!CONFIG_FILES.has(path.basename(file))) return;
      const rel = path.relative(brandsDir, file);
      // 只認 brands/<brand>/config.jsonc 這一層
      if (rel.startsWith("..") || normalizePath(rel).split("/").length !== 2) {
        return;
      }
      for (const env of Object.values(server.environments)) {
        const mod = env.moduleGraph.getModuleById(RESOLVED_ID);
        if (mod) env.moduleGraph.invalidateModule(mod);
      }
    });
  },
});
