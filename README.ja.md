# vite-plugin-white-label

[English](./README.md) | [繁體中文](./README.zh-TW.md) | 日本語

Vite 向けのフレームワーク非依存(Vue / React どちらも可)なホワイトレーベル(マルチブランド)システムです。**ハードリンクで合成したシャドウディレクトリ** により実現しています。

- 🏷️ **ブランド切り替え** — 環境変数ひとつで現在のブランドを決定、業務コードの変更は不要
- 🧬 **ブランド継承(`extends`)** — クライアントブランドは差分ファイルだけを置けば、それ以外は自動的にベースブランドを引き継ぐ。継承は複数階層にできる(`premium` → `client-a` → `base`)
- ⚡ **即時 HMR** — `brands/` 配下のファイルを編集すると即座にホットリロード、エディタのアトミック書き込みによるリンク切れも自動で修復
- 📦 **マルチブランド一括ビルド** — 1コマンドで各ブランドをそれぞれ独立デプロイ可能なサイトとして出力
- 🔧 **CLI 管理ツール** — 対話形式でブランドの切り替え・作成・独立化が可能

> 要件:Node >= 24、Vite >= 6。`json5` 以外の依存なし。

## インストール

```bash
npm install -D vite-plugin-white-label
# または
pnpm add -D vite-plugin-white-label
```

## クイックスタート

### 1. vite.config.ts を設定

```ts
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({
  // ブランドオプションは whiteLabel({ ... }) に渡します(下記「オプション」を参照)
  plugins: [vue(), whiteLabel()],
});
```

React プロジェクトではフレームワークプラグインを差し替えるだけで、それ以外は完全に同じです。

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { whiteLabel } from "vite-plugin-white-label";

export default defineConfig({ plugins: [react(), whiteLabel()] });
```

### 2. package.json に CLI script を追加

```json
{
  "scripts": {
    "dev": "vite",
    "brand": "vite-brand"
  }
}
```

以降、ブランド関連の操作はすべてこの script 経由で行います。

```bash
pnpm brand switch            # pnpm / yarn:引数はそのまま後ろに続ける
npm run brand -- switch      # npm:引数を渡すには -- を忘れずに
```

### 3. ブランドディレクトリを作成

```
brands/
├── base/                     # ベースブランド(完全版)
│   ├── config.jsonc          # { "title": "Base App" }
│   ├── components/
│   │   ├── Banner.vue
│   │   └── Footer.vue
│   └── assets/
└── client-a/                 # クライアントブランド(差分ファイルのみ)
    ├── config.jsonc          # { "title": "Client A", "extends": "base" }
    └── components/
        └── Banner.vue        # base の Banner を上書き、Footer は base のまま引き継ぐ
