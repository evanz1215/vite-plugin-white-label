# vite-plugin-white-label

[English](./README.md) | 繁體中文 | [日本語](./README.ja.md)

Vite 白牌(white-label / multi-brand)系統,框架無關(Vue / React 皆可)。以 **hard link 合成的 shadow 目錄** 實現:

- 🏷️ **品牌切換** — 一個環境變數決定當前品牌,業務程式碼零改動
- 🧬 **品牌繼承(`extends`)** — 客戶品牌只放差異檔,其餘自動沿用基底品牌。繼承可以有好幾層(`premium` → `client-a` → `base`)
- ⚡ **即時 HMR** — 編輯 `brands/` 檔案即時熱更新,自動處理編輯器原子寫入造成的斷鏈
- 📦 **多品牌批次打包** — 一個指令把每個品牌各自輸出成可獨立部署的完整站點
- 🔧 **CLI 管理工具** — 互動式切換、建立、獨立化品牌

> 需求:Node >= 24、Vite >= 6。除 `json5` 外零依賴。

## 安裝

```bash
npm install -D vite-plugin-white-label
# 或
pnpm add -D vite-plugin-white-label
```

## 快速開始

### 1. 設定 vite.config.ts

```ts
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({
  // 品牌選項放在 whiteLabel({ ... }) 裡,見下方「選項」
  plugins: [vue(), whiteLabel()],
});
```

React 專案只是換掉框架 plugin,其餘完全相同:

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({ plugins: [react(), whiteLabel()] });
```

### 2. 在 package.json 加入 CLI script

```json
{
  "scripts": {
    "dev": "vite",
    "brand": "vite-brand"
  }
}
```

之後所有品牌操作都透過這個 script:

```bash
pnpm brand switch            # pnpm / yarn:參數直接接在後面
npm run brand -- switch      # npm:記得加 -- 才能傳參數
```

### 3. 建立品牌目錄

```
brands/
├── base/                     # 基底品牌(完整)
│   ├── config.jsonc          # { "title": "Base App" }
│   ├── components/
│   │   ├── Banner.vue
│   │   └── Footer.vue
│   └── assets/
└── client-a/                 # 客戶品牌(只放差異檔)
    ├── config.jsonc          # { "title": "Client A", "extends": "base" }
    └── components/
        └── Banner.vue        # 覆蓋 base 的 Banner,Footer 自動沿用 base
