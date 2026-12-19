import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    whiteLabel({
      // Project aliases work inside brand files too: they are compiled
      // through the shadow directory like any other source file.
      aliases: { "@shared": "./src/shared" },
    }),
  ],
});