```

### 4. 業務コードから alias 経由でブランドを参照

```vue
<script setup lang="ts">
// 常に @brand を import すればよく、現在のブランドを意識する必要はない
import Banner from "@brand-components/Banner.vue";
import Footer from "@brand-components/Footer.vue";
</script>
```

React でも同様です(ブランドファイルは `.tsx` / `.jsx` を使用)。

```tsx
import Banner from "@brand-components/Banner";
import Footer from "@brand-components/Footer";
```

### 5. ブランドを切り替えて起動

```bash
pnpm brand switch client-a   # .env.development の VITE_BRAND を書き換え
pnpm dev                     # client-a ブランドで起動
```

## CLI コマンド

以下の例は `pnpm brand <コマンド>` を使用しています。npm を使う場合は `npm run brand -- <コマンド>` に置き換えてください。

### `list` — ブランドの一覧

```bash
pnpm brand list          # ● が現在のブランド
pnpm brand list --json   # [{ "name", "extends", "chain", "title", "active", "error" }, ...]
```

`--json` はスクリプト向けです。たとえば CI でブランドごとに 1 ジョブのビルドマトリクスを作れます。

### `check` — すべてのブランドを検査

```bash
pnpm brand check
```

各ブランドを読み込み、すべての問題をまとめて報告します。

- **エラー**(exit code 1):`config.jsonc` が解析できない・オブジェクトでない、`title` / `extends` が文字列でない、`extends` が存在しないブランドや自分自身を指している、`extends` が循環している(`a` → `b` → `a`)または 10 階層を超えている、現在のブランド(env ファイルの `VITE_BRAND`)が存在しない。
- **警告**(exit code 0):`config.jsonc` と `config.json` の両方がある、ディレクトリ名がブランド名として不正なのでプラグインに無視される。

CI では `build` の前に実行すると、ブランド設定の誤りでビルドが始まる前に止められます。

### `switch` — ブランドの切り替え

```bash
pnpm brand switch            # 対話メニュー(現在のブランドは表示のみで選択不可)
pnpm brand switch client-a   # 直接切り替え
```

env ファイル(デフォルト `.env.development`)の `VITE_BRAND` を書き換えます。他の変数はそのまま保持されます。`.env.development.local` が既に `VITE_BRAND` を定義している場合は、そちらを書き換えます——Vite はこのファイルを優先するため、`.env.development` に書いても反映されません。`--env-file` を明示した場合は常にその指定が優先されます。

### `dev` — 複数ブランドを同時に起動

```bash
pnpm brand dev client-a client-b   # ブランドごとに dev server を 1 つ
pnpm brand dev --all               # すべてのブランド
pnpm brand dev --all --port 4000   # ポートは 4000、4001…
```

ブランドごとに dev server を 1 つずつ、すべて同時に起動します。ブラウザのタブを並べてブランドを見比べられます。ブランドは env ファイルから読まず、env ファイルも変更しません。各 server にはブランドが直接渡されるため、`vite-brand switch` の影響を受けません。

- **ポート。** 最初のブランドが `--port`(デフォルト `5173`)を使い、以降のブランドは 1 ずつ増えます。これは Vite 設定の `server.port` の代わりになります。ポートが使用中の場合、Vite が次の空きポートを使います。すべての server が起動すると、それぞれの URL を一覧表示します。
- **出力。** すべての行の先頭に `[client-a]` のようにブランド名が付きます。
- **停止。** Ctrl+C ですべて停止します。いずれかの server が自分で終了した場合(設定エラーなど)、他の server も停止し、どのブランドかを示すエラーで終了します。
- **ホットアップデート**は通常どおり動作します。複数のブランドが継承しているファイルを変更すると、それぞれのブランドが更新されます。
- **依存関係のキャッシュ。** 2 つ以上のブランドを起動する場合、各 server は Vite が事前バンドルした依存関係を専用のディレクトリ `<cacheDir>/<brand>`(デフォルトは `node_modules/.vite/<brand>`)に置きます。同じディレクトリを共有すると、起動時に server 同士が互いのファイルを置き換えてしまいます。各ブランドの初回起動時に一度だけ事前バンドルが行われます。
- 各 server は独立したプロセスで、それぞれメモリを使います。
- Tailwind v3 用の `tailwind` オプションを使っている場合は、ブランドを 1 つずつ起動してください(`vite-brand dev client-a`)。preset ファイルが全ブランド共通のため、複数を同時に起動するとエラーで停止します。

ブランドが 1 つだけの場合、`vite-brand dev client-a` はそのブランドで `vite` を実行するのと同じで、env ファイルには触れません。

### `create` — 新しいブランドの作成

```bash
pnpm brand create                        # 対話形式で名前入力・元ブランド選択
pnpm brand create client-b --from base   # 継承モード:config.jsonc のみ作成、差分ファイルは後で追加
pnpm brand create client-b -f base -i    # isolate モード:元ブランドを完全コピー(extends は設定しない)
pnpm brand create client-b -f base -t "Client B"  # config.jsonc のページタイトルを指定(デフォルトはブランド名)
```

継承モード(デフォルト)で作成されるのは「薄いブランド」——`extends` を指定した `config.jsonc` のみが作られ、上書きしたいファイルを後から追加していく形です。

コピー元のブランド自身が `extends` を持っていてもかまいません(`client-a` が `base` を継承しているときの `-f client-a` など)。新しいブランドは `client-a` を継承し、`client-a` は `base` を継承するので、両方のファイルを受け取ります。

**ブランドごとの型チェック**:`tsc` / `vue-tsc` は Vite を経由しないため、shadow ディレクトリの合成結果が見えません。プロジェクトの tsconfig の `paths` が `@brand` 系の alias を特定のブランドディレクトリに直接向けている場合(例:`"@brand-components/*": ["./brands/base/components/*"]`)、型チェックは常にそのブランドだけを対象にします。この場合 `create` は `tsconfig.brand-<name>.json` も生成し、`paths` の複数 fallback で `extends` を再現します:

```jsonc
{
  "extends": "./tsconfig.app.json",
  "compilerOptions": {
    "paths": {
      "@brand-components/*": [
        "./brands/client-b/components/*", // ブランド自身の上書きファイルを優先
        "./brands/base/components/*", // なければ継承元にフォールバックし、
        // その次に継承元が継承している各ブランドへ
      ],
    },
  },
}
```

ルートの `tsconfig.json` が `references` 構成であれば自動的に追加されます(`tsc -b` / `vue-tsc -b` で各ブランドを順にチェック)。コメントを含む場合は書き換えず、CLI が手動で追加するよう案内します。tsconfig がない、`paths` が `runtimeDir` を指している、またはファイルが既に存在する場合は何も生成しません。

tsconfig は TypeScript と同じ規則で解決するため、`extends` 経由で継承された `paths` も検出されます:共有の `tsconfig.base.json`、パッケージが提供する設定、`extends` の配列、`${configDir}` に対応しています。`typescript` のインストールは不要で、TypeScript 7 を含むどのバージョンでも動作します。tsconfig が読めない、または構文エラーの場合はこの処理をスキップします。

### `isolate` — 継承ブランドの独立化

```bash
pnpm brand isolate           # 対話メニュー(extends を持つブランドのみ表示)
pnpm brand isolate client-a
```

継承しているすべてのブランドから、まだ上書きされていないファイル(`public/` を含む)を実体としてコピーします。近いブランドが優先です。継承していた `config.jsonc` の値(タイトル、独自のキー)は自身の `config.jsonc` に書き込まれ、`extends` 設定が削除されて、ブランドは完全に自己完結します。ブランドの `config.jsonc` に `"public": "replace"` がある場合、継承元の `public/` はもともと使われないためコピーしません。CLI は vite config を読めないため、そこでプロジェクト全体に設定した `public: "replace"` は考慮されません。

### `build` — マルチブランド一括ビルド

```bash
pnpm brand build base client-a     # スペース区切り
pnpm brand build base,client-a     # カンマ区切りも可
pnpm brand build --all             # すべてのブランド
pnpm brand build --all --mode staging  # Vite の mode:.env.staging を読む
pnpm brand build --all --concurrency auto  # 複数ブランドを同時にビルド
```

各ブランドがそれぞれ完全なサイトとして `dist/<brand>/` に出力され、そのまま各クライアントのサイトルートとしてデプロイできます。デフォルトではブランドを 1 つずつ順番にビルドします。

`--concurrency <n>` を指定すると、最大 `n` ブランドを同時に、それぞれ別のプロセスでビルドします。`auto` はブランド数と CPU コア数の小さい方を使います。結果は 1 つずつビルドした場合と同じです。

- 各ブランドの出力は、そのブランドのビルドが終わった時点でまとめて表示されるため、ブランド間で混ざりません。
- いずれかのブランドが失敗した場合、実行中のものは最後まで実行し、未開始のものは開始せず、失敗したブランドを示すエラーで終了します。
- 各プロセスは Vite と設定ファイルをそれぞれ読み込みます。これには小さなアプリのビルドと同じくらいの時間がかかるため、小さなプロジェクトではほとんど速くならず、ビルド自体が重いほど効果が出ます。プロセスごとにメモリも使うため、小さな CI ランナーでは注意してください。
- Tailwind v3 用の `tailwind` オプションを使っている場合、並列ビルドはエラーで停止します。preset ファイルが全ブランド共通のためです。その場合はデフォルトのままにしてください。

単一ブランドであれば CLI を使わず、環境変数だけで直接ビルドすることも可能です。

```bash
VITE_BRAND=client-a vite build               # macOS / Linux
$env:VITE_BRAND = "client-a"; pnpm vite build  # Windows PowerShell
```

> 注意:production モードでは `.env.development` を読み込まないため、`vite build` を直接実行する場合はブランドを環境変数で指定する必要があります。指定しない場合は `defaultBrand`(未設定なら `default`)にフォールバックします。そのブランドのディレクトリが存在しない場合、ビルドは利用可能なブランドを一覧表示するエラーで停止します。また `vite build <name>` の位置引数は Vite の「プロジェクトルート」であり、ブランド名ではありません——ブランド名を渡せるのは `vite-brand build` のみです。

ビルドしたブランドを確認するには、`vite preview` にその出力ディレクトリを指定します。

```bash
vite preview --outDir dist/client-a
```

`vite preview` はビルド済みの内容を配信するだけです。ブランド設定は読み込まず、`vite-brand switch` を実行しても表示は変わりません。preview 中、本プラグインは何もしないため、同時に動いている dev サーバーの runtime ディレクトリには影響しません。

CLI を使わず、別々の `vite build` プロセスで異なるブランドを同時にビルドすることもできます(CI のマトリックスやタスクランナーの並列タスクなど)。

```bash
VITE_BRAND=client-a vite build --outDir dist/client-a --bypass-lock &
VITE_BRAND=client-b vite build --outDir dist/client-b --bypass-lock &
wait
```

新しい Vite 8(8.4 にはあり、8.1 にはありません)は、同じプロジェクトで 2 つ目の `vite build` を `--bypass-lock` なしでは実行しません。このロックがないバージョン(Vite 6、7 と初期の 8)ではフラグを付けないでください。Tailwind v3 用の `tailwind` オプションを使う場合、preset ファイルは全ブランド共通のため、これまでどおり 1 ブランドずつビルドしてください。

> `vite build` を直接実行すると、`dist/` を空にしてから出力するため、`vite-brand build` が生成した `dist/<brand>/` も削除されます。両方を使う場合は、どちらかに別の `--outDir` を指定してください。

### `migrate` — 以前のバージョンからのアップグレード

```bash
pnpm brand migrate --dry-run   # 変更内容の確認のみ
pnpm brand migrate
```

以前の単一ランタイムディレクトリを指すパスを `@brand` alias に書き換え、古いランタイムディレクトリを削除し、手作業で直す必要がある箇所を一覧表示します。詳しくは[ブランドごとのランタイムディレクトリへの移行](#ブランドごとのランタイムディレクトリへの移行)を参照してください。

### 共通オプション

| オプション        | デフォルト         | 説明                                                                |
| ----------------- | ------------------ | ------------------------------------------------------------------- |
| `--dir`           | `./brands`         | brands ディレクトリ                                                 |
| `--env-file`      | `.env.development` | ブランド環境変数ファイル                                            |
| `--env-key`       | `VITE_BRAND`       | ブランド環境変数名                                                  |
| `--out-dir`, `-o` | `dist`             | `build` の出力先ルート                                              |
| `--config`, `-c`  | 自動検出           | `dev` と `build` で使用する vite config のパス                      |
| `--all`, `-a`     |                    | `dev` / `build` をすべてのブランドで実行                            |
| `--mode`, `-m`    | Vite のデフォルト  | `dev`(`development`)と `build`(`production`)で使用する Vite の mode |
| `--port`, `-p`    | `5173`             | `dev`:最初のブランドのポート。以降のブランドは 1 ずつ増える         |
| `--concurrency`   | `1`                | `build`:同時にビルドするブランド数。数値または `auto`               |
| `--json`          |                    | `list` を JSON で出力                                               |

## オプション(`whiteLabel()` の引数)

```ts
export default defineConfig({
  plugins: [
    vue(),
    whiteLabel({
      brandsDir: "./brands", // ブランドディレクトリ
      runtimeDir: "./.runtime", // 合成先ディレクトリ。ブランドごとに 1 つ(.gitignore に追加すること)
      envKey: "VITE_BRAND", // 現在のブランドを読み取る環境変数名
      defaultBrand: "default", // 環境変数が未設定の場合のデフォルトブランド
      ignore: [".DS_Store", "/public/"], // シャドウに含めないファイル名・パス断片。先頭の / はブランドの最上位だけを指す
      public: "merge", // ブランドが使う public の層(下記「public ディレクトリ」参照)
      publicExclude: [], // 全ブランドで除外する public ファイル
      tailwind: false, // Tailwind v3 preset の同期(v4 では不要、下記参照)
      aliases: {
        // プロジェクト固有の alias(任意)
        "@stores": "./src/stores",
      },
      defineDev: true, // グローバル定数 DEV を注入(下記「DEV 定数」参照)
    }),
  ],
});
```

すべてのフィールドは省略可能で、上記はデフォルト値を示しています。

相対パスは Vite の `root` を基準に解決され、ブランド変数は Vite の `envDir` にある現在の `mode` の env ファイルから読み込まれます——Vite 自身が使う場所と同じです。そのため、monorepo のルートから `vite --root packages/app` を実行する場合や、独自の `envDir` を設定している場合でも、追加の設定は不要です。

### 組み込み alias

| alias               | 参照先                                    |
| ------------------- | ----------------------------------------- |
| `@brand`            | `<runtimeDir>/<brand>/brand`              |
| `@brand-components` | `<runtimeDir>/<brand>/brand/components`   |
| `@brand-router`     | `<runtimeDir>/<brand>/brand/extra-router` |
| `@brand-assets`     | `<runtimeDir>/<brand>/brand/assets`       |

### config.jsonc

各ブランドディレクトリ直下の `config.jsonc`(または `config.json`、コメント対応)。

```jsonc
{
  "title": "Client A", // index.html 内の =VITE_TITLE= プレースホルダーを置換
  "extends": "base", // 継承するブランド名(省略可)
}
```

index.html での使用例:

```html
<title>=VITE_TITLE=</title>
```

Vite 標準のプレースホルダー構文 `%VITE_TITLE%` も同様に置換されます。`title` を持たないブランドは、`extends` 先ブランドのタイトルを引き継ぎます。

#### 複数階層の `extends`

`extends` 先のブランドが、さらに別のブランドを継承できます。

```
brands/base/      config.jsonc  { "title": "Shop" }
brands/client-a/  config.jsonc  { "extends": "base" }
brands/premium/   config.jsonc  { "extends": "client-a" }
```

この場合 `premium` は `premium`、`client-a`、`base` の順に組み立てられ、各ファイルはそれを持つ最も近いブランドのものが使われます。継承されるほかのもの(`public/` のファイル、`title`、`virtual:white-label` の値、Tailwind v3 の preset)も同じ順序です。ホットアップデートもチェーン全体に従うので、`base` のファイルを編集すると、より近いブランドがそのファイルを上書きしていない限り `premium` が更新されます。

チェーンは最大 10 階層で、すでにチェーン上にあるブランドへ戻ってはいけません。その場合プラグインはチェーンを示すエラーで停止し、`vite-brand check` も同じ内容を報告します。

### コードからブランドを読む(`virtual:white-label`)

`virtual:white-label` を import すると、プラグインが使用中のブランドと、マージ済みの `config.jsonc` を読めます。

```ts
import brand from "virtual:white-label";

