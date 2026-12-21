import { beforeEach, vi } from "vitest";
// 在任何測試切換工作目錄之前先載入 vite。Vite 6 / 7 用的 esbuild 會在「被載入的那一刻」
// 記下當時的工作目錄,之後啟動常駐子行程時拿它當子行程的工作目錄。vite-brand build
// 是到要建置時才載入 vite 的,而 CLI 測試那時已經 chdir 到暫存專案 —— esbuild 的子行程
// 就一直佔著那個目錄,Windows 不讓刪(EBUSY),測試收尾失敗。Linux / macOS 可以刪掉
// 還有行程在用的目錄,所以只有 Windows 會遇到;Vite 8 改用 Rolldown,沒有這個子行程。
import "vite";

// loadEnv 讓 process.env 蓋過 env 檔:開發者 shell 或 CI 設了 VITE_BRAND / BRAND
// 的話,讀 env 檔的測試會拿到外部的值。每個測試開始前清掉,結束後由
// unstubEnvs 還原(見 vitest.config.ts)。
beforeEach(() => {
  for (const key of ["VITE_BRAND", "BRAND"]) vi.stubEnv(key, undefined);
});
