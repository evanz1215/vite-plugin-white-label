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
      reporter: ["text", "html"],
    },
  },
});