```

### 4. 業務程式碼透過 alias 引用品牌

```vue
<script setup lang="ts">
// 永遠 import @brand,不需要知道當前是哪個品牌
import Banner from "@brand-components/Banner.vue";
import Footer from "@brand-components/Footer.vue";
</script>
```

React 同理(品牌檔放 `.tsx` / `.jsx`):

```tsx
import Banner from "@brand-components/Banner";
import Footer from "@brand-components/Footer";
```

### 5. 切換品牌並啟動

```bash
pnpm brand switch client-a   # 改寫 .env.development 的 VITE_BRAND
pnpm dev                     # 以 client-a 品牌啟動
```

## CLI 指令

以下範例用 `pnpm brand <指令>`;npm 使用者請改成 `npm run brand -- <指令>`。

### `list` — 列出品牌

```bash
pnpm brand list          # ● 標出目前使用的品牌
pnpm brand list --json   # [{ "name", "extends", "chain", "title", "active", "error" }, ...]
```

`--json` 給腳本用,例如在 CI 產生每個品牌各一個 job 的建置矩陣。

### `check` — 檢查所有品牌

```bash
pnpm brand check
```

讀取每個品牌,一次列出所有問題:

- **錯誤**(exit code 1):`config.jsonc` 無法解析或不是物件、`title` / `extends` 不是字串、`extends` 指向不存在的品牌或自己、`extends` 繞回原處(`a` → `b` → `a`)或超過 10 層、目前使用的品牌(env 檔的 `VITE_BRAND`)不存在。
- **警告**(exit code 0):品牌同時有 `config.jsonc` 與 `config.json`、目錄名稱不是合法的品牌名稱,所以會被 plugin 略過。

建議在 CI 的 `build` 之前執行,品牌設定有錯時在建置開始前就停下來。

### `switch` — 切換品牌

```bash
pnpm brand switch            # 互動選單(當前品牌會標示且不可選)
pnpm brand switch client-a   # 直接切換
```

改寫 env 檔(預設 `.env.development`)的 `VITE_BRAND`,其他變數保留不動。若 `.env.development.local` 已定義 `VITE_BRAND`,則改寫該檔——Vite 讀取時它優先,寫 `.env.development` 不會生效。明確指定 `--env-file` 時一律以指定的為準。

### `dev` — 同時開多個品牌

```bash
pnpm brand dev client-a client-b   # 每個品牌一個 dev server
pnpm brand dev --all               # 所有品牌
pnpm brand dev --all --port 4000   # port 依序為 4000、4001⋯
```

每個品牌各啟動一個 dev server,全部同時開著,可以在瀏覽器分頁並排比較不同品牌。品牌不是從 env 檔讀的,env 檔也不會被改:每個 server 直接被指定品牌,`vite-brand switch` 不會影響它們。

- **Port。** 第一個品牌用 `--port`(預設 `5173`),之後每個品牌依序加 1。這會取代 Vite 設定檔裡的 `server.port`。port 被占用時,Vite 會往後找下一個可用的。所有 server 都啟動後會列出各自的網址。
- **輸出。** 每一行前面都標上品牌,例如 `[client-a]`。
- **停止。** Ctrl+C 會全部停止。某個 server 自己結束時(例如設定檔錯誤),其他的也會一起停止,指令以錯誤結束並指出是哪一個。
- **熱更新**照常運作。修改一個被多個品牌繼承的檔案,每個品牌都會更新。
- **相依套件快取。** 同時開一個以上的品牌時,每個 server 把 Vite 預先打包的相依套件放在自己的目錄 `<cacheDir>/<brand>`(預設 `node_modules/.vite/<brand>`)。共用同一個目錄的話,幾個 server 啟動時會互相換掉對方的檔案。每個品牌第一次啟動時會預先打包一次。
- 每個 server 是獨立的行程,各自占用記憶體。
- 使用 Tailwind v3 的 `tailwind` 選項時,請一次開一個品牌(`vite-brand dev client-a`):preset 檔是所有品牌共用的,同時開多個會直接報錯。

只開一個品牌時,`vite-brand dev client-a` 等同於用該品牌執行 `vite`,而且不會動到 env 檔。

### `create` — 建立新品牌

```bash
pnpm brand create                        # 互動輸入名稱、選擇來源
pnpm brand create client-b --from base   # 繼承模式:只建 config.jsonc,差異檔之後再加
pnpm brand create client-b -f base -i    # isolate 模式:完整複製來源(不設 extends)
pnpm brand create client-b -f base -t "Client B"  # 設定 config.jsonc 的頁面標題(預設為品牌名稱)
```

繼承模式(預設)建立的是「薄品牌」——只有一個 `config.jsonc` 標記 `extends`,之後把要覆蓋的檔案放進去即可。

來源品牌自己也可以有 `extends`(例如 `-f client-a`,而 `client-a` 繼承 `base`):新品牌繼承 `client-a`,`client-a` 再繼承 `base`,兩者的檔案新品牌都拿得到。

**各品牌的型別檢查**:`tsc` / `vue-tsc` 不經過 Vite,看不到 shadow 目錄的組合結果。如果專案 tsconfig 的 `paths` 把 `@brand` 系列 alias 直接指向某個品牌目錄(例如 `"@brand-components/*": ["./brands/base/components/*"]`),型別檢查就永遠只看那個品牌。這種情況下 `create` 會一併產生 `tsconfig.brand-<name>.json`,以 `paths` 的多重 fallback 重現 `extends`:

```jsonc
{
  "extends": "./tsconfig.app.json",
  "compilerOptions": {
    "paths": {
      "@brand-components/*": [
        "./brands/client-b/components/*", // 品牌自己的覆蓋檔優先
        "./brands/base/components/*", // 沒有才退回來源品牌,
        // 接著是來源所繼承的每個品牌
      ],
    },
  },
}
```

根 `tsconfig.json` 是 `references` 結構時會自動加入(`tsc -b` / `vue-tsc -b` 即逐一檢查每個品牌);若它帶有註解則不會改寫,CLI 會提示你手動加入。專案沒有 tsconfig、`paths` 指向 `runtimeDir`、或檔案已存在時,不產生任何東西。

tsconfig 依照 TypeScript 的規則解析,所以經由 `extends` 繼承來的 `paths` 一樣偵測得到:共用的 `tsconfig.base.json`、套件提供的設定、`extends` 陣列、`${configDir}` 都支援。不需要安裝 `typescript`,任何 TypeScript 版本(包含 TypeScript 7)都能用。tsconfig 讀不到或語法錯誤時略過這個步驟。

### `isolate` — 繼承品牌獨立化

```bash
pnpm brand isolate           # 互動選單(只列出有 extends 的品牌)
pnpm brand isolate client-a
```

把它繼承的每個品牌中未被覆蓋的檔案(包含 `public/`)實體複製進來,越近的品牌越優先。繼承來的 `config.jsonc` 值(標題、你自己的欄位)會寫進它自己的 `config.jsonc`,然後移除 `extends` 設定,讓品牌完全自包含。品牌的 `config.jsonc` 設了 `"public": "replace"` 時,本來就用不到繼承來的 `public/`,不會複製。CLI 讀不到 vite config,所以在那裡設定的全專案 `public: "replace"` 不會被考慮。

### `build` — 多品牌批次打包

```bash
pnpm brand build base client-a     # 空白分隔
pnpm brand build base,client-a     # 逗號分隔亦可
pnpm brand build --all             # 所有品牌
pnpm brand build --all --mode staging  # Vite 的 mode:讀取 .env.staging
pnpm brand build --all --concurrency auto  # 同時建置多個品牌
```

每個品牌各自輸出完整站點到 `dist/<brand>/`,可直接部署為各客戶的站台根目錄。預設一個接一個建置。

`--concurrency <n>` 會同時建置最多 `n` 個品牌,每個品牌一個獨立的行程;`auto` 取品牌數與 CPU 核心數較小的那個。結果和逐一建置相同:

- 每個品牌的輸出會在它建置完成時整段印出,不同品牌的輸出不會交錯。
- 有品牌失敗時,已經在跑的會跑完,還沒開始的不再開始,指令以錯誤結束並列出失敗的品牌。
- 每個行程都要各自載入 Vite 和你的設定檔,這段時間大約等於建置一個小專案。所以小專案幾乎不會變快,建置本身越重、效果越明顯。每個行程也各自占用記憶體,在規格較小的 CI 機器上要留意。
- 使用 Tailwind v3 的 `tailwind` 選項時,平行建置會直接報錯:preset 檔是所有品牌共用的。這種專案請用預設值。

單一品牌也可以不走 CLI,直接用環境變數:

```bash
VITE_BRAND=client-a vite build               # macOS / Linux
$env:VITE_BRAND = "client-a"; pnpm vite build  # Windows PowerShell
```

> 注意:production 模式不會讀 `.env.development`,所以裸跑 `vite build` 時品牌必須由環境變數指定;沒指定會 fallback 到 `defaultBrand`(未設定時為 `default`)。該品牌目錄不存在時,建置會直接停止,並在錯誤中列出可用的品牌。另外 `vite build <name>` 的位置參數是 Vite 的「專案根目錄」而不是品牌名稱——品牌名稱只能給 `vite-brand build`。

要查看某個品牌的建置結果,讓 `vite preview` 讀它的輸出目錄:

```bash
vite preview --outDir dist/client-a
```

`vite preview` 只提供已經建置好的內容:它不讀品牌設定,`vite-brand switch` 也不會改變它顯示的內容。preview 期間本套件不做任何事,所以同時在跑的 dev server 的 runtime 目錄不會被動到。

不透過 CLI,也可以用各自獨立的 `vite build` 行程同時建置不同品牌,例如 CI 的 matrix 或 task runner 的平行 task:

```bash
VITE_BRAND=client-a vite build --outDir dist/client-a --bypass-lock &
VITE_BRAND=client-b vite build --outDir dist/client-b --bypass-lock &
wait
```

較新的 Vite 8(8.4 有,8.1 沒有)不允許同一個專案同時跑第二個 `vite build`,要加 `--bypass-lock`。沒有這把鎖的版本(Vite 6、7 與早期的 8)不要加這個參數。使用 Tailwind v3 的 `tailwind` 選項時,preset 檔是所有品牌共用的,這種專案仍然要一次建置一個品牌。

> 裸跑 `vite build` 會輸出到 `dist/` 並先清空它,`vite-brand build` 產生的 `dist/<brand>/` 也會一併被刪除。兩者都要用時,請替其中一個指定別的 `--outDir`。

### `migrate` — 從舊版升級

```bash
pnpm brand migrate --dry-run   # 只列出會改什麼
pnpm brand migrate
```

把指進舊的單一 runtime 目錄的路徑改寫成 `@brand` alias,刪掉舊的 runtime 目錄,並列出還需要手動修改的地方。詳見[升級到各品牌自己的 runtime 目錄](#升級到各品牌自己的-runtime-目錄)。

### 通用選項

| 選項              | 預設               | 說明                                                       |
| ----------------- | ------------------ | ---------------------------------------------------------- |
| `--dir`           | `./brands`         | brands 目錄                                                |
| `--env-file`      | `.env.development` | 品牌環境變數檔                                             |
| `--env-key`       | `VITE_BRAND`       | 品牌環境變數名                                             |
| `--out-dir`, `-o` | `dist`             | `build` 的輸出根目錄                                       |
| `--config`, `-c`  | 自動尋找           | `dev` 與 `build` 用的 vite config 路徑                     |
| `--all`, `-a`     |                    | `dev` / `build` 所有品牌                                   |
| `--mode`, `-m`    | Vite 的預設值      | `dev`(`development`)與 `build`(`production`)用的 Vite mode |
| `--port`, `-p`    | `5173`             | `dev`:第一個品牌的 port,之後每個品牌加 1                   |
| `--concurrency`   | `1`                | `build`:同時建置的品牌數,數字或 `auto`                     |
| `--json`          |                    | `list` 輸出 JSON                                           |

## 選項(`whiteLabel()` 的參數)

```ts
export default defineConfig({
  plugins: [
    vue(),
    whiteLabel({
      brandsDir: "./brands", // 品牌目錄
      runtimeDir: "./.runtime", // 合成目錄,每個品牌一個(記得加進 .gitignore)
      envKey: "VITE_BRAND", // 讀取當前品牌的環境變數名
      defaultBrand: "default", // 環境變數未設定時的預設品牌
      ignore: [".DS_Store", "/public/"], // 不進 shadow 的檔名/路徑片段;開頭的 / 代表只看品牌目錄最上層
      public: "merge", // 品牌使用哪幾層 public(見下方「public 目錄」)
      publicExclude: [], // 所有品牌都不要的 public 檔案
      tailwind: false, // Tailwind v3 preset 同步(v4 不需要,見下方)
      aliases: {
        // 專案私有 alias(可選)
        "@stores": "./src/stores",
      },
      defineDev: true, // 注入全域常數 DEV(見下方「DEV 常數」)
    }),
  ],
});
```

所有欄位皆可省略,上面即預設值。

相對路徑以 Vite 的 `root` 為基準,品牌變數則從 Vite 的 `envDir` 依當前 `mode` 讀取 env 檔——與 Vite 自己採用的位置相同。因此從 monorepo 根目錄執行 `vite --root packages/app`、或專案自訂了 `envDir`,都不需要額外設定。

### 內建 alias

| alias               | 指向                                      |
| ------------------- | ----------------------------------------- |
| `@brand`            | `<runtimeDir>/<brand>/brand`              |
| `@brand-components` | `<runtimeDir>/<brand>/brand/components`   |
| `@brand-router`     | `<runtimeDir>/<brand>/brand/extra-router` |
| `@brand-assets`     | `<runtimeDir>/<brand>/brand/assets`       |

### config.jsonc

每個品牌目錄下的 `config.jsonc`(或 `config.json`,支援註解):

```jsonc
{
  "title": "Client A", // 取代 index.html 中的 =VITE_TITLE= 佔位符
  "extends": "base", // 繼承的品牌名稱(可省略)
}
```

index.html 用法:

```html
<title>=VITE_TITLE=</title>
```

Vite 原生的佔位符語法 `%VITE_TITLE%` 也會以同樣方式取代。品牌沒有設定 `title` 時,沿用 `extends` 品牌的標題。

#### 多層 `extends`

`extends` 指向的品牌可以再繼承另一個品牌:

```
brands/base/      config.jsonc  { "title": "Shop" }
brands/client-a/  config.jsonc  { "extends": "base" }
brands/premium/   config.jsonc  { "extends": "client-a" }
```

這樣 `premium` 會依序由 `premium`、`client-a`、`base` 組成:每個檔案取最近一個有它的品牌。其他會繼承的東西也照同樣的順序:`public/` 的檔案、`title`、`virtual:white-label` 裡的值、Tailwind v3 的 preset。熱更新也跟著整條鏈走,所以修改 `base` 的檔案會更新 `premium`,除非有更近的品牌覆蓋了那個檔案。

一條鏈最多 10 層,而且不能繞回已經在鏈上的品牌;遇到時 plugin 會停下來並在錯誤訊息列出整條鏈,`vite-brand check` 也會回報。

### 在程式碼裡讀取品牌(`virtual:white-label`)

import `virtual:white-label` 就能讀到 plugin 目前使用的品牌,以及合併後的 `config.jsonc`:

```ts
import brand from "virtual:white-label";

