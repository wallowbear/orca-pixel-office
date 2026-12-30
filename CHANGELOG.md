# 更新日志

## 0.2.29 - 2026-12-30

- **GitHub Star:** Added a compact animated `GitHub Star` button to the panel filter bar and added animated pixel-office Star banners (`star-banner.svg`, `star-banner.zh-CN.svg`, `star-banner.ja.svg`) to the English, Simplified Chinese, and Japanese READMEs.
- **GitHub Star：** 在面板筛选栏右侧新增轻量动效 `GitHub Star` 按钮（支持点击打开仓库与双主题/多语言适配），并为中、英、日三语 README 新增动态像素小办公室 Star 横幅。
- **GitHub Star：** パネルのフィルターバー右側に控えめなアニメーション付き `GitHub Star` ボタンを追加し、英語・簡体字中国語・日本語の README にアニメーション付きピクセルオフィスの Star バナーを追加しました。

## 0.2.28 - 2026-12-29

- **Floor color:** Custom floor colors are no longer darkened in night mode and now match the selected color directly.
- **地板配色：** 移除夜间模式下对自定义地板颜色的压暗叠加，直接使用设置的颜色。
- **床の色：** ナイトモードでカスタムの床の色を暗くしないようにし、設定した色をそのまま表示するようにしました。

## 0.2.27 - 2026-12-28

- **Machine selection:** Fixed an error when reselecting remote machines. Approve the plugin’s own storage permission (`storage:own`) to save your choices across reloads.
- **机器选择：** 修复取消勾选远端机器后无法重新勾选的问题。升级时请允许插件使用自身存储（`storage:own`），以便重载后保留选择。
- **端末の選択：** リモート端末の選択を解除すると再選択できなくなる問題を修正しました。再読み込み後も選択を保持するには、更新時にプラグイン専用のストレージ権限（`storage:own`）を許可してください。

## 0.2.26 - 2026-12-28

- **Machine selection:** Pixel Office reads only this computer by default. Select remote environments in the compact toolbar to enable polling. Your choices are saved.
- **机器选择：** 默认只读取本机。可在顶部工具栏逐台勾选远端环境，取消勾选后停止轮询。插件会记住选择。工具栏已精简，隐藏仅配置 SSH 的主机。
- **端末の選択：** 初期設定ではこの端末のみを読み込みます。上部のツールバーでリモート環境ごとに自動更新を切り替えられます。選択内容は保存されます。

## 0.2.25 - 2026-12-26

- **Layout:** Rearranging seats groups agents by room and distributes rooms evenly across each platform. Platforms move only when they overlap.
- **布局：** 重排时按区块连续排座，根据大地块宽高均匀分布区块。仅在大地块重叠时调整位置。
- **レイアウト：** 再配置時に部屋ごとに座席を詰め、区画の幅と高さに合わせて部屋を均等に配置します。区画は重なる場合のみ移動します。

## 0.2.24 - 2026-12-26

- **Remote hosts:** Each host has separate Bot and Project islands with 12 floor colors. Remote characters follow open sessions. On macOS, two-way focus uses Orca’s visible tabs and requires Accessibility permission.
- **远端主机：** 每台主机分别展示 Bot 岛和项目岛，提供 12 种地板配色。角色数量随远端会话更新。macOS 上可在角色和聊天标签之间双向对焦，需开启辅助功能权限，识别结果取决于当前可见的标签和对话内容。
- **リモートホスト：** ホストごとに Bot とプロジェクトの島を分け、床の色を 12 色から選べます。キャラクター数は開いているセッションに合わせて更新されます。macOS での双方向フォーカスには、表示中のタブとアクセシビリティ権限が必要です。

## 0.2.23 - 2026-12-23

