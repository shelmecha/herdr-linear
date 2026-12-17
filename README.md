<p align="center">
  <img src="assets/banner.svg" alt="herdr-linear: your Linear issues, board, and worktree agents inside Herdr" width="100%">
</p>

<p align="center">
  <b>Your Linear issues, Kanban board, and git worktree agents, native in Herdr Desktop.</b><br>
  made by <a href="https://github.com/shelmecha">shelmecha</a> · syncs live with <a href="https://github.com/shelmecha/themmey">Themmey</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-8c9cf8?style=for-the-badge&labelColor=1d2136"></a>
  <a href="https://herdr.dev"><img alt="Herdr Desktop 0.1.18+" src="https://img.shields.io/badge/Herdr-0.1.18%2B-5fdcab?style=for-the-badge&labelColor=1d2136"></a>
  <a href="#no-linear-plugin-needed"><img alt="No MCP, API key only" src="https://img.shields.io/badge/MCP-not%20needed-e594bf?style=for-the-badge&labelColor=1d2136"></a>
  <img alt="Windows · macOS · Linux" src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-b9c0e0?style=for-the-badge&labelColor=1d2136">
</p>

<p align="center">
  <sub><b>WORKS WITH</b></sub><br>
  <a href="#works-with-your-agent"><img alt="Claude Code" src="https://img.shields.io/badge/Claude%20Code-272c48?style=flat-square"></a>
  <a href="#works-with-your-agent"><img alt="Codex" src="https://img.shields.io/badge/Codex-272c48?style=flat-square"></a>
  <a href="#works-with-your-agent"><img alt="Antigravity" src="https://img.shields.io/badge/Antigravity-272c48?style=flat-square"></a>
  <a href="#works-with-your-agent"><img alt="Gemini CLI" src="https://img.shields.io/badge/Gemini%20CLI-272c48?style=flat-square"></a>
  <a href="#works-with-your-agent"><img alt="OpenCode" src="https://img.shields.io/badge/OpenCode-272c48?style=flat-square"></a>
  <a href="#works-with-your-agent"><img alt="Cursor" src="https://img.shields.io/badge/Cursor-272c48?style=flat-square"></a>
  <a href="#works-with-your-agent"><img alt="Pi" src="https://img.shields.io/badge/Pi-272c48?style=flat-square"></a>
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#works-with-your-agent">Agents</a> ·
  <a href="#features">Features</a> ·
  <a href="#project-vs-this-space">This space</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="SPEC.md">Spec</a>
</p>

