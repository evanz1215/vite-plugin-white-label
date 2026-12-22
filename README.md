# vite-plugin-white-label

English | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md)

A framework-agnostic (Vue / React) white-label / multi-brand system for Vite, built on a **shadow directory composed with hard links**:

- 🏷️ **Brand switching** — one environment variable decides the active brand, zero changes to business code
- 🧬 **Brand inheritance (`extends`)** — a client brand only needs to ship the files that differ; everything else falls back to the base brand. Inheritance can be several levels deep (`premium` → `client-a` → `base`)
- ⚡ **Instant HMR** — editing files under `brands/` hot-reloads immediately, with automatic relinking when editors break hard links via atomic writes
- 📦 **Batch multi-brand build** — one command outputs every brand as its own fully deployable site
- 🔧 **CLI management tool** — interactive switching, creation, and isolation of brands

> Requirements: Node >= 24, Vite >= 6. Zero dependencies except `json5`.

## Install

```bash
npm install -D vite-plugin-white-label
# or
pnpm add -D vite-plugin-white-label
```

## Quick start

### 1. Configure vite.config.ts

```ts
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({
  // brand options go in whiteLabel({ ... }), see "Options" below
  plugins: [vue(), whiteLabel()],
});
```

For React projects, just swap the framework plugin — everything else stays the same:

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({ plugins: [react(), whiteLabel()] });
```

### 2. Add a CLI script to package.json

```json
{
  "scripts": {
    "dev": "vite",
    "brand": "vite-brand"
  }
}
```

All brand operations go through this script:

```bash
pnpm brand switch            # pnpm / yarn: pass args directly
npm run brand -- switch      # npm: remember the -- to pass args
```

### 3. Create the brand directories

```
brands/
├── base/                     # base brand (complete)
│   ├── config.jsonc          # { "title": "Base App" }
│   ├── components/
│   │   ├── Banner.vue
│   │   └── Footer.vue
│   └── assets/
└── client-a/                 # client brand (only the diff files)
    ├── config.jsonc          # { "title": "Client A", "extends": "base" }
    └── components/
        └── Banner.vue        # overrides base's Banner; Footer falls back to base
