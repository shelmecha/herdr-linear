// Native Herdr Linear workspace: docked sidebar list, in-app issue detail & Markdown inspector,
// inline state/priority/project/due+reminder pickers, threaded comments, + New Issue form,
// live Herdr branch/tab matching, native toast due reminders, Kanban board sync, and live Themmey sync.

import { View, div, svg, image } from "gpui-kit";
import {
  v_flex,
  h_flex,
  Button,
  InputState,
  Input,
  TextareaState,
  Textarea,
  Scrollbar,
  ScrollHandle,
  TextView,
} from "gpui-base";
import {
  spaces,
  panes,
  terminals,
  focused,
  exec,
  hc,
  theme,
  home,
  appHome,
  readTextFile,
  nextCommand,
  openOverlay,
  closeOverlay,
  props,
  checking,
  window,
  shared,
  setShared,
  notify,
  run,
  layout,
  settings,
} from "herdr";
import {
  PRIORITIES,
  isValidEnvVarName,
  buildPwshEnvLookupArgs,
  parseConfig,
  parseEnvKeyFromDotenv,
  repoOptions,
  fetchWorkspaceBundle,
  fetchTeamHome,
  fetchDocumentDetail,
  fetchCustomViewItems,
  lookupIssuesByNumber,
  fetchIssueDetail,
  fetchProjectMilestones,
  fetchProjectDetail,
  updateProjectFields,
  updateIssueFields,
  setIssueDueAndReminder,
  createLinearIssue,
  postIssueComment,
  serializeCache,
  hydrateCache,
  normPath,
} from "./api.js";
import {
  STATUSES,
  listKeyAction,
  statusCounts,
  workspacePickerOptions,
  GROUP_MODES,
  DUE_PRESETS,
  stateIconName,
  priorityIconName,
  todayIso,
  isValidIsoDate,
  presetDueDate,
  localNineAmReminderIso,
  pruneReminders,
  reconcileRefreshedIssues,
  shortDate,
  issueCreatedDate,
  relativeAge,
  avatarInitial,
  shortTargetDate,
  sortMilestones,
  dueInfo,
  ago,
  commentAuthorLabels,
  commentPreview,
  urgentIssues,
  buildDailyToastPayload,
  scopeForFolder,
  resolveRepoForIssue,
  projectsForScope,
  resolveActiveWorkspace,
  resolveActiveTeam,
  projectMatchesTeam,
  teamTriageIssues,
  isTriageIssue,
  isSnoozedTriage,
  SNOOZE_PRESETS,
  presetSnoozeIso,
  customViewsForTeam,
  customViewUrl,
  teamIconName,
  parseIssueSearchQuery,
  issueMatchesSearchQuery,
  mergeIssueSearchHits,
  filterIssues,
  groupIssues,
  matchLiveHerdrTargets,
  formatTerminalBrief,
  PROJECT_TABS,
  PROJECT_TARGET_PRESETS,
  presetProjectTargetDate,
  projectStatusIconName,
  projectHealthMeta,
  projectProgressPercent,
  milestoneProgressPercent,
  projectTabCounts,
  filterProjects,
  groupProjectsByStatus,
  projectDateRangeLabel,
  isProjectOverdue,
  completedStatusForWorkspace,
  reconcileRefreshedProjects,
  projectListKeyAction,
  INITIATIVE_PROJECT_SORTS,
  sortInitiativeProjects,
} from "./model.js";
import { contrast, mix, themmeyPalette, themeSignature } from "./themmey.js";
import { openUrl } from "./open.js";

const ISSUE_PAGE_SIZE = 20;
const REFRESH_MS = 90_000;
const MILESTONE_TTL_MS = 60_000;
const CACHE_KEY = "herdr.linear.cache.v1";
const PREFS_KEY = "herdr.linear.prefs.v1";
const REMINDERS_KEY = "herdr.linear.reminders.v1";
const DRAFT_PREFIX = "herdr.linear.commentDraft.";
const TOAST_PREFIX = "herdr.linear.toasted.";
const BUS_SYM = Symbol.for("herdr.linear.bus.v2");

const NO_KEY =
  "No Linear API key found in LINEAR_API_KEY or ~/.config/herdr-app/linear.json.";

function mergeDetailComments(fetched = [], existing = []) {
  const byId = new Map();
  for (const c of fetched) {
    if (c?.id) byId.set(c.id, c);
  }
  for (const c of existing) {
    if (c?.id && !byId.has(c.id)) byId.set(c.id, c);
  }
  return [...byId.values()].sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
}

function makeScheduleTimeout(cx) {
  if (checking() || !cx?.timer?.after) return null;
  return (ms, onTimeout) => {
    const task = cx.timer.after(ms, () => onTimeout());
    return () => {
      try {
        task?.cancel?.();
      } catch {}
    };
  };
}

const icon = (name, size = 12, color = null) => {
  const el = svg(`mods/linear/icons/${name}.svg`).size(size).flex_none();
  return color ? el.text_color(color) : el;
};

// Button border contrast, cached per palette object (identity) and surface; a new palette gets a fresh cache.
const BORDER_INK_CACHE = new WeakMap();
function borderInk(p, surface) {
  let bySurface = BORDER_INK_CACHE.get(p);
  if (!bySurface) {
    bySurface = new Map();
    BORDER_INK_CACHE.set(p, bySurface);
  }
  if (!bySurface.has(surface)) bySurface.set(surface, p.ink(p.border, surface, 1.75));
  return bySurface.get(surface);
}

function statusFilterChip(p, { id, label, active, count, countSuffix = "" }) {
  return h_flex()
    .id(id)
    .h(22)
    .px(5)
    .gap(4)
    .flex_none()
    .items_center()
    .rounded(5)
    .cursor_pointer()
    .border_1()
    .border_color(borderInk(p, active ? p.selected : p.bg))
    .text_size(10.5)
    .when(active, (el) => el.bg(p.selected))
    .text_color(active ? p.fg : p.muted)
    .hover((st) => st.bg(active ? p.selected : p.hover))
    .child(label)
    .when(count > 0, (el) => el.child(div().text_color(p.dim).child(`${count}${countSuffix}`)));
}

function getBus() {
  const b = (globalThis[BUS_SYM] ??= {
    issues: [],
    metas: {},
    config: { repos: {}, projects: {}, repoChoices: [], worktreeRoot: "" },
    workspaceIds: [],
    ws: "personal",
    project: "all",
    milestone: "all",
    repoScope: "all",
    loading: false,
    error: null,
    errorsByWs: {},
    ready: false,
    owner: null,
    instances: new Map(),
    listeners: new Set(),
    actions: null,
  });
  if (!(b.instances instanceof Map)) b.instances = new Map();
  if (!b.errorsByWs || typeof b.errorsByWs !== "object") b.errorsByWs = {};
  return b;
}

// A hot reload can release a retired view's native handles before close runs.
function retireReleasedDrawer(bus, listener, error, sender) {
  if (!listener || !String(error?.message ?? error).includes("this scroll handle has been released")) throw error;
  const stale = [...bus.instances.keys()].find((peer) => peer.busListener === listener);
  if (!stale || stale === sender) throw error;
  if (stale === bus.owner) {
    bus.owner = bus.instances.has(sender) ? sender : null;
    bus.actions = bus.instances.get(sender) ?? null;
  }
  stale.alive = false;
  bus.listeners.delete(listener);
  bus.instances.delete(stale);
}

