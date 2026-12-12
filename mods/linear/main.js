// Native Herdr Linear workspace: docked sidebar list, in-app issue detail & Markdown inspector,
// inline state/priority/project/due+reminder pickers, threaded comments, + New Issue form,
// live Herdr branch/tab matching, native toast due reminders, Kanban board sync, and live Themmey sync.

import { View, div, svg } from "gpui-kit";
import {
  v_flex,
  h_flex,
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
  fetchIssueDetail,
  fetchProjectMilestones,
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
  projectPickerOptions,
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
  filterIssues,
  groupIssues,
  matchLiveHerdrTargets,
  formatTerminalBrief,
} from "./model.js";
import { themmeyPalette } from "./themmey.js";
import { openUrl } from "./open.js";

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

export default class Linear extends View {
  init(_props, cx) {
    this.alive = true;
    this.issues = [];
    this.metas = {};
    this.labels = {};
    this.workspaceKeys = new Map();
    this.config = { repos: {}, projects: {}, repoChoices: [] };
    this.remindersByIssue = {};

    this.mode = "list"; // "list" | "detail" | "create"
    this.ws = "personal";
    this.status = "todo";
    this.groupBy = "none";
    this.repoScope = "all"; // "all" | "space"
    this.setProjectFilter("all");
    this.listPicker = null;
    this.listProjectPaneOpen = false;
    this.pickerIdx = 0;
    this.hoverRowId = null;
    this.collapsedGroups = {};
    this.text = "";
    this.selectedIdx = 0;
    this.rowLimit = 200;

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
    this.createScroll = ScrollHandle.new();
    this.pickerScroll = ScrollHandle.new();

    this.searchInput = InputState.new({ placeholder: "Search (/)…" });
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
    trackInput("customDue", this.customDueInput);
    trackInput("comment", this.commentInput);
    trackInput("newTitle", this.newTitleInput);
    trackInput("newDesc", this.newDescInput);
    trackInput("newDue", this.newDueInput);
    this.searchInput.on("focus", (_e, cx) => {
      if (this.listPicker || this.listProjectPaneOpen) {
        this.closeListPickers();
        cx?.notify();
      }
    });
    this.allInputStates = [
      this.searchInput,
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
      cx.notify();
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
    this.wasVisible = window()?.visible !== false;
    this.bindBus(cx);
    this.refresh(cx);

    cx.timer.every(5_000, (cx) => {
      if (!this.alive) return;
      if (this.pruneExpiredReminders()) {
        this.publishBus({ claim: true });
        cx.notify();
      }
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
        }
        cx.notify();
      }
    });
  }

  close() {
    this.alive = false;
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
    this.customDueInput?.release();
    this.commentInput?.release();
    this.newTitleInput?.release();
    this.newDescInput?.release();
    this.newDueInput?.release();
    this.listScroll?.release();
    this.detailScroll?.release();
    this.projectScroll?.release();
    this.createScroll?.release();
    this.pickerScroll?.release();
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
        if (p.status) this.status = p.status;
        if (p.groupBy) this.groupBy = p.groupBy;
        if (p.repoScope) this.repoScope = p.repoScope;
        this.setProjectFilter(p.project ?? "all", p.milestone ?? "all");
        if (p.collapsedGroups && typeof p.collapsedGroups === "object") {
          this.collapsedGroups = p.collapsedGroups;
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
    writeStorage(
      PREFS_KEY,
      JSON.stringify({
        ws: this.ws,
        status: this.status,
        groupBy: this.groupBy,
        repoScope: this.repoScope,
        project: this.project,
        milestone: this.milestone,
        collapsedGroups: this.collapsedGroups,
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
        this.syncProjectMilestones(cx);
        cx.notify();
      }
    };
    this.busListener = () => {
      if (!this.alive) return;
      const busWs = resolveActiveWorkspace(bus.ws, this.knownWorkspaceKeys());
      if (busWs && busWs !== this.ws) {
        this.ws = busWs;
        this.error = null;
        this.setProjectFilter("all");
        this.selectedIdx = 0;
        this.rowLimit = 200;
        this.closeListPickers();
        this.listScroll?.scroll_to_item?.(0);
        this.exitMismatchedDetail(busWs);
        if (this.mode === "create" && this.creatingSeq !== this.createSessionSeq) {
          this.applyCreateWorkspaceDefaults(busWs);
        }
      }
      if (busWs && busWs === bus.ws &&
          (this.project !== bus.project || this.milestone !== (bus.milestone ?? "all"))) {
        this.setProjectFilter(bus.project, bus.milestone);
        this.resetListSelection();
        this.syncProjectMilestones(cx);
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
          this.rowLimit = 200;
          this.listScroll?.scroll_to_item?.(0);
          this.savePrefs();
          this.publishBus({ claim: true });
        }
        this.openDetail(issue, cx);
      },
      mutateState: (issue, stateId) => this.mutateIssue(issue, { stateId }, "State updated", cx),
      setWorkspace: (ws) => {
        const nextWs = resolveActiveWorkspace(ws, this.knownWorkspaceKeys());
        if (!nextWs) return;
        this.ws = nextWs;
        this.error = null;
        this.closeListPickers();
        this.setProjectFilter("all");
        this.selectedIdx = 0;
        this.rowLimit = 200;
        this.listScroll?.scroll_to_item?.(0);
        this.exitMismatchedDetail(nextWs);
        if (this.mode === "create" && this.creatingSeq !== this.createSessionSeq) {
          this.applyCreateWorkspaceDefaults(nextWs);
        }
        this.savePrefs();
        this.publishBus({ claim: true });
        cx.notify();
      },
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
        this.setProjectFilter(liveOwner.project, liveOwner.milestone);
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
      peer.metas = this.metas;
      peer.issues = reconcileRefreshedIssues(this.issues, peer.localOverrides, Date.now(), 0, activeWsSet);
      peer.lastFetchedAt = this.lastFetchedAt;
      peer.lastAttemptAt = this.lastAttemptAt;
      peer.error = this.error;
      peer.errorsByWs = { ...this.errorsByWs };
      const resolvedPeerWs = resolveActiveWorkspace(peer.ws, wsKeys);
      if (wsKeys.length === 0) {
        if (peer.ws !== this.ws) {
          peer.ws = this.ws;
          peer.setProjectFilter("all");
          peer.selectedIdx = 0;
          peer.rowLimit = 200;
          peer.closeListPickers();
          peer.listScroll?.scroll_to_item?.(0);
        }
        peer.exitMismatchedDetail?.(null);
      } else if (resolvedPeerWs && resolvedPeerWs !== peer.ws) {
        peer.ws = resolvedPeerWs;
        peer.setProjectFilter("all");
        peer.selectedIdx = 0;
        peer.rowLimit = 200;
        peer.closeListPickers();
        peer.listScroll?.scroll_to_item?.(0);
        peer.exitMismatchedDetail?.(resolvedPeerWs);
        if (peer.mode === "create" && peer.creatingSeq !== peer.createSessionSeq) {
          peer.applyCreateWorkspaceDefaults?.(resolvedPeerWs);
        }
      }
      const peerBump = ++peer.mutationSeq;
      for (const item of peer.issues) peer.issueTouchSeq.set(item.id, peerBump);
      peer.detailRev++;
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
          if (peer.mode === "detail") peer.mode = "list";
        }
      } else if (merged) {
        const has = peer.issues.some((i) => i.id === id);
        peer.issues = has ? peer.issues.map((i) => (i.id === id ? merged : i)) : [merged, ...peer.issues];
        if (peer.detailIssueId === id) peer.lastDetailIssue = merged;
      }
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
    bus.project = this.project;
    bus.milestone = this.milestone;
    bus.repoScope = this.repoScope;
    bus.loading = this.loading;
    bus.error = this.error;
    bus.errorsByWs = { ...(this.errorsByWs ?? {}) };
    bus.ready = Boolean(this.alive && (this.lastFetchedAt > 0 || this.issues.length > 0));
    for (const fn of bus.listeners) {
      if (fn !== this.busListener) fn();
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
          this.errorsByWs = {};
          this.ws = "personal";
          this.setProjectFilter("all");
          this.selectedIdx = 0;
          this.rowLimit = 200;
          this.closeListPickers();
          this.listScroll?.scroll_to_item?.(0);
          this.exitMismatchedDetail(null);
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
          this.rowLimit = 200;
          this.closeListPickers();
          this.listScroll?.scroll_to_item?.(0);
          this.exitMismatchedDetail(resolvedWs);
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
          nextMetas[res.meta.ws] = res.meta;
          for (const item of res.issues) {
            mergedIssues.push({
              ...item,
              reminderAt: this.remindersByIssue[item.id] ?? null,
            });
          }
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
      this.projectMilestones?.clear();
      this.milestoneRequest = null;
    }
    this.activeWs = workspace;
  }

  currentDetailIssue() {
    if (!this.detailIssueId) return null;
    const issue = this.issues.find((i) => i.id === this.detailIssueId) ?? this.lastDetailIssue ?? null;
    const edit = this.detailProjectEdits.get(this.detailIssueId);
    return issue && edit ? { ...issue, ...edit } : issue;
  }

  openDetail(issue, cx) {
    this.closeListPickers();
    const reqSeq = ++this.detailReqSeq;
    const startTouch = this.issueTouchSeq.get(issue.id) ?? 0;
    this.clearInputFocus();
    this.error = null;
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
          this.mode === "detail" &&
          (!targetWs || this.ws === targetWs)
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
    if (this.project === "all" || this.project === "__none__") return null;
    const ws = resolveActiveWorkspace(this.ws, this.knownWorkspaceKeys());
    const projectId = this.metas[ws]?.projects?.find((project) => project.name === this.project)?.id
      ?? this.issues.find((issue) => issue.ws === ws && issue.project === this.project && issue.projectId)?.projectId;
    return projectId ? { ws, projectId } : null;
  }

  syncProjectMilestones(cx, reopen = false) {
    if (checking()) return;
    const list = this.mode === "list";
    const needsMilestones = list
      ? this.listProjectPaneOpen || this.milestone !== "all"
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
      if (this.mode !== (list ? "list" : "detail")) return;
      const current = list ? this.listMilestoneTarget() : this.currentDetailIssue();
      if (!current || current.id !== issueId || current.ws !== target.ws || current.projectId !== projectId) return;
      this.projectMilestones.set(key, { ...result, fetchedAt: Date.now() });
      if (list) this.validateListMilestone(result);
      cx.notify();
    });
  }

  validateListMilestone({ milestones }) {
    if (this.milestone === "all" || !milestones || milestones.some((entry) => entry.id === this.milestone)) return;
    this.setProjectFilter(this.project);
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
    }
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
    const matchedTeam =
      (matchedProj?.teamIds?.length ? teams.find((t) => matchedProj.teamIds.includes(t.id)) : null) ??
      teams.find((t) => spaceScope.teams.includes(t.key.toUpperCase())) ??
      teams[0] ??
      null;
    this.createTeamId = matchedTeam?.id ?? null;
    this.createStateId = matchedTeam?.defaultTodoStateId ?? null;
    this.createProjectId = matchedProj?.id ?? null;
  }

  openCreateForm(cx) {
    this.closeListPickers();
    this.createSessionSeq++;
    const wsOrder = this.knownWorkspaceKeys();
    const defaultWs = resolveActiveWorkspace(this.ws, wsOrder) ?? "personal";
    this.applyCreateWorkspaceDefaults(defaultWs);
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

  patchIssueInMemory(patched, { created = false, startSeq = this.mutationSeq, reminderUpdated = false } = {}) {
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
      overrideEntry = { seq, until: Date.now() + 25_000, closed: true };
      this.localOverrides.set(patched.id, overrideEntry);
      this.issues = this.issues.filter((i) => i.id !== patched.id);
      if (this.detailIssueId === patched.id) {
        this.detailIssueId = null;
        this.lastDetailIssue = null;
        if (this.mode === "detail") this.mode = "list";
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
    this.detailRev++;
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
          this.patchIssueInMemory(updated, { startSeq });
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
          this.patchIssueInMemory(updated, { startSeq, reminderUpdated: true });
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
        this.patchIssueInMemory(created, { created: true });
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
            this.rowLimit = 200;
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
    this.ws = nextWs;
    this.hoverRowId = null;
    this.error = null;
    this.setProjectFilter("all");
    this.closeListPickers();
    this.selectedIdx = 0;
    this.rowLimit = 200;
    this.listScroll?.scroll_to_item?.(0);
    this.exitMismatchedDetail(nextWs);
    if (this.mode === "create" && this.creatingSeq !== this.createSessionSeq) {
      this.applyCreateWorkspaceDefaults(nextWs);
    }
    this.savePrefs();
    this.publishBus({ claim: true });
    cx.notify();
  }

  cycleWorkspace(cx) {
    const wsKeys = this.knownWorkspaceKeys();
    if (wsKeys.length < 2) return;
    const cur = resolveActiveWorkspace(this.ws, wsKeys);
    this.selectWorkspace(wsKeys[(wsKeys.indexOf(cur) + 1) % wsKeys.length], cx);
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
    this.listProjectPaneOpen = false;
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
    this.listProjectPaneOpen = false;
  }

  setProjectFilter(project = "all", milestone = "all") {
    if (project !== this.project && this.milestoneRequest?.list) this.milestoneRequest = null;
    this.project = project;
    this.milestone = project === "all" || project === "__none__" ? "all" : milestone;
  }

  resetListSelection() {
    this.hoverRowId = null;
    this.selectedIdx = 0;
    this.listScroll.scroll_to_item(0);
  }

  toggleListProjectPane(cx) {
    const open = !this.listProjectPaneOpen;
    this.closeListPickers();
    this.hoverRowId = null;
    this.clearInputFocus();
    this.focusHandle.focus();
    this.listProjectPaneOpen = open;
    if (open) {
      this.projectScroll.scroll_to_item(0);
      this.syncProjectMilestones(cx, true);
    }
    cx.notify();
  }

  pickListProject(project, milestone, keepOpen, cx) {
    this.setProjectFilter(project, milestone);
    this.listProjectPaneOpen = keepOpen;
    this.resetListSelection();
    this.savePrefs();
    this.publishBus({ claim: true });
    if (keepOpen) this.syncProjectMilestones(cx, true);
    cx.notify();
  }

  handleKeyDown(e, visibleFlat, pickerOptions, cx) {
    if (this.mode === "list" && this.listProjectPaneOpen) {
      if (e.keystroke === "escape" || e.keystroke === "p") {
        cx.stop_propagation();
        this.toggleListProjectPane(cx);
      }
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
    const action = this.mode === "list"
      ? listKeyAction(e.keystroke, this.listPicker, pickerOptions.workspace.length)
      : e.keystroke === "escape" ? { type: "escape" } : null;
    if (!action) return;

    if (action.type === "escape") {
      if (this.detailPicker) {
        this.detailPicker = null;
        cx.notify();
      } else if (this.createPicker) {
        this.createPicker = null;
        cx.notify();
      } else if (this.mode !== "list") {
        if (this.mode === "create") {
          this.createSessionSeq++;
        } else if (this.mode === "detail") {
          this.detailReqSeq++;
          this.detailLoading = false;
          this.detailPicker = null;
          this.detailIssueId = null;
          this.lastDetailIssue = null;
          this.detailComments = [];
          this.collapsedComments.clear();
        }
        this.error = null;
        this.mode = "list";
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
      case "toggle-project":
        this.toggleListProjectPane(cx);
        break;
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
        this.searchInput.focus();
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

  dueBadge(issue, p) {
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
      .flex_none()
      .h(19)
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
      .child(text);
  }

  liveMatchPill(issue, match, p) {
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
      .flex_none()
      .h(19)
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
      .hover((s) => s.bg(p.hover))
      .tooltip(`Jump to active Herdr tab (${match.tabName || match.branch || "open"})`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.jumpToMatch(match);
      })
      .when(isWorking, (el) => el.child(icon("spinner", 10, inkHex).spin(900)))
      .when(!isWorking, (el) => el.child(icon("terminal", 10, inkHex)))
      .child(label);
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

  renderRow(issue, isSelected, match, p) {
    const isHovered = this.hoverRowId === issue.id;
    const rowSurface = isHovered ? p.hover : isSelected ? p.selected : p.bg;
    const stateColor = p.stateColor(issue.stateType, issue.state, rowSurface);
    const stIcon = stateIconName(issue.stateType, issue.state);
    const badge = this.dueBadge(issue, p);
    const livePill = this.liveMatchPill(issue, match, p);
    const doneBusy = this.completingIds.has(issue.id);

    return v_flex()
      .id(`issue-${issue.id}`)
      .flex_none()
      .h(48)
      .px(9)
      .justify_center()
      .gap(2)
      .rounded(8)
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
      .on_click((_e, cx) => this.openDetail(issue, cx))
      .child(
        h_flex()
          .h(16)
          .gap(4.5)
          .items_center()
          .child(
            div().id(`st-ico-${issue.id}`).size(13.5).flex_none()
              .tooltip(issue.state).child(icon(stIcon, 13.5, stateColor)),
          )
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(p.fg).child(issue.title)),
      )
      .child(
        h_flex()
          .h(20)
          .pl(18)
          .gap(4)
          .items_center()
          .text_size(10.5)
          .child(div().flex_none().font_medium().text_color(p.accent).child(issue.identifier))
          .when(issue.priority === 1 || issue.priority === 2, (el) =>
            el.child(icon(priorityIconName(issue.priority), 10.5, p.priorityColor(issue.priority, rowSurface))),
          )
          .when(Boolean(badge), (el) => el.child(badge))
          .when(Boolean(livePill), (el) => el.child(livePill))
          .child(
            div().flex_1().min_w(0).truncate().text_color(p.dim)
              .when(Boolean(issue.project) && this.groupBy !== "project", (el) => el.child(issue.project)),
          )
          .child(
            h_flex().w(64).h(20).flex_none().gap(2).items_center().justify_end()
              .when(isHovered || isSelected, (el) =>
                el
                  .child(this.rowIconBtn(`ext-${issue.id}`, icon("external", 10.5, p.muted), "Open in Linear browser", (cx) => openUrl(issue.url, cx), p))
                  .when(Boolean(issue.doneStateId), (actions) =>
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
                  .when(!issue.doneStateId, (actions) => actions.child(div().size(20).flex_none()))
                  .child(this.rowIconBtn(`agent-${issue.id}`, icon("bot", 10.5, p.muted), "Start agent in worktree", () => this.startAgent(issue), p)),
              ),
          ),
      );
  }

  renderProjectPane(issue, projects, p) {
    const list = !issue;
    const prefix = list ? "list" : "detail";
    const scrollId = `${prefix}-project-scroll`;
    const target = list ? this.listMilestoneTarget() : issue;
    const key = target?.projectId ? `${target.ws}:${target.projectId}` : null;
    const cached = this.projectMilestones.get(key);
    const loading = key && this.milestoneRequest?.key === key && this.milestoneRequest.issueId === issue?.id;
    const busy = !list && this.busyIssueIds.has(issue.id);
    const selectedMilestone = list ? this.milestone : issue.milestoneId;
    const stopMouseDown = (_e, cx) => cx.stop_propagation();
    const close = (cx) => {
      if (list) this.listProjectPaneOpen = false;
      else this.detailPicker = null;
      cx.notify();
    };
    const row = (id, glyph, name, selected, onClick, date = "") =>
      h_flex().id(id).h(26).flex_none().min_w(0).px(6).gap(5).items_center()
        .rounded(5).text_size(10.5).text_color(p.fg)
        .when(selected, (el) => el.bg(p.selected))
        .when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(p.hover)))
        .on_mouse_down("left", stopMouseDown)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (!busy) onClick(cx);
        })
        .child(icon(glyph, 11, p.muted))
        .child(div().flex_1().min_w(0).truncate().child(name))
        .when(Boolean(date), (el) => el.child(div().flex_none().text_color(p.dim).child(date)))
        .when(selected, (el) => el.child(icon("check", 11, p.fg)));

    const milestoneRows = () => {
      const milestones = cached?.milestones;
      const pick = (id, cx) => {
        if (list) this.pickListProject(this.project, id ?? "all", false, cx);
        else this.mutateIssue(issue, { projectMilestoneId: id }, id ? "Milestone updated" : "Milestone cleared", cx);
      };
      const rows = [];
      if (list || milestones?.length) {
        rows.push(row(`${prefix}-milestone-clear`, "x", list ? "All milestones" : "No milestone",
          list ? selectedMilestone === "all" : !selectedMilestone, (cx) => pick(null, cx)));
      }
      if (!milestones?.length) {
        const status = loading ? "Loading milestones…" : cached?.error ?? (milestones ? "No milestones" : "Milestones unavailable");
        rows.push(div().h(26).flex_none().px(6).flex().items_center().text_size(10.5).text_color(p.dim)
          .child(div().min_w(0).truncate().child(status)));
      } else {
        rows.push(...milestones.map((milestone) => row(
          `${prefix}-milestone-${milestone.id}`, "diamond", milestone.name, milestone.id === selectedMilestone,
          (cx) => pick(milestone.id, cx), shortTargetDate(milestone.targetDate),
        )));
      }
      return rows;
    };

    const projectRows = issue?.projectId && !projects.some((project) => project.id === issue.projectId)
      ? [...projects, { id: issue.projectId, name: issue.project }]
      : projects;
    return h_flex().absolute().inset_0()
      .child(
        div().id(`${prefix}-project-catcher`).h_full().flex_1().min_w(56)
          .on_mouse_down("left", stopMouseDown)
          .on_click((_e, cx) => { cx.stop_propagation(); close(cx); }),
      )
      .child(
        v_flex().id(`${prefix}-project-pane`).h_full().min_h(0).w(264).max_w(264).min_w(0).flex_shrink(1)
          .overflow_hidden().bg(p.raised).border_l(1).border_color(p.border)
          .on_mouse_down("left", stopMouseDown)
          .on_click((_e, cx) => cx.stop_propagation())
          .child(
            h_flex().h(26).flex_none().mx(12).mt(12).items_center().justify_between()
              .child(div().text_size(11).font_medium().text_color(p.muted).child("Project"))
              .child(this.headerIconBtn(`${prefix}-project-close`, icon("x", 11, p.muted), "Close project pane", close, p).bg(p.raised)),
          )
          .child(
            div().flex_1().min_h(0).relative()
              .child(
                v_flex().id(scrollId).absolute().inset_0().overflow_y_scroll().track_scroll(this.projectScroll).p(6)
                  .when(!list, (el) => el.child(row("detail-project-clear", "x", "No project", !issue.projectId, (cx) => {
                    this.mutateIssue(issue, { projectId: null, projectMilestoneId: null }, "Project cleared", cx);
                  })))
                  .children(projectRows.map((project) => {
                    const current = list ? project.current : project.id === issue.projectId;
                    const pick = (cx) => {
                      if (list) this.pickListProject(project.value, "all", project.value !== "all", cx);
                      else if (!current) {
                        this.mutateIssue(issue, { projectId: project.id, projectMilestoneId: null }, "Project updated", cx, { keepProjectPane: true });
                      }
                    };
                    const showMilestones = current && target?.projectId && (!list || project.value === this.project);
                    return v_flex().flex_none().min_w(0)
                      .child(row(`${prefix}-project-${project.id}`, project.icon ?? "folder",
                        list ? project.label : project.name, current, pick, project.count ? String(project.count) : ""))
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
              "Back to issues (Esc)",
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
                this.mode = "list";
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
                        h_flex().min_w(0).max_w("100%").gap(6).items_center()
                          .child(div().flex_none().child("·"))
                          .child(div().min_w(0).truncate().child(projectLabel)),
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
              (cx) => {
                this.createSessionSeq++;
                this.clearInputFocus();
                this.error = null;
                this.mode = "list";
                cx.notify();
              },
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
    const err = this.error || wsError;
    if (err) return err;
    if (this.loading) return "Loading Linear…";
    return wsIssueCount ? "No issues match this filter" : "No open issues";
  }

  render(_cx) {
    const p = themmeyPalette(theme());
    const bare = Boolean(props()?.bare);
    const liveCfg = this.liveConfig();

    const wsKeys = this.knownWorkspaceKeys();
    const effectiveWs = resolveActiveWorkspace(this.ws, wsKeys) ?? "all";
    const workspaceOptions = workspacePickerOptions(wsKeys, this.issues, this.metas, this.labels, effectiveWs);
    const activeWorkspace = workspaceOptions.find((option) => option.current);
    const wsLabel = activeWorkspace?.label ?? "";
    const hasWs = effectiveWs !== "all";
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
    const scope = {
      ws: effectiveWs,
      repoScope: effectiveRepoScope,
      repoTeams: spaceScope.teams,
      repoProjects: spaceScope.projects,
    };
    const { projects, ungroupedCount } = projectsForScope(this.issues, this.metas, scope);

    const wsLoaded = hasWs
      ? Boolean(this.metas?.[effectiveWs] || wsIssueCount > 0 || this.lastFetchedAt > 0)
      : (this.issues.length > 0 || this.lastFetchedAt > 0);
    const projectMissing =
      this.project === "__none__"
        ? ungroupedCount === 0
        : !projects.some((pr) => pr.name === this.project);
    const effectiveProject =
      this.project !== "all" && !this.loading && wsLoaded && projectMissing
        ? "all"
        : this.project;

    const listFilters = { ...scope, project: effectiveProject, milestone: this.milestone };
    const counts = statusCounts(filterIssues(this.issues, listFilters));
    const filtered = filterIssues(this.issues, { ...listFilters, status: this.status, text: this.text });
    const groups = groupIssues(filtered, this.groupBy);

    // Cap rendered issue rows per frame so GPUI QuickJS never hits instruction budget on huge orgs.
    const maxRows = Math.max(this.rowLimit || 200, (this.selectedIdx || 0) + 20);
    const visibleFlat = [];
    let previewChildCount = 0;
    let totalUncappedRows = 0;
    for (const grp of groups) {
      const collapsed = Boolean(grp.label && this.collapsedGroups[grp.key]);
      if (!collapsed) totalUncappedRows += grp.issues.length;
      if (visibleFlat.length >= maxRows) continue;
      if (grp.label) previewChildCount++;
      if (!collapsed) {
        for (const issue of grp.issues) {
          if (visibleFlat.length >= maxRows) break;
          visibleFlat.push({ issue, childIndex: previewChildCount++ });
        }
      }
    }
    const clampedSelectedIdx =
      visibleFlat.length > 0 ? Math.min(Math.max(0, this.selectedIdx), visibleFlat.length - 1) : 0;

    const pickerOptions = {
      workspace: workspaceOptions,
      project: projectPickerOptions(projects, ungroupedCount,
        projects.reduce((total, project) => total + project.count, ungroupedCount), effectiveWs, effectiveProject),
    };
    const activeProject = pickerOptions.project.find((option) => option.current);
    const projectName = activeProject?.label ?? effectiveProject;
    const milestoneTarget = this.milestone !== "all" && effectiveProject !== "all" ? this.listMilestoneTarget() : null;
    const milestoneName = milestoneTarget
      ? this.projectMilestones.get(`${milestoneTarget.ws}:${milestoneTarget.projectId}`)?.milestones
          ?.find((entry) => entry.id === this.milestone)?.name
        ?? this.issues.find((issue) => issue.ws === milestoneTarget.ws && issue.milestoneId === this.milestone)?.milestone
      : null;
    const projLabel = milestoneName ? `${projectName} › ${milestoneName}` : projectName;

    const root = v_flex()
      .id("linear")
      .size_full()
      .min_h(0)
      .track_focus(this.focusHandle)
      .on_key_down((e, cx) => this.handleKeyDown(e, visibleFlat, pickerOptions, cx))
      .when(!bare, (el) => el.rounded(10).overflow_hidden().border_1().border_color(p.border))
      .bg(p.bg)
      .text_color(p.fg)
      .text_size(12.5);

    if (this.mode === "detail" && detailIssue) {
      return root.child(this.renderDetail(detailIssue, liveMatches.get(detailIssue.id) ?? null, p, bare));
    }
    if (this.mode === "create") {
      return root.child(this.renderCreateForm(p, bare));
    }

    const listChildren = [];
    let flatCursor = 0;
    for (const grp of groups) {
      if (this.listPicker || flatCursor >= maxRows) break;
      const collapsed = Boolean(grp.label && this.collapsedGroups[grp.key]);
      if (grp.label) {
        const isStateGrp = grp.key.startsWith("state:");
        const grpIconName = isStateGrp ? stateIconName(grp.stateType, grp.label) : "folder";
        const grpIconColor = isStateGrp ? p.stateColor(grp.stateType, grp.label) : p.muted;
        listChildren.push(
          h_flex()
            .id(`grp-${grp.key}`)
            .h(26)
            .px(7)
            .gap(5)
            .flex_none()
            .items_center()
            .rounded(6)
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
            .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(p.muted).child(grp.label))
            .child(div().text_size(10).text_color(p.dim).child(`${grp.issues.length}`)),
        );
      }
      if (!collapsed) {
        for (const issue of grp.issues) {
          if (flatCursor >= maxRows) break;
          const idx = flatCursor++;
          listChildren.push(
            this.renderRow(issue, idx === clampedSelectedIdx, liveMatches.get(issue.id) ?? null, p),
          );
        }
      }
    }
    if (!this.listPicker && totalUncappedRows > flatCursor) {
      listChildren.push(
        h_flex()
          .id("linear-load-more")
          .h(28)
          .px(10)
          .gap(6)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(6)
          .cursor_pointer()
          .border_1()
          .border_color(p.border)
          .bg(p.raised)
          .text_size(11)
          .text_color(p.accent)
          .hover((s) => s.bg(p.hover))
          .on_click((_e, cx) => {
            this.rowLimit = maxRows + 200;
            cx.notify();
          })
          .child(`Showing ${flatCursor} of ${totalUncappedRows} issues — Load 200 more`),
      );
    }

    const refreshIcon = icon("refresh", 13, this.loading ? p.accent : p.muted);

    return root
      .child(
        h_flex()
          .h(bare ? 34 : 40)
          .flex_none()
          .px(12)
          .gap(6)
          .items_center()
          .bg(p.chrome)
          .border_b(1)
          .border_color(p.border)
          .child(icon("linear", 14, p.accent))
          .child((bare ? div().font_medium() : div().font_semibold()).child("Linear"))
          .when(hasWs, (el) => {
            const menuOn = this.listPicker === "workspace" && wsKeys.length > 1;
            const wsBg = menuOn ? p.selected : p.tintBg(p.accentRaw, p.isDark ? 0.14 : 0.1, p.chrome);
            const wsInk = menuOn ? p.ink(p.fg, p.selected) : p.tintInk(p.accentRaw, p.isDark ? 0.14 : 0.1, p.chrome);
            const pill = h_flex()
              .id(wsKeys.length > 1 ? "ws-toggle" : "ws-badge")
              .h(21)
              .px(6.5)
              .gap(4)
              .min_w(0)
              .items_center()
              .rounded(5)
              .bg(wsBg)
              .text_size(10)
              .text_color(wsInk)
              .child(icon("layers", 10.5, wsInk))
              .child(div().min_w(0).max_w(125).truncate().child(wsLabel));
            return el.child(
              wsKeys.length > 1
                ? pill
                    .cursor_pointer()
                    .hover((s) => s.bg(p.hover).text_color(p.ink(p.fg, p.hover)))
                    .tooltip("Switch Linear workspace (w)")
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .on_click((_e, cx) => this.toggleListPicker("workspace", pickerOptions.workspace, cx))
                    .child(icon("chevron-down", 10, wsInk))
                : pill.tooltip(`Linear workspace: ${wsLabel}`),
            );
          })
          .child(
            div()
              .px(5.5)
              .py(0.5)
              .rounded(4)
              .border_1()
              .border_color(p.border)
              .bg(p.raised)
              .text_size(10)
              .text_color(p.ink(p.muted, p.raised))
              .tooltip(
                wsTruncated
                  ? `Showing first 1,000 open issues in ${wsLabel}`
                  : wsLabel
                    ? `Open issues in ${wsLabel}`
                    : "Open issues",
              )
              .child(`${wsIssueCount}${wsTruncated ? "+" : ""}`),
          )
          .child(div().flex_1())
          .child(this.headerIconBtn("btn-new", icon("plus", 14, p.muted), "New Linear issue (n)", (cx) => this.openCreateForm(cx), p))
          .child(this.headerIconBtn("btn-board", icon("board", 13.5, p.muted), "Open Kanban board (b)", () => this.openBoard(), p))
          .child(this.headerIconBtn(
            "btn-project",
            icon("folder", 12.5, effectiveProject !== "all" ? p.accent : this.listProjectPaneOpen ? p.fg : p.muted),
            effectiveProject === "all" ? "Projects (p)" : `Project: ${projectName} (p)`,
            (cx) => this.toggleListProjectPane(cx), p, this.listProjectPaneOpen,
          ))
          .child(
            this.headerIconBtn(
              "btn-refresh",
              this.loading ? refreshIcon.spin(900) : refreshIcon,
              "Refresh issues (r)",
              (cx) => this.refresh(cx),
              p,
            ),
          )
          .when(Boolean(props()?.overlay), (el) =>
            el.child(
              this.headerIconBtn(
                "overlay-close",
                icon("x", 13.5, p.muted),
                "Close Linear (Esc)",
                () => closeOverlay(props()?.overlay),
                p,
              ),
            ),
          ),
      )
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
                  const active = this.status === status.id;
                  const count = counts[status.id];
                  return h_flex()
                    .id(`status-${status.id}`)
                    .h(22)
                    .px(7)
                    .gap(4)
                    .flex_none()
                    .items_center()
                    .rounded(5)
                    .cursor_pointer()
                    .text_size(10.5)
                    .when(active, (el) => el.bg(p.selected))
                    .text_color(active ? p.fg : p.muted)
                    .hover((st) => st.bg(p.hover))
                    .tooltip(`Show ${status.label} (${index + 1})`)
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .on_click((_e, cx) => this.setListStatus(status.id, cx))
                    .child(status.label)
                    .when(count > 0, (el) => el.child(div().text_color(p.dim).child(`${count}`)));
                }),
              ),
          )
          .child(
            h_flex()
              .gap(5)
              .items_center()
              .child(
                h_flex()
                  .id("project-filter-btn")
                  .h(22)
                  .px(7)
                  .gap(4.5)
                  .flex_1()
                  .min_w(0)
                  .items_center()
                  .rounded(5)
                  .cursor_pointer()
                  .bg(effectiveProject !== "all" || this.listProjectPaneOpen ? p.selected : p.raised)
                  .text_size(10)
                  .text_color(effectiveProject !== "all" ? p.fg : p.muted)
                  .hover((s) => s.bg(p.hover))
                  .tooltip(wsLabel ? `Filter by Linear Project in ${wsLabel} (p)` : "Filter by Linear Project (p)")
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    this.toggleListProjectPane(cx);
                  })
                  .child(icon("folder", 11, effectiveProject !== "all" ? p.accent : p.dim))
                  .child(div().flex_1().min_w(0).truncate().child(projLabel))
                  .child(icon("chevron-down", 11, p.dim)),
              )
              .child(
                h_flex().id("group-control").flex_none().items_center().rounded(5).bg(p.raised).p(1)
                  .children(GROUP_MODES.map((group) =>
                    h_flex()
                      .id(`group-${group.id}`)
                      .h(20)
                      .px(6)
                      .items_center()
                      .rounded(4)
                      .cursor_pointer()
                      .text_size(10)
                      .text_color(this.groupBy === group.id ? p.fg : p.muted)
                      .when(this.groupBy === group.id, (el) => el.bg(p.selected))
                      .hover((st) => st.bg(p.hover))
                      .tooltip(`Group: ${group.label} (g to cycle)`)
                      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                      .on_click((_e, cx) => this.setGroupBy(group.id, cx))
                      .child(group.label),
                  )),
              ),
          )
          .child(
            h_flex()
              .gap(5)
              .items_center()
              .child(
                h_flex()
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
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .child(icon("search", 12.5, this.text.trim() ? p.accent : p.dim))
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
                          this.closeListPickers();
                          cx.notify();
                        })
                        .child(icon("x", 11, p.muted)),
                    ),
                  ),
              )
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
              .px(10)
              .py(10)
              .gap(3)
              .children(listChildren)
              .when(!listChildren.length, (e) =>
                e.child(
                  v_flex()
                    .p(12)
                    .gap(8)
                    .items_start()
                    .when(!listBannerError, (tEl) =>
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
                          effectiveProject !== "all" ||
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
                              this.rowLimit = 200;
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
          .child(Scrollbar.vertical("linear-list").absolute().inset_0())
          .when(this.listProjectPaneOpen, (el) => el.child(this.renderProjectPane(null, pickerOptions.project, p))),
      );
  }
}
