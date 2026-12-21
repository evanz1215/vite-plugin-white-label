import { beforeEach, vi } from "vitest";

// loadEnv 讓 process.env 蓋過 env 檔:開發者 shell 或 CI 設了 VITE_BRAND / BRAND
// 的話,讀 env 檔的測試會拿到外部的值。每個測試開始前清掉,結束後由
// unstubEnvs 還原(見 vitest.config.ts)。
beforeEach(() => {
  for (const key of ["VITE_BRAND", "BRAND"]) vi.stubEnv(key, undefined);
});
