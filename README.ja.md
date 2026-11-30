[English](README.md) | [日本語](README.ja.md)

<div align="center">

# Saine

**Android Vector Drawable Preview on GitHub**

GitHub の Pull Request 上で Android Vector Drawable XML ファイルを直接プレビューする Chrome 拡張機能です。

</div>

## ✨ 特徴

- 🖼️ **インラインプレビュー** — PR の差分ビューで Vector Drawable XML を SVG 画像として自動描画
- 🔀 **Before / After 比較** — base（変更前）と head（変更後）を横並びで表示
- 🌗 **ライト & ダーク プレビュー** — 各アイコンを明るい背景と暗い背景の両方で表示
- 🔐 **プライベートリポジトリ対応** — ブラウザでログイン中の GitHub セッションを使うため、閲覧できるプライベートリポジトリ（SAML SSO の Organization を含む）もトークン設定なしでプレビュー
- 🔔 **更新通知** — GitHub Releases の新バージョンをチェックしてポップアップで通知
- 🧹 **キャッシュ管理** — ポップアップからワンクリックでプレビューキャッシュをクリア
- 🌐 **多言語対応** — 英語・日本語に対応（ブラウザの言語設定から自動検出）

## 📦 インストール

### GitHub Releases から（推奨）

1. [Releases](../../releases/latest) から最新の `saine-*.zip` をダウンロード
2. ZIP ファイルを展開する
3. Chrome で `chrome://extensions` を開く
4. 右上の **デベロッパーモード** を有効にする
5. **「パッケージ化されていない拡張機能を読み込む」** をクリックし、展開したフォルダを選択

> **注意:** Releases には `.crx` ファイルも公開されていますが、Chrome が `CRX_REQUIRED_PROOF_MISSING` エラーでインストールをブロックする場合があります。その場合は上記の ZIP 方式をお使いください。

### ソースからビルド

```bash
git clone https://github.com/SnowDango/saine.git
cd saine
pnpm install
pnpm build
```

`build/chrome-mv3-prod` を「パッケージ化されていない拡張機能」として読み込んでください。

## 🚀 使い方

1. GitHub 上で Vector Drawable XML ファイル（`drawable/` ディレクトリ内の `.xml` ファイル）を含む Pull Request を開く
2. 拡張機能が自動的にファイルを検出し、コード差分をビジュアルプレビューパネルに置き換えます
3. パネルには **Before（BASE）** と **After（HEAD）** の画像がライト・ダーク両方の背景で表示されます
4. **「コード差分を表示」** をクリックすると元のコード差分表示に切り替えられます

### ポップアップの機能

Saine の拡張機能アイコンをクリックしてポップアップを開きます：

- **🗑 キャッシュをクリア** — キャッシュされたブランチ情報を削除し、ページを再スキャン
- **更新を確認** — GitHub Releases の新バージョンを手動でチェック

### プライベートリポジトリ

設定は不要です。Saine はブラウザでログイン中の GitHub セッションでファイルを読むため、閲覧できるプライベートリポジトリ（SAML SSO の Organization を含む）はトークンなしでプレビューできます。

GitHub の Personal Access Token は任意です。セッションで取得できなかったときに GitHub API での取得を補助するためだけに使います。設定する場合は、拡張機能の設定画面から作成してください：

- **Fine-grained token**（Organization が許可していればおすすめ）— Repository permissions の Contents と Pull requests を Read-only に設定
- **Classic token** — `repo` スコープを選択（SAML SSO の Organization でも使えますが、読み書き権限になります）

設定画面の作成ボタンから開いたタブで 15 分以内に生成したトークンだけを、Saine が自動で保存します（他のタブで作ったトークンは保存しません）。手動で貼り付けることもできます。トークンはこのブラウザにだけ保存され、`api.github.com` にだけ送信されます。

## 🛠️ 開発

```bash
pnpm install
pnpm dev
```

`build/chrome-mv3-dev` を「パッケージ化されていない拡張機能」として読み込んでください。変更は自動的にリロードされます。

### コマンド一覧

| コマンド | 説明 |
|---|---|
| `pnpm dev` | ホットリロード付き開発サーバーを起動 |
| `pnpm build` | プロダクションビルド |
| `pnpm package` | プロダクションビルドを ZIP にパッケージ（先に `pnpm build` を実行） |
| `pnpm test` | テストを実行 |
| `pnpm lint` | ESLint を実行 |
| `pnpm typecheck` | TypeScript の型チェックを実行 |

## 📄 ライセンス

MIT
