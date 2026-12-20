import vue from "@vitejs/plugin-vue";
import UnoCSS from "unocss/vite";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({
  plugins: [
    vue(),
    UnoCSS(),
    whiteLabel({
      // Project aliases work inside brand files too: they are compiled
      // through the shadow directory like any other source file.
      aliases: { "@shared": "./src/shared" },
    }),
  ],
});