```

### 4. Reference the brand from business code via the alias

```vue
<script setup lang="ts">
// always import @brand, no need to know which brand is active
import Banner from "@brand-components/Banner.vue";
import Footer from "@brand-components/Footer.vue";
</script>
```

Same for React (brand files use `.tsx` / `.jsx`):

```tsx
import Banner from "@brand-components/Banner";
import Footer from "@brand-components/Footer";
```

### 5. Switch brand and start

```bash
pnpm brand switch client-a   # rewrites VITE_BRAND in .env.development
pnpm dev                     # starts with the client-a brand
```

## CLI commands

Examples below use `pnpm brand <command>`; npm users should use `npm run brand -- <command>`.

### `list` — list brands

```bash
pnpm brand list          # ● marks the active brand
pnpm brand list --json   # [{ "name", "extends", "chain", "title", "active", "error" }, ...]
```

`--json` is meant for scripts, for example to build a CI matrix with one job per brand.

### `check` — validate every brand

```bash
pnpm brand check
```

Reads every brand and reports all problems at once:

- **Errors** (exit code 1): `config.jsonc` that does not parse or is not an object, a non-string `title` or `extends`, `extends` pointing at a missing brand or at the brand itself, `extends` that loops back (`a` → `b` → `a`) or is more than 10 levels deep, and an active brand (`VITE_BRAND` in the env file) that does not exist.
- **Warnings** (exit code 0): a brand with both `config.jsonc` and `config.json`, and a directory whose name is not a valid brand name, so the plugin ignores it.

Run it in CI before `build` to stop on a broken brand before any build starts.

### `switch` — switch brand

```bash
pnpm brand switch            # interactive menu (current brand is marked and unselectable)
pnpm brand switch client-a   # switch directly
```

Rewrites `VITE_BRAND` in the env file (default `.env.development`); other variables are left untouched. If `.env.development.local` already defines `VITE_BRAND`, that file is rewritten instead — Vite gives it precedence, so writing `.env.development` would have no effect. Passing `--env-file` always wins.

### `dev` — several brands side by side

```bash
pnpm brand dev client-a client-b   # one dev server per brand
pnpm brand dev --all               # every brand
pnpm brand dev --all --port 4000   # ports 4000, 4001, ...
```

Starts one dev server per brand, all at the same time, so you can compare brands in browser tabs next to each other. The env file is not read for the brand and not changed: each server is given its brand directly, and `vite-brand switch` does not affect them.

- **Ports.** The first brand gets `--port` (default `5173`), each next brand the next port. This takes the place of `server.port` in your Vite config. When a port is in use, Vite moves on to the next free one. The addresses are listed once every server is up.
- **Output.** Every line is prefixed with its brand, for example `[client-a]`.
- **Stopping.** Ctrl+C stops all of them. When one server stops on its own, for example on a config error, the others are stopped too and the command exits with an error that names it.
- **Hot updates** work as usual. A change to a file that several brands inherit updates each of them.
- **Dependency cache.** With more than one brand, each server keeps Vite's pre-bundled dependencies in its own directory, `<cacheDir>/<brand>` (by default `node_modules/.vite/<brand>`). Servers that share one directory replace each other's files while starting. The first start of a brand pre-bundles its dependencies once.
- Each server is a separate process with its own memory.
- With the Tailwind v3 `tailwind` option, start one brand at a time (`vite-brand dev client-a`): the preset file is shared by every brand, so starting several stops with an error.

For a single brand, `vite-brand dev client-a` behaves like `vite` with that brand, without touching the env file.

### `create` — create a new brand

```bash
pnpm brand create                        # interactive: enter name, choose source
pnpm brand create client-b --from base   # inheritance mode: only creates config.jsonc, add diff files later
pnpm brand create client-b -f base -i    # isolate mode: fully copies the source (no extends set)
pnpm brand create client-b -f base -t "Client B"  # page title for config.jsonc (default: the brand name)
```

Inheritance mode (default) creates a "thin brand" — just a `config.jsonc` marking `extends`; add whichever files you need to override afterward.

The source brand can have an `extends` of its own (`-f client-a` where `client-a` extends `base`): the new brand extends `client-a`, which extends `base`, and gets the files of both.

**Per-brand type checking**: `tsc` / `vue-tsc` do not go through Vite, so they cannot see the composed shadow directory. If your tsconfig `paths` point the `@brand` aliases straight at one brand's directory (e.g. `"@brand-components/*": ["./brands/base/components/*"]`), type checking only ever sees that brand. In that case `create` also generates `tsconfig.brand-<name>.json`, which reproduces `extends` with `paths` fallbacks:

```jsonc
{
  "extends": "./tsconfig.app.json",
  "compilerOptions": {
    "paths": {
      "@brand-components/*": [
        "./brands/client-b/components/*", // the brand's own overrides win
        "./brands/base/components/*", // otherwise fall back to the source brand,
        // then to each brand the source inherits from
      ],
    },
  },
}
```

If the root `tsconfig.json` uses `references`, the new file is added to it automatically (so `tsc -b` / `vue-tsc -b` checks every brand); a root tsconfig containing comments is left untouched and the CLI tells you to add it yourself. Nothing is generated when the project has no tsconfig, when `paths` point at `runtimeDir`, or when the file already exists.

The tsconfig is resolved the way TypeScript resolves it, so `paths` inherited through `extends` are detected too: a shared `tsconfig.base.json`, a config shipped by a package, an `extends` array, and `${configDir}`. It does not need `typescript` installed, and works with every TypeScript version, TypeScript 7 included. If the tsconfig cannot be read or does not parse, the step is skipped.

### `isolate` — detach an inherited brand

```bash
pnpm brand isolate           # interactive menu (lists only brands with extends)
pnpm brand isolate client-a
```

Physically copies in the files that weren't already overridden from every brand it inherits from, nearest brand first, `public/` included. The `config.jsonc` values it inherited (the title, your own keys) are written into its own `config.jsonc`, and the `extends` setting is removed, making the brand fully self-contained. When the brand's `config.jsonc` sets `"public": "replace"`, the inherited `public/` directories were never used and are not copied. The CLI cannot read your vite config, so a project-wide `public: "replace"` set there is not taken into account.

### `build` — batch multi-brand build

```bash
pnpm brand build base client-a     # space-separated
pnpm brand build base,client-a     # comma-separated also works
pnpm brand build --all             # every brand
pnpm brand build --all --mode staging  # Vite's mode: reads .env.staging
pnpm brand build --all --concurrency auto  # several brands at the same time
```

Each brand outputs a complete site to `dist/<brand>/`, ready to deploy as-is as each client's site root. Brands are built one after another by default.

`--concurrency <n>` builds up to `n` brands at the same time, each in its own process; `auto` uses the number of brands or CPU cores, whichever is smaller. The result is the same as building them one by one:

- Each brand's output is printed as one block when that brand finishes, so the blocks never mix.
- When a brand fails, the brands already running finish, no further brand starts, and the command exits with an error that names the failed brands.
- Every process loads Vite and your config on its own, which takes about as long as building a small app. Expect little gain for small projects and more as the build itself gets heavier. Each process also uses its own memory, which matters on small CI runners.
- With the Tailwind v3 `tailwind` option, a parallel build stops with an error: the preset file is shared by every brand. Use the default there.

A single brand can also be built without the CLI, using the environment variable directly:

```bash
VITE_BRAND=client-a vite build               # macOS / Linux
$env:VITE_BRAND = "client-a"; pnpm vite build  # Windows PowerShell
```

> Note: production mode does not read `.env.development`, so when running bare `vite build` the brand must be given via the environment variable — omitting it falls back to `defaultBrand` (`default` unless set). If that brand directory doesn't exist, the build stops with an error that lists the available brands. Also, the positional argument of `vite build <name>` is Vite's "project root", not the brand name — the brand name can only be passed to `vite-brand build`.

To look at a built brand, point `vite preview` at its output directory:

```bash
vite preview --outDir dist/client-a
```

`vite preview` serves what was built and nothing else: it does not read the brand setting, and `vite-brand switch` does not change what it shows. The plugin does nothing during preview, so the runtime directory of a dev server running at the same time is left alone.

Separate `vite build` processes can also build different brands at the same time without the CLI, for example as a CI matrix or parallel tasks in a task runner:

```bash
VITE_BRAND=client-a vite build --outDir dist/client-a --bypass-lock &
VITE_BRAND=client-b vite build --outDir dist/client-b --bypass-lock &
wait
```

Recent Vite 8 releases (8.4 does, 8.1 does not) refuse a second `vite build` in the same project unless `--bypass-lock` is passed. Leave the flag out on versions without the lock (Vite 6, 7 and early 8). With the Tailwind v3 `tailwind` option the preset file is shared by every brand, so those builds must still run one at a time.

> A bare `vite build` writes to `dist/` and empties it first, which also removes the `dist/<brand>/` directories written by `vite-brand build`. If you use both, give one of them another `--outDir`.

### `migrate` — update a project from an earlier version

```bash
pnpm brand migrate --dry-run   # show what would change
pnpm brand migrate
```

Rewrites paths that point into the old single runtime directory to the `@brand` alias, deletes the old runtime directories and lists what is left to change by hand. See [Migrating to per-brand runtime directories](#migrating-to-per-brand-runtime-directories).

### Common options

| Option            | Default            | Description                                                        |
| ----------------- | ------------------ | ------------------------------------------------------------------ |
| `--dir`           | `./brands`         | brands directory                                                   |
| `--env-file`      | `.env.development` | brand env file                                                     |
| `--env-key`       | `VITE_BRAND`       | env variable name holding the brand                                |
| `--out-dir`, `-o` | `dist`             | output root for `build`                                            |
| `--config`, `-c`  | auto-detected      | vite config path used by `dev` and `build`                         |
| `--all`, `-a`     |                    | `dev` / `build` every brand                                        |
| `--mode`, `-m`    | Vite's default     | Vite mode used by `dev` (`development`) and `build` (`production`) |
| `--port`, `-p`    | `5173`             | `dev`: port of the first brand; each next brand gets the next one  |
| `--concurrency`   | `1`                | `build`: brands built at the same time, a number or `auto`         |
| `--json`          |                    | `list` prints JSON                                                 |

## Options (`whiteLabel()` argument)

```ts
export default defineConfig({
  plugins: [
    vue(),
    whiteLabel({
      brandsDir: "./brands", // brands directory
      runtimeDir: "./.runtime", // composed directories, one per brand (add to .gitignore)
      envKey: "VITE_BRAND", // env variable name that holds the active brand
      defaultBrand: "default", // fallback brand when the env variable isn't set
      ignore: [".DS_Store", "/public/"], // excluded from the shadow: file names or path fragments; a leading / means the brand's top level only
      public: "merge", // which public layers brands use (see "public directory" below)
      publicExclude: [], // public files left out of every brand
      tailwind: false, // Tailwind v3 preset sync (not needed for v4, see below)
      aliases: {
        // project-specific aliases (optional)
        "@stores": "./src/stores",
      },
      defineDev: true, // inject the global DEV constant (see "DEV constant" below)
    }),
  ],
});
```

All fields are optional; the above shows the defaults.

Relative paths are resolved against Vite's `root`, and the brand variable is read from the env files in Vite's `envDir` for the current `mode` — the same places Vite itself uses. Running `vite --root packages/app` from a monorepo root, or setting a custom `envDir`, therefore works without extra configuration.

### Built-in aliases

| Alias               | Points to                                 |
| ------------------- | ----------------------------------------- |
| `@brand`            | `<runtimeDir>/<brand>/brand`              |
| `@brand-components` | `<runtimeDir>/<brand>/brand/components`   |
| `@brand-router`     | `<runtimeDir>/<brand>/brand/extra-router` |
| `@brand-assets`     | `<runtimeDir>/<brand>/brand/assets`       |

### config.jsonc

Each brand directory has a `config.jsonc` (or `config.json`, comments supported):

```jsonc
{
  "title": "Client A", // replaces the =VITE_TITLE= placeholder in index.html
  "extends": "base", // name of the inherited brand (optional)
}
```

Usage in index.html:

```html
<title>=VITE_TITLE=</title>
```

Vite's own placeholder syntax `%VITE_TITLE%` is replaced the same way. A brand without a `title` uses the title of its `extends` brand.

#### Several levels of `extends`

The brand named in `extends` can extend another brand in turn:

```
brands/base/      config.jsonc  { "title": "Shop" }
brands/client-a/  config.jsonc  { "extends": "base" }
brands/premium/   config.jsonc  { "extends": "client-a" }
```

`premium` is then built from `premium`, `client-a` and `base`, in that order: for each file, the nearest brand that has it wins. The same order applies to everything else that is inherited: `public/` files, the `title`, the values in `virtual:white-label`, and the Tailwind v3 preset. Hot updates follow the whole chain, so editing a file in `base` updates `premium` unless a nearer brand overrides that file.

A chain can be at most 10 levels deep and must not loop back to a brand already in it; the plugin stops with an error that lists the chain, and `vite-brand check` reports the same.

### Reading the brand in code (`virtual:white-label`)

Import `virtual:white-label` to read the brand the plugin is using and its merged `config.jsonc`:

```ts
import brand from "virtual:white-label";

