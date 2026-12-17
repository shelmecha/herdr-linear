# Specification: `shelmecha/herdr-linear` v1.0

Build a best-in-class, 100% pure `gpui-kit` JS Linear integration for Herdr Desktop (`0.1.18+`) across Windows, macOS, and Linux, with zero external Go/Rust binaries and zero LLM/MCP token overhead.

The left sidebar opens from the toolbar label or `m` and contains workspaces, Initiatives, and teams. Use arrows or `j`/`k` to focus a row and Enter to activate it. Team Home loads pinned
resources on demand, and Views open read-only saved result sets. Triage has a
separate queue with accept, snooze, and decline actions. Team selection scopes
Issues, Projects, and the board. Workspace Initiatives stay in the drawer.

## 1. Repository Layout
```
herdr-linear/
├── LICENSE
├── THIRD-PARTY-NOTICES.md
├── README.md                 # Clear install, features, keybindings, config, architecture, credits
├── install.ps1               # Windows 1-command installer into ~/.config/herdr-app/mods/
├── install.sh                # macOS/Linux 1-command installer into ~/.config/herdr-app/mods/
├── package.json              # { "type": "module", "scripts": { "test": "node --test --test-isolation=none tests/*.test.mjs" } }
├── jsconfig.json
├── types/                    # Local only (gitignored): Herdr writes gpui-kit.d.ts (GPUI + `herdr` module types) into each mod folder on run
├── mods/
│   ├── linear/
│   │   ├── mod.json          # { "place": "none", "title": "Linear", "focusable": true, "overlay": { "width": 480, "height": 680 } }
│   │   ├── linear.svg        # Crisp monochrome 24x24 SVG icon (stroke="currentColor")
│   │   ├── api.js            # Pure GraphQL queries/mutations, pagination, config & workspace key loading helpers (no Herdr imports in pure logic so node --test imports cleanly!)
│   │   ├── model.js          # Pure filtering, grouping (none/project/state), project tabs/sorting/grouping, due-date & reminder math, branch<->issue matching, Herdr live space/tab/pane matching
│   │   ├── open.js           # Safe https-only URL opener (cx.open_url first, Windows rundll32, macOS open, Linux xdg-open)
│   │   ├── themmey.js        # Pure O(1)-per-row WCAG >= 4.5:1 contrast & palette engine across all 167 `shelmecha/themmey` themes (including project status & health tokens)
│   │   └── main.js           # Docked #panel + overlay View: Issues & Projects views, Issue Detail, Project Detail (Overview & Issues tabs, inline status/priority/target pickers, 1-click Complete), Inline + New Issue form, collapsible groups, keyboard nav, native toast reminders
│   ├── linear-board/
│   │   ├── mod.json          # { "place": "none", "title": "Linear Board", "focusable": true, "overlay": { "width": 1060, "height": 720 } }
│   │   ├── themmey.js        # Live WCAG contrast & palette engine synced across all 167 `shelmecha/themmey` themes
│   │   └── main.js           # Wide 4-column Kanban Board overlay (`Backlog & Triage`, `Todo`, `In Progress`, `In Review`) with Project, Space, & Workspace filters, Due badges, live agent spinner, standalone GraphQL fallback, and 1-click Move/Inspect/Agent!
│   └── linear-agent/
│       ├── mod.json          # { "place": "none", "title": "Start Linear Agent", "overlay": { "width": 480, "height": 660 } }
│       ├── agents.js         # Model/effort adapters for claude, codex (auto --no-daemon), antigravity (agy), gemini, opencode, cursor, pi (no POSIX sh dependency on Windows!)
│       ├── task.js           # Pure branch slug, worktree folder, git worktree porcelain parser (CRLF-safe), prompt-safe task builder honoring repo AGENTS.md/CLAUDE.md local-only rules
│       ├── themmey.js        # Live WCAG >= 4.5:1 contrast & palette engine synced across all 167 `shelmecha/themmey` themes
│       └── main.js           # Worktree + space agent launcher using settings().worktrees?.directory (e.g. D:/worktrees when configured; defaults to ~/.herdr/worktrees) + option to "Send to active terminal" via hc(["send", "--", ...])!
└── tests/
    ├── icons.test.mjs            # Every mod icon is a self-contained SVG; no Nerd Font private-use glyphs
    ├── model.test.mjs            # Unit tests for filtering, grouping, due dates, branch/tab matching, config parsing, pagination, comment previews
    ├── release-hygiene.test.mjs  # package.json version matches the top CHANGELOG.md heading; workflow permission and SHA-pin checks
    ├── task.test.mjs             # Unit tests for branch validation, Windows/POSIX worktree porcelain parsing, prompt sanitization
    ├── themmey.test.mjs          # WCAG >= 4.5:1 multi-surface & hover/input contrast tests across dark, light, mid-gray, and mixed-polarity themes
    └── workspace-switch.test.mjs # Panel behaviour with stubbed Herdr modules: workspace switch, pickers, list controls, detail view, comment toggles, focus
```

