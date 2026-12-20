import { defineConfig, presetWind4 } from "unocss";

/*
 * One config for every brand. The brand-specific values live in each brand's
 * theme.css as CSS variables; this file only names them. UnoCSS loads its
 * config once, outside Vite's alias resolution, so keeping it brand-free
 * means switching brands never needs a config reload.
 *
 * No content globs: UnoCSS extracts class names from the modules Vite
 * actually transforms, so only src/ and the active brand (through the
 * runtime directory) are scanned. Other brands' classes never leak in.
 */
export default defineConfig({
  presets: [presetWind4()],
  theme: {
    colors: {
      brand: {
        DEFAULT: "var(--brand)",
        soft: "var(--brand-soft)",
        ink: "var(--brand-ink)",
      },
    },
    font: {
      display: "var(--brand-font-display)",
    },
    radius: {
      card: "var(--brand-radius-card)",
    },
  },
});