brand.name; // "client-a"
brand.extends; // "base",沒有繼承時是 null
brand.chain; // ["client-a", "base"]:品牌自己,接著是它繼承的每個品牌,由近到遠
brand.title; // 標題,自己沒設定時沿用最近一個有設定的品牌,都沒有時是 null
brand.config; // config.jsonc 與 extends 品牌的 config.jsonc 合併後的結果
```

- `brand.name` 一定是 plugin 實際採用的品牌,品牌來自 `defaultBrand` 或自訂的 `envKey` 時也一樣。這兩種情況下 `import.meta.env.VITE_BRAND` 會是 `undefined`。
- `brand.config` 包含 `config.jsonc` 的所有欄位,品牌專屬的值(客服電話、功能開關等)可以放在這裡。它繼承的品牌的欄位在下(越遠的越下面),品牌自己的欄位會蓋過去。合併是淺層的:巢狀物件會整個被取代,和品牌檔案取代繼承檔案的方式相同。`extends` 本身不會出現在 `config` 裡。
- 這些值會被打包進前端程式碼,任何人都看得到。不要在 `config.jsonc` 放任何密鑰。
- dev server 上修改 `config.jsonc` 會以新的值重新整理頁面。建置後這個模組只是幾個常數。

型別方面,在 tsconfig 的 `compilerOptions.types` 加上 `vite-plugin-white-label/client`,它提供 `virtual:white-label` 與 `DEV` 常數的型別:

```jsonc
{
  "compilerOptions": {
    "types": ["vite/client", "vite-plugin-white-label/client"],
  },
}
```

自訂欄位的型別,在 `.d.ts` 檔裡擴充 `WhiteLabelBrandConfig`:

```ts
declare module "virtual:white-label" {
  interface WhiteLabelBrandConfig {
    supportPhone?: string;
    features?: { chat: boolean };
  }
}
```

### public 目錄

`public/` 和其他品牌檔案一樣逐檔合併。Vite 的 `publicDir` 會指向合成目錄 `.runtime/<brand>/public`,由下列幾層組成,優先順序由高到低:

1. 品牌自己的 `brands/<brand>/public`
2. 它繼承的每個品牌的 `public`,由近到遠
3. 專案自己的 public 目錄(vite config 的 `publicDir`,未設定則為 Vite 預設的 `<root>/public`)

品牌有的檔案優先,沒有的就往下一層找。例如專案有 `public/a.png`、`public/b.png`,品牌 `client-a` 有 `public/b.png`、`c.png`,則 `client-a` 的 `a.png` 來自專案,`b.png`、`c.png` 來自品牌。共用的檔案(robots.txt、預設 favicon)可以留在專案的 `public/`,品牌只需要放要換掉的檔案。dev 期間在任何一層新增、修改、刪除檔案都會立即生效,不必重啟;建置時則把合併結果複製進 `dist/`。

要改變品牌使用哪幾層,可以在 plugin 選項設定所有品牌的預設 `public`(以及選用的 `publicExclude`),再由品牌的 `config.jsonc` 覆蓋:

```ts
whiteLabel({
  public: "merge", // 所有品牌的預設
  publicExclude: [], // 相對於 public 目錄的 glob,例如 "a.png"、"legacy/**"
});
```

```jsonc
// brands/client-a/config.jsonc
{
  "extends": "base",
  "public": "brand", // 覆蓋 plugin 的 public,只影響這個品牌
  "publicExclude": ["a.png"], // 加在 plugin 的 publicExclude 之後
}
```

| `public`  | 使用的來源               |
| --------- | ------------------------ |
| `merge`   | 品牌 → 繼承的品牌 → 專案 |
| `brand`   | 品牌 → 繼承的品牌        |
| `replace` | 只有品牌自己的 `public`  |

會被合併進來、但品牌不想提供的檔案,品牌沒辦法刪掉,請改列在 `publicExclude`。品牌的 `public` 與 `publicExclude` 不會被繼承它的品牌沿用,也不會出現在 `virtual:white-label` 的 `config` 裡。vite config 設成 `publicDir: false` 只會拿掉專案這一層。合成目錄和品牌檔案放在一起,位於 `<runtimeDir>/<brand>/public`;所有權標記檔在它的上一層,因此不會被複製進 `dist/`。

### Tailwind 品牌化

#### v4(CSS-first)— 不需要任何選項

v4 的主題設定就是 CSS 檔,shadow 目錄與繼承機制直接涵蓋,零設定。每個品牌放一份 token 檔:

```css
/* brands/base/tailwind.css */
@theme {
  --color-brand: #2563eb;
}
```

(這裡的 `@theme` 是 Tailwind v4 自己的 CSS at-rule,跟本套件的品牌概念無關,語法上由 Tailwind 解析。)

根 CSS 透過 `@brand` alias 引用目前的品牌:

```css
/* src/style.css */
@import "tailwindcss" source(none);
@import "@brand/tailwind.css";