brand.name; // "client-a"
brand.extends; // "base", or null
brand.chain; // ["client-a", "base"]: the brand, then every brand it inherits from, nearest first
brand.title; // the title, inherited from the nearest brand that sets one when unset, or null
brand.config; // config.jsonc merged with the extended brand's config.jsonc
```

- `brand.name` is always the brand the plugin resolved, also when it came from `defaultBrand` or from a custom `envKey`. `import.meta.env.VITE_BRAND` is `undefined` in those cases.
- `brand.config` holds every key of `config.jsonc`, so a brand can keep its own values there (a support phone number, feature flags, ...). The keys of the brands it inherits from come first, the farthest brand first, and the brand's own keys replace them. The merge is shallow: a nested object is replaced whole, the same way a brand file replaces the inherited file. `extends` itself is not part of `config`.
- The values are bundled into the client code, so anyone can read them. Never put secrets in `config.jsonc`.
- On the dev server, editing a `config.jsonc` reloads the page with the new values. In a build the module is a few constants.

For types, add `vite-plugin-white-label/client` to `compilerOptions.types` in your tsconfig. It types `virtual:white-label` and the `DEV` constant:

```jsonc
{
  "compilerOptions": {
    "types": ["vite/client", "vite-plugin-white-label/client"],
  },
}
```

Declare the keys of your own config by augmenting `WhiteLabelBrandConfig` in a `.d.ts` file:

```ts
declare module "virtual:white-label" {
  interface WhiteLabelBrandConfig {
    supportPhone?: string;
    features?: { chat: boolean };
  }
}
```

### public directory

Like the other brand files, `public/` is merged file by file. Vite's `publicDir` points at a composed directory, `.runtime/<brand>/public`, built from these layers, highest priority first:

1. the brand's `brands/<brand>/public`
2. the `public` of each brand it inherits from, nearest first
3. the project's own public directory (your vite config's `publicDir`, or Vite's default `<root>/public`)

A file the brand has wins; a file it lacks comes from the next layer down. For example, with `public/a.png` and `public/b.png` in the project and `brands/client-a/public/b.png` and `c.png` in the brand, `client-a` serves `a.png` from the project and `b.png` and `c.png` from the brand. Shared files (robots.txt, the default favicon) can stay in the project's `public/`; a brand only adds the files it changes. Adding, editing or deleting files in any layer during dev takes effect without a restart, and a build copies the merged result into `dist/`.

To change which layers a brand uses, set `public` (and optionally `publicExclude`) in the plugin options for every brand, and override them in a brand's `config.jsonc`:

```ts
whiteLabel({
  public: "merge", // default for every brand
  publicExclude: [], // globs relative to the public directory, e.g. "a.png", "legacy/**"
});
```

```jsonc
// brands/client-a/config.jsonc
{
  "extends": "base",
  "public": "brand", // overrides the plugin's public for this brand
  "publicExclude": ["a.png"], // added to the plugin's publicExclude
}
```

| `public`  | Layers used                        |
| --------- | ---------------------------------- |
| `merge`   | brand → inherited brands → project |
| `brand`   | brand → inherited brands           |
| `replace` | the brand's own `public` only      |

A file that would be merged in but that the brand must not serve cannot be deleted by the brand; list it in `publicExclude` instead. A brand's `public` and `publicExclude` are not inherited by the brands that extend it, and they are not part of `config` in `virtual:white-label`. Setting `publicDir: false` in your vite config removes only the project layer. The composed directory sits next to the brand's files, in `<runtimeDir>/<brand>/public`; the ownership marker is one level up, so it is never copied into `dist/`.

### Tailwind branding

#### v4 (CSS-first) — no options needed

v4's theme configuration is just a CSS file, so the shadow directory and inheritance mechanism cover it directly with zero setup. Each brand ships a token file:

```css
/* brands/base/tailwind.css */
@theme {
  --color-brand: #2563eb;
}
```

(The `@theme` here is Tailwind v4's own CSS at-rule, unrelated to this plugin's brand concept — it's parsed by Tailwind.)

The root CSS refers to the active brand through the `@brand` alias:

```css
/* src/style.css */
@import "tailwindcss" source(none);
@import "@brand/tailwind.css";