## 2. Hard GPUI-Kit & Herdr Runtime Rules (Read the `gpui-kit.d.ts` that Herdr generates in each mod folder!)
1. **`checking()` guard is MANDATORY:** `herdr-app check <mod>` runs `init()` and `render()` for real (`window()` is `null`, `exec`/`hc`/`writeTextFile` run for real). Create all `InputState.new()`, `TextareaState.new()`, `ScrollHandle.new()`, `cx.focus_handle()` first in `init()`, then `if (checking()) return;` before ANY `fetch`, `exec`, `hc`, `localStorage`, `setShared`, `notify`, `cx.timer`, or `nextCommand()`. Also guard `localStorage`/`setShared`/`notify` in helpers with `if (checking()) return;`.
2. **Never create states in `render()`:** `InputState.new()`, `TextareaState.new()`, `ScrollHandle.new()`, `cx.focus_handle()` THROW if called inside `render()`. Pre-create all needed inputs in `init()` (e.g. `searchInput`, `newTitleInput`, `newDescInput`, `customDueInput`, `commentInput`), and use `.set_value(...)` when switching issues/views! Call `set_auto_grow(3, 8)` on `TextareaState` instances so they don't collapse to 1 row!
3. **Element single-use rule:** Every `div()`, `h_flex()`, `v_flex()`, `svg()` is consumed ONCE when passed to `.child()` / `.children()` or returned from `render()`. Never store elements on `this`.
4. **Colors & Borders:** ONLY concrete `#rgb` / `#rrggbb` / `#rrggbbaa` hex strings from `const t = theme();` (`t.background`, `t.popover`, `t.raised`, `t.hover`, `t.selected`, `t.border`, `t.foreground`, `t.muted`, `t.dim`, `t.accent`, `t.solid`, `t.solid_foreground`, `t.working`, `t.blocked`, `t.done`, `t.ansi1`, `t.ansi2`, `t.ansi3`). Never pass bare strings like `"accent"`. Every `.border_1()` / `.border_b(1)` / `.border_t(1)` MUST pair with `.border_color(t.border)`.
5. **Scrolling & Scrollbars:** Never combine `.overflow_y_scrollbar()` with `Scrollbar.vertical()`. For scrollable panels with clickable buttons inside rows, ALWAYS use:
   ```js
   div().flex_1().min_h(0).relative()
     .child(v_flex().id("my-scroll-id").absolute().inset_0().overflow_y_scroll().track_scroll(this.myScroll).p(6).gap(2).children(...))
     .child(Scrollbar.vertical("my-scroll-id").absolute().inset_0())
   ```
   (Do NOT use `v_virtual_list` for rows with multiple inline `.on_click` buttons, because `v_virtual_list` throws on event handlers inside item renderers!)