- **Persist camera zoom & pan across panel switches:** Saved the user's camera position and zoom level (`x`, `y`, `zoom`, `userMoved`) to `localStorage` so switching to another panel and back preserves the previous zoom level and view until manually reset.
- **切换面板保持缩放与视角：** 将用户的镜头位置与缩放比例（`x`、`y`、`zoom`、`userMoved`）持久化到 `localStorage`，切到其他面板再切回时保持原有的缩放大小与位置，点击重置视角时清除。
- **パネル切り替え時のズーム・位置を保持：** ユーザーのカメラ位置とズーム倍率（`x`、`y`、`zoom`、`userMoved`）を `localStorage` に保存するようにし、他のパネルに切り替えて戻った際も元のズーム倍率と表示位置を維持するようにしました（リセットボタン押下時にクリア）。

## 0.2.22 - 2026-12-23

- **Command link cleanup & store visuals:** Automatically clean up completed or idle command links and revalidate active links on refresh; updated the primary preview screenshot (`preview-bot-avatars.jpg`) and replaced `cover.png` with a single-view 16:10 pixel office cover.
- **命令连线自动清理与商店视觉更新：** 自动清理已完成或空闲状态的命令连线，并在刷新时重新校验有效连线；更新主预览截图（`preview-bot-avatars.jpg`），并将插件商店封面（`cover.png`）替换为单张 16:10 完整像素办公室视图。
- **命令リンクの自動整理とストア画像更新：** 完了または待機状態になった命令リンクを自動的に整理し、更新時に有効なリンクを再検証するようにしました。あわせてメインプレビュー画像（`preview-bot-avatars.jpg`）を更新し、カバー画像（`cover.png`）を単一ビューの 16:10 ピクセルオフィス画像に差し替えました。

## 0.2.21 - 2026-12-23

- **Preserve zoom on focus and status filter:** Focusing a character or applying a status filter now preserves the current zoom level and only pans the camera to center the target character(s) and their connected links.
- **聚焦与状态筛选保持当前缩放：** 聚焦角色或切换状态筛选时不再自动缩放，仅平移镜头将目标角色及其连线关联成员居中显示。
- **フォーカス・状態フィルター時に現在のズームを維持：** キャラクターへのフォーカスやステータスフィルター適用時にズーム倍率を変更せず、対象キャラクターと接続されたメンバーが中央に収まるようパン移動のみ行うようにしました。

## 0.2.20 - 2026-12-23

- **Custom Bot avatars & layout stability:** Added support for custom uploaded Bot avatars via a cached thumbnail RPC (downscaled locally via `sips` on macOS to stay well under the IPC limit), locked platform and zone origins with compact sizing and stabilized seat positions, and moved the command target picker banner to the bottom of the stage.
- **自定义 Bot 头像与布局稳定：** 支持通过带缓存的缩略图 RPC 显示 Bot 自定义上传头像（macOS 上本地通过 `sips` 压缩以控制 IPC 体积）；锁定平台与区域原点，保持紧凑尺寸并稳定座位排布；将命令目标选择横幅移至画布底部。
- **カスタム Bot アバターとレイアウト安定化：** キャッシュ付きサムネイル RPC によりカスタムアップロードの Bot アバター表示に対応しました（macOS では `sips` でローカル縮小）。また、プラットフォームとゾーンの原点を固定してコンパクトなサイズと座席配置を安定させ、命令対象選択バナーをステージ下部へ移動しました。

## 0.2.19 - 2026-12-22

- **Command advanced settings:** Moved Agent, launch mode (`Chat` / `Terminal`), and new model / reasoning effort selection into a collapsible `Advanced Settings` section for spawning characters (Project zones, Bot zones, idle workspaces, and empty Bots). Defaults follow the source character's Agent and launch mode with default model; expanding loads available models via `orca agent models` and also supports custom model IDs. Fixed follow-up commands to Bot characters running in terminal mode so they send to the terminal instead of spawning a new chat.
- **命令高级设置：** 将「新建小人使用的 Agent」、「启动方式（聊天 / 终端）」以及新增的「模型 / 推理强度」选择收入默认折叠的「高级设置」区块，适用于项目区块、Bot 区块、空闲工作区与空 Bot 小人。默认与源头小人的 Agent 和启动方式保持一致、模型默认跟随配置；展开后按需加载 `orca agent models` 列表，并支持手动输入自定义模型 ID。修复向终端模式启动的 Bot 小人续发命令时误开新对话的问题。
- **命令の詳細設定：** 新規キャラ起動時の Agent、起動モード（チャット／ターミナル）、および新設のモデル／推論レベル選択を折りたたみ式の「詳細設定」セクションにまとめました（プロジェクトゾーン、Bot ゾーン、待機ワークスペース、空 Bot に対応）。初期値は送信元の Agent と起動モードに合わせ、モデルはデフォルトに従います。展開時に `orca agent models` から一覧を取得し、カスタムモデル ID の手入力にも対応しました。ターミナルモードで起動した Bot キャラへの追加入力が新規チャットになる不具合も修正しました。