`herdr-linear` brings Linear into [Herdr Desktop](https://herdr.dev) (`0.1.18+`) with Herdr's GPU UI runtime (`gpui-kit` / `gpui-base`). It opens at once from a local cache, runs no background daemons, and adds no MCP context to your agents.

```text
[ Linear panel: issues + inspector ]   [ Kanban board overlay ]   [ Agent: new git worktree ]
```

Open the left sidebar from the toolbar label or `m`. Click the workspace name to switch between configured workspaces, or press `w`. Use the arrows or `j`/`k` to move and Enter to open a row. The toolbar keeps New issue, Board, and Refresh. Each team has Home, Triage,
Issues, Projects, and Views. Triage has its own queue, and the Kanban board
starts with the selected team. Home opens pinned Linear documents in the panel.

## Quickstart

It takes about 60 seconds.

**1. Create a Linear Personal API key.** In Linear, open **Settings → Security & access → Personal API keys → New API key**, and copy the key.

**2. Set `LINEAR_API_KEY`.** Keep the key in an environment variable so that secrets never sit in config JSON.

Windows (PowerShell, persists across restarts):

```powershell
[Environment]::SetEnvironmentVariable("LINEAR_API_KEY", "<your-linear-api-key>", "User")
```

macOS / Linux (`~/.zshrc` or `~/.bashrc`):

```sh
export LINEAR_API_KEY="<your-linear-api-key>"
```

Restart Herdr once after you set a new user environment variable, so that Herdr inherits it.

> **macOS / Linux:** An app that you start from the Dock or an app launcher does not always read your shell startup files. If the panel shows no key, start Herdr from a terminal, or keep the key in a `.env` file and point `linear.json` at it (see [Configuration](#configuration)):
>
> ```json
> { "workspaces": { "personal": { "label": "Personal", "dotenv": "~/.config/herdr-app/linear.env" } } }
> ```

**3. Install the mods.**

Windows (PowerShell):

```powershell
git clone https://github.com/shelmecha/herdr-linear.git
cd herdr-linear
./install.ps1
```

If Windows says that running scripts is disabled, use `powershell -ExecutionPolicy Bypass -File .\install.ps1`.

macOS / Linux:

```sh
git clone https://github.com/shelmecha/herdr-linear.git
cd herdr-linear
sh ./install.sh
```

The installer checks each mod with `herdr-app check` when `herdr-app` is on your `PATH`. When it is not, the installer copies the mods without that check and keeps the previous copies in the mods folder as `.backup-<mod>.<number>` folders. Herdr ignores those folders; delete them when the mods work.

The installer uses the same home folder as Herdr: `HERDR_APP_HOME` when it is set, then `XDG_CONFIG_HOME/herdr-app`, then `~/.config/herdr-app`. The optional `linear.json` goes in that folder too.

**4. Open it in Herdr.** Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run one of these commands:

| Command | What opens |
|---|---|
| **`Linear: Open Issues`** | The issue list, inline inspector, comments, due reminders, and `+ New Issue`. |
| **`Linear: Open Kanban Board`** | The wide 4-column Kanban overlay (`Backlog & Triage`, `Todo`, `In Progress`, `In Review`). |

Optional: dock `"mod": "linear"` in the side `#panel` stack of your Herdr layout.

## No Linear plugin needed

You need **one Linear Personal API key** (`LINEAR_API_KEY`) and nothing else.

| Question | Answer |
|---|---|
| **Do I need an MCP server or model plugin?** | No. `herdr-linear` talks directly from Herdr to `https://api.linear.app/graphql`. You do not configure a Linear MCP server in Claude Code, Codex, Antigravity (`agy`), Gemini CLI, OpenCode, Cursor, or Pi. |
| **How does my agent get the issue?** | Click **Agent** (new git worktree) or **Term** (send to the active terminal). `herdr-linear` puts the issue identifier, title, branch slug, and Markdown description directly into the task prompt of your coding agent. |
| **What does it cost in tokens?** | Zero idle tokens on unrelated chats. |

## Works with your agent

The **Agent** dialog lists each coding agent that is installed on your machine and known to Herdr. These seven have built-in support:

| Agent | CLI | What you can pick |
|---|---|---|
| **Claude Code** | `claude` | Model (`opus`, `sonnet`, `haiku`) and effort (`low` to `max`). |
| **Codex** | `codex` | Model and reasoning effort, read live from `codex debug models`. |
| **Antigravity** | `agy` | Nothing to pick. It starts with its own defaults. |
| **Gemini CLI** | `gemini` | Nothing to pick. It starts with its own defaults. |
| **OpenCode** | `opencode` | Model, read live from `opencode models`. |
| **Cursor** | `cursor-agent` | Model, read live from `cursor-agent --list-models`. |
| **Pi** | `pi` | Model and thinking level, read live from `pi --list-models`. |

Any other agent that Herdr lists still starts from the dialog, with its default model.

## Features

| Feature | What it does |
|---|---|
| **Compact issue list** | Two-line rows show a state symbol and title above the issue ID, local creation date (hover for the year), urgent or high priority, due date, live agent, and project when applicable. Lists show 20 issues per page. Use Previous and Next, or j/k in the main list. Click the magnifier after Backlog or press `/` to search across all pages within the current filters. Results update as you type. Click the magnifier again or press `Esc` to clear and close issue search. All, Due, Todo, Active and Backlog have thin outlines. Hover or select a row to show its actions. In Progress is green, In Review is cyan, and Done is blue. |
| **Projects view and project completion** | Switch between **Issues** and **Projects** in the header (or press `Shift+P`) to browse `All`, `Active`, `Backlog`, `Completed`, and `Canceled` projects with search, collapsible status grouping, progress bars, health/milestone/target-date metadata, and 1-click **Mark Completed**. |
| **Project detail (`Overview` and `Issues`)** | Open any project from the Projects view or an issue's meta line to read its Markdown overview, latest status update, progress summary, and milestones; update **Status**, **Priority**, or **Target Date** inline; mark the project **Completed**; click a milestone to filter its **Issues** tab; or create a pre-filled `+ Issue`. |
| **List filters and grouping** | Status tabs show counts for the current workspace, space, project, and milestone filters. Select Flat, Project, or State directly. The selected project and milestone appear in a chip. Click it to open Project Detail or × to clear both filters. |
| **Issue inspector and threaded comments** | Read Markdown descriptions, related issues, and comments. Click a comment header for a one-line preview or click **Comments** to hide all cards and reach the composer. Herdr remembers the section setting. The title metadata shows workspace, team, project, and milestone. Update **State**, **Priority**, and **Due Date** in one row. The header folder icon opens the project and milestone pane. `↗` opens Linear Web, and the branch icon copies the branch name. |
| **Due presets, 9:00 AM reminders, and toasts** | One click on `Today`, `Tomorrow`, `Next Mon`, `+7d`, or `YYYY-MM-DD` updates the Linear `dueDate`, schedules an `issueReminder` for `09:00` local time on that date (only when that time is more than one minute ahead), updates `shared("linear.dueToday")`, and posts a daily Herdr `notify()` toast. `Clear` removes the due date. Linear has no API to cancel a reminder that is already scheduled. |
| **`+ New Issue` composer (`n`)** | Create issues with Markdown descriptions, team / state / priority / project pickers, due reminders, and `Assign to me`. |
| **Live branch and running-agent detection** | An issue that matches an open Herdr branch or tab shows a live `● Working` spinner or a `● Tab` pill. A click focuses that running space or tab and does not start a duplicate worktree. |
| **Wide Kanban board (`b`)** | A `1060×720` 4-column board that shares live state with the panel (with a standalone GraphQL fallback) and has one-click `Move`, `Inspect`, and `Agent` actions. |
| **[Themmey](https://github.com/shelmecha/themmey) sync** | Shares the WCAG `>= 4.5:1` contrast engine across all **167 dark and light Themmey palettes**. Surfaces, state rings, priority meters, and Markdown blocks update live when you switch themes. |

## Project vs. This space

Linear has **no concept of git repositories**. It organizes cloud issues by **Workspaces**, **Teams**, and **Projects**. Herdr organizes your local coding spaces and worktrees by **git folders on disk**. `herdr-linear` links the two, so that these two things work:

1. **Auto-scoping (`This space`):** When you click between spaces in Herdr, `This space` knows which Linear issues belong to the folder that is open now.
2. **One-click worktrees (`Agent`):** A click on **Agent** for `ENG-142` knows which local git repository to branch from when it creates `worktrees/<repo>/<branch>`.

| Control | Scope | When to use it |
|---|---|---|
| **Left sidebar** | Linear workspaces and teams | Switch workspaces, open a team’s Projects, or select a project under Initiatives to see its issues. In Issue Detail the folder assigns the issue to a project and milestone. |
| **`This space`** (git-branch toggle) | Active Herdr folder ↔ Linear | Filter the panel or board to the Linear Project or Team linked to the **git repo open in your current Herdr space**. It matches main checkouts and `worktrees/<repo>/<branch>`. Click again to view everything. |
| **`projects` / `repos`** (`linear.json`) | Local git checkout path | Link Linear Project names (`1 Project = 1 Repo`) or Team keys (`1 Team = 1 Repo`) to local folders, so that **Start Linear Agent** selects the right repo for you. |

> **Zero-config auto-match:** Without a `linear.json` file, the **`This space`** toggle still lights up when the name of your open git folder matches a Linear Project name (for example `~/code/acme-web` ↔ Linear Project `Acme Web`).

## Keyboard shortcuts

List shortcuts and the detail `p` and `c` shortcuts work when no text input has focus.

| Key | Action |
|---|---|
| `j` / `↓`, `k` / `↑` | Highlight the next / previous issue or workspace option |
| `Enter` | Open the highlighted issue, or choose the highlighted workspace option |
| `Esc` | Blur search and keep the query, close a picker, go back to the issue list, or close the overlay |
| `1`–`5` | Show All, Due, Todo, Active, or Backlog (or All, Active, Backlog, Completed, Canceled in Projects) |
| `Shift+P` | Switch between the Issues list and the Projects view |
| `p` | Open the project and milestone picker in Issue Detail. |
| `w` | Switch workspaces from Issues or Projects. Use the arrow keys and Enter to choose, or Esc to cancel. |
| `/` | Open and focus search |
| `o` | Open the highlighted issue in the browser |
| `a` | Start an agent for the highlighted issue |
| `n` | Open the `+ New Issue` composer |
| `b` | Open the wide Kanban Board overlay |
| `g` | Cycle the grouping (`Flat` → `Project` → `State`) |
| `r` | Refresh the workspaces |
| `c` | Show or hide comment cards in issue detail |
| `Cmd/Ctrl + Enter` | Post the comment (when the comment box has focus) |

## Configuration

Configuration is optional. Create `~/.config/herdr-app/linear.json` (`%USERPROFILE%\.config\herdr-app\linear.json` on Windows) only when you want explicit **Project/Team → local folder** mappings or **more than one Linear workspace** (`Personal` + `Work`).

<details>
<summary><b>Example <code>linear.json</code> and its keys</b></summary>

<br>

```json
{
  "workspaces": {
    "personal": { "label": "Personal", "envVar": "LINEAR_API_KEY" },
    "work": { "label": "Work", "dotenv": "~/code/acme-api/.env", "envVar": "LINEAR_WORK_KEY" }
  },
  "projects": {
    "Acme Web": "~/code/acme-web",
    "Acme Mobile": "~/code/acme-mobile"
  },
  "repos": {
    "ENG": "~/code/acme-api"
  },
  "repoChoices": [
    "~/code/acme-web",
    "~/code/acme-mobile",
    "~/code/acme-api"
  ]
}
```

| Key | What it does |
|---|---|
| **`projects`** | Maps a **Linear Project name** (`1 Project = 1 Repo`) to a local git checkout. |
| **`repos`** | Maps a **Linear Team key** (`1 Team = 1 Repo`, for example `"ENG"`) to one or more local git checkouts. |
| **`workspaces`** | Reads keys at runtime from `envVar` or a `.env` file (`dotenv` takes precedence when both are set). Raw keys are never cached in `localStorage`. |

</details>

## Development

Use Node.js 24 or later.

```sh
npm test
herdr-app check ./mods/linear
herdr-app check ./mods/linear-board
herdr-app check ./mods/linear-agent
```

The architecture is in [SPEC.md](SPEC.md), and the Herdr community mod recipe is in [RECIPE.md](RECIPE.md).

## License

MIT. See [LICENSE](./LICENSE) and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md) for attributions to [`dantech99/herdr-linear`](https://github.com/dantech99/herdr-linear) and [`obrunogonzaga/herdr-mods`](https://github.com/obrunogonzaga/herdr-mods).
