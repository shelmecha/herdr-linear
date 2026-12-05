// Adapted from dantech99/herdr-linear (MIT). Honors repo-specific git rules (e.g. local-only repos).

const DESCRIPTION_MAX = 650;

const slug = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .filter(Boolean)
    .slice(0, 5)
    .join("-");

export function branchFor(issue) {
  if (issue?.branchName?.trim()) return issue.branchName.trim();
  const id = String(issue?.identifier ?? "issue").trim().toLowerCase();
  const tail = slug(issue?.title ?? "");
  return tail ? `${id}-${tail}` : id;
}

const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:$|\.)/i;

export const folderName = (branch) =>
  String(branch ?? "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[-. ]+$/g, "");

function hashShort(raw) {
  let h = 2166136261;
  const s = String(raw ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 5);
}

export function worktreeFolder(branch, identifier) {
  const name = folderName(branch);
  const rawCandidate = name.replace(/\./g, "") ? name : (folderName(identifier) || "issue");
  const candidate =
    rawCandidate.length > 64
      ? `${rawCandidate.slice(0, 56).replace(/[-. ]+$/g, "")}-${hashShort(branch)}`
      : rawCandidate;
  return WINDOWS_RESERVED_RE.test(candidate) ? `wt-${candidate}` : candidate;
}

export function disambiguatedWorktreeFolder(branch, identifier) {
  const base = worktreeFolder(branch, identifier).slice(0, 56).replace(/[-. ]+$/g, "");
  const combined = `${base}-${hashShort(branch)}`;
  return WINDOWS_RESERVED_RE.test(combined) ? `wt-${combined}` : combined;
}

export function branchProblem(branch) {
  const b = String(branch ?? "").trim();
  if (!b) return "The branch name is empty";
  if (b.startsWith("-")) return 'A branch name cannot start with "-"';
  if (
    b === "@" ||
    b.includes("..") ||
    b.includes("@{") ||
    b.includes("//") ||
    /[\u0000-\u001f\u007f~^:?*[\\\s]/.test(b) ||
    b.startsWith("/") ||
    b.endsWith("/") ||
    b.endsWith(".") ||
    b.endsWith(".lock")
  ) {
    return "Invalid git branch name";
  }
  return null;
}

const plain = (text) => String(text ?? "").replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim();

function summary(description) {
  const flat = plain(description);
  if (!flat) return null;
  return flat.length > DESCRIPTION_MAX ? `${flat.slice(0, DESCRIPTION_MAX)}…` : flat;
}

export function isWindowsGitPath(str) {
  const s = String(str ?? "").trim();
  return (
    /^[A-Za-z]:(?:[\\/]|$)/.test(s) ||
    s.startsWith("\\\\") ||
    /^\/\/[^/]/.test(s) ||
    s.startsWith("~\\")
  );
}

export function normalizeGitFsPath(str) {
  const s = String(str ?? "").trim();
  if (!s) return "";
  if (isWindowsGitPath(s)) {
    const slashed = s.replace(/\\/g, "/");
    return /^[A-Za-z]:\/$/.test(slashed) ? slashed : slashed.replace(/\/+$/, "");
  }
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

export function gitPathIdentity(str) {
  const clean = normalizeGitFsPath(str);
  if (!clean) return "";
  return isWindowsGitPath(clean) ? clean.toLowerCase() : clean;
}

/**
 * Decodes Git C-style quoted paths (e.g. `"C:/demo/caf\\303\\251"` -> `C:/demo/café`)
 * emitted when `core.quotePath` is enabled, while preserving literal backslashes inside POSIX `/...` paths.
 */
export function unquoteGitPath(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!(trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)) {
    return normalizeGitFsPath(trimmed);
  }
  const inner = trimmed.slice(1, -1);
  const bytes = [];
  const pushUtf8 = (str) => {
    const encoded = new TextEncoder().encode(str);
    for (const b of encoded) bytes.push(b);
  };
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== "\\" || i + 1 >= inner.length) {
      const cp = inner.codePointAt(i);
      if (cp !== undefined) {
        pushUtf8(String.fromCodePoint(cp));
        if (cp > 0xffff) i++;
      }
      continue;
    }
    const next = inner[++i];
    if (next >= "0" && next <= "7") {
      let oct = next;
      if (i + 1 < inner.length && inner[i + 1] >= "0" && inner[i + 1] <= "7") oct += inner[++i];
      if (i + 1 < inner.length && inner[i + 1] >= "0" && inner[i + 1] <= "7") oct += inner[++i];
      bytes.push(parseInt(oct, 8) & 0xff);
    } else if (next === "a") bytes.push(0x07);
    else if (next === "b") bytes.push(0x08);
    else if (next === "t") bytes.push(0x09);
    else if (next === "n") bytes.push(0x0a);
    else if (next === "v") bytes.push(0x0b);
    else if (next === "f") bytes.push(0x0c);
    else if (next === "r") bytes.push(0x0d);
    else if (next === "\\" || next === '"') bytes.push(next.charCodeAt(0));
    else pushUtf8(next);
  }
  return normalizeGitFsPath(new TextDecoder("utf-8").decode(new Uint8Array(bytes)));
}

