// Pure Linear GraphQL queries, mutations, config parsing, and cache serialization.
// Zero Herdr host imports so `node --test` runs directly against this module.

export const API_URL = "https://api.linear.app/graphql";
export const PAGE_SIZE = 100;
export const MAX_PAGES = 10;
const REQUEST_TIMEOUT_MS = 15_000;

export const PRIORITIES = [
  { value: 0, label: "No priority", short: "None" },
  { value: 1, label: "Urgent", short: "Urgent" },
  { value: 2, label: "High", short: "High" },
  { value: 3, label: "Medium", short: "Med" },
  { value: 4, label: "Low", short: "Low" },
];

const STATE_TYPE_RANK = {
  triage: 0,
  backlog: 1,
  unstarted: 2,
  started: 3,
  completed: 4,
  canceled: 5,
};

const PROJECT_FIELDS = `id name url state color
      description progress
      startDate targetDate completedAt
      priority priorityLabel health
      status { id name type color position }
      lead { id name }
      teams(first: 10) { nodes { id key name } }
      projectMilestones(first: 10) {
        nodes { id name targetDate sortOrder status progress }
      }`;

// Linear rejects queries above 10,000 complexity points. With 50 teams (each
// carrying 50 members + 50 states) plus the first projects page this query
// measured 10,107.5, so the first teams page stays at 25; TEAMS_PAGE_QUERY
// (measured ~7,100 on its own) fetches any remaining teams.
export const METADATA_TEAMS_PAGE_SIZE = 25;

export const METADATA_QUERY = `query WorkspaceMeta($teamsAfter: String, $projectsAfter: String) {
  viewer { id name }
  organization { id name urlKey }
  teams(first: ${METADATA_TEAMS_PAGE_SIZE}, after: $teamsAfter) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id key name icon color triageEnabled description
      members(first: 50) { pageInfo { hasNextPage } nodes { id } }
      states(first: 50) { nodes { id name type color position } }
    }
  }
  projectStatuses { nodes { id name type color position } }
  projects(first: 50, after: $projectsAfter) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ${PROJECT_FIELDS}
    }
  }
}`;

export const TEAMS_PAGE_QUERY = `query TeamsPage($after: String!) {
  teams(first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id key name icon color triageEnabled description
      members(first: 50) { pageInfo { hasNextPage } nodes { id } }
      states(first: 50) { nodes { id name type color position } }
    }
  }
}`;

export const PROJECTS_PAGE_QUERY = `query ProjectsPage($after: String!) {
  projects(first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ${PROJECT_FIELDS}
    }
  }
}`;

const ISSUE_FIELDS = `id identifier title url branchName priority priorityLabel createdAt updatedAt dueDate snoozedUntilAt description
      creator { name displayName }
      assignee { id isMe name }
      project { id name }
      projectMilestone { id name }
      parent { id identifier title url }
      children(first: 12) { nodes { id identifier title url state { name type color } } }
      state { id name type color }
      team { id key name }
      labels(first: 8) { nodes { id name color } }`;

export const ISSUES_QUERY = `query OpenIssues($first: Int!, $after: String) {
  issues(first: $first, after: $after, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ${ISSUE_FIELDS}
    }
  }
}`;

export const LOOKUP_ISSUE_BY_TEAM_NUMBER_QUERY = `query LookupIssueByTeamNumber($teamKey: String!, $number: Float!) {
  issues(first: 20, includeArchived: true, filter: { number: { eq: $number }, team: { key: { eqIgnoreCase: $teamKey } } }) {
    nodes {
      ${ISSUE_FIELDS}
    }
  }
}`;

export const LOOKUP_ISSUE_BY_NUMBER_QUERY = `query LookupIssueByNumber($number: Float!) {
  issues(first: 20, includeArchived: true, filter: { number: { eq: $number } }) {
    nodes {
      ${ISSUE_FIELDS}
    }
  }
}`;

export const ISSUE_DETAIL_QUERY = `query IssueDetail($id: String!, $commentsAfter: String) {
  issue(id: $id) {
    id updatedAt description dueDate snoozedUntilAt
    project { id name }
    projectMilestone { id name }
    comments(first: 50, after: $commentsAfter) {
      pageInfo { hasNextPage endCursor }
      nodes { id body createdAt user { id name } }
    }
  }
}`;

export const ISSUE_COMMENTS_PAGE_QUERY = `query IssueCommentsPage($id: String!, $after: String!) {
  issue(id: $id) {
    comments(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { id body createdAt user { id name } }
    }
  }
}`;

export const PROJECT_MILESTONES_QUERY = `query ProjectMilestones($id: String!, $after: String) {
  project(id: $id) {
    projectMilestones(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { id name description targetDate sortOrder status progress }
    }
  }
}`;

export const PROJECT_DETAIL_QUERY = `query ProjectDetail($id: String!) {
  project(id: $id) {
    id name url state color description content progress scope
    startDate targetDate completedAt
    priority priorityLabel health
    status { id name type color position }
    lead { id name }
    teams(first: 15) { nodes { id key name } }
    projectMilestones(first: 100) {
      pageInfo { hasNextPage endCursor }
      nodes { id name description targetDate sortOrder status progress }
    }
    projectUpdates(first: 5) {
      nodes { id body health createdAt user { id name } }
    }
  }
}`;

export const UPDATE_PROJECT_MUTATION = `mutation UpdateProject($id: String!, $input: ProjectUpdateInput!) {
  projectUpdate(id: $id, input: $input) {
    success
    project {
      ${PROJECT_FIELDS}
    }
  }
}`;

export const UPDATE_ISSUE_MUTATION = `mutation UpdateIssue($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) {
    success
    issue {
      ${ISSUE_FIELDS}
    }
  }
}`;

export const REMINDER_MUTATION = `mutation SetIssueReminder($id: String!, $reminderAt: DateTime!) {
  issueReminder(id: $id, reminderAt: $reminderAt) {
    success
  }
}`;

export const CREATE_ISSUE_MUTATION = `mutation CreateIssue($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue {
      id identifier title url branchName priority priorityLabel createdAt updatedAt dueDate snoozedUntilAt description
      creator { name displayName }
      assignee { id isMe name }
      project { id name }
      parent { id identifier title url }
      children(first: 12) { nodes { id identifier title url state { name type color } } }
      state { id name type color }
      team { id key name }
      labels(first: 8) { nodes { id name color } }
    }
  }
}`;

export const CREATE_COMMENT_MUTATION = `mutation CreateComment($input: CommentCreateInput!) {
  commentCreate(input: $input) {
    success
    comment {
      id body createdAt
      user { id name }
    }
  }
}`;

export function isValidEnvVarName(name) {
  return typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name.trim());
}

