# ピクセルオフィス（Pixel Office）

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

ピクセルオフィスは、等角投影のピクセルアートシーンで Orca のワークスペースと Agent の状態を表示するプラグインです。Orca ホストからワークスペース、Agent、セッション情報を取得し、ローカルの Orca CLI で worker のタスク名と親子関係を補います。パネルでは状態の絞り込み、詳細表示、ターミナルへのフォーカス、ワークスペースを開く操作ができます。

![Pixel Office ボットアバタープレビュー](preview-bot-avatars.jpg)

![ピクセルオフィスのダークモードプレビュー](preview-dark.jpg)

Bots と Projects の2フロア構成、状態フィルター、ミニマップを備えたダークモード表示。

![ピクセルオフィスのプレビュー](preview.png)

上の画像はプラグインパネルのプレビューです。

![メイン Agent とサブ Agent の接続](preview-agent-links.png)

メイン Agent とサブ Agent は同じ色の破線で結ばれ、タスクの親子関係を示します。

<p align="center">
  <a href="https://github.com/wallowbear/orca-pixel-office">
    <img src="./star-banner.ja.svg" width="800" alt="orca-pixel-office に GitHub Star を贈る" />
  </a>
</p>

## リリース版のインストール

Orca のプラグイン設定で Git URL からのインストールを選び、次を入力します。

```text
https://github.com/wallowbear/orca-pixel-office#v0.2.27
```

または CLI を使います。

```bash
orca plugin install wallowbear/orca-pixel-office@v0.2.27
```

Orca の案内に従って権限を確認・承認してから、プラグインを有効にしてください。公開インストール時のプラグイン ID は `wallowbear.pixel-office` です。

## 機能

- Canvas のピクセルアートオフィスにワークスペースと Agent を表示し、状態ごとに役割とアニメーションを変えます。
- すべて、作業中、確認待ち、待機で絞り込めます。状態には完了とエラーも含まれます。
- キャラクターを選ぶと状態、ワークスペース、ブランチ、タスク名を確認でき、ターミナルにフォーカスしたりワークスペースを開いたりできます。
- ロックを解除するとキャラクター、区画、立て札を移動でき、区画のサイズも変更できます。テーマは Orca に合わせるか手動で切り替えられます。
- Agent の状態やワークスペースの変更を監視し、パネルのスナップショットを更新します。
- 初期表示は英語です。言語メニューから英語、簡体字中国語、日本語を選べます。選択した言語はローカルに保存され、次回起動時にも引き継がれます。ユーザーが入力したタスク文は原文のまま表示し、自動翻訳しません。

## 開発とローカルインストール

リポジトリのルートで次のコマンドを実行します。現在のディレクトリを使うため、ローカルの絶対パスは不要です。

```bash
# プラグインを検証
orca plugin validate .

# ローカル Orca に合った型を生成して TypeScript を確認
orca plugin types .
npm ci
npm run typecheck

# 確認後に開発用依存関係を削除（Orca のフォルダ検証は node_modules のシンボリックリンクも走査します）
rm -rf node_modules

# 開発モードで読み込む（初回は Orca の案内に従って権限を承認）
orca plugin dev load .

# Orca でパネルを開く
orca plugin open local.pixel-office
```

必要な Orca のバージョンは `>=1.4.259` です。開発中にファイルを変更した場合は、Orca の開発プラグイン手順で再読み込みしてください。

## 権限とプライバシー

プラグインは `trusted-worker` として、現在のユーザー権限を持つ独立したローカル Node.js プロセスで動作し、次の Orca 権限を宣言します。

- `workspace:read`：ワークスペース一覧と現在のワークスペース情報を読み取ります。
- `agent:read`：状態と詳細の表示に使うため、各ワークスペースの Agent とセッション名を読み取ります。
- `workspace:write`：ユーザーがキャラクターを選ぶと、対応するターミナルにフォーカスするかワークスペースを開きます。
- `history:read`：パネル内でプロジェクトとボットのセッション履歴を一覧します。
- `agent:launch`：まだ開いていないセッションを続けます。

macOS でプロジェクトのチャットを選ぶと、Orca Computer Use で Orca 内のアクセシビリティラベルを検索し、タイトルが一意のタブをクリックします。アクセシビリティ権限が必要です。スクリーンショットは取得しません。

worker は機能を支えるため、次のローカル Orca データとコマンドも使用します。

- Orca のタブですでに開いているボットチャットを判定するため、`listOpenSessionIds()` は Node.js SQLite の `{ readOnly: true }` オプションで `~/Library/Application Support/orca/agent-session-domain.db` を読み取り専用で開きます。`agent_session_tabs.session_id` と関連する `agent_session_records.record_json` の provider handle メタデータだけを読み取り、会話内容は読み取らず、データベースも変更しません。ボットチャットがタブで開いているか調べる公開 Host API がないため、このローカル読み取りを使っています。パスは現在 macOS 専用で、ほかの OS ではこの判定は空のセットにフォールバックします。公開 Host API が利用可能になれば、そちらへの移行を予定しています。
- Agent のタスク名と親子関係を補うため、ローカルで `orca worktree ps --since 7d --json` を実行します。
- ボットのワークスペースでは、ボットのアバターと色を表示するため、ローカルの `~/.orca/bots/<bot>/bot.json` を読み取ります。カスタムアップロード画像の場合は同じディレクトリの `avatar.{png,webp,jpg,jpeg,gif}` も読み取り、macOS では `sips` で小さなサムネイルに縮小してパネルへ渡します。
- ユーザーがボットチャットの続行を選択した場合に限り、ローカルで `orca bot chats open ... --focus --json` を実行して Orca でチャットを開きます。

パネルはレイアウトとキャラクター位置をブラウザーの `localStorage` に保存します。これらのデータベース、ファイル、CLI 操作はローカルで実行されます。リポジトリにネットワークへのアップロード処理はありません。ワークスペース、Agent、セッション情報はローカルでの表示と操作に使います。

## 公開情報

- バージョン：`0.2.27`
- GitHub Topics：`orca-plugin`、`pixel-art`、`agent-dashboard`、`workspace`
- Git タグ：`v0.2.27`（マニフェストのバージョンと一致）。今後のリリースではバージョンを更新し、新しいタグを公開してください。

公開 GitHub リポジトリへのコードの push、`orca-plugin` Topic の追加、バージョンタグの push 後、Orca コミュニティディレクトリが掲載可否を自動確認します。[公式公開ガイド](https://orca.dev/docs/plugins/publish)を参照してください。公開インストール時のプラグイン ID は `<GitHub リポジトリ所有者>.pixel-office` です。`local.pixel-office` はローカルフォルダーの読み込み専用です。

以前の開発版は `local.orca-pixel-office` を使用していました。この版では Orca が予約している `orca-` 接頭辞を削除しています。旧版がまだ動作している場合は、Orca のプラグイン設定で旧開発版を無効にしてから新版を読み込んでください。

## ライセンス

このプロジェクトは Apache License 2.0 の下で公開されています。詳細は [LICENSE](LICENSE) を参照してください。
