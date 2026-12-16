# Linear Workspace, Inspector & Kanban Board

A native, zero-binary Linear panel, in-app issue inspector, due-date + 9:00 AM reminder scheduler, wide Kanban board, and worktree agent launcher for Herdr Desktop (`0.1.18+`).

![herdr-linear: your Linear issues, board, and worktree agents inside Herdr](assets/banner.svg)

## What you see

- **Linear panel (`mods/linear`):** Docks into a layout's side `#panel` stack (`props: { bare: true }`, 34px header) or opens as a `480×680` overlay from the Command Palette (`Linear: Open Issues`). Top to bottom:
  - **Header bar:** `Linear` mark + workspace label (press `w` to switch workspaces), `+` (`New Issue`), Kanban board button, workspace and project folder, refresh spinner, and overlay close button (when opened standalone). Both views keep the same actions. Issues and Projects sit in a separate row above the filters.
  - **Filter strip:** Status pills (`All`, `Due`, `Todo`, `Active`, `Backlog`), active-space repository toggle (`This space · <project|team>` / `This space`, matching both `1 Project = 1 Repo` and `1 Team = 1 Repo`), `Project` dropdown, group toggle (`Flat` / `Project` / `State`), and live search input.
  - **Issue rows:** Custom `24×24` SVG workflow state ring, priority signal meter, identifier (`ENG-121`), due/reminder pill, live Herdr branch/tab pill (`Working` spinner or `Tab` badge), external link, quick `Mark Done`, and `Agent` launcher.
  - **In-app Issue Detail:** Sticky `←` header, interactive pills for **State**, **Priority**, **Project**, and **Due + 9am Reminder** (`Today`, `Tomorrow`, `Next Mon`, `+7d`, `Clear`, or `YYYY-MM-DD`), rendered Markdown description (`TextView.markdown`), parent/sub-issues, `Term` (`hc send`), and threaded comments with per-issue draft persistence.
- **Wide Kanban Board (`mods/linear-board`):** A `1060×720` dialog (`Linear: Open Kanban Board` or `b`) with four scrollable columns (`Backlog & Triage`, `Todo`, `In Progress`, `In Review`), multi-workspace + repo/project filters, and one-click `Move` (both shared-bus and standalone GraphQL), `Inspect`, and `Agent` actions.
- **Worktree Agent Launcher (`mods/linear-agent`):** A `480×660` dialog that picks repository (disambiguating same-basename repos), git branch (bounded 6s fetch + offline `origin/main` -> `main` fallback), agent (`claude`, `codex --no-daemon`, `agy`, `gemini`, `opencode`, `cursor`, `pi`), model/effort, and launches either a new Herdr worktree space or sends the task to the active terminal.
- **Live Themmey Sync (`themmey.js`):** Adapts live across all 167 dark and light `shelmecha/themmey` palettes (`>= 4.5:1` WCAG contrast, zero `#000000`/`#ffffff`, cache-busted Markdown re-renders).

## How it behaves

- **Live agent states:** Matches open Herdr `spaces()` and `panes()` by branch name or issue identifier token boundary (`ENG-12` never false-matches `ENG-121`). Matched issues show `Working` (animated `spinner.svg` in `theme().working`), `Blocked` (`theme().blocked`), `Done` (`theme().done`), or `Tab` (`theme().accent`). Clicking the pill focuses that space, tab, and pane instead of creating a duplicate checkout.
- **Clicks & keyboard:** `j`/`↓` and `k`/`↑` move selection, `Enter` opens in-app detail, `Esc` returns to the list, `n` opens the `+ New Issue` composer, `b` opens the Kanban board, `g` cycles grouping, `r` refreshes, and `Cmd/Ctrl+Enter` posts a comment.
- **Reminders & toasts:** Setting a due date updates Linear `dueDate` and schedules `issueReminder` for `09:00` local time on that date, only when that time is more than one minute ahead; once per day, due/overdue issues post a native Herdr `notify()` toast and publish their count to `shared("linear.dueToday")`.

## Built from

- **Mods:**
  - `mods/linear` (`main.js`, `api.js`, `model.js`, `open.js`, `themmey.js`, `mod.json`, SVG icons): calls `spaces()`, `panes()`, `terminals()`, `focused()`, `readTextFile()`, `exec()`, `hc()`, `openOverlay()`, `notify()`, `setShared()`, `theme()`, `window()`, and `checking()`.
  - `mods/linear-board` (`main.js`, `themmey.js`, `mod.json`, SVG icons): shares live state and actions with `mods/linear` via `globalThis[Symbol.for("herdr.linear.bus.v2")]`, with standalone GraphQL fallback.
  - `mods/linear-agent` (`main.js`, `agents.js`, `task.js`, `themmey.js`, `mod.json`, SVG icons): inspects `knownAgents()`, `settings().worktrees?.directory`, `git worktree list --porcelain`, and runs `space.new` or `hc(["send", "--", ...])`.
- **Network & programs:** Calls `https://api.linear.app/graphql` over HTTPS using `$LINEAR_API_KEY` or workspace `envVar`/`dotenv` entries configured in `~/.config/herdr-app/linear.json`. Runs `pwsh` (Windows) or `sh` (macOS/Linux) to read environment variable names and `git` to inspect/create worktrees.

## Watch out

- **Zero secrets in `localStorage` or `globalThis`:** Keep API keys in module-private memory only; strip `apiKey` and issue `description` bodies when writing `herdr.linear.cache.v1`.
- **`checking()` guards:** Guard every `fetch`, `exec`, `hc`, `localStorage`, `setShared`, `notify`, and `cx.timer` call with `if (checking()) return;` while pre-creating all `InputState`, `TextareaState`, `ScrollHandle`, and `focus_handle` instances at the top of `init()`.
- **`dotenv` precedence:** When a workspace entry in `linear.json` sets both `dotenv` and `envVar`, read the `dotenv` file before falling back to process environment variables so multi-org setups don't collide.
- **Triage snooze vs reminders:** Schedule reminders with `issueReminder`, and clear only `dueDate: null` (never overwrite `snoozedUntilAt`, which Linear uses for Triage snoozing).

## Done when

- `npm test` passes all unit tests (`tests/model.test.mjs`, `tests/task.test.mjs`, and `tests/themmey.test.mjs`).
- `herdr-app check` exits `0` with zero warnings on `mods/linear`, `mods/linear-board`, and `mods/linear-agent`.
- Opening `Linear: Open Issues` and `Linear: Open Kanban Board` from the Command Palette (or `#panel` stack) renders with `"errors": []` in `herdr-app status`.