## 0.2.18 - 2026-12-21

- **Command dispatch:** Added `⇧ Shift` drag-to-command and a detail card `Command` button to dispatch tasks to existing characters, Bot zones, or Project zones, with persisted orange arcs and a Chat / Terminal launch mode toggle (defaulting to Chat). Fixed the Shift hover hint overlap, removed dangling arcs when a targeted character is deleted, and gave the command dialog a solid white background in light mode (card surface in dark mode).
- **下达命令连线：** 新增 `⇧ Shift` 拖拽连线命令与详情卡「命令」按钮，支持向已有小人、Bot 区块和项目区块派发任务并绘制橙色命令连线；项目区块与空闲工作区新增「聊天 / 终端」启动方式切换（默认聊天）。修复 Shift 提示气泡遮挡详情卡、目标小人删除后橙色虚线悬空指向房间中心，以及浅色主题下命令弹窗背景透明的问题（现为纯白背景）。
- **命令送信と接続線：** `⇧ Shift` ドラッグまたは詳細カードの「命令」ボタンから既存キャラ・Bot ゾーン・プロジェクトゾーンへタスクを送信できる機能を追加し、新規起動時のチャット／ターミナル切り替え（初期値：チャット）に対応しました。Shift ヒントの重なり、削除済みキャラへの残存ライン、ライトテーマでモーダル背景が透明になる不具合を修正しました。

## 0.2.17 - 2026-12-21

- Fixed missing parent–subagent links when agents change order. On macOS, characters and task boards can focus uniquely named project chat tabs using Orca Computer Use with Accessibility permission.
- 修复会话排序变化导致的父子 Agent 连线消失。macOS 上点击人物或白板可跳转到标题唯一的项目聊天标签页，需要授予 Orca 辅助功能权限。
- エージェントの並び順が変わると親子の接続線が消える問題を修正しました。macOS ではキャラクターやボードからタイトルが一意のプロジェクトチャットに移動できます。Orca のアクセシビリティ権限が必要です。

## 0.2.16 - 2026-12-21

- **Marketplace cover and icon:** Added a dedicated 16:10 landscape cover (`cover.png`, 1600×1000) showcasing light and dark themes side by side, plus a square plugin icon (`icon.png`, 256×256).
- **插件商店封面与图标：** 新增 16:10 横版封面图（`cover.png`，1600×1000，并排展示浅色与深色主题）和正方形插件图标（`icon.png`，256×256）。
- **マーケットプレイス用カバーとアイコン：** ライト・ダークテーマを並べて紹介する 16:10 横長カバー画像（`cover.png`、1600×1000）と正方形プラグインアイコン（`icon.png`、256×256）を追加しました。

## 0.2.15 - 2026-12-18

- **Connected-link framing:** When fitting a status filter or focusing on a character with active links (`@mention`, parent-child subagents, or nested workspaces), the camera now frames all connected characters and their overhead arcs together in the viewport.
- **连线人物同屏显示：** 点击状态筛选或聚焦到存在连线（`@mention`、父子子任务、嵌套工作区）的人物时，会自动将所有连线关联的人物及弧线一并缩放居中显示在界面内。
- **接続キャラの同時表示：** ステータスフィルターやフォーカス時に対象キャラクターへ接続線（`@mention`、親子サブエージェント、ネストされたワークスペース）がある場合、接続されたすべてのキャラクターと弧線をまとめて画面内に収めるよう調整します。

