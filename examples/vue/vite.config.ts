import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
    whiteLabel({
      // Project aliases work inside brand files too: they are compiled
      // through the shadow directory like any other source file.
      aliases: { "@shared": "./src/shared" },
    }),
  ],
});