export function buildPwshEnvLookupArgs(varNames = []) {
  const valid = varNames.map((v) => String(v ?? "").trim()).filter(isValidEnvVarName);
  if (!valid.length) return null;
  const quotedList = valid.map((n) => `'${n}'`).join(",");
  return [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `foreach ($n in @(${quotedList})) { $v = (Get-Item -LiteralPath "Env:$n" -ErrorAction SilentlyContinue).Value; if ($v) { Write-Host -NoNewline $v; break } }`,
  ];
}

export function isWindowsPath(p) {
  const s = String(p ?? "").trim();
  return (
    /^[A-Za-z]:(?:[\\/]|$)/.test(s) ||
    s.startsWith("\\\\") ||
    /^\/\/[^/]/.test(s) ||
    s.startsWith("~\\")
  );
}

export function normPath(p) {
  const s = String(p ?? "").trim();
  if (!s) return "";
  if (isWindowsPath(s)) {
    const slashed = s.replace(/\\/g, "/");
    return /^[A-Za-z]:\/$/.test(slashed) ? slashed : slashed.replace(/\/+$/, "");
  }
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

export function pathIdentity(p) {
  const clean = normPath(p);
  if (!clean) return "";
  return isWindowsPath(clean) ? clean.toLowerCase() : clean;
}

export function expandHome(rawPath, homeDir) {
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

export function parseEnvKeyFromDotenv(text, varName = "LINEAR_API_KEY") {
  if (typeof text !== "string" || !text || !isValidEnvVarName(varName)) return null;
  const cleanVar = varName.trim();
  let matched = null;
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!m || m[1] !== cleanVar) continue;
    let val = m[2].trim();
    const dq = /^"([^"]*)"/.exec(val);
    const sq = /^'([^']*)'/.exec(val);
    if (dq) {
      val = dq[1].trim();
    } else if (sq) {
      val = sq[1].trim();
    } else {
      const commentMatch = /\s+#/.exec(val);
      if (commentMatch) val = val.slice(0, commentMatch.index).trim();
    }
    matched = val || null;
  }
  return matched;
}

const RESERVED_OBJ_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function parseConfig(text, homeDir) {
  if (text == null || String(text).trim() === "") {
    return { apiKey: null, workspaces: {}, repos: {}, projects: {}, repoChoices: [] };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { apiKey: null, workspaces: {}, repos: {}, projects: {}, repoChoices: [], error: "linear.json is not valid JSON" };
  }
  const apiKey = typeof raw?.apiKey === "string" && raw.apiKey.trim() ? raw.apiKey.trim() : null;
  const workspaces = {};
  for (const [wsId, spec] of Object.entries(raw?.workspaces ?? {})) {
    if (!spec || typeof spec !== "object") continue;
    const id = wsId.trim().toLowerCase();
    if (!id || RESERVED_OBJ_KEYS.has(id)) continue;
    const rawEnvVar = typeof spec.envVar === "string" ? spec.envVar.trim() : "";
    if (rawEnvVar && !isValidEnvVarName(rawEnvVar)) {
      return { apiKey: null, workspaces: {}, repos: {}, projects: {}, repoChoices: [], error: `Invalid envVar name in linear.json: ${rawEnvVar}` };
    }
    workspaces[id] = {
      id,
      label: typeof spec.label === "string" && spec.label.trim() ? spec.label.trim() : wsId,
      apiKey: typeof spec.apiKey === "string" && spec.apiKey.trim() ? spec.apiKey.trim() : null,
      envVar: rawEnvVar || null,
      dotenv: typeof spec.dotenv === "string" && spec.dotenv.trim() ? expandHome(spec.dotenv, homeDir) : null,
    };
  }
  const repos = {};
  const extraRepoArrayChoices = [];
  for (const [team, folder] of Object.entries(raw?.repos ?? {})) {
    const key = team.trim().toUpperCase();
    if (!key || RESERVED_OBJ_KEYS.has(key.toLowerCase())) continue;
    if (typeof folder === "string" && folder.trim()) {
      repos[key] = expandHome(folder, homeDir);
    } else if (Array.isArray(folder)) {
      const paths = folder.filter((f) => typeof f === "string" && f.trim()).map((f) => expandHome(f, homeDir));
      if (paths.length) {
        repos[key] = paths[0];
        extraRepoArrayChoices.push(...paths);
      }
    }
  }
  const projects = {};
  for (const [projName, folder] of Object.entries(raw?.projects ?? {})) {
    const key = projName.trim().toLowerCase();
    if (!key || RESERVED_OBJ_KEYS.has(key)) continue;
    if (typeof folder === "string" && folder.trim()) {
      projects[key] = expandHome(folder, homeDir);
    }
  }
  const choices = Array.isArray(raw?.repoChoices) ? raw.repoChoices : [];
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
  for (const f of choices) {
    if (typeof f !== "string" || !f.trim()) continue;
    pushChoice(expandHome(f, homeDir));
  }
  for (const mapped of [...Object.values(repos), ...extraRepoArrayChoices, ...Object.values(projects)]) {
    pushChoice(mapped);
  }
  return { apiKey, workspaces, repos, projects, repoChoices };
}

export function repoOptions(start, choices = []) {
  const startNorm = start?.cwd ? { ...start, cwd: normPath(start.cwd) } : start;
  const options = startNorm?.cwd ? [startNorm] : [];
  for (const cwd of choices) {
    const clean = normPath(cwd);
    const cleanId = pathIdentity(clean);
    if (clean && !options.some((o) => pathIdentity(o.cwd) === cleanId && !o.on)) {
      options.push({ cwd: clean, on: null });
    }
  }
  return options;
}

const isAuthError = (message) => /authenticat|invalid.*token|unauthorized/i.test(message ?? "");

export function linearError(status, body) {
  if (status === 401 || status === 403) return "Invalid or unauthorized Linear API key";
  try {
    const message = JSON.parse(body)?.errors?.[0]?.message;
    if (message) return isAuthError(message) ? "Invalid Linear API key" : message;
  } catch {
    // ignore non-JSON body
  }
  return `Linear HTTP ${status}`;
}

export function sortWorkflowStates(states = []) {
  return [...states]
    .filter((s) => Boolean(s && typeof s === "object"))
    .sort((a, b) => {
      const ra = STATE_TYPE_RANK[a.type] ?? 99;
      const rb = STATE_TYPE_RANK[b.type] ?? 99;
      if (ra !== rb) return ra - rb;
      return (a.position ?? 0) - (b.position ?? 0);
    });
}

