# 像素小办公室（Pixel Office）

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

像素小办公室是一个 Orca 插件，用等距像素场景展示 Orca 工作区和 Agent 状态。插件从 Orca 主机读取工作区、Agent 和会话信息，并通过本机 Orca CLI 补充 worker 的任务标题及父子关系。面板支持筛选状态、查看详情、聚焦终端或打开工作区。

![Pixel Office Bot 头像预览](preview-bot-avatars.jpg)

![像素小办公室深色主题预览](preview-dark.jpg)

深色主题下的双层 Bots 与 Projects 区域、状态筛选及小地图视图。

![像素小办公室预览](preview.png)

上图为插件面板预览。

![主 Agent 与子 Agent 的连线状态](preview-agent-links.png)

主 Agent 与子 Agent 通过同色虚线连接，直观展示任务的父子关系。

<p align="center">
  <a href="https://github.com/wallowbear/orca-pixel-office">
    <img src="./star-banner.zh-CN.svg" width="800" alt="给 orca-pixel-office 点个 GitHub Star" />
  </a>
</p>

## 安装已发布版本

在 Orca 的插件设置中选择从 Git URL 安装，输入：

```text
https://github.com/wallowbear/orca-pixel-office#v0.2.27
```

或使用 CLI：

```bash
orca plugin install wallowbear/orca-pixel-office@v0.2.27
```

按 Orca 提示检查并批准权限后启用插件，公开安装的插件标识为 `wallowbear.pixel-office`。

## 功能

- 在 Canvas 像素办公室中显示工作区和 Agent，并按状态区分角色和动画。
- 按全部、忙碌、等你、待命筛选；状态也包括刚完成和异常。
- 选择角色查看状态、工作区、分支和任务标题，并聚焦对应终端或打开工作区。
- 可解锁调整角色、平台和标牌的位置及平台尺寸；主题可跟随 Orca 或手动切换。
- 监听 Agent 状态和工作区变更事件，更新面板快照。
- 默认界面语言为英语，可在顶部菜单切换英语、简体中文和日语；语言选择保存在本机，下次打开时继续使用。用户提供的任务文本按原文显示，不会自动翻译。

## 开发与本地安装

在仓库根目录运行以下命令。路径使用当前目录，因此无需写入本机绝对路径：

```bash
# 校验插件
orca plugin validate .

# 生成与本机 Orca 匹配的类型并检查 TypeScript
orca plugin types .
npm ci
npm run typecheck

# 检查后移除开发依赖；Orca 文件夹检查会扫描 node_modules 的符号链接
rm -rf node_modules

# 开发模式加载（首次加载按 Orca 提示确认权限）
orca plugin dev load .

# 在 Orca 中打开面板
orca plugin open local.pixel-office
```

插件要求 Orca `>=1.4.259`。开发过程中修改文件后，按 Orca 的开发插件流程重新加载以查看更新。

## 权限与隐私

插件使用 `trusted-worker` 执行配置，在本机独立 Node.js 进程中以当前用户权限运行，并声明以下 Orca 能力：

- `workspace:read`：读取工作区列表与当前工作区上下文。
- `agent:read`：读取各工作区 Agent 和会话标题，用于显示状态与详情。
- `workspace:write`：用户选择角色后，聚焦其终端或打开对应工作区。
- `history:read`：在面板内列出项目与 Bot 的会话历史。
- `agent:launch`：继续一个尚未打开的会话。

在 macOS 上点击项目聊天时，插件通过 Orca Computer Use 读取 Orca 内匹配的辅助功能标签，点击标题唯一的聊天标签页。此功能需要辅助功能权限，调用时关闭截图。

worker 还会使用以下本地 Orca 数据和命令：

- 为标记已在 Orca 标签页中打开的 Bot 聊天，`listOpenSessionIds()` 会通过 Node.js SQLite 的 `{ readOnly: true }` 选项只读打开 `~/Library/Application Support/orca/agent-session-domain.db`。它仅读取 `agent_session_tabs.session_id` 和关联的 `agent_session_records.record_json` 提供方句柄元数据，不读取对话内容，也不修改数据库。由于目前没有公开 Host API 可查询 Bot 聊天是否已在标签页打开，因此使用这项本机读取。该路径目前仅适用于 macOS；其他系统会将这项检查视为空集合。若未来提供公开 Host API，我们计划改用该 API。
- 在本机运行 `orca worktree ps --since 7d --json`，补充 Agent 任务标题与父子关系。
- 对 Bot 工作区，读取本机 `~/.orca/bots/<bot>/bot.json`；若使用自定义上传头像，则读取同目录下的 `avatar.{png,webp,jpg,jpeg,gif}`（在 macOS 上通过 `sips` 压缩为小尺寸缩略图后传给面板），以显示 Bot 头像与颜色。
- 仅当用户选择继续 Bot 聊天时，才会在本机运行 `orca bot chats open ... --focus --json`，在 Orca 中打开该聊天。

插件界面将布局和角色位置保存在浏览器 `localStorage` 中。上述数据库、文件和 CLI 操作均在本机执行。仓库未配置网络上传逻辑；工作区、Agent 和会话数据用于本机面板展示与交互。

## 发布信息

- 版本：`0.2.27`
- GitHub Topics：`orca-plugin`、`pixel-art`、`agent-dashboard`、`workspace`
- Git 标签：`v0.2.27`，对应清单中的版本。后续更新需修改版本并发布新标签。

代码推送到公开 GitHub 仓库、添加 `orca-plugin` Topic 并推送版本标签后，Orca 社区目录会自动检查收录。参见[官方发布说明](https://orca.dev/docs/plugins/publish)。公开安装时插件标识为 `<GitHub 仓库所有者>.pixel-office`，`local.pixel-office` 仅用于本地文件夹加载。

旧开发版使用 `local.orca-pixel-office`，本版已移除官方保留的 `orca-` 前缀。若旧版仍在运行，请在 Orca 插件设置中停用旧开发副本后加载新版。

## 许可证

本项目采用 Apache License 2.0，详见 [LICENSE](LICENSE)。
