# Changelog

## Unreleased

**Fixed**

- An empty brand variable (`VITE_BRAND=` in an env file, or an unset CI variable passed as an empty string) stops with an error that names the variable and how to fix it. Before, the error was only `Invalid brand name: `
- `"title": ""` in `config.jsonc` gives an empty page title. Before, the `%VITE_TITLE%` placeholder was left in the page

## 0.3.2

**Fixed**

- `vite-brand build --out-dir` no longer empties source directories. Every `<out-dir>/<brand>/` is emptied before the build, so `--out-dir brands` deleted the brand itself, and `--out-dir .` deleted a project directory with the same name as a brand. The project root and paths that overlap `brands/`, `src/`, `app/`, `public/`, `node_modules/` or `.git/` are now rejected
- `vite build --watch` rebuilds when a brand file, a `config.jsonc` or a `public/` file changes. Before, changes in `brands/` were not picked up at all
- Directories named `public` deeper inside a brand (`views/public/Home.vue`) are no longer left out of the brand's files. The default `ignore` is now `[".DS_Store", "/public/"]`: an item with a leading `/` matches only at the top level of the brand. A `"public/"` item in your own `ignore` still matches at any depth
- Symbolic links to files, in a brand or in `public/`, are followed instead of silently skipped. `create --isolate` and `isolate` copy the content a link points to
- A `title` that contains `$$` or `$&` is written to the page as is
- On case-insensitive file systems (Windows, macOS), a brand file that differs from an inherited one only in case (`logo.svg` and `Logo.svg`) always wins. Before, either one could end up in the build
- `vite-brand switch` updates every line that sets the brand variable, including `export VITE_BRAND=` and `VITE_BRAND =`. Before, only the first line was changed while Vite reads the last one
- One brand with an invalid config no longer blocks `vite-brand list`, `switch`, `create` and `isolate` for the other brands. `list` shows the error next to the brand, and `list --json` has it in the new `error` field

## 0.3.1

**Fixed**

- Nuxt: after editing a brand file in `nuxt dev`, the server-rendered page could keep showing the old content. Nuxt's SSR server runs with `server.hmr: false`, where Vite's `reloadModule` does nothing, not even dropping the cached module. The plugin now invalidates the module itself on such servers
- Nuxt: `nuxt typecheck` and `nuxt prepare` work on a clean checkout. They do not start Vite, so without an existing `.runtime/` the `@brand` imports could not be resolved. The module now composes the brand's files when it is installed

## 0.3.0

**Breaking**

- **Each brand has its own runtime directory.** Brand files are composed into `.runtime/<brand>/brand` (was `.runtime/brand`) and the public directory into `.runtime/<brand>/public`. Starting one brand no longer replaces another brand's files, so different brands can build at the same time as separate `vite build` processes, and a dev server keeps its files while another brand is built. What changes for a project:
  - `runtimeDir` now names the directory that holds every brand's directory (default `./.runtime`, was `./.runtime/brand`). A `runtimeDir` that still points at the old brand directory stops the plugin with an error
  - `publicRuntimeDir` is removed; passing it is an error
  - A CSS `@import` or `@source` that points into the runtime directory by path (`@source "../.runtime/brand"`) stops the build with an error naming the file. Use `@brand` instead; `vite-brand migrate` rewrites these
  - The old `.runtime/brand` and `.runtime/public` are deleted the first time the plugin starts, and so is the directory of any brand that no longer exists
  - The hashes in the output file names change once, because the module paths changed
  - Projects that only use the `@brand` aliases with default options need no change. See "Migrating to per-brand runtime directories" in the README
- A brand with its own `public/` no longer hides the project's `public/`: files the brand lacks now come from the project (and from the brands it inherits from). Set `"public": "replace"` in the brand's `config.jsonc`, or `public: "replace"` in the plugin options, to keep the old behaviour. Vite's `publicDir` now always points at the composed directory, `.runtime/<brand>/public`; the `publicDir` in your vite config becomes the project layer
- All CLI output (help, prompts, menus, results) and every error and warning the plugin and CLI raise are now in English; they were Chinese only. Scripts that match the old Chinese messages need updating