brand.name; // "client-a"
brand.extends; // "base"、継承がなければ null
brand.chain; // ["client-a", "base"]:自身と、継承しているすべてのブランド(近い順)
brand.title; // タイトル。未設定なら設定している最も近いブランドから継承し、どこにもなければ null
brand.config; // config.jsonc と extends 先の config.jsonc をマージしたもの
```

- `brand.name` は常にプラグインが解決したブランドです。`defaultBrand` やカスタムの `envKey` から決まった場合も同じです。これらの場合 `import.meta.env.VITE_BRAND` は `undefined` になります。
- `brand.config` には `config.jsonc` のすべてのキーが入るため、ブランド固有の値(サポート電話番号、機能フラグなど)をここに置けます。継承しているブランドのキーが下に(遠いブランドほど下)、ブランド自身のキーが上書きします。マージは浅く、ネストしたオブジェクトは丸ごと置き換わります。ブランドのファイルが継承元のファイルを置き換えるのと同じです。`extends` 自体は `config` に含まれません。
- 値はクライアントのバンドルに含まれ、誰でも読めます。`config.jsonc` に秘密情報を入れないでください。
- dev サーバーで `config.jsonc` を編集すると、新しい値でページが再読み込みされます。ビルド後のモジュールはいくつかの定数になります。

型を使うには、tsconfig の `compilerOptions.types` に `vite-plugin-white-label/client` を追加します。`virtual:white-label` と `DEV` 定数の型が入ります。

```jsonc
{
  "compilerOptions": {
    "types": ["vite/client", "vite-plugin-white-label/client"],
  },
}
```

独自のキーの型は、`.d.ts` ファイルで `WhiteLabelBrandConfig` を拡張して宣言します。

```ts
declare module "virtual:white-label" {
  interface WhiteLabelBrandConfig {
    supportPhone?: string;
    features?: { chat: boolean };
  }
}
```

### public ディレクトリ

`public/` も他のブランドファイルと同じくファイル単位でマージされます。Vite の `publicDir` は合成ディレクトリ `.runtime/<brand>/public` を指し、次の層から作られます(優先度の高い順):

1. ブランド自身の `brands/<brand>/public`
2. 継承している各ブランドの `public`(近い順)
3. プロジェクト自身の public ディレクトリ(vite config の `publicDir`、未設定なら Vite のデフォルト `<root>/public`)

ブランドにあるファイルが優先され、ないファイルは下の層から使われます。たとえばプロジェクトに `public/a.png` と `public/b.png`、ブランド `client-a` に `public/b.png` と `c.png` がある場合、`client-a` の `a.png` はプロジェクトから、`b.png` と `c.png` はブランドから提供されます。共通ファイル(robots.txt、デフォルトの favicon)はプロジェクトの `public/` に置いたままにでき、ブランドは差し替えるファイルだけを置けば済みます。dev 中にどの層でファイルを追加・変更・削除しても再起動なしで反映され、ビルド時はマージ結果が `dist/` にコピーされます。

ブランドが使う層を変えるには、プラグインオプションで全ブランド共通の `public`(と任意の `publicExclude`)を設定し、ブランドの `config.jsonc` で上書きします:

```ts
whiteLabel({
  public: "merge", // 全ブランドのデフォルト
  publicExclude: [], // public ディレクトリからの相対 glob。例: "a.png"、"legacy/**"
});
```

```jsonc
// brands/client-a/config.jsonc
{
  "extends": "base",
  "public": "brand", // このブランドだけプラグインの public を上書き
  "publicExclude": ["a.png"], // プラグインの publicExclude に追加
}
```

| `public`  | 使う層                           |
| --------- | -------------------------------- |
| `merge`   | ブランド → 継承元 → プロジェクト |
| `brand`   | ブランド → 継承元                |
| `replace` | ブランド自身の `public` のみ     |

マージで入ってくるがブランドでは提供したくないファイルは、ブランド側で削除できないため `publicExclude` に指定します。ブランドの `public` と `publicExclude` は、そのブランドを継承するブランドには引き継がれず、`virtual:white-label` の `config` にも含まれません。vite config で `publicDir: false` にすると、プロジェクトの層だけがなくなります。合成ディレクトリはブランドファイルの隣、`<runtimeDir>/<brand>/public` にあります。所有権マーカーはその 1 つ上の階層にあるため、`dist/` にコピーされることはありません。

### Tailwind のブランド対応

#### v4(CSS-first)— オプション不要

v4 のテーマ設定は CSS ファイルそのものなので、シャドウディレクトリと継承機構がそのままカバーでき、追加設定は不要です。各ブランドはトークンファイルを1つ用意します。

```css
/* brands/base/tailwind.css */
@theme {
  --color-brand: #2563eb;
}
```

(ここでの `@theme` は Tailwind v4 独自の CSS at-rule であり、本プラグインのブランド概念とは無関係です。構文としては Tailwind によって解釈されます。)

ルート CSS は `@brand` alias で現在のブランドを参照します。

```css
/* src/style.css */
@import "tailwindcss" source(none);
@import "@brand/tailwind.css";