## 0.2.14 - 2026-12-18

- **Filter camera fit:** Clicking a status filter (`Working`, `Needs You`, `Idle`) smoothly zooms and centers the map so all matching characters and whiteboards appear together in the viewport; clicking `All` smoothly fits the full office.
- **筛选视角自适应：** 点击状态筛选按钮（忙碌 / 等你 / 待命）时，地图会平滑缩放并居中，让所有符合条件的小人与任务白板同时完整显示在画面中央；点击「全部」时平滑恢复全局视图。
- **フィルター自動フィット：** ステータスフィルター（作業中 / 確認待ち / 待機）をクリックすると、該当するすべてのキャラクターとホワイトボードが画面中央に収まるようマップを滑らかにズーム・中央合わせします。「すべて」をクリックすると全体表示に戻ります。

## 0.2.13 - 2026-12-18

- **Privacy disclosure:** Document local read-only Orca SQLite metadata reads, bot configuration reads, and local bot chat CLI actions in all README languages.
- **隐私披露：** 在各语言 README 中说明本机只读读取 Orca SQLite 元数据、读取 Bot 配置，以及本机 Bot 聊天 CLI 操作。
- **プライバシー開示：** 各言語の README に、Orca SQLite メタデータのローカル読み取り専用アクセス、ボット設定の読み取り、ローカルのボットチャット CLI 操作を記載しました。

## 0.2.12 - 2026-12-18

- **Recent updates:** The list is collapsed by default. An explicitly saved expanded state is still restored.
- **最近更新：** 列表默认收起；如果用户之前明确展开过，仍会恢复展开状态。
- **最近の更新：** リストはデフォルトで折りたたまれます。明示的に展開した状態は引き続き復元されます。

## 0.2.11 - 2026-12-17

- **Seats:** Adding or removing a task leaves everyone else where they are. A new character takes an empty seat in their own area, or a new row in that area. A new area is placed beside or after the existing ones. A workspace keeps the same seat when it switches between idle and working.
- **座位：** 任务加入或离开时，其他人留在原地。新人补进自己区域内的空位，满了才在这块区域加一排。新区域排在现有区域旁边或后面。同一个工作区在待命和忙碌之间保持同一个座位。
- **座席：** タスクの追加や削除で、ほかの人物は動かない。新しい人物は自分の区画の空きに入り、満席ならその区画に列を足す。新しい区画は既存の横か後ろに置く。ワークスペースは待機と作業中の切り替えでも同じ座席を保つ。

## 0.2.10 - 2026-12-17

- **Status filter:** Clicking Busy, Needs you, or Idle keeps everyone in place. Matching characters and their whiteboards stay fully visible and draw on top inside their own zone. Everyone else, including their whiteboards, drops to 20% opacity. All restores the previous look. Signposts do not change.
- **状态筛选：** 点击忙碌、等你或待命时，所有人留在原地。符合的人和他们的白板保持全亮，并在自己的区块里画到最上层。其他人连同白板降到 20% 透明。点全部后恢复。指示牌柱子不变。
- **状態フィルター：** 作業中・対応待ち・待機を押しても全員はその場に残る。一致した人物とホワイトボードは不透明のまま、自分の区画内で最前面に描く。それ以外の人物とホワイトボードは 20% の透明度になる。すべてで元に戻る。サインポールは変えない。

## 0.2.9 - 2026-12-17

- **History:** In project and bot session history, a person already on the floor gets a Focus button that moves the camera to that character. A session that is not on the floor can still continue the task. Requires Orca >=1.4.259.
- **历史：** 项目和 Bot 的会话历史里，人已经在场上时显示「聚焦」，点击后镜头移到这个角色。不在场上的会话仍可继续任务。需要 Orca >=1.4.259。
- **履歴：** プロジェクトとボットのセッション履歴で、すでにフロアにいる人物には「フォーカス」を出し、クリックでそのキャラクターへ寄る。フロアにいないセッションは引き続きタスクを再開できる。Orca >=1.4.259 が必要。

