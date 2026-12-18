# Changelog

## 0.11.0 — 2026-12-18

- Issue search now finds issues by identifier or number (such as `ce-177`, `ce 177`, `ce177`, `#177`, `177`, or a Linear issue URL) across active status, project, team, space, and triage filters.
- Searching an identifier or number that is not in the loaded open list queries Linear directly (including completed, canceled, archived, and cross-workspace team issues) and opens the match on Enter.
- Kanban board search now matches flexible issue identifiers and numbers across board filters.

## 0.10.1 — 2026-12-18

- Fixed the "Query too complex" error that stopped workspaces from loading. The first request now fetches 25 teams per page and gets any remaining teams separately, staying below Linear's limit of 10,000 complexity points per query.
- Expanded initiatives sort their projects by status, so completed and canceled projects appear last. A Status/Name sort toggle (`g`) sits in the Initiatives header and remembers your choice.
- The Status option in the Projects and Initiatives toggles now has a status icon.

## 0.10.0 — 2026-12-17

- Team Home adds Overview and Documents tabs, pinned cards, collapsible resources, and recently edited documents.
- Triage and Issues use compact full-width rows with author or assignee badges. Projects align counts and progress in columns and show the next milestone.
- Saved Views separate issues and projects and show owners alongside each view.

## 0.9.0 — 2026-12-17

- The floating team sidebar and project pane use translucent acrylic with fine frosted grain, a denser tint, and a crisp 1 px top highlight in light and dark themes.
- Open the left sidebar from the toolbar label or `m` for workspaces, Initiatives, and team Home, Triage, Issues, Projects, and saved Views. Use arrows or `j`/`k` to move and Enter to open a row.
- The toolbar keeps New issue, Board, and Refresh. The active project chip opens Project Detail, and × clears the project and milestone filters.
- Team Home opens the Issues and Projects tabs that match its counts. Triage supports arrow keys and the toolbar alerts you to waiting issues in other teams while you view a team's inbox.
- Added team resources and in-app documents, triage actions, and team-scoped Kanban.

## 0.8.1 — 2026-12-16

- Initiative rows show average project progress as a bar and percentage. A dash means no progress data is available.
- A retired drawer with a released scroll handle no longer interrupts workspace sync after a reload.

## 0.8.0 — 2026-12-16

- Workspaces with visible initiatives now show an Initiatives tab beside Issues and Projects. Expand an initiative to see average project progress and project statuses. Select a project to see its open issues.

## 0.7.0 — 2026-12-16

- Issues and Projects keep New issue, Board, Folder and Refresh in the same positions.
- Open Folder to switch workspaces or choose a project below to filter issues. Press `w` for the keyboard workspace picker.

## 0.6.3 — 2026-12-16

- Projects and Issues now use the same outlined status filters, with matching padding and selection styles.

## 0.6.2 — 2026-12-16

- Grouping controls now sit across from Issues and Projects when space allows. Status filters and search stay below, leaving more room for the list.

## 0.6.1 — 2026-12-16

- The workspace name is a label beside the Linear logo. Press `w` to switch workspaces. Issues and Projects share a separate row below it. The header no longer repeats the total shown in the filters.

## 0.6.0 — 2026-12-15

- Open issue search with the magnifier after Backlog or press `/`. Click the magnifier again or press `Esc` to clear the search and restore the filtered list.
- Choose a project with the folder button or `p`. A removable chip shows the active project and milestone. Grouping now sits beside the outlined status filters when space permits.
- Switch between Issues and Projects with a short highlight fade. Selected tabs and grouping controls keep their color under the pointer.
- Browse large issue lists in pages of 20 to reduce rendering interruptions. Search covers every page, and `j` and `k` cross page boundaries in the main list.

## 0.5.0 — 2026-12-15

- Issue lists now show the local creation date beside each issue ID, including in project views. Hover over the date to see the year.

## 0.4.0 — 2026-12-13