/* アプリのソースと現在のブランドだけをスキャン */
@source "../src";
@source "@brand";
```

`source(none)` は Tailwind の自動検出を無効にします。自動検出は `brands/` 配下のすべてのブランドをスキャンするため、各ブランドの CSS に他ブランドのクラスも含まれてしまいます。`@source "@brand"` なら現在のブランドだけがスキャンされ、ブランドファイルに追加したクラスも HMR で反映されます。

`@source` は Tailwind 自身が解決し、Vite の alias を認識しません。そのためプラグインが、Tailwind が CSS を読む前に alias を実際のパスへ置き換えます。`@brand`、`@brand-components`、`@brand-router`、`@brand-assets`、および `aliases` で渡した alias が対象で、サブパス付き(`@source "@brand/views"`)でも使えます。`plugins` 内での `whiteLabel()` の位置は問いません。`@import` は対応不要です:Tailwind の Vite プラグインは `@import` を Vite の alias 経由で解決します。

クライアントブランドで配色を変えたい場合は、独自の `tailwind.css` を配置すれば上書きされます。配置しなければ `extends` 先のブランドのファイルを自動的に引き継ぎます。トークンの編集も同様に HMR で即座に反映されます。注意:ベースブランドには必ずこのファイルが必要です(import 先が存在している必要があるため)。

#### v3(JS config)— `tailwind` オプション

各ブランドが独自の `tailwind.config.ts` を持つ場合はこちらを有効にします。

```ts
whiteLabel({ tailwind: true });
// または出力先を変更:{ tailwind: { presetPath: "./.brand-env/tailwind.preset.ts" } }
```

シャドウの構築後、プラグインが現在のブランドの `tailwind.config.ts` を `presetPath` にコピーします。ブランドに存在しない場合は、継承しているブランドのうちそれを持つ最も近いものを使い、どこにも無い場合は空の preset を書き出します。ルートの `tailwind.config.ts` からはそれを参照するだけです。

```ts
import brandPreset from "./.brand-env/tailwind.preset";