function normalizeTeamNode(t) {
  if (!t || typeof t !== "object" || !t.id) return null;
  const states = sortWorkflowStates(t.states?.nodes ?? []).map((s) => ({
    id: s.id,
    name: s.name ?? "",
    type: s.type ?? "",
    color: s.color ?? null,
    position: s.position ?? 0,
  }));
  const doneStateId = states.find((s) => s.type === "completed")?.id ?? null;
  const defaultTodoStateId =
    states.find((s) => s.type === "unstarted")?.id ??
    states.find((s) => s.type === "backlog")?.id ??
    states.find((s) => !["triage", "completed", "canceled"].includes(s.type))?.id ??
    states[0]?.id ??
    null;
  return {
    id: t.id,
    key: t.key ?? "",
    name: t.name ?? t.key ?? "",
    icon: t.icon ?? null,
    color: t.color ?? null,
    triageEnabled: Boolean(t.triageEnabled),
    description: t.description ?? "",
    memberCount: Array.isArray(t.members?.nodes) ? t.members.nodes.length : (Number.isFinite(t.memberCount) ? t.memberCount : null),
    membersTruncated: Boolean(t.members?.pageInfo?.hasNextPage ?? t.membersTruncated),
    triageStateId: states.find((s) => s.type === "triage")?.id ?? null,
    backlogStateId: states.find((s) => s.type === "backlog")?.id ?? null,
    canceledStateId: states.find((s) => s.type === "canceled")?.id ?? null,
    states,
    doneStateId,
    defaultTodoStateId,
  };
}

export function sortProjectStatuses(statuses = []) {
  return [...statuses]
    .filter((s) => Boolean(s && typeof s === "object" && s.id))
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.name ?? "").localeCompare(String(b.name ?? "")))
    .map((s) => ({
      id: s.id,
      name: s.name ?? "",
      type: String(s.type ?? "").toLowerCase(),
      color: s.color ?? null,
      position: s.position ?? 0,
    }));
}

const PROJECT_HEALTHS = new Set(["onTrack", "atRisk", "offTrack"]);

function normalizeMilestoneNode(m) {
  return {
    id: m.id,
    name: m.name ?? "",
    targetDate: m.targetDate ?? null,
    sortOrder: Number.isFinite(m.sortOrder) ? m.sortOrder : 0,
    status: m.status ?? null,
    progress: Number.isFinite(m.progress) ? m.progress : 0,
    description: m.description ?? null,
  };
}

export function normalizeProjectNode(p) {
  if (!p || typeof p !== "object" || !p.id) return null;
  const teamNodes = (p.teams?.nodes ?? []).filter((t) => Boolean(t && typeof t === "object"));
  const progress = Number.isFinite(p.progress) ? Math.max(0, Math.min(1, p.progress)) : 0;
  const milestones = (p.projectMilestones?.nodes ?? [])
    .filter((m) => Boolean(m && typeof m === "object" && m.id && m.name))
    .map(normalizeMilestoneNode)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    id: p.id,
    name: p.name ?? "",
    url: p.url ?? "",
    color: p.color ?? null,
    description: p.description ?? "",
    progress,
    progressAvailable: Number.isFinite(p.progress),
    startDate: p.startDate ?? null,
    targetDate: p.targetDate ?? null,
    completedAt: p.completedAt ?? null,
    priority: Number.isFinite(p.priority) ? p.priority : 0,
    priorityLabel: p.priorityLabel ?? "",
    health: PROJECT_HEALTHS.has(p.health) ? p.health : null,
    statusId: p.status?.id ?? null,
    statusName: p.status?.name ?? (p.state ?? ""),
    statusType: String(p.status?.type ?? p.state ?? "").toLowerCase(),
    statusColor: p.status?.color ?? null,
    state: p.status?.type ?? p.state ?? "",
    leadId: p.lead?.id ?? null,
    leadName: p.lead?.name ?? null,
    teamKeys: teamNodes.map((t) => t.key).filter(Boolean),
    teamIds: teamNodes.map((t) => t.id).filter(Boolean),
    teams: teamNodes.map((t) => ({ id: t.id, key: t.key ?? "", name: t.name ?? t.key ?? "" })),
    milestones,
  };
}

const isClosedProject = (p) => p.statusType === "completed" || p.statusType === "canceled";

export function parseWorkspaceMeta(json, wsKey = "personal", fallbackLabel = null, extraTeams = [], extraProjects = []) {
  const message = json?.errors?.[0]?.message;
  if (message) throw new Error(isAuthError(message) ? "Invalid Linear API key" : message);
  const data = json?.data ?? {};
  const teamById = new Map();
  for (const rawT of [...(data.teams?.nodes ?? []), ...extraTeams]) {
    const norm = normalizeTeamNode(rawT);
    if (norm?.id) teamById.set(norm.id, norm);
  }
  const teams = [...teamById.values()];
  const projById = new Map();
  for (const rawP of [...(data.projects?.nodes ?? []), ...extraProjects]) {
    const normP = normalizeProjectNode(rawP);
    if (normP?.id) projById.set(normP.id, normP);
  }
  const allProjects = [...projById.values()].sort((a, b) => a.name.localeCompare(b.name));
  const projects = allProjects.filter((p) => !isClosedProject(p));
  const projectStatuses = sortProjectStatuses(data.projectStatuses?.nodes ?? []);

  return {
    ws: wsKey,
    label: fallbackLabel || data.organization?.name || (wsKey === "personal" ? "Personal" : wsKey),
    orgName: data.organization?.name ?? "",
    orgSlug: data.organization?.urlKey ?? "",
    viewerId: data.viewer?.id ?? null,
    viewerName: data.viewer?.name ?? "",
    teams,
    projects,
    allProjects,
    projectStatuses,
    issuesTruncated: false,
  };
}

function issueCreatorName(n) {
  if (typeof n.creator?.displayName === "string" && n.creator.displayName) return n.creator.displayName;
  if (typeof n.creator?.name === "string" && n.creator.name) return n.creator.name;
  return typeof n.creatorName === "string" ? n.creatorName : null;
}

