import { defineConfig } from "vitest/config";

// 只跑套件本身的單元測試;examples/ 是各自獨立的 Vite 專案,不在這裡收集
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // cli 測試會 process.chdir,只能在 forks(子行程)跑;threads 下 chdir 會直接丟錯
    pool: "forks",
    setupFiles: ["test/setup.ts"],
    unstubEnvs: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // 純型別宣告,沒有可執行的程式碼
      exclude: ["src/types.ts"],
      // json-summary 給 CI 寫進 job summary(見 .github/workflows/ci.yml)
      reporter: ["text", "html", "json-summary"],
      // 低於門檻 test:coverage 直接失敗。設在現況(行 ~98%、分支 ~92%)
      // 略低的位置:擋住明顯退步,又不會因為一兩個分支就讓 CI 變紅
      thresholds: {
        statements: 95,
        branches: 90,
        functions: 93,
        lines: 95,
      },
    },
  },
});