export default {
  presets: [brandPreset],
  // ...
};
```

### UnoCSS によるブランディング

UnoCSS はプラグインのオプションなしで使えます。`whiteLabel()` の隣に `UnoCSS()` を追加します。

```ts
import UnoCSS from "unocss/vite";

export default defineConfig({
  plugins: [vue(), UnoCSS(), whiteLabel()],
});
```

ブランドごとの値は各ブランドの CSS に変数として置き、`uno.config.ts` ではその名前を一度だけ定義します。

```ts
// uno.config.ts:全ブランド共通の設定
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

- UnoCSS は `uno.config.ts` を Vite の alias を通さずに一度だけ読み込むため、設定ファイルから `@brand` を import することはできません。全ブランドで同じ設定にしておけば、ブランドを切り替えても設定の再読み込みは不要です。
- content の glob 指定は不要です。UnoCSS は Vite が実際に変換したモジュール、つまり `src/` と runtime ディレクトリ内の現在のブランドのファイルからクラス名を抽出するため、他のブランドのクラスが CSS に混ざることはありません。
- 別の値を使いたいブランドは独自の `theme.css` を持たせます。無い場合は `extends` 先のブランドのものが使われます。base ブランドには必ずこのファイルが必要です。
- Vite はプロジェクトのディレクトリ(または `uno.config.ts` のあるディレクトリ)から起動してください。UnoCSS はカレントディレクトリと Vite の root で設定ファイルを探します。

### DEV 定数

プラグインはグローバル定数 `DEV`(`mode === "development"`)を注入し、業務コードから直接利用できます。TypeScript プロジェクトでは `vite-plugin-white-label/client`(上記参照)から型を得るか、`env.d.ts` で自分で宣言します。

```ts
declare const DEV: boolean;
```

どちらか一方にしてください。両方で宣言すると重複宣言のエラーになります。