export function normalizeIssueNode(n, wsKey = "personal", meta = null) {
  if (!n || typeof n !== "object" || !n.id) return null;
  const teamKey = n.team?.key ?? "";
  const teamId = n.team?.id ?? null;
  const teamMeta = meta?.teams?.find((t) => (teamId && t.id === teamId) || (teamKey && t.key === teamKey)) ?? null;
  const inlineStates = (n.team?.states?.nodes ?? []).filter((s) => Boolean(s && typeof s === "object"));
  const doneStateId =
    teamMeta?.doneStateId ??
    inlineStates.find((s) => s.type === "completed")?.id ??
    null;

  return {
    id: n.id,
    ws: wsKey,
    identifier: n.identifier ?? "",
    title: n.title ?? "",
    url: n.url ?? "",
    branchName: n.branchName ?? null,
    priority: n.priority ?? 0,
    priorityLabel: n.priorityLabel ?? (PRIORITIES.find((p) => p.value === (n.priority ?? 0))?.label ?? ""),
    createdAt: n.createdAt ?? "",
    updatedAt: n.updatedAt ?? "",
    dueDate: n.dueDate ?? null,
    snoozedUntilAt: n.snoozedUntilAt ?? null,
    reminderAt: n.reminderAt ?? null,
    description: n.description ?? null,
    isMe: Boolean(n.assignee?.isMe),
    assigneeId: n.assignee?.id ?? null,
    assigneeName: n.assignee?.name ?? null,
    creatorName: issueCreatorName(n),
    projectId: n.project?.id ?? null,
    project: n.project?.name ?? null,
    milestoneId: n.projectMilestone?.id ?? null,
    milestone: n.projectMilestone?.name ?? null,
    parent:
      n.parent && typeof n.parent === "object" && n.parent.id
        ? { id: n.parent.id, identifier: n.parent.identifier ?? "", title: n.parent.title ?? "", url: n.parent.url ?? "" }
        : null,
    children: (n.children?.nodes ?? [])
      .filter((c) => Boolean(c && typeof c === "object" && c.id))
      .map((c) => ({
        id: c.id,
        identifier: c.identifier ?? "",
        title: c.title ?? "",
        url: c.url ?? "",
        state: c.state?.name ?? "",
        stateType: c.state?.type ?? "",
        stateColor: c.state?.color ?? null,
      })),
    stateId: n.state?.id ?? null,
    state: n.state?.name ?? "",
    stateType: n.state?.type ?? "",
    stateColor: n.state?.color ?? null,
    doneStateId,
    teamId,
    team: teamKey,
    teamName: n.team?.name ?? teamKey,
    labels: (n.labels?.nodes ?? [])
      .filter((l) => Boolean(l && typeof l === "object" && (l.id || l.name)))
      .map((l) => ({ id: l.id ?? l.name, name: l.name ?? "", color: l.color ?? null })),
  };
}

export function parseIssues(json, wsKey = "personal", meta = null) {
  const message = json?.errors?.[0]?.message;
  if (message) throw new Error(isAuthError(message) ? "Invalid Linear API key" : message);
  return (json?.data?.issues?.nodes ?? [])
    .map((n) => normalizeIssueNode(n, wsKey, meta))
    .filter(Boolean);
}

export function parseIssueComments(json, extraCommentNodes = []) {
  const message = json?.errors?.[0]?.message;
  if (message) throw new Error(isAuthError(message) ? "Invalid Linear API key" : message);
  const issue = json?.data?.issue;
  if (!issue || typeof issue !== "object") {
    return { hasIssue: false, updatedAt: null, description: null, dueDate: null, snoozedUntilAt: null, comments: [] };
  }
  const byId = new Map();
  for (const c of [...(issue.comments?.nodes ?? []), ...extraCommentNodes]) {
    if (!c || typeof c !== "object" || !c.id) continue;
    byId.set(c.id, {
      id: c.id,
      body: c.body ?? "",
      createdAt: c.createdAt ?? "",
      author: c.user?.name ?? "Unknown",
    });
  }
  const comments = [...byId.values()].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return {
    hasIssue: true,
    updatedAt: issue.updatedAt ?? null,
    description: issue.description ?? null,
    dueDate: issue.dueDate ?? null,
    snoozedUntilAt: issue.snoozedUntilAt ?? null,
    projectId: issue.project?.id ?? null,
    project: issue.project?.name ?? null,
    milestoneId: issue.projectMilestone?.id ?? null,
    milestone: issue.projectMilestone?.name ?? null,
    comments,
  };
}

export function nextCursor(json) {
  const info = json?.data?.issues?.pageInfo;
  return info?.hasNextPage && info.endCursor ? info.endCursor : null;
}

export async function graphqlRequest(
  apiKey,
  query,
  variables = {},
  fetchImpl = fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
  scheduleTimeout = null,
) {
  if (!apiKey) throw new Error("Missing Linear API key");
  const requestTask = (async () => {
    const res = await fetchImpl(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: apiKey },
      body: JSON.stringify({ query, variables }),
    });
    const text = await res.text();
    return { r: res, body: text };
  })();
  let r;
  let body;
  if (typeof scheduleTimeout === "function" && timeoutMs > 0) {
    let cancelTimer = null;
    const timeoutPromise = new Promise((_, reject) => {
      cancelTimer = scheduleTimeout(timeoutMs, () => {
        reject(new Error("Linear API request timed out"));
      });
    });
    try {
      ({ r, body } = await Promise.race([requestTask, timeoutPromise]));
    } catch (err) {
      requestTask.catch(() => {});
      throw err;
    } finally {
      if (typeof cancelTimer === "function") cancelTimer();
    }
  } else {
    ({ r, body } = await requestTask);
  }
  if (!r.ok) throw new Error(linearError(r.status, body));
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error("Invalid JSON response from Linear");
  }
  const message = json?.errors?.[0]?.message;
  if (message) throw new Error(isAuthError(message) ? "Invalid Linear API key" : message);
  return json;
}

const INITIATIVES_QUERY = `query WorkspaceInitiatives($after: String) {
  initiatives(first: 25, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name status
      projects(first: 25) { pageInfo { hasNextPage endCursor } nodes { id } }
    }
  }
}`;

const INITIATIVE_PROJECTS_QUERY = `query InitiativeProjects($id: String!, $after: String!) {
  initiative(id: $id) {
    projects(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes { id } }
  }
}`;

function cleanInitiatives(rows) {
  const result = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row?.id !== "string" || !row.id || typeof row.name !== "string" || !row.name.trim()) continue;
    const ids = Array.isArray(row.projectIds) ? row.projectIds : [];
    result.set(row.id, {
      id: row.id,
      name: row.name.trim(),
      status: typeof row.status === "string" ? row.status : "",
      projectIds: [...new Set(ids.filter((id) => typeof id === "string" && id))],
    });
  }
  return [...result.values()];
}

// Keep this query separate so lack of initiative access cannot break issue or project refresh.
export async function fetchInitiatives(apiKey, fetchImpl = fetch, scheduleTimeout = null) {
  const deadline = Date.now() + 5000;
  const load = async (query, variables) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Initiative refresh timed out");
    return graphqlRequest(apiKey, query, variables, fetchImpl, remaining, scheduleTimeout);
  };
  const collect = async (first, next) => {
    const nodes = [];
    const seen = new Set();
    let page = first;
    while (true) {
      if (!Array.isArray(page?.nodes)) throw new Error("Invalid initiative page");
      nodes.push(...page.nodes);
      if (!page.pageInfo?.hasNextPage) return nodes;
      const cursor = page.pageInfo.endCursor;
      if (!cursor || seen.has(cursor) || seen.size >= MAX_PAGES - 1) throw new Error("Incomplete initiative data");
      seen.add(cursor);
      page = await next(cursor);
    }
  };
  const getPage = async (after) => (await load(INITIATIVES_QUERY, { after })).data?.initiatives;
  const rows = await collect(await getPage(null), getPage);
  const result = [];
  for (const row of rows) {
    const projects = await collect(row.projects, async (after) =>
      (await load(INITIATIVE_PROJECTS_QUERY, { id: row.id, after })).data?.initiative?.projects);
    result.push({ ...row, projectIds: projects.map((project) => project?.id) });
  }
  return cleanInitiatives(result);
}