function readStorage(key) {
  if (checking() || typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  if (checking() || typeof localStorage === "undefined") return;
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // ignore storage quota errors
  }
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

async function readEnvVar(varNames = ["LINEAR_API_KEY"]) {
  const valid = varNames.map((v) => String(v ?? "").trim()).filter(isValidEnvVarName);
  if (!valid.length) return null;
  const win = window()?.platform === "windows";
  if (win) {
    const args = buildPwshEnvLookupArgs(valid);
    if (!args) return null;
    for (const shell of ["pwsh", "powershell"]) {
      const r = await exec(shell, args, { timeout: 6_000 }).catch(() => null);
      if (r?.code === 0 && r.stdout.trim()) return r.stdout.trim();
      if (r?.code === 0) return null;
    }
    return null;
  }
  const r = await exec(
    "sh",
    [
      "-c",
      'for n in "$@"; do v=$(printenv "$n" 2>/dev/null || true); if [ -n "$v" ]; then printf %s "$v"; exit 0; fi; done',
      "--",
      ...valid,
    ],
    { timeout: 6_000 },
  ).catch(() => null);
  return r?.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

async function loadWorkspacesAndConfig() {
  const h = home();
  const text = await readTextFile(`${appHome()}/linear.json`).catch(() => null);
  const config = parseConfig(text, h);
  const keys = {};
  const labels = {};

  for (const [wsId, spec] of Object.entries(config.workspaces ?? {})) {
    let k = spec.apiKey;
    if (!k && spec.dotenv) {
      const dotenvText = await readTextFile(spec.dotenv).catch(() => null);
      k = parseEnvKeyFromDotenv(dotenvText, spec.envVar || "LINEAR_API_KEY");
    }
    if (!k && spec.envVar) k = await readEnvVar([spec.envVar]);
    if (k && !Object.values(keys).includes(k)) {
      keys[wsId] = k;
      labels[wsId] = spec.label;
    }
  }

  if (!Object.keys(keys).length) {
    const defaultKey = config.apiKey || (await readEnvVar(["LINEAR_API_KEY"]));
    if (defaultKey) {
      keys.personal = defaultKey;
      labels.personal = labels.personal || "Personal";
    }
  }

  return { config, keys, labels };
}

function activeLocation() {
  const allSpaces = spaces();
  const allPanes = panes();
  const space = allSpaces.find((s) => s.active) ?? allSpaces[0] ?? null;
  const f = focused();
  const pane = f?.pane ? allPanes.find((p) => p.pane === f.pane) : null;
  const activeTab = space?.tabs?.find((t) => t.active) ?? null;
  const tabPane = activeTab
    ? (allPanes.find((p) => p.tab === activeTab.id && p.terminal) ?? allPanes.find((p) => p.tab === activeTab.id))
    : null;
  const on =
    f?.pane === null
      ? f.terminal?.includes("/")
        ? f.terminal.split("/")[0]
        : null
      : (space?.machine ?? null);
  const cwd = pane?.cwd || f?.cwd || tabPane?.cwd || space?.folder || "";
  const terminalId = f?.shown || f?.terminal || pane?.terminal || tabPane?.terminal || null;
  return { cwd, on, terminalId, space, allSpaces, allPanes };
}

const TEAM_SECTIONS = [
  { mode: "home", id: "home", label: "Home", icon: "home" },
  { mode: "triage", id: "triage", label: "Triage", icon: "state-triage" },
  { mode: "list", id: "issues", label: "Issues", icon: "issues" },
  { mode: "projects", id: "projects", label: "Projects", icon: "cube" },
  { mode: "views", id: "views", label: "Views", icon: "layers" },
];
const TOP_MODES = new Set([...TEAM_SECTIONS.map(({ mode }) => mode), "initiatives"]);
const TEAM_SCROLLS = ["navScroll", "homeScroll", "triageScroll", "viewsScroll", "viewDetailScroll", "docScroll"];

export default class Linear extends View {
  init(_props, cx) {
    this.alive = true;
    this.issues = [];
    this.metas = {};
    this.labels = {};
    this.workspaceKeys = new Map();
    this.config = { repos: {}, projects: {}, repoChoices: [] };
    this.remindersByIssue = {};

    this.mode = "list";
    this.teamId = null;
    this.navDrawerOpen = false;
    this.navWorkspacePickerOpen = false;
    this.navFocusIdx = 0;
    this.navFocusVisible = false;
    this.teamsSectionCollapsed = false;
    this.expandedTeamIds = new Set();
    this.initializedTeamWorkspaces = new Set();
    this.resetHome();
    this.viewsTab = "issues";
    this.panelCompact = false;
    this.teamHomeCache = new Map();
    this.customViewCache = new Map();
    this.docCache = new Map();
    this.activeCustomView = null;
    this.activeDoc = null;
    this.snoozedExpanded = false;
    this.lastSnoozeTick = Date.now();
    this.snoozeIssueId = null;
    this.ws = "personal";
    this.status = "todo";
    this.groupBy = "none";
    this.repoScope = "all"; // "all" | "space"
    this.setProjectFilter("all");
    this.listPicker = null;
    this.pickerIdx = 0;
    this.hoverRowId = null;
    this.collapsedGroups = {};
    this.text = "";
    this.issueSearchOpen = false;
    this.issueSearchNeedsFocus = false;
    this.remoteSearchQuery = "";
    this.remoteSearchIssues = [];
    this.remoteSearchLoading = false;
    this.remoteSearchError = null;
    this.remoteSearchSeq = 0;
    this.remoteSearchTimer = null;
    this.remoteSearchCache = new Map();
    this.selectedIdx = 0;

    // Projects view & Project Detail state
    this.projectTab = "active";
    this.projectGroupBy = "status"; // "status" | "none"
    this.initiativeProjectSort = "status"; // "status" | "name"
    this.projectSearchText = "";
    this.projectSelectedIdx = 0;
    this.projectHoverId = null;
    this.collapsedProjectGroups = {};
    this.detailProjectId = null;
    this.detailProjectWs = null;
    this.lastDetailProject = null;
    this.projectDetailTab = "overview"; // "overview" | "issues"
    this.projectDetailMilestone = "all";
    this.projectDetailPicker = null; // null | "status" | "priority" | "target"
    this.projectDetailData = null; // { content, updates, milestones }
    this.projectDetailLoading = false;
    this.projectDetailReqSeq = 0;
    this.projectDetailRev = 0;
    this.projectDetailReturnMode = "projects";
    this.detailReturnMode = "list";
    this.projectOverrides = new Map();
    this.busyProjectIds = new Set();
    this.completingProjectIds = new Set();
    this.expandedInitiativeIds = new Set();

    // Detail view state
    this.detailIssueId = null;
    this.detailReqSeq = 0;
    this.detailPicker = null; // null | "state" | "priority" | "project" | "due"
    this.projectMilestones = new Map();
    this.milestoneRequest = null;
    this.detailProjectEdits = new Map();
    this.detailComments = [];
    this.commentsHidden = false;
    this.collapsedComments = new Set();
    this.detailLoading = false;
    this.detailRev = 0;
    this.copiedTag = null;
    this.suppressDraftSync = false;

    // Create view state
    this.createWs = "personal";
    this.createTeamId = null;
    this.createStateId = null;
    this.createPriority = 0;
    this.createProjectId = null;
    this.createDueDate = null;
    this.createDuePreset = null;
    this.createAssignMe = true;
    this.createPicker = null; // null | "state" | "priority" | "project"
    this.creatingSeq = null;
    this.createSessionSeq = 0;
    this.createReturnMode = "list";

    this.generation = 0;
    this.mutationSeq = 0;
    this.issueTouchSeq = new Map();
    this.lastFetchedAt = 0;
    this.lastAttemptAt = 0;
    this.wasVisible = true;
    this.loading = false;
    this.localOverrides = new Map();
    this.busyIssueIds = new Set();
    this.completingIds = new Set();
    this.postingCommentIds = new Set();
    this.error = null;
    this.errorsByWs = {};
    this.focusedInputs = new Set();

    // Retained GPUI handles (MUST be created before checking() guard and never in render())
    this.focusHandle = cx.focus_handle();
    this.listScroll = ScrollHandle.new();
    this.detailScroll = ScrollHandle.new();
    this.projectScroll = ScrollHandle.new();
    this.projectsScroll = ScrollHandle.new();
    this.initiativesScroll = ScrollHandle.new();
    this.projectDetailScroll = ScrollHandle.new();
    this.createScroll = ScrollHandle.new();
    this.pickerScroll = ScrollHandle.new();
    for (const handle of TEAM_SCROLLS) this[handle] = ScrollHandle.new();

    this.searchInput = InputState.new({ placeholder: "Search or ID (/)…" });
    this.projectSearchInput = InputState.new({ placeholder: "Search projects (/)…" });
    this.projectTargetInput = InputState.new({ placeholder: "YYYY-MM-DD" });
    this.customDueInput = InputState.new({ placeholder: "YYYY-MM-DD" });
    this.commentInput = TextareaState.new({ placeholder: "Add comment… (Cmd/Ctrl+Enter)", rows: 3 });
    this.commentInput.set_auto_grow(2, 6);

    this.newTitleInput = InputState.new({ placeholder: "Issue title" });
    this.newDescInput = TextareaState.new({ placeholder: "Markdown description (optional)", rows: 4 });
    this.newDescInput.set_auto_grow(3, 8);
    this.newDueInput = InputState.new({ placeholder: "YYYY-MM-DD" });

    const trackInput = (name, state) => {
      state.on("focus", () => {
        this.focusedInputs.add(name);
      });
      state.on("blur", () => {
        this.focusedInputs.delete(name);
      });
    };
    trackInput("search", this.searchInput);
    trackInput("projectSearch", this.projectSearchInput);
    trackInput("projectTarget", this.projectTargetInput);
    trackInput("customDue", this.customDueInput);
    trackInput("comment", this.commentInput);
    trackInput("newTitle", this.newTitleInput);
    trackInput("newDesc", this.newDescInput);
    trackInput("newDue", this.newDueInput);
    this.searchInput.on("focus", (_e, cx) => {
      if (this.listPicker) {
        this.closeListPickers();
        cx?.notify();
      }
    });
    this.projectSearchInput.on("focus", (_e, cx) => {
      if (this.listPicker) {
        this.closeListPickers();
        cx?.notify();
      }
    });
    this.allInputStates = [
      this.searchInput,
      this.projectSearchInput,
      this.projectTargetInput,
      this.customDueInput,
      this.commentInput,
      this.newTitleInput,
      this.newDescInput,
      this.newDueInput,
    ];

    this.searchInput.on("change", (_e, cx) => {
      this.text = this.searchInput.value();
      this.hoverRowId = null;
      this.listScroll.scroll_to_item(0);
      this.selectedIdx = 0;
      this.scheduleRemoteIssueLookup(cx);
      cx.notify();
    });
    this.searchInput.on("submit", (_e, cx) => {
      const parsed = parseIssueSearchQuery(this.text);
      if (!parsed) return;
      const effectiveWs = resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys()) ?? this.ws;
      const localMatch =
        this.issues.find((i) => i.ws === effectiveWs && issueMatchesSearchQuery(i, parsed)) ??
        (parsed.kind === "identifier" ? this.issues.find((i) => issueMatchesSearchQuery(i, parsed)) : null);
      const remoteMatch =
        this.remoteSearchQuery === parsed.key
          ? this.remoteSearchIssues.find((i) => issueMatchesSearchQuery(i, parsed))
          : null;
      const match = localMatch ?? remoteMatch;
      if (match) {
        this.openDetail(match, cx);
        return;
      }
      this.scheduleRemoteIssueLookup(cx, { immediate: true });
      cx.notify();
    });
    this.projectSearchInput.on("change", (_e, cx) => {
      this.projectSearchText = this.projectSearchInput.value();
      this.projectHoverId = null;
      this.projectsScroll.scroll_to_item(0);
      this.projectSelectedIdx = 0;
      cx.notify();
    });
    this.projectTargetInput.on("submit", (_e, cx) => {
      this.applyCustomTargetInProjectDetail(cx);
    });
    this.customDueInput.on("submit", (_e, cx) => {
      this.applyCustomDueInDetail(cx);
    });
    this.newDueInput.on("change", () => {
      if (this.newDueInput.value().trim()) this.createDuePreset = null;
    });
    this.newDueInput.on("submit", (_e, cx) => {
      const v = this.newDueInput.value().trim();
      if (isValidIsoDate(v)) {
        this.createDueDate = v;
        this.createDuePreset = null;
        this.createPicker = null;
        cx.notify();
      }
    });
    this.commentInput.on("change", () => {
      if (!this.suppressDraftSync && this.detailIssueId) {
        const val = this.commentInput.value();
        writeStorage(`${DRAFT_PREFIX}${this.detailIssueId}`, val || null);
      }
    });
    this.commentInput.on("submit", (e, cx) => {
      if (e?.secondary) this.submitComment(cx);
    });

    if (checking()) return;

    this.hydrateLocalState();
    this.reconcileTeam();
    this.wasVisible = window()?.visible !== false;
    this.bindBus(cx);
    this.refresh(cx);

    cx.timer.every(5_000, (cx) => {
      if (!this.alive) return;
      if (this.pruneExpiredReminders()) {
        this.publishBus({ claim: true });
        cx.notify();
      }
      const now = Date.now();
      if (this.issues.some((issue) => {
        const until = Date.parse(issue.snoozedUntilAt);
        return isTriageIssue(issue) && until > this.lastSnoozeTick && until <= now;
      })) cx.notify();
      this.lastSnoozeTick = now;
      const vis = window()?.visible !== false;
      const becameVisible = vis && !this.wasVisible;
      this.wasVisible = vis;
      const lastCheck = Math.max(this.lastFetchedAt, this.lastAttemptAt);
      const elapsed = Date.now() - lastCheck;
      if (vis && !this.loading && (becameVisible ? elapsed > REFRESH_MS : elapsed >= REFRESH_MS)) {
        this.refresh(cx, { keepPicker: true });
      }
    });

    cx.spawn(async (cx) => {
      while (this.alive) {
        const command = await nextCommand();
        if (!this.alive) break;
        if (command === "focus") {
          this.focusHandle.focus();
        } else if (command === "refresh") {
          this.refresh(cx);
        } else if (command === "new") {
          this.openCreateForm(cx);
        } else if (command === "board") {
          this.openBoard();
        } else if (command === "projects") {
          this.openProjectsView(cx);
        }
        cx.notify();
      }
    });
  }

  close() {
    this.alive = false;
    this.cancelRemoteSearchTimer();
    const bus = getBus();
    if (this.busListener) bus.listeners.delete(this.busListener);
    bus.instances.delete(this);
    if (bus.owner === this) {
      if (bus.instances.size > 0) {
        const [survivingInst, survivingActions] = [...bus.instances.entries()].pop();
        bus.owner = survivingInst;
        bus.actions = survivingActions;
        survivingInst.publishBus?.();
      } else {
        bus.owner = null;
        bus.actions = null;
        bus.ready = false;
        if (!checking()) {
          for (const fn of bus.listeners) fn();
        }
      }
    }
    this.searchInput?.release();
    this.projectSearchInput?.release();
    this.projectTargetInput?.release();
    this.customDueInput?.release();
    this.commentInput?.release();
    this.newTitleInput?.release();
    this.newDescInput?.release();
    this.newDueInput?.release();
    this.listScroll?.release();
    this.detailScroll?.release();
    this.projectScroll?.release();
    this.projectsScroll?.release();
    this.initiativesScroll?.release();
    this.projectDetailScroll?.release();
    this.createScroll?.release();
    this.pickerScroll?.release();
    for (const handle of TEAM_SCROLLS) this[handle]?.release();
    this.clearTeamResources();
    this.focusHandle?.release();
  }

  hydrateLocalState() {
    const rawRem = readStorage(REMINDERS_KEY);
    if (rawRem) {
      try {
        const parsed = JSON.parse(rawRem);
        const { next } = pruneReminders(parsed, Date.now());
        this.remindersByIssue = next;
      } catch {
        // ignore corrupt reminder state
      }
    }
    const cached = hydrateCache(readStorage(CACHE_KEY));
    if (cached) {
      this.issues = cached.issues.map((i) => {
        const storedRem = this.remindersByIssue[i.id] ?? null;
        const cachedRem = i.reminderAt && Date.parse(i.reminderAt) > Date.now() ? i.reminderAt : null;
        return {
          ...i,
          reminderAt: storedRem ?? cachedRem,
        };
      });
      this.metas = cached.metas;
    }
    const rawPrefs = readStorage(PREFS_KEY);
    if (rawPrefs) {
      try {
        const p = JSON.parse(rawPrefs);
        if (p.ws && p.ws !== "all") this.ws = p.ws;
        if (typeof p.teamId === "string") this.teamId = p.teamId;
        if (TOP_MODES.has(p.mode)) this.mode = this.preferredMode = p.mode;
        this.teamsSectionCollapsed = p.teamsSectionCollapsed === true;
        if (Array.isArray(p.expandedTeamIds)) {
          this.expandedTeamIds = new Set(p.expandedTeamIds.filter((id) => typeof id === "string"));
          this.initializedTeamWorkspaces.add(this.ws);
        }
        if (p.status) this.status = p.status;
        if (p.groupBy) this.groupBy = p.groupBy;
        if (p.repoScope) this.repoScope = p.repoScope;
        this.setProjectFilter(p.project ?? "all", p.milestone ?? "all", p.listProjectId);
        if (p.collapsedGroups && typeof p.collapsedGroups === "object") {
          this.collapsedGroups = p.collapsedGroups;
        }
        if (p.projectTab && PROJECT_TABS.some((t) => t.id === p.projectTab)) {
          this.projectTab = p.projectTab;
        }
        if (p.projectGroupBy === "status" || p.projectGroupBy === "none") {
          this.projectGroupBy = p.projectGroupBy;
        }
        if (INITIATIVE_PROJECT_SORTS.some((sort) => sort.id === p.initiativeProjectSort)) {
          this.initiativeProjectSort = p.initiativeProjectSort;
        }
        if (p.collapsedProjectGroups && typeof p.collapsedProjectGroups === "object") {
          this.collapsedProjectGroups = p.collapsedProjectGroups;
        }
        this.commentsHidden = p.commentsHidden === true;
      } catch {
        // ignore corrupt prefs
      }
    }
  }

  pruneExpiredReminders() {
    const { next, changed } = pruneReminders(this.remindersByIssue, Date.now());
    if (!changed) return false;
    this.remindersByIssue = next;
    this.saveReminders();
    const nowTs = Date.now();
    this.issues = this.issues.map((i) => {
      if (!i.reminderAt) return i;
      if (Object.hasOwn(this.remindersByIssue, i.id) && this.remindersByIssue[i.id]) return i;
      return Date.parse(i.reminderAt) > nowTs ? i : { ...i, reminderAt: null };
    });
    if (this.lastDetailIssue?.reminderAt && !Object.hasOwn(this.remindersByIssue, this.lastDetailIssue.id)) {
      if (!(Date.parse(this.lastDetailIssue.reminderAt) > nowTs)) {
        this.lastDetailIssue = { ...this.lastDetailIssue, reminderAt: null };
      }
    }
    return true;
  }

  saveReminders() {
    writeStorage(REMINDERS_KEY, JSON.stringify(this.remindersByIssue));
  }

  savePrefs() {
    if (TOP_MODES.has(this.mode)) this.preferredMode = this.mode;
    writeStorage(
      PREFS_KEY,
      JSON.stringify({
        ws: this.ws,
        teamId: this.teamId,
        mode: this.preferredMode,
        teamsSectionCollapsed: this.teamsSectionCollapsed,
        expandedTeamIds: [...this.expandedTeamIds],
        status: this.status,
        groupBy: this.groupBy,
        repoScope: this.repoScope,
        project: this.project,
        listProjectId: this.listProjectId,
        milestone: this.milestone,
        collapsedGroups: this.collapsedGroups,
        projectTab: this.projectTab,
        projectGroupBy: this.projectGroupBy,
        initiativeProjectSort: this.initiativeProjectSort,
        collapsedProjectGroups: this.collapsedProjectGroups,
        commentsHidden: this.commentsHidden,
      }),
    );
  }

  // Blur before clearing: an input that stays mounted (the composer across
  // parent/sub-issue navigation) keeps focus, and single-key shortcuts must
  // not fire while the user types in it.
  clearInputFocus() {
    const hadFocus = this.focusedInputs.size > 0;
    for (const st of this.allInputStates) st?.blur();
    this.focusedInputs.clear();
    // Hand key focus back to the pane so Esc and c keep working; skip when no
    // input was focused so timer-driven callers never steal focus.
    if (hadFocus) this.focusHandle.focus();
  }

  toggleComments(cx) {
    this.commentsHidden = !this.commentsHidden;
    this.savePrefs();
    if (!checking()) {
      for (const peer of getBus().instances.keys()) {
        if (peer === this || !peer.alive) continue;
        peer.commentsHidden = this.commentsHidden;
        peer.notifySelf?.();
      }
    }
    cx.notify();
  }

  saveCache() {
    writeStorage(CACHE_KEY, serializeCache({ metas: this.metas, issues: this.issues }));
  }

  bindBus(cx) {
    const bus = getBus();
    this.notifySelf = () => {
      if (this.alive) {
        this.reconcileInitiativesView();
        this.syncProjectMilestones(cx);
        if (this.mode === "view-detail" && this.activeCustomView) this.loadActiveResource(cx);
        cx.notify();
      }
    };
    this.busListener = () => {
      if (!this.alive) return;
      const busWs = resolveActiveWorkspace(bus.ws, this.knownWorkspaceKeys());
      if (busWs && busWs !== this.ws) {
        this.ws = busWs;
        this.resetHome();
        this.navWorkspacePickerOpen = false;
        this.navFocusNeedsReset = this.navDrawerOpen;
        this.navFocusVisible = false;
        this.reconcileTeam();
        this.loadActiveResource(cx);
        this.reconcileInitiativesView();
        this.error = null;
        this.setProjectFilter("all");
        this.selectedIdx = 0;
        this.projectSelectedIdx = 0;
        this.projectHoverId = null;
        this.closeListPickers();
        this.listScroll?.scroll_to_item?.(0);
        this.projectsScroll?.scroll_to_item?.(0);
        this.exitMismatchedDetail(busWs);
        this.exitMismatchedProjectDetail(busWs);
        if (this.mode === "create" && this.creatingSeq !== this.createSessionSeq) {
          this.applyCreateWorkspaceDefaults(busWs);
        }
      }
      if (busWs && busWs === bus.ws) {
        const busTeam = bus.teamId !== undefined ? resolveActiveTeam(bus.teamId, this.metas?.[busWs]?.teams ?? []) : null;
        if (busTeam && busTeam !== this.effectiveTeamId(busWs)) {
          this.teamId = busTeam;
          this.resetHome();
          this.resetListSelection();
          this.loadActiveResource(cx);
        }
        if (this.project !== bus.project || this.listProjectId !== (bus.listProjectId ?? null) || this.milestone !== (bus.milestone ?? "all")) {
          this.setProjectFilter(bus.project, bus.milestone, bus.listProjectId);
          this.resetListSelection();
          this.syncProjectMilestones(cx);
        }
      }
      cx.notify();
    };
    bus.listeners.add(this.busListener);
    const myActions = {
      refresh: () => this.refresh(cx),
      startAgent: (issue) => this.startAgent(issue),
      jumpToMatch: (match) => this.jumpToMatch(match),
      inspectIssue: (issue) => {
        if (!issue) return;
        const root = layout();
        const panel = findNode(root, "panel");
        const body = findNode(root, "panel-body");
        if (body?.children?.some((c) => c.id === "linear")) {
          if (body.active !== "linear") run("layout.select", { stack: "panel-body", child: "linear" });
          if (panel?.hidden) run("layout.show", { id: "panel" });
        }
        const issueWs = resolveActiveWorkspace(issue.ws, this.knownWorkspaceKeys());
        if (issueWs && issue.ws && issue.ws !== "all" && issueWs === issue.ws && issueWs !== this.ws) {
          this.ws = issueWs;
          this.error = null;
          this.setProjectFilter("all");
          this.selectedIdx = 0;
          this.listScroll?.scroll_to_item?.(0);
          this.savePrefs();
          this.publishBus({ claim: true });
        }
        this.openDetail(issue, cx);
      },
      mutateState: (issue, stateId) => this.mutateIssue(issue, { stateId }, "State updated", cx),
      setWorkspace: (ws) => this.selectWorkspace(ws, cx),
    };

    const liveOwner = bus.owner && bus.owner !== this && bus.owner.alive ? bus.owner : null;
    if (liveOwner) {
      this.commentsHidden = liveOwner.commentsHidden ?? this.commentsHidden;
      this.issues = Array.isArray(liveOwner.issues) ? [...liveOwner.issues] : this.issues;
      this.metas = liveOwner.metas ? { ...liveOwner.metas } : this.metas;
      this.labels = liveOwner.labels ? { ...liveOwner.labels } : this.labels;
      this.config = liveOwner.config ? { ...liveOwner.config } : this.config;
      this.workspaceKeys = new Map(liveOwner.workspaceKeys ?? []);
      this.errorsByWs = { ...(liveOwner.errorsByWs ?? {}) };
      this.remindersByIssue = { ...(liveOwner.remindersByIssue ?? this.remindersByIssue) };
      this.lastFetchedAt = liveOwner.lastFetchedAt || this.lastFetchedAt;
      this.lastAttemptAt = liveOwner.lastAttemptAt || this.lastAttemptAt;
      this.loading = Boolean(liveOwner.loading);
      this.error = liveOwner.error ?? null;
      const seededWs = resolveActiveWorkspace(liveOwner.ws ?? bus.ws, this.knownWorkspaceKeys());
      if (seededWs) {
        this.ws = seededWs;
        this.teamId = liveOwner.effectiveTeamId(seededWs);
        this.setProjectFilter(liveOwner.project, liveOwner.milestone, liveOwner.listProjectId);
      }
    }

    bus.instances.set(this, myActions);
    bus.owner = this;
    bus.actions = myActions;
    this.publishBus({ claim: true });
  }

  syncPeersFromRefresh() {
    if (checking()) return;
    const bus = getBus();
    const activeWsSet = new Set(this.activeWorkspaceIds());
    const wsKeys = this.knownWorkspaceKeys();
    for (const peer of bus.instances.keys()) {
      if (peer === this || !peer?.alive) continue;
      peer.config = this.config;
      peer.labels = this.labels;
      peer.workspaceKeys = new Map(this.workspaceKeys);
      const peerMetas = {};
      for (const [wsId, m] of Object.entries(this.metas ?? {})) {
        const recAll = reconcileRefreshedProjects(
          m.allProjects ?? m.projects ?? [],
          peer.projectOverrides,
          Date.now(),
          0,
          wsId,
        );
        const recOpen = recAll.filter((pr) => pr.statusType !== "completed" && pr.statusType !== "canceled");
        peerMetas[wsId] = { ...m, allProjects: recAll, projects: recOpen };
      }
      if (peer.projectOverrides instanceof Map) {
        for (const [pid, entry] of peer.projectOverrides.entries()) {
          if (entry?.ws && !activeWsSet.has(entry.ws)) peer.projectOverrides.delete(pid);
        }
      }
      peer.metas = peerMetas;
      peer.issues = reconcileRefreshedIssues(this.issues, peer.localOverrides, Date.now(), 0, activeWsSet);
      peer.lastFetchedAt = this.lastFetchedAt;
      peer.lastAttemptAt = this.lastAttemptAt;
      peer.error = this.error;
      peer.errorsByWs = { ...this.errorsByWs };
      try {
        const resolvedPeerWs = resolveActiveWorkspace(peer.ws, wsKeys);
        if (wsKeys.length === 0) {
          if (peer.ws !== this.ws) {
            peer.ws = this.ws;
            peer.setProjectFilter("all");
            peer.selectedIdx = 0;
            peer.projectSelectedIdx = 0;
            peer.projectHoverId = null;
            peer.closeListPickers();
            peer.listScroll?.scroll_to_item?.(0);
            peer.projectsScroll?.scroll_to_item?.(0);
          }
          peer.exitMismatchedDetail?.(null);
          peer.exitMismatchedProjectDetail?.(null);
        } else if (resolvedPeerWs && resolvedPeerWs !== peer.ws) {
          peer.ws = resolvedPeerWs;
          peer.navWorkspacePickerOpen = false;
          peer.navFocusNeedsReset = peer.navDrawerOpen;
          peer.navFocusVisible = false;
          peer.setProjectFilter("all");
          peer.selectedIdx = 0;
          peer.projectSelectedIdx = 0;
          peer.projectHoverId = null;
          peer.closeListPickers();
          peer.listScroll?.scroll_to_item?.(0);
          peer.projectsScroll?.scroll_to_item?.(0);
          peer.exitMismatchedDetail?.(resolvedPeerWs);
          peer.exitMismatchedProjectDetail?.(resolvedPeerWs);
          if (peer.mode === "create" && peer.creatingSeq !== peer.createSessionSeq) {
            peer.applyCreateWorkspaceDefaults?.(resolvedPeerWs);
          }
        }
      } catch (error) {
        retireReleasedDrawer(bus, peer.busListener, error, this);
        continue;
      }
      const peerBump = ++peer.mutationSeq;
      for (const item of peer.issues) peer.issueTouchSeq.set(item.id, peerBump);
      peer.detailRev++;
      peer.projectDetailRev++;
      peer.notifySelf?.();
    }
  }

  syncPeersFromPatch({ id, closed, merged, overrideEntry }) {
    if (checking()) return;
    const bus = getBus();
    for (const peer of bus.instances.keys()) {
      if (peer === this || !peer?.alive) continue;
      const pSeq = ++peer.mutationSeq;
      peer.issueTouchSeq.set(id, pSeq);
      peer.remindersByIssue = { ...this.remindersByIssue };
      peer.localOverrides.set(id, { ...overrideEntry, seq: pSeq });
      if (closed) {
        peer.issues = peer.issues.filter((i) => i.id !== id);
        if (peer.detailIssueId === id) {
          peer.detailIssueId = null;
          peer.lastDetailIssue = null;
          if (peer.mode === "detail") peer.mode = peer.issueBackMode?.() ?? "list";
        }
      } else if (merged) {
        const has = peer.issues.some((i) => i.id === id);
        peer.issues = has ? peer.issues.map((i) => (i.id === id ? merged : i)) : [merged, ...peer.issues];
        if (peer.detailIssueId === id) peer.lastDetailIssue = merged;
      }
      peer.invalidateCustomViews?.(null);
      peer.detailRev++;
      peer.notifySelf?.();
    }
  }

  liveConfig() {
    const wtDir = typeof settings === "function" ? normPath(settings()?.worktrees?.directory ?? "") : "";
    return {
      repos: this.config?.repos ?? {},
      projects: this.config?.projects ?? {},
      repoChoices: this.config?.repoChoices ?? [],
      worktreeRoot: wtDir,
    };
  }

  activeKeyFor(ws) {
    return this.workspaceKeys.get(ws) ?? null;
  }

  activeWorkspaceIds() {
    return [...this.workspaceKeys.keys()];
  }

  knownWorkspaceKeys() {
    return [
      ...new Set([
        ...this.activeWorkspaceIds(),
        ...Object.keys(this.metas ?? {}),
        ...this.issues.map((i) => i.ws).filter(Boolean),
      ]),
    ].filter((k) => k !== "all");
  }

  publishBus({ claim = false } = {}) {
    this.reconcileInitiativesView();
    if (checking()) return;
    const bus = getBus();
    if (claim && this.alive && bus.instances.has(this)) {
      bus.owner = this;
      bus.actions = bus.instances.get(this) ?? bus.actions;
    }
    if (bus.owner && bus.owner !== this && bus.owner.alive) return;
    bus.issues = this.issues;
    bus.metas = this.metas;
    bus.config = this.liveConfig();
    bus.workspaceIds = this.activeWorkspaceIds();
    bus.ws = resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys()) ?? this.ws;
    bus.teamId = this.effectiveTeamId();
    bus.project = this.project;
    bus.listProjectId = this.listProjectId;
    bus.milestone = this.milestone;
    bus.repoScope = this.repoScope;
    bus.loading = this.loading;
    bus.error = this.error;
    bus.errorsByWs = { ...(this.errorsByWs ?? {}) };
    bus.ready = Boolean(this.alive && (this.lastFetchedAt > 0 || this.issues.length > 0));
    for (const fn of bus.listeners) {
      if (fn === this.busListener) continue;
      try {
        fn();
      } catch (error) {
        retireReleasedDrawer(bus, fn, error, this);
      }
    }
  }

  syncDueBadgeAndToast(issues) {
    if (checking()) return;
    const today = todayIso();
    const urgent = urgentIssues(issues, today);
    if ((shared("linear.dueToday") ?? 0) !== urgent.length) {
      setShared("linear.dueToday", urgent.length);
    }
    if (urgent.length > 0) {
      const toastKey = `${TOAST_PREFIX}${today}`;
      if (!readStorage(toastKey)) {
        const payload = buildDailyToastPayload(issues, today);
        if (payload) {
          writeStorage(toastKey, "1");
          notify(payload);
        }
      }
    }
  }

  refresh(cx, { keepPicker = false } = {}) {
    if (checking()) return;
    if (!keepPicker) this.closeListPickers();
    this.clearTeamResources();
    this.remoteSearchCache?.clear();
    const generation = ++this.generation;
    const refreshStartSeq = this.mutationSeq;
    this.lastAttemptAt = Date.now();
    this.loading = true;
    this.publishBus();
    cx.spawn(async (cx) => {
      try {
        const { config, keys, labels } = await loadWorkspacesAndConfig();
        if (generation !== this.generation || !this.alive) return;

        const nextConfig = {
          repos: config.repos ?? {},
          projects: config.projects ?? {},
          repoChoices: config.repoChoices ?? [],
        };
        if (config.error) {
          this.errorsByWs = {};
          throw new Error(config.error);
        }
        const entries = Object.entries(keys);
        if (!entries.length) {
          const hadCached =
            Object.keys(this.metas ?? {}).length > 0 || this.issues.length > 0 || this.localOverrides.size > 0;
          this.workspaceKeys.clear();
          this.config = nextConfig;
          this.labels = labels;
          this.metas = {};
          this.issues = [];
          this.localOverrides.clear();
          this.projectOverrides.clear();
          this.errorsByWs = {};
          this.ws = "personal";
          this.setProjectFilter("all");
          this.selectedIdx = 0;
          this.projectSelectedIdx = 0;
          this.projectHoverId = null;
          this.closeListPickers();
          this.listScroll?.scroll_to_item?.(0);
          this.projectsScroll?.scroll_to_item?.(0);
          this.exitMismatchedDetail(null);
          this.exitMismatchedProjectDetail(null);
          if (hadCached) this.saveCache();
          throw new Error(NO_KEY);
        }

        const scheduleTimeout = makeScheduleTimeout(cx);
        const settled = await Promise.allSettled(
          entries.map(([wsKey, apiKey]) =>
            fetchWorkspaceBundle(apiKey, wsKey, labels[wsKey] ?? null, fetch, scheduleTimeout).then((res) => ({
              wsKey,
              res,
            })),
          ),
        );
        if (generation !== this.generation || !this.alive) return;

        // Commit workspace credentials & config atomically on this instance only for the winning generation.
        this.config = nextConfig;
        this.labels = labels;
        this.workspaceKeys.clear();
        for (const [k, v] of entries) this.workspaceKeys.set(k, v);
        const validKeyList = entries.map(([k]) => k);
        const validKeySet = new Set(validKeyList);
        const prevWs = this.ws;
        const resolvedWs = resolveActiveWorkspace(this.ws, validKeyList);
        if (resolvedWs && resolvedWs !== prevWs) {
          this.ws = resolvedWs;
          this.setProjectFilter("all");
          this.selectedIdx = 0;
          this.projectSelectedIdx = 0;
          this.projectHoverId = null;
          this.closeListPickers();
          this.listScroll?.scroll_to_item?.(0);
          this.projectsScroll?.scroll_to_item?.(0);
          this.exitMismatchedDetail(resolvedWs);
          this.exitMismatchedProjectDetail(resolvedWs);
          if (this.mode === "create" && this.creatingSeq !== this.createSessionSeq) {
            this.applyCreateWorkspaceDefaults(resolvedWs);
          }
          this.savePrefs();
        } else if (resolvedWs) {
          this.ws = resolvedWs;
        }
        if (this.mode === "create" && this.creatingSeq !== this.createSessionSeq && !validKeySet.has(this.createWs)) {
          this.applyCreateWorkspaceDefaults(this.ws);
        }

        const fulfilled = [];
        const nextErrorsByWs = {};
        for (let idx = 0; idx < settled.length; idx++) {
          const item = settled[idx];
          const wsId = entries[idx][0];
          if (item.status === "fulfilled") {
            fulfilled.push(item.value.res);
          } else {
            const msg = String(item.reason?.message ?? item.reason ?? "Failed");
            nextErrorsByWs[wsId] = msg;
          }
        }
        this.errorsByWs = nextErrorsByWs;

        if (!fulfilled.length) {
          let pruned = false;
          const prunedMetas = {};
          for (const [k, m] of Object.entries(this.metas ?? {})) {
            if (validKeySet.has(k)) prunedMetas[k] = m;
            else pruned = true;
          }
          const prunedIssues = this.issues.filter((i) => {
            const keep = Boolean(i.ws && validKeySet.has(i.ws));
            if (!keep) pruned = true;
            return keep;
          });
          this.metas = prunedMetas;
          this.issues = reconcileRefreshedIssues(
            prunedIssues,
            this.localOverrides,
            Date.now(),
            refreshStartSeq,
            validKeySet,
          );
          this.error = null;
          if (pruned) this.saveCache();
          this.syncPeersFromRefresh();
          return;
        }

        this.pruneExpiredReminders();
        const nextMetas = {};
        const mergedIssues = [];
        const activeWsSet = new Set();
        for (const res of fulfilled) {
          activeWsSet.add(res.meta.ws);
          const reconciledAll = reconcileRefreshedProjects(
            res.meta.allProjects ?? res.meta.projects ?? [],
            this.projectOverrides,
            Date.now(),
            refreshStartSeq,
            res.meta.ws,
          );
          const openProjects = reconciledAll.filter(
            (pr) => pr.statusType !== "completed" && pr.statusType !== "canceled",
          );
          nextMetas[res.meta.ws] = {
            ...res.meta,
            allProjects: reconciledAll,
            projects: openProjects,
          };
          for (const item of res.issues) {
            mergedIssues.push({
              ...item,
              reminderAt: this.remindersByIssue[item.id] ?? null,
            });
          }
        }
        for (const [pid, entry] of this.projectOverrides.entries()) {
          if (entry?.ws && !validKeySet.has(entry.ws)) this.projectOverrides.delete(pid);
        }
        // Preserve previous cached issues/meta for any workspace that suffered a transient error
        for (const [wsId] of entries) {
          if (!activeWsSet.has(wsId) && this.metas[wsId]) {
            activeWsSet.add(wsId);
            nextMetas[wsId] = this.metas[wsId];
            for (const prev of this.issues) {
              if (prev.ws === wsId) mergedIssues.push(prev);
            }
          }
        }

        const reconciled = reconcileRefreshedIssues(
          mergedIssues,
          this.localOverrides,
          Date.now(),
          refreshStartSeq,
          validKeySet,
        );
        const bumpSeq = ++this.mutationSeq;
        for (const item of reconciled) {
          this.issueTouchSeq.set(item.id, bumpSeq);
        }
        this.metas = nextMetas;
        this.issues = reconciled;
        this.syncProjectMilestones(cx);
        this.lastFetchedAt = Date.now();
        this.error = null;
        this.saveCache();
        this.syncDueBadgeAndToast(reconciled);
        this.syncPeersFromRefresh();
      } catch (e) {
        if (generation === this.generation && this.alive) {
          this.error = String(e.message ?? e);
          this.syncPeersFromRefresh();
        }
      } finally {
        if (generation === this.generation) {
          this.lastAttemptAt = Date.now();
          this.loading = false;
          this.reconcileTeam();
          if (this.alive) {
            this.loadActiveResource(cx);
            if (this.issueSearchOpen && this.text.trim() && parseIssueSearchQuery(this.text) && !this.remoteSearchLoading) {
              this.scheduleRemoteIssueLookup(cx);
            }
          }
          this.publishBus({ claim: true });
        }
        if (this.alive) cx.notify();
      }
    });
    if (cx?.phase?.() !== "render") cx.notify();
  }

  get ws() {
    return this.activeWs;
  }

  set ws(workspace) {
    if (this.activeWs !== workspace) {
      this.teamId = null;
      this.clearTeamResources();
      this.activeDoc = null;
      this.activeCustomView = null;
      this.snoozeIssueId = null;
      this.navDrawerOpen = false;
      this.navWorkspacePickerOpen = false;
      if (this.mode === "view-detail") this.mode = "views";
      if (this.mode === "doc-detail") this.mode = "home";
      if (this.mode === "create" && !TOP_MODES.has(this.createReturnMode)) this.createReturnMode = "list";
      this.projectMilestones?.clear();
      this.milestoneRequest = null;
      this.expandedInitiativeIds?.clear();
      this.initiativesScroll?.scroll_to_item?.(0);
      this.clearRemoteSearch();
    }
    this.activeWs = workspace;
  }

  currentDetailIssue() {
    if (!this.detailIssueId) return null;
    const issue = this.issues.find((i) => i.id === this.detailIssueId) ?? this.lastDetailIssue ?? null;
    const edit = this.detailProjectEdits.get(this.detailIssueId);
    return issue && edit ? { ...issue, ...edit } : issue;
  }

  openDetail(issue, cx, returnMode = "list") {
    this.closeListPickers();
    const reqSeq = ++this.detailReqSeq;
    const startTouch = this.issueTouchSeq.get(issue.id) ?? 0;
    this.clearInputFocus();
    this.error = null;
    this.detailReturnMode = returnMode;
    if (returnMode === "project-detail" && this.projectDetailReturnMode === "detail") {
      this.projectDetailReturnMode = "projects";
    }
    this.mode = "detail";
    this.hoverRowId = null;
    if (this.detailIssueId !== issue.id) this.collapsedComments.clear();
    this.detailIssueId = issue.id;
    this.lastDetailIssue = issue;
    this.detailPicker = null;
    this.milestoneRequest = null;
    this.detailComments = [];
    this.detailLoading = false;
    this.detailRev++;
    this.customDueInput.set_value(issue.dueDate ?? "");
    this.suppressDraftSync = true;
    this.commentInput.set_value(readStorage(`${DRAFT_PREFIX}${issue.id}`) ?? "");
    this.suppressDraftSync = false;

    if (checking()) return;
    const targetWs = issue.ws;
    const apiKey = this.activeKeyFor(targetWs);
    if (!apiKey) {
      cx.notify();
      return;
    }
    this.detailLoading = true;
    const targetId = issue.id;
    cx.spawn(async (cx) => {
      try {
        const detail = await fetchIssueDetail(apiKey, targetId, fetch, makeScheduleTimeout(cx));
        if (!this.alive || this.detailReqSeq !== reqSeq || this.detailIssueId !== targetId) return;
        this.detailComments = mergeDetailComments(detail.comments, this.detailComments);
        const touchedSinceStart = (this.issueTouchSeq.get(targetId) ?? 0) > startTouch;
        if (detail.hasIssue) {
          const applyDetail = (item) => {
            if (item.id !== targetId) return item;
            const serverOlder = Boolean(
              detail.updatedAt && item.updatedAt && String(detail.updatedAt) < String(item.updatedAt),
            );
            const stale = touchedSinceStart || serverOlder;
            return stale
              ? item
              : {
                  ...item,
                  description: detail.description,
                  dueDate: detail.dueDate,
                  snoozedUntilAt: detail.snoozedUntilAt,
                  projectId: detail.projectId,
                  project: detail.project,
                  milestoneId: detail.milestoneId,
                  milestone: detail.milestone,
                };
          };
          this.issues = this.issues.map(applyDetail);
          if (this.lastDetailIssue?.id === targetId) {
            this.lastDetailIssue = this.issues.find((item) => item.id === targetId) ?? applyDetail(this.lastDetailIssue);
          }
        }
        this.detailRev++;
        this.syncProjectMilestones(cx);
        this.publishBus({ claim: true });
      } catch (e) {
        if (
          this.alive &&
          this.detailReqSeq === reqSeq &&
          this.detailIssueId === targetId &&
          this.mode === "detail"
        ) {
          this.error = String(e.message ?? e);
        }
      } finally {
        if (this.detailReqSeq === reqSeq && this.detailIssueId === targetId) {
          this.detailLoading = false;
        }
        if (this.alive) cx.notify();
      }
    });
    cx.notify();
  }

  toggleProjectPane(cx) {
    if (this.detailPicker === "project") {
      this.detailPicker = null;
    } else {
      this.clearInputFocus();
      this.focusHandle.focus();
      this.detailPicker = "project";
      this.projectScroll.scroll_to_item(0);
      this.syncProjectMilestones(cx, true);
    }
    cx.notify();
  }

  listMilestoneTarget() {
    if (!this.listProjectId && (this.project === "all" || this.project === "__none__")) return null;
    const ws = resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys());
    const projectId = this.listProjectId
      ?? this.metas[ws]?.projects?.find((project) => project.name === this.project)?.id
      ?? this.issues.find((issue) => issue.ws === ws && issue.project === this.project && issue.projectId)?.projectId;
    return projectId ? { ws, projectId } : null;
  }

  syncProjectMilestones(cx, reopen = false) {
    if (checking()) return;
    const list = this.mode === "list" || this.mode === "projects";
    const needsMilestones = list
      ? this.milestone !== "all"
      : this.mode === "detail" && this.detailPicker === "project";
    if (!needsMilestones) return;

    const target = list ? this.listMilestoneTarget() : this.currentDetailIssue();
    const projectId = target?.projectId;
    const key = projectId ? `${target.ws}:${projectId}` : null;
    const issueId = target?.id;
    const pending = this.milestoneRequest;
    if (key && pending?.key === key && pending.list === list && pending.issueId === issueId) return;
    this.milestoneRequest = null;
    if (!key) return;

    const cached = this.projectMilestones.get(key);
    const fresh = cached && Date.now() - cached.fetchedAt <= MILESTONE_TTL_MS;
    if (cached && (fresh || (!reopen && (!list || this.milestone === "all")))) {
      if (list && fresh) this.validateListMilestone(cached);
      return;
    }
    const apiKey = this.activeKeyFor(target.ws);
    if (!apiKey) return;
    const request = { key, issueId, list };
    this.milestoneRequest = request;

    cx.spawn(async (cx) => {
      let result;
      try {
        const nodes = await fetchProjectMilestones(apiKey, projectId, fetch, makeScheduleTimeout(cx));
        result = { milestones: sortMilestones(nodes) };
      } catch (e) {
        result = { error: String(e.message ?? e).split("\n")[0] || "Milestones unavailable" };
      }
      if (!this.alive || this.milestoneRequest !== request) return;
      this.milestoneRequest = null;
      if (list ? !["list", "projects"].includes(this.mode) : this.mode !== "detail") return;
      const current = list ? this.listMilestoneTarget() : this.currentDetailIssue();
      if (!current || current.id !== issueId || current.ws !== target.ws || current.projectId !== projectId) return;
      this.projectMilestones.set(key, { ...result, fetchedAt: Date.now() });
      if (list) this.validateListMilestone(result);
      cx.notify();
    });
  }

  validateListMilestone({ milestones }) {
    if (this.milestone === "all" || !milestones || milestones.some((entry) => entry.id === this.milestone)) return;
    this.setProjectFilter(this.project, "all", this.listProjectId);
    this.resetListSelection();
    if (getBus().owner === this) {
      this.savePrefs();
      this.publishBus();
    }
  }

  exitMismatchedDetail(nextWs) {
    const detail = this.currentDetailIssue();
    const mismatched = !detail || (nextWs && nextWs !== "all" && detail.ws && detail.ws !== nextWs);
    if (!mismatched) return;
    if (this.mode === "detail") {
      this.mode = "list";
      this.detailReturnMode = "list";
      this.clearInputFocus();
    }
    if (this.detailIssueId || this.lastDetailIssue || this.detailLoading) {
      this.detailReqSeq++;
      this.detailIssueId = null;
      this.lastDetailIssue = null;
      this.detailPicker = null;
      this.detailComments = [];
      this.collapsedComments.clear();
      this.detailLoading = false;
      this.detailReturnMode = "list";
    }
  }

  projectsForWorkspace(wsKey) {
    const meta = this.metas?.[wsKey];
    if (!meta) return [];
    return Array.isArray(meta.allProjects) ? meta.allProjects : (meta.projects ?? []);
  }

  initiativesForWorkspace(wsKey) {
    const initiatives = this.metas?.[wsKey]?.initiatives;
    return Array.isArray(initiatives) ? initiatives : [];
  }

  reconcileInitiativesView() {
    if (this.mode !== "initiatives" && this.createReturnMode !== "initiatives") return;
    const wsKey = resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys());
    if (this.initiativesForWorkspace(wsKey).length) return;
    if (this.mode === "initiatives") {
      this.mode = "projects";
      this.closeListPickers();
    }
    if (this.createReturnMode === "initiatives") this.createReturnMode = "projects";
    this.expandedInitiativeIds.clear();
  }

  openInitiativesView(cx) {
    const wsKey = resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys());
    if (!this.initiativesForWorkspace(wsKey).length) return;
    this.closeListPickers();
    this.issueSearchNeedsFocus = false;
    this.clearInputFocus();
    this.focusHandle.focus();
    this.error = null;
    this.mode = "initiatives";
    this.savePrefs();
    this.publishBus({ claim: true });
    cx.notify();
  }

  openInitiativeProjectIssues(project, cx) {
    const teamIds = [...new Set((project.teamIds ?? []).filter(Boolean))];
    this.teamId = teamIds.length === 1 ? teamIds[0] : "all";
    this.status = "all";
    this.repoScope = "all";
    this.collapsedGroups = {};
    this.closeIssueSearch(cx);
    this.pickListProject(project.name, "all", cx, project.id);
  }

  currentDetailProject() {
    if (!this.detailProjectId) return null;
    const wsKey = this.detailProjectWs ?? resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys()) ?? this.ws;
    const found = this.projectsForWorkspace(wsKey).find((pr) => pr.id === this.detailProjectId);
    return found ?? this.lastDetailProject ?? null;
  }

  openProjectsView(cx) {
    this.closeListPickers();
    this.issueSearchNeedsFocus = false;
    this.clearInputFocus();
    this.error = null;
    this.mode = "projects";
    this.hoverRowId = null;
    this.projectHoverId = null;
    this.projectSelectedIdx = 0;
    this.projectsScroll?.scroll_to_item?.(0);
    this.savePrefs();
    this.publishBus({ claim: true });
    cx.notify();
  }

  openIssuesView(cx) {
    this.closeListPickers();
    this.clearInputFocus();
    this.error = null;
    this.mode = "list";
    this.projectHoverId = null;
    this.savePrefs();
    this.publishBus({ claim: true });
    cx.notify();
  }

  setProjectTab(tab, cx) {
    this.projectTab = tab;
    this.closeListPickers();
    this.projectHoverId = null;
    this.projectSelectedIdx = 0;
    this.projectsScroll?.scroll_to_item?.(0);
    this.savePrefs();
    cx.notify();
  }

  setInitiativeProjectSort(sort, cx) {
    const next = INITIATIVE_PROJECT_SORTS.some((option) => option.id === sort) ? sort : "status";
    if (next === this.initiativeProjectSort) return;
    this.initiativeProjectSort = next;
    this.savePrefs();
    cx.notify();
  }

  setProjectGroupBy(groupBy, cx) {
    this.projectGroupBy = groupBy === "none" ? "none" : "status";
    this.closeListPickers();
    this.projectHoverId = null;
    this.savePrefs();
    cx.notify();
  }

  openProjectDetail(project, cx, returnMode = "projects", wsOverride = null) {
    if (!project?.id) return;
    this.closeListPickers();
    this.clearInputFocus();
    const targetWs =
      wsOverride ??
      resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys()) ??
      this.ws;
    const rich =
      this.projectsForWorkspace(targetWs).find((pr) => pr.id === project.id) ?? project;
    const reqSeq = ++this.projectDetailReqSeq;
    this.error = null;
    this.mode = "project-detail";
    this.projectDetailReturnMode = returnMode;
    this.projectHoverId = null;
    this.detailProjectId = rich.id;
    this.detailProjectWs = targetWs;
    this.lastDetailProject = rich;
    this.projectDetailTab = "overview";
    this.projectDetailMilestone = "all";
    this.projectDetailPage = 0;
    this.projectDetailPicker = null;
    this.projectDetailData = {
      content: "",
      updates: [],
      milestones: rich.milestones ?? [],
    };
    this.projectDetailLoading = false;
    this.projectDetailRev++;
    this.projectTargetInput.set_value(rich.targetDate ?? "");
    this.projectDetailScroll?.scroll_to_item?.(0);

    if (checking()) return;
    const apiKey = this.activeKeyFor(targetWs);
    if (!apiKey) {
      cx.notify();
      return;
    }
    this.projectDetailLoading = true;
    const targetId = rich.id;
    cx.spawn(async (cx) => {
      try {
        const detail = await fetchProjectDetail(apiKey, targetId, fetch, makeScheduleTimeout(cx));
        if (!this.alive || this.projectDetailReqSeq !== reqSeq || this.detailProjectId !== targetId) return;
        const ov = this.projectOverrides.get(targetId);
        const { content = "", updates = [], ...projFields } = detail;
        const merged = ov?.patch && (!ov.ws || ov.ws === targetWs)
          ? {
              ...projFields,
              ...ov.patch,
              milestones: projFields.milestones?.length ? projFields.milestones : (ov.patch.milestones ?? []),
            }
          : projFields;
        this.projectDetailData = {
          content,
          updates,
          milestones: merged.milestones ?? [],
        };
        if (this.projectDetailMilestone !== "all" &&
            !(this.projectDetailData.milestones ?? []).some((ms) => ms.id === this.projectDetailMilestone)) {
          this.projectDetailMilestone = "all";
        }
        this.lastDetailProject = merged;
        const existingMeta = this.metas?.[targetWs];
        if (existingMeta) {
          const prevAll = existingMeta.allProjects ?? existingMeta.projects ?? [];
          const has = prevAll.some((pr) => pr.id === targetId);
          if (has) {
            const nextAll = prevAll.map((pr) => (pr.id === targetId ? { ...pr, ...merged } : pr));
            const nextOpen = nextAll.filter((pr) => pr.statusType !== "completed" && pr.statusType !== "canceled");
            this.metas = {
              ...this.metas,
              [targetWs]: { ...existingMeta, allProjects: nextAll, projects: nextOpen },
            };
          }
        }
        this.projectDetailRev++;
        this.publishBus({ claim: true });
      } catch (e) {
        if (
          this.alive &&
          this.projectDetailReqSeq === reqSeq &&
          this.detailProjectId === targetId &&
          this.mode === "project-detail" &&
          (!targetWs || this.ws === targetWs)
        ) {
          this.error = String(e.message ?? e);
        }
      } finally {
        if (this.projectDetailReqSeq === reqSeq && this.detailProjectId === targetId) {
          this.projectDetailLoading = false;
        }
        if (this.alive) cx.notify();
      }
    });
    cx.notify();
  }

  exitProjectDetail(cx) {
    this.clearInputFocus();
    this.projectDetailReqSeq++;
    this.projectDetailLoading = false;
    this.projectDetailPicker = null;
    this.detailProjectId = null;
    this.detailProjectWs = null;
    this.lastDetailProject = null;
    this.projectDetailData = null;
    this.projectDetailMilestone = "all";
    this.error = null;
    const returnToDetail = this.projectDetailReturnMode === "detail" && Boolean(this.currentDetailIssue());
    const returnMode = this.projectDetailReturnMode;
    this.mode = returnToDetail ? "detail" : ["view-detail", "list"].includes(returnMode) ? returnMode : "projects";
    this.projectDetailReturnMode = "projects";
    this.loadActiveResource(cx);
    cx.notify();
  }

  exitMismatchedProjectDetail(nextWs) {
    const hasState = Boolean(
      this.detailProjectId || this.lastDetailProject || this.projectDetailLoading || this.mode === "project-detail",
    );
    if (!hasState) return;
    const mismatched =
      nextWs === null ||
      !this.detailProjectId ||
      (nextWs && nextWs !== "all" && this.detailProjectWs && this.detailProjectWs !== nextWs);
    if (!mismatched) return;
    if (this.mode === "project-detail") {
      this.mode = "projects";
      this.clearInputFocus();
    }
    this.projectDetailReqSeq++;
    this.detailProjectId = null;
    this.detailProjectWs = null;
    this.lastDetailProject = null;
    this.projectDetailPicker = null;
    this.projectDetailData = null;
    this.projectDetailMilestone = "all";
    this.projectDetailLoading = false;
    this.projectDetailReturnMode = "projects";
  }

  syncPeersFromProjectPatch({ wsKey, merged, overrideEntry }) {
    if (checking() || !wsKey || !merged?.id) return;
    const bus = getBus();
    for (const peer of bus.instances.keys()) {
      if (peer === this || !peer?.alive) continue;
      const pSeq = ++peer.mutationSeq;
      peer.projectOverrides?.set(merged.id, { ...overrideEntry, seq: pSeq });
      const existingMeta = peer.metas?.[wsKey];
      if (existingMeta) {
        const prevAll = existingMeta.allProjects ?? existingMeta.projects ?? [];
        const has = prevAll.some((pr) => pr.id === merged.id);
        const nextAll = (has ? prevAll.map((pr) => (pr.id === merged.id ? merged : pr)) : [...prevAll, merged])
          .sort((a, b) => a.name.localeCompare(b.name));
        const nextOpen = nextAll.filter((pr) => pr.statusType !== "completed" && pr.statusType !== "canceled");
        peer.metas = {
          ...peer.metas,
          [wsKey]: { ...existingMeta, allProjects: nextAll, projects: nextOpen },
        };
      }
      peer.invalidateCustomViews?.(null);
      if (peer.detailProjectId === merged.id) {
        peer.lastDetailProject = merged;
        peer.projectDetailRev++;
      }
      peer.notifySelf?.();
    }
  }

  patchProjectInMemory(wsKey, updated, cx = null) {
    if (!updated?.id || !wsKey) return;
    const seq = ++this.mutationSeq;
    this.invalidateCustomViews(cx);
    const existingMeta = this.metas?.[wsKey];
    const prevAll = existingMeta ? (existingMeta.allProjects ?? existingMeta.projects ?? []) : [];
    const existing = prevAll.find((pr) => pr.id === updated.id) ?? (this.lastDetailProject?.id === updated.id ? this.lastDetailProject : null);
    const merged = existing
      ? {
          ...existing,
          ...updated,
          milestones: updated.milestones?.length ? updated.milestones : (existing.milestones ?? []),
        }
      : updated;
    const overrideEntry = { seq, until: Date.now() + 25_000, ws: wsKey, patch: merged };
    this.projectOverrides.set(merged.id, overrideEntry);
    if (existingMeta) {
      const has = prevAll.some((pr) => pr.id === merged.id);
      const nextAll = (has ? prevAll.map((pr) => (pr.id === merged.id ? merged : pr)) : [...prevAll, merged])
        .sort((a, b) => a.name.localeCompare(b.name));
      const nextOpen = nextAll.filter((pr) => pr.statusType !== "completed" && pr.statusType !== "canceled");
      this.metas = {
        ...this.metas,
        [wsKey]: { ...existingMeta, allProjects: nextAll, projects: nextOpen },
      };
    }
    if (this.detailProjectId === merged.id) {
      this.lastDetailProject = merged;
      this.projectTargetInput.set_value(merged.targetDate ?? "");
      this.projectDetailRev++;
    }
    this.saveCache();
    this.syncPeersFromProjectPatch({ wsKey, merged, overrideEntry });
    this.publishBus({ claim: true });
  }

  mutateProject(project, input, toastTitle, cx, { completing = false, wsKey = null } = {}) {
    if (checking() || !project?.id || this.busyProjectIds.has(project.id)) return;
    const targetWs =
      wsKey ??
      (this.mode === "project-detail" ? this.detailProjectWs : null) ??
      resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys()) ??
      this.ws;
    const apiKey = this.activeKeyFor(targetWs);
    if (!apiKey) return;
    const targetId = project.id;
    this.busyProjectIds.add(targetId);
    if (completing) this.completingProjectIds.add(targetId);
    if (this.detailProjectId === targetId) this.projectDetailPicker = null;
    cx.spawn(async (cx) => {
      try {
        const updated = await updateProjectFields(apiKey, targetId, input, fetch, makeScheduleTimeout(cx));
        if (updated) {
          this.patchProjectInMemory(targetWs, updated, cx);
          notify({
            title: toastTitle,
            body: updated.name,
            level: "success",
            timeout: 3500,
          });
        }
      } catch (e) {
        if (!this.alive) return;
        const msg = String(e.message ?? e);
        if (!targetWs || this.ws === targetWs) {
          this.error = msg;
        } else {
          this.errorsByWs = { ...this.errorsByWs, [targetWs]: msg };
          this.publishBus();
        }
      } finally {
        this.busyProjectIds.delete(targetId);
        this.completingProjectIds.delete(targetId);
        if (this.alive) cx.notify();
      }
    });
    cx.notify();
  }

  completeProject(project, cx, wsKey = null) {
    if (!project?.id) return;
    const targetWs =
      wsKey ??
      (this.mode === "project-detail" ? this.detailProjectWs : null) ??
      resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys()) ??
      this.ws;
    const completed = completedStatusForWorkspace(this.metas?.[targetWs]?.projectStatuses);
    if (!completed) return;
    this.mutateProject(project, { statusId: completed.id }, "Project completed", cx, {
      completing: true,
      wsKey: targetWs,
    });
  }

  applyCustomTargetInProjectDetail(cx) {
    const project = this.currentDetailProject();
    if (!project) return;
    const raw = this.projectTargetInput.value().trim();
    if (!raw) {
      this.mutateProject(project, { targetDate: null }, "Target date cleared", cx);
      return;
    }
    if (!isValidIsoDate(raw)) {
      this.error = "Enter a valid YYYY-MM-DD date";
      cx.notify();
      return;
    }
    this.mutateProject(project, { targetDate: raw }, "Target date updated", cx);
  }

  applyCreateWorkspaceDefaults(wsKey) {
    this.createWs = wsKey;
    this.createPicker = null;
    const { cwd } = activeLocation();
    const spaceScope = scopeForFolder(cwd, this.liveConfig(), this.issues, this.metas, wsKey);
    const teams = this.metas[wsKey]?.teams ?? [];
    const projects = this.metas[wsKey]?.projects ?? [];
    const matchedProj = spaceScope.projects.length
      ? projects.find((pr) => spaceScope.projects.some((sp) => sp.toLowerCase() === pr.name.toLowerCase()))
      : null;
    const preferredTeam = wsKey === this.ws ? teams.find((team) => team.id === this.effectiveTeamId()) : null;
    const matchedTeam =
      preferredTeam ??
      (matchedProj?.teamIds?.length ? teams.find((t) => matchedProj.teamIds.includes(t.id)) : null) ??
      teams.find((t) => spaceScope.teams.includes(t.key.toUpperCase())) ??
      teams[0] ??
      null;
    this.createTeamId = matchedTeam?.id ?? null;
    this.createStateId = matchedTeam?.defaultTodoStateId ?? null;
    this.createProjectId = matchedProj && projectMatchesTeam(matchedProj, matchedTeam?.id) ? matchedProj.id : null;
  }

  openCreateForm(cx, preset = null) {
    this.closeListPickers();
    this.issueSearchNeedsFocus = false;
    if (this.mode !== "create") {
      this.createReturnMode = TOP_MODES.has(this.mode) || this.mode === "view-detail" || this.mode === "doc-detail" ? this.mode : "list";
    }
    this.createSessionSeq++;
    const wsOrder = this.knownWorkspaceKeys();
    const defaultWs = preset?.ws ?? resolveActiveWorkspace(this.ws, wsOrder) ?? "personal";
    this.applyCreateWorkspaceDefaults(defaultWs);
    if (preset?.project?.id) {
      const teams = this.metas?.[defaultWs]?.teams ?? [];
      const projTeam =
        (preset.project.teamIds?.includes(this.createTeamId)
          ? teams.find((tm) => tm.id === this.createTeamId)
          : null) ??
        (preset.project.teamIds?.length ? teams.find((tm) => preset.project.teamIds.includes(tm.id)) : null) ??
        teams[0] ??
        null;
      this.createTeamId = projTeam?.id ?? this.createTeamId;
      this.createStateId = projTeam?.defaultTodoStateId ?? this.createStateId;
      this.createProjectId = preset.project.id;
    }
    this.createPriority = 0;
    this.createDueDate = null;
    this.createDuePreset = null;
    this.createAssignMe = true;
    this.newTitleInput.set_value("");
    this.newDescInput.set_value("");
    this.newDueInput.set_value("");
    this.error = null;
    this.clearInputFocus();
    this.mode = "create";
    this.hoverRowId = null;
    cx.notify();
  }

  cancelCreateForm(cx) {
    this.createSessionSeq++;
    this.clearInputFocus();
    this.createPicker = null;
    this.error = null;
    this.mode = this.createReturnMode;
    this.createReturnMode = "list";
    this.reconcileInitiativesView();
    cx.notify();
  }

  patchIssueInMemory(patched, { created = false, startSeq = this.mutationSeq, reminderUpdated = false } = {}, cx = null) {
    if (!patched) return;
    const existingOverride = this.localOverrides.get(patched.id);
    if (
      existingOverride?.closed &&
      (existingOverride.seq || 0) > startSeq &&
      patched.stateType !== "completed" &&
      patched.stateType !== "canceled"
    ) {
      // Never allow an older in-flight field edit to resurrect an issue that was subsequently closed!
      return;
    }
    const seq = ++this.mutationSeq;
    this.issueTouchSeq.set(patched.id, seq);
    const isClosed = patched.stateType === "completed" || patched.stateType === "canceled";
    let overrideEntry = null;
    let merged = null;
    if (isClosed) {
      const wasClosedInDetail =
        this.detailIssueId === patched.id &&
        (this.lastDetailIssue?.stateType === "completed" || this.lastDetailIssue?.stateType === "canceled");
      overrideEntry = { seq, until: Date.now() + 25_000, closed: true };
      this.localOverrides.set(patched.id, overrideEntry);
      this.issues = this.issues.filter((i) => i.id !== patched.id);
      if (this.detailIssueId === patched.id) {
        if (wasClosedInDetail) {
          this.lastDetailIssue = { ...this.lastDetailIssue, ...patched };
        } else {
          this.detailIssueId = null;
          this.lastDetailIssue = null;
          if (this.mode === "detail") {
            this.mode = this.issueBackMode();
            this.detailReturnMode = "list";
          }
        }
      }
    } else {
      const existing = this.issues.find((i) => i.id === patched.id);
      const explicitReminder = reminderUpdated || Boolean(patched.reminderMutated);
      const nextReminderAt = explicitReminder
        ? (patched.reminderAt ?? null)
        : (this.remindersByIssue[patched.id] ?? existing?.reminderAt ?? patched.reminderAt ?? null);
      merged = existing
        ? {
            ...existing,
            ...patched,
            description: patched.description ?? existing.description,
            reminderAt: nextReminderAt,
            parent: patched.parent ?? existing.parent,
            children: patched.children?.length ? patched.children : (existing.children ?? []),
            labels: patched.labels?.length ? patched.labels : (existing.labels ?? []),
          }
        : { ...patched, reminderAt: nextReminderAt };
      overrideEntry = {
        seq,
        until: Date.now() + 15_000,
        closed: false,
        created,
        patch: merged,
      };
      this.localOverrides.set(patched.id, overrideEntry);
      this.issues = existing
        ? this.issues.map((i) => (i.id === patched.id ? merged : i))
        : [merged, ...this.issues];
      if (this.detailIssueId === patched.id) {
        this.lastDetailIssue = merged;
      }
    }
    if (this.remoteSearchIssues.some((i) => i.id === patched.id)) {
      const updatedItem = isClosed ? patched : (merged ?? patched);
      this.remoteSearchIssues = this.remoteSearchIssues.map((i) => (i.id === patched.id ? updatedItem : i));
    }
    this.remoteSearchCache?.clear();
    this.detailRev++;
    this.invalidateCustomViews(cx);
    this.saveCache();
    this.syncDueBadgeAndToast(this.issues);
    this.syncPeersFromPatch({ id: patched.id, closed: isClosed, merged, overrideEntry });
    this.publishBus({ claim: true });
  }

  mutateIssue(issue, input, toastTitle, cx, { keepProjectPane = false } = {}) {
    if (checking() || this.busyIssueIds.has(issue.id)) return;
    const targetWs = issue.ws;
    const targetMeta = this.metas?.[targetWs] ?? null;
    const apiKey = this.activeKeyFor(targetWs);
    if (!apiKey) return;
    const targetId = issue.id;
    const startSeq = this.mutationSeq;
    this.busyIssueIds.add(targetId);
    if (this.detailIssueId === targetId && !keepProjectPane) this.detailPicker = null;
    if ("projectMilestoneId" in input) {
      const edit = { milestoneId: input.projectMilestoneId, milestone: null };
      if ("projectId" in input) {
        edit.projectId = input.projectId;
        edit.project = targetMeta?.projects?.find((project) => project.id === input.projectId)?.name ?? null;
      } else {
        const entry = this.projectMilestones.get(`${targetWs}:${issue.projectId}`);
        edit.milestone = entry?.milestones?.find((milestone) => milestone.id === input.projectMilestoneId)?.name ?? null;
      }
      this.detailProjectEdits.set(targetId, edit);
      this.syncProjectMilestones(cx, true);
    }
    cx.spawn(async (cx) => {
      try {
        const updated = await updateIssueFields(
          apiKey,
          targetId,
          input,
          targetWs,
          targetMeta,
          fetch,
          makeScheduleTimeout(cx),
        );
        if (updated) {
          this.patchIssueInMemory(updated, { startSeq }, cx);
          notify({
            title: toastTitle,
            body: `${updated.identifier} — ${updated.title}`,
            level: "success",
            timeout: 3500,
          });
        }
      } catch (e) {
        if (!this.alive) return;
        const msg = String(e.message ?? e);
        if (!targetWs || this.ws === targetWs) {
          this.error = msg;
        } else {
          this.errorsByWs = { ...this.errorsByWs, [targetWs]: msg };
          this.publishBus();
        }
      } finally {
        if (this.detailProjectEdits.delete(targetId) && this.alive) this.syncProjectMilestones(cx);
        this.busyIssueIds.delete(targetId);
        if (this.alive) cx.notify();
      }
    });
    cx.notify();
  }

  applyDuePresetInDetail(issue, presetId, cx) {
    const iso = presetDueDate(presetId);
    this.applyDueIsoInDetail(issue, iso, cx);
  }

  applyCustomDueInDetail(cx) {
    const issue = this.currentDetailIssue();
    if (!issue) return;
    const raw = this.customDueInput.value().trim();
    if (!raw) {
      this.applyDueIsoInDetail(issue, null, cx);
      return;
    }
    if (!isValidIsoDate(raw)) {
      this.error = "Enter a valid YYYY-MM-DD date";
      cx.notify();
      return;
    }
    this.applyDueIsoInDetail(issue, raw, cx);
  }

  applyDueIsoInDetail(issue, dueDate, cx) {
    if (checking() || this.busyIssueIds.has(issue.id)) return;
    const targetWs = issue.ws;
    const targetMeta = this.metas?.[targetWs] ?? null;
    const apiKey = this.activeKeyFor(targetWs);
    if (!apiKey) return;
    const targetId = issue.id;
    const startSeq = this.mutationSeq;
    const hadFutureReminder = Boolean(
      this.remindersByIssue[targetId] && Date.parse(this.remindersByIssue[targetId]) > Date.now(),
    );
    const reminderAt = dueDate ? localNineAmReminderIso(dueDate) : null;
    this.busyIssueIds.add(targetId);
    if (this.detailIssueId === targetId) {
      this.detailPicker = null;
      this.customDueInput.set_value(dueDate ?? "");
    }
    cx.spawn(async (cx) => {
      try {
        const updated = await setIssueDueAndReminder(
          apiKey,
          targetId,
          { dueDate, reminderAt },
          targetWs,
          targetMeta,
          fetch,
          makeScheduleTimeout(cx),
        );
        if (updated) {
          if (dueDate && updated.reminderScheduled && reminderAt) {
            this.remindersByIssue[targetId] = reminderAt;
          } else {
            delete this.remindersByIssue[targetId];
          }
          this.saveReminders();
          this.patchIssueInMemory(updated, { startSeq, reminderUpdated: true }, cx);
          if (updated.reminderWarning) {
            if (!targetWs || this.ws === targetWs) {
              this.error = updated.reminderWarning;
            } else {
              this.errorsByWs = { ...this.errorsByWs, [targetWs]: updated.reminderWarning };
              this.publishBus();
            }
            notify({
              title: `Due ${shortDate(dueDate)} saved (reminder warning)`,
              body: updated.reminderWarning,
              level: "warning",
              timeout: 5000,
            });
          } else {
            if (!targetWs || this.ws === targetWs) this.error = null;
            const title = !dueDate
              ? "Due date cleared"
              : updated.reminderScheduled
                ? `Due ${shortDate(dueDate)} + 9:00 AM reminder`
                : `Due ${shortDate(dueDate)} saved`;
            const body =
              !dueDate && hadFutureReminder
                ? `${updated.identifier} — manage any prior reminder in Linear`
                : `${updated.identifier} — ${updated.title}`;
            notify({
              title,
              body,
              level: "success",
              timeout: 4500,
            });
          }
        }
      } catch (e) {
        if (!this.alive) return;
        const msg = String(e.message ?? e);
        if (!targetWs || this.ws === targetWs) {
          this.error = msg;
        } else {
          this.errorsByWs = { ...this.errorsByWs, [targetWs]: msg };
          this.publishBus();
        }
      } finally {
        this.busyIssueIds.delete(targetId);
        if (this.alive) cx.notify();
      }
    });
    cx.notify();
  }

  submitComment(cx) {
    const issue = this.currentDetailIssue();
    if (!issue || checking() || this.postingCommentIds.has(issue.id)) return;
    const rawDraft = this.commentInput.value();
    const body = rawDraft.trim();
    if (!body) return;
    const targetWs = issue.ws;
    const apiKey = this.activeKeyFor(targetWs);
    if (!apiKey) return;
    const targetId = issue.id;
    const targetIdent = issue.identifier;
    this.postingCommentIds.add(targetId);
    cx.spawn(async (cx) => {
      try {
        const created = await postIssueComment(apiKey, targetId, body, fetch, makeScheduleTimeout(cx));
        if (this.detailIssueId === targetId) {
          this.detailComments = mergeDetailComments(this.detailComments, [created]);
          // Only clear composer & saved draft if the user hasn't started typing a new draft mid-flight.
          if (this.commentInput.value() === rawDraft) {
            this.suppressDraftSync = true;
            this.commentInput.set_value("");
            this.suppressDraftSync = false;
            writeStorage(`${DRAFT_PREFIX}${targetId}`, null);
          }
          this.detailRev++;
        } else if (readStorage(`${DRAFT_PREFIX}${targetId}`) === rawDraft) {
          writeStorage(`${DRAFT_PREFIX}${targetId}`, null);
        }
        notify({ title: "Comment posted", body: targetIdent, level: "success", timeout: 3000 });
      } catch (e) {
        if (!this.alive) return;
        const msg = String(e.message ?? e);
        if (this.detailIssueId === targetId && this.mode === "detail" && (!targetWs || this.ws === targetWs)) {
          this.error = msg;
        } else if (targetWs && this.ws !== targetWs) {
          this.errorsByWs = { ...this.errorsByWs, [targetWs]: msg };
          this.publishBus();
        }
      } finally {
        this.postingCommentIds.delete(targetId);
        if (this.alive) cx.notify();
      }
    });
    cx.notify();
  }

  resolveCreateSelection(targetWs = this.createWs) {
    const meta = this.metas?.[targetWs];
    const teams = meta?.teams ?? [];
    const selectedTeam = teams.find((tm) => tm.id === this.createTeamId) ?? teams[0] ?? null;
    const states = selectedTeam?.states ?? [];
    const defaultStateId = selectedTeam?.defaultTodoStateId ?? states[0]?.id ?? null;
    const selectedState =
      (this.createStateId ? states.find((st) => st.id === this.createStateId) : null) ??
      (defaultStateId ? states.find((st) => st.id === defaultStateId) : null) ??
      states[0] ??
      null;
    const projects = (meta?.projects ?? []).filter(
      (pr) => !pr.teamIds?.length || !selectedTeam || pr.teamIds.includes(selectedTeam.id),
    );
    const selectedProject =
      (this.createProjectId ? projects.find((pr) => pr.id === this.createProjectId) : null) ?? null;
    return { meta, teams, selectedTeam, states, selectedState, projects, selectedProject };
  }

  submitNewIssue(cx) {
    const createSeq = this.createSessionSeq;
    if (checking() || this.creatingSeq === createSeq) return;
    const targetWs = resolveActiveWorkspace(this.createWs, this.knownWorkspaceKeys()) ?? this.createWs;
    const apiKey = this.activeKeyFor(targetWs);
    if (!apiKey) {
      this.error = "Workspace credentials are still loading";
      cx.notify();
      return;
    }
    const title = this.newTitleInput.value().trim();
    if (!title) {
      this.error = "Issue title is required";
      cx.notify();
      return;
    }
    const { meta, selectedTeam: effectiveTeam, selectedState, selectedProject } = this.resolveCreateSelection(targetWs);
    if (!effectiveTeam?.id) {
      this.error = "Select a Linear team first";
      cx.notify();
      return;
    }
    const customDue = this.newDueInput.value().trim();
    const resolvedPresetDue = this.createDuePreset ? presetDueDate(this.createDuePreset) : this.createDueDate;
    const dueDate = customDue ? (isValidIsoDate(customDue) ? customDue : null) : resolvedPresetDue;
    if (customDue && !dueDate) {
      this.error = "Custom due date must be YYYY-MM-DD";
      cx.notify();
      return;
    }
    const effectiveStateId = selectedState?.id ?? null;
    const safeProjectId = selectedProject?.id ?? null;
    const input = {
      teamId: effectiveTeam.id,
      title,
      ...(this.newDescInput.value().trim() ? { description: this.newDescInput.value().trim() } : {}),
      ...(effectiveStateId ? { stateId: effectiveStateId } : {}),
      ...(this.createPriority > 0 ? { priority: this.createPriority } : {}),
      ...(safeProjectId ? { projectId: safeProjectId } : {}),
      ...(dueDate ? { dueDate } : {}),
      ...(this.createAssignMe && meta?.viewerId ? { assigneeId: meta.viewerId } : {}),
    };
    const reminderAt = dueDate ? localNineAmReminderIso(dueDate) : null;
    const targetMeta = meta ?? null;
    this.creatingSeq = createSeq;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        const { issue: created, reminderWarning } = await createLinearIssue(
          apiKey,
          input,
          reminderAt,
          targetWs,
          targetMeta,
          fetch,
          makeScheduleTimeout(cx),
        );
        if (created.reminderAt) {
          this.remindersByIssue[created.id] = created.reminderAt;
          this.saveReminders();
        }
        this.patchIssueInMemory(created, { created: true }, cx);
        notify({
          title: reminderWarning ? "Issue created (reminder warning)" : "Issue created",
          body: reminderWarning || `${created.identifier} — ${created.title}`,
          level: reminderWarning ? "warning" : "success",
          timeout: 4500,
        });
        if (this.mode === "create" && this.createSessionSeq === createSeq) {
          this.openDetail(created, cx);
          const createdWs = resolveActiveWorkspace(created.ws, this.knownWorkspaceKeys());
          if (createdWs && createdWs !== this.ws) {
            this.ws = createdWs;
            this.setProjectFilter("all");
            this.selectedIdx = 0;
            this.listScroll?.scroll_to_item?.(0);
            this.savePrefs();
            this.publishBus({ claim: true });
          }
        }
      } catch (e) {
        if (!this.alive) return;
        const msg = String(e.message ?? e);
        if (this.mode === "create" && this.createSessionSeq === createSeq && this.createWs === targetWs) {
          this.error = msg;
        } else if (targetWs && this.ws !== targetWs) {
          this.errorsByWs = { ...this.errorsByWs, [targetWs]: msg };
          this.publishBus();
        }
      } finally {
        if (this.creatingSeq === createSeq) {
          this.creatingSeq = null;
        }
        if (this.alive) cx.notify();
      }
    });
    cx.notify();
  }

  completeIssue(issue, cx) {
    if (checking() || !issue.doneStateId || this.busyIssueIds.has(issue.id)) return;
    const targetWs = issue.ws;
    const targetMeta = this.metas?.[targetWs] ?? null;
    const apiKey = this.activeKeyFor(targetWs);
    if (!apiKey) return;
    const targetId = issue.id;
    const startSeq = this.mutationSeq;
    this.busyIssueIds.add(targetId);
    this.completingIds.add(targetId);
    cx.spawn(async (cx) => {
      try {
        const updated = await updateIssueFields(
          apiKey,
          targetId,
          { stateId: issue.doneStateId },
          targetWs,
          targetMeta,
          fetch,
          makeScheduleTimeout(cx),
        );
        this.patchIssueInMemory(
          updated ?? { ...issue, stateId: issue.doneStateId, stateType: "completed" },
          { startSeq },
          cx,
        );
        notify({ title: "Marked Done", body: `${issue.identifier} — ${issue.title}`, level: "success", timeout: 3500 });
      } catch (e) {
        if (!this.alive) return;
        const msg = String(e.message ?? e);
        if (!targetWs || this.ws === targetWs) {
          this.error = msg;
        } else {
          this.errorsByWs = { ...this.errorsByWs, [targetWs]: msg };
          this.publishBus();
        }
      } finally {
        this.busyIssueIds.delete(targetId);
        this.completingIds.delete(targetId);
        if (this.alive) cx.notify();
      }
    });
    cx.notify();
  }

  startAgent(issue) {
    if (checking()) return;
    const { cwd, on, terminalId } = activeLocation();
    const mapped = resolveRepoForIssue(issue, this.config);
    const start = { cwd: mapped ?? cwd, on: mapped ? null : on };
    openOverlay({
      mod: "linear-agent",
      kind: "dialog",
      width: 480,
      height: 660,
      props: {
        issue,
        ...start,
        terminalId,
        repos: repoOptions(start, this.config?.repoChoices ?? []),
      },
    });
  }

  openBoard() {
    if (checking()) return;
    this.closeListPickers();
    this.publishBus();
    openOverlay({
      mod: "linear-board",
      kind: "dialog",
      width: 1060,
      height: 720,
    });
  }

  jumpToMatch(match) {
    if (checking() || !match) return;
    if (match.spaceId) run("space.select", { id: match.spaceId });
    if (match.tabId) run("tab.select", { id: match.tabId });
    if (match.paneId) run("pane.focus", { pane: match.paneId });
  }

  sendToTerminal(issue, cx) {
    if (checking()) return;
    const { terminalId, allPanes } = activeLocation();
    if (!terminalId) {
      notify({ title: "No active terminal", body: "Focus or open a terminal tab first", level: "warning", timeout: 3500 });
      return;
    }
    const targetProg =
      allPanes.find((pn) => pn.terminal === terminalId)?.program ??
      terminals().find((tm) => tm.address === terminalId || tm.id === terminalId)?.program ??
      null;
    if (!targetProg?.agent) {
      notify({
        title: "Agent terminal required",
        body: "Focus an AI agent terminal (Claude, Codex, Gemini) or click Agent to launch one.",
        level: "warning",
        timeout: 4500,
      });
      return;
    }
    const brief = formatTerminalBrief(issue, this.detailComments);
    cx.spawn(async () => {
      const r = await hc(["send", "--", terminalId, brief]).catch(() => null);
      if (r?.code === 0) {
        notify({ title: "Sent to terminal", body: `${issue.identifier} -> ${terminalId}`, level: "success", timeout: 3000 });
      } else {
        notify({ title: "Could not send to terminal", body: r?.stderr?.trim() || terminalId, level: "error", timeout: 4000 });
      }
    });
  }

  copyText(text, label, cx) {
    cx.write_to_clipboard(text);
    this.copiedTag = label;
    cx.notify();
    if (!checking()) {
      cx.timer.after(1400, (cx) => {
        if (this.copiedTag === label) {
          this.copiedTag = null;
          cx.notify();
        }
      });
    }
  }

  selectWorkspace(wsKey, cx) {
    if (!wsKey || wsKey === "all") return;
    const nextWs = resolveActiveWorkspace(wsKey, this.knownWorkspaceKeys());
    if (!nextWs || nextWs === "all") return;
    const changedWorkspace = this.ws !== nextWs;
    this.ws = nextWs;
    if (changedWorkspace) this.resetHome();
    this.reconcileTeam();
    this.navDrawerOpen = false;
    this.navWorkspacePickerOpen = false;
    this.hoverRowId = null;
    this.projectHoverId = null;
    this.error = null;
    this.setProjectFilter("all");
    this.closeListPickers();
    this.selectedIdx = 0;
    this.projectSelectedIdx = 0;
    this.listScroll?.scroll_to_item?.(0);
    this.projectsScroll?.scroll_to_item?.(0);
    this.exitMismatchedDetail(nextWs);
    this.exitMismatchedProjectDetail(nextWs);
    if (changedWorkspace) {
      this.loadActiveResource(cx);
      if (this.issueSearchOpen && this.text.trim()) this.scheduleRemoteIssueLookup(cx);
    }
    if (this.mode === "create" && this.creatingSeq !== this.createSessionSeq) {
      this.applyCreateWorkspaceDefaults(nextWs);
    }
    this.savePrefs();
    this.publishBus({ claim: true });
    cx.notify();
  }

  setListStatus(status, cx) {
    this.status = status;
    this.closeListPickers();
    this.hoverRowId = null;
    this.selectedIdx = 0;
    this.listScroll.scroll_to_item(0);
    this.savePrefs();
    cx.notify();
  }

  setGroupBy(groupBy, cx) {
    this.groupBy = groupBy;
    this.closeListPickers();
    this.hoverRowId = null;
    this.savePrefs();
    cx.notify();
  }

  cycleGroupBy(cx) {
    const ids = GROUP_MODES.map((g) => g.id);
    this.setGroupBy(ids[(ids.indexOf(this.groupBy) + 1) % ids.length], cx);
  }

  toggleListPicker(picker, options, cx) {
    this.listPicker = this.listPicker === picker ? null : picker;
    this.hoverRowId = null;
    if (this.listPicker) {
      this.pickerIdx = Math.max(0, options.findIndex((option) => option.current));
      this.pickerScroll.scroll_to_item(this.pickerIdx);
    }
    this.focusHandle.focus();
    cx.notify();
  }

  closeListPickers() {
    this.listPicker = null;
  }

  setProjectFilter(project = "all", milestone = "all", projectId = null) {
    if ((project !== this.project || projectId !== this.listProjectId) && this.milestoneRequest?.list) this.milestoneRequest = null;
    this.project = project;
    this.listProjectId = typeof projectId === "string" && projectId ? projectId : null;
    this.milestone = !this.listProjectId && (project === "all" || project === "__none__") ? "all" : milestone;
  }

  resetListSelection() {
    this.hoverRowId = null;
    this.selectedIdx = 0;
    this.listScroll.scroll_to_item(0);
  }

  pickListProject(project, milestone, cx, projectId = null) {
    if (this.mode !== "list") this.mode = "list";
    this.setProjectFilter(project, milestone, projectId);
    this.resetListSelection();
    this.savePrefs();
    this.publishBus({ claim: true });
    this.syncProjectMilestones(cx);
    cx.notify();
  }

  openIssueSearch(cx) {
    this.closeListPickers();
    if (this.issueSearchOpen) {
      this.searchInput.focus();
    } else {
      this.issueSearchOpen = true;
      this.issueSearchNeedsFocus = true;
    }
    cx.notify();
  }

  cancelRemoteSearchTimer() {
    if (this.remoteSearchTimer) {
      try { this.remoteSearchTimer.cancel?.(); } catch {}
      this.remoteSearchTimer = null;
    }
  }

  clearRemoteSearch() {
    this.cancelRemoteSearchTimer();
    this.remoteSearchSeq++;
    this.remoteSearchQuery = "";
    this.remoteSearchIssues = [];
    this.remoteSearchLoading = false;
    this.remoteSearchError = null;
  }

  scheduleRemoteIssueLookup(cx, { immediate = false } = {}) {
    const parsed = parseIssueSearchQuery(this.text);
    this.cancelRemoteSearchTimer();
    if (!parsed) {
      this.remoteSearchSeq++;
      this.remoteSearchQuery = "";
      this.remoteSearchIssues = [];
      this.remoteSearchLoading = false;
      this.remoteSearchError = null;
      return;
    }
    if (checking()) return;

    const activeWs = resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys()) ?? this.ws;
    if (!parsed.explicit && parsed.teamKey) {
      const knownTeams = new Set();
      for (const meta of Object.values(this.metas ?? {})) {
        for (const t of meta?.teams ?? []) {
          if (t?.key) knownTeams.add(String(t.key).toUpperCase());
        }
      }
      if (knownTeams.size > 0 && !knownTeams.has(parsed.teamKey)) {
        this.remoteSearchSeq++;
        this.remoteSearchQuery = "";
        this.remoteSearchIssues = [];
        this.remoteSearchLoading = false;
        this.remoteSearchError = null;
        return;
      }
    }

    const localExact = parsed.kind === "identifier"
      ? this.issues.find((i) => issueMatchesSearchQuery(i, parsed) && (i.ws === activeWs || !this.activeKeyFor(activeWs)))
      : null;
    if (localExact && !immediate) {
      this.remoteSearchSeq++;
      this.remoteSearchQuery = parsed.key;
      this.remoteSearchIssues = [];
      this.remoteSearchLoading = false;
      this.remoteSearchError = null;
      return;
    }

    const targetWorkspaces = [];
    const pushWs = (wsKey) => {
      if (wsKey && this.activeKeyFor(wsKey) && !targetWorkspaces.includes(wsKey)) {
        targetWorkspaces.push(wsKey);
      }
    };
    if (parsed.teamKey) {
      const teamOwners = [];
      for (const [wsKey, meta] of Object.entries(this.metas ?? {})) {
        if ((meta?.teams ?? []).some((t) => String(t?.key ?? "").toUpperCase() === parsed.teamKey)) {
          teamOwners.push(wsKey);
        }
      }
      if (teamOwners.includes(activeWs)) pushWs(activeWs);
      for (const wsKey of teamOwners) pushWs(wsKey);
      pushWs(activeWs);
    } else {
      pushWs(activeWs);
    }
    if (!targetWorkspaces.length) return;

    const cacheKey = `${targetWorkspaces.join(",")}|${parsed.key}`;
    const cached = this.remoteSearchCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 30_000 && !immediate) {
      this.remoteSearchSeq++;
      this.remoteSearchQuery = parsed.key;
      this.remoteSearchIssues = cached.issues;
      this.remoteSearchLoading = false;
      this.remoteSearchError = null;
      return;
    }

    const seq = ++this.remoteSearchSeq;
    this.remoteSearchQuery = parsed.key;
    this.remoteSearchIssues = [];
    this.remoteSearchError = null;
    this.remoteSearchLoading = true;

    const runLookup = (runCx) => {
      if (!this.alive || this.remoteSearchSeq !== seq) return;
      runCx.spawn(async (spawnCx) => {
        try {
          const found = [];
          const seen = new Set();
          let lastErr = null;
          for (const wsKey of targetWorkspaces) {
            if (!this.alive || this.remoteSearchSeq !== seq) return;
            const apiKey = this.activeKeyFor(wsKey);
            if (!apiKey) continue;
            try {
              const rows = await lookupIssuesByNumber(
                apiKey,
                { teamKey: parsed.teamKey, number: parsed.number },
                wsKey,
                this.metas?.[wsKey] ?? null,
                fetch,
                makeScheduleTimeout(spawnCx),
              );
              for (const row of rows) {
                if (row?.id && !seen.has(row.id)) {
                  seen.add(row.id);
                  found.push(row);
                }
              }
              if (parsed.kind === "identifier" && found.length > 0) break;
            } catch (err) {
              lastErr = err;
            }
          }
          if (!this.alive || this.remoteSearchSeq !== seq) return;
          this.remoteSearchLoading = false;
          if (!found.length && lastErr) {
            this.remoteSearchError = String(lastErr?.message ?? lastErr);
          } else {
            this.remoteSearchIssues = found;
            this.remoteSearchError = null;
            this.remoteSearchCache.set(cacheKey, { issues: found, at: Date.now() });
          }
          spawnCx.notify();
        } catch (err) {
          if (!this.alive || this.remoteSearchSeq !== seq) return;
          this.remoteSearchLoading = false;
          this.remoteSearchError = String(err?.message ?? err);
          spawnCx.notify();
        }
      });
    };

    if (immediate || !cx?.timer?.after) {
      runLookup(cx);
    } else {
      this.remoteSearchTimer = cx.timer.after(220, (timerCx) => {
        this.remoteSearchTimer = null;
        runLookup(timerCx ?? cx);
      });
    }
  }

  closeIssueSearch(cx) {
    this.issueSearchOpen = false;
    this.issueSearchNeedsFocus = false;
    this.searchInput.set_value("");
    this.text = "";
    this.clearRemoteSearch();
    this.searchInput.blur();
    this.focusedInputs.delete("search");
    this.focusHandle.focus();
    this.resetListSelection();
    cx.notify();
  }

  handleKeyDown(e, visibleFlat, pickerOptions, cx, visibleProjectsFlat = [], navItems = []) {
    const key = e.keystroke;
    if (this.navDrawerOpen) {
      cx.stop_propagation();
      if (key === "escape" || key === "m") this.toggleNavDrawer(cx);
      else if (key === "w" && pickerOptions.workspace.length > 1) {
        this.toggleNavDrawer(cx);
        this.toggleListPicker("workspace", pickerOptions.workspace, cx);
      } else if (key === "enter") navItems[this.navFocusIdx]?.activate(cx);
      else if (navItems.length && ["j", "k", "up", "down"].includes(key)) {
        const delta = key === "j" || key === "down" ? 1 : -1;
        this.navFocusIdx = Math.max(0, Math.min(navItems.length - 1, this.navFocusIdx + delta));
        this.navFocusVisible = true;
        this.navScroll.scroll_to_item(navItems[this.navFocusIdx].rowIndex ?? 0);
        cx.notify();
      }
      return;
    }
    if (key === "m" && this.focusedInputs.size === 0 && TOP_MODES.has(this.mode)) {
      cx.stop_propagation();
      this.toggleNavDrawer(cx);
      return;
    }
    const isInitiatives = this.mode === "initiatives";
    if (isInitiatives || this.listPicker) cx.stop_propagation();
    if (this.mode === "list" && !this.listPicker &&
        this.issueSearchOpen && e.keystroke === "escape") {
      cx.stop_propagation();
      this.closeIssueSearch(cx);
      return;
    }
    if (this.focusedInputs.size > 0) {
      if (e.keystroke === "escape") {
        for (const st of this.allInputStates) st?.blur();
        this.focusHandle.focus();
        cx.notify();
      }
      return;
    }
    if (this.mode === "detail" && !this.detailPicker && e.keystroke === "c") {
      this.toggleComments(cx);
      return;
    }
    if (this.mode === "detail" && e.keystroke === "p") {
      this.toggleProjectPane(cx);
      return;
    }
    if (this.mode === "list" && !this.listPicker && e.keystroke === "shift-p") {
      this.openProjectsView(cx);
      return;
    }
    if (this.mode === "projects" || isInitiatives) {
      if (isInitiatives && !this.listPicker && e.keystroke === "shift-p") {
        this.openProjectsView(cx);
        return;
      }
      const pAction = projectListKeyAction(e.keystroke, this.listPicker, pickerOptions.workspace.length);
      if (!pAction) return;
      if (isInitiatives && pAction.type === "group") {
        this.setInitiativeProjectSort(this.initiativeProjectSort === "status" ? "name" : "status", cx);
        return;
      }
      if (isInitiatives && ["move", "detail", "tab", "search", "browser"].includes(pAction.type)) return;
      const options = pickerOptions[this.listPicker] ?? [];
      const pickerIdx = Math.min(this.pickerIdx, options.length - 1);
      const curPIdx = Math.min(Math.max(0, this.projectSelectedIdx), visibleProjectsFlat.length - 1);
      const project = visibleProjectsFlat[curPIdx]?.project;
      switch (pAction.type) {
        case "toggle-picker":
          this.toggleListPicker(pAction.picker, pickerOptions[pAction.picker], cx);
          break;
        case "close-picker":
          this.listPicker = null;
          cx.notify();
          break;
        case "move-picker":
          if (options.length > 0) {
            this.pickerIdx = Math.max(0, Math.min(options.length - 1, pickerIdx + pAction.delta));
            this.pickerScroll.scroll_to_item(this.pickerIdx);
            cx.notify();
          }
          break;
        case "pick":
          if (options[pickerIdx]) this.selectWorkspace(options[pickerIdx].value, cx);
          break;
        case "move":
          if (project) {
            this.projectSelectedIdx = Math.max(0, Math.min(visibleProjectsFlat.length - 1, curPIdx + pAction.delta));
            this.projectsScroll.scroll_to_item(visibleProjectsFlat[this.projectSelectedIdx].childIndex);
            cx.notify();
          }
          break;
        case "detail":
          if (project) {
            this.projectSelectedIdx = curPIdx;
            this.openProjectDetail(project, cx, "projects");
          }
          break;
        case "tab":
          this.setProjectTab(pAction.tab, cx);
          break;
        case "search":
          cx.stop_propagation();
          this.projectSearchInput.focus();
          break;
        case "create":
          this.openCreateForm(cx);
          break;
        case "board":
          this.openBoard();
          break;
        case "refresh":
          this.refresh(cx);
          break;
        case "browser":
          if (project) openUrl(project.url, cx);
          break;
        case "group":
          this.setProjectGroupBy(this.projectGroupBy === "status" ? "none" : "status", cx);
          break;
        case "issues":
          this.openIssuesView(cx);
          break;
        case "escape":
          if (props()?.overlay) closeOverlay(props()?.overlay);
          break;
      }
      return;
    }

    if (["home", "triage", "views", "view-detail", "doc-detail"].includes(this.mode) && !this.listPicker) {
      this.handleTeamKeys(key, pickerOptions, cx);
      return;
    }
    const action = this.mode === "list" || this.listPicker
      ? listKeyAction(e.keystroke, this.listPicker, pickerOptions.workspace.length)
      : e.keystroke === "escape" ? { type: "escape" } : null;
    if (!action) return;

    if (action.type === "escape") {
      if (this.mode === "project-detail") {
        if (this.projectDetailPicker) {
          this.projectDetailPicker = null;
          cx.notify();
        } else {
          this.exitProjectDetail(cx);
        }
        return;
      }
      if (this.detailPicker) {
        this.detailPicker = null;
        cx.notify();
      } else if (this.createPicker) {
        this.createPicker = null;
        cx.notify();
      } else if (this.mode !== "list") {
        let nextMode = "list";
        if (this.mode === "create") {
          this.cancelCreateForm(cx);
          return;
        } else if (this.mode === "detail") {
          this.detailReqSeq++;
          this.detailLoading = false;
          this.detailPicker = null;
          this.detailIssueId = null;
          this.lastDetailIssue = null;
          this.detailComments = [];
          this.collapsedComments.clear();
          nextMode = this.issueBackMode();
          this.detailReturnMode = "list";
        }
        this.error = null;
        this.mode = nextMode;
        this.loadActiveResource(cx);
        cx.notify();
      } else if (props()?.overlay) {
        closeOverlay(props()?.overlay);
      }
      return;
    }

    const options = pickerOptions[this.listPicker] ?? [];
    const pickerIdx = Math.min(this.pickerIdx, options.length - 1);
    const curIdx = Math.min(Math.max(0, this.selectedIdx), visibleFlat.length - 1);
    const issue = visibleFlat[curIdx]?.issue;
    switch (action.type) {
      case "toggle-picker":
        this.toggleListPicker(action.picker, pickerOptions[action.picker], cx);
        break;
      case "close-picker":
        this.listPicker = null;
        cx.notify();
        break;
      case "move-picker":
        if (options.length > 0) {
          this.pickerIdx = Math.max(0, Math.min(options.length - 1, pickerIdx + action.delta));
          this.pickerScroll.scroll_to_item(this.pickerIdx);
          cx.notify();
        }
        break;
      case "pick":
        if (options[pickerIdx]) this.selectWorkspace(options[pickerIdx].value, cx);
        break;
      case "move":
        if (issue) {
          this.selectedIdx = Math.max(0, Math.min(visibleFlat.length - 1, curIdx + action.delta));
          this.listScroll.scroll_to_item(visibleFlat[this.selectedIdx].childIndex);
          cx.notify();
        }
        break;
      case "detail":
        if (issue) {
          this.selectedIdx = curIdx;
          this.openDetail(issue, cx);
        }
        break;
      case "status": this.setListStatus(action.status, cx); break;
      case "create": this.openCreateForm(cx); break;
      case "board": this.openBoard(); break;
      case "group": this.cycleGroupBy(cx); break;
      case "refresh": this.refresh(cx); break;
      case "search":
        cx.stop_propagation();
        this.openIssueSearch(cx);
        break;
      case "browser": if (issue) openUrl(issue.url, cx); break;
      case "agent": if (issue) this.startAgent(issue); break;
    }
  }

  headerIconBtn(id, iconEl, tooltip, onClick, p, active = false) {
    return div()
      .id(id)
      .size(24)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .cursor_pointer()
      .bg(active ? p.selected : p.chrome)
      .text_color(active ? p.fg : p.muted)
      .hover((s) => s.bg(p.hover).text_color(p.fg))
      .accessibility_label(tooltip)
      .tooltip(tooltip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
        cx.notify();
      })
      .child(iconEl);
  }

  rowIconBtn(id, iconEl, tooltip, onClick, p) {
    return div()
      .id(id)
      .size(20)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(5)
      .cursor_pointer()
      .text_color(p.muted)
      .hover((s) => s.bg(p.raised).text_color(p.fg))
      .accessibility_label(tooltip)
      .tooltip(tooltip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
        cx.notify();
      })
      .child(iconEl);
  }

  pillActionBtn(id, iconName, label, tooltip, onClick, p) {
    return h_flex()
      .id(id)
      .flex_none()
      .h(20)
      .px(6)
      .gap(4)
      .items_center()
      .rounded(5)
      .cursor_pointer()
      .border_1()
      .border_color(p.border)
      .text_size(10)
      .text_color(p.muted)
      .hover((s) => s.bg(p.raised).text_color(p.fg))
      .accessibility_label(tooltip)
      .tooltip(tooltip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
      })
      .child(icon(iconName, 10.5, p.muted))
      .child(label);
  }

  dueBadge(issue, p, compact = false) {
    const info = dueInfo(issue.dueDate);
    const hasFutureReminder = Boolean(issue.reminderAt && Date.parse(issue.reminderAt) > Date.now());
    if (!info && !hasFutureReminder) return null;
    const baseHex =
      info?.kind === "overdue"
        ? p.danger
        : info?.kind === "today"
          ? p.warning
          : p.accent;
    const bgHex = p.tintBg(baseHex);
    const inkHex = p.tintInk(baseHex);
    const text = info ? info.label : "Reminder";
    const leadIcon = hasFutureReminder ? "bell" : "calendar";
    return h_flex()
      .when(compact, (el) => el.min_w(0).tooltip(text))
      .when(!compact, (el) => el.flex_none())
      .h(compact ? 18 : 19)
      .px(5.5)
      .gap(3.5)
      .items_center()
      .rounded(5)
      .border_1()
      .border_color(p.border)
      .bg(bgHex)
      .text_size(9.5)
      .text_color(inkHex)
      .child(icon(leadIcon, 10, inkHex))
      .child(compact ? div().min_w(0).truncate().child(text) : text);
  }

  liveMatchPill(issue, match, p, compact = false) {
    if (!match) return null;
    const st = match.status;
    const isWorking = st === "working";
    const baseHex =
      isWorking
        ? p.warning
        : st === "blocked"
          ? p.danger
          : st === "done"
            ? p.success
            : p.accent;
    const bgHex = p.tintBg(baseHex);
    const inkHex = p.tintInk(baseHex);
    const label =
      isWorking
        ? "Working"
        : st === "blocked"
          ? "Blocked"
          : st === "done"
            ? "Done"
            : "Tab";
    return h_flex()
      .id(`live-${issue.id}`)
      .when(compact, (el) => el.min_w(0))
      .when(!compact, (el) => el.flex_none())
      .h(compact ? 18 : 19)
      .px(5.5)
      .gap(4)
      .items_center()
      .rounded(5)
      .cursor_pointer()
      .border_1()
      .border_color(p.border)
      .bg(bgHex)
      .text_size(9.5)
      .text_color(inkHex)
      .hover((s) => s.bg(p.hover).text_color(p.ink(inkHex, p.hover)))
      .tooltip(`Jump to active Herdr tab (${match.tabName || match.branch || "open"})`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.jumpToMatch(match);
      })
      .when(isWorking, (el) => el.child(icon("spinner", 10, inkHex).spin(900)))
      .when(!isWorking, (el) => el.child(icon("terminal", 10, inkHex)))
      .child(compact ? div().min_w(0).truncate().child(label) : label);
  }

  renderListPicker(options, p) {
    const highlight = Math.min(this.pickerIdx, options.length - 1);
    return v_flex().flex_1().min_h(0).px(10).py(10).gap(4)
      .child(div().flex_none().px(7).text_size(10.5).text_color(p.dim).child("Workspace"))
      .child(
        div().flex_1().min_h(0).relative()
          .child(
            v_flex().id("linear-list-picker").absolute().inset_0()
              .overflow_y_scroll().track_scroll(this.pickerScroll).gap(1)
              .children(options.map((option, index) => {
                const rowBg = option.current ? p.selected : index === highlight ? p.hover : p.bg;
                return h_flex()
                  .id(option.id)
                  .h(26)
                  .flex_none()
                  .px(7)
                  .gap(5)
                  .items_center()
                  .rounded(5)
                  .cursor_pointer()
                  .text_size(10.5)
                  .bg(rowBg)
                  .text_color(p.ink(option.current || index === highlight ? p.fg : p.muted, rowBg))
                  .hover((st) => st.bg(p.hover).text_color(p.ink(p.fg, p.hover)))
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .on_click((_e, cx) => this.selectWorkspace(option.value, cx))
                  .child(icon(option.current ? "check" : option.icon, 10.5, p.ink(option.current ? p.accent : p.dim, rowBg)))
                  .child(div().flex_1().min_w(0).truncate().child(option.label))
                  .child(div().flex_none().text_size(10).text_color(p.ink(p.dim, rowBg)).child(`${option.count}${option.truncated ? "+" : ""}`));
              })),
          )
          .child(Scrollbar.vertical("linear-list-picker").absolute().inset_0()),
      );
  }

  renderPager(idPrefix, page, total, p, onPage) {
    const pageCount = Math.max(1, Math.ceil(total / ISSUE_PAGE_SIZE));
    const from = page * ISSUE_PAGE_SIZE + 1;
    const to = Math.min(total, (page + 1) * ISSUE_PAGE_SIZE);
    const button = (id, label, enabled, target) =>
      h_flex()
        .id(`${idPrefix}-pager-${id}`)
        .h(26)
        .px(10)
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(6)
        .border_1()
        .border_color(p.border)
        .text_size(11)
        .text_color(enabled ? p.fg : p.dim)
        .when(enabled, (el) =>
          el
            .cursor_pointer()
            .hover((s) => s.bg(p.hover))
            .on_click((_e, cx) => {
              cx.stop_propagation();
              onPage(target, cx);
            }),
        )
        .child(label);
    return h_flex()
      .id(`${idPrefix}-pager`)
      .h(36)
      .px(8)
      .gap(8)
      .flex_none()
      .items_center()
      .justify_center()
      .child(button("prev", "Previous", page > 0, page - 1))
      .child(
        div()
          .text_size(11)
          .text_color(p.muted)
          .child(`${from}–${to} of ${total} · Page ${page + 1}/${pageCount}`),
      )
      .child(button("next", "Next", page < pageCount - 1, page + 1));
  }

  renderRow(issue, isSelected, match, p, detailReturnMode = "list") {
    const isHovered = this.hoverRowId === issue.id;
    const rowSurface = isHovered ? p.hover : isSelected ? p.selected : p.bg;
    const stateColor = p.stateColor(issue.stateType, issue.state, rowSurface);
    const stIcon = stateIconName(issue.stateType, issue.state);
    const badge = this.dueBadge(issue, p, true);
    const livePill = this.liveMatchPill(issue, match, p, true);
    const doneBusy = this.completingIds.has(issue.id);
    const created = issueCreatedDate(issue.createdAt);

    return v_flex()
      .id(`issue-${issue.id}`)
      .flex_none()
      .min_h(44)
      .px(10)
      .py(6)
      .justify_center()
      .gap(2)
      .border_b(1)
      .border_color(p.border)
      .cursor_pointer()
      .when(isSelected, (el) => el.bg(p.selected))
      .hover((s) => s.bg(p.hover))
      .on_hover((hovered, cx) => {
        const next = hovered ? issue.id : this.hoverRowId === issue.id ? null : this.hoverRowId;
        if (next !== this.hoverRowId) {
          this.hoverRowId = next;
          cx.notify();
        }
      })
      .on_click((_e, cx) => this.openDetail(issue, cx, detailReturnMode))
      .child(
        h_flex()
          .h(18)
          .gap(6)
          .items_center()
          .child(icon(priorityIconName(issue.priority), 11, p.priorityColor(issue.priority, rowSurface)))
          .child(
            div().id("st-ico-" + issue.id).size(13).flex_none()
              .tooltip(issue.state).child(icon(stIcon, 13, stateColor)),
          )
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(p.ink(p.fg, rowSurface)).child(issue.title))
          .when(Boolean(created), (el) => el.child(
            div().id("created-" + issue.id).flex_none().text_size(10.5).text_color(p.ink(p.dim, rowSurface))
              .tooltip(created.tooltip).child(created.label),
          )),
      )
      .child(
        h_flex()
          .h(18)
          .pl(36)
          .gap(5)
          .items_center()
          .text_size(10.5)
          .child(div().flex_none().text_color(p.ink(p.muted, rowSurface)).child(issue.identifier))
          .when(Boolean(badge), (el) => el.child(badge))
          .when(Boolean(livePill), (el) => el.child(livePill))
          .child(
            div().flex_1().min_w(0).truncate().text_color(p.ink(p.dim, rowSurface))
              .when(Boolean(issue.project) && this.groupBy !== "project", (el) => el.child(issue.project)),
          )
          .child(
            h_flex().h(18).flex_none().gap(2).items_center().justify_end()
              .when(!isHovered && !isSelected && Boolean(issue.assigneeName), (el) =>
                el.child(this.avatarBadge(issue.assigneeName, p).tooltip(issue.assigneeName)))
              .when(isHovered || isSelected, (el) =>
                el
                  .child(this.rowIconBtn(`ext-${issue.id}`, icon("external", 10.5, p.muted), "Open in Linear browser", (cx) => openUrl(issue.url, cx), p))
                  .when(Boolean(issue.doneStateId) && issue.stateType !== "completed" && issue.stateType !== "canceled", (actions) =>
                    actions.child(
                      this.rowIconBtn(
                        `done-${issue.id}`,
                        doneBusy ? icon("refresh", 10.5, p.warning).spin(900) : icon("check", 11, p.muted),
                        "Mark Done",
                        (cx) => this.completeIssue(issue, cx),
                        p,
                      ),
                    ),
                  )
                  .when(!issue.doneStateId || issue.stateType === "completed" || issue.stateType === "canceled", (actions) => actions.child(div().size(20).flex_none()))
                  .child(this.rowIconBtn(`agent-${issue.id}`, icon("bot", 10.5, p.muted), "Start agent in worktree", () => this.startAgent(issue), p)),
              ),
          ),
      );
  }

  glassIconBtn(id, iconSize, tooltip, onClick, g) {
    return div().id(id).size(24).flex_none().flex().items_center().justify_center()
      .rounded(6).cursor_pointer().text_color(g.muted)
      .hover((s) => s.bg(g.hover).text_color(g.fg))
      .tooltip(tooltip).accessibility_label(tooltip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
        cx.notify();
      })
      .child(icon("x", iconSize, g.muted));
  }

  acrylicGrainLayer() {
    return v_flex().absolute().inset_0().overflow_hidden()
      .children(Array.from({ length: 8 }, () =>
        image("mods/linear/assets/acrylic-grain.png").w(256).h(256).flex_none()));
  }

  renderProjectPane(issue, projects, p) {
    const g = p.glass;
    const scrollId = "detail-project-scroll";
    const key = issue.projectId ? `${issue.ws}:${issue.projectId}` : null;
    const cached = this.projectMilestones.get(key);
    const loading = key && this.milestoneRequest?.key === key && this.milestoneRequest.issueId === issue.id;
    const busy = this.busyIssueIds.has(issue.id);
    const selectedMilestone = issue.milestoneId;
    const stopMouseDown = (_e, cx) => cx.stop_propagation();
    const close = (cx) => {
      this.detailPicker = null;
      cx.notify();
    };
    const row = (id, glyph, name, selected, onClick, date = "") =>
      h_flex().id(id).h(26).flex_none().min_w(0).px(selected ? 5 : 6).gap(5).items_center()
        .rounded(6).text_size(10.5).text_color(g.fg)
        .when(selected, (el) => el.bg(g.selected).border_1().border_color(g.activeBorder))
        .when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(g.hover)))
        .on_mouse_down("left", stopMouseDown)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (!busy) onClick(cx);
        })
        .child(icon(glyph, 11, g.muted))
        .child(div().flex_1().min_w(0).truncate().child(name))
        .when(Boolean(date), (el) => el.child(div().flex_none().text_color(g.dim).child(date)))
        .when(selected, (el) => el.child(icon("check", 11, g.fg)));

    const milestoneRows = () => {
      const milestones = cached?.milestones;
      const pick = (id, cx) => {
        this.mutateIssue(issue, { projectMilestoneId: id }, id ? "Milestone updated" : "Milestone cleared", cx);
      };
      const rows = [];
      if (milestones?.length) {
        rows.push(row(`detail-milestone-clear`, "x", "No milestone",
          !selectedMilestone, (cx) => pick(null, cx)));
      }
      if (!milestones?.length) {
        const status = loading ? "Loading milestones…" : cached?.error ?? (milestones ? "No milestones" : "Milestones unavailable");
        rows.push(div().h(26).flex_none().px(6).flex().items_center().text_size(10.5).text_color(g.dim)
          .child(div().min_w(0).truncate().child(status)));
      } else {
        rows.push(...milestones.map((milestone) => row(
          `detail-milestone-${milestone.id}`, "diamond", milestone.name, milestone.id === selectedMilestone,
          (cx) => pick(milestone.id, cx), shortTargetDate(milestone.targetDate),
        )));
      }
      return rows;
    };

    const projectRows = issue?.projectId && !projects.some((project) => project.id === issue.projectId)
      ? [...projects, { id: issue.projectId, name: issue.project }]
      : projects;
    return h_flex().id("detail-project-catcher").absolute().inset_0().p(6).gap(6).bg(g.scrim)
      .on_mouse_down("left", stopMouseDown)
      .on_click((_e, cx) => { cx.stop_propagation(); close(cx); })
      .child(div().h_full().flex_1().min_w(44))
      .child(
        v_flex().id("detail-project-pane").h_full().min_h(0).w(256).max_w(256).min_w(0).flex_shrink(1)
          .relative().rounded(11).overflow_hidden().border_1().border_color(g.border).bg(g.surface).shadow_xl().text_color(g.fg)
          .on_mouse_down("left", stopMouseDown)
          .on_click((_e, cx) => cx.stop_propagation())
          .child(this.acrylicGrainLayer())
          .child(div().h(1).flex_none().bg(g.specular))
          .child(
            h_flex().h(34).flex_none().px(10).items_center().justify_between()
              .bg(g.header).border_b(1).border_color(g.divider)
              .child(div().min_w(0).truncate().text_size(11).font_medium().text_color(g.muted)
                .child("Project"))
              .child(this.glassIconBtn("detail-project-close", 11, "Close project pane", close, g)),
          )
          .child(
            div().flex_1().min_h(0).relative()
              .child(
                v_flex().id(scrollId).absolute().inset_0().overflow_y_scroll().track_scroll(this.projectScroll).p(6)
                  .child(row("detail-project-clear", "x", "No project", !issue.projectId, (cx) => {
                    this.mutateIssue(issue, { projectId: null, projectMilestoneId: null }, "Project cleared", cx);
                  }))
                  .children(projectRows.map((project) => {
                    const current = project.id === issue.projectId;
                    const pick = (cx) => {
                      if (!current) {
                        this.mutateIssue(issue, { projectId: project.id, projectMilestoneId: null }, "Project updated", cx, { keepProjectPane: true });
                      }
                    };
                    const showMilestones = current && issue.projectId;
                    return v_flex().flex_none().min_w(0)
                      .child(row(`detail-project-${project.id}`, project.icon ?? "folder",
                        project.name, current, pick))
                      .when(showMilestones, (el) =>
                        el.child(v_flex().min_w(0).pl(18).children(milestoneRows())));
                  })),
              )
              .child(Scrollbar.vertical(scrollId).absolute().inset_0()),
          ),
      );
  }

  renderDetail(issue, liveMatch, p, bare) {
    const meta = this.metas?.[issue.ws];
    const authorLabels = commentAuthorLabels(this.detailComments.slice(-100));
    const teamMeta = meta?.teams?.find((tm) => tm.id === issue.teamId || tm.key === issue.team) ?? null;
    const states = teamMeta?.states ?? [];
    const projects = meta?.projects ?? [];
    const projectPaneOpen = this.detailPicker === "project";
    const projectLabel = issue.project
      ? `${issue.project}${issue.milestone ? ` › ${issue.milestone}` : ""}`
      : "No project";
    const linkedProject = issue.projectId
      ? (meta?.allProjects ?? meta?.projects ?? []).find((pr) => pr.id === issue.projectId) ?? {
          id: issue.projectId,
          name: issue.project ?? "",
        }
      : null;
    const prioObj = PRIORITIES.find((pr) => pr.value === (issue.priority ?? 0)) ?? PRIORITIES[0];
    const prioColor = p.priorityColor(issue.priority, p.raised);
    const stateColor = p.stateColor(issue.stateType, issue.state, p.raised);
    const hasFutureReminder = Boolean(issue.reminderAt && Date.parse(issue.reminderAt) > Date.now());
    const dueLabel = issue.dueDate ? `${shortDate(issue.dueDate)}${hasFutureReminder ? " · 9am" : ""}` : "Set due";
    const { terminalId } = activeLocation();

    const propChip = (id, iconName, iconColor, val, active, onClick, textColor = null) =>
      h_flex()
        .id(id)
        .h(25)
        .px(8)
        .gap(5)
        .min_w(0)
        .when(id !== "pick-state", (el) => el.flex_none())
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .border_1()
        .border_color(p.border)
        .bg(active ? p.selected : p.raised)
        .hover((s) => s.bg(p.hover))
        .on_click((_e, cx) => {
          onClick(cx);
          cx.notify();
        })
        .child(icon(iconName, 12, iconColor))
        .child(div().min_w(0).truncate().text_size(10.5).text_color(textColor ?? p.fg).child(val));

    return v_flex()
      .size_full()
      .min_h(0)
      .child(
        h_flex()
          .h(bare ? 34 : 40)
          .flex_none()
          .px(10)
          .gap(5)
          .items_center()
          .bg(p.chrome)
          .border_b(1)
          .border_color(p.border)
          .child(
            this.headerIconBtn(
              "detail-back",
              icon("back", 13.5, p.muted),
              this.detailReturnMode === "project-detail" ? "Back to project (Esc)" :
                this.detailReturnMode === "triage" ? "Back to Triage (Esc)" :
                this.detailReturnMode === "view-detail" ? "Back to saved view (Esc)" : "Back to issues (Esc)",
              (cx) => {
                this.clearInputFocus();
                this.detailReqSeq++;
                this.detailLoading = false;
                this.detailPicker = null;
                this.detailIssueId = null;
                this.lastDetailIssue = null;
                this.detailComments = [];
                this.collapsedComments.clear();
                this.error = null;
                this.mode = this.issueBackMode();
                this.detailReturnMode = "list";
                this.loadActiveResource(cx);
                cx.notify();
              },
              p,
            ),
          )
          .child(div().text_size(11.5).font_semibold().text_color(p.accent).child(issue.identifier))
          .child(
            this.headerIconBtn(
              "detail-copy",
              this.copiedTag === "id" ? icon("check", 12.5, p.success) : icon("copy", 12, p.muted),
              "Copy issue identifier",
              (cx) => this.copyText(issue.identifier, "id", cx),
              p,
            ),
          )
          .child(
            this.headerIconBtn(
              "detail-open",
              icon("external", 12.5, p.muted),
              "Open in Linear browser",
              (cx) => openUrl(issue.url, cx),
              p,
            ),
          )
          .when(Boolean(issue.branchName), (el) =>
            el.child(
              this.headerIconBtn(
                "detail-copy-branch",
                this.copiedTag === "branch" ? icon("check", 12.5, p.success) : icon("git-branch", 12.5, p.muted),
                `Copy branch: ${issue.branchName}`,
                (cx) => this.copyText(issue.branchName, "branch", cx),
                p,
              ),
            ),
          )
          .child(this.headerIconBtn(
            "detail-project",
            icon("folder", 12.5, projectPaneOpen ? p.fg : p.muted),
            `${issue.project ? `Project: ${issue.project}` : "Set project"} (p)`,
            (cx) => this.toggleProjectPane(cx), p, projectPaneOpen,
          ))
          .child(div().flex_1())
          .when(Boolean(terminalId), (el) =>
            el.child(this.pillActionBtn("detail-term", "terminal", "Term", "Send issue brief to active terminal", (cx) => this.sendToTerminal(issue, cx), p)),
          )
          .when(Boolean(liveMatch), (el) => el.child(this.liveMatchPill(issue, liveMatch, p)))
          .child(this.pillActionBtn("detail-agent", "bot", "Agent", "Start agent in worktree", () => this.startAgent(issue), p))
          .when(Boolean(props()?.overlay), (el) =>
            el.child(
              this.headerIconBtn(
                "detail-overlay-close",
                icon("x", 13.5, p.muted),
                "Close Linear overlay",
                () => closeOverlay(props()?.overlay),
                p,
              ),
            ),
          ),
      )
      .child(
        div()
          .flex_1()
          .min_h(0)
          .relative()
          .child(
            v_flex()
              .id("linear-detail-scroll")
              .absolute()
              .inset_0()
              .overflow_y_scroll()
              .track_scroll(this.detailScroll)
              .px(12)
              .py(12)
              .gap(11)
              .child(
                v_flex()
                  .gap(5)
                  .child(div().w_full().min_w(0).text_size(13.5).font_semibold().text_color(p.fg).child(issue.title))
                  .when(isTriageIssue(issue), (el) => el.child(this.renderTriageActions(issue, p, true)))
                  .child(
                    h_flex()
                      .id("detail-meta")
                      .flex_wrap()
                      .gap(6)
                      .items_center()
                      .text_size(10.5)
                      .text_color(p.dim)
                      .child(
                        h_flex()
                          .gap(4)
                          .items_center()
                          .child(icon("layers", 10.5, p.dim))
                          .child(div().child(`${meta?.label ?? issue.ws} · ${issue.teamName || issue.team}`)),
                      )
                      .child(
                        h_flex()
                          .min_w(0)
                          .max_w("100%")
                          .gap(6)
                          .items_center()
                          .child(div().flex_none().child("·"))
                          .child(
                            linkedProject
                              ? div()
                                  .id("detail-meta-project")
                                  .min_w(0)
                                  .truncate()
                                  .rounded(4)
                                  .px(3)
                                  .cursor_pointer()
                                  .text_color(p.muted)
                                  .hover((s) => s.bg(p.hover).text_color(p.fg))
                                  .tooltip(`Open project: ${issue.project}`)
                                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                                  .on_click((_e, cx) => {
                                    cx.stop_propagation();
                                    this.openProjectDetail(linkedProject, cx, "detail", issue.ws);
                                  })
                                  .child(projectLabel)
                              : div().min_w(0).truncate().child(projectLabel),
                          ),
                      ),
                  ),
              )
              .child(
                h_flex()
                  .id("detail-properties")
                  .gap(5)
                  .child(
                    propChip(
                      "pick-state",
                      stateIconName(issue.stateType, issue.state),
                      stateColor,
                      issue.state,
                      this.detailPicker === "state",
                      () => { this.detailPicker = this.detailPicker === "state" ? null : "state"; },
                    ),
                  )
                  .child(
                    propChip(
                      "pick-prio",
                      priorityIconName(issue.priority),
                      prioColor,
                      prioObj.short,
                      this.detailPicker === "priority",
                      () => { this.detailPicker = this.detailPicker === "priority" ? null : "priority"; },
                    ),
                  )
                  .child(
                    propChip(
                      "pick-due",
                      hasFutureReminder ? "bell" : "calendar",
                      issue.dueDate ? p.warning : p.muted,
                      dueLabel,
                      this.detailPicker === "due",
                      () => { this.detailPicker = this.detailPicker === "due" ? null : "due"; },
                      issue.dueDate ? p.warning : null,
                    ),
                  ),
              )
              .when(this.detailPicker === "state" && states.length > 0, (el) =>
                el.child(
                  h_flex()
                    .flex_wrap()
                    .p(8)
                    .gap(4)
                    .rounded(8)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.raised)
                    .children(
                      states.map((st) =>
                        h_flex()
                          .id(`st-${st.id}`)
                          .h(23)
                          .px(7.5)
                          .gap(4.5)
                          .items_center()
                          .rounded(5)
                          .cursor_pointer()
                          .bg(st.id === issue.stateId ? p.selected : p.bg)
                          .hover((s) => s.bg(p.hover))
                          .on_click((_e, cx) => this.mutateIssue(issue, { stateId: st.id }, "State updated", cx))
                          .child(icon(stateIconName(st.type, st.name), 11.5, p.stateColor(st.type, st.name, p.bg)))
                          .child(div().text_size(10.5).child(st.name)),
                      ),
                    ),
                ),
              )
              .when(this.detailPicker === "priority", (el) =>
                el.child(
                  h_flex()
                    .flex_wrap()
                    .p(8)
                    .gap(4)
                    .rounded(8)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.raised)
                    .children(
                      PRIORITIES.map((pr) =>
                        h_flex()
                          .id(`pr-${pr.value}`)
                          .h(23)
                          .px(8)
                          .gap(5)
                          .items_center()
                          .rounded(5)
                          .cursor_pointer()
                          .text_size(10.5)
                          .bg(pr.value === issue.priority ? p.selected : p.bg)
                          .hover((s) => s.bg(p.hover))
                          .on_click((_e, cx) => this.mutateIssue(issue, { priority: pr.value }, "Priority updated", cx))
                          .child(icon(priorityIconName(pr.value), 11.5, p.priorityColor(pr.value, p.bg)))
                          .child(pr.label),
                      ),
                    ),
                ),
              )
              .when(this.detailPicker === "due", (el) =>
                el.child(
                  v_flex()
                    .p(9)
                    .gap(7)
                    .rounded(8)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.raised)
                    .child(
                      h_flex()
                        .gap(5)
                        .items_center()
                        .text_size(10)
                        .text_color(p.muted)
                        .child(icon("bell", 11, p.warning))
                        .child("Sets Linear dueDate + 9:00 AM Linear reminder (when future):"),
                    )
                    .child(
                      h_flex()
                        .flex_wrap()
                        .gap(4)
                        .children(
                          DUE_PRESETS.map((pr) =>
                            h_flex()
                              .id(`due-preset-${pr.id}`)
                              .h(23)
                              .px(7.5)
                              .gap(4)
                              .items_center()
                              .rounded(5)
                              .cursor_pointer()
                              .text_size(10.5)
                              .bg(p.bg)
                              .hover((s) => s.bg(p.hover))
                              .on_click((_e, cx) => this.applyDuePresetInDetail(issue, pr.id, cx))
                              .child(icon(pr.id === "clear" ? "x" : "calendar", 10.5, p.muted))
                              .child(pr.label),
                          ),
                        ),
                    )
                    .child(
                      h_flex()
                        .gap(5)
                        .items_center()
                        .child(
                          h_flex()
                            .flex_1()
                            .h(26)
                            .px(8)
                            .gap(5)
                            .items_center()
                            .rounded(5)
                            .border_1()
                            .border_color(p.border)
                            .bg(p.input)
                            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                            .child(icon("calendar", 11.5, p.dim))
                            .child(div().flex_1().h_full().child(Input.new(this.customDueInput).h_full().text_size(11).text_color(p.fg))),
                        )
                        .child(
                          h_flex()
                            .id("due-apply-btn")
                            .h(26)
                            .px(10)
                            .gap(4)
                            .flex_none()
                            .items_center()
                            .rounded(5)
                            .cursor_pointer()
                            .bg(p.ctaBg)
                            .text_color(p.ctaFg)
                            .text_size(10.5)
                            .font_medium()
                            .on_click((_e, cx) => this.applyCustomDueInDetail(cx))
                            .child(icon("bell", 11, p.ctaFg))
                            .child("Schedule"),
                        ),
                    ),
                ),
              )
              .when(Boolean(issue.labels?.length), (el) =>
                el.child(
                  h_flex()
                    .flex_wrap()
                    .gap(4)
                    .children(
                      issue.labels.map((lb) => {
                        const lbHex = p.labelColor(lb.color);
                        const lbBg = p.tintBg(lbHex, p.isDark ? 0.14 : 0.1);
                        const lbInk = p.tintInk(lbHex, p.isDark ? 0.14 : 0.1);
                        return h_flex()
                          .px(6.5)
                          .py(1.5)
                          .gap(4)
                          .items_center()
                          .rounded(5)
                          .border_1()
                          .border_color(p.border)
                          .bg(lbBg)
                          .text_size(10)
                          .text_color(lbInk)
                          .child(div().size(5.5).rounded_full().bg(lbInk))
                          .child(lb.name);
                      }),
                    ),
                ),
              )
              .when(Boolean(issue.parent) || Boolean(issue.children?.length), (el) =>
                el.child(
                  v_flex()
                    .p(8)
                    .gap(5)
                    .rounded(8)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.raised)
                    .when(Boolean(issue.parent), (pEl) =>
                      pEl.child(
                        h_flex()
                          .gap(5)
                          .items_center()
                          .cursor_pointer()
                          .text_size(10.5)
                          .on_click((_e, cx) => {
                            const found = this.issues.find((x) => x.id === issue.parent.id);
                            if (found) this.openDetail(found, cx);
                            else openUrl(issue.parent.url, cx);
                          })
                          .child(icon("git-branch", 11, p.dim))
                          .child(div().text_color(p.dim).child("Parent:"))
                          .child(div().text_color(p.accent).child(issue.parent.identifier))
                          .child(div().flex_1().min_w(0).truncate().text_color(p.muted).child(issue.parent.title)),
                      ),
                    )
                    .children(
                      (issue.children ?? []).map((ch) =>
                        h_flex()
                          .id(`sub-${ch.id}`)
                          .gap(5)
                          .items_center()
                          .cursor_pointer()
                          .text_size(10.5)
                          .on_click((_e, cx) => {
                            const found = this.issues.find((x) => x.id === ch.id);
                            if (found) this.openDetail(found, cx);
                            else openUrl(ch.url, cx);
                          })
                          .child(icon(stateIconName(ch.stateType, ch.state), 11, p.stateColor(ch.stateType, ch.state, p.raised)))
                          .child(div().text_color(p.accent).child(ch.identifier))
                          .child(div().flex_1().min_w(0).truncate().text_color(p.muted).child(ch.title)),
                      ),
                    ),
                ),
              )
              .child(
                v_flex()
                  .p(9)
                  .gap(6)
                  .rounded(8)
                  .border_1()
                  .border_color(p.border)
                  .bg(p.raised)
                  .child(div().text_size(10.5).font_medium().text_color(p.ink(p.dim, p.raised)).child("Description"))
                  .when(Boolean(issue.description?.trim()), (el) =>
                    el.child(
                      div()
                        .w_full()
                        .min_w(0)
                        .child(
                          TextView.markdown(`desc-${issue.id}-${this.detailRev}-${p.key}`, issue.description)
                            .raw_html(false)
                            .on_link_click((url, cx) => openUrl(url, cx)),
                        ),
                    ),
                  )
                  .when(!issue.description?.trim(), (el) =>
                    el.child(
                      div()
                        .text_size(11)
                        .text_color(p.ink(p.dim, p.raised))
                        .child(this.detailLoading ? "Loading description…" : "No description."),
                    ),
                  ),
              )
              .child(
                v_flex()
                  .gap(7)
                  .child(
                    h_flex()
                      .id("detail-comments-toggle")
                      .gap(5)
                      .items_center()
                      .rounded(4)
                      .cursor_pointer()
                      .hover((s) => s.bg(p.hover))
                      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                      .on_click((_e, cx) => {
                        cx.stop_propagation();
                        this.toggleComments(cx);
                      })
                      .child(icon(this.commentsHidden ? "chevron-right" : "chevron-down", 10.5, p.dim))
                      .child(icon("message-square", 12, p.muted))
                      .child(
                        div()
                          .text_size(11)
                          .font_medium()
                          .text_color(p.muted)
                          .child(
                            `Comments (${this.detailComments.length})${
                              !this.commentsHidden && this.detailComments.length > 100 ? " · latest 100 shown" : ""
                            }${this.detailLoading ? " · loading…" : ""}`,
                          ),
                      ),
                  )
                  .when(!this.commentsHidden, (el) => el.children(
                    this.detailComments.slice(-100).map((c, idx) => {
                      const collapsed = this.collapsedComments.has(c.id);
                      return v_flex()
                        .p(8)
                        .gap(4)
                        .rounded(8)
                        .border_1()
                        .border_color(p.border)
                        .bg(p.raised)
                        .child(
                          h_flex()
                            .id(`detail-comment-toggle-${c.id}`)
                            .gap(4)
                            .items_center()
                            .rounded(4)
                            .cursor_pointer()
                            .hover((s) => s.bg(p.hover))
                            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                            .on_click((_e, cx) => {
                              cx.stop_propagation();
                              if (this.collapsedComments.has(c.id)) this.collapsedComments.delete(c.id);
                              else this.collapsedComments.add(c.id);
                              cx.notify();
                            })
                            .child(icon(collapsed ? "chevron-right" : "chevron-down", 10.5, p.dim))
                            .child(
                              div().min_w(0).truncate().text_size(10.5).font_medium().text_color(p.fg)
                                .when(collapsed, (author) => author.max_w(120))
                                .child(authorLabels.get(String(c.author ?? "").trim()) ?? c.author),
                            )
                            .child(
                              div().flex_1().min_w(0).truncate().text_size(10.5).text_color(p.ink(p.dim, p.raised))
                                .when(collapsed, (preview) => preview.child(commentPreview(c.body))),
                            )
                            .child(div().flex_none().text_size(10).text_color(p.dim).child(ago(c.createdAt))),
                        )
                        .when(!collapsed, (card) => card.child(
                          div()
                            .w_full()
                            .min_w(0)
                            .child(
                              TextView.markdown(`cmt-${c.id}-${idx}-${this.detailRev}-${p.key}`, c.body)
                                .raw_html(false)
                                .on_link_click((url, cx) => openUrl(url, cx)),
                            ),
                        ));
                    }),
                  ))
                  .child(
                    v_flex()
                      .gap(6)
                      .child(
                        div()
                          .px(9)
                          .py(7)
                          .rounded(8)
                          .border_1()
                          .border_color(p.border)
                          .bg(p.input)
                          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                          .child(Textarea.new(this.commentInput).w_full().text_size(11.5).text_color(p.fg)),
                      )
                      .child(
                        h_flex()
                          .items_center()
                          .child(div().flex_1().text_size(10.5).text_color(p.danger).truncate().child(this.error ?? ""))
                          .child(
                            h_flex()
                              .id("post-comment-btn")
                              .h(26)
                              .px(10)
                              .gap(5)
                              .flex_none()
                              .items_center()
                              .rounded(6)
                              .cursor_pointer()
                              .bg(p.ctaBg)
                              .text_color(p.ctaFg)
                              .text_size(11)
                              .font_medium()
                              .on_click((_e, cx) => this.submitComment(cx))
                              .child(icon("send", 11, p.ctaFg))
                              .child(this.postingCommentIds.has(issue.id) ? "Saving…" : "Post comment"),
                          ),
                      ),
                  ),
              ),
          )
          .child(Scrollbar.vertical("linear-detail-scroll").absolute().inset_0())
          .when(projectPaneOpen, (el) => el.child(this.renderProjectPane(issue, projects, p))),
      );
  }

  renderCreateForm(p, bare) {
    const wsKeys = this.knownWorkspaceKeys();
    const activeCreateWs = resolveActiveWorkspace(this.createWs, wsKeys) ?? this.createWs;
    const hasCreateKey = Boolean(this.activeKeyFor(activeCreateWs));
    const isCreating = this.creatingSeq === this.createSessionSeq;
    const canSubmit = Boolean(hasCreateKey && !isCreating);
    const { meta, teams, selectedTeam, states, selectedState, projects, selectedProject } =
      this.resolveCreateSelection(activeCreateWs);
    const prioObj = PRIORITIES.find((pr) => pr.value === this.createPriority) ?? PRIORITIES[0];
    const prioColor = p.priorityColor(this.createPriority, p.raised);

    return v_flex()
      .size_full()
      .min_h(0)
      .child(
        h_flex()
          .h(bare ? 34 : 40)
          .flex_none()
          .px(10)
          .gap(6)
          .items_center()
          .bg(p.chrome)
          .border_b(1)
          .border_color(p.border)
          .child(
            this.headerIconBtn(
              "create-back",
              icon("back", 13.5, p.muted),
              "Cancel (Esc)",
              (cx) => this.cancelCreateForm(cx),
              p,
            ),
          )
          .child(icon("plus", 13.5, p.accent))
          .child(div().font_semibold().text_size(12.5).child("New Linear Issue"))
          .child(div().flex_1())
          .when(Boolean(props()?.overlay), (el) =>
            el.child(
              this.headerIconBtn(
                "create-overlay-close",
                icon("x", 13.5, p.muted),
                "Close Linear overlay",
                () => closeOverlay(props()?.overlay),
                p,
              ),
            ),
          ),
      )
      .child(
        div()
          .flex_1()
          .min_h(0)
          .relative()
          .child(
            v_flex()
              .id("linear-create-scroll")
              .absolute()
              .inset_0()
              .overflow_y_scroll()
              .track_scroll(this.createScroll)
              .px(12)
              .py(12)
              .gap(11)
              .when(wsKeys.length > 1, (el) =>
                el.child(
                  h_flex()
                    .flex_wrap()
                    .gap(4)
                    .children(
                      wsKeys.map((wk) =>
                        h_flex()
                          .id(`cws-${wk}`)
                          .h(24)
                          .px(8)
                          .gap(4)
                          .items_center()
                          .rounded(6)
                          .cursor_pointer()
                          .text_size(11)
                          .bg(activeCreateWs === wk ? p.selected : p.raised)
                          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                          .on_click((_e, cx) => {
                            if (this.creatingSeq === this.createSessionSeq) return;
                            this.error = null;
                            this.applyCreateWorkspaceDefaults(wk);
                            cx.notify();
                          })
                          .child(icon("layers", 11, p.muted))
                          .child(this.metas?.[wk]?.label ?? this.labels?.[wk] ?? wk),
                      ),
                    ),
                ),
              )
              .child(
                v_flex()
                  .gap(5)
                  .child(div().text_size(10.5).text_color(p.dim).child("Team"))
                  .child(
                    h_flex()
                      .flex_wrap()
                      .gap(4)
                      .children(
                        teams.map((tm) =>
                          div()
                            .id(`cteam-${tm.id}`)
                            .h(24)
                            .px(8)
                            .flex()
                            .items_center()
                            .rounded(6)
                            .cursor_pointer()
                            .text_size(11)
                            .bg(selectedTeam?.id === tm.id ? p.selected : p.raised)
                            .on_click((_e, cx) => {
                              this.createTeamId = tm.id;
                              this.createStateId = tm.defaultTodoStateId;
                              if (this.createProjectId) {
                                const curProj = (meta?.projects ?? []).find((pr) => pr.id === this.createProjectId);
                                if (!curProj || (curProj.teamIds?.length && !curProj.teamIds.includes(tm.id))) {
                                  this.createProjectId = null;
                                }
                              }
                              cx.notify();
                            })
                            .child(`${tm.key} · ${tm.name}`),
                        ),
                      ),
                  ),
              )
              .child(
                v_flex()
                  .gap(5)
                  .child(div().text_size(10.5).text_color(p.dim).child("Title"))
                  .child(
                    div()
                      .h(29)
                      .px(9)
                      .flex()
                      .items_center()
                      .rounded(7)
                      .border_1()
                      .border_color(p.border)
                      .bg(p.input)
                      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                      .child(Input.new(this.newTitleInput).h_full().text_size(12).text_color(p.fg)),
                  ),
              )
              .child(
                v_flex()
                  .gap(5)
                  .child(div().text_size(10.5).text_color(p.dim).child("Description"))
                  .child(
                    div()
                      .px(9)
                      .py(7)
                      .rounded(7)
                      .border_1()
                      .border_color(p.border)
                      .bg(p.input)
                      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                      .child(Textarea.new(this.newDescInput).w_full().text_size(11.5).text_color(p.fg)),
                  ),
              )
              .child(
                h_flex()
                  .flex_wrap()
                  .gap(5)
                  .child(
                    h_flex()
                      .id("cpick-state")
                      .h(24)
                      .px(8)
                      .gap(4.5)
                      .items_center()
                      .rounded(6)
                      .cursor_pointer()
                      .border_1()
                      .border_color(p.border)
                      .bg(p.raised)
                      .text_size(10.5)
                      .on_click((_e, cx) => {
                        this.createPicker = this.createPicker === "state" ? null : "state";
                        cx.notify();
                      })
                      .child(icon(stateIconName(selectedState?.type, selectedState?.name), 11.5, p.stateColor(selectedState?.type, selectedState?.name, p.raised)))
                      .child(selectedState?.name ?? "Default"),
                  )
                  .child(
                    h_flex()
                      .id("cpick-prio")
                      .h(24)
                      .px(8)
                      .gap(4.5)
                      .items_center()
                      .rounded(6)
                      .cursor_pointer()
                      .border_1()
                      .border_color(p.border)
                      .bg(p.raised)
                      .text_size(10.5)
                      .on_click((_e, cx) => {
                        this.createPicker = this.createPicker === "priority" ? null : "priority";
                        cx.notify();
                      })
                      .child(icon(priorityIconName(this.createPriority), 11.5, prioColor))
                      .child(prioObj.short),
                  )
                  .child(
                    h_flex()
                      .id("cpick-proj")
                      .h(24)
                      .px(8)
                      .gap(4.5)
                      .items_center()
                      .rounded(6)
                      .cursor_pointer()
                      .border_1()
                      .border_color(p.border)
                      .bg(p.raised)
                      .text_size(10.5)
                      .on_click((_e, cx) => {
                        this.createPicker = this.createPicker === "project" ? null : "project";
                        cx.notify();
                      })
                      .child(icon("folder", 11.5, p.muted))
                      .child(selectedProject?.name ?? "No project"),
                  )
                  .child(
                    h_flex()
                      .id("cpick-assign")
                      .h(24)
                      .px(8)
                      .gap(4.5)
                      .items_center()
                      .rounded(6)
                      .cursor_pointer()
                      .border_1()
                      .border_color(p.border)
                      .bg(this.createAssignMe ? p.selected : p.raised)
                      .text_size(10.5)
                      .on_click((_e, cx) => {
                        this.createAssignMe = !this.createAssignMe;
                        cx.notify();
                      })
                      .child(icon(this.createAssignMe ? "check" : "user", 11, this.createAssignMe ? p.accent : p.muted))
                      .child(this.createAssignMe ? "Assign to me" : "Unassigned"),
                  ),
              )
              .when(this.createPicker === "state", (el) =>
                el.child(
                  h_flex()
                    .flex_wrap()
                    .p(7)
                    .gap(4)
                    .rounded(7)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.raised)
                    .children(
                      states.map((st) =>
                        h_flex()
                          .id(`cst-${st.id}`)
                          .h(23)
                          .px(7.5)
                          .gap(4)
                          .items_center()
                          .rounded(5)
                          .cursor_pointer()
                          .text_size(10.5)
                          .bg(this.createStateId === st.id ? p.selected : p.bg)
                          .on_click((_e, cx) => {
                            this.createStateId = st.id;
                            this.createPicker = null;
                            cx.notify();
                          })
                          .child(icon(stateIconName(st.type, st.name), 11, p.stateColor(st.type, st.name, p.bg)))
                          .child(st.name),
                      ),
                    ),
                ),
              )
              .when(this.createPicker === "priority", (el) =>
                el.child(
                  h_flex()
                    .flex_wrap()
                    .p(7)
                    .gap(4)
                    .rounded(7)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.raised)
                    .children(
                      PRIORITIES.map((pr) =>
                        h_flex()
                          .id(`cpr-${pr.value}`)
                          .h(23)
                          .px(7.5)
                          .gap(4.5)
                          .items_center()
                          .rounded(5)
                          .cursor_pointer()
                          .text_size(10.5)
                          .bg(this.createPriority === pr.value ? p.selected : p.bg)
                          .on_click((_e, cx) => {
                            this.createPriority = pr.value;
                            this.createPicker = null;
                            cx.notify();
                          })
                          .child(icon(priorityIconName(pr.value), 11, p.priorityColor(pr.value, p.bg)))
                          .child(pr.label),
                      ),
                    ),
                ),
              )
              .when(this.createPicker === "project", (el) =>
                el.child(
                  h_flex()
                    .flex_wrap()
                    .p(7)
                    .gap(4)
                    .rounded(7)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.raised)
                    .child(
                      h_flex()
                        .id("cproj-none")
                        .h(23)
                        .px(7.5)
                        .gap(4)
                        .items_center()
                        .rounded(5)
                        .cursor_pointer()
                        .text_size(10.5)
                        .bg(!this.createProjectId ? p.selected : p.bg)
                        .on_click((_e, cx) => {
                          this.createProjectId = null;
                          this.createPicker = null;
                          cx.notify();
                        })
                        .child(icon("x", 10.5, p.dim))
                        .child("No project"),
                    )
                    .children(
                      projects.map((proj) =>
                        h_flex()
                          .id(`cproj-${proj.id}`)
                          .h(23)
                          .px(7.5)
                          .gap(4)
                          .items_center()
                          .rounded(5)
                          .cursor_pointer()
                          .text_size(10.5)
                          .bg(this.createProjectId === proj.id ? p.selected : p.bg)
                          .on_click((_e, cx) => {
                            this.createProjectId = proj.id;
                            this.createPicker = null;
                            cx.notify();
                          })
                          .child(icon("folder", 10.5, p.muted))
                          .child(proj.name),
                      ),
                    ),
                ),
              )
              .child(
                v_flex()
                  .gap(6)
                  .child(
                    h_flex()
                      .gap(4)
                      .items_center()
                      .text_size(10.5)
                      .text_color(p.dim)
                      .child(
                        icon(
                          "bell",
                          11,
                          (this.newDueInput.value().trim() ||
                            (this.createDuePreset ? presetDueDate(this.createDuePreset) : this.createDueDate))
                            ? p.warning
                            : p.dim,
                        ),
                      )
                      .child(
                        (() => {
                          const liveCreateDue =
                            this.newDueInput.value().trim() ||
                            (this.createDuePreset ? presetDueDate(this.createDuePreset) : this.createDueDate);
                          return `Due & 9:00 AM Reminder: ${liveCreateDue ? shortDate(liveCreateDue) : "None"}`;
                        })(),
                      ),
                  )
                  .child(
                    h_flex()
                      .flex_wrap()
                      .gap(4)
                      .children(
                        DUE_PRESETS.map((pr) => {
                          const hasCustomText = Boolean(this.newDueInput.value().trim());
                          const selected =
                            pr.id === "clear"
                              ? !hasCustomText && !this.createDuePreset && !this.createDueDate
                              : !hasCustomText && this.createDuePreset === pr.id;
                          return h_flex()
                            .id(`cdue-${pr.id}`)
                            .h(23)
                            .px(7.5)
                            .gap(4)
                            .items_center()
                            .rounded(5)
                            .cursor_pointer()
                            .text_size(10.5)
                            .bg(selected ? p.selected : p.raised)
                            .on_click((_e, cx) => {
                              if (pr.id === "clear") {
                                this.createDuePreset = null;
                                this.createDueDate = null;
                              } else {
                                this.createDuePreset = pr.id;
                                this.createDueDate = presetDueDate(pr.id);
                              }
                              this.newDueInput.set_value("");
                              cx.notify();
                            })
                            .child(icon(pr.id === "clear" ? "x" : "calendar", 10.5, p.muted))
                            .child(pr.label);
                        }),
                      ),
                  )
                  .child(
                    h_flex()
                      .h(27)
                      .px(8)
                      .gap(5)
                      .items_center()
                      .rounded(7)
                      .border_1()
                      .border_color(p.border)
                      .bg(p.input)
                      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                      .child(icon("calendar", 11.5, p.dim))
                      .child(div().flex_1().h_full().child(Input.new(this.newDueInput).h_full().text_size(11).text_color(p.fg))),
                  ),
              )
              .child(
                h_flex()
                  .gap(8)
                  .items_center()
                  .child(div().flex_1().text_size(10.5).text_color(p.danger).truncate().child(this.error ?? ""))
                  .child(
                    h_flex()
                      .id("create-submit-btn")
                      .h(29)
                      .px(12)
                      .gap(5)
                      .flex_none()
                      .items_center()
                      .rounded(7)
                      .when(canSubmit, (el) => el.cursor_pointer())
                      .bg(canSubmit ? p.ctaBg : p.raised)
                      .text_color(canSubmit ? p.ctaFg : p.dim)
                      .text_size(11.5)
                      .font_medium()
                      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                      .on_click((_e, cx) => {
                        if (canSubmit) this.submitNewIssue(cx);
                      })
                      .child(icon("plus", 12, canSubmit ? p.ctaFg : p.dim))
                      .child(isCreating ? "Creating…" : !hasCreateKey ? "Loading workspace…" : "Create issue"),
                  ),
              ),
          )
          .child(Scrollbar.vertical("linear-create-scroll").absolute().inset_0()),
      );
  }

  emptyText(wsIssueCount = this.issues.length, wsError = null) {
    const parsedSearch = parseIssueSearchQuery(this.text);
    if (parsedSearch && this.remoteSearchQuery === parsedSearch.key) {
      if (this.remoteSearchLoading) return `Searching Linear for ${parsedSearch.key}…`;
      if (this.remoteSearchError) return this.remoteSearchError;
    }
    const err = this.error || wsError;
    if (err) return err;
    if (this.loading) return "Loading Linear…";
    return wsIssueCount ? "No issues match this filter" : "No open issues";
  }

  effectiveTeamId(ws = this.ws) {
    return resolveActiveTeam(this.teamId, this.metas?.[ws]?.teams ?? []);
  }

  reconcileTeam() {
    const teams = this.metas?.[this.ws]?.teams ?? [];
    if (!teams.length) return;
    const teamId = this.effectiveTeamId();
    if (this.teamId !== teamId) this.resetHome();
    this.teamId = teamId;
    if (this.initializedTeamWorkspaces.has(this.ws)) return;
    for (const team of teams) {
      if (teams.length <= 3 || team.id === this.teamId) this.expandedTeamIds.add(team.id);
    }
    this.initializedTeamWorkspaces.add(this.ws);
  }

  clearTeamResources() {
    this.teamHomeCache.clear();
    this.customViewCache.clear();
    this.docCache.clear();
  }

  invalidateCustomViews(cx = null) {
    for (const [key, entry] of this.customViewCache.entries()) {
      if (entry?.loading) this.customViewCache.delete(key);
      else if (entry) this.customViewCache.set(key, { ...entry, savedAt: 0 });
    }
    if (cx && this.mode === "view-detail" && this.activeCustomView) {
      this.loadActiveResource(cx);
    }
  }

  resourceKey(id) {
    return JSON.stringify([this.ws, id]);
  }

  loadTeamResource(cache, id, load, cx) {
    if (!id || checking()) return;
    const key = this.resourceKey(id);
    const existing = cache.get(key);
    if (existing?.loading || (existing && Date.now() - existing.savedAt < 60_000)) return;
    const apiKey = this.activeKeyFor(this.ws);
    if (!apiKey) return;
    const request = existing?.data ? { loading: true, data: existing.data } : { loading: true };
    cache.set(key, request);
    cx.spawn(async (cx) => {
      let entry;
      try {
        entry = { data: await load(apiKey, makeScheduleTimeout(cx)) };
      } catch (error) {
        entry = { error: String(error.message ?? error) };
      }
      if (!this.alive || cache.get(key) !== request) return;
      cache.set(key, { ...entry, savedAt: Date.now() });
      cx.notify();
    });
  }

  loadActiveResource(cx) {
    const team = this.effectiveTeamId();
    const ws = this.ws;
    if (this.mode === "home" && team !== "all") {
      this.loadTeamResource(this.teamHomeCache, team, (key, timer) => fetchTeamHome(key, team, fetch, timer), cx);
    } else if (this.mode === "view-detail" && this.activeCustomView) {
      const view = this.activeCustomView;
      const meta = this.metas[ws];
      this.loadTeamResource(this.customViewCache, view.id, (key, timer) => fetchCustomViewItems(key, view, ws, meta, fetch, timer), cx);
    } else if (this.mode === "doc-detail" && this.activeDoc) {
      const { id } = this.activeDoc;
      this.loadTeamResource(this.docCache, id, (key, timer) => fetchDocumentDetail(key, id, fetch, timer), cx);
    }
  }

  refreshSection(cx) {
    if (this.mode === "view-detail" || this.mode === "doc-detail") {
      this.clearTeamResources();
      this.loadActiveResource(cx);
      cx.notify();
      return;
    }
    this.refresh(cx);
  }

  toggleNavDrawer(cx) {
    this.navDrawerOpen = !this.navDrawerOpen;
    this.navWorkspacePickerOpen = false;
    this.navFocusVisible = false;
    if (this.navDrawerOpen) {
      this.navFocusIdx = 0;
      this.navFocusNeedsReset = true;
      this.closeListPickers();
      this.clearInputFocus();
      this.focusHandle.focus();
    }
    cx.notify();
  }

  selectTeamSection(teamId, section, cx) {
    const teams = this.metas?.[this.ws]?.teams ?? [];
    const team = teams.find((team) => team.id === teamId);
    const changedTeam = this.effectiveTeamId() !== teamId;
    this.teamId = resolveActiveTeam(teamId, teams);
    this.mode = section;
    this.navDrawerOpen = false;
    this.navWorkspacePickerOpen = false;
    this.closeListPickers();
    this.closeIssueSearch(cx);
    this.repoScope = "all";
    this.error = null;
    this.snoozeIssueId = null;
    if (changedTeam) {
      this.resetHome();
      this.snoozedExpanded = false;
      const matches = this.projectsForWorkspace(this.ws).some((project) =>
        (this.listProjectId ? project.id === this.listProjectId : project.name === this.project) &&
        projectMatchesTeam(project, team?.id));
      if (!matches) this.setProjectFilter("all");
      this.status = "all";
    }
    this.resetListSelection();
    this.projectSelectedIdx = 0;
    this.projectHoverId = null;
    this.projectsScroll.scroll_to_item(0);
    for (const handle of TEAM_SCROLLS) this[handle].scroll_to_item(0);
    this.savePrefs();
    this.publishBus({ claim: true });
    this.loadActiveResource(cx);
    cx.notify();
  }

  issueBackMode() {
    if (this.detailReturnMode === "project-detail" && this.currentDetailProject()) return "project-detail";
    return ["triage", "view-detail"].includes(this.detailReturnMode) ? this.detailReturnMode : "list";
  }

  handleTeamKeys(key, pickerOptions, cx) {
    if (key === "escape" && this.mode === "doc-detail") this.selectTeamSection(this.effectiveTeamId(), "home", cx);
    else if (key === "escape" && this.mode === "view-detail") this.selectTeamSection(this.effectiveTeamId(), "views", cx);
    else if (key === "escape" && this.snoozeIssueId) { this.snoozeIssueId = null; cx.notify(); }
    else if (key === "escape" && props()?.overlay) closeOverlay(props().overlay);
    else if (key === "n") this.openCreateForm(cx);
    else if (key === "b") this.openBoard();
    else if (key === "r") this.refreshSection(cx);
    else if (key === "w" && pickerOptions.workspace.length > 1) this.toggleListPicker("workspace", pickerOptions.workspace, cx);
    else if (key === "shift-p") this.openProjectsView(cx);
    else if (this.mode === "triage" && ["j", "k", "up", "down", "enter"].includes(key)) {
      const teamId = this.effectiveTeamId();
      const team = this.metas?.[this.ws]?.teams?.find((team) => team.id === teamId);
      const triage = teamTriageIssues(this.issues, this.ws, teamId, Date.now(), team?.key);
      const rows = this.snoozedExpanded ? [...triage.active, ...triage.snoozed] : triage.active;
      if (!rows.length) return;
      const index = Math.min(this.selectedIdx, rows.length - 1);
      if (key === "enter") this.openDetail(rows[index], cx, "triage");
      else {
        this.selectedIdx = Math.max(0, Math.min(rows.length - 1, index + (key === "j" || key === "down" ? 1 : -1)));
        const snoozedOffset = this.selectedIdx >= triage.active.length ? (triage.active.length ? 1 : 2) : 0;
        this.triageScroll.scroll_to_item(this.selectedIdx + snoozedOffset);
        cx.notify();
      }
    } else return;
    cx.stop_propagation();
  }

  openCustomView(view, cx) {
    this.activeCustomView = view;
    this.mode = "view-detail";
    this.viewDetailScroll.scroll_to_item(0);
    this.loadActiveResource(cx);
    cx.notify();
  }

  openDocument(doc, cx) {
    this.activeDoc = doc;
    this.mode = "doc-detail";
    this.docScroll.scroll_to_item(0);
    this.loadActiveResource(cx);
    cx.notify();
  }

  navDot(id, count, p, surface, inbox = "Triage", color = null) {
    return div().id(id).size(6).flex_none().rounded(999).bg(color ?? p.ink(p.accent, surface, 3))
      .tooltip(count + " waiting in " + inbox);
  }

  compactNavRow(id, label, glyph, p, action, { active = false, color, indent = 6, trailing, surface = p.bg, focused = false, glass = false } = {}) {
    const g = p.glass;
    const bordered = glass && active && !focused;
    const bg = glass ? (focused ? g.hover : active ? g.selected : null) : focused ? p.hover : active ? p.selected : surface;
    return h_flex().id(id).min_w(0).min_h(26).flex_none().items_center().gap(6)
      .pl(bordered ? Math.max(0, indent - 1) : indent).pr(bordered ? 5 : 6)
      .rounded(glass ? 6 : 5).cursor_pointer().text_size(11.5)
      .when(bg !== null, (el) => el.bg(bg))
      .when(bordered, (el) => el.border_1().border_color(g.activeBorder))
      .text_color(glass ? g.fg : p.ink(p.fg, bg))
      .hover((style) => glass ? style.bg(g.hover).text_color(g.fg) : style.bg(p.hover).text_color(p.ink(p.fg, p.hover)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        action(cx);
      })
      .child(icon(glyph, 13, glass ? (color ? g.ink(color, 3) : g.muted) : p.ink(color ?? p.muted, bg, 3)))
      .child(div().flex_1().min_w(0).truncate().when(active, (el) => el.font_semibold()).child(label))
      .when(Boolean(trailing), (el) => el.child(trailing));
  }

  renderNavTrigger(p, workspaceLabel) {
    const teams = this.metas?.[this.ws]?.teams ?? [];
    const teamId = this.effectiveTeamId();
    const team = this.mode === "initiatives" ? null : teams.find((team) => team.id === teamId);
    const allTeams = this.mode === "list" && teamId === "all" && teams.length > 1;
    const inTeamTriage = this.mode === "triage" && Boolean(team);
    const now = Date.now();
    let waiting = this.navDrawerOpen ? 0 : teamTriageIssues(this.issues, this.ws, "all", now).active.length;
    if (waiting && inTeamTriage) waiting -= teamTriageIssues(this.issues, this.ws, teamId, now, team.key).active.length;
    return h_flex().id("nav-drawer-toggle").flex_1().min_w(0).h(26).pl(2).pr(6).gap(4).items_center()
      .rounded(5).cursor_pointer().hover((style) => style.bg(p.hover))
      .tooltip("Open teams navigation (m)").accessibility_label("Open teams navigation (m)")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggleNavDrawer(cx);
      })
      .child(icon(team ? teamIconName(team) : allTeams ? "layers" : "linear", team ? 13 : 14, p.ink(team?.color || p.accent, p.chrome, 3)))
      .child(div().id("workspace-label").min_w(0).flex_shrink(1).truncate().font_semibold()
        .text_size(11.5).text_color(p.ink(p.fg, p.chrome)).child(allTeams ? "All teams" : team?.name || workspaceLabel || "Linear"))
      .child(icon("chevron-down", 10, p.ink(p.muted, p.chrome)))
      .when(waiting > 0, (el) => el.child(this.navDot("nav-trigger-triage-dot", waiting, p, p.chrome, inTeamTriage ? "other team Triage" : "Triage")));
  }

  renderSectionHeader(p) {
    const mode = this.mode === "view-detail" ? "views" : this.mode === "doc-detail" ? "home" : this.mode;
    const section = TEAM_SECTIONS.find((section) => section.mode === mode) ?? { label: "Initiatives", icon: "sparkles" };
    const count = mode === "triage" ? teamTriageIssues(this.issues, this.ws, this.effectiveTeamId()).active.length : null;
    return h_flex().id("active-section-header").h(25).min_w(0).pl(2).pr(6).gap(5).items_center()
      .rounded(5).cursor_pointer().hover((s) => s.bg(p.hover)).tooltip("Open teams navigation (m)")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggleNavDrawer(cx);
      })
      .child(icon(section.icon, 13, p.muted))
      .child(div().min_w(0).truncate().font_semibold().text_size(12).child(section.label))
      .when(count !== null, (el) => el.child(this.teamBadge(count, p)));
  }

  teamBadge(value, p, glass = false) {
    return div().flex_none().px(5).py(1).rounded(5).bg(glass ? p.glass.badge : p.raised).text_size(10)
      .text_color(glass ? p.glass.muted : p.ink(p.muted, p.raised)).child(String(value));
  }

  teamScrollRegion(id, handle, children, gap = 4, { px = 10, py = 12 } = {}) {
    return div().flex_1().min_h(0).relative()
      .child(v_flex().id(id).absolute().inset_0().overflow_y_scroll().track_scroll(handle)
        .px(px).py(py).gap(gap).children(children))
      .child(Scrollbar.vertical(id).absolute().inset_0());
  }

  renderNavDrawer(p, ws, workspaceLabel, workspaceOptions, initiatives, navItems, bare = false) {
    const g = p.glass;
    const teams = this.metas?.[ws]?.teams ?? [];
    const rows = [];
    const active = this.effectiveTeamId(ws);
    const stopDown = (_e, cx) => cx.stop_propagation();
    const addAction = (action, selected, rowIndex = rows.length) => {
      const index = navItems.length;
      const activate = (cx) => {
        this.navFocusIdx = index;
        action(cx);
      };
      navItems.push({ activate, selected, rowIndex });
      return { activate, focused: this.navFocusVisible && this.navFocusIdx === index };
    };
    const addRow = (id, label, glyph, action, options = {}) => {
      const { activate, focused } = addAction(action, options.active);
      rows.push(this.compactNavRow(id, label, glyph, p, activate, { glass: true, focused, ...options }));
    };
    const workspaceLabelNode = div().flex_1().min_w(0).truncate().font_semibold().text_size(11.5)
      .child(workspaceLabel || "Linear");
    let label = workspaceLabelNode;
    if (workspaceOptions.length > 1) {
      const { activate, focused } = addAction((cx) => {
        this.navWorkspacePickerOpen = !this.navWorkspacePickerOpen;
        if (this.navWorkspacePickerOpen) this.navScroll.scroll_to_item(0);
        cx.notify();
      }, false, 0);
      label = h_flex().id("nav-workspace-toggle").flex_1().min_w(0).h(26).px(4).items_center().gap(4)
        .rounded(6).cursor_pointer().tooltip("Switch workspace (w)")
        .when(focused, (el) => el.bg(g.hover)).hover((style) => style.bg(g.hover))
        .on_mouse_down("left", stopDown).on_click((_e, cx) => { cx.stop_propagation(); activate(cx); })
        .child(workspaceLabelNode)
        .child(icon(this.navWorkspacePickerOpen ? "chevron-down" : "chevron-right", 10, g.muted));
      if (this.navWorkspacePickerOpen) {
        rows.push(this.teamHeading("Workspaces", p, g.effectiveSurface, g.muted));
        for (const option of workspaceOptions) {
          addRow("nav-ws-" + option.value, option.label, option.current ? "check" : option.icon,
            (cx) => {
              if (option.current) this.toggleNavDrawer(cx);
              else this.selectWorkspace(option.value, cx);
            }, { trailing: this.teamBadge(option.count, p, true) });
        }
      }
    }
    if (initiatives.length) {
      addRow("nav-initiatives", "Initiatives", "sparkles", (cx) => {
        this.toggleNavDrawer(cx);
        this.openInitiativesView(cx);
      }, { active: this.mode === "initiatives", trailing: this.teamBadge(initiatives.length, p, true) });
    }
    if (teams.length > 1) {
      addRow("nav-all-teams", "All teams", "layers", (cx) => this.selectTeamSection("all", "list", cx),
        { active: active === "all" && this.mode === "list" });
    }
    if (teams.length) {
      if (rows.length) rows.push(div().h(1).flex_none().mx(6).my(4).bg(g.divider));
      const { activate, focused } = addAction((cx) => {
        this.teamsSectionCollapsed = !this.teamsSectionCollapsed;
        this.savePrefs();
        cx.notify();
      }, this.teamsSectionCollapsed && active !== "all" && this.mode !== "initiatives");
      rows.push(h_flex().id("nav-teams-header").min_w(0).min_h(26).flex_none().items_center().gap(4)
        .px(6).rounded(6).cursor_pointer().text_size(11).font_medium()
        .when(focused, (el) => el.bg(g.hover)).text_color(g.muted)
        .hover((style) => style.bg(g.hover).text_color(g.fg))
        .on_mouse_down("left", stopDown).on_click((_e, cx) => { cx.stop_propagation(); activate(cx); })
        .child("Your teams")
        .child(icon(this.teamsSectionCollapsed ? "chevron-right" : "chevron-down", 10, g.muted)));
    }
    const activeSectionMode = this.mode === "view-detail" ? "views" : this.mode === "doc-detail" ? "home" : this.mode;
    for (const team of this.teamsSectionCollapsed ? [] : teams) {
      const expanded = this.expandedTeamIds.has(team.id);
      const triage = teamTriageIssues(this.issues, ws, team.id, Date.now(), team.key);
      const activeCount = triage.active.length;
      const isActiveTeam = active === team.id && this.mode !== "initiatives";
      const selected = isActiveTeam && !expanded;
      const { activate, focused } = addAction((cx) => {
        if (expanded) this.expandedTeamIds.delete(team.id);
        else this.expandedTeamIds.add(team.id);
        this.initializedTeamWorkspaces.add(ws);
        this.savePrefs();
        cx.notify();
      }, isActiveTeam);
      const bordered = selected && !focused;
      rows.push(
        h_flex().id("nav-team-" + team.id).min_w(0).min_h(26).flex_none().items_center().gap(6)
          .px(bordered ? 5 : 6).rounded(6).cursor_pointer().text_size(11.5)
          .when(focused, (el) => el.bg(g.hover))
          .when(bordered, (el) => el.bg(g.selected).border_1().border_color(g.activeBorder))
          .text_color(g.fg).hover((style) => style.bg(g.hover).text_color(g.fg))
          .on_mouse_down("left", stopDown)
          .on_click((_e, cx) => { cx.stop_propagation(); activate(cx); })
          .child(icon(teamIconName(team), 13, team.color ? g.ink(team.color, 3) : g.accent))
          .child(
            h_flex().flex_1().min_w(0).gap(4).items_center()
              .child(div().min_w(0).flex_shrink(1).truncate().when(isActiveTeam, (el) => el.font_semibold()).child(team.name))
              .child(icon(expanded ? "chevron-down" : "chevron-right", 10, g.muted)),
          )
          .when(!expanded && activeCount > 0, (el) => el.child(this.navDot("nav-team-triage-dot-" + team.id, activeCount, p, g.effectiveSurface, "Triage", g.accent))),
      );
      if (!expanded) continue;
      for (const section of TEAM_SECTIONS) {
        if (section.mode === "triage" && !team.triageEnabled && !triage.total) continue;
        const id = "nav-team-" + team.id + "-" + section.id;
        addRow(id, section.label, section.icon, (cx) => this.selectTeamSection(team.id, section.mode, cx), {
          indent: 20, active: isActiveTeam && activeSectionMode === section.mode,
          trailing: section.mode === "triage" && activeCount > 0 ? this.navDot(id + "-dot", activeCount, p, g.effectiveSurface, "Triage", g.accent) : null,
        });
      }
    }
    if (this.navFocusNeedsReset) {
      this.navFocusNeedsReset = false;
      this.navFocusIdx = Math.max(0, navItems.findLastIndex((item) => item.selected));
      this.navScroll.scroll_to_item(navItems[this.navFocusIdx]?.rowIndex ?? 0);
    } else if (navItems.length) {
      this.navFocusIdx = Math.max(0, Math.min(this.navFocusIdx, navItems.length - 1));
    } else {
      this.navFocusIdx = 0;
    }
    return h_flex().id("nav-drawer-backdrop").absolute().inset_0().p(6).gap(6).bg(g.scrim)
      .on_mouse_down("left", stopDown)
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggleNavDrawer(cx); })
      .child(v_flex().id("linear-nav-drawer").w(228).max_w(228).min_w(0).flex_shrink(1)
        .h_full().relative().rounded(11).overflow_hidden().border_1().border_color(g.border).bg(g.surface).shadow_xl().text_color(g.fg)
        .on_mouse_down("left", stopDown)
        .on_click((_e, cx) => cx.stop_propagation())
        .child(this.acrylicGrainLayer())
        .child(div().h(1).flex_none().bg(g.specular))
        .child(h_flex().h(bare ? 34 : 40).flex_none().px(10).gap(6).items_center()
          .bg(g.header).border_b(1).border_color(g.divider)
          .child(icon("linear", 14, g.accent)).child(label)
          .child(this.glassIconBtn("nav-drawer-close", 13, "Close teams navigation (Esc)",
            (cx) => this.toggleNavDrawer(cx), g)))
        .child(this.teamScrollRegion("linear-nav-scroll", this.navScroll, rows, 2, { px: 6, py: 6 })))
      .child(div().flex_1().min_w(12).h_full());
  }

  teamMessage(text, p) {
    return div().px(6).py(4).text_size(11.5).text_color(p.ink(p.muted, p.bg)).child(text);
  }

  teamHeading(text, p, surface = p.bg, color = p.ink(p.muted, surface)) {
    return div().px(6).pt(6).pb(2).text_size(11).font_semibold().text_color(color).child(text);
  }

  pinnedResourceRow(resource, p) {
    const doc = resource.document;
    const link = resource.entityExternalLink;
    if (doc?.id) {
      return this.compactNavRow("team-doc-" + doc.id, doc.title || "Untitled document", "file-text", p,
        (cx) => this.openDocument(doc, cx), {
          trailing: doc.url ? this.rowIconBtn("team-doc-external-" + doc.id, icon("external", 11, p.muted), "Open in Linear", (cx) => openUrl(doc.url, cx), p) : null,
        });
    }
    if (!link?.url) return null;
    return this.compactNavRow("team-link-" + resource.id, link.label || link.url, "link", p, (cx) => openUrl(link.url, cx));
  }

  resetHome() {
    this.homeTab = "overview";
    this.homeCollapsedSections = {};
  }

  avatarBadge(name, p) {
    return div().size(15).flex_none().flex().items_center().justify_center().rounded(999)
      .bg(p.raised).border_1().border_color(p.border)
      .text_size(8.5).font_semibold().text_color(p.ink(p.muted, p.raised)).child(avatarInitial(name));
  }

  avatarChip(name, p, surface = p.bg) {
    return h_flex().flex_1().min_w(0).gap(4).items_center().tooltip(name)
      .child(this.avatarBadge(name, p))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(p.ink(p.muted, surface))
        .child(name.toLowerCase()));
  }

  teamColumnHeader(id, p, columns, gap = 6, px = 10) {
    return h_flex().id(id).h(26).flex_none().px(px).gap(gap).items_center()
      .border_b(1).border_color(p.border).text_size(10.5).text_color(p.dim)
      .children(columns.map(([label, width]) => width
        ? div().w(width).flex_none().whitespace_nowrap().text_right().child(label)
        : div().flex_1().min_w(0).whitespace_nowrap().child(label)));
  }

  teamTabs(id, tabs, active, p, onChange) {
    return h_flex().id(id + "-tab-bar").px(10).py(8).gap(4).flex_none().items_center()
      .border_b(1).border_color(p.border)
      .children(tabs.map(([tab, label, count]) =>
        statusFilterChip(p, { id: id + "-tab-" + tab, label, count, active: active === tab })
          .on_click((_e, cx) => {
            onChange(tab);
            cx.notify();
          })));
  }

  homeSection(key, title, rows, p) {
    const collapsed = Boolean(this.homeCollapsedSections[key]);
    return v_flex().flex_none().pt(4).gap(2)
      .child(h_flex().id("home-section-" + key).h(26).px(6).gap(5).items_center()
        .text_size(11.5).font_semibold().text_color(p.fg).cursor_pointer().hover((style) => style.bg(p.hover))
        .on_click((_e, cx) => {
          this.homeCollapsedSections[key] = !collapsed;
          cx.notify();
        })
        .child(title).child(icon(collapsed ? "chevron-right" : "chevron-down", 11, p.dim)))
      .when(!collapsed, (el) => el.children(rows));
  }

  homeDocumentTable(documents, p) {
    const compact = this.panelCompact;
    const editedW = compact ? 54 : 80;
    const ownerW = 74;
    const cols = compact ? [["Name"], ["Edited", editedW]] : [["Name"], ["Last edited", editedW], ["Owner", ownerW]];
    return v_flex().flex_none()
      .child(this.teamColumnHeader("home-doc-col-header", p, cols, 6, 6))
      .children(documents.map((doc) => {
        const age = relativeAge(doc.updatedAt);
        const rowTip = compact && doc.ownerName ? [age, doc.ownerName].filter(Boolean).join(" · ") : null;
        return h_flex().id("home-recent-doc-" + doc.id).h(34).px(6).gap(6)
          .items_center().border_b(1).border_color(p.border).cursor_pointer().hover((style) => style.bg(p.hover))
          .when(Boolean(rowTip), (el) => el.tooltip(rowTip))
          .on_click((_e, cx) => this.openDocument(doc, cx))
          .child(icon("file-text", 13, p.muted))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(p.fg).child(doc.title || "Untitled document"))
          .child(div().w(editedW).flex_none().whitespace_nowrap().text_right().text_size(10.5).text_color(p.dim).child(age))
          .when(!compact, (el) => el.child(h_flex().w(ownerW).flex_none().when(Boolean(doc.ownerName), (c) => c.child(this.avatarChip(doc.ownerName, p)))));
      }));
  }

  renderTeamHome(team, p) {
    const scroll = (rows) => this.teamScrollRegion("linear-home-scroll", this.homeScroll, rows, 8, { px: 10, py: 8 });
    if (!team) return scroll([this.teamMessage("Choose a team.", p)]);
    const entry = this.teamHomeCache.get(this.resourceKey(team.id));
    const data = entry?.data;
    const documents = data?.documents ?? [];
    const pinned = data?.pinned ?? [];
    const allDocuments = new Map(documents.map((doc) => [doc.id, doc]));
    for (const { document } of pinned) {
      if (document?.id && !allDocuments.has(document.id)) allDocuments.set(document.id, document);
    }
    const tabs = this.teamTabs("home", [["overview", "Overview"], ["documents", "Documents", allDocuments.size]],
      this.homeTab, p, (tab) => {
        this.homeTab = tab;
        this.homeScroll.scroll_to_item(0);
      });
    const rows = [];
    if (this.homeTab === "overview") rows.push(this.renderHomeHero(team, p));
    if (entry?.loading || (!entry && this.loading)) rows.push(this.teamMessage("Loading team resources…", p));
    else if (entry?.error || data?.unavailable) rows.push(this.teamMessage("Team resources unavailable.", p));
    else if (this.homeTab === "documents") {
      rows.push(allDocuments.size
        ? this.homeDocumentTable([...allDocuments.values()], p)
        : v_flex().py(36).px(16).items_center().child(this.teamMessage("No documents in this team yet.", p)));
    } else if (data) {
      const isCard = (resource) => resource.showAsCard === true && resource.document?.id;
      const cards = pinned.filter(isCard);
      rows.push(...cards.map((resource) => v_flex().rounded(8).border_1().border_color(p.border)
        .bg(p.raised).px(10).py(8).child(this.pinnedResourceRow(resource, p))));
      if (!cards.length) {
        rows.push(v_flex().id("home-pinned-empty").rounded(10).border_1().border_color(p.border)
          .bg(p.canvas).px(14).py(20).items_center().gap(4)
          .child(icon("file-text", 15, p.ink(p.muted, p.canvas)))
          .child(div().font_semibold().text_size(11.5).text_color(p.ink(p.fg, p.canvas)).child("Pinned documents"))
          .child(div().text_center().text_size(10.5).text_color(p.ink(p.muted, p.canvas))
            .child("Keep the documents your team uses most at the top")));
      }
      const grouped = new Map((data.sections ?? []).map((section) => [section.id, { title: section.title, rows: [] }]));
      for (const resource of pinned) {
        if (isCard(resource)) continue;
        const row = this.pinnedResourceRow(resource, p);
        if (!row) continue;
        const id = resource.section?.id ?? "";
        if (!grouped.has(id)) grouped.set(id, { title: resource.section?.title, rows: [] });
        grouped.get(id).rows.push(row);
      }
      const resources = [];
      for (const [id, group] of grouped) {
        if (!group.rows.length) continue;
        if (!group.title || group.title === "Resources") resources.push(...group.rows);
        else resources.push(this.homeSection("resource-" + id, group.title, group.rows, p));
      }
      if (resources.length) rows.push(this.homeSection("resources", "Resources", resources, p));
      if (documents.length) rows.push(this.homeSection("recent", "Recently updated", [this.homeDocumentTable(documents, p)], p));
    }
    return v_flex().flex_1().min_h(0).child(tabs).child(scroll(rows));
  }

  renderHomeHero(team, p) {
    const triage = teamTriageIssues(this.issues, this.ws, team.id, Date.now(), team.key);
    const scope = { ws: this.ws, teamId: team.id, teamKey: team.key, excludeTriage: Boolean(team.triageEnabled) };
    const count = statusCounts(filterIssues(this.issues, scope));
    const issuesStatus = count.doing > 0 ? "doing" : count.due > 0 ? "due" : "all";
    const issuesBadge = count.doing > 0
      ? count.doing + " active · " + (count.due > 0 ? count.due + " due" : count.all + " open")
      : count.due > 0 ? count.due + " due · " + count.all + " open" : count.all;
    const projectCounts = projectTabCounts(this.projectsForWorkspace(this.ws).filter((project) => projectMatchesTeam(project, team.id)));
    const projectTab = projectCounts.active === 0 && projectCounts.all > 0 ? "all" : "active";
    const viewCount = customViewsForTeam(this.metas[this.ws]?.customViews, team.id).teamViews.length;
    const pill = (id, label, glyph, value, onClick) =>
      h_flex().id(id).h(22).px(6.5).gap(4).rounded(6).border_1().border_color(p.border)
        .items_center().bg(p.raised).hover((style) => style.bg(p.hover)).flex_none().cursor_pointer()
        .on_click((_e, cx) => onClick(cx)).text_size(10).text_color(p.fg)
        .child(icon(glyph, 10.5, p.muted)).child(label)
        .child(div().text_color(p.muted).child(String(value)));
    return v_flex().flex_none().px(4).pt(6).pb(10).gap(6)
      .child(icon(teamIconName(team), 20, p.ink(team.color || p.accent, p.bg, 3)))
      .child(div().text_size(17).font_semibold().text_color(p.fg).child(team.name))
      .child(div().text_size(11.5).text_color(team.description ? p.muted : p.dim).child(team.description || "No team description"))
      .when(team.memberCount > 0, (el) => el.child(h_flex().gap(5).items_center()
        .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(999)
          .bg(p.raised).border_1().border_color(p.border).child(icon("user", 9, p.ink(p.muted, p.raised))))
        .child(div().text_size(11).text_color(p.muted).child(
          team.memberCount + (team.membersTruncated ? "+ members" : team.memberCount === 1 ? " member" : " members")))))
      .child(h_flex().flex_wrap().gap(5).pt(2)
        .when(Boolean(team.triageEnabled || triage.total), (el) => el.child(
          pill("home-triage", "Triage", "state-triage", triage.active.length, (cx) => this.selectTeamSection(team.id, "triage", cx))))
        .child(pill("home-issues", "Issues", "issues", issuesBadge, (cx) => {
          this.setProjectFilter("all");
          this.selectTeamSection(team.id, "list", cx);
          this.setListStatus(issuesStatus, cx);
        }))
        .child(pill("home-projects", "Projects", "cube", projectCounts[projectTab], (cx) => {
          this.projectTab = projectTab;
          this.projectSearchText = "";
          this.projectSearchInput.set_value("");
          this.selectTeamSection(team.id, "projects", cx);
        }))
        .child(pill("home-views", "Views", "layers", viewCount, (cx) => this.selectTeamSection(team.id, "views", cx))));
  }

  renderTriageActions(issue, p, detail = false, stripOnly = false, surface = p.bg) {
    const team = this.metas?.[issue.ws]?.teams?.find((team) => team.id === issue.teamId || (!issue.teamId && team.key === issue.team));
    const accept = team?.states?.find((state) => state.id === team.defaultTodoStateId && !["triage", "completed", "canceled"].includes(state.type))
      ?? team?.states?.find((state) => state.type === "backlog")
      ?? null;
    const disabled = this.busyIssueIds.has(issue.id) || !this.activeKeyFor(issue.ws);
    const snoozed = isSnoozedTriage(issue);
    const mutation = (input, verb, cx) => {
      this.snoozeIssueId = null;
      this.error = null;
      this.mutateIssue(issue, input, verb + " " + issue.identifier, cx);
    };
    const actions = h_flex().gap(3).flex_none().items_center();
    const button = (id, glyph, label, enabled, callback) => {
      const key = "triage-" + id + "-" + issue.id;
      if (!enabled) return;
      actions.child(detail ? this.pillActionBtn(key, glyph, label, label, callback, p)
        : this.rowIconBtn(key, icon(glyph, 12, p.ink(p.muted, surface)), label, callback, p));
    };
    if (!disabled && !stripOnly) {
      if (snoozed) {
        button("unsnooze", "clock", "Unsnooze", true, (cx) => mutation({ snoozedUntilAt: null }, "Unsnoozed", cx));
      } else {
        button("accept", "check", "Accept", Boolean(accept), (cx) => mutation({ stateId: accept.id }, "Accepted", cx));
        button("snooze", "clock", "Snooze", true, (cx) => {
          this.snoozeIssueId = this.snoozeIssueId === issue.id ? null : issue.id;
          cx.notify();
        });
        button("decline", "x", "Decline", Boolean(team?.canceledStateId),
          (cx) => mutation({ stateId: team.canceledStateId }, "Declined", cx));
      }
    }
    if (!detail && !stripOnly) return actions;
    const group = v_flex().gap(4);
    if (detail) group.child(actions);
    if (!disabled && !snoozed && this.snoozeIssueId === issue.id) {
      group.child(h_flex().gap(4).flex_wrap().children(SNOOZE_PRESETS.filter(({ id }) => id !== "clear").map(({ id, label }) =>
        this.pillActionBtn("triage-preset-" + id + "-" + issue.id, "clock", label, "Snooze until " + label,
          (cx) => mutation({ snoozedUntilAt: presetSnoozeIso(id) }, "Snoozed", cx), p))));
    }
    return group;
  }

  renderTriageList(p, teamId) {
    const team = this.metas?.[this.ws]?.teams?.find((t) => t.id === teamId);
    const triage = teamTriageIssues(this.issues, this.ws, teamId, Date.now(), team?.key);
    const row = (issue, index) => {
      const selected = index === this.selectedIdx;
      const surface = selected ? p.selected : p.bg;
      const mutedInk = p.ink(p.muted, surface);
      const snoozeIso = isSnoozedTriage(issue) ? todayIso(new Date(issue.snoozedUntilAt)) : null;
      const created = issueCreatedDate(issue.createdAt);
      const author = issue.creatorName || issue.assigneeName;
      const summary = [issue.project, ...(issue.labels ?? []).map((label) => label.name)].filter(Boolean).join(" · ");
      return v_flex().id("triage-row-" + issue.id).flex_none().px(10).py(8).gap(4)
        .border_b(1).border_color(p.border)
        .cursor_pointer().when(selected, (el) => el.bg(p.selected)).hover((style) => style.bg(p.hover))
        .on_click((_e, cx) => {
          this.selectedIdx = index;
          this.openDetail(issue, cx, "triage");
        })
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(p.ink(p.fg, surface)).child(issue.title))
          .child(div().flex_none().text_size(11).text_color(mutedInk).child(issue.identifier)))
        .child(h_flex().gap(6).items_center()
          .child(author ? this.avatarChip(author, p, surface) :
            div().flex_1().min_w(0).truncate().text_size(10.5).text_color(mutedInk).child(summary))
          .child(h_flex().flex_none().items_center().gap(5)
            .when(issue.priority > 0, (el) => el.child(icon(priorityIconName(issue.priority), 11, p.priorityColor(issue.priority, surface))))
            .when(Boolean(created), (el) => el.child(div().text_size(10.5).text_color(p.ink(p.dim, surface))
              .tooltip(created.tooltip || created.title).child(relativeAge(issue.createdAt) || created.label)))
            .child(this.renderTriageActions(issue, p, false, false, surface))))
        .when(Boolean(snoozeIso), (el) => el.child(h_flex().child(this.teamBadge("Snoozed · " + shortDate(snoozeIso), p))))
        .when(this.snoozeIssueId === issue.id, (el) => el.child(this.renderTriageActions(issue, p, false, true, surface)));
    };
    const rows = triage.active.map(row);
    if (!rows.length) rows.push(v_flex().py(36).px(16).items_center().gap(8)
      .child(icon("state-triage", 24, p.muted))
      .child(div().font_semibold().text_size(12.5).text_color(p.fg).child("No issues to triage"))
      .child(this.pillActionBtn("triage-empty-create", "plus", "Create triage issue", "Create triage issue",
        (cx) => {
          this.openCreateForm(cx);
          this.createStateId = team?.triageStateId ?? this.createStateId;
        }, p)));
    if (triage.snoozed.length) {
      rows.push(this.compactNavRow("triage-snoozed-toggle", "Snoozed (" + triage.snoozed.length + ")",
        this.snoozedExpanded ? "chevron-down" : "chevron-right", p, (cx) => {
          this.snoozedExpanded = !this.snoozedExpanded;
          cx.notify();
        }, { indent: 10 }));
      if (this.snoozedExpanded) rows.push(...triage.snoozed.map((issue, index) => row(issue, triage.active.length + index)));
    }
    return this.teamScrollRegion("linear-triage-scroll", this.triageScroll, rows, 0, { px: 0, py: 0 });
  }

  renderViewsList(team, p) {
    const meta = this.metas?.[this.ws];
    const groups = customViewsForTeam(meta?.customViews, team?.id);
    const isProject = (view) => String(view.modelName).toLowerCase() === "project";
    const views = [...groups.teamViews, ...groups.workspaceViews];
    const projectCount = views.filter(isProject).length;
    const projects = this.viewsTab === "projects";
    const teamViews = groups.teamViews.filter((view) => isProject(view) === projects);
    const workspaceViews = groups.workspaceViews.filter((view) => isProject(view) === projects);
    const tabs = this.teamTabs("views", [["issues", "Issues", views.length - projectCount], ["projects", "Projects", projectCount]],
      this.viewsTab, p, (tab) => {
        this.viewsTab = tab;
        this.viewsScroll.scroll_to_item(0);
      });
    const ownerW = this.panelCompact ? 84 : 104;
    const row = (view) => {
      const url = customViewUrl(meta?.orgSlug, view);
      return h_flex().id("custom-view-" + view.id).px(10).py(9).gap(8).items_center().flex_none()
        .border_b(1).border_color(p.border).cursor_pointer().hover((style) => style.bg(p.hover))
        .on_click((_e, cx) => this.openCustomView(view, cx))
        .child(icon(projects ? "cube" : "layers", 15, p.ink(view.color || p.accent, p.bg, 3)))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().text_size(12).font_medium().text_color(p.fg).child(view.name))
          .when(Boolean(view.description), (el) => el.child(div().truncate().text_size(11).text_color(p.muted).child(view.description))))
        .child(h_flex().w(ownerW).flex_none().items_center().gap(4)
          .child(view.ownerName ? this.avatarChip(view.ownerName, p) : div().flex_1())
          .when(Boolean(url), (el) => el.child(this.rowIconBtn("custom-view-external-" + view.id, icon("external", 11, p.muted),
            "Open in Linear", (cx) => openUrl(url, cx), p))));
    };
    const hasViews = teamViews.length + workspaceViews.length > 0;
    const rows = teamViews.map(row);
    if (workspaceViews.length) rows.push(this.teamHeading("Workspace views", p).px(10), ...workspaceViews.map(row));
    if (!hasViews) {
      rows.push(meta?.customViewsUnavailable && !views.length
        ? this.teamMessage("Saved views unavailable. Refresh to retry.", p).px(10).py(10)
        : v_flex().py(36).px(18).items_center().gap(8)
          .child(icon("layers", 26, p.muted))
          .child(div().font_semibold().text_size(12.5).text_color(p.fg).child("Views"))
          .child(div().max_w(280).text_center().text_size(11).text_color(p.muted).child(
            "Create custom views using filters to show only the " + this.viewsTab + " you want to see."))
          .when(Boolean(meta?.orgSlug), (el) => el.child(this.pillActionBtn("views-empty-open", "external",
            "Open in Linear", "Open Views in Linear",
            (cx) => openUrl("https://linear.app/" + encodeURIComponent(meta.orgSlug) + "/views", cx), p))));
    }
    return v_flex().flex_1().min_h(0).child(tabs)
      .when(hasViews, (el) => el.child(this.teamColumnHeader("views-col-header", p, [["Name ↓"], ["Owner", ownerW]], 8)))
      .child(this.teamScrollRegion("linear-views-scroll", this.viewsScroll, rows, 0, { px: 0, py: 0 }));
  }

  renderResourceHeader(back, title, url, p, count = null) {
    return h_flex().flex_none().px(10).pt(12).pb(8).gap(6).items_center().min_w(0)
      .border_b(1).border_color(p.border)
      .child(this.pillActionBtn("team-resource-back", "back", back, "Back to " + back + " (Esc)",
        (cx) => this.selectTeamSection(this.effectiveTeamId(), back === "Home" ? "home" : "views", cx), p))
      .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(12).child(title))
      .when(count !== null, (el) => el.child(this.teamBadge(count, p)))
      .when(Boolean(url), (el) => el.child(this.headerIconBtn("team-resource-open", icon("external", 12, p.muted),
        "Open in Linear", (cx) => openUrl(url, cx), p).bg(p.bg)));
  }

  renderDocDetail(root, p) {
    const entry = this.docCache.get(this.resourceKey(this.activeDoc?.id));
    const doc = entry?.data ?? this.activeDoc;
    const rows = [];
    if (entry?.data?.content?.trim()) {
      rows.push(TextView.markdown("linear-team-document-" + doc.id + "-" + entry.savedAt + "-" + p.key, doc.content)
        .raw_html(false).on_link_click((url, cx) => openUrl(url, cx)));
    } else {
      rows.push(this.teamMessage(entry?.loading ? "Loading document…" :
        entry?.error ? "Document unavailable. Refresh to retry." : "No document content.", p));
    }
    root.child(this.renderResourceHeader("Home", doc?.title ?? "Document", doc?.url, p))
      .child(this.teamScrollRegion("linear-doc-scroll", this.docScroll, rows));
  }

  renderViewDetail(root, p, liveMatches) {
    const view = this.activeCustomView;
    const meta = this.metas?.[this.ws];
    const entry = this.customViewCache.get(this.resourceKey(view?.id));
    const data = entry?.data;
    const rows = [];
    if (data?.modelName === "Project") {
      const countByProject = new Map();
      const countByName = new Map();
      for (const issue of this.issues) {
        if (issue.ws !== this.ws || ["completed", "canceled"].includes(issue.stateType)) continue;
        if (issue.projectId) countByProject.set(issue.projectId, (countByProject.get(issue.projectId) ?? 0) + 1);
        else if (issue.project) countByName.set(issue.project, (countByName.get(issue.project) ?? 0) + 1);
      }
      const completed = completedStatusForWorkspace(meta?.projectStatuses ?? []);
      for (const project of data.projects) {
        const current = this.projectOverrides.get(project.id)?.patch ?? project;
        const openCount = (countByProject.get(current.id) ?? 0) + (countByName.get(current.name) ?? 0);
        rows.push(this.renderProjectRow(current, false, openCount, completed, this.ws, p, "view-detail"));
      }
    } else if (data) {
      for (const item of data.issues) {
        const override = this.localOverrides.get(item.id);
        if (override?.closed) continue;
        const updated = override?.patch ?? this.issues.find((issue) => issue.id === item.id);
        const current = override?.patch ?? (updated && String(updated.updatedAt) >= String(item.updatedAt) ? updated : item);
        rows.push(this.renderRow(current, false, liveMatches.get(item.id) ?? null, p, "view-detail"));
      }
    }
    const count = rows.length;
    if (!count) rows.push(this.teamMessage(entry?.loading ? "Loading saved view…" :
      entry?.error ? "Saved view unavailable. Refresh to retry." : "No items in this view.", p));
    root.child(this.renderResourceHeader("Views", view?.name ?? "Saved view", customViewUrl(meta?.orgSlug, view), p,
      data ? String(count) + (data.truncated ? "+" : "") : null))
      .when(data?.modelName === "Project" && count > 0, (el) => el.child(
        this.teamColumnHeader("view-projects-col-header", p, [["Name"], ["Issues", 46], ["Status", 58]])))
      .child(this.teamScrollRegion("linear-view-detail-scroll", this.viewDetailScroll, rows, 0,
        count ? { px: 0, py: 0 } : { px: 10, py: 10 }));
  }

  renderTeamContent(root, p, bare, context) {
    const { effectiveWs, workspaceLabel, pickerOptions, listBannerError, liveMatches } = context;
    const teamId = this.effectiveTeamId(effectiveWs);
    const team = this.metas?.[effectiveWs]?.teams?.find((team) => team.id === teamId);
    const isResourceDetail = this.mode === "view-detail" || this.mode === "doc-detail";
    root.child(this.renderListHeader(p, bare, workspaceLabel, null, !isResourceDetail));
    if (listBannerError) root.child(div().px(10).child(this.teamMessage(listBannerError, p)));
    if (this.listPicker) return root.child(this.renderListPicker(pickerOptions.workspace, p));
    const body = v_flex().flex_1().min_h(0).relative();
    if (this.mode === "home") body.child(this.renderTeamHome(team, p));
    else if (this.mode === "triage") body.child(this.renderTriageList(p, teamId));
    else if (this.mode === "views") body.child(this.renderViewsList(team, p));
    else if (this.mode === "view-detail") this.renderViewDetail(body, p, liveMatches);
    else this.renderDocDetail(body, p);
    return root.child(body);
  }

  renderListGrouping(p, id, options, selected, shortcut, onSelect, verb = "Group") {
    // Step past both the track and hover toward the theme's foreground.
    const strongestSurface = contrast(p.fg, p.hover) < contrast(p.fg, p.raised) ? p.hover : p.raised;
    const selectedBg = mix(strongestSurface, p.fg, 0.22);
    const selectedFg = p.ink(p.fg, selectedBg);

    return h_flex()
      .id(`${id}-control`)
      .flex_none()
      .items_center()
      .rounded(5)
      .bg(p.raised)
      .p(1)
      .children(options.map(({ id: option, label, icon: iconName }) => {
        const active = selected === option;
        return h_flex()
          .id(`${id}-${option}`)
          .h(24)
          .px(5)
          .gap(3)
          .items_center()
          .rounded(4)
          .cursor_pointer()
          .text_size(10)
          .text_color(active ? selectedFg : p.muted)
          .when(active, (el) => el.bg(selectedBg))
          .hover((st) => st.bg(active ? selectedBg : p.hover))
          .tooltip(`${verb}: ${label} (${shortcut})`)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((e, cx) => onSelect(option, e, cx))
          .when(Boolean(iconName), (el) => el.child(icon(iconName, 10, active ? selectedFg : p.muted)))
          .child(label);
      }));
  }

  renderListHeader(p, bare, workspaceLabel, grouping, showSectionRow = true) {
    const refreshIcon = icon("refresh", 13, this.loading ? p.accent : p.muted);
    const overlay = props()?.overlay;

    return v_flex()
      .flex_none()
      .child(
        h_flex()
          .id("list-toolbar")
          .h(bare ? 34 : 40)
          .flex_none()
          .px(10)
          .gap(4)
          .items_center()
          .bg(p.chrome)
          .child(this.renderNavTrigger(p, workspaceLabel))
          .child(this.headerIconBtn("btn-new", icon("plus", 14, p.muted), "New Linear issue (n)", (cx) => this.openCreateForm(cx), p))
          .child(this.headerIconBtn("btn-board", icon("board", 13.5, p.muted), "Open Kanban board (b)", () => this.openBoard(), p))
          .child(
            this.headerIconBtn(
              "btn-refresh",
              this.loading ? refreshIcon.spin(900) : refreshIcon,
              "Refresh workspace (r)",
              (cx) => this.refreshSection(cx),
              p,
            ),
          )
          .when(Boolean(overlay), (el) =>
            el.child(
              this.headerIconBtn("overlay-close", icon("x", 13.5, p.muted), "Close Linear (Esc)", () => closeOverlay(overlay), p),
            ),
          ),
      )
      .when(showSectionRow, (el) =>
        el.child(
          h_flex()
            .id("list-mode-row")
            .px(10)
            .pt(12)
            .gap(6)
            .flex_wrap()
            .justify_between()
            .items_center()
            .child(this.renderSectionHeader(p))
            .when(Boolean(grouping), (g) => g.child(grouping)),
        ),
      );
  }

  renderInitiative(initiative, projectsById, p) {
    const expanded = this.expandedInitiativeIds.has(initiative.id);
    const projectIds = [...new Set(initiative.projectIds ?? [])];
    const projects = sortInitiativeProjects(
      projectIds.map((id) => projectsById.get(id)).filter(Boolean),
      this.initiativeProjectSort,
    );
    const measured = projects.filter((project) => project.progressAvailable !== false && Number.isFinite(project.progress));
    const avg = measured.length
      ? measured.reduce((sum, project) => sum + Math.max(0, Math.min(1, project.progress)), 0) / measured.length
      : null;
    const progress = avg === null ? "—" : `${projectProgressPercent(avg)}%`;
    const trackWidth = 32;
    const fillWidth = avg === null ? 0 : Math.round(trackWidth * avg);
    const progressLabel = `Average project progress: ${avg === null ? "unavailable" : progress} (${measured.length} of ${projectIds.length} projects measured)`;
    const status = initiative.status || "Unknown status";
    const unavailable = projectIds.length - projects.length;
    return v_flex()
      .flex_none()
      .child(
        v_flex()
          .id(`initiative-${initiative.id}`)
          .min_w(0).px(8).py(6).gap(3).rounded(6)
          .cursor_pointer()
          .hover((s) => s.bg(p.hover))
          .accessibility_label(`${expanded ? "Collapse" : "Expand"} ${initiative.name}`)
          .tooltip(initiative.name)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.focusHandle.focus();
            if (expanded) this.expandedInitiativeIds.delete(initiative.id);
            else this.expandedInitiativeIds.add(initiative.id);
            cx.notify();
          })
          .child(
            h_flex().min_w(0).gap(6).items_center()
              .child(icon(expanded ? "chevron-down" : "chevron-right", 11, p.muted))
              .child(div().flex_1().min_w(0).truncate().font_medium().child(initiative.name)),
          )
          .child(
            h_flex().pl(17).min_w(0).gap(6).items_center().text_size(10.5).text_color(p.muted)
              .child(div().flex_1().min_w(0).truncate().tooltip(status).child(status))
              .child(
                h_flex().id(`initiative-${initiative.id}-progress`).flex_none().items_center().gap(5)
                  .tooltip(progressLabel).accessibility_label(progressLabel)
                  .when(avg !== null, (el) => el.child(
                    h_flex().id(`initiative-${initiative.id}-track`)
                      .w(trackWidth).h(4).rounded(2).bg(p.border).overflow_hidden()
                      .when(fillWidth > 0, (track) => track.child(
                        div().id(`initiative-${initiative.id}-fill`)
                          .w(fillWidth).h_full().rounded(2).bg(p.accent),
                      )),
                  ))
                  .child(div().w(26).text_right().text_size(10).child(progress)),
              ),
          ),
      )
      .when(expanded, (el) => el.child(
        v_flex().pl(17).gap(1)
          .children(projects.map((project) => {
            const projectStatus = project.statusName || project.statusType || "Unknown status";
            return v_flex()
              .id(`initiative-${initiative.id}-project-${project.id}`)
              .flex_none().min_w(0).px(8).py(4).gap(2).rounded(5)
              .cursor_pointer()
              .hover((s) => s.bg(p.hover))
              .tooltip(`View issues for ${project.name} · ${projectStatus}`)
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.openInitiativeProjectIssues(project, cx);
              })
              .child(
                h_flex().min_w(0).gap(5).items_center()
                  .child(icon(projectStatusIconName(project.statusType), 11, p.projectStatusColor(project.statusType)))
                  .child(div().flex_1().min_w(0).truncate().child(project.name)),
              )
              .child(div().pl(16).min_w(0).truncate().text_size(10).text_color(p.muted).child(projectStatus));
          }))
          .when(unavailable > 0 || !projectIds.length, (group) => group.child(
            div().px(8).py(4).text_size(10.5).text_color(p.muted)
              .child(unavailable ? `${unavailable} ${unavailable === 1 ? "project" : "projects"} unavailable` : "No linked projects"),
          )),
      ));
  }

  renderInitiativesList(root, p, bare, { initiatives, allProjects, workspaceLabel, pickerOptions }) {
    const projectsById = new Map(allProjects.map((project) => [project.id, project]));
    const sortControl = this.renderListGrouping(
      p, "initiative-sort", INITIATIVE_PROJECT_SORTS, this.initiativeProjectSort, "g to toggle",
      (id, _e, cx) => {
        cx.stop_propagation();
        this.setInitiativeProjectSort(id, cx);
      },
      "Sort projects",
    );
    return root
      .child(this.renderListHeader(p, bare, workspaceLabel, sortControl))
      .child(
        this.listPicker ? this.renderListPicker(pickerOptions.workspace, p) : div()
          .flex_1().min_h(0).relative()
          .child(
            v_flex().id("linear-initiatives-list").absolute().inset_0()
              .overflow_y_scroll().track_scroll(this.initiativesScroll)
              .px(10).py(12).gap(3)
              .children(initiatives.map((initiative) => this.renderInitiative(initiative, projectsById, p))),
          )
          .child(Scrollbar.vertical("linear-initiatives-list").absolute().inset_0()),
      );
  }

  renderProjectRow(project, isSelected, openIssueCount, completedStatus, targetWs, p, returnMode = "projects") {
    const isHovered = this.projectHoverId === project.id;
    const rowSurface = isHovered ? p.hover : isSelected ? p.selected : p.bg;
    const stColor = p.projectStatusColor(project.statusType, rowSurface);
    const stIcon = projectStatusIconName(project.statusType);
    const pct = projectProgressPercent(project.progress);
    const healthMeta = projectHealthMeta(project.health);
    const milestone = (project.milestones?.find((m) => m.status === "next")
      ?? project.milestones?.find((m) => m.status !== "done"))?.name;
    const targetLabel = shortTargetDate(project.targetDate);
    const overdue = isProjectOverdue(project);
    const canComplete = project.statusType !== "completed" && Boolean(completedStatus);
    const completing = this.completingProjectIds.has(project.id);

    const hasSubline = Boolean(milestone || healthMeta || project.priority === 1 || project.priority === 2 || targetLabel);
    const showSubline = hasSubline || (this.panelCompact && (isHovered || isSelected));
    const rowActions = () => h_flex().flex_none().gap(2).items_center()
      .child(this.rowIconBtn("proj-ext-" + project.id, icon("external", 10.5, p.muted),
        "Open project in Linear browser", (cx) => openUrl(project.url, cx), p))
      .when(canComplete, (actions) => actions.child(this.rowIconBtn("proj-complete-" + project.id,
        completing ? icon("refresh", 10.5, p.warning).spin(900) : icon("check", 11, p.muted),
        "Mark Completed", (cx) => this.completeProject(project, cx, targetWs), p)));

    return v_flex()
      .id(`proj-row-${project.id}`)
      .flex_none()
      .min_h(showSubline ? 44 : 36)
      .px(10)
      .py(showSubline ? 7 : 6)
      .justify_center()
      .gap(2)
      .border_b(1)
      .border_color(p.border)
      .cursor_pointer()
      .when(isSelected, (el) => el.bg(p.selected))
      .hover((s) => s.bg(p.hover))
      .on_hover((hovered, cx) => {
        const next = hovered ? project.id : this.projectHoverId === project.id ? null : this.projectHoverId;
        if (next !== this.projectHoverId) {
          this.projectHoverId = next;
          cx.notify();
        }
      })
      .on_click((_e, cx) => this.openProjectDetail(project, cx, returnMode, targetWs))
      .child(
        h_flex()
          .h(20)
          .gap(6)
          .items_center()
          .child(
            div()
              .id(`proj-st-ico-${project.id}`)
              .size(13.5)
              .flex_none()
              .tooltip(project.statusName || project.statusType || "Project")
              .child(icon("cube", 13.5, project.color ? p.ink(project.color, rowSurface, 3) : stColor)),
          )
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(p.ink(p.fg, rowSurface)).child(project.name))
          .when(!showSubline && (isHovered || isSelected), (el) => el.child(rowActions()))
          .child(div().w(46).text_right().flex_none().whitespace_nowrap().text_size(11).font_medium().text_color(p.ink(p.fg, rowSurface)).child(String(openIssueCount)))
          .child(h_flex().w(58).flex_none().justify_end().items_center().gap(4)
            .child(icon(stIcon, 12, stColor))
            .child(div().whitespace_nowrap().text_size(10.5).text_color(p.ink(p.muted, rowSurface)).child(pct + "%"))),
      )
      .when(showSubline, (rowEl) => rowEl.child(
        h_flex().h(18).pl(19.5).gap(6).items_center().text_size(10.5)
          .child(h_flex().flex_1().min_w(0).gap(3).items_center()
            .when(Boolean(milestone), (el) => el.child(icon("diamond", 9.5, p.ink(p.warning, rowSurface, 3)))
              .child(div().min_w(0).truncate().text_color(p.ink(p.muted, rowSurface)).tooltip(milestone).child(milestone))))
          .when(Boolean(healthMeta), (el) => {
            const color = p.ink(p.projectHealthColor(project.health, rowSurface), rowSurface);
            return el.child(h_flex().flex_none().gap(3).items_center().text_color(color).tooltip(healthMeta.label)
              .child(icon("activity", 10, color))
              .when(!isHovered && !isSelected, (badge) => badge.child(healthMeta.label)));
          })
          .when(project.priority === 1 || project.priority === 2, (el) =>
            el.child(icon(priorityIconName(project.priority), 10.5, p.priorityColor(project.priority, rowSurface))))
          .when(Boolean(targetLabel), (el) =>
            el.child(div().flex_none().text_color(p.ink(overdue ? p.danger : p.dim, rowSurface)).child(targetLabel)))
          .when(isHovered || isSelected, (el) => el.child(rowActions())),
      ));
  }

  renderProjectsList(root, p, bare, ctx) {
    const {
      effectiveWs,
      workspaceLabel,
      hasWs,
      wsError,
      listBannerError,
      pickerOptions,
      allProjects,
      hasInitiatives,
      tabCounts,
      projGroups,
      clampedProjIdx,
    } = ctx;
    const completedStatus = completedStatusForWorkspace(this.metas?.[effectiveWs]?.projectStatuses);
    const openCountByProjId = new Map();
    const openCountByProjName = new Map();
    for (const issue of this.issues) {
      if ((hasWs && issue.ws !== effectiveWs) || ["completed", "canceled"].includes(issue.stateType)) continue;
      if (issue.projectId) openCountByProjId.set(issue.projectId, (openCountByProjId.get(issue.projectId) ?? 0) + 1);
      else if (issue.project) openCountByProjName.set(issue.project, (openCountByProjName.get(issue.project) ?? 0) + 1);
    }

    const projectListChildren = [];
    let flatCursor = 0;
    for (const grp of projGroups) {
      if (this.listPicker) break;
      const collapsed = Boolean(grp.label && this.collapsedProjectGroups[grp.key]);
      if (grp.label) {
        projectListChildren.push(
          h_flex()
            .id(`proj-grp-${grp.key}`)
            .h(30)
            .px(10)
            .bg(p.chrome)
            .border_t(1)
            .border_b(1)
            .border_color(p.border)
            .gap(5)
            .flex_none()
            .items_center()
            .cursor_pointer()
            .hover((s) => s.bg(p.hover))
            .on_click((_e, cx) => {
              this.collapsedProjectGroups = { ...this.collapsedProjectGroups, [grp.key]: !collapsed };
              this.projectHoverId = null;
              this.savePrefs();
              cx.notify();
            })
            .child(icon(collapsed ? "chevron-right" : "chevron-down", 11.5, p.dim))
            .child(icon(projectStatusIconName(grp.statusType), 12, p.projectStatusColor(grp.statusType)))
            .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(p.fg).child(grp.label))
            .child(div().text_size(10).text_color(p.dim).child(`${grp.projects.length}`)),
        );
      }
      if (!collapsed) {
        for (const project of grp.projects) {
          const idx = flatCursor++;
          const openCount = (openCountByProjId.get(project.id) ?? 0) + (openCountByProjName.get(project.name) ?? 0);
          projectListChildren.push(
            this.renderProjectRow(project, idx === clampedProjIdx, openCount, completedStatus, effectiveWs, p),
          );
        }
      }
    }

    const emptyMsg = this.error || wsError
      ? (this.error || wsError)
      : this.loading
        ? "Loading Linear…"
        : allProjects.length
          ? "No projects match this filter"
          : "No projects";
    const grouping = this.projectTab === "all" || this.projectTab === "active"
      ? this.renderListGrouping(p, "proj-group", [
          { id: "status", label: "Status", icon: "proj-started" },
          { id: "none", label: "Flat" },
        ], this.projectGroupBy, "g to toggle", (id, _e, cx) => {
          cx.stop_propagation();
          this.setProjectGroupBy(id, cx);
        })
      : null;

    return root
      .child(this.renderListHeader(p, bare, workspaceLabel, grouping))
      .child(
        v_flex()
          .flex_none()
          .px(10)
          .py(8)
          .gap(6)
          .border_b(1)
          .border_color(p.border)
          .child(
            h_flex()
              .flex_wrap()
              .gap(4)
              .items_center()
              .children(
                PROJECT_TABS.map((tab, index) =>
                  statusFilterChip(p, {
                    id: `proj-tab-${tab.id}`,
                    label: tab.label,
                    active: this.projectTab === tab.id,
                    count: tabCounts[tab.id] ?? 0,
                  })
                    .tooltip(`Show ${tab.label} (${index + 1})`)
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .on_click((_e, cx) => {
                      cx.stop_propagation();
                      this.setProjectTab(tab.id, cx);
                    }),
                ),
              ),
          )
          .child(
            h_flex()
              .id("project-search-field")
              .w_full()
              .min_w(0)
              .h(27)
              .px(8.5)
              .gap(6)
              .items_center()
              .rounded(7)
              .border_1()
              .border_color(p.border)
              .bg(p.input)
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .child(icon("search", 12.5, this.projectSearchText.trim() ? p.accent : p.dim))
              .child(div().flex_1().min_w(0).h_full().child(Input.new(this.projectSearchInput).h_full().text_size(11.5).text_color(p.fg)))
              .when(Boolean(this.projectSearchText), (el) =>
                el.child(
                  div()
                    .id("clear-project-search")
                    .size(18)
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(4)
                    .cursor_pointer()
                    .hover((s) => s.bg(p.hover))
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .on_click((_e, cx) => {
                      this.projectSearchInput.set_value("");
                      this.projectSearchText = "";
                      this.projectSelectedIdx = 0;
                      this.closeListPickers();
                      cx.notify();
                    })
                    .child(icon("x", 11, p.muted)),
                ),
              ),
          ),
      )
      .when(Boolean(listBannerError), (el) =>
        el.child(
          h_flex()
            .id("linear-ws-error-banner")
            .flex_none()
            .px(10)
            .py(6)
            .gap(6)
            .items_center()
            .border_b(1)
            .border_color(p.border)
            .bg(p.tintBg(p.danger, p.isDark ? 0.14 : 0.1))
            .text_size(10.5)
            .text_color(p.tintInk(p.danger, p.isDark ? 0.14 : 0.1))
            .child(icon("x", 11, p.tintInk(p.danger, p.isDark ? 0.14 : 0.1)))
            .child(div().flex_1().min_w(0).truncate().child(listBannerError)),
        ),
      )
      .when(!this.listPicker && projectListChildren.length > 0, (el) => el.child(
        this.teamColumnHeader("projects-col-header", p, [["Name"], ["Issues", 46], ["Status", 58]])))
      .child(
        this.listPicker
          ? this.renderListPicker(pickerOptions.workspace, p)
          : div()
              .flex_1()
              .min_h(0)
              .relative()
              .child(
                v_flex()
                  .id("linear-projects-list")
                  .absolute()
                  .inset_0()
                  .overflow_y_scroll()
                  .track_scroll(this.projectsScroll)
                  .px(0)
                  .py(0)
                  .gap(0)
                  .children(projectListChildren)
                  .when(!projectListChildren.length, (e) =>
                    e.child(
                      v_flex()
                        .p(12)
                        .gap(8)
                        .items_start()
                        .when(!listBannerError, (tEl) =>
                          tEl.child(div().text_size(11.5).text_color(p.dim).child(emptyMsg)),
                        )
                        .when(
                          allProjects.length > 0 && (this.projectTab !== "all" || Boolean(this.projectSearchText.trim())),
                          (btnEl) =>
                            btnEl.child(
                              h_flex()
                                .id("reset-project-filters")
                                .h(24)
                                .px(9)
                                .gap(5)
                                .items_center()
                                .rounded(6)
                                .cursor_pointer()
                                .border_1()
                                .border_color(p.border)
                                .bg(p.raised)
                                .text_size(10.5)
                                .text_color(p.fg)
                                .hover((s) => s.bg(p.hover))
                                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                                .on_click((_e, cx) => {
                                  this.projectTab = "all";
                                  this.projectSearchText = "";
                                  this.projectSearchInput.set_value("");
                                  this.projectSelectedIdx = 0;
                                  this.closeListPickers();
                                  this.savePrefs();
                                  cx.notify();
                                })
                                .child(icon("cube", 11, p.accent))
                                .child("Show all projects"),
                            ),
                        ),
                    ),
                  ),
              )
              .child(Scrollbar.vertical("linear-projects-list").absolute().inset_0()),
      );
  }

  renderProjectDetail(project, liveMatches, p, bare) {
    const targetWs = this.detailProjectWs ?? resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys()) ?? this.ws;
    const meta = this.metas?.[targetWs];
    const projectStatuses = meta?.projectStatuses ?? [];
    const completedStatus = completedStatusForWorkspace(projectStatuses);
    const isCompleted = project.statusType === "completed";
    const isBusy = this.busyProjectIds.has(project.id);
    const pct = projectProgressPercent(project.progress);
    const stColor = p.projectStatusColor(project.statusType, p.raised);
    const prioObj = PRIORITIES.find((pr) => pr.value === (project.priority ?? 0)) ?? PRIORITIES[0];
    const prioColor = p.priorityColor(project.priority, p.raised);
    const overdue = isProjectOverdue(project);
    const targetLabel = project.targetDate ? shortDate(project.targetDate) : "Target date";
    const healthMeta = projectHealthMeta(project.health);
    const rangeLabel = projectDateRangeLabel(project.startDate, project.targetDate);
    const completedDate = project.completedAt ? shortTargetDate(String(project.completedAt).slice(0, 10)) : "";

    const projectIssues = this.issues.filter(
      (i) => i.ws === targetWs && (i.projectId === project.id || (!i.projectId && i.project === project.name)),
    );
    const detailMilestones = this.projectDetailData?.milestones?.length
      ? this.projectDetailData.milestones
      : (project.milestones ?? []);
    const detailUpdates = this.projectDetailData?.updates ?? [];
    const detailContent = this.projectDetailData?.content ?? "";
    const latestUpdate = detailUpdates[0] ?? null;

    const effectiveDetailMilestone =
      this.projectDetailMilestone !== "all" &&
      detailMilestones.some((ms) => ms.id === this.projectDetailMilestone)
        ? this.projectDetailMilestone
        : "all";

    const shownIssues =
      effectiveDetailMilestone === "all"
        ? projectIssues
        : projectIssues.filter((i) => i.milestoneId === effectiveDetailMilestone);
    const detailPageCount = Math.max(1, Math.ceil(shownIssues.length / ISSUE_PAGE_SIZE));
    const detailPage = Math.min(Math.max(0, this.projectDetailPage || 0), detailPageCount - 1);
    const detailPageIssues = shownIssues.slice(detailPage * ISSUE_PAGE_SIZE, (detailPage + 1) * ISSUE_PAGE_SIZE);

    const teamLabel = project.teams?.length
      ? project.teams.map((tm) => (tm.key && tm.name && tm.name !== tm.key ? `${tm.key} · ${tm.name}` : (tm.name || tm.key))).join(", ")
      : (project.teamKeys ?? []).join(", ");

    const propChip = (id, iconName, iconColor, val, active, onClick, textColor = null) =>
      h_flex()
        .id(id)
        .h(25)
        .px(8)
        .gap(5)
        .flex_none()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .border_1()
        .border_color(p.border)
        .bg(active ? p.selected : p.raised)
        .hover((s) => s.bg(p.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          onClick(cx);
          cx.notify();
        })
        .child(icon(iconName, 12, iconColor))
        .child(div().min_w(0).truncate().text_size(10.5).text_color(textColor ?? p.fg).child(val));

    const completeToneHex = isCompleted ? p.info : p.success;
    const completeBg = p.tintBg(completeToneHex, p.isDark ? 0.16 : 0.11, p.chrome);
    const completeInk = p.tintInk(completeToneHex, p.isDark ? 0.16 : 0.11, p.chrome);

    return v_flex()
      .size_full()
      .min_h(0)
      .child(
        h_flex()
          .h(bare ? 34 : 40)
          .flex_none()
          .px(10)
          .gap(6)
          .items_center()
          .bg(p.chrome)
          .border_b(1)
          .border_color(p.border)
          .child(
            this.headerIconBtn(
              "proj-detail-back",
              icon("back", 13.5, p.muted),
              this.projectDetailReturnMode === "detail" ? "Back to issue (Esc)" :
                this.projectDetailReturnMode === "view-detail" ? "Back to saved view (Esc)" :
                  this.projectDetailReturnMode === "list" ? "Back to issues (Esc)" : "Back to projects (Esc)",
              (cx) => this.exitProjectDetail(cx),
              p,
            ),
          )
          .child(icon(projectStatusIconName(project.statusType), 13.5, p.projectStatusColor(project.statusType, p.chrome)))
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(p.fg).child(project.name))
          .when(!isCompleted && Boolean(completedStatus), (el) =>
            el.child(
              h_flex()
                .id("proj-detail-complete")
                .flex_none()
                .h(22)
                .px(8)
                .gap(4.5)
                .items_center()
                .rounded(5)
                .cursor_pointer()
                .border_1()
                .border_color(p.border)
                .bg(completeBg)
                .text_size(10.5)
                .font_medium()
                .text_color(completeInk)
                .hover((s) => s.bg(p.hover))
                .tooltip("Mark project Completed")
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.completeProject(project, cx, targetWs);
                })
                .child(isBusy ? icon("refresh", 11, completeInk).spin(900) : icon("check", 11, completeInk))
                .child(isBusy ? "Saving…" : "Complete"),
            ),
          )
          .when(isCompleted, (el) =>
            el.child(
              h_flex()
                .id("proj-detail-complete")
                .flex_none()
                .h(22)
                .px(8)
                .gap(4.5)
                .items_center()
                .rounded(5)
                .cursor_pointer()
                .border_1()
                .border_color(p.border)
                .bg(completeBg)
                .text_size(10.5)
                .font_medium()
                .text_color(completeInk)
                .hover((s) => s.bg(p.hover))
                .tooltip("Change project status")
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.projectDetailTab = "overview";
                  this.projectDetailPicker = this.projectDetailPicker === "status" ? null : "status";
                  cx.notify();
                })
                .child(icon("proj-completed", 11, completeInk))
                .child("Completed"),
            ),
          )
          .child(
            this.headerIconBtn(
              "proj-detail-open",
              icon("external", 12.5, p.muted),
              "Open project in Linear browser",
              (cx) => openUrl(project.url, cx),
              p,
            ),
          )
          .when(Boolean(props()?.overlay), (el) =>
            el.child(
              this.headerIconBtn(
                "proj-detail-overlay-close",
                icon("x", 13.5, p.muted),
                "Close Linear overlay",
                () => closeOverlay(props()?.overlay),
                p,
              ),
            ),
          ),
      )
      .child(
        h_flex()
          .h(30)
          .flex_none()
          .px(12)
          .gap(6)
          .items_center()
          .border_b(1)
          .border_color(p.border)
          .child(
            h_flex()
              .id("proj-detail-tab-overview")
              .h(22)
              .px(8)
              .items_center()
              .rounded(5)
              .cursor_pointer()
              .text_size(10.5)
              .font_medium()
              .when(this.projectDetailTab === "overview", (el) => el.bg(p.selected))
              .text_color(this.projectDetailTab === "overview" ? p.fg : p.muted)
              .hover((s) => s.bg(p.hover))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.projectDetailTab = "overview";
                this.projectDetailScroll?.scroll_to_item?.(0);
                cx.notify();
              })
              .child("Overview"),
          )
          .child(
            h_flex()
              .id("proj-detail-tab-issues")
              .h(22)
              .px(8)
              .items_center()
              .rounded(5)
              .cursor_pointer()
              .text_size(10.5)
              .font_medium()
              .when(this.projectDetailTab === "issues", (el) => el.bg(p.selected))
              .text_color(this.projectDetailTab === "issues" ? p.fg : p.muted)
              .hover((s) => s.bg(p.hover))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.projectDetailTab = "issues";
                this.projectDetailScroll?.scroll_to_item?.(0);
                cx.notify();
              })
              .child(`Issues (${projectIssues.length})`),
          )
          .child(div().flex_1())
          .child(
            this.pillActionBtn(
              "proj-detail-new-issue",
              "plus",
              "Issue",
              `New issue in ${project.name}`,
              (cx) => this.openCreateForm(cx, { ws: targetWs, project }),
              p,
            ),
          ),
      )
      .child(
        div()
          .flex_1()
          .min_h(0)
          .relative()
          .child(
            v_flex()
              .id("linear-project-detail-scroll")
              .absolute()
              .inset_0()
              .overflow_y_scroll()
              .track_scroll(this.projectDetailScroll)
              .px(12)
              .py(12)
              .gap(11)
              .when(Boolean(this.error), (el) =>
                el.child(
                  h_flex()
                    .px(8)
                    .py(6)
                    .gap(6)
                    .items_center()
                    .rounded(6)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.tintBg(p.danger, p.isDark ? 0.14 : 0.1))
                    .text_size(10.5)
                    .text_color(p.tintInk(p.danger, p.isDark ? 0.14 : 0.1))
                    .child(icon("x", 11, p.tintInk(p.danger, p.isDark ? 0.14 : 0.1)))
                    .child(div().flex_1().min_w(0).truncate().child(this.error)),
                ),
              )
              .when(this.projectDetailTab === "overview", (ov) =>
                ov
                  .child(
                    v_flex()
                      .gap(5)
                      .child(div().w_full().min_w(0).text_size(14).font_semibold().text_color(p.fg).child(project.name))
                      .when(Boolean(project.description?.trim()), (el) =>
                        el.child(div().w_full().min_w(0).text_size(11.5).text_color(p.muted).child(project.description.trim())),
                      ),
                  )
                  .child(
                    h_flex()
                      .id("proj-detail-properties")
                      .flex_wrap()
                      .gap(5)
                      .child(
                        propChip(
                          "proj-pick-status",
                          projectStatusIconName(project.statusType),
                          stColor,
                          project.statusName || project.statusType || "Status",
                          this.projectDetailPicker === "status",
                          () => {
                            this.projectDetailPicker = this.projectDetailPicker === "status" ? null : "status";
                          },
                        ),
                      )
                      .child(
                        propChip(
                          "proj-pick-priority",
                          priorityIconName(project.priority),
                          prioColor,
                          prioObj.short,
                          this.projectDetailPicker === "priority",
                          () => {
                            this.projectDetailPicker = this.projectDetailPicker === "priority" ? null : "priority";
                          },
                        ),
                      )
                      .child(
                        propChip(
                          "proj-pick-target",
                          "calendar",
                          overdue ? p.danger : project.targetDate ? p.accent : p.muted,
                          targetLabel,
                          this.projectDetailPicker === "target",
                          () => {
                            this.projectDetailPicker = this.projectDetailPicker === "target" ? null : "target";
                          },
                          overdue ? p.danger : null,
                        ),
                      ),
                  )
                  .when(this.projectDetailPicker === "status" && projectStatuses.length > 0, (el) =>
                    el.child(
                      h_flex()
                        .flex_wrap()
                        .p(8)
                        .gap(4)
                        .rounded(8)
                        .border_1()
                        .border_color(p.border)
                        .bg(p.raised)
                        .children(
                          projectStatuses.map((st) =>
                            h_flex()
                              .id(`proj-st-${st.id}`)
                              .h(23)
                              .px(7.5)
                              .gap(4.5)
                              .items_center()
                              .rounded(5)
                              .cursor_pointer()
                              .bg(st.id === project.statusId ? p.selected : p.bg)
                              .hover((s) => s.bg(p.hover))
                              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                              .on_click((_e, cx) => {
                                cx.stop_propagation();
                                this.mutateProject(project, { statusId: st.id }, "Project status updated", cx, { wsKey: targetWs });
                              })
                              .child(icon(projectStatusIconName(st.type), 11.5, p.projectStatusColor(st.type, p.bg)))
                              .child(div().text_size(10.5).child(st.name)),
                          ),
                        ),
                    ),
                  )
                  .when(this.projectDetailPicker === "priority", (el) =>
                    el.child(
                      h_flex()
                        .flex_wrap()
                        .p(8)
                        .gap(4)
                        .rounded(8)
                        .border_1()
                        .border_color(p.border)
                        .bg(p.raised)
                        .children(
                          PRIORITIES.map((pr) =>
                            h_flex()
                              .id(`proj-pr-${pr.value}`)
                              .h(23)
                              .px(8)
                              .gap(5)
                              .items_center()
                              .rounded(5)
                              .cursor_pointer()
                              .text_size(10.5)
                              .bg(pr.value === project.priority ? p.selected : p.bg)
                              .hover((s) => s.bg(p.hover))
                              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                              .on_click((_e, cx) => {
                                cx.stop_propagation();
                                this.mutateProject(project, { priority: pr.value }, "Project priority updated", cx, { wsKey: targetWs });
                              })
                              .child(icon(priorityIconName(pr.value), 11.5, p.priorityColor(pr.value, p.bg)))
                              .child(pr.label),
                          ),
                        ),
                    ),
                  )
                  .when(this.projectDetailPicker === "target", (el) =>
                    el.child(
                      v_flex()
                        .p(9)
                        .gap(7)
                        .rounded(8)
                        .border_1()
                        .border_color(p.border)
                        .bg(p.raised)
                        .child(
                          h_flex()
                            .flex_wrap()
                            .gap(4)
                            .children(
                              PROJECT_TARGET_PRESETS.map((pr) =>
                                h_flex()
                                  .id(`proj-due-${pr.id}`)
                                  .h(23)
                                  .px(7.5)
                                  .gap(4)
                                  .items_center()
                                  .rounded(5)
                                  .cursor_pointer()
                                  .text_size(10.5)
                                  .bg(p.bg)
                                  .hover((s) => s.bg(p.hover))
                                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                                  .on_click((_e, cx) => {
                                    cx.stop_propagation();
                                    const nextDate = presetProjectTargetDate(pr.id);
                                    this.mutateProject(
                                      project,
                                      { targetDate: nextDate },
                                      nextDate ? "Target date updated" : "Target date cleared",
                                      cx,
                                      { wsKey: targetWs },
                                    );
                                  })
                                  .child(icon(pr.id === "clear" ? "x" : "calendar", 10.5, p.muted))
                                  .child(pr.label),
                              ),
                            ),
                        )
                        .child(
                          h_flex()
                            .gap(5)
                            .items_center()
                            .child(
                              h_flex()
                                .flex_1()
                                .h(26)
                                .px(8)
                                .gap(5)
                                .items_center()
                                .rounded(5)
                                .border_1()
                                .border_color(p.border)
                                .bg(p.input)
                                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                                .child(icon("calendar", 11.5, p.dim))
                                .child(div().flex_1().h_full().child(Input.new(this.projectTargetInput).h_full().text_size(11).text_color(p.fg))),
                            )
                            .child(
                              h_flex()
                                .id("proj-due-apply-btn")
                                .h(26)
                                .px(10)
                                .gap(4)
                                .flex_none()
                                .items_center()
                                .rounded(5)
                                .cursor_pointer()
                                .bg(p.ctaBg)
                                .text_color(p.ctaFg)
                                .text_size(10.5)
                                .font_medium()
                                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                                .on_click((_e, cx) => {
                                  cx.stop_propagation();
                                  this.applyCustomTargetInProjectDetail(cx);
                                })
                                .child("Set"),
                            ),
                        ),
                    ),
                  )
                  .when(
                    Boolean(healthMeta || project.leadName || teamLabel || rangeLabel || completedDate),
                    (el) =>
                      el.child(
                        h_flex()
                          .flex_wrap()
                          .gap(8)
                          .items_center()
                          .text_size(10.5)
                          .text_color(p.dim)
                          .when(Boolean(healthMeta), (mEl) => {
                            const hColor = p.projectHealthColor(project.health);
                            return mEl.child(
                              h_flex()
                                .gap(3.5)
                                .items_center()
                                .text_color(hColor)
                                .child(icon("activity", 10.5, hColor))
                                .child(healthMeta.label),
                            );
                          })
                          .when(Boolean(project.leadName), (mEl) =>
                            mEl.child(
                              h_flex()
                                .gap(3.5)
                                .items_center()
                                .child(icon("user", 10.5, p.dim))
                                .child(project.leadName),
                            ),
                          )
                          .when(Boolean(teamLabel), (mEl) =>
                            mEl.child(
                              h_flex()
                                .gap(3.5)
                                .items_center()
                                .child(icon("layers", 10.5, p.dim))
                                .child(teamLabel),
                            ),
                          )
                          .when(Boolean(completedDate), (mEl) =>
                            mEl.child(
                              h_flex()
                                .gap(3.5)
                                .items_center()
                                .text_color(p.info)
                                .child(icon("check", 10.5, p.info))
                                .child(`Completed ${completedDate}`),
                            ),
                          )
                          .when(!completedDate && Boolean(rangeLabel), (mEl) =>
                            mEl.child(
                              h_flex()
                                .gap(3.5)
                                .items_center()
                                .text_color(overdue ? p.danger : p.dim)
                                .child(icon("calendar", 10.5, overdue ? p.danger : p.dim))
                                .child(rangeLabel),
                            ),
                          ),
                      ),
                  )
                  .child(
                    v_flex()
                      .p(9)
                      .gap(6)
                      .rounded(8)
                      .border_1()
                      .border_color(p.border)
                      .bg(p.raised)
                      .child(
                        h_flex()
                          .items_center()
                          .justify_between()
                          .child(div().text_size(10.5).font_medium().text_color(p.ink(p.dim, p.raised)).child("Progress"))
                          .child(div().text_size(10.5).text_color(p.ink(p.muted, p.raised)).child(`${pct}% · ${projectIssues.length} open`)),
                      )
                      .child(
                        h_flex()
                          .w_full()
                          .h(5)
                          .rounded(3)
                          .bg(p.border)
                          .overflow_hidden()
                          .when(pct > 0, (tr) =>
                            tr.child(div().w(`${pct}%`).h_full().rounded(3).bg(isCompleted ? p.info : p.accent)),
                          ),
                      ),
                  )
                  .when(Boolean(latestUpdate), (el) => {
                    const updHealth = projectHealthMeta(latestUpdate.health);
                    const updAuthor = String(latestUpdate.author ?? "").trim().split(/\s+/)[0] || "Update";
                    return el.child(
                      v_flex()
                        .p(9)
                        .gap(6)
                        .rounded(8)
                        .border_1()
                        .border_color(p.border)
                        .bg(p.raised)
                        .child(
                          h_flex()
                            .gap(6)
                            .items_center()
                            .text_size(10.5)
                            .child(div().font_medium().text_color(p.ink(p.dim, p.raised)).child("Latest update"))
                            .when(Boolean(updHealth), (hEl) => {
                              const hc = p.projectHealthColor(latestUpdate.health, p.raised);
                              return hEl.child(
                                h_flex()
                                  .gap(3)
                                  .items_center()
                                  .text_color(hc)
                                  .child(icon("activity", 10, hc))
                                  .child(updHealth.label),
                              );
                            })
                            .child(div().flex_1())
                            .child(div().text_color(p.fg).child(updAuthor))
                            .child(div().text_size(10).text_color(p.dim).child(ago(latestUpdate.createdAt))),
                        )
                        .child(
                          div()
                            .w_full()
                            .min_w(0)
                            .child(
                              TextView.markdown(`proj-upd-${latestUpdate.id}-${this.projectDetailRev}-${p.key}`, latestUpdate.body)
                                .raw_html(false)
                                .on_link_click((url, cx) => openUrl(url, cx)),
                            ),
                        ),
                    );
                  })
                  .when(detailMilestones.length > 0, (el) =>
                    el.child(
                      v_flex()
                        .gap(6)
                        .child(
                          div()
                            .text_size(11)
                            .font_medium()
                            .text_color(p.muted)
                            .child(`Milestones (${detailMilestones.length})`),
                        )
                        .children(
                          detailMilestones.map((ms) => {
                            const msColor =
                              ms.status === "done"
                                ? p.info
                                : ms.status === "next"
                                  ? p.warning
                                  : ms.status === "overdue"
                                    ? p.danger
                                    : p.dim;
                            const msPct = milestoneProgressPercent(ms.progress);
                            const msDate = shortTargetDate(ms.targetDate);
                            return v_flex()
                              .id(`proj-ms-${ms.id}`)
                              .p(8)
                              .gap(3)
                              .rounded(8)
                              .border_1()
                              .border_color(p.border)
                              .bg(p.raised)
                              .cursor_pointer()
                              .hover((s) => s.bg(p.hover))
                              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                              .on_click((_e, cx) => {
                                cx.stop_propagation();
                                this.projectDetailMilestone = ms.id;
                                this.projectDetailPage = 0;
                                this.projectDetailTab = "issues";
                                this.projectDetailScroll?.scroll_to_item?.(0);
                                cx.notify();
                              })
                              .child(
                                h_flex()
                                  .gap(6)
                                  .items_center()
                                  .child(icon("diamond", 11, msColor))
                                  .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(p.fg).child(ms.name))
                                  .when(Boolean(msDate), (dEl) => dEl.child(div().flex_none().text_size(10).text_color(p.dim).child(msDate)))
                                  .child(div().flex_none().text_size(10).text_color(p.muted).child(`${msPct}%`)),
                              )
                              .when(Boolean(ms.description?.trim()), (dEl) =>
                                dEl.child(
                                  div()
                                    .pl(17)
                                    .text_size(10.5)
                                    .text_color(p.ink(p.muted, p.raised))
                                    .truncate()
                                    .child(ms.description.trim()),
                                ),
                              );
                          }),
                        ),
                    ),
                  )
                  .child(
                    v_flex()
                      .p(9)
                      .gap(6)
                      .rounded(8)
                      .border_1()
                      .border_color(p.border)
                      .bg(p.raised)
                      .child(div().text_size(10.5).font_medium().text_color(p.ink(p.dim, p.raised)).child("Overview"))
                      .when(Boolean(detailContent.trim()), (el) =>
                        el.child(
                          div()
                            .w_full()
                            .min_w(0)
                            .child(
                              TextView.markdown(`proj-content-${project.id}-${this.projectDetailRev}-${p.key}`, detailContent)
                                .raw_html(false)
                                .on_link_click((url, cx) => openUrl(url, cx)),
                            ),
                        ),
                      )
                      .when(!detailContent.trim(), (el) =>
                        el.child(
                          div()
                            .text_size(11)
                            .text_color(p.ink(p.dim, p.raised))
                            .child(this.projectDetailLoading ? "Loading overview…" : "No overview yet."),
                        ),
                      ),
                  ),
              )
              .when(this.projectDetailTab === "issues", (issTab) =>
                issTab
                  .when(detailMilestones.length > 0, (el) =>
                    el.child(
                      h_flex()
                        .flex_wrap()
                        .gap(4)
                        .items_center()
                        .child(
                          h_flex()
                            .id("proj-ms-filter-all")
                            .h(22)
                            .px(7)
                            .gap(4)
                            .items_center()
                            .rounded(5)
                            .cursor_pointer()
                            .text_size(10.5)
                            .bg(effectiveDetailMilestone === "all" ? p.selected : p.raised)
                            .text_color(effectiveDetailMilestone === "all" ? p.fg : p.muted)
                            .hover((s) => s.bg(p.hover))
                            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                            .on_click((_e, cx) => {
                              cx.stop_propagation();
                              this.projectDetailMilestone = "all";
                              this.projectDetailPage = 0;
                              cx.notify();
                            })
                            .child(`All (${projectIssues.length})`),
                        )
                        .children(
                          detailMilestones.map((ms) => {
                            const msCount = projectIssues.filter((i) => i.milestoneId === ms.id).length;
                            const active = effectiveDetailMilestone === ms.id;
                            return h_flex()
                              .id(`proj-ms-filter-${ms.id}`)
                              .h(22)
                              .px(7)
                              .gap(4)
                              .items_center()
                              .rounded(5)
                              .cursor_pointer()
                              .text_size(10.5)
                              .bg(active ? p.selected : p.raised)
                              .text_color(active ? p.fg : p.muted)
                              .hover((s) => s.bg(p.hover))
                              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                              .on_click((_e, cx) => {
                                cx.stop_propagation();
                                this.projectDetailMilestone = ms.id;
                                this.projectDetailPage = 0;
                                cx.notify();
                              })
                              .child(icon("diamond", 10, active ? p.accent : p.dim))
                              .child(`${ms.name} (${msCount})`);
                          }),
                        ),
                    ),
                  )
                  .children(
                    detailPageIssues.map((issue) =>
                      this.renderRow(issue, false, liveMatches.get(issue.id) ?? null, p, "project-detail"),
                    ),
                  )
                  .when(shownIssues.length > ISSUE_PAGE_SIZE, (el) =>
                    el.child(
                      this.renderPager("project-detail", detailPage, shownIssues.length, p, (next, cx) => {
                        this.projectDetailPage = next;
                        this.projectDetailScroll?.scroll_to_item?.(0);
                        cx.notify();
                      }),
                    ),
                  )
                  .when(!shownIssues.length, (el) =>
                    el.child(
                      div()
                        .p(12)
                        .text_size(11.5)
                        .text_color(p.dim)
                        .child(
                          effectiveDetailMilestone !== "all"
                            ? "No open issues in this milestone."
                            : "No open issues in this project.",
                        ),
                    ),
                  ),
              ),
          )
          .child(Scrollbar.vertical("linear-project-detail-scroll").absolute().inset_0()),
      );
  }

  palette() {
    const raw = theme();
    const sig = themeSignature(raw);
    if (this.paletteSig !== sig || !this.paletteCache) {
      this.paletteSig = sig;
      this.paletteCache = themmeyPalette(raw);
    }
    return this.paletteCache;
  }

  render(_cx) {
    const p = this.palette();
    const bare = Boolean(props()?.bare);
    const liveCfg = this.liveConfig();

    const wsKeys = this.knownWorkspaceKeys();
    const effectiveWs = resolveActiveWorkspace(this.ws, wsKeys) ?? "all";
    const workspaceOptions = workspacePickerOptions(wsKeys, this.issues, this.metas, this.labels, effectiveWs);
    const activeWorkspace = workspaceOptions.find((option) => option.current);
    const wsLabel = activeWorkspace?.label ?? "";
    const hasWs = effectiveWs !== "all";
    const initiatives = hasWs ? this.initiativesForWorkspace(effectiveWs) : [];
    const hasInitiatives = initiatives.length > 0;
    const teamId = this.effectiveTeamId(effectiveWs);
    const workspaceTeams = this.metas?.[effectiveWs]?.teams ?? [];
    const activeTeam = workspaceTeams.find((team) => team.id === teamId);
    const workspaceProjects = hasWs ? this.projectsForWorkspace(effectiveWs) : [];
    const allProjects = this.mode === "initiatives" ? workspaceProjects : workspaceProjects.filter((project) => projectMatchesTeam(project, teamId));
    const wsIssueCount = hasWs ? (activeWorkspace?.count ?? 0) : this.issues.length;
    const wsTruncated = hasWs ? Boolean(this.metas?.[effectiveWs]?.issuesTruncated) : false;
    const wsError = hasWs ? (this.errorsByWs?.[effectiveWs] ?? null) : null;
    const listBannerError =
      this.error && wsError && this.error !== wsError ? `${this.error} · ${wsError}` : (this.error || wsError);

    const { cwd, allSpaces, allPanes } = activeLocation();
    const spaceScope = scopeForFolder(cwd, liveCfg, this.issues, this.metas, effectiveWs);
    const hasSpaceMatch = Boolean(spaceScope.label);
    const effectiveRepoScope = this.repoScope === "space" && hasSpaceMatch ? "space" : "all";
    const liveMatches = matchLiveHerdrTargets(this.issues, allSpaces, allPanes, liveCfg);

    const detailIssue = this.currentDetailIssue();
    const detailProject = this.currentDetailProject();
    const scope = {
      ws: effectiveWs,
      teamId: this.mode === "initiatives" ? "all" : teamId,
      teamKey: activeTeam?.key,
      excludeTriage: activeTeam ? Boolean(activeTeam.triageEnabled) : workspaceTeams.some((team) => team.triageEnabled),
      repoScope: effectiveRepoScope,
      repoTeams: spaceScope.teams,
      repoProjects: spaceScope.projects,
    };
    const { projects, ungroupedCount } = projectsForScope(this.issues, this.metas, scope);
    const exactProject = this.listProjectId ? allProjects.find((project) => project.id === this.listProjectId) : null;
    const matchedProject = allProjects.find((project) => project.name === this.project);
    const filterProject = this.listProjectId ? exactProject ?? { id: this.listProjectId, name: this.project } : null;
    const chipProject = this.listProjectId ? exactProject : this.project !== "__none__" ? matchedProject : null;
    const exactProjectIssues = filterProject ? filterIssues(this.issues, scope).filter((issue) =>
      issue.ws === effectiveWs &&
      issue.projectId === filterProject.id,
    ) : null;
    if (filterProject && !projects.some((project) => project.name === filterProject.name)) {
      projects.push({ id: filterProject.name, name: filterProject.name, count: exactProjectIssues.length });
    }

    const wsLoaded = hasWs
      ? Boolean(this.metas?.[effectiveWs] || wsIssueCount > 0 || this.lastFetchedAt > 0)
      : (this.issues.length > 0 || this.lastFetchedAt > 0);
    const projectMissing =
      this.project === "__none__"
        ? ungroupedCount === 0
        : !projects.some((pr) => pr.name === this.project);
    const effectiveProject = filterProject?.name ?? (
      this.project !== "all" && !this.loading && wsLoaded && projectMissing
        ? "all"
        : this.project);

    const listFilters = { ...scope, project: filterProject ? "all" : effectiveProject, milestone: this.milestone };
    const issueCandidates = exactProjectIssues && this.milestone !== "all"
      ? exactProjectIssues.filter((issue) => issue.milestoneId === this.milestone)
      : exactProjectIssues ?? this.issues;
    const counts = statusCounts(filterIssues(issueCandidates, listFilters));
    const hasProjectFilter = Boolean(filterProject) || effectiveProject !== "all";
    const isWorkspaceTotal = effectiveRepoScope === "all" && !hasProjectFilter;
    const parsedSearch = parseIssueSearchQuery(this.text);
    const baseFiltered = filterIssues(issueCandidates, { ...listFilters, status: this.status, text: this.text });
    const hasActiveWsLocalMatch = parsedSearch
      ? this.issues.some((i) => i.ws === effectiveWs && issueMatchesSearchQuery(i, parsedSearch))
      : false;
    const localNumberCandidates = parsedSearch
      ? this.issues.filter((i) =>
          issueMatchesSearchQuery(i, parsedSearch) &&
          (i.ws === effectiveWs || (parsedSearch.kind === "identifier" && !hasActiveWsLocalMatch)),
        )
      : [];
    const remoteCandidates = parsedSearch && this.remoteSearchQuery === parsedSearch.key
      ? this.remoteSearchIssues
      : [];
    const filtered = parsedSearch
      ? mergeIssueSearchHits(baseFiltered, [...localNumberCandidates, ...remoteCandidates], parsedSearch)
      : baseFiltered;
    const groups = groupIssues(filtered, this.groupBy);

    // Bounded pagination: render at most ISSUE_PAGE_SIZE issue rows per frame (plus headers).
    // visibleFlat is the global ordered list of expanded issues; childIndex is relative to its own page.
    const visibleFlat = [];
    const pages = [[]];
    {
      let pageNo = 0;
      const pageFor = (g) => Math.floor(g / ISSUE_PAGE_SIZE);
      const ensurePage = (n) => {
        while (pages.length <= n) pages.push([]);
      };
      for (const grp of groups) {
        const collapsed = Boolean(grp.label && this.collapsedGroups[grp.key]);
        if (collapsed) {
          // Anchor to an existing page even at an exact page boundary.
          pageNo = pageFor(Math.max(0, visibleFlat.length - 1));
          ensurePage(pageNo);
          pages[pageNo].push({ type: "hdr", grp, collapsed: true });
          continue;
        }
        for (const issue of grp.issues) {
          const g = visibleFlat.length;
          pageNo = pageFor(g);
          ensurePage(pageNo);
          if (grp.label && !pages[pageNo].some((en) => en.type === "hdr" && en.grp === grp)) {
            pages[pageNo].push({ type: "hdr", grp, collapsed: false });
          }
          visibleFlat.push({ issue, childIndex: pages[pageNo].length, page: pageNo });
          pages[pageNo].push({ type: "row", issue, g });
        }
      }
    }
    const clampedSelectedIdx =
      visibleFlat.length > 0 ? Math.min(Math.max(0, this.selectedIdx), visibleFlat.length - 1) : 0;
    const listPage = Math.min(
      visibleFlat.length > 0 ? Math.floor(clampedSelectedIdx / ISSUE_PAGE_SIZE) : 0,
      pages.length - 1,
    );

    // Projects list data (computed for keyboard nav & projects mode)
    const tabCounts = projectTabCounts(allProjects);
    const filteredProjects = filterProjects(allProjects, {
      tab: this.projectTab,
      text: this.projectSearchText,
    });
    const effectiveProjGroupBy =
      this.projectGroupBy === "status" && (this.projectTab === "all" || this.projectTab === "active")
        ? "status"
        : "none";
    const projGroups = groupProjectsByStatus(filteredProjects, effectiveProjGroupBy);
    const visibleProjectsFlat = [];
    let projChildCount = 0;
    for (const grp of projGroups) {
      const collapsed = Boolean(grp.label && this.collapsedProjectGroups[grp.key]);
      if (grp.label) projChildCount++;
      if (!collapsed) {
        for (const project of grp.projects) {
          visibleProjectsFlat.push({ project, childIndex: projChildCount++ });
        }
      }
    }
    const clampedProjIdx =
      visibleProjectsFlat.length > 0 ? Math.min(Math.max(0, this.projectSelectedIdx), visibleProjectsFlat.length - 1) : 0;

    const pickerOptions = { workspace: workspaceOptions };
    const projectName = filterProject?.name ?? (effectiveProject === "__none__" ? "No project" : effectiveProject);
    const milestoneTarget = this.milestone !== "all" && hasProjectFilter ? this.listMilestoneTarget() : null;
    const milestoneName = milestoneTarget
      ? this.projectMilestones.get(`${milestoneTarget.ws}:${milestoneTarget.projectId}`)?.milestones
          ?.find((entry) => entry.id === this.milestone)?.name
        ?? this.issues.find((issue) => issue.ws === milestoneTarget.ws && issue.milestoneId === this.milestone)?.milestone
      : null;
    const projLabel = milestoneName ? `${projectName} › ${milestoneName}` : projectName;
    const issueSearchActive = Boolean(this.text.trim());

    const navItems = [];
    const root = v_flex()
      .id("linear")
      .relative()
      .size_full()
      .min_h(0)
      .track_focus(this.focusHandle)
      .on_size_change((size, cx) => {
        const compact = Boolean(size?.width > 0 && size.width < 290);
        if (compact !== this.panelCompact) {
          this.panelCompact = compact;
          cx.notify();
        }
      })
      .on_key_down((e, cx) => this.handleKeyDown(e, visibleFlat, pickerOptions, cx, visibleProjectsFlat, navItems))
      .when(!bare, (el) => el.rounded(10).overflow_hidden().border_1().border_color(p.border))
      .bg(p.bg)
      .text_color(p.fg)
      .text_size(12.5);

    if (this.mode === "detail" && detailIssue) {
      return root.child(this.renderDetail(detailIssue, liveMatches.get(detailIssue.id) ?? null, p, bare));
    }
    if (this.mode === "project-detail" && detailProject) {
      return root.child(this.renderProjectDetail(detailProject, liveMatches, p, bare));
    }
    if (this.mode === "create") {
      return root.child(this.renderCreateForm(p, bare));
    }
    const workspaceLabel = wsLabel;
    const body = v_flex().size_full().min_h(0);
    root.child(this.renderTopLevel(body, p, bare, {
      effectiveWs, workspaceLabel, pickerOptions, listBannerError, initiatives, allProjects,
      hasProjectFilter, hasInitiatives, hasWs, wsError, tabCounts, projGroups, clampedProjIdx,
      pages, listPage, clampedSelectedIdx, liveMatches, issueSearchActive, wsTruncated, counts,
      projLabel, chipProject, wsIssueCount, isWorkspaceTotal, visibleFlat, hasSpaceMatch, effectiveRepoScope, spaceScope,
    }));
    if (this.navDrawerOpen) root.child(this.renderNavDrawer(p, effectiveWs, workspaceLabel, workspaceOptions, initiatives, navItems, bare));
    return root;
  }

  renderTopLevel(root, p, bare, context) {
    const {
      effectiveWs, workspaceLabel, pickerOptions, listBannerError, initiatives, allProjects,
      hasProjectFilter, hasInitiatives, hasWs, wsError, tabCounts, projGroups, clampedProjIdx,
      pages, listPage, clampedSelectedIdx, liveMatches, issueSearchActive, wsTruncated, counts,
      projLabel, chipProject, wsIssueCount, isWorkspaceTotal, visibleFlat, hasSpaceMatch, effectiveRepoScope, spaceScope,
    } = context;
    const wsLabel = workspaceLabel;
    if (["home", "triage", "views", "view-detail", "doc-detail"].includes(this.mode)) {
      return this.renderTeamContent(root, p, bare, context);
    }
    if (this.mode === "initiatives" && hasInitiatives) {
      return this.renderInitiativesList(root, p, bare, {
        initiatives, allProjects, workspaceLabel, pickerOptions,
      });
    }
    if (this.mode === "projects") {
      return this.renderProjectsList(root, p, bare, {
        effectiveWs,
        workspaceLabel,
        hasWs,
        wsError,
        listBannerError,
        pickerOptions,
        allProjects,
        hasInitiatives,
        tabCounts,
        projGroups,
        clampedProjIdx,
      });
    }

    const listChildren = [];
    for (const entry of this.listPicker ? [] : pages[listPage]) {
      if (entry.type === "row") {
        listChildren.push(
          this.renderRow(entry.issue, entry.g === clampedSelectedIdx, liveMatches.get(entry.issue.id) ?? null, p),
        );
        continue;
      }
      const { grp, collapsed } = entry;
      {
        const isStateGrp = grp.key.startsWith("state:");
        const projectId = grp.issues[0]?.projectId;
        const groupProject = !isStateGrp && !grp.isNone
          ? allProjects.find((project) => projectId ? project.id === projectId : project.name === grp.label)
          : null;
        const grpIconName = isStateGrp ? stateIconName(grp.stateType, grp.label) : grp.isNone ? "folder" : "cube";
        const grpIconColor = isStateGrp ? p.stateColor(grp.stateType, grp.label, p.chrome)
          : p.ink(groupProject?.color || p.muted, p.chrome, 3);
        listChildren.push(
          h_flex()
            .id(`grp-${grp.key}`)
            .h(30)
            .px(10)
            .bg(p.chrome)
            .border_t(1)
            .border_b(1)
            .border_color(p.border)
            .gap(5)
            .flex_none()
            .items_center()
            .cursor_pointer()
            .hover((s) => s.bg(p.hover))
            .on_click((_e, cx) => {
              this.collapsedGroups = { ...this.collapsedGroups, [grp.key]: !collapsed };
              this.hoverRowId = null;
              this.savePrefs();
              cx.notify();
            })
            .child(icon(collapsed ? "chevron-right" : "chevron-down", 11.5, p.dim))
            .child(icon(grpIconName, 12, grpIconColor))
            .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(p.fg).child(grp.label))
            .child(div().text_size(10).text_color(p.dim).child(String(grp.issues.length)))
            .child(this.rowIconBtn("grp-new-" + grp.key, icon("plus", 12, p.muted), "New issue",
              (cx) => {
                if (groupProject) {
                  this.openCreateForm(cx, { ws: effectiveWs, project: groupProject });
                } else {
                  this.openCreateForm(cx);
                  if (isStateGrp) {
                    const createTeam = this.metas?.[this.createWs]?.teams?.find((tm) => tm.id === this.createTeamId);
                    const targetState = createTeam?.states?.find((st) => st.name === grp.label)
                      ?? createTeam?.states?.find((st) => st.type === grp.stateType);
                    if (targetState) this.createStateId = targetState.id;
                  } else if (grp.isNone) {
                    this.createProjectId = null;
                  }
                }
              }, p)),
        );
      }
    }
    if (!this.listPicker && visibleFlat.length > ISSUE_PAGE_SIZE) {
      listChildren.push(
        this.renderPager("list", listPage, visibleFlat.length, p, (next, cx) => {
          this.selectedIdx = next * ISSUE_PAGE_SIZE;
          this.hoverRowId = null;
          this.listScroll?.scroll_to_item?.(0);
          cx.notify();
        }),
      );
    }

    const searchButton =
      Button.new("btn-search")
        .size(22)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(5)
        .cursor_pointer()
        .tab_stop(true)
        .bg(issueSearchActive ? p.selected : p.bg)
        .hover((s) => s.bg(p.hover))
        .accessibility_label(this.issueSearchOpen ? "Hide search" : "Search issues")
        .tooltip(this.issueSearchOpen ? "Hide search" : "Search issues (/)")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (this.issueSearchOpen) {
            this.closeIssueSearch(cx);
          } else {
            this.openIssueSearch(cx);
          }
        })
        .child(icon("search", 12.5, issueSearchActive ? p.accent : p.muted));

    return root
      .child(this.renderListHeader(p, bare, workspaceLabel, this.renderListGrouping(
        p, "group", GROUP_MODES, this.groupBy, "g to cycle", (id, _e, cx) => this.setGroupBy(id, cx),
      )))
      .child(
        v_flex()
          .flex_none()
          .px(10)
          .py(8)
          .gap(6)
          .border_b(1)
          .border_color(p.border)
          .child(
            h_flex()
              .flex_wrap()
              .gap(4)
              .items_center()
              .children(
                STATUSES.map((status, index) => {
                  const truncated = status.id === "all" && wsTruncated;
                  const chip = statusFilterChip(p, {
                    id: `status-${status.id}`,
                    label: status.label,
                    active: this.status === status.id,
                    count: counts[status.id],
                    countSuffix: truncated && isWorkspaceTotal ? "+" : "",
                  })
                    .tooltip(truncated
                      ? `Show ${status.label} (${index + 1}) · Showing first 1,000 open issues in ${wsLabel}`
                      : `Show ${status.label} (${index + 1})`)
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .on_click((_e, cx) => this.setListStatus(status.id, cx));
                  return status.id === "backlog"
                    ? h_flex().flex_none().gap(4).items_center().child(chip).child(searchButton)
                    : chip;
                }),
              ),
          )
          .when(hasProjectFilter, (el) =>
            el.child(
              h_flex()
                .items_center()
                .child(
                  h_flex()
                    .h(22)
                    .min_w(0)
                    .max_w(220)
                    .pr(2)
                    .items_center()
                    .rounded(5)
                    .bg(p.selected)
                    .child(
                      h_flex()
                        .id("project-filter-btn")
                        .h_full()
                        .min_w(0)
                        .px(7)
                        .gap(4.5)
                        .items_center()
                        .rounded(5)
                        .cursor_pointer()
                        .text_size(10)
                        .text_color(p.fg)
                        .hover((s) => s.bg(p.hover))
                        .role("button")
                        .accessibility_label(chipProject ? "Open project details" : "View projects")
                        .tooltip(chipProject ? "Open project details" : "View projects")
                        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                        .on_click((_e, cx) => {
                          cx.stop_propagation();
                          if (chipProject) this.openProjectDetail(chipProject, cx, "list");
                          else this.openProjectsView(cx);
                        })
                        .child(div().flex_none().child(icon("folder", 11, p.accent)))
                        .child(div().min_w(0).truncate().child(projLabel)),
                    )
                    .child(
                      this.rowIconBtn("project-filter-clear", icon("x", 11, p.muted), "Clear project filter", (cx) =>
                        this.pickListProject("all", "all", cx), p).role("button"),
                    ),
                ),
            ),
          )
          .when(this.issueSearchOpen || hasSpaceMatch, (header) => header.child(
            h_flex()
              .gap(5)
              .items_center()
              .when(this.issueSearchOpen, (row) => row.child(
                h_flex()
                  .id("issue-search-field")
                  .flex_1()
                  .min_w(0)
                  .h(27)
                  .px(8.5)
                  .gap(6)
                  .items_center()
                  .rounded(7)
                  .border_1()
                  .border_color(p.border)
                  .bg(p.input)
                  // The first layout mounts the retained InputState in this window.
                  .on_size_change(() => {
                    if (!this.issueSearchNeedsFocus) return;
                    this.issueSearchNeedsFocus = false;
                    this.searchInput.focus();
                  })
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .child(icon("search", 12.5, issueSearchActive ? p.accent : p.dim))
                  .child(div().flex_1().min_w(0).h_full().child(Input.new(this.searchInput).h_full().text_size(11.5).text_color(p.fg)))
                  .when(Boolean(this.text), (el) =>
                    el.child(
                      div()
                        .id("clear-search")
                        .size(18)
                        .flex_none()
                        .flex()
                        .items_center()
                        .justify_center()
                        .rounded(4)
                        .cursor_pointer()
                        .hover((s) => s.bg(p.hover))
                        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                        .on_click((_e, cx) => {
                          this.searchInput.set_value("");
                          this.text = "";
                          this.clearRemoteSearch();
                          this.closeListPickers();
                          cx.notify();
                        })
                        .child(icon("x", 11, p.muted)),
                    ),
                  ),
              ))
              .when(hasSpaceMatch, (el) => {
                const spaceOn = effectiveRepoScope === "space";
                const spBg = spaceOn ? p.tintBg(p.accentRaw) : p.raised;
                const spInk = spaceOn ? p.tintInk(p.accentRaw) : p.ink(p.muted, p.raised);
                const spHoverInk = p.ink(spaceOn ? p.accent : p.muted, p.hover);
                return el.child(
                  h_flex()
                    .id("scope-toggle")
                    .h(22)
                    .px(7)
                    .gap(4)
                    .flex_none()
                    .max_w(120)
                    .items_center()
                    .rounded(5)
                    .cursor_pointer()
                    .text_size(10)
                    .border_1()
                    .border_color(p.border)
                    .bg(spBg)
                    .text_color(spInk)
                    .hover((s) => s.bg(p.hover).text_color(spHoverInk))
                    .tooltip(
                      `Auto-filter to the Linear Project/Team linked to your active Herdr space (${spaceScope.label})`,
                    )
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .on_click((_e, cx) => {
                      this.repoScope = this.repoScope === "space" ? "all" : "space";
                      this.selectedIdx = 0;
                      this.closeListPickers();
                      this.hoverRowId = null;
                      this.listScroll.scroll_to_item(0);
                      this.savePrefs();
                      this.publishBus();
                      cx.notify();
                    })
                    .child(icon("git-branch", 10.5, spaceOn ? spInk : p.dim))
                    .child(div().min_w(0).truncate().child(spaceOn ? `This space · ${spaceScope.label}` : "This space")),
                );
              }),
          )),
      )
      .when(Boolean(listBannerError), (el) =>
        el.child(
          h_flex()
            .id("linear-ws-error-banner")
            .flex_none()
            .px(10)
            .py(6)
            .gap(6)
            .items_center()
            .border_b(1)
            .border_color(p.border)
            .bg(p.tintBg(p.danger, p.isDark ? 0.14 : 0.1))
            .text_size(10.5)
            .text_color(p.tintInk(p.danger, p.isDark ? 0.14 : 0.1))
            .child(icon("x", 11, p.tintInk(p.danger, p.isDark ? 0.14 : 0.1)))
            .child(div().flex_1().min_w(0).truncate().child(listBannerError)),
        ),
      )
      .child(
        this.listPicker ? this.renderListPicker(pickerOptions.workspace, p) : div()
          .flex_1()
          .min_h(0)
          .relative()
          .child(
            v_flex()
              .id("linear-list")
              .absolute()
              .inset_0()
              .overflow_y_scroll()
              .track_scroll(this.listScroll)
              .px(0)
              .py(0)
              .gap(0)
              .children(listChildren)
              .when(!listChildren.length, (e) =>
                e.child(
                  v_flex()
                    .p(12)
                    .gap(8)
                    .items_start()
                    .when(
                      !listBannerError || (Boolean(this.remoteSearchQuery) && (this.remoteSearchLoading || Boolean(this.remoteSearchError))),
                      (tEl) =>
                        tEl.child(
                          div()
                            .text_size(11.5)
                            .text_color(p.dim)
                            .child(this.emptyText(wsIssueCount, wsError)),
                        ),
                    )
                    .when(
                      wsIssueCount > 0 &&
                        (this.status !== "all" ||
                          hasProjectFilter ||
                          this.milestone !== "all" ||
                          Boolean(this.text.trim()) ||
                          effectiveRepoScope === "space"),
                      (btnEl) =>
                        btnEl.child(
                          h_flex()
                            .id("reset-filters")
                            .h(24)
                            .px(9)
                            .gap(5)
                            .items_center()
                            .rounded(6)
                            .cursor_pointer()
                            .border_1()
                            .border_color(p.border)
                            .bg(p.raised)
                            .text_size(10.5)
                            .text_color(p.fg)
                            .hover((s) => s.bg(p.hover))
                            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                            .on_click((_e, cx) => {
                              this.status = "all";
                              this.setProjectFilter("all");
                              this.repoScope = "all";
                              this.text = "";
                              this.clearRemoteSearch();
                              this.closeListPickers();
                              this.searchInput.set_value("");
                              this.selectedIdx = 0;
                              this.savePrefs();
                              this.publishBus({ claim: true });
                              cx.notify();
                            })
                            .child(icon("layers", 11, p.accent))
                            .child(wsLabel ? `Show all in ${wsLabel}` : "Show all open issues"),
                        ),
                    ),
                ),
              ),
          )
          .child(Scrollbar.vertical("linear-list").absolute().inset_0()),
      );
  }
}