`DEV` はよく使われる名前で、注入される値はプロジェクト自身の `define.DEV` を上書きします。プロジェクトがすでに `DEV` を定義している場合は、`whiteLabel({ defineDev: false })` で注入を無効にできます。

ビルド時に `DEV` は `false` に置換され、その後ろのコードは minifier によって削除されます。ただしファイル先頭の静的 `import` は常に残ります。開発時専用のモジュールを本番バンドルから外すには、`DEV` の判定の後で動的 import してください:

```ts
// ビルドでは DEV が false なので、この import は実行されずバンドルにも含まれない
const DebugPanel = DEV ? lazy(() => import("./DebugPanel")) : null;
```

## モノレポ(pnpm workspace)

すべてのパスは各アプリ自身の Vite `root` を基準に解決されるため、workspace 内の各アプリはそれぞれ独自の `.runtime/` と env ファイルを持ち、別々のブランドを使えます。次の2つの構成に対応しています。

**アプリごとに `brands/` を持つ**:追加の設定は不要です。CLI はアプリのディレクトリで実行します。package script 経由なら自動的にそうなります:`pnpm --filter web brand switch client-a`。workspace のルートで直接実行すると、ルートの `./brands` を探してブランドが見つからないと報告します。

**複数のアプリで1つのブランドパッケージを共有する**(例:`packages/brands`):

```ts
// apps/web/vite.config.ts
whiteLabel({ brandsDir: "../../packages/brands" });
```

```jsonc
// apps/web/package.json
"scripts": { "brand": "vite-brand --dir ../../packages/brands" }
```

- ブランドパッケージには、ブランドファイルが import する依存を自身で宣言してください(例:`vue`、`vue-router` を `peerDependencies` と `devDependencies` の両方に)。ビルドには不要です。ハードリンクは各アプリの `.runtime/` 配下にあり、import はアプリから解決されるためです。ただし `tsc` / `vue-tsc` はファイルを元の場所で検査するので、pnpm の厳格な構成ではアプリの `node_modules` が見えません(`Cannot find module 'vue-router'`)。
- tsconfig の `paths` は共有ディレクトリを指すようにします(`"@brand/*": ["../../packages/brands/base/*"]`)。`create` が `tsconfig.brand-<name>.json` を生成するのは実行したアプリだけです。他のアプリで新しいブランドを型チェックするには、それぞれに用意してください。
- Tailwind v4 の設定は変更不要です。`@source "@brand"` はアプリ自身のランタイムディレクトリに解決されます。
- ハードリンクのため、ブランドパッケージと各アプリは同じパーティションに置く必要があります。1つのリポジトリ内であれば通常は満たされます。

異なるアプリは並列にビルドできます。同じアプリの複数ブランドも、タスクランナー(Turborepo、Nx、`pnpm -r --parallel`)で別々の `vite build` タスクに分ければ並列にビルドできます。ブランドごとに専用のランタイムディレクトリがあるためです。注意点は `build` の節を参照してください。

## Nuxt