export async function fetchWorkspaceBundle(
  apiKey,
  wsKey,
  fallbackLabel = null,
  fetchImpl = fetch,
  scheduleTimeout = null,
) {
  let aborted = false;
  const metaLoader = (async () => {
    try {
      const first = await graphqlRequest(
        apiKey,
        METADATA_QUERY,
        { teamsAfter: null, projectsAfter: null },
        fetchImpl,
        REQUEST_TIMEOUT_MS,
        scheduleTimeout,
      );
      const extraTeams = [];
      let tCursor = first?.data?.teams?.pageInfo?.hasNextPage ? first.data.teams.pageInfo.endCursor : null;
      for (let i = 0; i < MAX_PAGES && tCursor && !aborted; i++) {
        const tj = await graphqlRequest(
          apiKey,
          TEAMS_PAGE_QUERY,
          { after: tCursor },
          fetchImpl,
          REQUEST_TIMEOUT_MS,
          scheduleTimeout,
        );
        extraTeams.push(...(tj?.data?.teams?.nodes ?? []));
        tCursor = tj?.data?.teams?.pageInfo?.hasNextPage ? tj.data.teams.pageInfo.endCursor : null;
      }
      const extraProjects = [];
      let pCursor = first?.data?.projects?.pageInfo?.hasNextPage ? first.data.projects.pageInfo.endCursor : null;
      for (let i = 0; i < MAX_PAGES && pCursor && !aborted; i++) {
        const pj = await graphqlRequest(
          apiKey,
          PROJECTS_PAGE_QUERY,
          { after: pCursor },
          fetchImpl,
          REQUEST_TIMEOUT_MS,
          scheduleTimeout,
        );
        extraProjects.push(...(pj?.data?.projects?.nodes ?? []));
        pCursor = pj?.data?.projects?.pageInfo?.hasNextPage ? pj.data.projects.pageInfo.endCursor : null;
      }
      return parseWorkspaceMeta(first, wsKey, fallbackLabel, extraTeams, extraProjects);
    } catch (err) {
      aborted = true;
      throw err;
    }
  })();

  const issuesLoader = (async () => {
    try {
      const pages = [];
      let after = null;
      let truncated = false;
      for (let page = 0; page < MAX_PAGES && !aborted; page++) {
        const json = await graphqlRequest(
          apiKey,
          ISSUES_QUERY,
          { first: PAGE_SIZE, after },
          fetchImpl,
          REQUEST_TIMEOUT_MS,
          scheduleTimeout,
        );
        pages.push(json);
        const info = json?.data?.issues?.pageInfo;
        after = nextCursor(json);
        if (!after) {
          if (info?.hasNextPage) truncated = true;
          break;
        }
        if (page + 1 === MAX_PAGES) truncated = true;
      }
      return { pages, truncated };
    } catch (err) {
      aborted = true;
      throw err;
    }
  })();

  const initiatives = fetchInitiatives(apiKey, fetchImpl, scheduleTimeout).catch(() => []);
  const customViews = fetchCustomViews(apiKey, fetchImpl, scheduleTimeout)
    .then((rows) => ({ rows, unavailable: false }))
    .catch(() => ({ rows: [], unavailable: true }));
  const [meta, { pages, truncated }, initiativeRows, viewResult] = await Promise.all([metaLoader, issuesLoader, initiatives, customViews]);
  meta.customViews = viewResult.rows;
  meta.customViewsUnavailable = viewResult.unavailable;
  meta.initiatives = initiativeRows;
  meta.issuesTruncated = truncated;
  const byIssueId = new Map();
  for (const json of pages) {
    for (const item of parseIssues(json, wsKey, meta)) {
      const prev = byIssueId.get(item.id);
      if (!prev || String(item.updatedAt ?? "") >= String(prev.updatedAt ?? "")) {
        byIssueId.set(item.id, item);
      }
    }
  }
  return { meta, issues: [...byIssueId.values()] };
}

export async function lookupIssuesByNumber(
  apiKey,
  { teamKey = null, number } = {},
  wsKey = "personal",
  meta = null,
  fetchImpl = fetch,
  scheduleTimeout = null,
) {
  const num = Number(number);
  if (!Number.isSafeInteger(num) || num <= 0) return [];
  const cleanTeam = typeof teamKey === "string" && teamKey.trim() ? teamKey.trim().toUpperCase() : null;
  const query = cleanTeam ? LOOKUP_ISSUE_BY_TEAM_NUMBER_QUERY : LOOKUP_ISSUE_BY_NUMBER_QUERY;
  const variables = cleanTeam ? { teamKey: cleanTeam, number: num } : { number: num };
  const json = await graphqlRequest(apiKey, query, variables, fetchImpl, REQUEST_TIMEOUT_MS, scheduleTimeout);
  return parseIssues(json, wsKey, meta);
}

export async function fetchIssueDetail(apiKey, issueId, fetchImpl = fetch, scheduleTimeout = null) {
  const first = await graphqlRequest(
    apiKey,
    ISSUE_DETAIL_QUERY,
    { id: issueId, commentsAfter: null },
    fetchImpl,
    REQUEST_TIMEOUT_MS,
    scheduleTimeout,
  );
  const extraComments = [];
  let cursor = first?.data?.issue?.comments?.pageInfo?.hasNextPage
    ? first.data.issue.comments.pageInfo.endCursor
    : null;
  for (let page = 0; page < 20 && cursor; page++) {
    const next = await graphqlRequest(
      apiKey,
      ISSUE_COMMENTS_PAGE_QUERY,
      { id: issueId, after: cursor },
      fetchImpl,
      REQUEST_TIMEOUT_MS,
      scheduleTimeout,
    );
    extraComments.push(...(next?.data?.issue?.comments?.nodes ?? []));
    const info = next?.data?.issue?.comments?.pageInfo;
    cursor = info?.hasNextPage && info.endCursor ? info.endCursor : null;
  }
  return parseIssueComments(first, extraComments);
}