/* scan the app and the active brand only */
@source "../src";
@source "@brand";
```

`source(none)` turns off Tailwind's automatic source detection, which would scan every brand under `brands/` and put all their classes into each brand's CSS. `@source "@brand"` scans just the active brand, and new classes in brand files still hot-reload.

Tailwind resolves `@source` itself and knows nothing about Vite aliases, so the plugin replaces the alias with the real path before Tailwind reads the CSS. This works for `@brand`, `@brand-components`, `@brand-router`, `@brand-assets` and the aliases you pass in `aliases`, with or without a subpath (`@source "@brand/views"`), wherever `whiteLabel()` sits in `plugins`. `@import` needs no help: Tailwind's Vite plugin already resolves it through Vite's aliases.

A client brand that wants different colors just ships its own `tailwind.css` to override; if it doesn't, it automatically falls back to the `extends` brand's file. Editing tokens is hot-reloaded the same way. Note: the base brand must have this file (the import target must exist).

#### v3 (JS config) — `tailwind` option

Enable this when each brand ships its own `tailwind.config.ts`:

```ts
whiteLabel({ tailwind: true });
// or customize the output path: { tailwind: { presetPath: "./.brand-env/tailwind.preset.ts" } }
```

Once the shadow is built, the plugin copies the active brand's `tailwind.config.ts` to `presetPath`. A brand without one gets the file of the nearest brand it inherits from that has one, and an empty preset is written when none has one. Reference it from the root `tailwind.config.ts`:

```ts
import brandPreset from "./.brand-env/tailwind.preset";

