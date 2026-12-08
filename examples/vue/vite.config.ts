import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({
  plugins: [vue(), whiteLabel()],
});
