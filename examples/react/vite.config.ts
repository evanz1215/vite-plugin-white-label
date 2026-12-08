import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({
  plugins: [react(), whiteLabel()],
});