モジュールを追加するだけです。プラグインの登録と、Nuxt 固有の設定をモジュールが行います。

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["vite-plugin-white-label/nuxt"],
  // 任意:オプションは whiteLabel() と同じ
  whiteLabel: { defaultBrand: "base" },
});
```

```jsonc
// package.json
"scripts": { "brand": "vite-brand --env-file .env" }
```

モジュールが行うこと:

- **パスはプロジェクトルート基準。** `brands/` と `.runtime/` は通常の Vite アプリと同じくプロジェクトルートに置きます。Nuxt 4 の Vite root である `app/` ではありません。オプションの相対パス(`brandsDir`、`runtimeDir`、`aliases`、Tailwind v3 の preset)もプロジェクトルート基準で解決されます。`.runtime/` を `.gitignore` に追加してください。
- **エイリアスと型。** `@brand` 系のエイリアスと `vite-plugin-white-label/client` の型は、Nuxt が生成する tsconfig に入ります。`nuxt.config.ts` の `whiteLabel` には型が付きます。
- **ブランドの `public/`。** Nuxt の `public/` は Vite ではなく Nitro が配信します。モジュールはプロジェクトの `public/` の代わりにマージ後のディレクトリを Nitro に渡すため、`nuxt dev`、`nuxt build`、`nuxt generate` で同じファイルが配信され、`public` と `publicExclude` オプションも [public ディレクトリ](#public-ディレクトリ) の説明どおりに動作します。
- **自動インポート**(`ref`、`useHead`、自作の composable)はブランドファイル内でも使えます。

通常の Vite アプリとの違い:

- **ブランドの切り替え。** `VITE_BRAND` は `.env` に書きます。Nuxt は設定ファイルより先にこれを `process.env` に読み込み、変更されると再起動します。上の script の `--env-file .env` で `vite-brand switch` が `.env` に書き込みます。モジュールはブランドを `process.env` から取得し、なければ `defaultBrand` を使います。
- **ビルドと dev。** `vite-brand build` と `vite-brand dev` は通常の Vite を実行するため、Nuxt では使えません。ブランドごとに `VITE_BRAND=client-a nuxt build` でビルドします。
- **ページタイトル。** Nuxt には `index.html` がないため `%VITE_TITLE%` は効きません。`virtual:white-label` と `useHead({ title: brand.title })` を使ってください。
- **型チェック。** エイリアスは runtime ディレクトリを指すため、`nuxt typecheck` が検査するのは現在のブランドだけです。Nuxt プロジェクトでは `create` は `tsconfig.brand-<name>.json` を生成しません。

Nuxt 4.7.1(Vite 8)で検証済み:ブランドファイルと `extends` による補完、`virtual:white-label`、`DEV`、ブランドファイル内の自動インポート、サーバーサイドレンダリング、ホットアップデート、dev とビルド出力でのブランドの `public/`、`.env` によるブランド切り替え、`nuxt build`、`nuxt typecheck`。Nuxt 3 は未検証です。[`examples/nuxt`](./examples/nuxt) は、順に継承する3つのブランドを持つ動作するプロジェクトです。CI が各ブランドをビルドして起動し、`nuxt dev` のホットアップデートも確認します。

モジュールを使わずに、`whiteLabel()` を手動で `vite.plugins` に追加することもできます。その場合、パスは `app/` 基準になり、エイリアスと型は `nuxt.config.ts` で宣言する必要があり、`nuxt build` の出力にブランドの `public/` ファイルは含まれません。

## 仕組み

起動時に `brands/<brand>` 配下のファイルを **ハードリンク** で `<runtimeDir>/<brand>/brand` に接続します。ブランドが `extends` を設定している場合、継承先ブランドのファイルは「現在のブランドで上書きされていない」場合にのみリンクされます。`@brand` 系の alias はこの合成後のディレクトリを指すため、業務コードは「現在どのブランドか」を意識する必要がありません。

dev モードでは Vite の `server.watcher` がリンクを維持し、HMR をトリガーします。モジュールグラフが保持しているのは runtime 側のパスなので、`brands/` 配下のファイルイベントが発生してリンクの更新が完了した後、プラグインが対応する runtime モジュールを特定して能動的にリロードします(フレームワーク非依存で `.vue` / `.tsx` / CSS すべてに共通)。エディタがアトミック書き込み(一時ファイルに書いてから rename する方式、例:JetBrains の safe write)で保存すると inode が入れ替わりハードリンクが古い内容を指したままになりますが、プラグインは inode の変化を検知して自動的に再リンクします。`vite build --watch` でも同様に、`brands/` やプロジェクトの `public/` が変わると runtime ディレクトリを更新して再ビルドします。

| イベント                         | 動作                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------ |
| ブランドにファイルが追加された   | runtime にリンク(元々 extends にリンクされていたファイルを上書き)                          |
| ブランドからファイルが削除された | runtime のファイルを削除。extends に同名ファイルがあればそちらへフォールバックしてリンク   |
| extends にファイルが追加された   | ブランド側に同名ファイルが存在しない場合のみリンクを追加                                   |
| extends からファイルが削除された | ブランド側に同名ファイルが存在しない場合のみリンクを解除                                   |
| ファイル内容が変更された         | 同一 inode であれば自然に反映。アトミック書き込みで inode が変わった場合は自動的に再リンク |

## 制限事項

- `brands/` と `runtimeDir` は **同一のファイルシステムパーティション** 上に存在する必要があります(ハードリンクの制約)。パーティションをまたぐ場合は自動的にコピーへフォールバックしますが、そのモードではファイル内容の変更が自動的に同期されません。
- `extends` は最大 10 階層です。
- 生成される `tsconfig.brand-<名前>.json` には、新しいブランドが作成時点で継承していたブランドが並びます。あとでチェーンの上位のブランドが `extends` を変更した場合は、そのファイルの `paths` を手動で更新してください。
- 継承はファイル単位です:ブランドのファイルは `extends` 先ブランドの同じパスのファイルを丸ごと置き換え、内容はマージされません。JSON や CSS を上書きする場合は、必要な内容をすべて含めてください。
- `runtimeDir`(デフォルト `.runtime`)は生成物用のディレクトリで、ブランドごとにサブディレクトリが作られます。`.runtime/` を `.gitignore` に追加してください。削除されたブランドのディレクトリは、プラグインの次回起動時に削除されます。

## ブランドごとのランタイムディレクトリへの移行

以前のバージョンでは、現在のブランドを全ブランド共通の 1 つのディレクトリ `.runtime/brand` に合成していました。現在はブランドごとに専用のディレクトリがあります。

|                               | 以前                                                          | 現在                                                          |
| ----------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------- |
| ブランドファイル(`@brand`)    | `.runtime/brand`                                              | `.runtime/<brand>/brand`                                      |
| Vite の `publicDir`           | `.runtime/public/public`                                      | `.runtime/<brand>/public`                                     |
| `runtimeDir` オプション       | ブランドファイルのディレクトリ(デフォルト `./.runtime/brand`) | 全ブランドのディレクトリを置くルート(デフォルト `./.runtime`) |
| `publicRuntimeDir` オプション | public ディレクトリの親                                       | 削除                                                          |

`@brand` 系の alias だけを使い、オプションがデフォルトのままのプロジェクトは変更不要です。古い `.runtime/brand` と `.runtime/public` は、プラグインの初回起動時に自動で削除されます。

それ以外の場合:

1. `vite-brand migrate --dry-run` で確認してから `vite-brand migrate` を実行します。古いディレクトリを指す CSS の `@import` / `@source` と JS の import を `@brand` に書き換え(`@source "../.runtime/brand"` は `@source "@brand"` になります)、古いランタイムディレクトリを削除し、古いパスに触れている残りの行をすべて一覧表示します。以前の `runtimeDir` が `./.runtime/brand` でなかった場合は `--runtime-dir <dir>` を指定してください。
2. `vite.config` から `publicRuntimeDir` を削除します。`runtimeDir` も削除するか、1 つ上の階層に変更します(`"./.runtime/brand"` → `"./.runtime"`)。
3. `.gitignore` でランタイムディレクトリ全体(`.runtime/`)を無視します。
4. Nuxt プロジェクトでは、[Nuxt](#nuxt) の節のとおりモジュールに切り替えます。`nuxt.config.ts` のプラグイン設定、エイリアス、`runtime` パスはモジュールが置き換えます。`brands/` と `.runtime/` は `app/` ではなくプロジェクトルートに置きます。

手順が漏れた場合の挙動:

- CSS がまだパスでランタイムディレクトリを指している場合、ビルドはファイルと該当の記述を示すエラーで停止します。このチェックがなければ `@source` は何も報告せずに失敗し、ブランドのクラスが CSS から抜け落ちます。
- オプションに `publicRuntimeDir` が残っている場合や、`runtimeDir` がまだ古いブランドディレクトリを指している場合、プラグインは変更すべき内容を示すエラーで停止します。

モジュールのパスが変わるため、コードが同じでも**出力ファイル名のハッシュが一度すべて変わります**。アップグレード後の最初のデプロイで、ブラウザと CDN はすべてのアセットを取得し直します。

## `defineBrandConfig` からの移行

`defineBrandConfig` は削除されました。プラグインは Vite の設定全体をラップしなくなりました。Vite 標準の `defineConfig` をそのまま使い、`plugins` に `whiteLabel()` を追加して、これまで第一引数に渡していたオプションをそこへ移してください。

```ts
// 変更前
export default defineBrandConfig({ tailwind: true }, { plugins: [vue()] });