**Added**

- `extends` can be several levels deep: a brand may extend a brand that itself extends another (`premium` → `client-a` → `base`). For each file the nearest brand that has it wins, and the same order applies to `public/` files, the `title`, the values in `virtual:white-label` and the Tailwind v3 preset. Hot updates follow the whole chain. Before, only one level was resolved and the plugin warned about the rest. A chain can be at most 10 levels deep
- Nuxt module: `modules: ["vite-plugin-white-label/nuxt"]`, with the plugin's options under `whiteLabel`. It registers the plugin with paths resolved against the project root (so `brands/` and `.runtime/` sit there, not in Nuxt 4's `app/`), gives Nuxt the `@brand` aliases and the client types for its generated tsconfig, and hands Nitro the merged public directory in place of the project's `public/`. Brand `public/` files are now in the output of `nuxt build` and `nuxt generate`, which they were not when the plugin was added to `vite.plugins` by hand
- `vite-brand dev <brands..>` (or `--all`) starts one dev server per brand, all at the same time, without reading or changing the env file. `--port <n>` is the first brand's port (default 5173) and each next brand gets the next one. Every output line is prefixed with its brand, the addresses are listed once every server is up, and Ctrl+C stops them all. With more than one brand, each server keeps Vite's pre-bundled dependencies in `<cacheDir>/<brand>`: servers sharing one cache directory replace each other's files while starting (on Windows this fails with `EPERM`). With the Tailwind v3 `tailwind` option only one brand can be started at a time
- `vite-brand build --concurrency <n|auto>` builds several brands at the same time, each in its own process. The output of each brand is printed as one block; when a brand fails, running builds finish, no further brand starts, and the command names the failed brands. The default stays one brand at a time. With the Tailwind v3 `tailwind` option a parallel build stops with an error, because the preset file is shared by every brand
- `vite-brand migrate` updates a project written for the single runtime directory: it rewrites CSS `@import` / `@source` and JS imports that point into the old directory to the `@brand` alias, deletes the old runtime directories, and lists every other line that still mentions the old path. `--dry-run` only reports; `--runtime-dir` names an old `runtimeDir` other than `./.runtime/brand`
- Tailwind v4's `@source` accepts the plugin's aliases: write `@source "@brand";` instead of a relative path into the runtime directory (`@source "../.runtime/brand";`). Tailwind resolves `@source` itself and ignores Vite aliases, where an alias fails silently: the build succeeds and the brand's classes are simply missing. The plugin now replaces the alias with the real path before Tailwind reads the CSS, for `@brand`, `@brand-components`, `@brand-router`, `@brand-assets` and your own `aliases`, with or without a subpath, wherever `whiteLabel()` sits in `plugins`. `@import "@brand/tailwind.css";` already works without help.
- `public/` is merged file by file like the other brand files: the brand's `public`, then the `public` of each brand it inherits from, then the project's own public directory. Shared files can stay in the project's `public/`, and a brand only adds the files it changes. Changes in any layer apply in dev without a restart
- `public` (`"merge"`, `"brand"` or `"replace"`) and `publicExclude` (globs) choose which public files a brand gets. Set them in the plugin options for every brand and override them in a brand's `config.jsonc`.
- `vite-brand list`: lists the brands, the chain each inherits from and which one is active. `--json` prints them as JSON for scripts
- `vite-brand check`: validates every brand and reports all problems at once. Errors (exit code 1): `config.jsonc` that does not parse, a non-string `title` or `extends`, `extends` pointing at a missing brand or at itself, `extends` that loops back or is more than 10 levels deep, an active brand that does not exist. Warnings: both `config.jsonc` and `config.json`, directories whose names are not valid brand names
- `vite-brand build --all` builds every brand; `--mode <mode>` passes Vite's mode to each build
- A `config.jsonc` that does not parse now names its brand in the error (`Invalid config.jsonc in brand <name>: ...`), and a config that is not an object (an array, a number) is rejected
- `virtual:white-label` module: `import brand from "virtual:white-label"` gives the brand the plugin is using (`name`, `extends`, `chain`, `title`) and `config`, the brand's `config.jsonc` merged with the configs of the brands it inherits from (shallow, the brand's own keys win). `name` is right even when the brand came from `defaultBrand` or a custom `envKey`, where `import.meta.env.VITE_BRAND` is `undefined`. `chain` is the brand followed by every brand it inherits from, nearest first. Editing a `config.jsonc` on the dev server reloads the page with the new values
- `vite-plugin-white-label/client` types: add it to `compilerOptions.types` to type `virtual:white-label` and the `DEV` constant. Remove your own `declare const DEV: boolean` when you add it. Augment `WhiteLabelBrandConfig` to type your own config keys

