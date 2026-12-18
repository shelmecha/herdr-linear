// Pure filtering, grouping, due-date & timed-reminder math, repo auto-scoping,
// and live Herdr space/tab/pane branch matching. Zero Herdr host imports.

import { isWindowsPath, normPath, pathIdentity } from "./api.js";

export const STATUSES = [
  { id: "all", label: "All", types: null },
  { id: "due", label: "Due", types: null, dueOnly: true },
  { id: "todo", label: "Todo", types: ["unstarted"] },
  { id: "doing", label: "Active", types: ["started"] },
  { id: "backlog", label: "Backlog", types: ["backlog"] },
];

export const GROUP_MODES = [
  { id: "none", label: "Flat" },
  { id: "project", label: "Project" },
  { id: "state", label: "State" },
];

const MOVE_KEYS = new Map([["j", 1], ["down", 1], ["k", -1], ["up", -1]]);
const LIST_ACTIONS = new Map([
  ["enter", "detail"], ["escape", "escape"], ["n", "create"], ["b", "board"],
  ["g", "group"], ["r", "refresh"], ["/", "search"], ["o", "browser"], ["a", "agent"],
]);

export function listKeyAction(key, picker = null, workspaceCount = 0) {
  if (picker) {
    if (key === "enter") return { type: "pick" };
    if (key === "escape") return { type: "close-picker" };
    if (MOVE_KEYS.has(key)) return { type: "move-picker", delta: MOVE_KEYS.get(key) };
  }
  if (key === "w" && workspaceCount > 1) return { type: "toggle-picker", picker: "workspace" };
  if (picker) return null;
  if (MOVE_KEYS.has(key)) return { type: "move", delta: MOVE_KEYS.get(key) };
  if (/^[1-5]$/.test(key)) return { type: "status", status: STATUSES[Number(key) - 1].id };
  const type = LIST_ACTIONS.get(key);
  return type ? { type } : null;
}

function matchesStatus(issue, spec) {
  return (!spec?.dueOnly || Boolean(issue.dueDate)) &&
    (!spec?.types || spec.types.includes(issue.stateType));
}

export function statusCounts(scopedBase = []) {
  return Object.fromEntries(STATUSES.map((spec) => [
    spec.id,
    scopedBase.filter((issue) => matchesStatus(issue, spec)).length,
  ]));
}

export function workspacePickerOptions(wsKeys, issues, metas, labels, current) {
  const counts = new Map();
  for (const { ws } of issues) {
    if (ws) counts.set(ws, (counts.get(ws) ?? 0) + 1);
  }
  return wsKeys.map((key) => ({
    id: `ws-opt-${key}`,
    value: key,
    label: metas?.[key]?.label ?? labels?.[key] ?? (key === "personal" ? "Personal" : key),
    count: counts.get(key) ?? 0,
    truncated: Boolean(metas?.[key]?.issuesTruncated),
    current: key === current,
    icon: "layers",
  }));
}

export function projectPickerOptions(projects, ungroupedCount, total, workspace, current) {
  const options = [{ id: "pf-all", value: "all", label: "All projects", count: total, icon: "layers" }];
  if (ungroupedCount > 0) {
    options.push({ id: "pf-none", value: "__none__", label: "No project", count: ungroupedCount, icon: "x" });
  }
  for (const { name, count } of projects) {
    options.push({ id: `pf-item-${workspace}-${encodeURIComponent(name)}`, value: name, label: name, count, icon: "folder" });
  }
  return options.map((option) => ({ ...option, current: option.value === current, truncated: false }));
}

