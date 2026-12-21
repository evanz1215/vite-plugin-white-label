# Integrating vite-plugin-white-label (agent procedure)

Follow these steps in order when adding the plugin to an existing Vite project. Each step ends on a **done when** line: do not start the next step until it holds. The README is the reference for every option and command; this file only carries the order and the traps a working integration has hit.

Throughout, **app dir** means the directory holding the project's `vite.config.*` and `package.json`. In a monorepo that is the package directory, not the repository root.

## 1. Survey

Read the app dir's `vite.config.*`, `package.json`, `tsconfig*.json`, `.gitignore` (and the repository root's `.gitignore` in a monorepo), and list the `.env*` files.

Stop and ask the human before going further if the project already switches look-and-feel at runtime (a theme chosen from a token, an API response, or the URL). This plugin picks the brand at build time, one build per brand; which concerns move to build time is a product decision.

**Done when** you know: the Vite version (must be 6 or later), the framework plugin in use, whether a global `DEV` is already defined, which `@brand*` aliases already exist, whether the Vite config sets `envDir`, and which env file holds local dev settings.

## 2. Install and wire the plugin

1. Add `vite-plugin-white-label` as a devDependency with the project's package manager.
2. In `vite.config.*`, keep the existing `defineConfig` and add `whiteLabel()` to `plugins`. Pass `{ defineDev: false }` when the project already defines `DEV` (the plugin's `DEV` would override it).
3. Add `"brand": "vite-brand"` to `scripts`. When the Vite config sets `envDir`, add `--env-file <envDir>/.env.development.local` (the path relative to the app dir): the plugin reads env files from `envDir`, but the CLI resolves its env file from the current directory, so without the flag `switch` writes a file Vite never reads.

**Nuxt projects**: there is no `vite.config.*`. Instead of item 2, add `"vite-plugin-white-label/nuxt"` to `modules` in `nuxt.config.ts` and put the options under `whiteLabel`; the script in item 3 is `"brand": "vite-brand --env-file .env"`. `brands/` and `.runtime/` go in the project root, and `vite-brand build` and `vite-brand dev` do not apply. See "Nuxt" in the README.

**Done when** the dev server starts without config errors and `<pkg-manager> brand --help` prints the CLI usage.

## 3. Create the base brand

1. Create `brands/default/config.jsonc` with a `title`. Brand names match `^[a-z0-9][a-z0-9-]*$`; when the base brand is not named `default`, set `defaultBrand` to its name.
2. Keep shared static files in the project's `public/`. Create `brands/<brand>/public` only for files a brand changes: it is merged over the project's `public/` file by file (see "public directory" in the README).

**Done when** the dev server starts and `<runtimeDir>/<brand>/brand` (default `.runtime/<brand>/brand`) contains `config.jsonc`.

## 4. Ignore the runtime directory

Add the runtime directory to the `.gitignore` that git actually applies to the app dir. In a monorepo with one root `.gitignore`, write the path relative to the root, e.g. `packages/*/.runtime`.

**Done when** `git status` lists nothing under `.runtime/`.

## 5. Move the first brand-specific file

1. Pick one file that differs between brands. Move it to `brands/default/<same relative path>`, e.g. `brands/default/components/HeaderLogo.vue`.
2. Change its imports to the alias: `@brand-components/HeaderLogo.vue`.
3. For a second brand, run `<pkg-manager> brand create <name> --from default` and put only the files that differ under `brands/<name>/`.

Brand files are compiled through the shadow directory, so the project's other aliases (`@/...`) work inside them. A CSS tool that scans source globs (Tailwind v3 `content`) needs `brands/**` added; UnoCSS scanning the module graph picks brand files up without changes. With Tailwind v4, use `@import "tailwindcss" source(none);` plus `@source "../src";` and `@source "@brand";` (see the README's Tailwind v4 section), so each brand's CSS holds only its own classes. Write the alias, not a path into `.runtime/`.

**Done when** each brand renders its own version of the file in dev after `<pkg-manager> brand switch <name>` and a dev-server restart.

## 6. Type checking

`tsc` and `vue-tsc` do not go through Vite, so the `@brand*` aliases need `paths` in the tsconfig that type-checks the app (often `tsconfig.app.json`):

```jsonc
"@brand-components/*": ["./brands/default/components/*"]
```

Add `"vite-plugin-white-label/client"` to that tsconfig's `compilerOptions.types` (beside `"vite/client"`). It types the `DEV` constant and the `virtual:white-label` module; remove any `declare const DEV: boolean` the project already has, or it is declared twice. Skip it when the project passes `defineDev: false` and keeps its own `DEV`.

Point `paths` at the base brand's directory, never at `.runtime/`: the runtime directory does not exist in a fresh checkout or CI. Keep the project's existing `paths` entries; the brand entry is added beside them.

Every brand that overrides files needs its own `tsconfig.brand-<name>.json` listed in the root `tsconfig.json` `references`. `brand create` generates both. For a brand that existed before this step, write it by hand:

```jsonc
{
  "extends": "./tsconfig.app.json",
  "compilerOptions": {
    // only when the base config sets tsBuildInfoFile: give each brand its own file
    "tsBuildInfoFile": "./node_modules/.tmp/tsconfig.brand-<name>.tsbuildinfo",
    "paths": {
      // copy every entry from the base config: this object replaces it, it does not merge
      "@brand-components/*": [
        "./brands/<name>/components/*",
        "./brands/default/components/*",
      ],
    },
  },
}
```

**Done when** the project's type-check script passes, and making a brand's override require a prop the call site does not pass makes it fail.

## 7. Local brand selection

`brand switch` writes `VITE_BRAND` into `.env.development.local` when that file already defines it, otherwise into `.env.development`. Prefer `.env.development.local` (gitignored by Vite's default template) so switching brands leaves the working tree clean: create it with `VITE_BRAND=default` before the first switch.

A `VITE_BRAND` set in the shell overrides every env file and makes `switch` look ineffective; clear it when the active brand does not follow `switch`.

**Done when** `brand switch <name>` reports the file it wrote and `git status` shows no env-file change.

## 8. Production builds and deployment

`vite build` runs in production mode and does not read `.env.development*`, so a plain build uses `defaultBrand` unless `VITE_BRAND` is set in the environment. If that brand has no directory, the build stops with an error that lists the available brands. For several brands use `<pkg-manager> brand build <a> <b>` (or `brand build --all`), which writes `dist/<brand>/` per brand; `--mode <mode>` selects Vite's mode. In CI, run `<pkg-manager> brand check` first: it exits with 1 when a brand's config is broken or an `extends` target is missing. To look at one of them locally, run `vite preview --outDir dist/<brand>`; preview serves the built files and ignores the brand setting.

Report to the human every deployment file that assumes a single `dist/` (Dockerfile `COPY`, CI artifact paths, nginx roots); changing how sites are deployed is their call.

**Done when** each brand's build output contains that brand's distinguishing content (for example its title in `index.html`), and assets from the project's `public/` are present in every output.