// 変更後
export default defineConfig({
  plugins: [vue(), whiteLabel({ tailwind: true })],
});
```

## 0.1.0 へのアップグレード

このリリースではパストラバーサルやデータ損失に関する複数の不具合を修正しました(詳細は [CHANGELOG.md](./CHANGELOG.md))。そのうち3件は破壊的変更です:

- **`vite` peer dependency を `>=5` から `>=6` に引き上げ** — Vite 5 が非互換だと確認されたわけではなく、vitest 4 が Vite の `./module-runner` export を必要とするためテストできず、実際に検証できた範囲まで宣言を絞りました。
- **ブランド名は `^[a-z0-9][a-z0-9-]*$` に一致する必要があります** — 大文字やアンダースコアを含むブランドディレクトリは CLI とプラグインの両方で拒否されるようになりました。
- **`vite-brand build --out-dir` には制限があります**:各 `<out-dir>/<brand>/` はビルド前に空にされるため、プロジェクトルートの外、プロジェクトルート自体、`brands/`・`src/`・`app/`・`public/` と重なるパスは拒否します。

## AI エージェント向け

AI エージェントにこのプラグインを既存プロジェクトへ導入させる場合は、[`docs/ai-integration.md`](./docs/ai-integration.md) に従わせてください:導入手順を順番に並べ、各ステップに完了条件を付けています。この文書は npm パッケージにも同梱され、`node_modules/vite-plugin-white-label/docs/ai-integration.md` にあります。

## Examples

[`examples/`](./examples) に Vue と React の動作する demo があります。さらに [`examples/vue-unocss`](./examples/vue-unocss) は Tailwind の代わりに UnoCSS を使った Vue の demo です。いずれも同じ小さなサイトで、見た目がまったく異なる3つのブランドを持ち、合わせて上記のすべての機能を使っています:

| ブランド   | 作り方                                                                                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base`     | 完全なブランド:トップバーの `Layout`、footer、logo、デザイントークン、`brand.json`、空の `extra-router`                                                                           |
| `client-a` | `extends: "base"`:独自の `Layout`(大きな hero、浮いたピル型ナビゲーション)、logo、トークン、`brand.json` を持ち、`extra-router` で `/promo` ページを追加。footer は base を継承   |
| `client-b` | `vite-brand create client-b --from base --isolate` で作成:`extends` のない完全なコピーを、footer のないダークなサイドバーレイアウトに作り替え、独自の `public/favicon.svg` を持つ |

各機能の使用箇所:

- `@brand-components` はレイアウトと footer。`App` は `<Layout>` を描画するだけなので、ページの枠全体を各ブランドが決める。`@brand-assets` は logo、`@brand-router` はブランド専用ページ
- `@brand/brand.json` は各ブランドの名前、サポートメール、機能フラグ。フラグの1つで `/pricing` ページを追加し、もう1つで debug パネルを表示
- 各ブランドの `tailwind.css` にある Tailwind v4 `@theme` トークン:ブランドカラー、見出しフォント、カードの角丸(`bg-brand`、`font-display`、`rounded-card` など)。共通ページもブランドに合わせて変わる。`vue-unocss` では同じトークンを各ブランドの `theme.css` に CSS 変数として置き、`uno.config.ts` で一度だけ名前を付ける
- `aliases` オプション(`@shared`)、ブランドファイルからも使用
- `DEV`:debug パネルは dev server でのみ読み込まれ、ビルドには含まれない
- `virtual:white-label`:debug パネルが現在のブランドと継承元を表示。型は `tsconfig.app.json` の `vite-plugin-white-label/client` から
- タブのタイトルは `config.jsonc` の `title`、`client-b` の favicon はブランド独自の `public/`
- ブランドごとの型チェック:`tsconfig.app.json` の `@brand` paths は `base` を指し、他のブランドは `vite-brand create` が生成した `tsconfig.brand-<name>.json` でチェック。`pnpm typecheck` で3ブランドすべてを確認

```bash
pnpm install && pnpm build                # examples はこのリポジトリでビルドした plugin を使用
cd examples/vue                           # または examples/react、examples/vue-unocss
pnpm brand switch base && pnpm dev        # VITE_BRAND を .env.development に書き込む
pnpm brand switch client-a && pnpm dev    # ブランドの切り替えを確認
pnpm brand build base client-a client-b   # ブランドごとに dist/<brand>/ へサイトを出力
pnpm typecheck                            # すべてのブランドを型チェック
```

## License

[0BSD](./LICENSE) — 使用・改変・配布(商用および非公開ソースでの利用を含む)を自由に行えます。ライセンス表示の保持義務やその他の付帯条件は一切ありません。