export async function fetchProjectMilestones(apiKey, projectId, fetchImpl = fetch, scheduleTimeout = null) {
  const milestones = [];
  let after = null;
  do {
    const json = await graphqlRequest(
      apiKey, PROJECT_MILESTONES_QUERY, { id: projectId, after }, fetchImpl, REQUEST_TIMEOUT_MS, scheduleTimeout,
    );
    const connection = json?.data?.project?.projectMilestones;
    if (!connection) throw new Error("Milestones unavailable");
    milestones.push(...(connection.nodes ?? []).filter((node) => node?.id && node.name));
    after = connection.pageInfo?.hasNextPage ? connection.pageInfo.endCursor : null;
  } while (after);
  return milestones;
}

export async function fetchProjectDetail(apiKey, projectId, fetchImpl = fetch, scheduleTimeout = null) {
  const json = await graphqlRequest(
    apiKey, PROJECT_DETAIL_QUERY, { id: projectId }, fetchImpl, REQUEST_TIMEOUT_MS, scheduleTimeout,
  );
  const project = json?.data?.project;
  if (!project || typeof project !== "object") throw new Error("Project unavailable");
  const conn = project.projectMilestones;
  const rawMilestones = [...(conn?.nodes ?? [])];
  let after = conn?.pageInfo?.hasNextPage && conn.pageInfo.endCursor ? conn.pageInfo.endCursor : null;
  for (let page = 0; page < 20 && after; page++) {
    const next = await graphqlRequest(
      apiKey, PROJECT_MILESTONES_QUERY, { id: projectId, after }, fetchImpl, REQUEST_TIMEOUT_MS, scheduleTimeout,
    );
    const c = next?.data?.project?.projectMilestones;
    rawMilestones.push(...(c?.nodes ?? []));
    after = c?.pageInfo?.hasNextPage && c.pageInfo.endCursor ? c.pageInfo.endCursor : null;
  }
  const normalized = normalizeProjectNode({ ...project, projectMilestones: { nodes: rawMilestones } });
  const updates = (project.projectUpdates?.nodes ?? [])
    .filter((u) => Boolean(u && typeof u === "object" && u.id))
    .map((u) => ({
      id: u.id,
      body: u.body ?? "",
      health: PROJECT_HEALTHS.has(u.health) ? u.health : null,
      createdAt: u.createdAt ?? "",
      author: u.user?.name ?? "Unknown",
    }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return {
    ...normalized,
    content: typeof project.content === "string" ? project.content : "",
    scope: Number.isFinite(project.scope) ? project.scope : null,
    updates,
  };
}

export async function updateProjectFields(apiKey, projectId, input, fetchImpl = fetch, scheduleTimeout = null) {
  const json = await graphqlRequest(
    apiKey, UPDATE_PROJECT_MUTATION, { id: projectId, input }, fetchImpl, REQUEST_TIMEOUT_MS, scheduleTimeout,
  );
  const res = json?.data?.projectUpdate;
  if (!res?.success || !res?.project) throw new Error("Linear rejected projectUpdate");
  const normalized = normalizeProjectNode(res.project);
  if (!normalized) throw new Error("Linear returned an invalid project payload");
  return normalized;
}

export async function updateIssueFields(
  apiKey,
  issueId,
  input,
  wsKey = "personal",
  meta = null,
  fetchImpl = fetch,
  scheduleTimeout = null,
) {
  const json = await graphqlRequest(
    apiKey,
    UPDATE_ISSUE_MUTATION,
    { id: issueId, input },
    fetchImpl,
    REQUEST_TIMEOUT_MS,
    scheduleTimeout,
  );
  const updated = json?.data?.issueUpdate?.issue;
  if (!json?.data?.issueUpdate?.success || !updated) {
    throw new Error("Linear rejected issueUpdate");
  }
  const normalized = normalizeIssueNode(updated, wsKey, meta);
  if (!normalized) throw new Error("Linear returned an invalid issue payload");
  return normalized;
}

export async function setIssueDueAndReminder(
  apiKey,
  issueId,
  { dueDate, reminderAt },
  wsKey = "personal",
  meta = null,
  fetchImpl = fetch,
  scheduleTimeout = null,
) {
  // Linear's `snoozedUntilAt` on Issue is Triage Snooze, NOT `issueReminder`.
  // `issueReminder(id, reminderAt: DateTime!)` schedules/replaces a future reminder; Linear exposes no GraphQL cancel mutation.
  const input = { dueDate: dueDate ?? null };
  let patched = await updateIssueFields(apiKey, issueId, input, wsKey, meta, fetchImpl, scheduleTimeout);
  let reminderScheduled = false;
  let reminderWarning = null;
  if (dueDate && reminderAt) {
    try {
      const remJson = await graphqlRequest(
        apiKey,
        REMINDER_MUTATION,
        { id: issueId, reminderAt },
        fetchImpl,
        REQUEST_TIMEOUT_MS,
        scheduleTimeout,
      );
      if (remJson?.data?.issueReminder?.success) {
        reminderScheduled = true;
        if (patched) patched = { ...patched, reminderAt };
      } else {
        if (patched) patched = { ...patched, reminderAt: null };
        reminderWarning = "Due date saved, but Linear rejected issueReminder";
      }
    } catch (err) {
      if (patched) patched = { ...patched, reminderAt: null };
      reminderWarning = `Due date saved, but reminder failed: ${err.message ?? err}`;
    }
  } else if (patched) {
    patched = { ...patched, reminderAt: null };
  }
  return patched ? { ...patched, reminderScheduled, reminderWarning, reminderMutated: true } : null;
}

export async function createLinearIssue(
  apiKey,
  input,
  reminderAt = null,
  wsKey = "personal",
  meta = null,
  fetchImpl = fetch,
  scheduleTimeout = null,
) {
  const json = await graphqlRequest(
    apiKey,
    CREATE_ISSUE_MUTATION,
    { input },
    fetchImpl,
    REQUEST_TIMEOUT_MS,
    scheduleTimeout,
  );
  const node = json?.data?.issueCreate?.issue;
  const createdBase = normalizeIssueNode(node, wsKey, meta);
  if (!createdBase) throw new Error("Linear did not return the created issue");
  let created = createdBase;
  let reminderWarning = null;
  if (created.dueDate && reminderAt) {
    try {
      const remJson = await graphqlRequest(
        apiKey,
        REMINDER_MUTATION,
        { id: created.id, reminderAt },
        fetchImpl,
        REQUEST_TIMEOUT_MS,
        scheduleTimeout,
      );
      if (remJson?.data?.issueReminder?.success) {
        created = { ...created, reminderAt };
      } else {
        reminderWarning = "Issue created, but Linear reminder could not be scheduled";
      }
    } catch (err) {
      reminderWarning = `Issue created, but reminder failed: ${err.message ?? err}`;
    }
  }
  return { issue: created, reminderWarning };
}

export async function postIssueComment(apiKey, issueId, body, fetchImpl = fetch, scheduleTimeout = null) {
  const trimmed = String(body ?? "").trim();
  if (!trimmed) throw new Error("Comment cannot be empty");
  const json = await graphqlRequest(
    apiKey,
    CREATE_COMMENT_MUTATION,
    { input: { issueId, body: trimmed } },
    fetchImpl,
    REQUEST_TIMEOUT_MS,
    scheduleTimeout,
  );
  const c = json?.data?.commentCreate?.comment;
  if (!c) throw new Error("Linear did not return the created comment");
  return {
    id: c.id,
    body: c.body ?? trimmed,
    createdAt: c.createdAt ?? new Date().toISOString(),
    author: c.user?.name ?? "You",
  };
}

function isCachedIssueRecord(i) {
  return Boolean(i && typeof i === "object" && typeof i.id === "string" && i.id.trim());
}

function sanitizeCachedIssue(i) {
  return {
    id: i.id,
    ws: typeof i.ws === "string" && i.ws ? i.ws : "personal",
    identifier: typeof i.identifier === "string" ? i.identifier : "",
    title: typeof i.title === "string" ? i.title : "",
    url: typeof i.url === "string" ? i.url : "",
    branchName: typeof i.branchName === "string" ? i.branchName : null,
    priority: Number.isFinite(i.priority) ? i.priority : 0,
    priorityLabel: typeof i.priorityLabel === "string" ? i.priorityLabel : "",
    createdAt: typeof i.createdAt === "string" ? i.createdAt : "",
    updatedAt: typeof i.updatedAt === "string" ? i.updatedAt : "",
    dueDate: typeof i.dueDate === "string" ? i.dueDate : null,
    snoozedUntilAt: typeof i.snoozedUntilAt === "string" ? i.snoozedUntilAt : null,
    reminderAt: typeof i.reminderAt === "string" ? i.reminderAt : null,
    isMe: Boolean(i.isMe),
    assigneeId: i.assigneeId ?? null,
    assigneeName: i.assigneeName ?? null,
    creatorName: issueCreatorName(i),
    projectId: i.projectId ?? null,
    project: typeof i.project === "string" && i.project ? i.project : null,
    milestoneId: i.milestoneId ?? null,
    milestone: typeof i.milestone === "string" && i.milestone ? i.milestone : null,
    parent: i.parent && typeof i.parent === "object" ? i.parent : null,
    children: Array.isArray(i.children) ? i.children.filter((c) => Boolean(c && typeof c === "object")) : [],
    stateId: i.stateId ?? null,
    state: typeof i.state === "string" ? i.state : "",
    stateType: typeof i.stateType === "string" ? i.stateType : "",
    stateColor: typeof i.stateColor === "string" ? i.stateColor : null,
    doneStateId: i.doneStateId ?? null,
    teamId: i.teamId ?? null,
    team: typeof i.team === "string" ? i.team : "",
    teamName: typeof i.teamName === "string" ? i.teamName : "",
    labels: Array.isArray(i.labels) ? i.labels.filter((l) => Boolean(l && typeof l === "object")) : [],
  };
}

function stripProjectForCache(p) {
  if (!p || typeof p !== "object") return p;
  const { content: _c, updates: _u, ...rest } = p;
  return rest;
}

export function serializeCache({ metas = {}, issues = [], savedAt = Date.now() }) {
  const safeMetas = {};
  for (const [k, m] of Object.entries(metas ?? {})) {
    if (!m || typeof m !== "object") continue;
    safeMetas[k] = {
      ws: m.ws,
      label: m.label,
      orgName: m.orgName,
      orgSlug: m.orgSlug,
      viewerId: m.viewerId,
      viewerName: m.viewerName,
      teams: Array.isArray(m.teams) ? m.teams : [],
      initiatives: cleanInitiatives(m.initiatives),
      customViews: cleanCustomViews(m.customViews),
      customViewsUnavailable: Boolean(m.customViewsUnavailable),
      projects: Array.isArray(m.projects) ? m.projects.map(stripProjectForCache) : [],
      allProjects: Array.isArray(m.allProjects)
        ? m.allProjects.map(stripProjectForCache)
        : Array.isArray(m.projects)
          ? m.projects.map(stripProjectForCache)
          : [],
      projectStatuses: Array.isArray(m.projectStatuses) ? m.projectStatuses : [],
      issuesTruncated: Boolean(m.issuesTruncated),
    };
  }
  const safeIssues = (Array.isArray(issues) ? issues : []).filter(isCachedIssueRecord).map(sanitizeCachedIssue);
  return JSON.stringify({ v: 1, savedAt, metas: safeMetas, issues: safeIssues });
}

function hydrateCachedProject(p) {
  if (!p || typeof p !== "object" || !p.id) return null;
  if (typeof p.statusType === "string" && Array.isArray(p.teams) && Array.isArray(p.milestones)) {
    return p;
  }
  const base = normalizeProjectNode(p);
  const teamKeys = Array.isArray(p.teamKeys) ? p.teamKeys.filter((k) => typeof k === "string" && k) : base.teamKeys;
  const teamIds = Array.isArray(p.teamIds) ? p.teamIds.filter((id) => typeof id === "string" && id) : base.teamIds;
  const teams = Array.isArray(p.teams) && p.teams.length
    ? p.teams
    : teamKeys.map((k, i) => ({ id: teamIds[i] ?? k, key: k, name: k }));
  const milestones = Array.isArray(p.milestones)
    ? p.milestones.filter((m) => Boolean(m && typeof m === "object" && m.id && m.name))
    : base.milestones;
  return { ...base, teamKeys, teamIds, teams, milestones };
}

export function hydrateCache(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.issues)) return null;
    const rawMetas = parsed.metas && typeof parsed.metas === "object" && !Array.isArray(parsed.metas) ? parsed.metas : {};
    const safeMetas = {};
    for (const [k, m] of Object.entries(rawMetas)) {
      if (!m || typeof m !== "object" || Array.isArray(m) || RESERVED_OBJ_KEYS.has(k)) continue;
      const safeProjects = Array.isArray(m.projects) ? m.projects.map(hydrateCachedProject).filter(Boolean) : [];
      safeMetas[k] = {
        ws: typeof m.ws === "string" ? m.ws : k,
        label: typeof m.label === "string" ? m.label : k,
        orgName: typeof m.orgName === "string" ? m.orgName : "",
        orgSlug: typeof m.orgSlug === "string" ? m.orgSlug : "",
        viewerId: m.viewerId ?? null,
        viewerName: typeof m.viewerName === "string" ? m.viewerName : "",
        teams: Array.isArray(m.teams) ? m.teams.filter((t) => Boolean(t && typeof t === "object")) : [],
        initiatives: cleanInitiatives(m.initiatives),
        customViews: cleanCustomViews(m.customViews),
        customViewsUnavailable: Boolean(m.customViewsUnavailable),
        projects: safeProjects,
        allProjects: Array.isArray(m.allProjects)
          ? m.allProjects.map(hydrateCachedProject).filter(Boolean)
          : safeProjects,
        projectStatuses: Array.isArray(m.projectStatuses)
          ? m.projectStatuses.filter((x) => Boolean(x && typeof x === "object"))
          : [],
        issuesTruncated: Boolean(m.issuesTruncated),
      };
    }
    return {
      savedAt: Number(parsed.savedAt) || 0,
      metas: safeMetas,
      issues: parsed.issues.filter(isCachedIssueRecord).map((i) => ({ ...sanitizeCachedIssue(i), description: null })),
    };
  } catch {
    return null;
  }
}

