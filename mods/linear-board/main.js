// Wide multi-column Kanban Board overlay for Herdr (`1060x720`).
// Shares live state & mutations with `mods/linear` over `Symbol.for("herdr.linear.bus.v2")`
// with live `shelmecha/themmey` palette & contrast sync across all 167 dark and light palettes.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, ScrollHandle } from "gpui-base";
import {
  spaces,
  panes,
  focused,
  exec,
  theme,
  home,
  appHome,
  readTextFile,
  closeOverlay,
  openOverlay,
  props,
  checking,
  window,
  shared,
  setShared,
  notify,
  run,
  settings,
} from "herdr";
import { themmeyPalette } from "./themmey.js";

const BUS_SYM = Symbol.for("herdr.linear.bus.v2");
const CACHE_KEY = "herdr.linear.cache.v1";
const PREFS_KEY = "herdr.linear.prefs.v1";
const API_URL = "https://api.linear.app/graphql";
const REQUEST_TIMEOUT_MS = 15_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const STATE_TYPE_RANK = {
  triage: 0,
  backlog: 1,
  unstarted: 2,
  started: 3,
  completed: 4,
  canceled: 5,
};
function parseBoardIssueQuery(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const urlMatch = /\/issue\/([a-z][a-z0-9]{0,9})-(\d{1,9})(?:\/|$|[?#])/i.exec(s);
  if (urlMatch) {
    const number = Number(urlMatch[2]);
    if (Number.isSafeInteger(number) && number > 0) {
      return { kind: "identifier", identifier: `${urlMatch[1].toUpperCase()}-${number}`, number };
    }
    return null;
  }
  const sepMatch = /^#?([a-z][a-z0-9]{0,9})[\s_-]+(\d{1,9})$/i.exec(s);
  if (sepMatch) {
    const number = Number(sepMatch[2]);
    if (Number.isSafeInteger(number) && number > 0) {
      return { kind: "identifier", identifier: `${sepMatch[1].toUpperCase()}-${number}`, number };
    }
    return null;
  }
  const compactMatch = /^#?([a-z]{1,10})(\d{1,9})$/i.exec(s);
  if (compactMatch) {
    const number = Number(compactMatch[2]);
    if (Number.isSafeInteger(number) && number > 0) {
      return { kind: "identifier", identifier: `${compactMatch[1].toUpperCase()}-${number}`, number };
    }
    return null;
  }
  const numMatch = /^#?(\d{1,9})$/.exec(s);
  if (numMatch) {
    const number = Number(numMatch[1]);
    if (Number.isSafeInteger(number) && number > 0) {
      return { kind: "number", identifier: null, number };
    }
  }
  return null;
}

function boardIssueMatchesQuery(issue, parsed) {
  if (!issue || !parsed) return false;
  const id = String(issue.identifier ?? "").trim().toUpperCase();
  if (!id) return false;
  if (parsed.kind === "identifier") return id === parsed.identifier;
  const m = /-(\d+)$/.exec(id);
  return Boolean(m && Number(m[1]) === parsed.number);
}

const RESERVED_OBJ_KEYS = new Set(["__proto__", "constructor", "prototype"]);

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

function readPrefsWs() {
  const raw = readStorage(PREFS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const ws = typeof parsed?.ws === "string" ? parsed.ws.trim() : "";
    return ws && ws !== "all" ? ws : null;
  } catch {
    return null;
  }
}

function savePrefsWs(ws) {
  if (checking() || !ws || ws === "all") return;
  let existing = {};
  const raw = readStorage(PREFS_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed;
      }
    } catch {
      existing = {};
    }
  }
  writeStorage(PREFS_KEY, JSON.stringify({ ...existing, ws }));
}

async function fetchBoardGraphql(apiKey, query, variables = {}, cx = null) {
  const requestTask = (async () => {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: apiKey },
      body: JSON.stringify({ query, variables }),
    });
    const body = await res.text();
    return { ok: res.ok, status: res.status, body };
  })();
  if (checking() || !cx?.timer?.after) return requestTask;
  let timerTask = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerTask = cx.timer.after(REQUEST_TIMEOUT_MS, () => {
      reject(new Error("Linear API request timed out"));
    });
  });
  try {
    return await Promise.race([requestTask, timeoutPromise]);
  } catch (err) {
    requestTask.catch(() => {});
    throw err;
  } finally {
    try {
      timerTask?.cancel?.();
    } catch {}
  }
}

const WINDOWS_RESERVED_SEG = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:$|\.)/i;

function isWindowsPath(p) {
  const s = String(p ?? "").trim();
  return (
    /^[A-Za-z]:(?:[\\/]|$)/.test(s) ||
    s.startsWith("\\\\") ||
    /^\/\/[^/]/.test(s) ||
    s.startsWith("~\\")
  );
}

function normPath(p) {
  const s = String(p ?? "").trim();
  if (!s) return "";
  if (isWindowsPath(s)) {
    const slashed = s.replace(/\\/g, "/");
    return /^[A-Za-z]:\/$/.test(slashed) ? slashed : slashed.replace(/\/+$/, "");
  }
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

function pathIdentity(p) {
  const clean = normPath(p);
  if (!clean) return "";
  return isWindowsPath(clean) ? clean.toLowerCase() : clean;
}

const icon = (name, size = 12, color = null) => {
  const el = svg(`mods/linear-board/icons/${name}.svg`).size(size).flex_none();
  return color ? el.text_color(color) : el;
};

const prioIcon = (p) =>
  p === 1 ? "prio-urgent" : p === 2 ? "prio-high" : p === 3 ? "prio-med" : p === 4 ? "prio-low" : "prio-none";

const TRIAGE_COLUMN = { id: "triage", title: "Triage", icon: "state-triage", stateType: "triage", match: (issue) => issue.stateType === "triage" };
const COLUMNS = [
  {
    id: "backlog",
    title: "Backlog",
    icon: "state-backlog",
    stateType: "backlog",
    match: (i) => i.stateType === "backlog",
  },
  {
    id: "todo",
    title: "Todo",
    icon: "state-todo",
    stateType: "unstarted",
    match: (i) => i.stateType === "unstarted",
  },
  {
    id: "doing",
    title: "In Progress",
    icon: "state-started",
    stateType: "started",
    stateName: "In Progress",
    match: (i) => i.stateType === "started" && !/review|qa|test|verify/i.test(i.state ?? ""),
  },
  {
    id: "review",
    title: "In Review",
    icon: "state-review",
    stateType: "started",
    stateName: "In Review",
    match: (i) => i.stateType === "started" && /review|qa|test|verify/i.test(i.state ?? ""),
  },
];

function peekBus() {
  return globalThis[BUS_SYM] ?? null;
}

function getBus() {
  const b = (globalThis[BUS_SYM] ??= {
    issues: [],
    metas: {},
    config: { repos: {}, projects: {}, repoChoices: [], worktreeRoot: "" },
    workspaceIds: [],
    ws: "personal",
    project: "all",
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

function expandHome(rawPath, homeDir) {
  const raw = String(rawPath ?? "").trim();
  if (!raw) return "";
  const h = normPath(homeDir);
  if (raw === "~") return h;
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    if (!h) return normPath(raw);
    const base = h.replace(/\/+$/, "");
    const rest = isWindowsPath(h) ? raw.slice(2).replace(/\\/g, "/") : raw.slice(2);
    return normPath(`${base}/${rest}`);
  }
  return normPath(raw);
}

function slugifyKey(str) {
  return String(str ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function folderNameSlug(s) {
  return String(s ?? "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[-. ]+$/g, "");
}

function safeRepoSeg(s, fallback = "repo") {
  const f = folderNameSlug(s) || fallback;
  return WINDOWS_RESERVED_SEG.test(f) ? `wt-${f}` : f;
}

function shortRepoPathHash(cleanPath) {
  let h = 2166136261;
  const key = pathIdentity(cleanPath);
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 5);
}

function isValidEnvName(name) {
  return typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name.trim());
}

function parseDotenvValue(text, varName = "LINEAR_API_KEY") {
  if (typeof text !== "string" || !text || !isValidEnvName(varName)) return "";
  const cleanVar = varName.trim();
  let matched = "";
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!m || m[1] !== cleanVar) continue;
    let val = m[2].trim();
    const dq = /^"([^"]*)"/.exec(val);
    const sq = /^'([^']*)'/.exec(val);
    if (dq) val = dq[1].trim();
    else if (sq) val = sq[1].trim();
    else {
      const cm = /\s+#/.exec(val);
      if (cm) val = val.slice(0, cm.index).trim();
    }
    matched = val || "";
  }
  return matched;
}

function todayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shortDate(iso) {
  const parts = String(iso ?? "").split("-");
  if (parts.length !== 3) return String(iso ?? "");
  return `${MONTHS[Number(parts[1]) - 1] ?? parts[1]} ${Number(parts[2])}`;
}