/* 只掃描專案原始碼與當前品牌 */
@source "../src";
@source "@brand";
```

`source(none)` 關閉 Tailwind 的自動偵測:自動偵測會掃描 `brands/` 下所有品牌,讓每個品牌的 CSS 都帶著其他品牌的 class。`@source "@brand"` 就只掃描當前品牌,在品牌檔案新增 class 一樣會熱更新。

`@source` 由 Tailwind 自己解析,它不認得 Vite 的 alias,所以 plugin 會在 Tailwind 讀到 CSS 之前,把 alias 換成實際路徑。`@brand`、`@brand-components`、`@brand-router`、`@brand-assets` 以及你在 `aliases` 傳入的 alias 都適用,可以帶子路徑(`@source "@brand/views"`),`whiteLabel()` 在 `plugins` 裡排在哪裡都可以。`@import` 不需要處理:Tailwind 的 Vite 外掛解析 `@import` 時本來就會經過 Vite 的 alias。

客戶品牌要換色就放一份自己的 `tailwind.css` 覆蓋;沒放就自動沿用 `extends` 品牌的。編輯 token 一樣走 HMR 即時生效。注意:基底品牌必須有這個檔案(import 目標要存在)。

#### v3(JS config)— `tailwind` 選項

品牌各自帶 `tailwind.config.ts` 時開啟:

```ts
whiteLabel({ tailwind: true });
// 或自訂輸出位置:{ tailwind: { presetPath: "./.brand-env/tailwind.preset.ts" } }
```

plugin 會在 shadow 建好後,把當前品牌的 `tailwind.config.ts` 複製到 `presetPath`;品牌沒有時改用它繼承的品牌中最近一個有的,都沒有則寫入空 preset。根目錄的 `tailwind.config.ts` 引用它即可:

```ts
import brandPreset from "./.brand-env/tailwind.preset";