export const DUE_PRESETS = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "next_mon", label: "Next Mon" },
  { id: "plus_7d", label: "+7d" },
  { id: "clear", label: "Clear" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const STATE_GROUP_ORDER = {
  triage: 0,
  started: 1,
  unstarted: 2,
  backlog: 3,
  completed: 4,
  canceled: 5,
};

export function todayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isValidIsoDate(str) {
  if (typeof str !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(str.trim())) return false;
  const [ys, ms, ds] = str.trim().split("-");
  const y = Number(ys), m = Number(ms), d = Number(ds);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function addDaysIso(baseDate, days) {
  const dt = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + days, 12, 0, 0, 0);
  return todayIso(dt);
}

export function presetDueDate(presetId, now = new Date()) {
  if (presetId === "clear" || !presetId) return null;
  if (presetId === "today") return todayIso(now);
  if (presetId === "tomorrow") return addDaysIso(now, 1);
  if (presetId === "plus_7d") return addDaysIso(now, 7);
  if (presetId === "next_mon") {
    const dow = now.getDay(); // 0=Sun..6=Sat
    const delta = dow === 1 ? 7 : ((8 - dow) % 7) || 7;
    return addDaysIso(now, delta);
  }
  return null;
}

export function safeHexColor(color, fallback = "#888888") {
  return typeof color === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(color.trim())
    ? color.trim()
    : fallback;
}

export function stateIconName(stateType, stateName = "") {
  if (stateType === "triage") return "state-triage";
  if (stateType === "backlog") return "state-backlog";
  if (stateType === "unstarted") return "state-todo";
  if (stateType === "started") {
    return /review|qa|test|verify/i.test(String(stateName ?? "")) ? "state-review" : "state-started";
  }
  if (stateType === "completed") return "state-done";
  if (stateType === "canceled") return "state-canceled";
  return "state-todo";
}

export function priorityIconName(priority = 0) {
  if (priority === 1) return "prio-urgent";
  if (priority === 2) return "prio-high";
  if (priority === 3) return "prio-med";
  if (priority === 4) return "prio-low";
  return "prio-none";
}

export function localNineAmReminderIso(isoDate, now = new Date()) {
  if (!isValidIsoDate(isoDate)) return null;
  const today = todayIso(now);
  if (isoDate < today) return null;
  const [y, m, d] = isoDate.split("-").map(Number);
  const nineAm = new Date(y, m - 1, d, 9, 0, 0, 0);
  return nineAm.getTime() > now.getTime() + 60_000 ? nineAm.toISOString() : null;
}

export function pruneReminders(remindersMap = {}, nowTs = Date.now()) {
  const next = {};
  let changed = false;
  if (!remindersMap || typeof remindersMap !== "object") return { next, changed: false };
  for (const [id, iso] of Object.entries(remindersMap)) {
    const ts = typeof iso === "string" ? Date.parse(iso) : NaN;
    if (id && Number.isFinite(ts) && ts > nowTs) {
      next[id] = iso;
    } else {
      changed = true;
    }
  }
  return { next, changed };
}

/**
 * Prevents an in-flight `refresh()` (no matter how slow) or short Linear read-after-write lag
 * from resurrecting a completed issue or reverting a newer local mutation.
 *
 * Overrides carry a monotonic `seq`. An override is never dropped by a refresh whose
 * `refreshStartSeq < entry.seq` (meaning the refresh started before the mutation finished).
 */
export function reconcileRefreshedIssues(
  fetchedIssues = [],
  overridesMap = null,
  nowTs = Date.now(),
  refreshStartSeq = Number.MAX_SAFE_INTEGER,
  activeWorkspaces = null,
) {
  if (!(overridesMap instanceof Map) || overridesMap.size === 0) return fetchedIssues;
  for (const [id, entry] of overridesMap.entries()) {
    if (!entry) {
      overridesMap.delete(id);
      continue;
    }
    if (activeWorkspaces instanceof Set && entry.patch?.ws && !activeWorkspaces.has(entry.patch.ws)) {
      overridesMap.delete(id);
      continue;
    }
    const seq = Number(entry.seq) || 0;
    const caughtUp = refreshStartSeq >= seq;
    if (caughtUp && !(entry.until > nowTs)) {
      overridesMap.delete(id);
    }
  }
  if (overridesMap.size === 0) return fetchedIssues;

  const seenIds = new Set();
  const out = [];
  for (const item of fetchedIssues) {
    const ov = overridesMap.get(item.id);
    if (!ov) {
      out.push(item);
      continue;
    }
    seenIds.add(item.id);
    const seq = Number(ov.seq) || 0;
    const refreshPredatesMutation = refreshStartSeq < seq;

    if (ov.closed) {
      // Suppress stale open snapshot from any pre-mutation refresh or short replica lag window.
      continue;
    }
    if (ov.patch) {
      const serverTs = Date.parse(item.updatedAt ?? "");
      const localTs = Date.parse(ov.patch.updatedAt ?? "");
      if (!refreshPredatesMutation && Number.isFinite(serverTs) && Number.isFinite(localTs) && serverTs > localTs) {
        overridesMap.delete(item.id);
        out.push(item);
      } else {
        out.push({
          ...item,
          ...ov.patch,
          description: ov.patch.description ?? item.description,
          reminderAt: ov.patch.reminderAt !== undefined ? ov.patch.reminderAt : item.reminderAt,
        });
      }
      continue;
    }
    out.push(item);
  }

  // Keep newly created open issues if an older in-flight refresh snapshot did not include them yet.
  for (const [id, ov] of overridesMap.entries()) {
    if (!seenIds.has(id) && !ov.closed && ov.created && ov.patch) {
      out.unshift(ov.patch);
    }
  }
  return out;
}

export function shortDate(iso) {
  const parts = String(iso ?? "").split("-");
  if (parts.length !== 3) return String(iso ?? "");
  const m = MONTHS[Number(parts[1]) - 1] ?? parts[1];
  return `${m} ${Number(parts[2])}`;
}

export function issueCreatedDate(createdAt) {
  if (typeof createdAt !== "string") return null;
  const timestamp = Date.parse(createdAt);
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  const label = shortDate(todayIso(date));
  return { label, tooltip: `Created ${label}, ${date.getFullYear()}` };
}

export function sortMilestones(milestones) {
  return [...milestones].sort((a, b) => (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity));
}

export function shortTargetDate(date) {
  return isValidIsoDate(date) ? shortDate(date) : "";
}

export function dueInfo(dueDate, today = todayIso()) {
  if (!dueDate) return null;
  if (dueDate < today) return { kind: "overdue", label: `Overdue · ${shortDate(dueDate)}` };
  if (dueDate === today) return { kind: "today", label: "Due today" };
  return { kind: "upcoming", label: `Due ${shortDate(dueDate)}` };
}

export function relativeAge(iso, now = Date.now()) {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(iso) || !isValidIsoDate(iso.slice(0, 10))) return "";
  const elapsed = now - Date.parse(iso);
  if (!Number.isFinite(elapsed)) return "";
  const minute = 60_000;
  const day = 1440 * minute;
  const units = [[365 * day, "y"], [30 * day, "mo"], [7 * day, "w"], [day, "d"], [60 * minute, "h"], [minute, "m"]];
  for (const [size, suffix] of units) {
    if (elapsed >= size) return Math.floor(elapsed / size) + suffix + " ago";
  }
  return "just now";
}

export function avatarInitial(name) {
  const first = typeof name === "string" ? Array.from(name.trim().replace(/^@/, ""))[0] : null;
  return first ? Array.from(first.toUpperCase())[0] : "?";
}

