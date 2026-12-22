// The module registers the plugin, hands Nuxt the @brand aliases and serves the
// brand's merged public/ through Nitro. Pick the brand with VITE_BRAND in .env
// (`pnpm brand switch`), or per build: `VITE_BRAND=client-a nuxt build`.
export default defineNuxtConfig({
  compatibilityDate: "2026-12-01",
  devtools: { enabled: false },
  telemetry: false,
  modules: ["vite-plugin-white-label/nuxt"],
  whiteLabel: {
    defaultBrand: "base",
  },
});