function isPrunableBlock(lines) {
  return lines.some((l) => l === "prunable" || l.startsWith("prunable "));
}

export function blockingPrunablePaths(porcelain, targetBranch = "", targetPath = "") {
  const out = [];
  if (!porcelain) return out;
  const targetPathId = targetPath ? gitPathIdentity(targetPath) : "";
  for (const block of String(porcelain).split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/).map((l) => l.trim());
    if (!isPrunableBlock(lines)) continue;
    const pathLine = lines.find((l) => l.startsWith("worktree "));
    const cleanPath = pathLine ? unquoteGitPath(pathLine.slice(9)) : "";
    if (!cleanPath) continue;
    const matchesBranch = Boolean(targetBranch && lines.includes(`branch refs/heads/${targetBranch}`));
    const matchesPath = Boolean(targetPathId && gitPathIdentity(cleanPath) === targetPathId);
    if ((!targetBranch && !targetPathId) || matchesBranch || matchesPath) {
      out.push(cleanPath);
    }
  }
  return out;
}

export function hasPrunableWorktree(porcelain, targetBranch = "", targetPath = "") {
  return blockingPrunablePaths(porcelain, targetBranch, targetPath).length > 0;
}

export function occupiedWorktreePaths(porcelain) {
  const out = new Set();
  if (!porcelain) return out;
  for (const block of String(porcelain).split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/).map((l) => l.trim());
    if (isPrunableBlock(lines)) continue;
    const pathLine = lines.find((l) => l.startsWith("worktree "));
    if (pathLine) {
      const id = gitPathIdentity(unquoteGitPath(pathLine.slice(9)));
      if (id) out.add(id);
    }
  }
  return out;
}

export function checkoutOf(porcelain, branch) {
  if (!porcelain || !branch) return null;
  for (const block of String(porcelain).split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/).map((l) => l.trim());
    if (isPrunableBlock(lines)) continue;
    const pathLine = lines.find((l) => l.startsWith("worktree "));
    const path = pathLine ? unquoteGitPath(pathLine.slice(9)) : null;
    if (path && lines.includes(`branch refs/heads/${branch}`)) {
      return path;
    }
  }
  return null;
}

function safeRepoSegment(raw, fallback = "repo") {
  const base = folderName(raw) || fallback;
  if (!base) return "";
  return WINDOWS_RESERVED_RE.test(base) ? `wt-${base}` : base;
}

function shortPathHash(str) {
  let h = 2166136261;
  const key = gitPathIdentity(str);
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 5);
}

/**
 * Resolves the main working tree from `git worktree list --porcelain` (whose first entry
 * is always the main checkout, even inside linked worktrees or submodules), with `--git-common-dir` fallback.
 */
export function mainCheckoutFromPorcelain(porcelain, fallbackCommonDir = "") {
  if (porcelain) {
    const firstBlock = String(porcelain).split(/\r?\n\s*\r?\n/)[0] ?? "";
    const line = firstBlock
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.startsWith("worktree "));
    if (line) {
      const p = unquoteGitPath(line.slice(9));
      if (p) return p;
    }
  }
  const clean = unquoteGitPath(fallbackCommonDir);
  if (!clean) return "";
  return clean.endsWith("/.git") ? clean.slice(0, -5) : clean;
}

/**
 * Chooses a clean base ref for new worktrees even when `git fetch` fails offline:
 * prefers `origin/<defaultBranch>` when present locally, then local `<defaultBranch>`, and only then `HEAD`.
 */
export function pickOfflineBaseRef(
  defaultBranchName,
  { fetchedOk = false, hasRemoteRef = false, hasLocalRef = false } = {},
) {
  const name = String(defaultBranchName ?? "").trim();
  if (!name) return "HEAD";
  if (fetchedOk || hasRemoteRef) return `origin/${name}`;
  if (hasLocalRef) return name;
  return "HEAD";
}

/**
 * Disambiguates worktree parent folder when multiple repositories share the same basename
 * (e.g. `~/personal/api` vs `~/work/api` -> `personal-api` vs `work-api`).
 */