**Changed**

- An `extends` that loops back (`a` → `b` → `a`, or a brand that extends itself) now stops the plugin with an error that lists the chain. Before, a brand extending itself only produced a warning
- `vite-brand create --from <brand>` always creates a thin brand that extends the source, also when the source has an `extends` of its own. Before, it copied the source's files and extended the source's parent, because only one level was resolved
- `vite-brand isolate`, and `create --isolate`, copy the files of every brand in the chain, and write the inherited `config.jsonc` values (the title, your own keys) into the brand's own `config.jsonc`. Before, an isolated brand lost the title and the keys it had inherited
- The generated `tsconfig.brand-<name>.json` lists every brand in the chain in its `paths`, nearest first
- `vite-brand build` builds a brand named more than once only once
- `vite-brand isolate` and `vite-brand create --isolate` also copy the inherited brands' `public/`, unless the brand sets `"public": "replace"`. `vite-brand create` no longer warns that `public/` is not inherited
- `vite-brand create` resolves the tsconfig (`extends` chains, package configs, `extends` arrays, `${configDir}`) itself instead of through TypeScript's API, so it works with any TypeScript version. `typescript` is no longer an optional peer dependency. The generated `tsconfig.brand-<name>.json` is unchanged: a test compares the resolved values with TypeScript's own for the same tsconfig files
- Built with tsdown instead of tsup. The published files keep their names and exports
- HMR filtering moved from `handleHotUpdate` to Vite's `hotUpdate` hook (Vite 6+), which also sees deletions. Vite's own handling of runtime-file deletions is suppressed, since the old server would otherwise ask the browser to refetch modules during a brand switch. When a brand file with no fallback is deleted and a loaded page uses it, the plugin triggers a full reload instead

**Fixed**