export function cleanCustomViews(rows) {
  const byId = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row?.id !== "string" || !row.id) continue;
    const value = (v, fallback = null) => typeof v === "string" ? v : fallback;
    byId.set(row.id, {
      id: row.id,
      name: value(row.name, ""),
      description: value(row.description, ""),
      icon: value(row.icon),
      color: value(row.color),
      modelName: value(row.modelName, "Issue"),
      shared: Boolean(row.shared),
      slugId: value(row.slugId),
      ownerName: value(row.owner?.displayName) || value(row.owner?.name) || value(row.ownerName),
      teamId: value(row.team?.id ?? row.teamId),
      teamKey: value(row.team?.key ?? row.teamKey),
      teamName: value(row.team?.name ?? row.teamName),
    });
  }
  return [...byId.values()];
}

async function collectViewPages(load, limit) {
  const seen = new Set();
  const rows = new Map();
  let after = null;
  for (let page = 0; page < limit; page++) {
    const connection = await load(after);
    if (!Array.isArray(connection?.nodes)) throw new Error("Invalid Linear view response");
    for (const node of connection.nodes) {
      if (node?.id) rows.set(node.id, node);
    }
    if (!connection.pageInfo?.hasNextPage) return { rows: [...rows.values()], truncated: false };
    after = connection.pageInfo.endCursor;
    if (!after || seen.has(after)) break;
    seen.add(after);
  }
  return { rows: [...rows.values()], truncated: true };
}