function capRepoSlug(rawSlug, cleanMain, fallback = "repo") {
  const s = safeRepoSegment(rawSlug, fallback);
  if (s.length <= 48) return s;
  const trimmed = `${s.slice(0, 40).replace(/[-. ]+$/g, "")}-${shortPathHash(cleanMain)}`;
  return WINDOWS_RESERVED_RE.test(trimmed) ? `wt-${trimmed}` : trimmed;
}

export function repoWorktreeSlug(mainPath, allRepoPaths = [], forceDisambiguate = false) {
  const cleanMain = normalizeGitFsPath(mainPath);
  const mainId = gitPathIdentity(cleanMain);
  const parts = cleanMain.split("/").filter(Boolean);
  const base = safeRepoSegment(parts[parts.length - 1] || "repo", "repo");
  const rawParent = parts.length >= 2 ? parts[parts.length - 2] : "";
  const parent = rawParent ? safeRepoSegment(rawParent, "") : "";

  const distinctSameBase = new Set([mainId]);
  for (const raw of allRepoPaths) {
    const c = normalizeGitFsPath(raw);
    const cid = gitPathIdentity(c);
    if (!cid) continue;
    const cBase = safeRepoSegment(c.split("/").filter(Boolean).pop() || "", "repo");
    if (cBase.toLowerCase() === base.toLowerCase()) {
      distinctSameBase.add(cid);
    }
  }

  if (!forceDisambiguate && distinctSameBase.size <= 1) return capRepoSlug(base, cleanMain, "repo");
  if (parent) {
    const candidate = safeRepoSegment(`${parent}-${base}`, base);
    let parentCollision = false;
    for (const raw of allRepoPaths) {
      const c = normalizeGitFsPath(raw);
      const cid = gitPathIdentity(c);
      if (!cid || cid === mainId) continue;
      const cp = c.split("/").filter(Boolean);
      const cb = safeRepoSegment(cp[cp.length - 1] || "", "repo");
      const cparRaw = cp.length >= 2 ? cp[cp.length - 2] : "";
      const cpar = cparRaw ? safeRepoSegment(cparRaw, "") : "";
      const otherCand = cpar ? safeRepoSegment(`${cpar}-${cb}`, cb) : cb;
      if (otherCand.toLowerCase() === candidate.toLowerCase()) {
        parentCollision = true;
        break;
      }
    }
    return parentCollision || forceDisambiguate
      ? capRepoSlug(`${candidate.slice(0, 40).replace(/[-. ]+$/g, "")}-${shortPathHash(cleanMain)}`, cleanMain, base)
      : capRepoSlug(candidate, cleanMain, base);
  }
  return capRepoSlug(`${base.slice(0, 40).replace(/[-. ]+$/g, "")}-${shortPathHash(cleanMain)}`, cleanMain, base);
}

export function repoChipLabel(cwd, on = null, allRepos = []) {
  const clean = normalizeGitFsPath(cwd);
  const parts = clean.split("/").filter(Boolean);
  const base = parts[parts.length - 1] || clean;
  const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
  const sameBaseCount = allRepos.filter((r) => {
    const rc = normalizeGitFsPath(r?.cwd ?? r);
    return (rc.split("/").filter(Boolean).pop() || "").toLowerCase() === base.toLowerCase();
  }).length;
  const name = sameBaseCount > 1 && parent ? `${parent}/${base}` : base;
  return `${name}${on ? ` · ${on}` : ""}`;
}

export function taskFor(raw, rawBranch, { subagents = false, skill = "", instructions = "", existing = false } = {}) {
  const issue = {
    identifier: plain(raw?.identifier),
    title: plain(raw?.title),
    url: plain(raw?.url),
  };
  const branch = plain(rawBranch);
  const about = summary(raw?.description);
  const command = plain(skill);
  const extra = plain(instructions);

  return [
    command || null,
    `Work on Linear issue ${issue.identifier}: ${issue.title} (${issue.url}).`,
    about ? `Summary: ${about}` : null,
    extra ? `Instructions: ${extra}` : null,
    "Read the repo's AGENTS.md and CLAUDE.md first and strictly honor any local-only git or portal rules.",
    existing
      ? `You are in an existing checkout of branch ${branch}; keep any uncommitted work in it.`
      : branch
        ? `You are in a worktree on branch ${branch}.`
        : null,
    subagents ? "Delegate exploration and verification to subagents where your tool supports them." : null,
    "Verify your changes with the project's checks/tests before finishing.",
  ]
    .filter(Boolean)
    .join(" ");
}