## 0.2.8 - 2026-12-17

- **Recent updates:** A 70% transparent list of every character's latest status, with search, bot avatars, and a collapse control. Click a row to focus that character. The minimap uses the same transparency and can collapse too.
- **最近更新：** 70% 透明的列表展示全部角色的最新状态，可搜索、显示 Bot 头像，并可收起。点击一行聚焦该角色。小地图同样 70% 透明，也可收起。
- **最近の更新：** 全キャラクターの最新状態を 70% 透明のリストで表示。検索、ボットアバター、折りたたみに対応。行をクリックするとそのキャラクターに寄る。ミニマップも同じ透明度で折りたためる。

## 0.2.7 - 2026-12-17

- **Store listing:** Updated the cover and first screenshot (bot avatars with mention and workspace links).
- **商店展示：** 更新封面与首张截图（Bot 头像、@ 连线与工作区连线）。
- **ストア表示：** カバーと1枚目のスクリーンショットを更新（ボットアバター、メンション線、ワークスペース線）。

## 0.2.6 - 2026-12-17

- **Store listing:** New cover and first screenshot showing bots with their own Orca avatars.
- **商店展示：** 新封面与首张截图，展示使用自身头像的 Bot。
- **ストア表示：** 自身のアバターを使うボットを示す新しいカバーと1枚目のスクリーンショット。

## 0.2.5 - 2026-12-17

- **Links:** A solid line joins nested workspaces while they stay together, with dots at both ends. @mentioning a bot draws an arrow toward that bot. Nested workspace characters are smaller than their parent workspace.
- **连线：** 嵌套工作区在还靠在一起时用实线连接，两端有圆点。@ 某个 bot 会画出指向它的箭头。子工作区的角色比父工作区更小。
- **接続：** 入れ子のワークスペースが近くにあるあいだは両端に点のある実線で結ぶ。bot を @ するとその bot へ矢印を引く。子ワークスペースのキャラクターは親より小さい。

## 0.2.4 - 2026-12-17

- **License:** Relicensed from MIT to Apache-2.0.
- **开源协议：** 由 MIT 改为 Apache-2.0。
- **ライセンス：** MIT から Apache-2.0 に変更。

## 0.2.3 - 2026-12-17

- **Bot avatars:** Bots now use their own Orca mascot avatar (and color) as their head in the office.
- **机器人头像：** 办公室中的 Bot 使用其在 Orca 中设置的吉祥物头像与底色作为头部，更易对应。
- **ボットアバター：** オフィス内のボットが Orca で設定した自身のマスコットアバターと色を頭部に表示。

## 0.2.2 - 2026-12-16

- **Store listing:** Added cover image and screenshots (`preview-dark.jpg`, `preview.png`, `preview-agent-links.png`) to `orca-plugin.json` and synced README previews.
- **商店展示：** 为 `orca-plugin.json` 添加封面图与三张预览截图（深色主题、暖色主题、Agent 连线），并同步更新三语 README。
- **ストア表示：** `orca-plugin.json` にカバー画像と3枚のスクリーンショットを追加し、3言語の README を同期。

## 0.2.1 - 2026-12-16

- **English:** Set English as the default UI language; added English, Simplified Chinese, and Japanese switching with local persistence.
- **简体中文：** 默认界面语言设为英语；新增英语、简体中文和日语切换，并在本机保存语言选择。
- **日本語：** UI の初期言語を英語に変更。英語、簡体字中国語、日本語の切り替えとローカル保存に対応。
- **Docs:** Added synchronized English, Simplified Chinese, and Japanese READMEs with installation guidance and screenshots.
- **文档：** 新增内容一致的英文、简体中文和日文 README，包含安装说明和截图。
- **ドキュメント：** インストール案内とスクリーンショットを揃えた英語・簡体字中国語・日本語の README を追加。

## 0.2.0 - 2026-12-16

- 初始发布准备版本。
- 展示 Orca 工作区与 Agent 状态，支持筛选、详情查看和跳转。
- 提供可调整布局的像素办公室面板。