const CUSTOM_VIEWS_QUERY = `query WorkspaceCustomViews($after: String) {
  customViews(first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { id name description icon color modelName shared slugId owner { name displayName } team { id key name } }
  }
}`;

export async function fetchCustomViews(apiKey, fetchImpl = fetch, scheduleTimeout = null) {
  const deadline = Date.now() + 5000;
  const { rows, truncated } = await collectViewPages(async (after) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Saved views refresh timed out");
    const json = await graphqlRequest(apiKey, CUSTOM_VIEWS_QUERY, { after }, fetchImpl, remaining, scheduleTimeout);
    return json.data?.customViews;
  }, MAX_PAGES);
  if (truncated) throw new Error("Incomplete saved views data");
  return cleanCustomViews(rows);
}

export async function fetchCustomViewItems(apiKey, view, wsKey, meta, fetchImpl = fetch, scheduleTimeout = null) {
  const isProject = String(view.modelName ?? "").toLowerCase() === "project";
  const modelName = isProject ? "Project" : "Issue";
  const field = isProject ? "projects" : "issues";
  const query = `query CustomViewItems($id: String!, $after: String) {
    customView(id: $id) {
      id name modelName
      ${field}(first: ${isProject ? 50 : 100}, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ${isProject ? PROJECT_FIELDS : ISSUE_FIELDS} }
      }
    }
  }`;
  const { rows, truncated } = await collectViewPages(async (after) => {
    const json = await graphqlRequest(apiKey, query, { id: view.id, after }, fetchImpl, REQUEST_TIMEOUT_MS, scheduleTimeout);
    return json.data?.customView?.[field];
  }, 3);
  return {
    modelName,
    projects: isProject ? rows.map(normalizeProjectNode).filter(Boolean) : [],
    issues: isProject ? [] : rows.map((node) => normalizeIssueNode(node, wsKey, meta)).filter(Boolean),
    truncated,
  };
}

const TEAM_HOME_QUERY = `query TeamHome($teamId: String!) {
  teamResourceSections(teamId: $teamId) { id title isDefault sortOrder }
  teamPinnedResources(teamId: $teamId) {
    id showAsCard sortOrder
    section { id title }
    document { id title url updatedAt }
    entityExternalLink { id label url }
  }
}`;

const TEAM_DOCUMENTS_QUERY = `query TeamDocuments($teamId: ID!) {
  documents(first: 10, orderBy: updatedAt, filter: { team: { id: { eq: $teamId } } }) {
    nodes { id title url updatedAt creator { name displayName } }
  }
}`;

async function fetchTeamDocuments(apiKey, teamId, fetchImpl, scheduleTimeout) {
  const { data } = await graphqlRequest(apiKey, TEAM_DOCUMENTS_QUERY, { teamId }, fetchImpl, REQUEST_TIMEOUT_MS, scheduleTimeout);
  const rows = data?.documents?.nodes;
  if (!Array.isArray(rows)) return [];
  return rows.filter((doc) => doc?.id).map((doc) => ({
    id: doc.id,
    title: doc.title || "Untitled document",
    url: doc.url ?? null,
    updatedAt: doc.updatedAt ?? null,
    ownerName: doc.creator?.displayName || doc.creator?.name || null,
  })).sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}

export async function fetchTeamHome(apiKey, teamId, fetchImpl = fetch, scheduleTimeout = null) {
  try {
    const home = graphqlRequest(apiKey, TEAM_HOME_QUERY, { teamId }, fetchImpl, REQUEST_TIMEOUT_MS, scheduleTimeout);
    const documents = fetchTeamDocuments(apiKey, teamId, fetchImpl, scheduleTimeout).catch(() => []);
    const { data } = await home;
    if (!Array.isArray(data?.teamResourceSections) || !Array.isArray(data?.teamPinnedResources)) {
      throw new Error("Invalid team resources response");
    }
    const sorted = (rows) => rows.filter((row) => row?.id)
      .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
    return { sections: sorted(data.teamResourceSections), pinned: sorted(data.teamPinnedResources), documents: await documents };
  } catch {
    return { sections: [], pinned: [], documents: [], unavailable: true };
  }
}

export async function fetchDocumentDetail(apiKey, docId, fetchImpl = fetch, scheduleTimeout = null) {
  const query = `query DocumentDetail($id: String!) {
    document(id: $id) { id title url content updatedAt team { id key name } project { id name } }
  }`;
  const { data } = await graphqlRequest(apiKey, query, { id: docId }, fetchImpl, REQUEST_TIMEOUT_MS, scheduleTimeout);
  if (!data?.document?.id) throw new Error("Document unavailable");
  return data.document;
}