export function ago(iso, now = Date.now()) {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const minutes = Math.max(0, Math.round((now - ts) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}

export function commentPreview(body, max = 80) {
  if (max <= 0) return "";
  const text = String(body ?? "")
    .replace(/^ {0,3}(?:`{3,}|~{3,}).*$/gm, "")
    .replace(/^\s*(?:>\s*)+/gm, "")
    .replace(/^\s*(?:#{1,6}|[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, "")
    .replace(/^\s*(?:[-*_]\s*){3,}$|^\s*=+\s*$/gm, "")
    .replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)|!?\[([^\]\n]+)\]\[[^\]\n]*\]/g,
      (_match, linkLabel, referenceLabel) => linkLabel ?? referenceLabel)
    .replace(/<(https?:\/\/[^<>\s]+)>/g, "$1")
    .replace(/<\/?[a-z][a-z\d-]*(?:\s[^<>]*)?\s*\/?>/gi, "")
    .replace(/\*\*(?=\S)([^\n]+?)\*\*/g, "$1")
    .replace(/(?<!\w)(__?)(?=\S)([^_\n]+?)\1(?!\w)/g, "$2")
    .replace(/\*(?=\S)([^*\n]+?)\*|~~(?=\S)([^~\n]+?)~~/g,
      (_match, italic, struck) => italic ?? struck)
    .replace(/`+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

// Short author labels for comment headers: first name only. Two different
// authors that share a first name keep their full names, so a thread stays
// unambiguous. Keys are the full names found on the comments.
export function commentAuthorLabels(comments = []) {
  const first = (name) => String(name ?? "").trim().split(/\s+/)[0] ?? "";
  const names = [...new Set(comments.map((c) => String(c?.author ?? "").trim()).filter(Boolean))];
  const counts = new Map();
  for (const name of names) counts.set(first(name), (counts.get(first(name)) ?? 0) + 1);
  return new Map(names.map((name) => [name, counts.get(first(name)) > 1 ? name : first(name)]));
}

export function urgentIssues(issues = [], today = todayIso()) {
  return issues
    .filter((i) => Boolean(i.dueDate) && i.dueDate <= today)
    .sort((a, b) => {
      if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      const pa = a.priority || 99;
      const pb = b.priority || 99;
      return pa - pb;
    });
}

export function buildDailyToastPayload(issues = [], today = todayIso()) {
  const urgent = urgentIssues(issues, today);
  if (!urgent.length) return null;
  const overdueCount = urgent.filter((i) => i.dueDate < today).length;
  const todayCount = urgent.length - overdueCount;
  const lead = urgent[0];
  const title =
    overdueCount > 0 && todayCount > 0
      ? `Linear: ${todayCount} due today · ${overdueCount} overdue`
      : overdueCount > 0
        ? `Linear: ${overdueCount} overdue issue${overdueCount === 1 ? "" : "s"}`
        : `Linear: ${todayCount} due today`;
  const extra = urgent.length > 1 ? ` (+${urgent.length - 1} more)` : "";
  const body = `${lead.identifier} — ${String(lead.title ?? "").replace(/\s+/g, " ").trim()}${extra}`;
  return { title, body, level: "warning", timeout: 7000 };
}

export function slugifyKey(str) {
  return String(str ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const WINDOWS_RESERVED_SEG = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:$|\.)/i;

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
  if (!hasSameBaseSibling) {
    candidateSlugs.push(repoBase);
  }
  if (disambiguatedSlug && !hasSameParentAndBaseSibling) {
    candidateSlugs.push(disambiguatedSlug);
  }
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

export function extractRepoBasename(cwd, worktreeRoot = "") {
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

export function teamsForFolder(cwd, repos = {}, opts = {}) {
  const cleanCwd = normPath(cwd);
  if (!cleanCwd) return [];
  const allRepoFolders = opts.allRepoFolders ?? Object.values(repos ?? {});
  const matched = [];
  for (const [teamKey, repoFolder] of Object.entries(repos ?? {})) {
    if (
      folderMatchesRepo(cleanCwd, repoFolder, { allRepoFolders, worktreeRoot: opts.worktreeRoot ?? "" }) &&
      !matched.includes(teamKey.toUpperCase())
    ) {
      matched.push(teamKey.toUpperCase());
    }
  }
  return matched;
}

/**
 * Resolves the active Herdr space folder against BOTH Linear Projects (1-project-per-repo)
 * AND Linear Teams (1-team-per-repo), honoring `activeWs`, custom `worktreeRoot`, and disambiguated slugs.
 */
export function scopeForFolder(cwd, config = {}, issues = [], metas = {}, activeWs = "all") {
  const cleanCwd = normPath(cwd);
  if (!cleanCwd) return { teams: [], projects: [], label: null };

  const allRepoFolders = [
    ...Object.values(config?.repos ?? {}),
    ...Object.values(config?.projects ?? {}),
    ...(config?.repoChoices ?? []),
  ].filter(Boolean);
  const wtOpts = { allRepoFolders, worktreeRoot: config?.worktreeRoot ?? "" };

  const hasActiveWs = Boolean(activeWs && activeWs !== "all");
  const activeMeta = hasActiveWs ? metas?.[activeWs] : null;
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
    if (hasActiveWs && i.ws && i.ws !== activeWs) {
      if (i.project) otherWorkspaceProjNamesLower.add(i.project.toLowerCase());
      if (i.team) otherWorkspaceTeamKeys.add(i.team.toUpperCase());
      continue;
    }
    if (i.project) knownProjectNames.add(i.project);
    if (i.team) knownTeamKeys.add(i.team.toUpperCase());
  }
  for (const [wsKey, m] of Object.entries(metas ?? {})) {
    if (hasActiveWs && wsKey !== activeWs) {
      for (const p of m?.projects ?? []) {
        if (p?.name) otherWorkspaceProjNamesLower.add(p.name.toLowerCase());
        for (const tk of p?.teamKeys ?? []) {
          if (tk) otherWorkspaceTeamKeys.add(tk.toUpperCase());
        }
      }
      for (const t of m?.teams ?? []) {
        if (t?.key) otherWorkspaceTeamKeys.add(t.key.toUpperCase());
      }
      continue;
    }
    for (const p of m?.projects ?? []) {
      if (p?.name) knownProjectNames.add(p.name);
      if (hasPopulatedMeta) {
        for (const tk of p?.teamKeys ?? []) {
          if (tk) knownTeamKeys.add(tk.toUpperCase());
        }
      }
    }
    if (hasPopulatedMeta) {
      for (const t of m?.teams ?? []) {
        if (t?.key) knownTeamKeys.add(t.key.toUpperCase());
      }
    }
  }

  // 1. Explicit config.projects mapping (e.g. { "Design System": "~/code/ui-kit" })
  for (const [projKeyLower, folder] of Object.entries(config?.projects ?? {})) {
    if (folderMatchesRepo(cleanCwd, folder, wtOpts)) {
      const canonical = [...knownProjectNames].find((n) => n.toLowerCase() === projKeyLower);
      if (!canonical && hasPopulatedMeta) continue;
      if (!canonical && !hasPopulatedMeta && hasActiveWs && otherWorkspaceProjNamesLower.has(projKeyLower)) {
        continue;
      }
      const resolvedProj = canonical ?? projKeyLower;
      if (!matchedProjects.includes(resolvedProj)) matchedProjects.push(resolvedProj);
    }
  }

  // 2. Automatic slug match between repo folder basename and Linear Project name (e.g. acme-web <-> Acme Web)
  const baseSlug = slugifyKey(extractRepoBasename(cleanCwd, config?.worktreeRoot ?? ""));
  if (baseSlug) {
    for (const projName of knownProjectNames) {
      if (slugifyKey(projName) === baseSlug && !matchedProjects.includes(projName)) {
        matchedProjects.push(projName);
      }
    }
  }

  // 3. Team <-> repo mapping (e.g. ENG -> ~/code/acme-api)
  // Keep BOTH matchedProjects and matchedTeams when both match so another org's project name never shadows a mapped team!
  const matchedTeams = teamsForFolder(cwd, config?.repos, wtOpts).filter((teamKey) => {
    if (hasPopulatedMeta) return knownTeamKeys.has(teamKey);
    if (hasActiveWs && otherWorkspaceTeamKeys.has(teamKey) && !knownTeamKeys.has(teamKey)) return false;
    return true;
  });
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

/**
 * Picks the best local git repository for an issue when launching an Agent worktree:
 * Project mapping / slug match wins first (for multi-repo personal teams), then Team mapping!
 */
function ownStringProp(obj, key) {
  if (!obj || typeof obj !== "object" || !Object.hasOwn(obj, key)) return null;
  const val = obj[key];
  return typeof val === "string" && val.trim() ? val : null;
}

export function resolveRepoForIssue(issue, config = {}) {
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

export function resolveActiveWorkspace(requestedWs, wsKeys = []) {
  const validKeys = (wsKeys ?? []).filter((k) => Boolean(k) && k !== "all");
  if (!validKeys.length) {
    return requestedWs && requestedWs !== "all" ? requestedWs : null;
  }
  if (requestedWs && requestedWs !== "all" && validKeys.includes(requestedWs)) {
    return requestedWs;
  }
  return validKeys[0];
}

export function projectsForScope(
  issues = [],
  metas = {},
  { ws = "all", repoScope = "all", repoTeams = [], repoProjects = [], teamId = "all", teamKey, excludeTriage = false } = {},
) {
  const projScopeSet =
    repoScope === "space" && repoProjects.length
      ? new Set(repoProjects.map((p) => p.toLowerCase()))
      : null;
  const teamFilter =
    repoScope === "space" && repoTeams.length
      ? new Set(repoTeams.map((t) => t.toUpperCase()))
      : null;
  const counts = new Map();
  let ungroupedCount = 0;

  for (const issue of issues) {
    if (ws !== "all" && issue.ws !== ws) continue;
    if (!issueMatchesTeam(issue, teamId, teamKey) || (excludeTriage && isTriageIssue(issue))) continue;
    if (projScopeSet || teamFilter) {
      const inProj = Boolean(projScopeSet && projScopeSet.has(String(issue.project ?? "").toLowerCase()));
      const inTeam = Boolean(teamFilter && teamFilter.has(String(issue.team ?? "").toUpperCase()));
      if (!inProj && !inTeam) continue;
    }
    if (!issue.project) {
      ungroupedCount++;
      continue;
    }
    const key = issue.project;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  for (const [wsKey, meta] of Object.entries(metas ?? {})) {
    if (ws !== "all" && wsKey !== ws) continue;
    for (const p of meta?.projects ?? []) {
      if (!projectMatchesTeam(p, teamId)) continue;
      if (projScopeSet || teamFilter) {
        const inProj = Boolean(projScopeSet && projScopeSet.has(String(p.name ?? "").toLowerCase()));
        const inTeam = Boolean(
          teamFilter && (!p.teamKeys?.length || p.teamKeys.some((tk) => teamFilter.has(tk.toUpperCase()))),
        );
        if (!inProj && !(teamFilter && !projScopeSet && inTeam) && !(teamFilter && projScopeSet && p.teamKeys?.some((tk) => teamFilter.has(tk.toUpperCase())))) {
          continue;
        }
      }
      if (p.name && !counts.has(p.name)) counts.set(p.name, 0);
    }
  }

  const list = [...counts.entries()]
    .map(([name, count]) => ({ id: name, name, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.name.localeCompare(b.name)));

  return { projects: list, ungroupedCount };
}

export function parseIssueSearchQuery(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const urlMatch = /\/issue\/([a-z][a-z0-9]{0,9})-(\d{1,9})(?:\/|$|[?#])/i.exec(s);
  if (urlMatch) {
    const number = Number(urlMatch[2]);
    if (Number.isSafeInteger(number) && number > 0) {
      const teamKey = urlMatch[1].toUpperCase();
      const identifier = `${teamKey}-${number}`;
      return { kind: "identifier", teamKey, number, identifier, explicit: true, key: identifier };
    }
    return null;
  }
  const sepMatch = /^#?([a-z][a-z0-9]{0,9})[\s_-]+(\d{1,9})$/i.exec(s);
  if (sepMatch) {
    const number = Number(sepMatch[2]);
    if (Number.isSafeInteger(number) && number > 0) {
      const teamKey = sepMatch[1].toUpperCase();
      const identifier = `${teamKey}-${number}`;
      return { kind: "identifier", teamKey, number, identifier, explicit: true, key: identifier };
    }
    return null;
  }
  const compactMatch = /^#?([a-z]{1,10})(\d{1,9})$/i.exec(s);
  if (compactMatch) {
    const number = Number(compactMatch[2]);
    if (Number.isSafeInteger(number) && number > 0) {
      const teamKey = compactMatch[1].toUpperCase();
      const identifier = `${teamKey}-${number}`;
      return { kind: "identifier", teamKey, number, identifier, explicit: false, key: identifier };
    }
    return null;
  }
  const numMatch = /^#?(\d{1,9})$/.exec(s);
  if (numMatch) {
    const number = Number(numMatch[1]);
    if (Number.isSafeInteger(number) && number > 0) {
      return { kind: "number", teamKey: null, number, identifier: null, explicit: true, key: `#${number}` };
    }
  }
  return null;
}

export function issueMatchesSearchQuery(issue, parsed) {
  if (!issue || !parsed) return false;
  const id = String(issue.identifier ?? "").trim().toUpperCase();
  if (!id) return false;
  if (parsed.kind === "identifier") return id === parsed.identifier;
  if (parsed.kind === "number") {
    const m = /-(\d+)$/.exec(id);
    return Boolean(m && Number(m[1]) === parsed.number);
  }
  return false;
}

export function mergeIssueSearchHits(filtered = [], candidates = [], parsed = null) {
  if (!parsed || !candidates.length) return filtered;
  const seen = new Set(filtered.map((i) => i.id));
  const extra = [];
  for (const issue of candidates) {
    if (!issue?.id || seen.has(issue.id)) continue;
    if (!issueMatchesSearchQuery(issue, parsed)) continue;
    seen.add(issue.id);
    extra.push(issue);
  }
  if (!extra.length) return filtered;
  extra.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
  const exactFiltered = [];
  const restFiltered = [];
  for (const issue of filtered) {
    if (issueMatchesSearchQuery(issue, parsed)) exactFiltered.push(issue);
    else restFiltered.push(issue);
  }
  return [...exactFiltered, ...extra, ...restFiltered];
}

export function filterIssues(
  issues = [],
  { status = "all", text = "", ws = "all", project = "all", milestone = "all", repoScope = "all", repoTeams = [], repoProjects = [], teamId = "all", teamKey, excludeTriage = false } = {},
) {
  const spec = STATUSES.find((s) => s.id === status);
  const dueOnly = Boolean(spec?.dueOnly);
  const needle = String(text ?? "").trim().toLowerCase();
  const parsedQuery = needle ? parseIssueSearchQuery(needle) : null;
  const projScopeSet =
    repoScope === "space" && repoProjects.length
      ? new Set(repoProjects.map((p) => p.toLowerCase()))
      : null;
  const teamFilter =
    repoScope === "space" && repoTeams.length
      ? new Set(repoTeams.map((t) => t.toUpperCase()))
      : null;

  const filtered = issues.filter((i) => {
    if (ws && ws !== "all" && i.ws !== ws) return false;
    if (!issueMatchesTeam(i, teamId, teamKey) || (excludeTriage && isTriageIssue(i))) return false;
    if (projScopeSet || teamFilter) {
      const inProj = Boolean(projScopeSet && projScopeSet.has(String(i.project ?? "").toLowerCase()));
      const inTeam = Boolean(teamFilter && teamFilter.has(String(i.team ?? "").toUpperCase()));
      if (!inProj && !inTeam) return false;
    }
    if (project && project !== "all") {
      if (project === "__none__" && i.project) return false;
      if (project !== "__none__" && i.project !== project) return false;
      if (milestone !== "all" && i.milestoneId !== milestone) return false;
    }
    if (!matchesStatus(i, spec)) return false;
    if (needle) {
      const labelBlob = (i.labels ?? []).map((l) => l.name).join(" ");
      const hay = `${i.identifier} ${i.title} ${i.project ?? ""} ${i.team} ${i.state} ${i.branchName ?? ""} ${labelBlob}`.toLowerCase();
      if (!hay.includes(needle) && !(parsedQuery && issueMatchesSearchQuery(i, parsedQuery))) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    if (parsedQuery) {
      const ma = issueMatchesSearchQuery(a, parsedQuery) ? 0 : 1;
      const mb = issueMatchesSearchQuery(b, parsedQuery) ? 0 : 1;
      if (ma !== mb) return ma - mb;
    }
    if (dueOnly || status === "todo") {
      if (a.dueDate && !b.dueDate) return -1;
      if (!a.dueDate && b.dueDate) return 1;
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    }
    const pa = a.priority > 0 ? a.priority : 99;
    const pb = b.priority > 0 ? b.priority : 99;
    if (dueOnly && pa !== pb) return pa - pb;
    return String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""));
  });
}

export function groupIssues(issues = [], groupBy = "none") {
  if (!groupBy || groupBy === "none") {
    return [{ key: "all", label: null, color: null, issues }];
  }
  if (groupBy === "project") {
    const map = new Map();
    for (const issue of issues) {
      const label = issue.project || "No project";
      const key = `proj:${label}`;
      if (!map.has(key)) map.set(key, { key, label, color: null, isNone: !issue.project, issues: [] });
      map.get(key).issues.push(issue);
    }
    return [...map.values()].sort((a, b) => {
      if (a.isNone !== b.isNone) return a.isNone ? 1 : -1;
      return a.label.localeCompare(b.label);
    });
  }
  if (groupBy === "state") {
    const map = new Map();
    for (const issue of issues) {
      const label = issue.state || "Unknown";
      const key = `state:${label}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          label,
          color: issue.stateColor ?? null,
          stateType: issue.stateType ?? "",
          rank: STATE_GROUP_ORDER[issue.stateType] ?? 99,
          issues: [],
        });
      }
      map.get(key).issues.push(issue);
    }
    return [...map.values()].sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.label.localeCompare(b.label)));
  }
  return [{ key: "all", label: null, color: null, issues }];
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function rankStatus(status) {
  if (status === "working") return 4;
  if (status === "blocked") return 3;
  if (status === "done") return 2;
  return 1;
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

export function matchLiveHerdrTargets(issues = [], spacesList = [], panesList = [], config = {}) {
  const matches = new Map();
  if (!issues.length || (!spacesList.length && !panesList.length)) return matches;

  const tabMeta = new Map();
  for (const s of spacesList) {
    for (const tab of s.tabs ?? []) {
      tabMeta.set(tab.id, { space: s, tab });
    }
  }

  const candidates = [];
  const globalSlices = new Set();
  const globalBranches = new Set();
  const pushCandidate = (cand) => {
    cand.branchLower = cand.branch.toLowerCase();
    cand.slices = extractHyphenSlices(cand.haystack);
    cand.haySlug = slugifyKey(cand.haystack);
    if (cand.branchLower) globalBranches.add(cand.branchLower);
    for (const sl of cand.slices) globalSlices.add(sl);
    candidates.push(cand);
  };

  for (const p of panesList) {
    const info = tabMeta.get(p.tab);
    const space = info?.space ?? null;
    const tab = info?.tab ?? null;
    const status = p.status || tab?.status || space?.status || "idle";
    const candCwd = normPath(p.cwd || space?.folder || "");
    pushCandidate({
      spaceId: space?.id ?? null,
      spaceName: space?.name ?? "",
      tabId: tab?.id ?? p.tab ?? null,
      tabName: tab?.name ?? p.name ?? "",
      paneId: p.pane ?? null,
      terminalId: p.terminal ?? null,
      cwd: candCwd,
      branch: String(p.branch || space?.branch || "").trim(),
      haystack: `${p.branch ?? ""} ${space?.branch ?? ""} ${tab?.name ?? ""} ${p.title ?? ""} ${p.name ?? ""} ${normPath(p.cwd)}`,
      status,
      activeBoost: (space?.active ? 2 : 0) + (tab?.active ? 1 : 0) + (p.focused ? 1 : 0),
    });
  }

  for (const s of spacesList) {
    const candCwd = normPath(s.folder || "");
    for (const tab of s.tabs ?? []) {
      pushCandidate({
        spaceId: s.id,
        spaceName: s.name ?? "",
        tabId: tab.id,
        tabName: tab.name ?? "",
        paneId: null,
        terminalId: null,
        cwd: candCwd,
        branch: String(s.branch ?? "").trim(),
        haystack: `${s.branch ?? ""} ${tab.name ?? ""} ${s.name ?? ""} ${normPath(s.folder)}`,
        status: tab.status || s.status || "idle",
        activeBoost: (s.active ? 2 : 0) + (tab.active ? 1 : 0),
      });
    }
  }

  if (!candidates.length) return matches;

  // Fast pre-index: only inspect issues that can possibly match an open branch or token slice.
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
  if (!matchedIssues.length) return matches;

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
    const idRegex = isStandardSlice ? null : new RegExp(`(?:^|[^a-z0-9])${escapeRegex(id)}(?:$|[^a-z0-9])`, "i");
    const expectedRepo = repoByIssueId.get(issue.id) ?? null;
    const siblingRepos = mappedReposByIdent.get(identKey) ?? null;
    const projSlug = slugifyKey(issue.project ?? "");
    const wsSlug = slugifyKey(issue.ws ?? "");

    for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
      const c = candidates[cIdx];
      const candBranchLower = c.branchLower;
      const branchHit = Boolean(exactBranch) && candBranchLower === exactBranch;
      const tokenHit = isStandardSlice ? c.slices.has(identKey) : idRegex.test(c.haystack);
      if (!branchHit && !tokenHit) continue;

      // If this issue has an explicit branchName and the pane is on a DIFFERENT non-empty branch,
      // reject during cross-org identifier collisions so Org A's branch doesn't light up Org B's issue.
      if (hasCrossOrgCollision && !branchHit && exactBranch && candBranchLower && candBranchLower !== "main" && candBranchLower !== "master") {
        continue;
      }

      let repoBonus = 0;
      if (c.cwd) {
        if (expectedRepo) {
          if (folderMatchesRepo(c.cwd, expectedRepo, wtOpts)) {
            repoBonus = 16;
          } else if (allKnownRepos.some((r) => folderMatchesRepo(c.cwd, r, wtOpts))) {
            if (!branchHit) continue;
            repoBonus = -12;
          }
        } else if (siblingRepos?.size) {
          const claimedBySibling = [...siblingRepos].some((r) => folderMatchesRepo(c.cwd, r, wtOpts));
          if (claimedBySibling && !branchHit) continue;
        }
      }

      const haySlug = c.haySlug;
      const projBonus = projSlug && projSlug.length >= 3 && haySlug.includes(projSlug) ? 8 : 0;
      const wsBonus =
        hasCrossOrgCollision && wsSlug && wsSlug !== "personal" && new RegExp(`(?:^|-)${escapeRegex(wsSlug)}(?:$|-)`).test(haySlug)
          ? 5
          : 0;

      // When two workspaces share the exact same identifier (e.g. Personal ENG-12 & Work ENG-12),
      // require at least one disambiguating signal (branch, mapped repo, project, or workspace token).
      if (hasCrossOrgCollision && !branchHit && repoBonus <= 0 && projBonus === 0 && wsBonus === 0) {
        continue;
      }

      const score =
        (branchHit ? 20 : 10) +
        repoBonus +
        projBonus +
        wsBonus +
        rankStatus(c.status) * 3 +
        c.activeBoost +
        (c.paneId ? 1 : 0);
      scoredPairs.push({ issueId: issue.id, ws: String(issue.ws ?? "personal"), cIdx, c, score });
    }
  }

  // Greedy 1-to-1 assignment by highest score; reject cross-workspace ties so result never depends on array order.
  scoredPairs.sort((a, b) => (b.score !== a.score ? b.score - a.score : String(a.issueId).localeCompare(String(b.issueId))));
  const topScoreByTarget = new Map();
  const tiedCrossOrgTargets = new Set();
  for (const pair of scoredPairs) {
    const targetKey = pair.c.paneId ? `pane:${pair.c.paneId}` : `tab:${pair.c.spaceId}:${pair.c.tabId}`;
    const prev = topScoreByTarget.get(targetKey);
    if (!prev) {
      topScoreByTarget.set(targetKey, pair);
    } else if (pair.score === prev.score && pair.ws !== prev.ws) {
      tiedCrossOrgTargets.add(targetKey);
    }
  }

  const claimedTargets = new Set();
  for (const pair of scoredPairs) {
    if (matches.has(pair.issueId)) continue;
    const targetKey = pair.c.paneId ? `pane:${pair.c.paneId}` : `tab:${pair.c.spaceId}:${pair.c.tabId}`;
    if (claimedTargets.has(targetKey) || tiedCrossOrgTargets.has(targetKey)) continue;
    claimedTargets.add(targetKey);
    matches.set(pair.issueId, {
      spaceId: pair.c.spaceId,
      spaceName: pair.c.spaceName,
      tabId: pair.c.tabId,
      tabName: pair.c.tabName,
      paneId: pair.c.paneId,
      terminalId: pair.c.terminalId,
      branch: pair.c.branch,
      status: pair.c.status,
    });
  }

  return matches;
}

export function formatTerminalBrief(issue, comments = []) {
  const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
  const parts = [
    `Linear issue ${clean(issue.identifier)}: ${clean(issue.title)} (${clean(issue.url)})`,
    `State: ${clean(issue.state)}${issue.dueDate ? ` | Due: ${issue.dueDate}` : ""}${issue.project ? ` | Project: ${clean(issue.project)}` : ""}`,
  ];
  const desc = clean(issue.description);
  if (desc) parts.push(`Description: ${desc.length > 700 ? `${desc.slice(0, 700)}…` : desc}`);
  const recent = comments.slice(-3);
  if (recent.length) {
    const cText = recent.map((c) => `[${clean(c.author)}] ${clean(c.body).slice(0, 220)}`).join(" ; ");
    parts.push(`Recent comments: ${cText}`);
  }
  return parts.join(" — ");
}

export const PROJECT_TABS = [
  { id: "all", label: "All", types: null },
  { id: "active", label: "Active", types: ["started", "planned", "paused"] },
  { id: "backlog", label: "Backlog", types: ["backlog"] },
  { id: "completed", label: "Completed", types: ["completed"] },
  { id: "canceled", label: "Canceled", types: ["canceled"] },
];

export const PROJECT_TARGET_PRESETS = [
  { id: "today", label: "Today" },
  { id: "plus_7d", label: "+7d" },
  { id: "plus_14d", label: "+14d" },
  { id: "plus_30d", label: "+30d" },
  { id: "clear", label: "Clear" },
];

const PROJECT_STATUS_RANK = {
  started: 0,
  planned: 1,
  paused: 2,
  backlog: 3,
  completed: 4,
  canceled: 5,
};

const PROJECT_STATUS_FALLBACK_LABEL = {
  started: "In Progress",
  planned: "Planned",
  paused: "Paused",
  backlog: "Backlog",
  completed: "Completed",
  canceled: "Canceled",
};

const PROJECT_LIST_ACTIONS = new Map([
  ["enter", "detail"],
  ["escape", "escape"],
  ["/", "search"],
  ["n", "create"],
  ["b", "board"],
  ["r", "refresh"],
  ["o", "browser"],
  ["g", "group"],
  ["shift-p", "issues"],
]);

function projectStatusTypeOf(project) {
  return String(project?.statusType ?? project?.state ?? "").toLowerCase();
}

export function presetProjectTargetDate(presetId, now = new Date()) {
  if (presetId === "clear" || !presetId) return null;
  if (presetId === "today") return todayIso(now);
  if (presetId === "plus_7d") return addDaysIso(now, 7);
  if (presetId === "plus_14d") return addDaysIso(now, 14);
  if (presetId === "plus_30d") return addDaysIso(now, 30);
  return null;
}

export function projectStatusIconName(statusType) {
  const st = String(statusType ?? "").toLowerCase();
  if (st === "backlog") return "proj-backlog";
  if (st === "planned") return "proj-planned";
  if (st === "started") return "proj-started";
  if (st === "paused") return "proj-paused";
  if (st === "completed") return "proj-completed";
  if (st === "canceled") return "proj-canceled";
  return "proj-planned";
}

export function projectHealthMeta(health) {
  if (health === "onTrack") return { label: "On track", tone: "success" };
  if (health === "atRisk") return { label: "At risk", tone: "warning" };
  if (health === "offTrack") return { label: "Off track", tone: "danger" };
  return null;
}

export function projectProgressPercent(progress) {
  if (!Number.isFinite(progress)) return 0;
  return Math.round(Math.max(0, Math.min(1, progress)) * 100);
}

export function milestoneProgressPercent(progress) {
  if (!Number.isFinite(progress)) return 0;
  return Math.round(Math.max(0, Math.min(100, progress)));
}

function matchesProjectTab(project, spec) {
  return !spec?.types || spec.types.includes(projectStatusTypeOf(project));
}

export function projectTabCounts(projects = []) {
  return Object.fromEntries(
    PROJECT_TABS.map((spec) => [
      spec.id,
      projects.filter((project) => matchesProjectTab(project, spec)).length,
    ]),
  );
}

export function filterProjects(projects = [], { tab = "active", text = "", teamId = "all" } = {}) {
  const spec = PROJECT_TABS.find((t) => t.id === tab) ?? null;
  const needle = String(text ?? "").trim().toLowerCase();

  const filtered = projects.filter((p) => {
    if (!p || typeof p !== "object") return false;
    if (!projectMatchesTeam(p, teamId)) return false;
    if (!matchesProjectTab(p, spec)) return false;
    if (needle) {
      const healthLabel = projectHealthMeta(p.health)?.label ?? "";
      const msBlob = (p.milestones ?? []).map((m) => m?.name ?? "").join(" ");
      const teamBlob = (p.teamKeys ?? []).join(" ");
      const hay = `${p.name ?? ""} ${p.description ?? ""} ${p.statusName ?? ""} ${p.leadName ?? ""} ${teamBlob} ${p.health ?? ""} ${healthLabel} ${msBlob}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  return filtered.sort(compareProjectsByStatus);
}

function compareProjectsByStatus(a, b) {
  const ra = PROJECT_STATUS_RANK[projectStatusTypeOf(a)] ?? 6;
  const rb = PROJECT_STATUS_RANK[projectStatusTypeOf(b)] ?? 6;
  if (ra !== rb) return ra - rb;
  const pa = a.priority > 0 ? a.priority : 99;
  const pb = b.priority > 0 ? b.priority : 99;
  if (pa !== pb) return pa - pb;
  if (a.targetDate && !b.targetDate) return -1;
  if (!a.targetDate && b.targetDate) return 1;
  if (a.targetDate && b.targetDate && a.targetDate !== b.targetDate) {
    return String(a.targetDate).localeCompare(String(b.targetDate));
  }
  return String(a.name ?? "").localeCompare(String(b.name ?? ""));
}

export const INITIATIVE_PROJECT_SORTS = [
  { id: "status", label: "Status", icon: "proj-started" },
  { id: "name", label: "Name" },
];

/** Orders an initiative's linked projects; "status" keeps completed and canceled work last. */
export function sortInitiativeProjects(projects = [], sort = "status") {
  const list = (projects ?? []).filter((project) => project && typeof project === "object");
  if (sort === "name") {
    return list.sort((a, b) =>
      String(a.name ?? "").localeCompare(String(b.name ?? ""), undefined, { sensitivity: "base" }) || compareProjectsByStatus(a, b));
  }
  return list.sort(compareProjectsByStatus);
}

export function groupProjectsByStatus(projects = [], groupBy = "status") {
  if (!groupBy || groupBy === "none") {
    return [{ key: "all", label: null, statusType: null, projects }];
  }
  const map = new Map();
  for (const project of projects) {
    const statusType = projectStatusTypeOf(project);
    const label = project.statusName || PROJECT_STATUS_FALLBACK_LABEL[statusType] || "Other";
    const key = `${statusType || "other"}:${label}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        label,
        statusType: statusType || null,
        rank: PROJECT_STATUS_RANK[statusType] ?? 6,
        projects: [],
      });
    }
    map.get(key).projects.push(project);
  }
  if (map.size <= 1) {
    return [{ key: "all", label: null, statusType: null, projects }];
  }
  return [...map.values()]
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.label.localeCompare(b.label)))
    .map(({ key, label, statusType, projects: list }) => ({ key, label, statusType, projects: list }));
}

export function projectDateRangeLabel(startDate, targetDate) {
  const start = shortTargetDate(startDate);
  const target = shortTargetDate(targetDate);
  if (start && target) return `${start} → ${target}`;
  if (target) return target;
  if (start) return `Started ${start}`;
  return "";
}

export function isProjectOverdue(project, today = todayIso()) {
  if (!project?.targetDate || !isValidIsoDate(project.targetDate)) return false;
  const st = projectStatusTypeOf(project);
  if (st === "completed" || st === "canceled") return false;
  return project.targetDate < today;
}

export function completedStatusForWorkspace(projectStatuses = []) {
  return (projectStatuses ?? []).find((s) => s && String(s.type ?? "").toLowerCase() === "completed") ?? null;
}

export function reconcileRefreshedProjects(
  fetchedProjects = [],
  overridesMap = null,
  nowTs = Date.now(),
  refreshStartSeq = Number.MAX_SAFE_INTEGER,
  wsKey = null,
) {
  if (!(overridesMap instanceof Map) || overridesMap.size === 0) return fetchedProjects;
  for (const [id, entry] of overridesMap.entries()) {
    if (!entry) {
      overridesMap.delete(id);
      continue;
    }
    if (wsKey && entry.ws && entry.ws !== wsKey) continue;
    const seq = Number(entry.seq) || 0;
    const caughtUp = refreshStartSeq >= seq;
    if (caughtUp && !(entry.until > nowTs)) {
      overridesMap.delete(id);
    }
  }
  if (overridesMap.size === 0) return fetchedProjects;

  return fetchedProjects.map((item) => {
    const ov = overridesMap.get(item.id);
    if (!ov || !ov.patch || (wsKey && ov.ws && ov.ws !== wsKey)) return item;
    return {
      ...item,
      ...ov.patch,
      milestones: ov.patch.milestones?.length ? ov.patch.milestones : (item.milestones ?? []),
    };
  });
}

export function projectListKeyAction(key, picker = null, workspaceCount = 0) {
  if (picker) {
    if (key === "enter") return { type: "pick" };
    if (key === "escape") return { type: "close-picker" };
    if (MOVE_KEYS.has(key)) return { type: "move-picker", delta: MOVE_KEYS.get(key) };
  }
  if (key === "w" && workspaceCount > 1) return { type: "toggle-picker", picker: "workspace" };
  if (picker) return null;
  if (MOVE_KEYS.has(key)) return { type: "move", delta: MOVE_KEYS.get(key) };
  if (/^[1-5]$/.test(key)) return { type: "tab", tab: PROJECT_TABS[Number(key) - 1].id };
  const type = PROJECT_LIST_ACTIONS.get(key);
  return type ? { type } : null;
}

function issueMatchesTeam(issue, teamId, teamKey) {
  return !teamId || teamId === "all" || (issue.teamId ? issue.teamId === teamId : Boolean(teamKey && issue.team === teamKey));
}

export function projectMatchesTeam(project, teamId) {
  return !teamId || teamId === "all" || Boolean(
    project?.teamIds?.includes(teamId) || project?.teams?.some((team) => team.id === teamId),
  );
}

export function resolveActiveTeam(requestedTeamId, teams = []) {
  if (requestedTeamId === "all" || teams.some((team) => team.id === requestedTeamId)) return requestedTeamId;
  return teams[0]?.id ?? "all";
}

export function isTriageIssue(issue) {
  return issue?.stateType === "triage";
}

export function isSnoozedTriage(issue, nowMs = Date.now()) {
  return isTriageIssue(issue) && Date.parse(issue.snoozedUntilAt) > nowMs;
}

export function teamTriageIssues(issues, ws, teamId, nowMs = Date.now(), teamKey) {
  const active = [];
  const snoozed = [];
  for (const issue of issues) {
    if (!isTriageIssue(issue) || !issueMatchesTeam(issue, teamId, teamKey) || (ws !== "all" && issue.ws !== ws)) continue;
    (isSnoozedTriage(issue, nowMs) ? snoozed : active).push(issue);
  }
  const priority = (issue) => issue.priority > 0 ? issue.priority : 99;
  active.sort((a, b) => priority(a) - priority(b) || String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
  snoozed.sort((a, b) => Date.parse(a.snoozedUntilAt) - Date.parse(b.snoozedUntilAt));
  return { active, snoozed, total: active.length + snoozed.length };
}

export const SNOOZE_PRESETS = [
  { id: "tomorrow", label: "Tomorrow" },
  { id: "plus_3d", label: "+3d" },
  { id: "next_mon", label: "Next Mon" },
  { id: "clear", label: "Unsnooze" },
];

export function presetSnoozeIso(presetId, now = new Date()) {
  if (!["tomorrow", "plus_3d", "next_mon"].includes(presetId)) return null;
  const date = presetId === "plus_3d" ? addDaysIso(now, 3) : presetDueDate(presetId, now);
  if (!date) return null;
  return new Date(date + "T09:00:00").toISOString();
}

export function customViewsForTeam(customViews = [], teamId = "all") {
  return {
    teamViews: customViews.filter((view) => view.teamId === teamId),
    workspaceViews: customViews.filter((view) => !view.teamId),
  };
}

export function teamIconName(team) {
  const name = String(team?.icon ?? "").toLowerCase();
  if (name === "avatarempty" || name === "user") return "user";
  if (name === "ethereum") return "ethereum";
  return name.includes("diamond") ? "diamond" : "layers";
}

export function customViewUrl(orgSlug, view) {
  return orgSlug && view?.slugId ? "https://linear.app/" + encodeURIComponent(orgSlug) + "/view/" + encodeURIComponent(view.slugId) : null;
}