export default {
  presets: [brandPreset],
  // ...
};
```

### UnoCSS 品牌化

UnoCSS 不需要任何套件選項。在 `whiteLabel()` 旁加上 `UnoCSS()`:

```ts
import UnoCSS from "unocss/vite";

export default defineConfig({
  plugins: [vue(), UnoCSS(), whiteLabel()],
});
```

品牌的值以 CSS 變數放在各品牌的 CSS 裡,`uno.config.ts` 只命名一次:

```ts
// uno.config.ts:所有品牌共用一份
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

- UnoCSS 只讀一次 `uno.config.ts`,而且不經過 Vite 的 alias,所以設定檔不能從 `@brand` 匯入。所有品牌共用同一份設定,切換品牌就不需要重新載入設定。
- 不需要設定掃描範圍。UnoCSS 從 Vite 實際轉換的模組抽取 class,也就是 `src/` 和 runtime 目錄裡當前品牌的檔案,其他品牌的 class 不會進到 CSS。
- 品牌要用不同的值,就帶自己的 `theme.css`;沒有時沿用 `extends` 品牌的。base 品牌必須有這個檔案。
- 請在專案目錄(或 `uno.config.ts` 所在的目錄)啟動 Vite。UnoCSS 會在目前目錄和 Vite root 尋找設定檔。

### DEV 常數

plugin 會注入全域常數 `DEV`(`mode === "development"`),可在業務程式碼直接使用。TypeScript 專案可以從 `vite-plugin-white-label/client` 取得它的型別(見上方),或自己在 `env.d.ts` 宣告:

```ts
declare const DEV: boolean;
```

兩種方式擇一:兩邊都宣告會出現重複宣告的錯誤。

`DEV` 是很常見的名稱,注入的值會蓋掉你自己的 `define.DEV`。專案已經定義 `DEV` 時,用 `whiteLabel({ defineDev: false })` 關閉注入。