6. **Nested clickables & Inputs:** On inner buttons/inputs inside clickable cards or drag zones, ALWAYS add BOTH `.on_mouse_down("left", (_e, cx) => cx.stop_propagation())` and `.on_click((_e, cx) => { cx.stop_propagation(); ... })`.
7. **Markdown rendering:** `import { TextView } from "gpui-base";` -> `div().w_full().min_w(0).child(TextView.markdown(\`desc-\${issue.id}-\${rev}\`, markdownText).raw_html(false).on_link_click((url) => openUrl(url)))`.
8. **Native Herdr Toast (`notify`):** `import { notify } from "herdr";` -> `notify({ title: "Linear: Due today", body: \`\${issue.identifier} — \${issue.title}\`, level: "warning", timeout: 6000 })`. Do NOT pass a monochrome `icon` path to `notify()` (Herdr's `toast` mod uses `image()`, so omitting `icon` renders the clean themed status dot).
9. **Docked `bare` mode:** When `Boolean(props()?.bare)` is true (docked inside Herdr `#panel`), omit outer `.rounded(10)` and outer `.border_1()` and use a compact `34px` top header (`h(34)`) matching Herdr's native `Files` and `Changes` panels.

## 3. Must-Have Features (All 4 User-Selected Epics + Competitive Edge)

### Epic A: Multi-Workspace + Space Auto-Scoping (`This Space` / `Personal` / `Work` / `All`)
- **Zero-secret runtime discovery:**
  1. Read `~/.config/herdr-app/linear.json` (`workspaces` map if provided, `apiKey` if provided, `repos` map e.g. `{ "ENG": "~/code/acme-api", "WEB": "~/code/acme-web" }`, `repoChoices` list).
  2. Resolve each configured workspace from `dotenv` (when specified) or `envVar` via `exec("pwsh", ["-NoProfile", "-Command", ...])` on Windows and `sh -c` on macOS/Linux.
  3. Fall back to `$LINEAR_API_KEY` when no `workspaces` map is configured.
- **Auto-scope to active Herdr space (`Repo` toggle chip):**
  - Inspect active Herdr space/pane folder (`spaces()` + `panes()` + `focused()`, normalizing Windows `\` to `/` while preserving literal POSIX backslashes and POSIX case sensitivity).
  - Match folder against `config.repos` (including `<worktrees>/<repo>/<branch>` checkouts).
  - Offer a **`Repo` scope toggle** (`All` vs `This Space` when a repo mapping matches) alongside the Workspace switcher (one workspace at a time, e.g. `Personal` / `Work`; no mixed "All orgs" view)!
- **Instant startup cache:** Cache fetched issues + metadata (teams, workflow states, projects) in `localStorage` (`herdr.linear.cache.v1`, without storing API keys!) so reopening Herdr or switching panels paints in `0ms` while refreshing silently in the background when `window()?.visible !== false`.

### Epic B: Live Git Branch & Running Agent Tab Matching + `hc send`
- Match every issue against live `spaces()` and `panes()`:
  - Match if `pane.branch` or `space.branch` equals `issue.branchName` OR contains the exact issue identifier token (case-insensitive boundary regex, e.g. `/(?:^|[^a-z0-9])eng-121(?:$|[^a-z0-9])/i`), OR `tab.name` / `pane.title` contains `issue.identifier` (e.g. `ENG-121`).
- When an issue matches a live Herdr tab/pane:
  - Display a live status pill right on the issue row (`● Working` with `svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.working).spin(900)` when `status === "working"`, or `● Tab` in `t.done` / `t.accent`)!
  - Clicking that live tab pill runs `run("space.select", { id: match.spaceId })`, `run("tab.select", { id: match.tabId })`, and `if (match.paneId) run("pane.focus", { pane: match.paneId })` — jumping straight to the live agent instead of spawning a duplicate worktree!
  - Inside Issue Detail, also show a **"Send to focused terminal"** button (`hc(["send", "--", terminalId, ...])`, refusing plain non-agent shells) so you can hand an issue + comments straight to an already-open agent!

### Epic C: In-App Issue Detail, Inline Edit, Threaded Comments & `+ New Issue` (No Forced Chrome Jump!)
- **Clicking an issue row in `#panel` opens the In-App Issue Detail view** (not Chrome! Keep external browser on a dedicated `↗` icon button on the row/detail header):
  - Sticky header: `← Back`, `ENG-121`, `↗` (open in Linear browser), `Copy ID/branch`, a folder button, and `Agent` / `Jump to Tab`.
  - Title metadata shows workspace and team, then project and optional milestone.
  - **Interactive property pills (click to cycle or open inline picker row):**
    1. **State picker:** Lists all workflow states for that issue's team (`Backlog`, `Todo`, `In Progress`, `In Review`, `Done`, `Canceled`) -> `issueUpdate(id, { stateId })`.
    2. **Priority picker:** `None (0)`, `Urgent (1)`, `High (2)`, `Medium (3)`, `Low (4)` -> `issueUpdate(id, { priority })`.
    3. **Due Date & Reminder picker (Epic D below!).**
  - **Project pane:** The folder button or `p` toggles the right-side overlay. `Esc` dismisses it before returning to the list. Selecting a different project keeps the pane open and updates `{ projectId, projectMilestoneId: null }`. Selecting a milestone or clearing the project closes it. Milestones load on demand for the current project and are cached in memory for 60 seconds between openings, with the cache cleared on workspace change.
  - **Rendered Markdown description:** `TextView.markdown(...)` (or fallback `"No description"`), plus Parent / Sub-issues links if present!
  - **Comments section:** Fetches paginated issue comments (`comments(first: 50, after: $commentsAfter)` + cursor pages) when detail opens, renders each comment cleanly with author + relative time, and provides a **Post Comment** `Textarea` (`Cmd/Ctrl+Enter` or `Post` button -> `commentCreate(input: { issueId, body })`) with per-issue draft persistence in `localStorage`!
- **`+` (`New Issue`) button in the panel header (`n` shortcut):**
  - Opens a clean in-panel **New Issue** form (`← Cancel`, Workspace/Team selector, Title `Input`, Markdown Description `Textarea`, State chip, Priority chip, Project chip, Due Date + Reminder preset chip, `Assign to me` toggle, and **`Create Issue`** button -> `issueCreate` + optional `issueReminder`, then opens or highlights the created issue + fires `notify({ title: "Issue created", body: ... , level: "success" })`!).

### Epic D: Quick Due Date & Timed Reminder Picker + Native Herdr `notify()` Alerts
- Inside Issue Detail (and `+ New Issue`), clicking the **Due / Reminder** pill toggles a compact preset bar:
  - Presets: **`Today`** · **`Tomorrow`** · **`Next Mon`** · **`+7d`** · **`Clear`** + custom `YYYY-MM-DD` `Input` (`Enter` to apply)!
  - Applying a date `YYYY-MM-DD` runs **BOTH**:
    1. `issueUpdate(id, { dueDate: "YYYY-MM-DD" })`
    2. `issueReminder(id, reminderAt: "<YYYY-MM-DD at 09:00 local time in ISO UTC>")` (when date >= today) so Linear's own cloud email/mobile/desktop reminder ALSO fires at 9:00 AM!
- **Native Herdr Toast Alert + Top-Bar Badge:**
  - Computes urgent issues (`dueDate <= todayIso()`) on every refresh and updates `shared("linear.dueToday")` (only when changed!) for the `⦿ Linear` top-bar badge.
  - Once per calendar day (tracked in `localStorage` key `herdr.linear.toasted.<YYYY-MM-DD>`), if 1+ issues have `dueDate <= todayIso()`, fires a concise native Herdr `notify({ title: "Linear: Due today", body: ..., level: "warning", timeout: 7000 })` toast!

### Epic E: Project Filter, Collapsible Grouping (`None` · `Project` · `State`), Kanban Board Overlay (`⤢`), & Keyboard Nav
- **Toolbar and filters:** Top-level views share New issue, Board, and Refresh, plus Close in overlays. The sidebar header expands workspace choices when multiple workspaces are available. The Issues project chip opens Project Detail, where the Issues tab can be narrowed to a milestone. The chip’s × clears both project and milestone filters. List filters are persisted and synchronized on the bus, and status counts respect both filters.
- **Group-by toggle** (`Flat` · `By Project` · `By State`) with collapsible section headers (persisted in `localStorage`)!
- **`⤢` (`Board`) button in header:** Opens `mods/linear-board` (`1060×720` overlay dialog) sharing the exact same live bus (`globalThis[Symbol.for("herdr.linear.bus.v2")]`) so you get a full-width multi-column Kanban view (`Backlog & Triage`, `Todo`, `In Progress`, `In Review`) with Project/Workspace/Space filters, Due pills, live Agent spinners, and 1-click `Move`, `Agent`, or `Inspect`!
- **Keyboard navigation** when `#linear` is focused (and no text input has focus): `j`/`down` & `k`/`up` select row, `Enter` opens detail, `Esc` returns to list, `Shift+P` switches between `Issues` and `Projects`, `n` opens New Issue, `b` opens Kanban Board, `g` cycles grouping (`Flat` -> `Project` -> `State` in Issues; `Status` <-> `Flat` in Projects), `r` refreshes!

### Epic F: Native Linear Projects View, Project Detail (`Overview` / `Issues`), & Project Completion
- **Issues and Projects:** Choose either view under its team in the left sidebar or switch between the two with `Shift+P`.
- **Projects list:** Status tabs (`All`, `Active`, `Backlog`, `Completed`, `Canceled`) with live counts (`1`–`5`), instant search (`/`), collapsible `Status | Flat` grouping (`g`), progress bars, health/priority/open-issue/milestone/target-date badges, browser open (`↗`), and 1-click **Mark Completed** (`projectUpdate(id, { statusId })`).
- **Project Detail (`Overview` & `Issues` tabs):** Open from any project row or by clicking the project name in an issue's meta line. `Overview` loads Markdown `content`, latest `projectUpdates`, and `projectMilestones` on demand, with inline **Status**, **Priority**, and **Target Date** pickers, 1-click header **Complete**, and `+ Issue` pre-filled for the project. Clicking a milestone switches to the `Issues` tab filtered to that milestone; opening an issue returns to Project Detail on Back/`Esc`.
- **Refresh safety & peer sync:** `allProjects` preserves completed/canceled projects for the Projects view while keeping `meta.projects` strictly open-only for issue pickers, auto-scoping, and Kanban; `projectOverrides` (`reconcileRefreshedProjects`) protects local project edits and completions against slow refreshes and syncs peers cleanly.