- Added a native-Linear **Projects** view (`Issues | Projects` header switch or `Shift+P`) with `All`, `Active`, `Backlog`, `Completed`, and `Canceled` tabs, search, collapsible status grouping (`Status | Flat`), progress bars, health/priority/milestone/target-date metadata, and 1-click project completion.
- Added an in-app **Project Detail** view (`Overview` and `Issues` tabs) accessible from the Projects list or an issue's project meta link, featuring inline status, priority, and target-date pickers, 1-click **Complete**, progress summary, latest project update, clickable milestones that filter the project's `Issues` tab, Markdown overview, and pre-filled `+ Issue` creation.
- Added `projectStatuses`, enriched project metadata (`allProjects`), `fetchProjectDetail`, `updateProjectFields`, `projectOverrides` refresh reconciliation, and WCAG >= 4.5:1 `projectStatusColor` / `projectHealthColor` Themmey tokens.

## 0.3.3 — 2026-12-12

- Open the project pane from the issue list using the folder button beside Refresh, the project filter, or `p`. Choose a project or milestone to filter the list. The panel remembers both filters.
- The issue meta line reads `workspace · team · project` with a dot before the project in place of the folder icon.

## 0.3.2 — 2026-12-11

- Issue detail shows the project and optional milestone below the title, with State, Priority, and Due on one row.
- The header folder button and `p` open a right-side project and milestone picker. Changing projects clears the previous milestone and keeps the pane open for the next selection.

## 0.3.1 — 2026-12-11

- Issue detail shows only the workspace and team below the title. The branch icon beside **Open in Linear browser** copies the branch name.
- Collapse individual comments into one-line previews, or click **Comments** or press `c` to hide all comment cards. The composer stays visible, and Herdr remembers the section setting.
- Comment headers show the author's first name. Two authors who share a first name keep their full names.

## 0.3.0 — 2026-12-11

- Linear list controls now show scoped status counts and direct Flat, Project, and State grouping. Workspace and project pickers replace the issue rows while open, keeping the controls in place.
- Added keyboard shortcuts for status tabs, pickers, search, opening an issue in the browser, and starting an agent.
- Issue rows use two lines with a state symbol and compact actions shown on hover or selection. In Progress uses green, In Review uses cyan, and Done uses blue.

## 0.2.0 — 2026-12-10

- Single-workspace header & project scoping (`mods/linear`, `mods/linear/model.js`, `SPEC.md`, `RECIPE.md`): show the active workspace pill alongside its issue count in the header and scope the project filter and `scopeForFolder` repo/project mappings strictly to the active workspace instead of a mixed "All orgs" view (`verified`: `46/46` tests, `herdr-app check`).
- Workspace-switching & two-way sync fixes (`mods/linear`, `mods/linear-board`): route `LinearBoard` workspace clicks through `bus.actions.setWorkspace`, follow `bus.ws` live, seed peer `Linear` mounts from `bus.owner`, isolate per-workspace errors (`errorsByWs`/`standaloneErrorsByWs`), guard async mutations/create/detail requests against cross-workspace races, and reset `effectiveProject`, menus, and scroll state on switch (`verified`: `tests/workspace-switch.test.mjs`, `tests/model.test.mjs`).

## 0.1.1 — 2026-12-07

- Self-contained icons: bundled `spinner.svg` in `linear`, `linear-agent`, and `linear-board` instead of reading `mods/workspace-chrome/spinner.svg`, and rewrote `group.svg`, `terminal.svg`, and `git-branch.svg` without `<line>` or `<polyline>` primitives so small icons render cleanly without a Nerd Font (`verified`: `tests/icons.test.mjs`, `herdr-app check`).
- Theme contrast tests: added `QBasic` (`#0000aa`) multi-surface checks to `tests/themmey.test.mjs` (`verified`: `28/28` tests).
- Installer (`install.ps1`, `install.sh`): follow Herdr's home folder order (`HERDR_APP_HOME`, `XDG_CONFIG_HOME/herdr-app`, `~/.config/herdr-app`), keep prior backups until `herdr-app check` succeeds, and avoid reusing backup folder names or deleting hand-named backups (`verified`).

## 0.1.0 — 2026-12-06

- Initial public release of `linear`, `linear-board`, and `linear-agent` for Herdr Desktop (`verified`).