打包時 `DEV` 會被替換成 `false`,其後的程式碼會被 minifier 移除。但檔案開頭的靜態 `import` 無論如何都會保留:只在開發時使用的模組,要在 `DEV` 判斷之後以動態 import 載入,才不會進到正式版:

```ts
// 打包時 DEV 為 false,這個 import 不會被執行,也就不會被打包
const DebugPanel = DEV ? lazy(() => import("./DebugPanel")) : null;
```

## Monorepo(pnpm workspace)

所有路徑都以各 app 自己的 Vite `root` 為基準,所以在 workspace 裡每個 app 各有自己的 `.runtime/` 與 env 檔,可以各自使用不同的品牌。以下兩種結構都可行。

**每個 app 各有自己的 `brands/`**:不需要額外設定。CLI 要在 app 的目錄執行,透過 package script 執行時 pnpm 會自動處理:`pnpm --filter web brand switch client-a`。若在 workspace 根目錄直接執行,它會去找根目錄的 `./brands`,並回報找不到任何品牌。

**多個 app 共用一個品牌 package**(例如 `packages/brands`):

```ts
// apps/web/vite.config.ts
whiteLabel({ brandsDir: "../../packages/brands" });
```

```jsonc
// apps/web/package.json
"scripts": { "brand": "vite-brand --dir ../../packages/brands" }
```

- 品牌 package 要自己宣告品牌檔案 import 的依賴,例如把 `vue`、`vue-router` 同時列在 `peerDependencies` 與 `devDependencies`。建置本身不需要:hard link 建在各 app 的 `.runtime/` 底下,import 會從 app 解析。但 `tsc` / `vue-tsc` 是在檔案原本的位置檢查,pnpm 的嚴格結構讓它們看不到 app 的 `node_modules`(`Cannot find module 'vue-router'`)。
- tsconfig 的 `paths` 改指向共用目錄(`"@brand/*": ["../../packages/brands/base/*"]`)。`create` 只會在執行它的那個 app 產生 `tsconfig.brand-<name>.json`;其他 app 要檢查新品牌的型別,需要各自補一份。
- Tailwind v4 的設定不用改:`@source "@brand"` 會解析到 app 自己的 runtime 目錄。
- 品牌 package 與各 app 必須在同一個分割區(hard link 的限制),同一個 repo 內通常都成立。