export default {
  presets: [brandPreset],
  // ...
};
```

### UnoCSS branding

UnoCSS works without any plugin option. Add `UnoCSS()` next to `whiteLabel()`:

```ts
import UnoCSS from "unocss/vite";

export default defineConfig({
  plugins: [vue(), UnoCSS(), whiteLabel()],
});
```

Keep the brand values in each brand's CSS as variables, and name them once in `uno.config.ts`:

```ts
// uno.config.ts: one config for every brand
import { defineConfig, presetWind4 } from "unocss";

export default defineConfig({
  presets: [presetWind4()],
  theme: {
    colors: { brand: { DEFAULT: "var(--brand)", ink: "var(--brand-ink)" } },
    font: { display: "var(--brand-font-display)" },
    radius: { card: "var(--brand-radius-card)" },
  },
});
```

```css
/* brands/base/theme.css */
:root {
  --brand: #2563eb;
  --brand-ink: #ffffff;
  --brand-font-display: ui-sans-serif, system-ui, sans-serif;
  --brand-radius-card: 0.5rem;
}
```

```ts
// src/main.ts
import "@brand/theme.css";
import "virtual:uno.css";
```

- UnoCSS reads `uno.config.ts` once, outside Vite's aliases, so the config cannot import from `@brand`. Keeping it the same for every brand means a brand switch never needs a config reload.
- No content globs are needed. UnoCSS takes class names from the modules Vite transforms, which are `src/` and the active brand's files in the runtime directory, so other brands' classes never reach the CSS.
- A brand that wants other values ships its own `theme.css`; without one it gets the `extends` brand's file. The base brand must have it.
- Start Vite from the project folder (or the folder holding `uno.config.ts`). UnoCSS looks for its config in the current directory and the Vite root.

### DEV constant

The plugin injects a global constant `DEV` (`mode === "development"`) that can be used directly in business code. TypeScript projects get its type from `vite-plugin-white-label/client` (see above), or can declare it themselves in `env.d.ts`:

```ts
declare const DEV: boolean;
```

Use one or the other: declaring it in both places is a duplicate declaration error.

`DEV` is a common name, and the injected value replaces a `define.DEV` of your own. If the project already defines `DEV`, turn the injection off with `whiteLabel({ defineDev: false })`.

A build replaces `DEV` with `false`, so code behind it is removed by the minifier. A static `import` at the top of a file is kept regardless: to leave a dev-only module out of production bundles, import it dynamically behind `DEV`:

```ts
// stripped from builds: DEV is false there, so the import is never reached
const DebugPanel = DEV ? lazy(() => import("./DebugPanel")) : null;
```

## Monorepos (pnpm workspaces)

Every path is resolved against each app's own Vite `root`, so in a workspace each app keeps its own `.runtime/` and env file and can have a different active brand. Two layouts work.

**Each app has its own `brands/`**: nothing to configure. Run the CLI from the app's directory, which package scripts do for you: `pnpm --filter web brand switch client-a`. Run from the workspace root, it looks for `./brands` there and reports that no brands were found.

**Apps share one brands package** (e.g. `packages/brands`):

```ts
// apps/web/vite.config.ts
whiteLabel({ brandsDir: "../../packages/brands" });
```

```jsonc
// apps/web/package.json
"scripts": { "brand": "vite-brand --dir ../../packages/brands" }
```

- Give the brands package its own dependencies for what the brand files import, e.g. `vue` and `vue-router` as `peerDependencies` plus `devDependencies`. The build doesn't need them, because the hard links live under each app's `.runtime/` and imports resolve from the app. `tsc` / `vue-tsc` check the files where they are, though, and pnpm's strict layout hides the app's `node_modules` from them (`Cannot find module 'vue-router'`).
- Point the tsconfig `paths` at the shared directory (`"@brand/*": ["../../packages/brands/base/*"]`). `create` writes `tsconfig.brand-<name>.json` only into the app it ran in; another app that type-checks the new brand needs its own copy.
- The Tailwind v4 setup is unchanged: `@source "@brand"` resolves to the app's own runtime directory.
- The brands package and the apps must be on the same partition for hard links, which holds inside one repository.

Different apps can build in parallel, and so can brands of the same app, as separate `vite build` tasks in a task runner (Turborepo, Nx, `pnpm -r --parallel`): each brand has its own runtime directory. See the notes under [`build`](#build--batch-multi-brand-build).

## Nuxt

Add the module. It registers the plugin and does the Nuxt-specific wiring for you:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["vite-plugin-white-label/nuxt"],
  // Optional: the same options as whiteLabel()
  whiteLabel: { defaultBrand: "base" },
});
```