function openExternal(rawUrl, cx = null) {
  if (checking() || typeof rawUrl !== "string") return;
  const trimmed = rawUrl.trim();
  if (!trimmed || !/^https:\/\//i.test(trimmed) || /[\u0000-\u001f\u007f]/.test(trimmed)) return;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:" || !u.hostname || u.username || u.password) return;
    const safe = u.toString();
    if (cx && typeof cx.open_url === "function") {
      cx.open_url(safe);
      return;
    }
    const plat = window()?.platform;
    const [cmd, args] =
      plat === "macos"
        ? ["open", ["--", safe]]
        : plat === "windows"
          ? ["rundll32", ["url.dll,FileProtocolHandler", safe]]
          : ["xdg-open", [safe]];
    exec(cmd, args).catch(() => {});
  } catch {
    // ignore invalid URL
  }
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function folderMatchesRepo(rawCwd, repoFolder, { allRepoFolders = [], worktreeRoot = "" } = {}) {
  const cleanCwd = normPath(rawCwd);
  const cleanRepo = normPath(repoFolder);
  if (!cleanCwd || !cleanRepo) return false;

  const cwdId = pathIdentity(cleanCwd);
  const repoId = pathIdentity(cleanRepo);
  const repoPrefix = repoId.endsWith("/") ? repoId : `${repoId}/`;
  if (cwdId === repoId || cwdId.startsWith(repoPrefix)) return true;

  const repoParts = cleanRepo.split("/").filter(Boolean);
  const repoBase = safeRepoSeg(repoParts[repoParts.length - 1] ?? "", "repo");
  const repoBaseLower = repoBase.toLowerCase();
  if (!repoBase) return false;
  const rawParent = folderNameSlug(repoParts[repoParts.length - 2] ?? "");
  const repoParent = rawParent ? safeRepoSeg(rawParent, "") : "";
  const repoParentLower = repoParent.toLowerCase();
  const repoHash = shortRepoPathHash(cleanRepo);
  const disambiguatedSlug = repoParent ? safeRepoSeg(`${repoParent}-${repoBase}`, repoBase) : "";
  const hashedParentSlug = disambiguatedSlug ? `${disambiguatedSlug}-${repoHash}` : "";
  const hashedBaseSlug = `${repoBase}-${repoHash}`;

  let hasSameBaseSibling = false;
  let hasSameParentAndBaseSibling = false;
  for (const other of allRepoFolders) {
    const oc = normPath(other);
    const oid = pathIdentity(oc);
    if (!oid || oid === repoId) continue;
    const op = oc.split("/").filter(Boolean);
    const obLower = safeRepoSeg(op[op.length - 1] ?? "", "repo").toLowerCase();
    const orawPar = folderNameSlug(op[op.length - 2] ?? "");
    const oparLower = orawPar ? safeRepoSeg(orawPar, "").toLowerCase() : "";
    if (obLower === repoBaseLower) {
      hasSameBaseSibling = true;
      if (oparLower === repoParentLower) hasSameParentAndBaseSibling = true;
    }
  }

  const candidateSlugs = [];
  if (!hasSameBaseSibling) candidateSlugs.push(repoBase);
  if (disambiguatedSlug && !hasSameParentAndBaseSibling) candidateSlugs.push(disambiguatedSlug);
  if (hashedParentSlug) candidateSlugs.push(hashedParentSlug);
  candidateSlugs.push(hashedBaseSlug);

  const cleanWtRoot = normPath(worktreeRoot);
  const wtCaseInsensitive = isWindowsPath(cleanCwd) || isWindowsPath(cleanWtRoot);
  const cwdCmp = wtCaseInsensitive ? cleanCwd.toLowerCase() : cleanCwd;
  const wtCmp = wtCaseInsensitive ? cleanWtRoot.toLowerCase() : cleanWtRoot;

  for (const rawSlug of candidateSlugs) {
    const slug = wtCaseInsensitive ? rawSlug.toLowerCase() : rawSlug;
    if (wtCmp && (cwdCmp === `${wtCmp}/${slug}` || cwdCmp.startsWith(`${wtCmp}/${slug}/`))) {
      return true;
    }
    const flags = isWindowsPath(cleanCwd) ? "i" : "";
    if (new RegExp(`/worktrees/${escapeRegex(rawSlug)}(?:/|$)`, flags).test(cleanCwd)) {
      return true;
    }
  }
  return false;
}

function extractRepoBasename(cwd, worktreeRoot = "") {
  const clean = normPath(cwd);
  if (!clean) return "";
  const cleanWtRoot = normPath(worktreeRoot);
  if (cleanWtRoot) {
    const ci = isWindowsPath(clean) || isWindowsPath(cleanWtRoot);
    const cCmp = ci ? clean.toLowerCase() : clean;
    const wCmp = ci ? cleanWtRoot.toLowerCase() : cleanWtRoot;
    if (cCmp.startsWith(`${wCmp}/`)) {
      const rest = clean.slice(cleanWtRoot.length + 1);
      return rest.split("/")[0] ?? "";
    }
  }
  const wtFlags = isWindowsPath(clean) ? "i" : "";
  const wt = new RegExp("/worktrees/([^/]+)(?:/|$)", wtFlags).exec(clean);
  if (wt) return wt[1];
  return clean.split("/").pop() ?? "";
}

function scopeForFolder(cwd, config = {}, issues = [], metas = {}, activeWs = "all") {
  const cleanCwd = normPath(cwd);
  if (!cleanCwd) return { teams: [], projects: [], label: null };

  const allRepoFolders = [
    ...Object.values(config?.repos ?? {}),
    ...Object.values(config?.projects ?? {}),
    ...(config?.repoChoices ?? []),
  ].filter(Boolean);
  const wtOpts = { allRepoFolders, worktreeRoot: config?.worktreeRoot ?? "" };

  const hasActiveWs = Boolean(activeWs && activeWs !== "all");
  const activeMeta = hasActiveWs ? (metas?.[activeWs] ?? null) : null;
  const hasPopulatedMeta = Boolean(
    activeMeta &&
      typeof activeMeta === "object" &&
      (Array.isArray(activeMeta.teams) || Array.isArray(activeMeta.projects)),
  );

  const matchedProjects = [];
  const knownProjectNames = new Set();
  const knownTeamKeys = new Set();
  const otherWorkspaceProjNamesLower = new Set();
  const otherWorkspaceTeamKeys = new Set();

  for (const i of issues) {
    if (hasActiveWs && i?.ws && i.ws !== activeWs) {
      if (i.project) otherWorkspaceProjNamesLower.add(String(i.project).trim().toLowerCase());
      if (i.team) otherWorkspaceTeamKeys.add(String(i.team).trim().toUpperCase());
      continue;
    }
    if (i?.project) knownProjectNames.add(i.project);
    if (i?.team) knownTeamKeys.add(String(i.team).trim().toUpperCase());
  }
  for (const [wsKey, m] of Object.entries(metas ?? {})) {
    if (hasActiveWs && wsKey !== activeWs) {
      for (const p of m?.projects ?? []) {
        if (p?.name) otherWorkspaceProjNamesLower.add(String(p.name).trim().toLowerCase());
        for (const tk of p?.teamKeys ?? []) {
          if (tk) otherWorkspaceTeamKeys.add(String(tk).trim().toUpperCase());
        }
      }
      for (const t of m?.teams ?? []) {
        if (t?.key) otherWorkspaceTeamKeys.add(String(t.key).trim().toUpperCase());
      }
      continue;
    }
    for (const p of m?.projects ?? []) {
      if (p?.name) knownProjectNames.add(p.name);
      for (const tk of p?.teamKeys ?? []) {
        if (tk) knownTeamKeys.add(String(tk).trim().toUpperCase());
      }
    }
    for (const t of m?.teams ?? []) {
      if (t?.key) knownTeamKeys.add(String(t.key).trim().toUpperCase());
    }
  }
  const knownProjectNamesLower = new Set([...knownProjectNames].map((n) => n.toLowerCase()));

  for (const [projKeyLower, folder] of Object.entries(config?.projects ?? {})) {
    if (folderMatchesRepo(cleanCwd, folder, wtOpts)) {
      const canonical = [...knownProjectNames].find((n) => n.toLowerCase() === projKeyLower) ?? null;
      if (hasPopulatedMeta && !canonical) continue;
      if (
        !hasPopulatedMeta &&
        hasActiveWs &&
        !knownProjectNamesLower.has(projKeyLower) &&
        otherWorkspaceProjNamesLower.has(projKeyLower)
      ) {
        continue;
      }
      const resolvedProj = canonical ?? projKeyLower;
      if (!matchedProjects.includes(resolvedProj)) matchedProjects.push(resolvedProj);
    }
  }

  const baseSlug = slugifyKey(extractRepoBasename(cleanCwd, config?.worktreeRoot ?? ""));
  if (baseSlug) {
    for (const projName of knownProjectNames) {
      if (slugifyKey(projName) === baseSlug && !matchedProjects.includes(projName)) {
        matchedProjects.push(projName);
      }
    }
  }

  const matchedTeams = [];
  for (const [team, folder] of Object.entries(config?.repos ?? {})) {
    const teamUpper = team.toUpperCase();
    if (hasPopulatedMeta && !knownTeamKeys.has(teamUpper)) continue;
    if (
      !hasPopulatedMeta &&
      hasActiveWs &&
      !knownTeamKeys.has(teamUpper) &&
      otherWorkspaceTeamKeys.has(teamUpper)
    ) {
      continue;
    }
    if (folderMatchesRepo(cleanCwd, folder, wtOpts) && !matchedTeams.includes(teamUpper)) {
      matchedTeams.push(teamUpper);
    }
  }
  const labels = [...matchedProjects];
  for (const t of matchedTeams) {
    if (!labels.some((l) => l.toUpperCase() === t)) labels.push(t);
  }
  return {
    teams: matchedTeams,
    projects: matchedProjects,
    label: labels.length ? labels.join(", ") : null,
  };
}

function ownStringProp(obj, key) {
  if (!obj || typeof obj !== "object" || !Object.hasOwn(obj, key)) return null;
  const val = obj[key];
  return typeof val === "string" && val.trim() ? val : null;
}

function resolveRepoForIssue(issue, config = {}) {
  const proj = String(issue?.project ?? "").trim();
  if (proj) {
    const explicit = ownStringProp(config?.projects, proj.toLowerCase());
    if (explicit) return normPath(explicit);
    const pSlug = slugifyKey(proj);
    if (pSlug) {
      const byChoice = (config?.repoChoices ?? []).find(
        (folder) => slugifyKey(normPath(folder).split("/").pop()) === pSlug,
      );
      if (byChoice) return normPath(byChoice);
    }
  }
  const teamRepo = ownStringProp(config?.repos, String(issue?.team ?? "").toUpperCase());
  return teamRepo ? normPath(teamRepo) : null;
}

function extractHyphenSlices(haystack) {
  const slices = new Set();
  for (const grp of String(haystack ?? "").toLowerCase().split(/[^a-z0-9-]+/)) {
    if (!grp || !grp.includes("-")) continue;
    const segs = grp.split("-");
    for (let i = 0; i + 1 < segs.length; i++) {
      const a = segs[i];
      const b = segs[i + 1];
      if (!a || !b) continue;
      slices.add(`${a}-${b}`);
      if (i + 2 < segs.length && segs[i + 2]) {
        slices.add(`${a}-${b}-${segs[i + 2]}`);
      }
    }
  }
  return slices;
}

function matchLivePanes(issues, allSpaces, allPanes, config = {}) {
  const map = new Map();
  if (!issues.length || !allPanes.length) return map;

  const tabById = new Map();
  for (const s of allSpaces) {
    for (const t of s.tabs ?? []) tabById.set(t.id, { space: s, tab: t });
  }

  const paneEntries = [];
  const globalSlices = new Set();
  const globalBranches = new Set();
  for (const p of allPanes) {
    const info = tabById.get(p.tab);
    const branch = String(p.branch || info?.space?.branch || "").trim();
    const branchLower = branch.toLowerCase();
    const candCwd = normPath(p.cwd || info?.space?.folder || "");
    const hay = `${branch} ${info?.tab?.name ?? ""} ${p.title ?? ""} ${p.name ?? ""} ${normPath(p.cwd)}`;
    const slices = extractHyphenSlices(hay);
    if (branchLower) globalBranches.add(branchLower);
    for (const sl of slices) globalSlices.add(sl);
    paneEntries.push({ p, info, branch, branchLower, candCwd, hay, haySlug: slugifyKey(hay), slices });
  }

  const matchedIssues = [];
  const wsSetByIdent = new Map();
  for (const issue of issues) {
    const id = String(issue.identifier ?? "").trim();
    if (!id) continue;
    const identKey = id.toLowerCase();
    if (!wsSetByIdent.has(identKey)) wsSetByIdent.set(identKey, new Set());
    wsSetByIdent.get(identKey).add(String(issue.ws ?? "personal"));
    const exactBranch = String(issue.branchName ?? "").trim().toLowerCase();
    const isStandardSlice = /^[a-z0-9]+-[a-z0-9]+(?:-[a-z0-9]+)?$/.test(identKey);
    if (
      (exactBranch && globalBranches.has(exactBranch)) ||
      (isStandardSlice ? globalSlices.has(identKey) : true)
    ) {
      matchedIssues.push({ issue, id, identKey, exactBranch, isStandardSlice });
    }
  }
  if (!matchedIssues.length) return map;

  const allKnownRepos = [
    ...Object.values(config?.repos ?? {}),
    ...Object.values(config?.projects ?? {}),
    ...(config?.repoChoices ?? []),
  ]
    .map((r) => normPath(r))
    .filter(Boolean);

  const wtOpts = { allRepoFolders: allKnownRepos, worktreeRoot: config?.worktreeRoot ?? "" };
  const candidateIdents = new Set(matchedIssues.map((m) => m.identKey));
  const repoByIssueId = new Map();
  const mappedReposByIdent = new Map();
  for (const issue of issues) {
    const identKey = String(issue.identifier ?? "").trim().toLowerCase();
    if (!candidateIdents.has(identKey)) continue;
    const expected = normPath(resolveRepoForIssue(issue, config) ?? "") || null;
    repoByIssueId.set(issue.id, expected);
    if (expected) {
      if (!mappedReposByIdent.has(identKey)) mappedReposByIdent.set(identKey, new Set());
      mappedReposByIdent.get(identKey).add(expected);
    }
  }

  const scoredPairs = [];
  for (const { issue, id, identKey, exactBranch, isStandardSlice } of matchedIssues) {
    const hasCrossOrgCollision = (wsSetByIdent.get(identKey)?.size ?? 0) > 1;
    const re = isStandardSlice ? null : new RegExp(`(?:^|[^a-z0-9])${escapeRegex(id)}(?:$|[^a-z0-9])`, "i");
    const expectedRepo = repoByIssueId.get(issue.id) ?? null;
    const siblingRepos = mappedReposByIdent.get(identKey) ?? null;
    const projSlug = slugifyKey(issue.project ?? "");
    const wsSlug = slugifyKey(issue.ws ?? "");

    for (const entry of paneEntries) {
      const { p, info, branchLower, candCwd, hay, haySlug, slices } = entry;
      const branchHit = Boolean(exactBranch) && branchLower === exactBranch;
      const tokenHit = isStandardSlice ? slices.has(identKey) : re.test(hay);
      if (!branchHit && !tokenHit) continue;

      if (hasCrossOrgCollision && !branchHit && exactBranch && branchLower && branchLower !== "main" && branchLower !== "master") {
        continue;
      }

      let repoBonus = 0;
      if (candCwd) {
        if (expectedRepo) {
          if (folderMatchesRepo(candCwd, expectedRepo, wtOpts)) {
            repoBonus = 16;
          } else if (allKnownRepos.some((r) => folderMatchesRepo(candCwd, r, wtOpts))) {
            if (!branchHit) continue;
            repoBonus = -12;
          }
        } else if (siblingRepos?.size) {
          if ([...siblingRepos].some((r) => folderMatchesRepo(candCwd, r, wtOpts)) && !branchHit) continue;
        }
      }

      const projBonus = projSlug && projSlug.length >= 3 && haySlug.includes(projSlug) ? 8 : 0;
      const wsBonus =
        hasCrossOrgCollision && wsSlug && wsSlug !== "personal" && new RegExp(`(?:^|-)${escapeRegex(wsSlug)}(?:$|-)`).test(haySlug)
          ? 5
          : 0;
      if (hasCrossOrgCollision && !branchHit && repoBonus <= 0 && projBonus === 0 && wsBonus === 0) {
        continue;
      }

      const status = p.status || info?.tab?.status || "idle";
      const score = (branchHit ? 20 : 10) + repoBonus + projBonus + wsBonus + (status === "working" ? 8 : 2);
      scoredPairs.push({
        issueId: issue.id,
        ws: String(issue.ws ?? "personal"),
        paneKey: p.pane || `${info?.space?.id}:${p.tab}`,
        score,
        match: {
          spaceId: info?.space?.id ?? null,
          tabId: info?.tab?.id ?? p.tab ?? null,
          paneId: p.pane ?? null,
          status,
          tabName: info?.tab?.name ?? p.name ?? "",
        },
      });
    }
  }

  scoredPairs.sort((a, b) => (b.score !== a.score ? b.score - a.score : String(a.issueId).localeCompare(String(b.issueId))));
  const topByPane = new Map();
  const tiedCrossOrgPanes = new Set();
  for (const pair of scoredPairs) {
    const prev = topByPane.get(pair.paneKey);
    if (!prev) topByPane.set(pair.paneKey, pair);
    else if (pair.score === prev.score && pair.ws !== prev.ws) tiedCrossOrgPanes.add(pair.paneKey);
  }

  const claimedPanes = new Set();
  for (const pair of scoredPairs) {
    if (map.has(pair.issueId) || claimedPanes.has(pair.paneKey) || tiedCrossOrgPanes.has(pair.paneKey)) continue;
    claimedPanes.add(pair.paneKey);
    map.set(pair.issueId, pair.match);
  }
  return map;
}

const STANDALONE_META_QUERY = `query WorkspaceMeta($teamsAfter: String, $projectsAfter: String) {
  organization { id name urlKey }
  teams(first: 50, after: $teamsAfter) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id key name
      states(first: 50) { nodes { id name type color position } }
    }
  }
  projects(first: 100, after: $projectsAfter) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name state
      teams(first: 15) { nodes { id key } }
    }
  }
}`;

const STANDALONE_TEAMS_PAGE_QUERY = `query TeamsPage($after: String!) {
  teams(first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id key name
      states(first: 50) { nodes { id name type color position } }
    }
  }
}`;

const STANDALONE_PROJECTS_PAGE_QUERY = `query ProjectsPage($after: String!) {
  projects(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name state
      teams(first: 15) { nodes { id key } }
    }
  }
}`;

const STANDALONE_QUERY = `query BoardIssues($after: String) {
  issues(first: 100, after: $after, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id identifier title url branchName priority priorityLabel updatedAt dueDate description
      project { id name }
      state { id name type color }
      team { id key name states(first: 50) { nodes { id name type color position } } }
    }
  }
}`;

function sortTeamStates(states = []) {
  return [...states]
    .filter((s) => Boolean(s && typeof s === "object"))
    .sort((a, b) => {
      const ra = STATE_TYPE_RANK[a.type] ?? 99;
      const rb = STATE_TYPE_RANK[b.type] ?? 99;
      if (ra !== rb) return ra - rb;
      return (a.position ?? 0) - (b.position ?? 0);
    })
    .map((s) => ({
      id: s.id,
      name: s.name ?? "",
      type: s.type ?? "",
      color: s.color ?? null,
      position: s.position ?? 0,
    }));
}

function normalizeProjectNodes(nodes = []) {
  const closedProjectStates = new Set(["canceled", "completed"]);
  return nodes
    .filter((p) => Boolean(p && typeof p === "object" && p.id && !closedProjectStates.has(String(p.state ?? "").toLowerCase())))
    .map((p) => {
      const teamNodes = (p.teams?.nodes ?? []).filter((t) => Boolean(t && typeof t === "object"));
      return {
        id: p.id,
        name: p.name ?? "",
        state: p.state ?? "",
        teamKeys: teamNodes.map((t) => t.key).filter(Boolean),
        teamIds: teamNodes.map((t) => t.id).filter(Boolean),
      };
    });
}

function boardGraphqlError(status, body) {
  if (status === 401 || status === 403) return "Invalid Linear API key";
  try {
    const message = JSON.parse(body)?.errors?.[0]?.message;
    if (message) return /authenticat|invalid.*token|unauthorized/i.test(message) ? "Invalid Linear API key" : message;
  } catch {
    // ignore non-JSON body
  }
  return `Linear HTTP ${status}`;
}

const STANDALONE_MUTATION = `mutation BoardUpdateIssue($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) {
    success
    issue {
      id identifier title dueDate updatedAt
      project { id name }
      state { id name type color }
      team { id key name }
    }
  }
}`;

export default class LinearBoard extends View {
  init(_props, cx) {
    this.alive = true;
    this.ws = "all";
    this.project = "all";
    this.repoScope = "all";
    this.dueOnly = false;
    this.text = "";
    this.expandedIssueId = null;
    this.standaloneIssues = [];
    this.standaloneMetas = {};
    this.standaloneConfig = { repos: {}, projects: {}, repoChoices: [] };
    this.boardKeys = new Map();
    this.standaloneWorkspaceIds = [];
    this.standaloneLoading = false;
    this.standaloneError = null;
    this.standaloneErrorsByWs = {};
    this.standaloneGen = 0;
    this.standaloneMutSeq = 0;
    this.standaloneOverrides = new Map();
    this.wasLiveBacked = false;
    this.lastBusWs = null;
    this.lastBusWorkspaceIds = [];
    this.lastBusErrorsByWs = {};
    this.movingIds = new Set();
    this.focusedInput = false;
    this.colLimit = 100;

    this.focusHandle = cx.focus_handle();
    this.searchInput = InputState.new({ placeholder: "Filter cards…" });
    this.teamId = "all";
    this.lastBusTeam = "all";
    this.showTriage = false;
    this.colScrolls = {
      triage: ScrollHandle.new(),
      backlog: ScrollHandle.new(),
      todo: ScrollHandle.new(),
      doing: ScrollHandle.new(),
      review: ScrollHandle.new(),
    };

    this.searchInput.on("focus", () => { this.focusedInput = true; });
    this.searchInput.on("blur", () => { this.focusedInput = false; });
    this.searchInput.on("change", (_e, cx) => {
      this.text = this.searchInput.value();
      cx.notify();
    });

    if (checking()) return;

    const bus = getBus();
    const hasLivePanel = Boolean(bus.actions);
    this.wasLiveBacked = hasLivePanel;
    const initialBusWs = bus.ws && bus.ws !== "all" ? bus.ws : null;
    this.ws = hasLivePanel ? (initialBusWs ?? "all") : (readPrefsWs() ?? "all");
    this.lastBusWs = hasLivePanel ? initialBusWs : null;
    this.teamId = this.lastBusTeam = hasLivePanel ? bus.teamId ?? "all" : "all";
    this.lastBusWorkspaceIds = hasLivePanel && Array.isArray(bus.workspaceIds) ? [...bus.workspaceIds] : [];
    this.lastBusErrorsByWs =
      hasLivePanel && bus.errorsByWs && typeof bus.errorsByWs === "object" ? { ...bus.errorsByWs } : {};
    this.repoScope = hasLivePanel ? (bus.repoScope || "all") : "all";
    this.listener = () => {
      if (!this.alive) return;
      const nowLive = Boolean(bus.actions);
      const nextBusWs = bus.ws && bus.ws !== "all" ? bus.ws : null;
      const nextBusTeam = bus.teamId ?? "all";
      if (nowLive && (!this.wasLiveBacked || nextBusWs !== this.lastBusWs || nextBusTeam !== this.lastBusTeam)) {
        this.teamId = this.lastBusTeam = nextBusTeam;
        this.repoScope = bus.repoScope ?? "all";
        this.resetBoardScope();
      }
      if (!this.wasLiveBacked && nowLive) {
        // Live panel just took over: invalidate any in-flight standalone fetch and adopt bus.ws.
        this.standaloneGen++;
        this.standaloneLoading = false;
        this.standaloneError = null;
        this.standaloneErrorsByWs = {};
        this.standaloneWorkspaceIds = [];
        this.wasLiveBacked = true;
        this.lastBusWs = nextBusWs;
        this.lastBusWorkspaceIds = Array.isArray(bus.workspaceIds) ? [...bus.workspaceIds] : [];
        this.lastBusErrorsByWs =
          bus.errorsByWs && typeof bus.errorsByWs === "object" ? { ...bus.errorsByWs } : {};
        if (nextBusWs && this.ws !== nextBusWs) {
          this.ws = nextBusWs;
          this.project = "all";
          this.colLimit = 100;
          this.expandedIssueId = null;
          this.resetColScrolls();
        }
        cx.notify();
        return;
      }
      if (this.wasLiveBacked && !nowLive) {
        // Live panel just closed: adopt the latest bus snapshot and unconditionally start a fresh standalone fetch
        // (`++this.standaloneGen` supersedes any earlier pre-panel fetch still in flight!).
        this.standaloneIssues = Array.isArray(bus.issues) ? [...bus.issues] : [];
        this.standaloneMetas = bus.metas ? { ...bus.metas } : {};
        this.standaloneConfig = bus.config ? { ...bus.config } : this.standaloneConfig;
        this.standaloneError = null;
        const busErrs =
          bus.errorsByWs && typeof bus.errorsByWs === "object" ? bus.errorsByWs : this.lastBusErrorsByWs;
        this.standaloneErrorsByWs = busErrs && typeof busErrs === "object" ? { ...busErrs } : {};
        const busWsIds =
          Array.isArray(bus.workspaceIds) && bus.workspaceIds.length
            ? bus.workspaceIds
            : this.lastBusWorkspaceIds;
        this.standaloneWorkspaceIds = Array.isArray(busWsIds) ? [...busWsIds] : [];
        this.boardKeys.clear();
        this.wasLiveBacked = false;
        this.lastBusWs = null;
        if (nextBusWs && this.ws !== nextBusWs) {
          this.ws = nextBusWs;
          this.project = "all";
          this.colLimit = 100;
          this.expandedIssueId = null;
          this.resetColScrolls();
        }
        this.fetchStandalone(cx);
        cx.notify();
        return;
      }
      this.wasLiveBacked = nowLive;
      if (nowLive) {
        if (Array.isArray(bus.workspaceIds)) this.lastBusWorkspaceIds = [...bus.workspaceIds];
        if (bus.errorsByWs && typeof bus.errorsByWs === "object") {
          this.lastBusErrorsByWs = { ...bus.errorsByWs };
        }
      }
      if (nowLive && nextBusWs && nextBusWs !== this.lastBusWs) {
        this.lastBusWs = nextBusWs;
        if (this.ws !== nextBusWs) {
          this.ws = nextBusWs;
          this.project = "all";
          this.colLimit = 100;
          this.expandedIssueId = null;
          this.resetColScrolls();
        }
      }
      cx.notify();
    };
    bus.listeners.add(this.listener);

    if (hasLivePanel) {
      this.standaloneIssues = Array.isArray(bus.issues) ? [...bus.issues] : [];
      this.standaloneMetas = bus.metas ? { ...bus.metas } : {};
      this.standaloneConfig = bus.config ? { ...bus.config } : this.standaloneConfig;
    } else {
      if (Array.isArray(bus.workspaceIds) && bus.workspaceIds.length) {
        this.standaloneWorkspaceIds = [...bus.workspaceIds];
      }
      if (bus.errorsByWs && typeof bus.errorsByWs === "object") {
        this.standaloneErrorsByWs = { ...bus.errorsByWs };
      }
      if (Array.isArray(bus.issues) && bus.issues.length) {
        this.standaloneIssues = bus.issues;
        this.standaloneMetas = bus.metas ?? {};
        this.standaloneConfig = bus.config ?? this.standaloneConfig;
      } else {
        try {
          const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CACHE_KEY) : null;
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed?.issues)) {
              this.standaloneIssues = parsed.issues.filter(
                (i) => Boolean(i && typeof i === "object" && typeof i.id === "string" && i.id.trim()),
              );
            }
            if (parsed?.metas && typeof parsed.metas === "object" && !Array.isArray(parsed.metas)) {
              this.standaloneMetas = parsed.metas;
            }
          }
        } catch {
          // ignore cache error
        }
      }
      this.fetchStandalone(cx);
    }
  }

  resetColScrolls() {
    for (const h of Object.values(this.colScrolls ?? {})) {
      try {
        h?.scroll_to_item?.(0);
      } catch {}
    }
  }

  resetBoardScope() {
    this.project = "all";
    this.colLimit = 100;
    this.expandedIssueId = null;
    this.showTriage = false;
    this.resetColScrolls();
  }

  switchWorkspace(wk, cx) {
    if (!wk || wk === "all") return;
    this.ws = wk;
    this.teamId = "all";
    this.standaloneError = null;
    this.resetBoardScope();
    const bus = peekBus();
    if (bus?.owner || bus?.actions) {
      bus.actions?.setWorkspace?.(wk);
      this.teamId = this.lastBusTeam = bus.teamId ?? "all";
      const syncedWs = bus.ws && bus.ws !== "all" ? bus.ws : null;
      if (syncedWs && syncedWs !== this.ws) {
        this.ws = syncedWs;
        this.lastBusWs = syncedWs;
      }
    } else {
      savePrefsWs(wk);
    }
    cx?.notify?.();
  }

  close() {
    this.alive = false;
    const bus = getBus();
    if (this.listener) bus.listeners.delete(this.listener);
    this.searchInput?.release();
    for (const h of Object.values(this.colScrolls)) h?.release();
    this.focusHandle?.release();
  }

  async resolveStandaloneCredentials() {
    const win = window()?.platform === "windows";
    const readEnvName = async (name) => {
      if (!isValidEnvName(name)) return "";
      if (win) {
        const psArgs = [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `$v = (Get-Item -LiteralPath 'Env:${name.trim()}' -ErrorAction SilentlyContinue).Value; if ($v) { Write-Host -NoNewline $v }`,
        ];
        for (const shell of ["pwsh", "powershell"]) {
          const res = await exec(shell, psArgs, { timeout: 6_000 }).catch(() => null);
          if (res?.code === 0 && res.stdout.trim()) return res.stdout.trim();
          if (res?.code === 0) return "";
        }
        return "";
      }
      const res = await exec(
        "sh",
        [
          "-c",
          'v=$(printenv "$1" 2>/dev/null || true); if [ -n "$v" ]; then printf %s "$v"; fi',
          "--",
          name.trim(),
        ],
        { timeout: 6_000 },
      ).catch(() => null);
      return res?.code === 0 ? res.stdout.trim() : "";
    };

    const h = home() ?? "";
    const cfgText = await readTextFile(`${appHome()}/linear.json`).catch(() => null);
    let raw = {};
    if (cfgText && cfgText.trim()) {
      try {
        raw = JSON.parse(cfgText) ?? {};
      } catch {
        throw new Error("linear.json is not valid JSON");
      }
    }

    const repos = {};
    const extraRepoArrayChoices = [];
    for (const [team, folder] of Object.entries(raw?.repos ?? {})) {
      const k = team.trim().toUpperCase();
      if (!k || RESERVED_OBJ_KEYS.has(k.toLowerCase())) continue;
      if (typeof folder === "string" && folder.trim()) {
        repos[k] = expandHome(folder, h);
      } else if (Array.isArray(folder)) {
        const paths = folder.filter((f) => typeof f === "string" && f.trim()).map((f) => expandHome(f, h));
        if (paths.length) {
          repos[k] = paths[0];
          extraRepoArrayChoices.push(...paths);
        }
      }
    }
    const projects = {};
    for (const [proj, folder] of Object.entries(raw?.projects ?? {})) {
      const k = proj.trim().toLowerCase();
      if (!k || RESERVED_OBJ_KEYS.has(k)) continue;
      if (typeof folder === "string" && folder.trim()) projects[k] = expandHome(folder, h);
    }
    const repoChoices = [];
    const seenChoiceIds = new Set();
    const pushChoice = (candidate) => {
      const clean = normPath(candidate);
      const id = pathIdentity(clean);
      if (clean && id && !seenChoiceIds.has(id)) {
        seenChoiceIds.add(id);
        repoChoices.push(clean);
      }
    };
    for (const f of Array.isArray(raw?.repoChoices) ? raw.repoChoices : []) {
      if (typeof f === "string" && f.trim()) {
        pushChoice(expandHome(f, h));
      }
    }
    for (const mapped of [...Object.values(repos), ...extraRepoArrayChoices, ...Object.values(projects)]) {
      pushChoice(mapped);
    }

    const keys = {};
    const labels = {};
    for (const [wsId, spec] of Object.entries(raw?.workspaces ?? {})) {
      if (!spec || typeof spec !== "object") continue;
      const id = wsId.trim().toLowerCase();
      if (!id || RESERVED_OBJ_KEYS.has(id)) continue;
      const envVar = typeof spec.envVar === "string" ? spec.envVar.trim() : "";
      if (envVar && !isValidEnvName(envVar)) {
        throw new Error(`Invalid envVar name in linear.json: ${envVar}`);
      }
      let k = typeof spec.apiKey === "string" ? spec.apiKey.trim() : "";
      if (!k && typeof spec.dotenv === "string" && spec.dotenv.trim()) {
        const dp = expandHome(spec.dotenv, h);
        const envText = await readTextFile(dp).catch(() => null);
        k = parseDotenvValue(envText, envVar || "LINEAR_API_KEY");
      }
      if (!k && envVar) k = await readEnvName(envVar);
      if (k && !Object.values(keys).includes(k)) {
        keys[id] = k;
        labels[id] = typeof spec.label === "string" && spec.label.trim() ? spec.label.trim() : null;
      }
    }

    if (!Object.keys(keys).length) {
      const fallback =
        (typeof raw?.apiKey === "string" && raw.apiKey.trim() ? raw.apiKey.trim() : "") ||
        (await readEnvName("LINEAR_API_KEY"));
      if (fallback) {
        keys.personal = fallback;
        labels.personal = null;
      }
    }

    return { keys, labels, config: { repos, projects, repoChoices } };
  }

  reconcileStandalone(fetchedIssues, fetchStartSeq, nowTs = Date.now()) {
    for (const [id, ov] of this.standaloneOverrides.entries()) {
      if (!ov) {
        this.standaloneOverrides.delete(id);
        continue;
      }
      if (fetchStartSeq >= (ov.seq || 0) && !(ov.until > nowTs)) {
        this.standaloneOverrides.delete(id);
      }
    }
    if (this.standaloneOverrides.size === 0) return fetchedIssues;

    const out = [];
    for (const item of fetchedIssues) {
      const ov = this.standaloneOverrides.get(item.id);
      if (!ov) {
        out.push(item);
        continue;
      }
      if (ov.closed) continue;
      if (ov.patch) {
        const refreshPredates = fetchStartSeq < (ov.seq || 0);
        const serverTs = Date.parse(item.updatedAt ?? "");
        const localTs = Date.parse(ov.patch.updatedAt ?? "");
        if (!refreshPredates && Number.isFinite(serverTs) && Number.isFinite(localTs) && serverTs > localTs) {
          this.standaloneOverrides.delete(item.id);
          out.push(item);
        } else {
          out.push({ ...item, ...ov.patch });
        }
        continue;
      }
      out.push(item);
    }
    return out;
  }

  fetchStandalone(cx) {
    if (checking()) return;
    const gen = ++this.standaloneGen;
    const fetchStartSeq = this.standaloneMutSeq;
    this.standaloneLoading = true;
    this.standaloneError = null;
    cx.spawn(async (cx) => {
      try {
        const { keys, labels, config } = await this.resolveStandaloneCredentials();
        if (!this.alive || gen !== this.standaloneGen || Boolean(peekBus()?.actions)) return;

        const entries = Object.entries(keys);
        if (!entries.length) {
          this.boardKeys.clear();
          this.standaloneWorkspaceIds = [];
          this.standaloneConfig = config;
          this.standaloneMetas = {};
          this.standaloneIssues = [];
          this.standaloneErrorsByWs = {};
          throw new Error("Open the Linear panel or set LINEAR_API_KEY");
        }

        const configuredWsSet = new Set(entries.map(([k]) => k));
        const prunedPrevMetas = {};
        for (const [k, m] of Object.entries(this.standaloneMetas ?? {})) {
          if (configuredWsSet.has(k)) prunedPrevMetas[k] = m;
        }
        this.standaloneMetas = prunedPrevMetas;
        this.standaloneIssues = (this.standaloneIssues ?? []).filter((i) => configuredWsSet.has(i.ws));

        const settled = await Promise.allSettled(
          entries.map(async ([wsKey, apiKey]) => {
            let aborted = false;
            const parseResponse = ({ ok, status, body }) => {
              if (!ok) throw new Error(boardGraphqlError(status, body));
              let j;
              try {
                j = JSON.parse(body);
              } catch {
                throw new Error("Invalid JSON response from Linear");
              }
              const gqlErr = j?.errors?.[0]?.message;
              if (gqlErr) {
                throw new Error(
                  /authenticat|invalid.*token|unauthorized/i.test(gqlErr) ? "Invalid Linear API key" : gqlErr,
                );
              }
              return j;
            };

            const metaLoader = (async () => {
              try {
                const firstMeta = parseResponse(
                  await fetchBoardGraphql(
                    apiKey,
                    STANDALONE_META_QUERY,
                    { teamsAfter: null, projectsAfter: null },
                    cx,
                  ),
                );
                const extraTeams = [];
                let tCursor = firstMeta?.data?.teams?.pageInfo?.hasNextPage
                  ? firstMeta.data.teams.pageInfo.endCursor
                  : null;
                for (let i = 0; i < 10 && tCursor && !aborted; i++) {
                  const tj = parseResponse(
                    await fetchBoardGraphql(apiKey, STANDALONE_TEAMS_PAGE_QUERY, { after: tCursor }, cx),
                  );
                  extraTeams.push(...(tj?.data?.teams?.nodes ?? []));
                  tCursor = tj?.data?.teams?.pageInfo?.hasNextPage ? tj.data.teams.pageInfo.endCursor : null;
                }
                const extraProjects = [];
                let pCursor = firstMeta?.data?.projects?.pageInfo?.hasNextPage
                  ? firstMeta.data.projects.pageInfo.endCursor
                  : null;
                for (let i = 0; i < 10 && pCursor && !aborted; i++) {
                  const pj = parseResponse(
                    await fetchBoardGraphql(apiKey, STANDALONE_PROJECTS_PAGE_QUERY, { after: pCursor }, cx),
                  );
                  extraProjects.push(...(pj?.data?.projects?.nodes ?? []));
                  pCursor = pj?.data?.projects?.pageInfo?.hasNextPage ? pj.data.projects.pageInfo.endCursor : null;
                }
                const teamsMap = new Map();
                for (const t of [...(firstMeta?.data?.teams?.nodes ?? []), ...extraTeams]) {
                  if (!t || typeof t !== "object" || !t.id) continue;
                  teamsMap.set(t.id, {
                    id: t.id,
                    key: t.key ?? "",
                    name: t.name ?? t.key ?? "",
                    states: sortTeamStates(t.states?.nodes ?? []),
                  });
                }
                const projById = new Map();
                for (const normP of normalizeProjectNodes([
                  ...(firstMeta?.data?.projects?.nodes ?? []),
                  ...extraProjects,
                ])) {
                  if (normP?.id) projById.set(normP.id, normP);
                }
                const projects = [...projById.values()].sort((a, b) => a.name.localeCompare(b.name));
                return {
                  orgName: firstMeta?.data?.organization?.name ?? "",
                  orgSlug: firstMeta?.data?.organization?.urlKey ?? "",
                  teamsMap,
                  projects,
                };
              } catch (err) {
                aborted = true;
                throw err;
              }
            })();

            const issuesLoader = (async () => {
              try {
                const byId = new Map();
                const fallbackTeams = new Map();
                let after = null;
                let truncated = false;
                for (let page = 0; page < 10 && !aborted; page++) {
                  const j = parseResponse(
                    await fetchBoardGraphql(apiKey, STANDALONE_QUERY, { after }, cx),
                  );
                  for (const n of j.data?.issues?.nodes ?? []) {
                    if (!n || typeof n !== "object" || !n.id) continue;
                    const rawStates = sortTeamStates(n.team?.states?.nodes ?? []);
                    if (n.team?.id && !fallbackTeams.has(n.team.id)) {
                      fallbackTeams.set(n.team.id, {
                        id: n.team.id,
                        key: n.team.key ?? "",
                        name: n.team.name ?? n.team.key ?? "",
                        states: rawStates,
                      });
                    }
                    const prev = byId.get(n.id);
                    const nextUpd = n.updatedAt ?? "";
                    if (!prev || String(nextUpd) >= String(prev.updatedAt ?? "")) {
                      byId.set(n.id, {
                        id: n.id,
                        ws: wsKey,
                        identifier: n.identifier ?? "",
                        title: n.title ?? "",
                        url: n.url ?? "",
                        branchName: n.branchName ?? null,
                        priority: n.priority ?? 0,
                        updatedAt: nextUpd,
                        dueDate: n.dueDate ?? null,
                        reminderAt: null,
                        description: n.description ?? null,
                        projectId: n.project?.id ?? null,
                        project: n.project?.name ?? null,
                        stateId: n.state?.id ?? null,
                        state: n.state?.name ?? "",
                        stateType: n.state?.type ?? "",
                        stateColor: n.state?.color ?? null,
                        teamId: n.team?.id ?? null,
                        team: n.team?.key ?? "",
                        inlineStates: rawStates,
                      });
                    }
                  }
                  const info = j.data?.issues?.pageInfo;
                  after = info?.hasNextPage && info.endCursor ? info.endCursor : null;
                  if (!after) {
                    if (info?.hasNextPage) truncated = true;
                    break;
                  }
                  if (page + 1 === 10) truncated = true;
                }
                return { issues: [...byId.values()], fallbackTeams, truncated };
              } catch (err) {
                aborted = true;
                throw err;
              }
            })();

            const [metaInfo, issueInfo] = await Promise.all([metaLoader, issuesLoader]);
            for (const [tid, t] of issueInfo.fallbackTeams.entries()) {
              if (!metaInfo.teamsMap.has(tid)) metaInfo.teamsMap.set(tid, t);
            }
            return {
              wsKey,
              meta: {
                ws: wsKey,
                label: labels[wsKey] || metaInfo.orgName || (wsKey === "personal" ? "Personal" : wsKey),
                orgName: metaInfo.orgName,
                orgSlug: metaInfo.orgSlug,
                teams: [...metaInfo.teamsMap.values()],
                projects: metaInfo.projects,
                issuesTruncated: issueInfo.truncated,
              },
              issues: issueInfo.issues,
            };
          }),
        );

        if (!this.alive || gen !== this.standaloneGen || Boolean(peekBus()?.actions)) return;

        // Commit credentials, config, and active workspace atomically for the winning generation only.
        this.standaloneConfig = config;
        this.boardKeys.clear();
        for (const [k, v] of entries) this.boardKeys.set(k, v);
        this.standaloneWorkspaceIds = [];
        if (!this.ws || this.ws === "all" || !this.boardKeys.has(this.ws)) {
          this.ws = entries[0][0];
          this.project = "all";
          this.colLimit = 100;
          this.expandedIssueId = null;
          this.resetColScrolls();
          savePrefsWs(this.ws);
        }

        const nextMetas = {};
        const rawMerged = [];
        const fulfilledWs = new Set();
        const nextErrorsByWs = {};
        for (let idx = 0; idx < settled.length; idx++) {
          const item = settled[idx];
          const wsId = entries[idx][0];
          if (item.status === "fulfilled") {
            fulfilledWs.add(item.value.wsKey);
            nextMetas[item.value.wsKey] = item.value.meta;
            rawMerged.push(...item.value.issues);
          } else {
            const dispLabel = labels[wsId] || (wsId === "personal" ? "Personal" : wsId);
            nextErrorsByWs[wsId] = `${dispLabel}: ${String(item.reason?.message ?? item.reason ?? "Failed")}`;
          }
        }
        this.standaloneErrorsByWs = nextErrorsByWs;
        this.standaloneError = null;
        if (!fulfilledWs.size) {
          return;
        }
        for (const [wsId] of entries) {
          if (!fulfilledWs.has(wsId) && this.standaloneMetas[wsId]) {
            nextMetas[wsId] = this.standaloneMetas[wsId];
            for (const prev of this.standaloneIssues) {
              if (prev.ws === wsId) rawMerged.push(prev);
            }
          }
        }

        const merged = this.reconcileStandalone(rawMerged, fetchStartSeq, Date.now());
        this.standaloneMetas = nextMetas;
        this.standaloneIssues = merged;
        const today = todayIso();
        const dueUrgent = merged.filter((i) => Boolean(i.dueDate) && i.dueDate <= today).length;
        if (!Boolean(peekBus()?.actions) && (shared("linear.dueToday") ?? 0) !== dueUrgent) {
          setShared("linear.dueToday", dueUrgent);
        }
      } catch (e) {
        if (this.alive && gen === this.standaloneGen && !Boolean(peekBus()?.actions)) {
          this.standaloneError = String(e.message ?? e);
        }
      } finally {
        if (this.alive && gen === this.standaloneGen) {
          this.standaloneLoading = false;
          cx.notify();
        } else if (this.alive) {
          cx.notify();
        }
      }
    });
  }

  nextStateFor(issue, metas) {
    const teamMeta = metas?.[issue.ws]?.teams?.find((t) => t.id === issue.teamId || t.key === issue.team);
    const states = teamMeta?.states ?? issue.inlineStates ?? [];
    if (!states.length) return null;
    if (issue.stateType === "triage" || issue.stateType === "backlog") {
      return states.find((s) => s.type === "unstarted") ?? null;
    }
    if (issue.stateType === "unstarted") {
      return states.find((s) => s.type === "started") ?? null;
    }
    if (issue.stateType === "started") {
      return states.find((s) => s.type === "completed") ?? null;
    }
    return null;
  }

  advanceIssue(issue, nextState, cx) {
    if (checking() || this.movingIds.has(issue.id)) return;
    const bus = getBus();
    if (bus.actions?.mutateState) {
      bus.actions.mutateState(issue, nextState.id);
      return;
    }
    const targetId = issue.id;
    const targetWs = issue.ws || (this.ws && this.ws !== "all" ? this.ws : null);
    this.movingIds.add(targetId);
    cx.spawn(async (cx) => {
      try {
        if (!this.boardKeys.size) {
          const { keys } = await this.resolveStandaloneCredentials();
          for (const [k, v] of Object.entries(keys)) this.boardKeys.set(k, v);
        }
        const apiKey = this.boardKeys.get(targetWs) ?? (targetWs ? null : [...this.boardKeys.values()][0]);
        if (!apiKey) throw new Error(`Missing Linear API key for workspace '${targetWs || "default"}'`);
        const { ok, status, body } = await fetchBoardGraphql(
          apiKey,
          STANDALONE_MUTATION,
          {
            id: targetId,
            input: { stateId: nextState.id },
          },
          cx,
        );
        if (!ok) throw new Error(`Linear HTTP ${status}`);
        const j = JSON.parse(body);
        const gqlErr = j?.errors?.[0]?.message;
        if (gqlErr) throw new Error(gqlErr);
        const upd = j?.data?.issueUpdate?.issue;
        if (!j?.data?.issueUpdate?.success || !upd) throw new Error("Linear rejected state update");

        const closed = upd.state?.type === "completed" || upd.state?.type === "canceled";
        const seq = ++this.standaloneMutSeq;
        const patchFields = {
          stateId: upd.state?.id ?? nextState.id,
          state: upd.state?.name ?? nextState.name,
          stateType: upd.state?.type ?? nextState.type,
          stateColor: upd.state?.color ?? issue.stateColor,
          updatedAt: upd.updatedAt ?? new Date().toISOString(),
        };
        this.standaloneOverrides.set(
          targetId,
          closed
            ? { seq, until: Date.now() + 25_000, closed: true }
            : { seq, until: Date.now() + 15_000, closed: false, patch: patchFields },
        );
        this.standaloneIssues = closed
          ? this.standaloneIssues.filter((x) => x.id !== targetId)
          : this.standaloneIssues.map((x) => (x.id === targetId ? { ...x, ...patchFields } : x));
        if (!Boolean(peekBus()?.actions)) {
          const today = todayIso();
          setShared(
            "linear.dueToday",
            this.standaloneIssues.filter((i) => Boolean(i.dueDate) && i.dueDate <= today).length,
          );
        }
        notify({
          title: "State updated",
          body: `${issue.identifier} -> ${upd.state?.name ?? nextState.name}`,
          level: "success",
          timeout: 3000,
        });
      } catch (e) {
        const msg = String(e.message ?? e);
        if (targetWs) {
          this.standaloneErrorsByWs = { ...this.standaloneErrorsByWs, [targetWs]: msg };
        } else {
          this.standaloneError = msg;
        }
      } finally {
        this.movingIds.delete(targetId);
        if (this.alive) cx.notify();
      }
    });
    cx.notify();
  }

  launchAgent(issue) {
    if (checking()) return;
    const bus = getBus();
    if (bus.actions?.startAgent) {
      closeOverlay(props()?.overlay);
      bus.actions.startAgent(issue);
      return;
    }
    const space = spaces().find((s) => s.active);
    const f = focused();
    const fallbackCwd = normPath(f?.cwd || space?.folder || home());
    const liveCfg = {
      ...this.standaloneConfig,
      worktreeRoot: typeof settings === "function" ? normPath(settings()?.worktrees?.directory ?? "") : "",
    };
    const mapped = resolveRepoForIssue(issue, liveCfg);
    const cwd = mapped || fallbackCwd;
    const on = mapped ? null : (space?.machine ?? null);
    const repos = [{ cwd, on }];
    for (const choice of liveCfg.repoChoices ?? []) {
      const clean = normPath(choice);
      const cid = pathIdentity(clean);
      if (clean && !repos.some((r) => pathIdentity(r.cwd) === cid && !r.on)) {
        repos.push({ cwd: clean, on: null });
      }
    }
    closeOverlay(props()?.overlay);
    openOverlay({
      mod: "linear-agent",
      kind: "dialog",
      width: 480,
      height: 660,
      props: { issue, cwd, on, terminalId: f?.shown || f?.terminal || null, repos },
    });
  }

  inspectCard(issue, cx) {
    if (checking()) return;
    const bus = getBus();
    if (bus.actions?.inspectIssue) {
      bus.actions.inspectIssue(issue);
      closeOverlay(props()?.overlay);
      return;
    }
    this.expandedIssueId = this.expandedIssueId === issue.id ? null : issue.id;
    cx.notify();
  }

  renderCard(issue, metas, liveMatch, today, p) {
    const nextState = this.nextStateFor(issue, metas);
    const prioColor = p.priorityColor(issue.priority, p.bg);
    const isOverdue = issue.dueDate && issue.dueDate < today;
    const isToday = issue.dueDate && issue.dueDate === today;
    const dueBase = isOverdue ? p.danger : isToday ? p.warning : p.accent;
    const dueBg = p.tintBg(dueBase);
    const dueInk = p.tintInk(dueBase);
    const hasFutureReminder = Boolean(issue.reminderAt && Date.parse(issue.reminderAt) > Date.now());

    return v_flex()
      .id(`bcard-${issue.id}`)
      .flex_none()
      .p(9)
      .gap(6)
      .rounded(7)
      .border_1()
      .border_color(p.border)
      .bg(p.bg)
      .hover((s) => s.bg(p.hover))
      .cursor_pointer()
      .on_click((_e, cx) => this.inspectCard(issue, cx))
      .child(
        h_flex()
          .gap(5)
          .items_center()
          .when(issue.priority > 0, (el) => el.child(icon(prioIcon(issue.priority), 11.5, prioColor)))
          .child(div().text_size(11).font_semibold().text_color(p.accent).child(issue.identifier))
          .when(Boolean(issue.dueDate), (el) =>
            el.child(
              h_flex()
                .h(18)
                .px(5)
                .gap(3)
                .items_center()
                .rounded(4)
                .border_1()
                .border_color(p.border)
                .bg(dueBg)
                .text_size(9.5)
                .text_color(dueInk)
                .child(icon(hasFutureReminder ? "bell" : "calendar", 9.5, dueInk))
                .child(isToday ? "Today" : shortDate(issue.dueDate)),
            ),
          )
          .when(Boolean(liveMatch), (el) => {
            const st = liveMatch.status;
            const liveBase =
              st === "working"
                ? p.warning
                : st === "blocked"
                  ? p.danger
                  : st === "done"
                    ? p.success
                    : p.accent;
            const liveLabel =
              st === "working"
                ? "Working"
                : st === "blocked"
                  ? "Blocked"
                  : st === "done"
                    ? "Done"
                    : "Tab";
            const liveBg = p.tintBg(liveBase);
            const liveInk = p.tintInk(liveBase);
            return el.child(
              h_flex()
                .id(`blive-${issue.id}`)
                .h(18)
                .px(5)
                .gap(3)
                .items_center()
                .rounded(4)
                .border_1()
                .border_color(p.border)
                .bg(liveBg)
                .text_size(9.5)
                .text_color(liveInk)
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  if (checking()) return;
                  if (liveMatch.spaceId) run("space.select", { id: liveMatch.spaceId });
                  if (liveMatch.tabId) run("tab.select", { id: liveMatch.tabId });
                  if (liveMatch.paneId) run("pane.focus", { pane: liveMatch.paneId });
                  closeOverlay(props()?.overlay);
                })
                .when(st === "working", (sp) => sp.child(icon("spinner", 9, liveInk).spin(900)))
                .when(st !== "working", (sp) => sp.child(icon("terminal", 9.5, liveInk)))
                .child(liveLabel),
            );
          })
          .child(div().flex_1())
          .child(
            div()
              .id(`bext-${issue.id}`)
              .size(20)
              .flex()
              .items_center()
              .justify_center()
              .rounded(4)
              .hover((s) => s.bg(p.raised))
              .tooltip("Open in Linear browser")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => {
                cx.stop_propagation();
                openExternal(issue.url, cx);
              })
              .child(icon("external", 10.5, p.muted)),
          ),
      )
      .child(div().w_full().min_w(0).text_size(12).text_color(p.fg).child(issue.title))
      .when(this.expandedIssueId === issue.id && Boolean(issue.description), (el) =>
        el.child(
          div()
            .w_full()
            .min_w(0)
            .p(6)
            .rounded(5)
            .bg(p.raised)
            .text_size(10.5)
            .text_color(p.muted)
            .child(String(issue.description).slice(0, 280)),
        ),
      )
      .child(
        h_flex()
          .gap(5)
          .items_center()
          .text_size(10)
          .text_color(p.dim)
          .child(
            h_flex()
              .flex_1()
              .min_w(0)
              .gap(3.5)
              .items_center()
              .child(icon("folder", 10, p.dim))
              .child(div().flex_1().min_w(0).truncate().child(issue.project || issue.team)),
          )
          .when(Boolean(nextState), (el) =>
            el.child(
              h_flex()
                .id(`bnext-${issue.id}`)
                .h(20)
                .px(6)
                .gap(3.5)
                .flex_none()
                .items_center()
                .rounded(5)
                .border_1()
                .border_color(p.border)
                .text_color(p.muted)
                .hover((s) => s.bg(p.raised).text_color(p.fg))
                .tooltip(`Move to ${nextState.name}`)
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.advanceIssue(issue, nextState, cx);
                })
                .child(
                  this.movingIds.has(issue.id)
                    ? icon("refresh", 10, p.warning).spin(900)
                    : icon("arrow-right", 10, p.muted),
                )
                .child(nextState.type === "completed" ? "Done" : nextState.name),
            ),
          )
          .child(
            h_flex()
              .id(`bagent-${issue.id}`)
              .h(20)
              .px(6)
              .gap(3.5)
              .flex_none()
              .items_center()
              .rounded(5)
              .border_1()
              .border_color(p.border)
              .text_color(p.muted)
              .hover((s) => s.bg(p.raised).text_color(p.fg))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.launchAgent(issue);
              })
              .child(icon("bot", 10, p.muted))
              .child("Agent"),
          ),
      );
  }

  render() {
    const p = themmeyPalette(theme());
    const bus = peekBus();
    const hasLivePanel = Boolean(bus?.actions);
    const sourceIssues = hasLivePanel ? (bus.issues ?? []) : this.standaloneIssues;
    const metas = hasLivePanel ? (bus.metas ?? {}) : this.standaloneMetas;
    const wtRoot = typeof settings === "function" ? normPath(settings()?.worktrees?.directory ?? "") : "";
    const config = {
      ...(hasLivePanel ? (bus.config ?? {}) : this.standaloneConfig),
      worktreeRoot: wtRoot,
    };
    const rawWsKeys = hasLivePanel
      ? (bus.workspaceIds ?? [])
      : this.boardKeys.size > 0
        ? [...this.boardKeys.keys()]
        : [...new Set([...(this.standaloneWorkspaceIds ?? []), ...Object.keys(this.standaloneErrorsByWs ?? {})])];
    const availableWsSet = new Set([
      ...rawWsKeys,
      ...sourceIssues.map((i) => i.ws).filter(Boolean),
    ]);
    const wsKeys = [...new Set([...availableWsSet, ...Object.keys(metas ?? {})])].filter((k) => k !== "all");
    const effectiveWs =
      this.ws && this.ws !== "all" && wsKeys.includes(this.ws) ? this.ws : (wsKeys[0] ?? null);
    const wsLabelFor = (wk) => metas?.[wk]?.label ?? (wk === "personal" ? "Personal" : wk);
    const wsLabel = effectiveWs ? wsLabelFor(effectiveWs) : "";
    const wsTruncated = Boolean(effectiveWs && metas?.[effectiveWs]?.issuesTruncated);

    const allSpaces = spaces();
    const allPanes = panes();
    const activeSpace = allSpaces.find((s) => s.active);
    const cwd = focused()?.cwd || activeSpace?.folder || "";
    const spaceScope = scopeForFolder(cwd, config, sourceIssues, metas, effectiveWs ?? "all");
    const hasSpaceMatch = Boolean(spaceScope.label);
    const effectiveRepoScope = this.repoScope === "space" && hasSpaceMatch ? "space" : "all";
    const projScopeSet =
      effectiveRepoScope === "space" && spaceScope.projects.length
        ? new Set(spaceScope.projects.map((pr) => pr.toLowerCase()))
        : null;
    const teamScopeSet =
      effectiveRepoScope === "space" && spaceScope.teams.length
        ? new Set(spaceScope.teams.map((tm) => tm.toUpperCase()))
        : null;
    const today = todayIso();
    const needle = this.text.trim().toLowerCase();
    const busy = Boolean((hasLivePanel && bus?.loading) || this.standaloneLoading);

    const teams = metas?.[effectiveWs]?.teams ?? [];
    const team = teams.find((team) => team.id === this.teamId);
    const teamChoices = [{ id: "all", name: "All teams" }, ...teams];
    const baseScoped = sourceIssues.filter((i) => {
      if (effectiveWs && i.ws !== effectiveWs) return false;
      if (team && (i.teamId ? i.teamId !== team.id : i.team !== team.key)) return false;
      if (projScopeSet || teamScopeSet) {
        const inProj = Boolean(projScopeSet && projScopeSet.has(String(i.project ?? "").toLowerCase()));
        const inTeam = Boolean(teamScopeSet && teamScopeSet.has(String(i.team ?? "").toUpperCase()));
        if (!inProj && !inTeam) return false;
      }
      return true;
    });

    const triageCount = baseScoped.filter((issue) => issue.stateType === "triage").length;
    const showTriage = this.showTriage && triageCount > 0;
    const boardIssues = baseScoped.filter((issue) => (issue.stateType === "triage") === showTriage);
    const projectCounts = new Map();
    let ungroupedCount = 0;
    for (const i of boardIssues) {
      if (i.project) projectCounts.set(i.project, (projectCounts.get(i.project) ?? 0) + 1);
      else ungroupedCount++;
    }
    const projectPresent =
      this.project === "__none__" ? ungroupedCount > 0 : projectCounts.has(this.project);
    const effectiveProject =
      this.project !== "all" &&
      !busy &&
      !projectPresent &&
      (baseScoped.length > 0 || Boolean(effectiveWs && metas?.[effectiveWs]))
        ? "all"
        : this.project;
    const topProjects = [...projectCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7);

    const parsedNeedle = needle ? parseBoardIssueQuery(needle) : null;
    const filtered = boardIssues.filter((i) => {
      const exactNumberHit = Boolean(parsedNeedle && boardIssueMatchesQuery(i, parsedNeedle));
      if (!exactNumberHit) {
        if (effectiveProject !== "all") {
          if (effectiveProject === "__none__" && i.project) return false;
          if (effectiveProject !== "__none__" && i.project !== effectiveProject) return false;
        }
        if (this.dueOnly && !i.dueDate) return false;
      }
      if (needle && !exactNumberHit && !`${i.identifier} ${i.title} ${i.project ?? ""} ${i.team} ${i.state}`.toLowerCase().includes(needle)) {
        return false;
      }
      return true;
    });
    if (parsedNeedle) {
      const seenIds = new Set(filtered.map((i) => i.id));
      for (const i of sourceIssues) {
        if (!i?.id || seenIds.has(i.id)) continue;
        if (effectiveWs && i.ws !== effectiveWs) continue;
        if (!boardIssueMatchesQuery(i, parsedNeedle)) continue;
        seenIds.add(i.id);
        filtered.unshift(i);
      }
    }

    const hasActiveFilter =
      effectiveProject !== "all" ||
      this.dueOnly ||
      Boolean(needle) ||
      effectiveRepoScope === "space";

    const wsErr = effectiveWs
      ? hasLivePanel
        ? (bus?.errorsByWs?.[effectiveWs] ?? null)
        : (this.standaloneErrorsByWs?.[effectiveWs] ?? null)
      : null;
    const activeErr = (hasLivePanel ? bus?.error : this.standaloneError) || wsErr || null;

    const liveMatches = matchLivePanes(sourceIssues, allSpaces, allPanes, config);
    const activeCols = showTriage ? [TRIAGE_COLUMN] : COLUMNS;

    const chip = (id, label, active, onClick, iconName = null, tooltip = null) => {
      const chipSurface = active ? p.selected : p.raised;
      const baseRole = active ? p.fg : p.muted;
      const chipInk = p.ink(baseRole, chipSurface);
      const hoverInk = p.ink(baseRole, p.hover);
      return h_flex()
        .id(id)
        .h(24)
        .px(8)
        .gap(4.5)
        .flex_none()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .text_size(11)
        .bg(chipSurface)
        .text_color(chipInk)
        .hover((s) => s.bg(p.hover).text_color(hoverInk))
        .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          onClick(cx);
          cx.notify();
        })
        .when(Boolean(iconName), (el) => el.child(icon(iconName, 11, p.ink(active ? p.accent : p.dim, chipSurface))))
        .child(label);
    };

    const refreshSvg = icon("refresh", 13, busy ? p.accent : p.muted);

    return v_flex()
      .id("linear-board")
      .size_full()
      .min_h(0)
      .bg(p.canvas)
      .text_color(p.fg)
      .text_size(12.5)
      .track_focus(this.focusHandle)
      .on_key_down((e, cx) => {
        if (e.keystroke === "escape") {
          if (this.focusedInput) {
            this.searchInput.blur();
            this.focusHandle.focus();
            cx.notify();
          } else if (this.expandedIssueId) {
            this.expandedIssueId = null;
            cx.notify();
          } else {
            closeOverlay(props()?.overlay);
          }
        }
      })
      .child(
        h_flex()
          .h(46)
          .flex_none()
          .px(16)
          .gap(8)
          .items_center()
          .bg(p.chrome)
          .border_b(1)
          .border_color(p.border)
          .child(icon("linear", 15, p.accent))
          .child(div().text_size(14).font_semibold().child("Linear Board"))
          .when(wsKeys.length > 0, (el) =>
            el.child(
              h_flex()
                .gap(4)
                .children(
                  wsKeys.map((wk) =>
                    chip(`bws-${wk}`, wsLabelFor(wk), effectiveWs === wk, (cx) => {
                      this.switchWorkspace(wk, cx);
                    }, "layers"),
                  ),
                ),
            ),
          )
          .child(
            div()
              .px(6)
              .py(1)
              .rounded(5)
              .border_1()
              .border_color(p.border)
              .bg(p.raised)
              .text_size(10.5)
              .text_color(p.ink(p.muted, p.raised))
              .tooltip(
                wsTruncated
                  ? `Showing first 1,000 open issues in ${team?.name || wsLabel}`
                  : (team?.name || wsLabel)
                    ? `Open issues in ${team?.name || wsLabel}`
                    : "Open issues",
              )
              .child(`${baseScoped.length}${wsTruncated ? "+" : ""}`),
          )
          .when(hasSpaceMatch, (el) =>
            el.child(
              chip(
                "bscope",
                effectiveRepoScope === "space" ? `This space · ${spaceScope.label}` : "This space",
                effectiveRepoScope === "space",
                () => { this.repoScope = this.repoScope === "space" ? "all" : "space"; },
                "git-branch",
                `Auto-filter to the Linear Project/Team linked to your active Herdr space (${spaceScope.label})`,
              ),
            ),
          )
          .when(teams.length > 1, (el) => el.child(chip("board-team", team?.name ?? "All teams", Boolean(team), () => {
            const index = teamChoices.findIndex((option) => option.id === (team?.id ?? "all"));
            this.teamId = teamChoices[(index + 1) % teamChoices.length].id;
            this.repoScope = "all";
            this.resetBoardScope();
          }, "layers", "Cycle team filter")))
          .when(triageCount > 0, (el) => el.child(chip("board-triage", "Triage (" + triageCount + ")", showTriage, () => {
            this.showTriage = !showTriage;
            this.project = "all";
            this.expandedIssueId = null;
            this.resetColScrolls();
          }, "state-triage")))
          .child(
            chip("bdue", "Due only", this.dueOnly, () => {
              this.dueOnly = !this.dueOnly;
            }, "calendar"),
          )
          .child(div().flex_1())
          .child(
            h_flex()
              .w(210)
              .h(27)
              .px(8.5)
              .gap(6)
              .items_center()
              .rounded(7)
              .border_1()
              .border_color(p.border)
              .bg(p.input)
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .child(icon("search", 12, this.text.trim() ? p.accent : p.dim))
              .child(div().flex_1().h_full().child(Input.new(this.searchInput).h_full().text_size(11.5).text_color(p.fg)))
              .when(Boolean(this.text), (el) =>
                el.child(
                  div()
                    .id("bclear-search")
                    .size(16)
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(4)
                    .cursor_pointer()
                    .on_click((_e, cx) => {
                      this.searchInput.set_value("");
                      this.text = "";
                      cx.notify();
                    })
                    .child(icon("x", 10.5, p.muted)),
                ),
              ),
          )
          .child(
            div()
              .id("brefresh")
              .size(26)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .cursor_pointer()
              .bg(p.raised)
              .hover((s) => s.bg(p.hover))
              .tooltip("Refresh Linear issues")
              .on_click((_e, cx) => {
                const liveBus = getBus();
                if (liveBus.actions?.refresh) liveBus.actions.refresh();
                else this.fetchStandalone(cx);
              })
              .child(busy ? refreshSvg.spin(900) : refreshSvg),
          )
          .child(
            div()
              .id("bclose")
              .size(26)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .cursor_pointer()
              .bg(p.raised)
              .hover((s) => s.bg(p.hover))
              .tooltip("Close board (Esc)")
              .on_click(() => closeOverlay(props()?.overlay))
              .child(icon("x", 13, p.muted)),
          ),
      )
      .when(Boolean(activeErr), (errEl) => {
        const bannerMsg = activeErr || "";
        const canDismissErr = !hasLivePanel && Boolean(this.standaloneError || wsErr);
        return errEl.child(
          h_flex()
            .flex_none()
            .px(16)
            .py(6)
            .gap(8)
            .items_center()
            .bg(p.tintBg(p.danger, p.isDark ? 0.14 : 0.1, p.bg))
            .border_b(1)
            .border_color(p.border)
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(p.tintInk(p.danger, p.isDark ? 0.14 : 0.1, p.bg)).child(bannerMsg))
            .when(canDismissErr, (dismissEl) =>
              dismissEl.child(
                div()
                  .id("bdismiss-err")
                  .size(18)
                  .flex()
                  .items_center()
                  .justify_center()
                  .rounded(4)
                  .cursor_pointer()
                  .hover((s) => s.bg(p.hover))
                  .on_click((_e, cx) => {
                    this.standaloneError = null;
                    if (effectiveWs && this.standaloneErrorsByWs?.[effectiveWs]) {
                      const next = { ...this.standaloneErrorsByWs };
                      delete next[effectiveWs];
                      this.standaloneErrorsByWs = next;
                    }
                    cx.notify();
                  })
                  .child(icon("x", 10.5, p.muted)),
              ),
            ),
        );
      })
      .when(topProjects.length > 0, (el) =>
        el.child(
          h_flex()
            .flex_none()
            .px(16)
            .py(7)
            .gap(5)
            .flex_wrap()
            .items_center()
            .bg(p.bg)
            .border_b(1)
            .border_color(p.border)
            .child(
              h_flex()
                .gap(4)
                .items_center()
                .text_size(10.5)
                .text_color(p.dim)
                .child(icon("folder", 11.5, p.dim))
                .child("Projects:"),
            )
            .child(chip("bproj-all", `All (${boardIssues.length})`, effectiveProject === "all", () => { this.project = "all"; }))
            .children(
              topProjects.map(([name, cnt], idx) =>
                chip(`bproj-${effectiveWs ?? "all"}-${idx}`, `${name} (${cnt})`, effectiveProject === name, () => {
                  this.project = effectiveProject === name ? "all" : name;
                }, "folder"),
              ),
            ),
        ),
      )
      .child(
        h_flex()
          .flex_1()
          .min_h(0)
          .p(12)
          .gap(10)
          .children(
            activeCols.map((col) => {
              const items = filtered.filter(col.match);
              const maxColItems = this.colLimit || 100;
              const visibleItems = items.slice(0, maxColItems);
              const colIconColor = p.stateColor(col.stateType, col.stateName || "", p.raised);
              const errMsg = activeErr;
              return v_flex()
                .flex_1()
                .min_w(0)
                .h_full()
                .min_h(0)
                .rounded(10)
                .border_1()
                .border_color(p.border)
                .bg(p.raised)
                .child(
                  h_flex()
                    .h(34)
                    .flex_none()
                    .px(11)
                    .gap(6)
                    .items_center()
                    .border_b(1)
                    .border_color(p.border)
                    .child(icon(col.icon, 13, colIconColor))
                    .child(div().font_medium().text_size(11.5).text_color(p.ink(p.fg, p.raised)).child(col.title))
                    .child(div().flex_1())
                    .child(div().text_size(10.5).text_color(p.ink(p.dim, p.raised)).child(`${items.length}`)),
                )
                .child(
                  div()
                    .flex_1()
                    .min_h(0)
                    .relative()
                    .child(
                      v_flex()
                        .id(`bcol-${col.id}`)
                        .absolute()
                        .inset_0()
                        .overflow_y_scroll()
                        .track_scroll(this.colScrolls[col.id])
                        .px(8)
                        .py(10)
                        .gap(7)
                        .children(
                          visibleItems.map((item) =>
                            this.renderCard(item, metas, liveMatches.get(item.id) ?? null, today, p),
                          ),
                        )
                        .when(items.length > visibleItems.length, (moreEl) =>
                          moreEl.child(
                            h_flex()
                              .id(`bmore-${col.id}`)
                              .h(26)
                              .px(8)
                              .flex_none()
                              .items_center()
                              .justify_center()
                              .rounded(6)
                              .cursor_pointer()
                              .border_1()
                              .border_color(p.border)
                              .bg(p.bg)
                              .text_size(10.5)
                              .text_color(p.accent)
                              .hover((s) => s.bg(p.hover))
                              .on_click((_e, cx) => {
                                this.colLimit = maxColItems + 100;
                                cx.notify();
                              })
                              .child(`Showing ${visibleItems.length} of ${items.length} — Load more`),
                          ),
                        )
                        .when(!items.length, (emptyEl) =>
                          emptyEl.child(
                            v_flex()
                              .p(10)
                              .gap(6)
                              .items_start()
                              .child(
                                div()
                                  .text_size(11)
                                  .text_color(errMsg ? p.danger : p.ink(p.dim, p.raised))
                                  .child(errMsg || "No issues"),
                              )
                              .when(filtered.length === 0 && sourceIssues.some((i) => !effectiveWs || i.ws === effectiveWs) && hasActiveFilter, (rstEl) =>
                                rstEl.child(
                                  h_flex()
                                    .id(`breset-${col.id}`)
                                    .h(22)
                                    .px(8)
                                    .gap(4)
                                    .items_center()
                                    .rounded(5)
                                    .cursor_pointer()
                                    .border_1()
                                    .border_color(p.border)
                                    .bg(p.bg)
                                    .text_size(10)
                                    .text_color(p.fg)
                                    .hover((s) => s.bg(p.hover))
                                    .on_click((_e, cx) => {
                                      this.project = "all";
                                      this.repoScope = "all";
                                      this.dueOnly = false;
                                      this.text = "";
                                      this.colLimit = 100;
                                      this.searchInput.set_value("");
                                      cx.notify();
                                    })
                                    .child(icon("layers", 10, p.accent))
                                    .child("Reset filters"),
                                ),
                              ),
                          ),
                        ),
                    )
                    .child(Scrollbar.vertical(`bcol-${col.id}`).absolute().inset_0()),
                );
            }),
          ),
      );
  }
}