不同 app 可以平行建置;同一個 app 的多個品牌也可以,在 task runner(Turborepo、Nx、`pnpm -r --parallel`)裡拆成各自的 `vite build` task 即可,因為每個品牌有自己的 runtime 目錄。注意事項見 [`build`](#build--多品牌批次打包) 一節。

## Nuxt

加入 module 即可。它會註冊 plugin,並替你處理 Nuxt 特有的設定:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["vite-plugin-white-label/nuxt"],
  // 選填:選項與 whiteLabel() 相同
  whiteLabel: { defaultBrand: "base" },
});
```

```jsonc
// package.json
"scripts": { "brand": "vite-brand --env-file .env" }
```

module 做的事:

- **路徑以專案根目錄為準。** `brands/` 與 `.runtime/` 放在專案根目錄,和一般 Vite 專案一樣,而不是 Nuxt 4 的 Vite root `app/`。選項裡的相對路徑(`brandsDir`、`runtimeDir`、`aliases`、Tailwind v3 的 preset)也以專案根目錄解析。記得把 `.runtime/` 加進 `.gitignore`。
- **alias 與型別。** `@brand` 系列 alias 與 `vite-plugin-white-label/client` 型別會寫進 Nuxt 產生的 tsconfig。`nuxt.config.ts` 裡的 `whiteLabel` 有型別。
- **品牌的 `public/`。** Nuxt 的 `public/` 是由 Nitro 提供的,不經過 Vite。module 把合併後的目錄交給 Nitro,取代專案的 `public/`,所以 `nuxt dev`、`nuxt build`、`nuxt generate` 提供的檔案一致,`public` 與 `publicExclude` 選項也照 [public 目錄](#public-目錄) 的說明運作。
- **自動引入**(`ref`、`useHead`、你自己的 composable)在品牌檔案裡有效。

和一般 Vite 專案不同的地方:

- **切換品牌。** `VITE_BRAND` 寫在 `.env`:Nuxt 會在載入設定檔之前把它讀進 `process.env`,檔案改變時會重啟。上面 script 的 `--env-file .env` 讓 `vite-brand switch` 寫進 `.env`。module 從 `process.env` 取得品牌,沒有時用 `defaultBrand`。
- **建置與 dev。** `vite-brand build` 與 `vite-brand dev` 跑的是一般的 Vite,不適用 Nuxt。一次建一個品牌:`VITE_BRAND=client-a nuxt build`。
- **頁面標題。** Nuxt 沒有 `index.html`,`%VITE_TITLE%` 不會作用。改用 `virtual:white-label` 搭配 `useHead({ title: brand.title })`。
- **型別檢查。** alias 指向 runtime 目錄,所以 `nuxt typecheck` 只檢查目前的品牌。Nuxt 專案不會由 `create` 產生 `tsconfig.brand-<name>.json`。

已在 Nuxt 4.7.1(Vite 8)實測:品牌檔案與 `extends` 補檔、`virtual:white-label`、`DEV`、品牌檔案裡的自動引入、伺服器端渲染、熱更新、dev 與建置輸出中的品牌 `public/`、透過 `.env` 切換品牌、`nuxt build` 與 `nuxt typecheck`。Nuxt 3 沒有測過。[`examples/nuxt`](./examples/nuxt) 是可直接執行的專案,有三個層層繼承的品牌;CI 會建置並啟動每個品牌,也會檢查 `nuxt dev` 的熱更新。

不用 module 的話,仍然可以手動把 `whiteLabel()` 加進 `vite.plugins`。這時路徑以 `app/` 為準,alias 與型別要自己在 `nuxt.config.ts` 宣告,而且 `nuxt build` 的輸出不會有品牌的 `public/` 檔案。

## 運作原理

啟動時將 `brands/<brand>` 的檔案以 **hard link** 連進 `<runtimeDir>/<brand>/brand`;若品牌設定 `extends`,繼承品牌的檔案僅在「未被當前品牌覆蓋」時補鏈。`@brand` 系列 alias 指向合成後的目錄,業務程式碼因此對「當前是哪個品牌」無感。

dev 模式下由 Vite server.watcher 維護連結並觸發 HMR:模組圖裡掛的是 runtime 路徑,`brands/` 的檔案事件在連結維護完成後,由 plugin 對應到 runtime 模組主動 reload(框架無關,`.vue`/`.tsx`/CSS 通用)。編輯器以原子寫入存檔(先寫暫存檔再 rename,如 JetBrains 的 safe write)會換掉 inode 造成 hard link 指向舊內容,plugin 會比對 inode 自動重連。`vite build --watch` 也一樣:`brands/` 或專案的 `public/` 有變動,就更新合成目錄並觸發重建。

| 事件             | 行為                                                  |
| ---------------- | ----------------------------------------------------- |
| 品牌新增檔案     | 連進 runtime(覆蓋原本連到 extends 的檔)               |
| 品牌刪除檔案     | 移除 runtime 檔;extends 有同名檔則回退連 extends 版本 |
| extends 新增檔案 | 僅當品牌沒有同名檔時補鏈                              |
| extends 刪除檔案 | 僅當品牌沒有同名檔時斷鏈                              |
| 檔案內容變更     | 同 inode 天然生效;原子寫入換 inode 時自動重連         |

## 限制

- `brands/` 與 `runtimeDir` 必須位於**同一磁碟分割區**(hard link 限制);跨分割區時自動 fallback 為 copy,但該模式下內容修改不會自動同步。
- `extends` 最多 10 層。
- 產生的 `tsconfig.brand-<名稱>.json` 列的是新品牌建立當下所繼承的品牌。之後鏈上更上層的品牌改了 `extends`,請手動更新該檔的 `paths`。
- 繼承以檔案為單位:品牌的檔案會整份取代 `extends` 品牌同路徑的檔案,檔案內容不會合併;覆蓋 JSON 或 CSS 檔時,需要的內容都得自己帶齊。
- `runtimeDir`(預設 `.runtime`)是產物目錄,每個品牌一個子目錄,請把 `.runtime/` 加進 `.gitignore`。品牌被刪掉後,它的目錄會在 plugin 下次啟動時清掉。

## 升級到各品牌自己的 runtime 目錄

舊版會把目前的品牌合成到同一個目錄 `.runtime/brand`,所有品牌共用。現在每個品牌有自己的目錄:

|                         | 舊版                                    | 現在                                      |
| ----------------------- | --------------------------------------- | ----------------------------------------- |
| 品牌檔案(`@brand`)      | `.runtime/brand`                        | `.runtime/<brand>/brand`                  |
| Vite 的 `publicDir`     | `.runtime/public/public`                | `.runtime/<brand>/public`                 |
| `runtimeDir` 選項       | 品牌檔案的目錄(預設 `./.runtime/brand`) | 放所有品牌目錄的根目錄(預設 `./.runtime`) |
| `publicRuntimeDir` 選項 | public 目錄的上一層                     | 已移除                                    |

只用 `@brand` 系列 alias、選項都用預設值的專案不需要修改:舊的 `.runtime/brand` 與 `.runtime/public` 會在 plugin 第一次啟動時自動刪除。

其他情況:

1. 執行 `vite-brand migrate --dry-run`,確認後執行 `vite-brand migrate`。它會把 CSS 的 `@import` / `@source` 與 JS 的 import 中指進舊目錄的路徑改寫成 `@brand`(`@source "../.runtime/brand"` 變成 `@source "@brand"`),刪掉舊的 runtime 目錄,並列出其他還提到舊路徑的每一行。舊的 `runtimeDir` 不是 `./.runtime/brand` 時,加上 `--runtime-dir <目錄>`。
2. 在 `vite.config` 移除 `publicRuntimeDir`。`runtimeDir` 也一併移除,或改成往上一層(`"./.runtime/brand"` 改成 `"./.runtime"`)。
3. 讓 `.gitignore` 忽略整個 runtime 目錄(`.runtime/`)。
4. Nuxt 專案請照 [Nuxt](#nuxt) 一節改用 module:它取代 `nuxt.config.ts` 裡的 plugin 設定、alias 與 `runtime` 路徑。`brands/` 與 `.runtime/` 之後放在專案根目錄,而不是 `app/`。

漏掉步驟時會看到的情況:

- CSS 還用路徑指進 runtime 目錄時,建置會停下來並指出檔案與語句。沒有這道檢查的話,`@source` 會靜默失敗,品牌的 class 就從 CSS 裡消失。
- 選項裡還有 `publicRuntimeDir`,或 `runtimeDir` 還指著舊的品牌目錄時,plugin 會停下來並說明要改什麼。

模組路徑變了,所以即使程式碼相同,**輸出檔名的 hash 會全部改變一次**:升級後第一次部署,瀏覽器與 CDN 會重新下載所有資源。

## 從 `defineBrandConfig` 遷移

`defineBrandConfig` 已移除。plugin 不再包住你的 Vite 設定:沿用 Vite 自己的 `defineConfig`,把 `whiteLabel()` 加進 `plugins`,原本第一個參數的選項改放進它裡面。

```ts
// 之前
export default defineBrandConfig({ tailwind: true }, { plugins: [vue()] });