```jsonc
// package.json
"scripts": { "brand": "vite-brand --env-file .env" }
```

What the module does:

- **Paths from the project root.** `brands/` and `.runtime/` sit in the project root, as in a plain Vite app, not in Nuxt 4's Vite root `app/`. Relative paths in the options (`brandsDir`, `runtimeDir`, `aliases`, the Tailwind v3 preset) resolve against the project root too. Add `.runtime/` to `.gitignore`.
- **Aliases and types.** The `@brand` aliases and the `vite-plugin-white-label/client` types go into the tsconfig Nuxt generates. The `whiteLabel` key in `nuxt.config.ts` is typed.
- **Brand `public/`.** Nuxt serves `public/` through Nitro, not Vite. The module hands Nitro the merged directory in place of the project's `public/`, so `nuxt dev`, `nuxt build` and `nuxt generate` all serve the same files, and the `public` and `publicExclude` options work as described under [public directory](#public-directory).
- **Auto-imports** (`ref`, `useHead`, your composables) work inside brand files.

How it differs from a plain Vite app:

- **Switching brands.** Keep `VITE_BRAND` in `.env`: Nuxt loads it into `process.env` before the config, and restarts when it changes. The `--env-file .env` in the script above makes `vite-brand switch` write there. The module takes the brand from `process.env`, falling back to `defaultBrand`.
- **Building and dev.** `vite-brand build` and `vite-brand dev` run plain Vite and do not work with Nuxt. Build one brand at a time with `VITE_BRAND=client-a nuxt build`.
- **Page title.** Nuxt has no `index.html`, so `%VITE_TITLE%` does nothing. Use `useHead({ title: brand.title })` with `virtual:white-label`.
- **Type checking.** The aliases point at the runtime directory, so `nuxt typecheck` checks the active brand only. `create` does not write `tsconfig.brand-<name>.json` for Nuxt projects.

