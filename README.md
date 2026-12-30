# Pixel Office

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

Pixel Office is an Orca plugin that visualizes Orca workspaces and agents in an isometric pixel-art scene. It reads workspace, agent, and session information from the Orca host, and supplements worker task titles and parent-child relationships with the local Orca CLI. The panel can filter status, show details, focus a terminal, or open a workspace.

![Pixel Office bot avatars preview](preview-bot-avatars.jpg)

![Pixel Office dark mode preview](preview-dark.jpg)

Dark mode view with multi-floor Bots and Projects zones, status filters, and minimap.

![Pixel Office preview](preview.png)

The image above shows the plugin panel.

![Main agent and subagent links](preview-agent-links.png)

Dashed lines connect main agents and subagents in the same color to show their task relationships.

<p align="center">
  <a href="https://github.com/wallowbear/orca-pixel-office">
    <img src="./star-banner.svg" width="800" alt="Star orca-pixel-office on GitHub" />
  </a>
</p>

## Install a release

In Orca's plugin settings, choose installation from a Git URL and enter:

```text
https://github.com/wallowbear/orca-pixel-office#v0.2.27
```

Or use the CLI:

```bash
orca plugin install wallowbear/orca-pixel-office@v0.2.27
```

Review and approve permissions when Orca prompts you, then enable the plugin. Its public installation ID is `wallowbear.pixel-office`.

## Features

- Shows workspaces and agents in a Canvas pixel-art office, with status-based roles and animations.
- Filters by all, working, needs you, and idle; statuses also include done and error.
- Selects a character to view its status, workspace, branch, and task title, then focus its terminal or open its workspace.
- Unlocks movement of characters, platforms, and signposts and resizing of platforms; the theme can follow Orca or be changed manually.
- Listens for agent status and workspace changes and refreshes the panel snapshot.
- Defaults to English, with English, Simplified Chinese, and Japanese available in the language menu. The selection is saved locally and restored on the next launch. User-provided task text is shown as received and is not translated.

## Development and local installation

Run these commands from the repository root. They use the current directory, so no absolute local path is needed:

```bash
# Validate the plugin
orca plugin validate .

# Generate types matching the local Orca installation and check TypeScript
orca plugin types .
npm ci
npm run typecheck

# Remove development dependencies after checking; Orca folder checks scan node_modules symlinks
rm -rf node_modules

# Load in development mode (approve permissions when prompted on first load)
orca plugin dev load .

# Open the panel in Orca
orca plugin open local.pixel-office
```

The plugin requires Orca `>=1.4.259`. After editing files during development, reload the plugin using Orca's development plugin workflow.

## Permissions and privacy

The plugin runs as `trusted-worker` in a separate local Node.js process with the current user's permissions, and declares these Orca capabilities:

- `workspace:read`: reads the workspace list and current workspace context.
- `agent:read`: reads agents and session titles in each workspace to show status and details.
- `workspace:write`: focuses a terminal or opens the corresponding workspace when the user selects a character.
- `history:read`: lists project and bot session history inside the panel.
- `agent:launch`: continues a session that is not already open.

On macOS, selecting a project chat uses Orca Computer Use to read matching accessibility labels in Orca and click a uniquely named tab. This requires Accessibility permission. Screenshots are disabled.

The worker also uses local Orca data and commands to support these features:

- To mark bot chats that are already open in Orca tabs, `listOpenSessionIds()` opens `~/Library/Application Support/orca/agent-session-domain.db` with Node.js SQLite's `{ readOnly: true }` option. It reads only `agent_session_tabs.session_id` and the associated `agent_session_records.record_json` provider-handle metadata; it does not read conversation contents or modify the database. This local read is used because there is no public Host API for checking whether a bot chat is open in a tab. The path is currently macOS-specific; on other operating systems this check falls back to an empty set. We intend to use a public Host API if one becomes available.
- It runs `orca worktree ps --since 7d --json` locally to supplement agent task titles and parent-child relationships.
- For bot workspaces, it reads the local `~/.orca/bots/<bot>/bot.json` and, for uploaded custom avatars, the local `~/.orca/bots/<bot>/avatar.{png,webp,jpg,jpeg,gif}` image to display the bot's avatar and color (downscaled to a small thumbnail via `sips` on macOS before sending to the panel).
- Only when a user chooses to continue a bot chat, it runs `orca bot chats open ... --focus --json` locally to open that chat in Orca.

The panel stores layout and character positions in browser `localStorage`. These database, file, and CLI operations run locally. The repository has no network upload logic; workspace, agent, and session data are used for local display and interaction.

## Publishing

- Version: `0.2.27`
- GitHub topics: `orca-plugin`, `pixel-art`, `agent-dashboard`, `workspace`
- Git tag: `v0.2.27`, matching the manifest version. Future releases should update the version and publish a new tag.

After pushing the code to the public GitHub repository, adding the `orca-plugin` topic, and pushing a version tag, the Orca community directory automatically checks the plugin for listing. See the [official publishing guide](https://orca.dev/docs/plugins/publish). For public installs, the plugin ID is `<GitHub repository owner>.pixel-office`; `local.pixel-office` is only for loading a local folder.

The old development version used `local.orca-pixel-office`. This version removes the reserved `orca-` prefix. If the old version is still running, disable that development copy in Orca's plugin settings before loading this version.

## License

This project is licensed under the Apache License 2.0. See [LICENSE](LICENSE).