// 之後
export default defineConfig({
  plugins: [vue(), whiteLabel({ tailwind: true })],
});
```

## 升級到 0.1.0

此版本修掉數個路徑穿越與資料遺失缺陷(詳見 [CHANGELOG.md](./CHANGELOG.md))。其中三項是破壞性變更:

- **`vite` peer dependency 從 `>=5` 收窄到 `>=6`** — 並非證實 vite 5 不相容,而是測試套件無法驗證 vite 5(vitest 4 需要 vite 的 `./module-runner` export),因此把宣告範圍收窄到實際測過的版本。
- **品牌名必須符合 `^[a-z0-9][a-z0-9-]*$`** — 用大寫字母或底線命名的品牌目錄,現在會被 CLI 與 plugin 拒絕。
- **`vite-brand build --out-dir` 有限制**:每個 `<out-dir>/<brand>/` 建置前都會清空,所以專案根目錄之外、專案根目錄本身,以及和 `brands/`、`src/`、`app/`、`public/` 重疊的路徑都會被拒絕。

## 給 AI agent

要讓 AI agent 把這個 plugin 接進既有專案時,請它照 [`docs/ai-integration.md`](./docs/ai-integration.md) 執行:依序列出導入步驟,每一步都附完成條件。這份文件也隨 npm 套件發佈,位於 `node_modules/vite-plugin-white-label/docs/ai-integration.md`。

## 範例

[`examples/`](./examples) 下有可直接執行的 Vue 與 React demo,另外 [`examples/vue-unocss`](./examples/vue-unocss) 是改用 UnoCSS 取代 Tailwind 的 Vue demo。它們是同一個小網站、同樣三個外觀完全不同的品牌,合起來用到了上面所有功能:

| 品牌       | 做法                                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base`     | 完整的品牌:頂部導覽列的 `Layout`、footer、logo、設計 tokens、`brand.json`、空的 `extra-router`                                                       |
| `client-a` | `extends: "base"`:有自己的 `Layout`(大型 hero、浮動膠囊選單)、logo、tokens 與 `brand.json`,並透過 `extra-router` 多一個 `/promo` 頁;footer 沿用 base |
| `client-b` | 用 `vite-brand create client-b --from base --isolate` 建立:完整複製、沒有 `extends`,改成沒有 footer 的深色側邊欄版型,另有自己的 `public/favicon.svg` |

各功能用在哪裡:

- `@brand-components` 放版面與 footer:`App` 只渲染 `<Layout>`,整個頁框由各品牌決定;`@brand-assets` 放 logo,`@brand-router` 放品牌專屬頁面
- `@brand/brand.json` 放各品牌的名稱、客服信箱與功能開關;一個開關決定有沒有 `/pricing` 頁,另一個決定是否顯示 debug 面板
- 各品牌 `tailwind.css` 中的 Tailwind v4 `@theme` tokens:品牌色、標題字體與卡片圓角(`bg-brand`、`font-display`、`rounded-card`…),共用頁面也會跟著品牌變化。`vue-unocss` 改把同樣的 tokens 以 CSS 變數放在各品牌的 `theme.css`,在 `uno.config.ts` 命名一次
- `aliases` 選項(`@shared`),品牌檔案裡也能用
- `DEV`:debug 面板只在 dev server 載入,不會進到打包結果
- `virtual:white-label`:debug 面板顯示目前的品牌與它繼承的品牌,型別來自 `tsconfig.app.json` 裡的 `vite-plugin-white-label/client`
- `config.jsonc` 的 `title` 決定分頁標題;`client-b` 用品牌自己的 `public/` 提供 favicon
- 每個品牌各自型別檢查:`tsconfig.app.json` 的 `@brand` paths 指向 `base`,其他品牌由 `vite-brand create` 產生的 `tsconfig.brand-<name>.json` 檢查,`pnpm typecheck` 一次涵蓋三個品牌

```bash
pnpm install && pnpm build                # 範例使用本 repo 建置出的 plugin
cd examples/vue                           # 或 examples/react、examples/vue-unocss
pnpm brand switch base && pnpm dev        # 把 VITE_BRAND 寫進 .env.development
pnpm brand switch client-a && pnpm dev    # 觀察品牌切換效果
pnpm brand build base client-a client-b   # 每個品牌各產生一個網站到 dist/<brand>/
pnpm typecheck                            # 對每個品牌做型別檢查
```

## License

[0BSD](./LICENSE) — 可自由使用、修改、散布(含商用與閉源),無需保留授權聲明,無任何附帶條件。