Tested with Nuxt 4.7.1 (Vite 8): brand files and `extends` fallbacks, `virtual:white-label`, `DEV`, auto-imports in brand files, server-side rendering, hot updates, brand `public/` in dev and in the build output, switching brands through `.env`, `nuxt build` and `nuxt typecheck`. Nuxt 3 is untested. [`examples/nuxt`](./examples/nuxt) is a working project with three chained brands; CI builds and serves each of them and checks hot updates in `nuxt dev`.

Without the module, `whiteLabel()` can still be added to `vite.plugins` by hand. Its paths then resolve against `app/`, the aliases and types have to be declared in `nuxt.config.ts`, and brand `public/` files are missing from `nuxt build`.

## How it works

On startup, the files under `brands/<brand>` are **hard-linked** into `<runtimeDir>/<brand>/brand`; if the brand sets `extends`, files from the inherited brand are linked in only where the current brand hasn't overridden them. The `@brand` family of aliases point at this composed directory, so business code stays unaware of which brand is currently active.

In dev mode, Vite's `server.watcher` maintains the links and drives HMR: the module graph holds runtime paths, so once a link update for a file under `brands/` is finished, the plugin maps it to the corresponding runtime module and triggers a reload (framework-agnostic — works uniformly for `.vue`/`.tsx`/CSS). Editors that save via atomic writes (write to a temp file, then rename — e.g. JetBrains' safe write) swap out the inode, breaking the hard link; the plugin detects the inode change and relinks automatically. `vite build --watch` works the same way: a change in `brands/` or the project's `public/` updates the runtime directory and triggers a rebuild.

| Event                       | Behavior                                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| File added in a brand       | Linked into runtime (overrides any file linked from `extends`)                                     |
| File removed from a brand   | Runtime file removed; if `extends` has a file of the same name, falls back to linking that         |
| File added in `extends`     | Linked in only if the brand has no file of the same name                                           |
| File removed from `extends` | Unlinked only if the brand has no file of the same name                                            |
| File content changed        | Same inode takes effect naturally; an inode swap from an atomic write triggers automatic relinking |

## Limitations

- `brands/` and `runtimeDir` must be on the **same filesystem partition** (a hard-link constraint); across partitions it automatically falls back to copying, but in that mode content changes are not automatically synced.
- `extends` can be at most 10 levels deep.
- A generated `tsconfig.brand-<name>.json` lists the brands the new brand inherited from when it was created. When a brand further up later changes its `extends`, update the `paths` in that file by hand.
- Inheritance works file by file: a brand's file replaces the `extends` brand's file at the same path entirely. File contents are never merged, so a brand that overrides a JSON or CSS file has to carry everything it needs from it.
- `runtimeDir` (default `.runtime`) holds build artifacts, one directory per brand — add `.runtime/` to `.gitignore`. The directory of a brand that no longer exists is removed the next time the plugin starts.

## Migrating to per-brand runtime directories

Earlier versions composed the active brand into one directory, `.runtime/brand`, which every brand shared. Each brand now has its own:

|                           | before                                                  | now                                                                  |
| ------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------- |
| Brand files (`@brand`)    | `.runtime/brand`                                        | `.runtime/<brand>/brand`                                             |
| Vite's `publicDir`        | `.runtime/public/public`                                | `.runtime/<brand>/public`                                            |
| `runtimeDir` option       | the brand files' directory (default `./.runtime/brand`) | the directory holding every brand's directory (default `./.runtime`) |
| `publicRuntimeDir` option | the public directory's parent                           | removed                                                              |

A project that only uses the `@brand` aliases and the default options needs no change: the old `.runtime/brand` and `.runtime/public` are deleted the first time the plugin starts.

Otherwise:

1. Run `vite-brand migrate --dry-run`, then `vite-brand migrate`. It rewrites CSS `@import` / `@source` and JS imports that point into the old directory to `@brand` (`@source "../.runtime/brand"` becomes `@source "@brand"`), deletes the old runtime directories, and lists every other line that still mentions the old path. Pass `--runtime-dir <dir>` when your old `runtimeDir` was not `./.runtime/brand`.
2. In `vite.config`, remove `publicRuntimeDir`. Remove `runtimeDir` too, or point it one level up (`"./.runtime/brand"` becomes `"./.runtime"`).
3. Make `.gitignore` ignore the whole runtime directory (`.runtime/`).
4. In a Nuxt project, switch to the module as shown under [Nuxt](#nuxt): it replaces the plugin entry, the aliases and the `runtime` path in `nuxt.config.ts`. `brands/` and `.runtime/` then sit in the project root instead of `app/`.

What you will see if a step is missed:

- A CSS file that still points into the runtime directory by path stops the build with an error naming the file and the statement. Without that check, `@source` would fail silently and the brand's classes would be missing from the CSS.
- `publicRuntimeDir` in the options, or a `runtimeDir` that still points at the old brand directory, stops the plugin with an error that says what to change.

The module paths changed, so **the hashes in the output file names change once** even though the code is the same: browsers and CDNs fetch every asset again after the first deploy.

## Migrating from `defineBrandConfig`

`defineBrandConfig` has been removed. The plugin no longer wraps your Vite config: keep Vite's own `defineConfig`, add `whiteLabel()` to `plugins`, and move the options (formerly the first argument) into it.

```ts
// before
export default defineBrandConfig({ tailwind: true }, { plugins: [vue()] });

// after
export default defineConfig({
  plugins: [vue(), whiteLabel({ tailwind: true })],
});
```

## Upgrading to 0.1.0

This release closes several path-escape and data-loss defects (see [CHANGELOG.md](./CHANGELOG.md)). Three of those fixes are breaking:

- **`vite` peer dependency raised from `>=5` to `>=6`** — not a confirmed incompatibility, but the test suite could not verify Vite 5 (vitest 4 requires Vite's `./module-runner` export) so the declared range was narrowed to match what's actually tested.
- **Brand names must match `^[a-z0-9][a-z0-9-]*$`** — a brand directory using uppercase letters or underscores will now be rejected by the CLI and the plugin.
- **`vite-brand build --out-dir` is restricted**: every `<out-dir>/<brand>/` is emptied before the build, so a path outside the project root, the project root itself, and a path that overlaps `brands/`, `src/`, `app/` or `public/` are rejected.

## For AI agents

An agent adding this plugin to an existing project should follow [`docs/ai-integration.md`](./docs/ai-integration.md): the integration steps in order, each with a completion check. It is also shipped in the npm package at `node_modules/vite-plugin-white-label/docs/ai-integration.md`.

## Examples

Working Vue and React demos live under [`examples/`](./examples), plus [`examples/vue-unocss`](./examples/vue-unocss), the Vue demo styled with UnoCSS instead of Tailwind. All are the same small site with three brands that look nothing alike, and between them they use every feature above:

| Brand      | How it is built                                                                                                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base`     | The complete brand: a top-bar `Layout`, footer, logo, design tokens, `brand.json`, an empty `extra-router`                                                                                |
| `client-a` | `extends: "base"`: its own `Layout` (large hero, floating pill navigation), logo, tokens and `brand.json`, plus a `/promo` page through `extra-router`; the footer is inherited from base |
| `client-b` | Made with `vite-brand create client-b --from base --isolate`: a full copy with no `extends`, reworked into a dark sidebar layout with no footer, plus its own `public/favicon.svg`        |

Where each feature is used:

- `@brand-components` for the page layout and footer: `App` only renders `<Layout>`, so each brand decides the whole frame; `@brand-assets` for the logo, `@brand-router` for brand-only pages
- `@brand/brand.json` for each brand's name, support email and feature flags; a flag adds the `/pricing` page, another shows a debug panel
- Tailwind v4 `@theme` tokens in each brand's `tailwind.css`: colour, heading font and card corners (`bg-brand`, `font-display`, `rounded-card`, ...), so the shared pages change with the brand too. `vue-unocss` keeps the same tokens as CSS variables in each brand's `theme.css`, named once in `uno.config.ts`
- The `aliases` option (`@shared`), used from brand files too
- `DEV`: the debug panel is loaded only on the dev server and is left out of builds
- `virtual:white-label`: the debug panel shows the active brand and what it extends, typed through `vite-plugin-white-label/client` in `tsconfig.app.json`
- `config.jsonc` `title` for the tab title, and a brand `public/` for `client-b`'s favicon
- Per-brand type checking: `tsconfig.app.json` points the `@brand` paths at `base`, and the `tsconfig.brand-<name>.json` files from `vite-brand create` check the other brands, so `pnpm typecheck` covers all three

```bash
pnpm install && pnpm build                # the examples use the plugin built from this repo
cd examples/vue                           # or examples/react, examples/vue-unocss
pnpm brand switch base && pnpm dev        # writes VITE_BRAND to .env.development
pnpm brand switch client-a && pnpm dev    # see the brand change
pnpm brand build base client-a client-b   # one site per brand in dist/<brand>/
pnpm typecheck                            # type-check every brand
```

## License

[0BSD](./LICENSE) — free to use, modify, and distribute (including commercial and closed-source use), with no requirement to retain the license notice and no other conditions attached.
