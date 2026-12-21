import { defineConfig } from "vitest/config";

// 只跑套件本身的單元測試;examples/ 是各自獨立的 Vite 專案,不在這裡收集
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
  },
});