- Composing the same brand from two places at once (a dev server and a build of the same brand) could fail with `ENOENT: no such file or directory, rename`: each side, while removing leftover files, could delete the temp link the other was about to rename into place. The link is now made again when its temp file has disappeared
- With SSR, the server kept rendering the old version of a brand file once a browser had loaded the page: hot updates went through Vite's legacy `server.reloadModule`, which updates only one environment and picks the client when it has the module, and full reloads went to the browser only. Updates now use the Environment API and reach every environment, including ones a framework adds (Cloudflare's workerd, React Server Components' `rsc`). A full reload also clears each environment's module cache first, so it does not serve the replaced file from cache. Modules are also found when the project path goes through a symlink (macOS's `/var` is a link to `/private/var`); before, such projects got no hot updates for brand files
- Hot updates did not reach the browser when two Vite dev servers share the plugin, which is how Nuxt runs by default (one server for the client, one for SSR): the second server replaced the first one's handler, so brand file changes reached SSR only. Every open server now gets the updates, and each file event is handled once. Nuxt usage is documented in the README
- When linking the runtime directory failed, the error was reported while other files were still being linked, so a temp file could stay behind and a late rename could land after the next rebuild had started. The rebuild now waits for every file before it reports the first error
- The brand menus of `vite-brand switch` and `create` listed brands in the order the file system returned them, which on Linux (ext4) is not alphabetical and can differ between machines. Brands are now sorted by name
- Switching brands in dev (`vite-brand switch`, or editing a brand's `extends`) briefly broke the page: the browser could log `ERR_CONNECTION_RESET` or "Failed to reload /.runtime/brand/...", and pages loaded at that moment could fail. The runtime directory was emptied and relinked from scratch while the old dev server was still serving, so even files both brands share went missing for a moment. It is now synced in place. Files whose source is unchanged are left alone (same inode, no file event). Changed files are replaced in one step with a rename, so they never disappear. Only files the new brand lacks are deleted
- Deleting a brand file that has an `extends` fallback now switches the runtime file to the fallback in one step, instead of deleting it and linking again
- The Tailwind v3 preset is only rewritten when its content changes, so a brand switch no longer makes Tailwind reload its config for nothing
- `vite-brand create` failed after creating the brand when the project had TypeScript 7 installed (`ts?.getParsedCommandLineOfConfigFile is not a function`): TypeScript 7 no longer ships the JavaScript compiler API it used to read the tsconfig. It also failed when a `paths` entry in the tsconfig was not an array (`targets.map is not a function`); such entries are now skipped
- CommonJS consumers got ESM type declarations: `exports` had one `types` entry for both conditions, so `require("vite-plugin-white-label")` resolved to `index.d.ts`, which TypeScript reads as ESM in a `"type": "module"` package (TypeScript's "masquerading as ESM" problem). `require` now resolves to `index.d.cts`. `./package.json` is also exported, and the package is marked `"sideEffects": false`

## 0.2.1

**Fixed**

- `vite preview` stopped at startup with the "brand not found" error unless the production env named an existing brand. The plugin also ran during preview, where the missing-brand check added in 0.2.0 stopped it. When the brand did exist, it cleared and rebuilt the runtime directory (and the Tailwind v3 preset), replacing the files of a dev server running at the same time. The plugin is now inactive during `vite preview`, which only serves the already-built output

## 0.2.0

**Breaking**

- `defineBrandConfig` is removed. The package is now a regular Vite plugin: keep Vite's own `defineConfig` and add `whiteLabel(options)` to `plugins` (the options are what used to be `defineBrandConfig`'s first argument). See "Migrating from `defineBrandConfig`" in the README
- Node.js requirement raised from `>=20.12` to `>=24` (Node 20 is end-of-life; CI now tests Node 24 only, so the declared range matches what's tested). The build output also targets `node24`

**Added**

- `docs/ai-integration.md`: step-by-step integration procedure for AI agents, each step with a completion check; shipped in the npm package
- `vite-brand create` generates `tsconfig.brand-<name>.json` when the project's tsconfig `paths` point the `@brand` aliases at a brand directory, so each brand's overrides are type-checked (`paths` fallbacks mirror `extends`). The file is added to the root `tsconfig.json` `references` when that file is plain JSON. The tsconfig is resolved with TypeScript's own API, so `paths` inherited through `extends` are detected; `typescript` is a new optional peer dependency, and the step is skipped when it is not installed
- `vite-brand create --title/-t <title>` sets the new brand's page title (still the brand name by default). Interactive `create` (no name argument) now also asks for the title

**Changed**

- The plugin now stops with an error when the active brand's directory, or its `extends` brand's directory, does not exist. Before, it built an empty runtime directory, so the only sign was a list of unresolvable `.runtime/brand/...` imports; this happened with a bare `vite build` (production mode does not read `.env.development`, so the brand fell back to `default`). The error lists the available brands
- The plugin warns when an `extends` brand has an `extends` of its own, since inheritance is one level deep and the upper brand's files are not included

**Fixed**

- `vite-brand create <name> -f <source>` (inheritance mode) set `extends: <source>` even when the source brand itself extends another brand. Inheritance is one level deep, so the new brand silently lost the upper brand's files and its build failed. It now copies the source brand's own files and extends the source's parent instead, prints a notice, and the generated `tsconfig.brand-<name>.json` falls back to that parent
- The CLI's brand menus listed every directory under `brandsDir`, including `node_modules` when the brands directory is itself a workspace package. Only directories whose names are valid brand names are listed now
- An interactive CLI prompt with no more input (stdin closed, as in CI) repeated "invalid choice" forever. It now stops with an error that points to the command-line arguments
- A brand without a `title` left the `=VITE_TITLE=` / `%VITE_TITLE%` placeholder in `index.html` as is, even when its `extends` brand had a title. It now uses the `extends` brand's title, read on every request so dev-time edits show up
- Relative paths in the `aliases` option (`"@stores": "./src/stores"`, as the README shows) were handed to Vite unresolved, so Vite looked for them next to the importing file and the build failed. Values starting with `./` or `../` are now resolved against Vite's `root`; package names and absolute paths are passed through unchanged
- Relative `brandsDir` / `runtimeDir` / `tailwind.presetPath` and the brand env files were resolved from `process.cwd()` instead of Vite's `root` / `envDir`, so `vite --root packages/app` run from a monorepo root, or a project with a custom `envDir`, read the wrong env file and looked for brands in the wrong directory. They now follow Vite's resolved `root`, `envDir` and `mode` (including `--mode` and `mode` set in the config file)
- `vite-brand switch` always wrote `.env.development`, so the switch silently had no effect when `.env.development.local` (which Vite gives precedence) also defined the brand variable. Without `--env-file`, the CLI now rewrites `.env.development.local` when it defines the variable, and reports which file was written

## 0.1.1

**Fixed**

- `publicDir` was always overridden with `brands/<brand>/public`, even when that directory did not exist, so the project's own `public/` (or a `publicDir` set in the vite config) silently disappeared from both dev and build. The brand's `public` now takes over only when it exists as a directory; otherwise the user's setting (or Vite's default) is kept
- Clearing `runtimeDir` deleted the ownership marker first; if the clear was interrupted (overlapping dev-server restarts, transient `ENOTEMPTY`/`EPERM` on Windows), the leftover files without a marker made every later start fail with "refusing to delete". The marker is now kept while the rest is cleared, with retries on transient errors

## 0.1.0

**Breaking**

- `vite` peer dependency raised from `>=5` to `>=6` (Vite 5 could not be verified by the test suite; the declared range now matches what's tested)
- Brand names must match `^[a-z0-9][a-z0-9-]*$` — uppercase letters and underscores are now rejected by the CLI and `defineBrandConfig`
- `vite-brand build --out-dir` can no longer resolve outside the project root

**Fixed**

- Path escape: a brand name or `--out-dir` could resolve outside `brandsDir`/the project root, and `build`'s `emptyOutDir: true` would then wipe an arbitrary directory (e.g. `vite-brand build ../src`)
- `envKey` option was silently ignored unless it started with `VITE_`, because `loadEnv` was never given it as a prefix; `vite-brand build` also hardcoded `VITE_BRAND` regardless of `--env-key`
- `ignore` patterns were matched against absolute paths, so a project located under a path containing `public/` would have its entire brand silently filtered out of the shadow directory
- `vite-brand switch` rewrote the whole env file from a parsed key/value map, destroying comments, blank lines, key order, and truncating any unquoted value containing `#`
- Watcher events were not serialized, so an editor's atomic save (unlink+add in quick succession) could race with the shadow link maintenance
- Editing a brand's `config.jsonc` (title, `extends`) had no effect until the dev server was restarted
- Tailwind preset sync only watched the current brand's `tailwind.config.ts`, so changes to an inherited (`extends`) config were ignored, and the preset was read from the shadow directory — a source of races with the watcher
- `runtimeDir` was deleted unconditionally on every start; a misconfigured path (or a stray directory sharing that name) would be wiped without warning
- `config.jsonc` `title` was interpolated into `index.html` without HTML-escaping
- `shadowReady` had no rejection path, so a failed shadow build could leave the Tailwind plugin waiting forever

**Added**

- `defineDev` option to opt out of the injected `DEV` global constant
- `%VITE_TITLE%` accepted alongside the existing `=VITE_TITLE=` placeholder
- CLI warns when `isolate`/`create --isolate` overwrites a `config.jsonc` that contains comments (JSON.stringify cannot preserve them)
- `.github/workflows/ci.yml`: push/PR checks against Vite 6/7/8

## 0.0.13 and earlier

See git history.
