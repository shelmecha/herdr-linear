// Worktree + space agent launcher & active-terminal sender for Herdr.
// Adapted from dantech99/herdr-linear (MIT) with live `shelmecha/themmey` palette sync.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, Scrollbar, ScrollHandle } from "gpui-base";
import {
  exec,
  hc,
  run,
  props,
  closeOverlay,
  theme,
  knownAgents,
  home,
  shared,
  setShared,
  settings,
  checking,
  focused,
  panes,
  terminals,
  notify,
} from "herdr";
import { adapterFor } from "./agents.js";
import {
  branchFor,
  worktreeFolder,
  disambiguatedWorktreeFolder,
  branchProblem,
  checkoutOf,
  blockingPrunablePaths,
  occupiedWorktreePaths,
  mainCheckoutFromPorcelain,
  pickOfflineBaseRef,
  repoWorktreeSlug,
  repoChipLabel,
  isWindowsGitPath,
  normalizeGitFsPath,
  gitPathIdentity,
  taskFor,
} from "./task.js";
import { themmeyPalette } from "./themmey.js";

const LAST_CHOICE = "linear-agent.last";
const MODEL_CACHE = "linear-agent.models";
const CACHE_MS = 60 * 60 * 1000;
const GIT_TIMEOUT_MS = 10_000;
const GIT_FETCH_TIMEOUT_MS = 6_000;
const INFLIGHT_WORKTREES = new Map();

const norm = (p) => normalizeGitFsPath(p);
const icon = (name, size = 12, color = null) => {
  const el = svg(`mods/linear-agent/icons/${name}.svg`).size(size).flex_none();
  return color ? el.text_color(color) : el;
};

async function git(cwd, args, on, timeout = GIT_TIMEOUT_MS) {
  try {
    const r = await exec("git", args, { cwd, on, timeout });
    return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr || r.stdout || "").trim() };
  } catch (e) {
    return { ok: false, out: "", err: String(e?.message ?? e) };
  }
}

async function remoteHomeDir(on) {
  const shRes = await exec(
    "sh",
    ["-c", 'printf "%s\\n%s" "$(uname -s 2>/dev/null || true)" "$HOME"'],
    { on, timeout: 6_000 },
  ).catch(() => null);
  if (shRes?.code === 0) {
    const lines = shRes.stdout.split(/\r?\n/);
    const uname = (lines[0] ?? "").trim();
    const rawHome = lines.slice(1).join("\n").trim();
    if (rawHome) {
      const msysMatch = /^(?:MINGW|MSYS|CYGWIN)/i.test(uname) ? /^\/([A-Za-z])(\/.*)?$/.exec(rawHome) : null;
      const converted = msysMatch ? `${msysMatch[1].toUpperCase()}:${msysMatch[2] || "/"}` : rawHome;
      return norm(converted).replace(/\/+$/, "");
    }
  }
  for (const shell of ["pwsh", "powershell"]) {
    const psRes = await exec(
      shell,
      ["-NoProfile", "-NonInteractive", "-Command", "Write-Host -NoNewline $HOME"],
      { on, timeout: 6_000 },
    ).catch(() => null);
    if (psRes?.code === 0 && psRes.stdout.trim()) {
      return norm(psRes.stdout.trim()).replace(/\/+$/, "");
    }
  }
  throw new Error("Could not find the remote home folder.");
}

function expandConfiguredWorktreeDir(rawConfigured, resolvedHome) {
  const raw = String(rawConfigured ?? "").trim();
  if (!raw) return "";
  if (raw === "~") return resolvedHome;
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    const rest = isWindowsGitPath(resolvedHome) ? raw.slice(2).replace(/\\/g, "/") : raw.slice(2);
    return norm(`${resolvedHome}/${rest}`);
  }
  const cleaned = norm(raw);
  const isAbs = isWindowsGitPath(cleaned) || cleaned.startsWith("/");
  if (!isAbs && resolvedHome) {
    const rel = isWindowsGitPath(resolvedHome) ? cleaned.replace(/\\/g, "/") : cleaned;
    return norm(`${resolvedHome}/${rel.replace(/^\.\/+/, "")}`);
  }
  return cleaned;
}

async function worktreeBaseDir(on) {
  const configuredRaw = settings()?.worktrees?.directory;
  if (!on) {
    const localHome = norm(home());
    const configured = expandConfiguredWorktreeDir(configuredRaw, localHome);
    return configured || `${localHome}/.herdr/worktrees`;
  }
  const rHome = await remoteHomeDir(on);
  const rawTrimmed = typeof configuredRaw === "string" ? configuredRaw.trim() : "";
  if (!rawTrimmed) return `${rHome}/.herdr/worktrees`;
  if (rawTrimmed === "~" || rawTrimmed.startsWith("~/") || rawTrimmed.startsWith("~\\")) {
    return expandConfiguredWorktreeDir(rawTrimmed, rHome);
  }
  const rawClean = norm(rawTrimmed);
  const remoteIsWin = isWindowsGitPath(rHome);
  const cfgIsWin = isWindowsGitPath(rawClean);
  const cfgIsPosixAbs = rawClean.startsWith("/");
  if (!cfgIsWin && !cfgIsPosixAbs) {
    return expandConfiguredWorktreeDir(rawTrimmed, rHome);
  }
  if (remoteIsWin === cfgIsWin) {
    return rawClean;
  }
  return `${rHome}/.herdr/worktrees`;
}

async function defaultBranch(cwd, on) {
  const head = await git(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], on);
  if (head.ok && head.out) return head.out.replace(/^origin\//, "");
  for (const name of ["main", "master"]) {
    if ((await git(cwd, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${name}`], on)).ok) return name;
  }
  for (const name of ["main", "master"]) {
    if ((await git(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`], on)).ok) return name;
  }
  return "";
}

async function baseRef(cwd, on, hasOrigin) {
  const name = await defaultBranch(cwd, on);
  if (!name) return "HEAD";
  // Explicit `+` refspec updates `refs/remotes/origin/<name>` cleanly even after force-pushes or in `--single-branch` clones!
  const fetchedOk = hasOrigin
    ? (await git(cwd, ["fetch", "origin", `+refs/heads/${name}:refs/remotes/origin/${name}`], on, GIT_FETCH_TIMEOUT_MS)).ok
    : false;
  const hasRemoteRef = (await git(cwd, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${name}`], on)).ok;
  const hasLocalRef = hasRemoteRef
    ? false
    : (await git(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`], on)).ok;
  return pickOfflineBaseRef(name, { fetchedOk: fetchedOk && hasRemoteRef, hasRemoteRef, hasLocalRef });
}

async function resolveMainAndPorcelain(cwd, on) {
  if (!cwd) throw new Error("Open a space in a git repo, or map this team in linear.json");
  const wtList = await git(cwd, ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], on);
  if (!wtList.ok) throw new Error(`Not a git repository: ${cwd}`);
  const common = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on);
  const main = mainCheckoutFromPorcelain(wtList.out, common.out);
  if (!main) throw new Error(`Could not locate main working tree for: ${cwd}`);
  return { main, porcelain: wtList.out, commonDir: norm(common.out) };
}

async function addPlan(main, on, branch, path, hasOrigin) {
  if ((await git(main, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], on)).ok) {
    return { args: ["-c", "core.longpaths=true", "worktree", "add", path, branch], trackOrigin: false };
  }
  if (hasOrigin) {
    await git(main, ["fetch", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], on, GIT_FETCH_TIMEOUT_MS);
    const remoteBranchExists = (await git(main, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${branch}`], on)).ok;
    if (remoteBranchExists) {
      // Omit `--track` on `worktree add` so `--single-branch` clones with narrow fetch refspecs never fail!
      return { args: ["-c", "core.longpaths=true", "worktree", "add", "-b", branch, path, `origin/${branch}`], trackOrigin: true };
    }
  }
  return {
    args: ["-c", "core.longpaths=true", "worktree", "add", "-b", branch, path, await baseRef(main, on, hasOrigin)],
    trackOrigin: false,
  };
}

async function createWorktreeImpl(main, initialPorcelain, commonDir, on, branch, identifier, allRepoPaths = []) {
  if (!(await git(main, ["check-ref-format", "--branch", branch], on)).ok) {
    throw new Error(`Not a valid branch name: ${branch}`);
  }
  const checkout = checkoutOf(initialPorcelain, branch);
  if (checkout) return { folder: checkout, existing: true };

  let porcelain = initialPorcelain;
  const hasOrigin = (await git(main, ["remote", "get-url", "origin"], on, 4_000)).ok;
  const base = await worktreeBaseDir(on);
  let leaf = worktreeFolder(branch, identifier);
  let repoSlug = repoWorktreeSlug(main, allRepoPaths, false);
  let path = `${base}/${repoSlug}/${leaf}`;

  // Remove ONLY the specific prunable worktree entry(ies) blocking `branch` or `path` via `git worktree remove --force <stalePath>`,
  // never running repo-wide `worktree prune` so unrelated worktrees on unmounted drives keep their metadata intact.
  const staleBlocking = blockingPrunablePaths(porcelain, branch, path);
  if (staleBlocking.length > 0) {
    for (const stalePath of staleBlocking) {
      await git(main, ["worktree", "remove", "--force", stalePath], on, 5_000);
    }
    const refreshed = await git(main, ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], on);
    if (refreshed.ok) porcelain = refreshed.out;
  }

  const occupied = occupiedWorktreePaths(porcelain);
  const commonId = gitPathIdentity(commonDir);

  // Guard against collisions from:
  // (a) another repository sharing the same basename, or
  // (b) another branch in this repo normalizing to the same folder (e.g. `feature/ENG-1` vs `feature-ENG-1`).
  const probe = await git(path, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on, 3_000);
  if (probe.ok && commonId && gitPathIdentity(probe.out) !== commonId) {
    repoSlug = repoWorktreeSlug(main, allRepoPaths, true);
    path = `${base}/${repoSlug}/${leaf}`;
  }
  if (occupied.has(gitPathIdentity(path)) || (probe.ok && gitPathIdentity(probe.out) === commonId)) {
    leaf = disambiguatedWorktreeFolder(branch, identifier);
    path = `${base}/${repoSlug}/${leaf}`;
  }

  const plan = await addPlan(main, on, branch, path, hasOrigin);
  const r = await git(main, plan.args, on);
  if (!r.ok) {
    // Recheck if another launcher/process just created this branch or claimed `path` with a sibling branch (`feature/ENG-1` vs `feature-ENG-1`).
    const freshList = await git(main, ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], on);
    if (freshList.ok) {
      const concurrentCheckout = checkoutOf(freshList.out, branch);
      if (concurrentCheckout) return { folder: concurrentCheckout, existing: true };
    }
    const disambigPath = `${base}/${repoSlug}/${disambiguatedWorktreeFolder(branch, identifier)}`;
    const freshOccupied = freshList.ok ? occupiedWorktreePaths(freshList.out) : occupied;
    const retryPath = freshOccupied.has(gitPathIdentity(path)) || path !== disambigPath ? disambigPath : path;
    if ((await git(main, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], on)).ok) {
      const retry = await git(main, ["-c", "core.longpaths=true", "worktree", "add", retryPath, branch], on);
      if (retry.ok) return { folder: retryPath, existing: false };
    } else if (retryPath !== path) {
      const retryPlan = await addPlan(main, on, branch, retryPath, hasOrigin);
      const retry = await git(main, retryPlan.args, on);
      if (retry.ok) {
        if (retryPlan.trackOrigin) {
          await git(retryPath, ["branch", "--set-upstream-to", `origin/${branch}`, branch], on, 4_000);
        }
        return { folder: retryPath, existing: false };
      }
    }
    const afterRetryList = await git(main, ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], on);
    if (afterRetryList.ok) {
      const racedCheckout = checkoutOf(afterRetryList.out, branch);
      if (racedCheckout) return { folder: racedCheckout, existing: true };
    }
    throw new Error(r.err.split(/\r?\n/).pop() || "git worktree add failed");
  }
  if (plan.trackOrigin) {
    // Best-effort upstream wiring (ignored if `--single-branch` refspec omits branch).
    await git(path, ["branch", "--set-upstream-to", `origin/${branch}`, branch], on, 4_000);
  }
  return { folder: path, existing: false };
}

async function createWorktree(cwd, on, branch, identifier, allRepoPaths = []) {
  const problem = branchProblem(branch);
  if (problem) throw new Error(problem);
  const { main, porcelain, commonDir } = await resolveMainAndPorcelain(cwd, on);
  const leafKey = worktreeFolder(branch, identifier).toLowerCase();
  const lockKey = `${on ?? "local"}::${gitPathIdentity(main)}::${leafKey}`;
  while (INFLIGHT_WORKTREES.has(lockKey)) {
    const inflight = INFLIGHT_WORKTREES.get(lockKey);
    const res = await inflight.promise.catch(() => null);
    if (res && inflight.branch === branch) {
      return { folder: res.folder, existing: true };
    }
  }
  // Reserve `lockKey` synchronously in the same JS turn before any `await` so concurrent callers serialize strictly.
  const entry = {
    branch,
    promise: (async () => {
      const latestList = await git(main, ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], on);
      const startPorcelain = latestList.ok ? latestList.out : porcelain;
      return createWorktreeImpl(main, startPorcelain, commonDir, on, branch, identifier, allRepoPaths);
    })(),
  };
  INFLIGHT_WORKTREES.set(lockKey, entry);
  try {
    return await entry.promise;
  } finally {
    if (INFLIGHT_WORKTREES.get(lockKey) === entry) {
      INFLIGHT_WORKTREES.delete(lockKey);
    }
  }
}

async function modelsFor(agent, on) {
  if (checking()) return [];
  const cache = shared(MODEL_CACHE) ?? {};
  const key = `${on ?? ""}:${agent.key}`;
  if (cache[key] && Date.now() - cache[key].at < CACHE_MS) return cache[key].models;
  const models = await adapterFor(agent).models(on);
  if (!checking()) {
    const latestCache = shared(MODEL_CACHE) ?? {};
    setShared(MODEL_CACHE, { ...latestCache, [key]: { at: Date.now(), models } });
  }
  return models;
}

export default class LinearAgent extends View {
  init(_props, cx) {
    this.issue = props()?.issue ?? {
      identifier: "",
      title: "Open this from an issue in the Linear panel",
      url: "",
      branchName: "",
    };
    const f = focused();
    this.terminalId = props()?.terminalId || f?.shown || f?.terminal || null;
    this.launchMode = "worktree"; // "worktree" | "terminal"
    this.agents = [];
    this.models = [];
    this.filter = "";
    this.agentLoadSeq = 0;
    this.modelLoadSeq = 0;
    this.loadedMachine = undefined;
    const last = checking() ? {} : (shared(LAST_CHOICE) ?? {});
    this.subagents = Boolean(last.subagents);
    this.repos = props()?.repos ?? [];
    this.repo = this.repos[0] ?? { cwd: props()?.cwd, on: props()?.on };
    this.focusedInputs = new Set();

    this.focusHandle = cx.focus_handle();
    this.bodyScroll = ScrollHandle.new();
    this.modelsScroll = ScrollHandle.new();
    this.branchInput = InputState.new({
      value: this.issue.identifier ? branchFor(this.issue) : "",
      placeholder: "branch name",
    });
    this.filterInput = InputState.new({ placeholder: "Filter or type a model…" });
    this.skillInput = InputState.new({ value: last.skill ?? "", placeholder: "/skill-name (optional)" });
    this.instructionsInput = TextareaState.new({
      placeholder: "Anything the agent should know or do (optional)",
      rows: 3,
    });
    this.instructionsInput.set_auto_grow(3, 8);
    this.allInputs = [this.branchInput, this.filterInput, this.skillInput, this.instructionsInput];

    const track = (name, st) => {
      st.on("focus", () => this.focusedInputs.add(name));
      st.on("blur", () => this.focusedInputs.delete(name));
    };
    track("branch", this.branchInput);
    track("filter", this.filterInput);
    track("skill", this.skillInput);
    track("instructions", this.instructionsInput);

    this.filterInput.on("change", (_e, cx) => {
      this.filter = this.filterInput.value().trim();
      cx.notify();
    });
    this.branchInput.on("submit", (_e, cx) => this.start(cx));

    if (checking()) return;
    this.loadAgents(cx, last, this.repo?.on ?? null);
  }

  close() {
    this.agentLoadSeq++;
    this.modelLoadSeq++;
    this.branchInput?.release();
    this.filterInput?.release();
    this.skillInput?.release();
    this.instructionsInput?.release();
    this.bodyScroll?.release();
    this.modelsScroll?.release();
    this.focusHandle?.release();
  }

  selectRepo(r, cx) {
    this.repo = r;
    const nextMachine = r?.on ?? null;
    if (!checking() && nextMachine !== this.loadedMachine) {
      const last = shared(LAST_CHOICE) ?? {};
      this.loadAgents(cx, last, nextMachine);
    }
  }

  loadAgents(cx, last = {}, targetOn = this.repo?.on ?? null) {
    const seq = ++this.agentLoadSeq;
    this.modelLoadSeq++;
    this.loadedMachine = targetOn;
    this.agents = [];
    this.agent = null;
    this.models = [];
    this.model = null;
    this.effort = null;
    this.loadingModels = false;
    this.modelsError = null;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        const list = (await knownAgents({ on: targetOn })).filter((a) => a.installed);
        if (seq !== this.agentLoadSeq) return;
        this.agents = list;
        this.pickAgent(this.agents.find((a) => a.key === last.agent) ?? this.agents[0], cx, last, targetOn);
      } catch (e) {
        if (seq === this.agentLoadSeq) this.error = `Could not list agents: ${e}`;
      }
      cx.notify();
    });
  }

  pickAgent(agent, cx, last = {}, targetOn = this.repo?.on ?? null) {
    const mSeq = ++this.modelLoadSeq;
    this.loadingModels = false;
    this.modelsError = null;
    if (!agent) {
      this.agent = null;
      this.models = [];
      this.model = null;
      this.effort = null;
      this.error = "No agent installed on this machine";
      return;
    }
    this.agent = agent;
    this.models = [];
    this.model = null;
    this.effort = null;
    this.filterInput.set_value("");
    this.filter = "";
    if (!adapterFor(agent)) return cx.notify();
    this.loadingModels = true;
    const expectedMachine = targetOn;
    cx.spawn(async (cx) => {
      try {
        const models = await modelsFor(agent, expectedMachine);
        if (mSeq !== this.modelLoadSeq || this.agent !== agent || (this.repo?.on ?? null) !== expectedMachine) return;
        this.models = models;
        const remembered = last.agent === agent.key ? models.find((m) => m.id === last.model) : null;
        this.pickModel(remembered ?? null, remembered ? last.effort : null);
      } catch (e) {
        if (mSeq === this.modelLoadSeq && this.agent === agent && (this.repo?.on ?? null) === expectedMachine) {
          this.modelsError = String(e.message ?? e);
        }
      } finally {
        if (mSeq === this.modelLoadSeq && this.agent === agent && (this.repo?.on ?? null) === expectedMachine) {
          this.loadingModels = false;
        }
        cx.notify();
      }
    });
    cx.notify();
  }

  pickModel(model, effort = null) {
    this.model = model;
    const efforts = model?.efforts ?? [];
    this.effort = efforts.includes(effort) ? effort : efforts.includes(model?.effort) ? model.effort : null;
  }

  chosenModelId() {
    if (this.model) return this.model.id;
    return this.filter && !this.models.some((m) => m.id === this.filter) ? this.filter : null;
  }

  start(cx) {
    if (checking() || this.busy || !this.issue.identifier) return;
    const skill = this.skillInput.value().trim();
    const instructions = this.instructionsInput.value();

    if (this.launchMode === "terminal" && this.terminalId) {
      const targetProg =
        panes().find((pn) => pn.terminal === this.terminalId)?.program ??
        terminals().find((tm) => tm.address === this.terminalId || tm.id === this.terminalId)?.program ??
        null;
      if (!targetProg?.agent) {
        this.error = "Active terminal is not a confirmed AI agent — choose New Worktree Space or focus an agent terminal.";
        cx.notify();
        return;
      }
      this.busy = true;
      this.error = null;
      const prompt = taskFor(this.issue, "", { subagents: this.subagents, skill, instructions, existing: true });
      cx.spawn(async (cx) => {
        try {
          const r = await hc(["send", "--", this.terminalId, prompt]);
          if (r.code !== 0) throw new Error(r.stderr?.trim() || "hc send failed");
          notify({
            title: "Sent to active terminal",
            body: `${this.issue.identifier} -> ${this.terminalId}`,
            level: "success",
            timeout: 3500,
          });
          closeOverlay(props()?.overlay);
        } catch (e) {
          this.error = String(e.message ?? e);
        } finally {
          this.busy = false;
          cx.notify();
        }
      });
      cx.notify();
      return;
    }

    const branch = this.branchInput.value().trim();
    if (!this.agent || !branch) return;
    const { cwd, on } = this.repo;
    const agent = this.agent;
    const model = this.chosenModelId();
    const effort = this.effort;
    const subagents = this.subagents;
    const issue = this.issue;
    const argv = [...agent.run, ...(adapterFor(agent)?.flags(model, effort, agent.run) ?? [])];
    const allRepoPaths = (this.repos ?? []).map((r) => r?.cwd).filter(Boolean);
    this.busy = true;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        const { folder, existing } = await createWorktree(cwd, on, branch, issue.identifier, allRepoPaths);
        if (!checking()) setShared(LAST_CHOICE, { agent: agent.key, model, effort, subagents, skill });
        const task = taskFor(issue, branch, { subagents, skill, instructions, existing });
        run("space.new", { folder, machine: on, tab: issue.identifier, argv, task });
        closeOverlay(props()?.overlay);
      } catch (e) {
        this.error = String(e.message ?? e);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
    cx.notify();
  }

  section(title, child, p) {
    return v_flex().gap(6).child(div().text_size(11).text_color(p.dim).child(title)).child(child);
  }

  chip(id, label, selected, onClick, p, iconEl = null) {
    const chipSurface = selected ? p.selected : p.raised;
    const baseRole = selected ? p.fg : p.muted;
    const restInk = p.ink(baseRole, chipSurface);
    const hoverInk = p.ink(baseRole, p.hover);
    return h_flex()
      .id(id)
      .h(26)
      .px(9)
      .gap(5.5)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .flex_none()
      .bg(chipSurface)
      .text_color(restInk)
      .hover((s) => s.bg(p.hover).text_color(hoverInk))
      .on_click((_e, cx) => {
        onClick(cx);
        cx.notify();
      })
      .when(Boolean(iconEl), (e) => e.child(iconEl))
      .child(label);
  }

  field(state, p, leadIconName = null) {
    return h_flex()
      .h(30)
      .px(10)
      .gap(6)
      .items_center()
      .rounded(8)
      .border_1()
      .border_color(p.border)
      .bg(p.input)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .when(Boolean(leadIconName), (el) => el.child(icon(leadIconName, 12.5, p.dim)))
      .child(div().flex_1().h_full().child(Input.new(state).h_full().text_size(12).text_color(p.fg)));
  }

  agentIcon(a, p) {
    if (!a.icon) return icon("bot", 13, p.muted);
    return a.tint ? svg(a.icon).size(14).text_color(p.fg) : image(a.icon).size(14);
  }

  agentRow(p) {
    if (!this.agents.length) return div().text_color(p.dim).child(this.error ?? "Checking installed agents…");
    return h_flex()
      .flex_wrap()
      .gap(6)
      .children(
        this.agents.map((a) =>
          this.chip(`agent-${a.key}`, a.name, this.agent === a, (cx) => this.pickAgent(a, cx), p, this.agentIcon(a, p)),
        ),
      );
  }

  modelList(p) {
    const f = this.filter.toLowerCase();
    const shown = this.models
      .filter((m) => !f || `${m.id} ${m.label ?? ""}`.toLowerCase().includes(f))
      .slice(0, 100);
    const custom = this.chosenModelId() && !this.model ? this.chosenModelId() : null;
    const row = (id, label, selected, onClick) =>
      h_flex()
        .id(`model-${id}`)
        .h(26)
        .px(8)
        .gap(8)
        .items_center()
        .rounded(6)
        .flex_none()
        .cursor_pointer()
        .when(selected, (e) => e.bg(p.selected))
        .hover((s) => s.bg(p.hover))
        .on_click((_e, cx) => {
          onClick();
          cx.notify();
        })
        .child(div().flex_1().min_w(0).truncate().text_color(selected ? p.fg : p.muted).child(label));

    return v_flex()
      .gap(6)
      .child(this.field(this.filterInput, p, "search"))
      .child(
        div()
          .h(140)
          .w_full()
          .relative()
          .child(
            v_flex()
              .id("models")
              .absolute()
              .inset_0()
              .overflow_y_scroll()
              .track_scroll(this.modelsScroll)
              .gap(1)
              .child(row("default", custom ? `Use "${custom}"` : "Agent's default", !this.model, () => this.pickModel(null)))
              .children(
                shown.map((m) =>
                  row(m.id, m.label && m.label !== m.id ? `${m.label}  ·  ${m.id}` : m.id, this.model === m, () =>
                    this.pickModel(m, this.effort),
                  ),
                ),
              )
              .when(this.loadingModels, (e) => e.child(div().px(8).py(4).text_color(p.dim).child("Loading models…")))
              .when(Boolean(this.modelsError), (e) => e.child(div().px(8).py(4).text_color(p.danger).child(this.modelsError))),
          )
          .child(Scrollbar.vertical("models").absolute().inset_0()),
      );
  }

  effortRow(p) {
    const efforts = this.model?.efforts ?? [];
    if (!efforts.length) {
      return div().text_color(p.dim).child(this.model ? "This model has no reasoning levels" : "Agent's default");
    }
    return h_flex()
      .flex_wrap()
      .gap(6)
      .children(
        efforts.map((e) =>
          this.chip(`effort-${e}`, e, this.effort === e, () => {
            this.effort = this.effort === e ? null : e;
          }, p),
        ),
      );
  }

  footer(p) {
    const ready = (this.launchMode === "terminal" ? Boolean(this.terminalId) : Boolean(this.agent)) && !this.busy;
    const disabledFg = p.ink(p.dim, p.raised);
    const actionLabel =
      this.launchMode === "terminal"
        ? this.busy
          ? "Sending…"
          : `Send to ${this.terminalId}`
        : this.busy
          ? "Starting…"
          : "Start agent";
    const ctaIconName = this.launchMode === "terminal" ? "send" : "bot";

    return h_flex()
      .gap(8)
      .items_center()
      .child(div().flex_1().min_w(0).text_size(11).text_color(p.danger).truncate().child(this.error ?? ""))
      .child(
        h_flex()
          .id("cancel")
          .h(30)
          .px(12)
          .items_center()
          .rounded(8)
          .cursor_pointer()
          .text_color(p.muted)
          .hover((s) => s.bg(p.hover))
          .on_click(() => closeOverlay(props()?.overlay))
          .child("Cancel"),
      )
      .child(
        h_flex()
          .id("start")
          .h(30)
          .px(14)
          .gap(6)
          .items_center()
          .rounded(8)
          .cursor_pointer()
          .bg(ready ? p.ctaBg : p.raised)
          .text_color(ready ? p.ctaFg : disabledFg)
          .font_medium()
          .on_click((_e, cx) => this.start(cx))
          .child(icon(ctaIconName, 12.5, ready ? p.ctaFg : disabledFg))
          .child(actionLabel),
      );
  }

  repoRow(p) {
    const { cwd, on } = this.repo ?? {};
    const clean = norm(cwd);
    const label = h_flex()
      .gap(5)
      .items_center()
      .text_color(clean ? p.muted : p.danger)
      .child(icon("folder", 11.5, clean ? p.dim : p.danger))
      .child(div().flex_1().min_w(0).truncate().child(clean ? `${clean}${on ? `  ·  ${on}` : ""}` : "No folder: open a space in a git repo"));
    if (this.repos.length < 2) return label;
    return v_flex()
      .gap(6)
      .child(
        h_flex()
          .flex_wrap()
          .gap(6)
          .children(
            this.repos.map((r, i) =>
              this.chip(
                `repo-${i}`,
                repoChipLabel(r.cwd, r.on, this.repos),
                this.repo === r,
                (cx) => this.selectRepo(r, cx),
                p,
                icon("folder", 11.5, this.repo === r ? p.accent : p.dim),
              ),
            ),
          ),
      )
      .child(label);
  }

  render() {
    const rawT = theme() ?? {};
    const p = themmeyPalette({ ...rawT, surface: rawT.popover || rawT.surface || rawT.background });
    const hasModels = this.launchMode === "worktree" && this.agent && adapterFor(this.agent);

    return v_flex()
      .id("linear-agent")
      .size_full()
      .p(16)
      .gap(14)
      .bg(p.bg)
      .text_color(p.fg)
      .text_size(12.5)
      .track_focus(this.focusHandle)
      .on_key_down((e, cx) => {
        if (e.keystroke === "escape") {
          if (this.focusedInputs.size > 0) {
            for (const st of this.allInputs) st?.blur();
            this.focusHandle.focus();
            cx.notify();
          } else if (!this.busy) {
            closeOverlay(props()?.overlay);
          }
        }
      })
      .child(
        h_flex()
          .flex_none()
          .gap(8)
          .items_start()
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(3)
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .child(icon("bot", 15, p.accent))
                  .child(div().text_size(14).font_semibold().child(`Work on ${this.issue.identifier || "Linear Issue"}`)),
              )
              .child(div().text_color(p.dim).truncate().child(this.issue.title)),
          )
          .child(
            div()
              .id("agent-close")
              .size(26)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .cursor_pointer()
              .bg(p.raised)
              .hover((s) => s.bg(p.hover))
              .on_click(() => closeOverlay(props()?.overlay))
              .child(icon("x", 13, p.muted)),
          ),
      )
      .child(
        div()
          .flex_1()
          .min_h(0)
          .relative()
          .child(
            v_flex()
              .id("linear-agent-body")
              .absolute()
              .inset_0()
              .overflow_y_scroll()
              .track_scroll(this.bodyScroll)
              .gap(14)
              .when(Boolean(this.terminalId), (el) =>
                el.child(
                  this.section(
                    "Destination",
                    h_flex()
                      .gap(6)
                      .child(
                        this.chip(
                          "dest-wt",
                          "New Worktree Space",
                          this.launchMode === "worktree",
                          () => {
                            this.launchMode = "worktree";
                          },
                          p,
                          icon("git-branch", 12, this.launchMode === "worktree" ? p.accent : p.dim),
                        ),
                      )
                      .child(
                        this.chip(
                          "dest-term",
                          `Current Terminal (${this.terminalId})`,
                          this.launchMode === "terminal",
                          () => {
                            this.launchMode = "terminal";
                          },
                          p,
                          icon("terminal", 12, this.launchMode === "terminal" ? p.accent : p.dim),
                        ),
                      ),
                    p,
                  ),
                ),
              )
              .when(this.launchMode === "worktree", (el) =>
                el
                  .child(this.section("Local Git Repository (for worktree)", this.repoRow(p), p))
                  .child(this.section("Branch", this.field(this.branchInput, p, "git-branch"), p)),
              )
              .child(
                this.section(
                  "Instructions",
                  div()
                    .px(10)
                    .py(7)
                    .rounded(8)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.input)
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .child(Textarea.new(this.instructionsInput).w_full().text_size(12).text_color(p.fg)),
                  p,
                ),
              )
              .child(this.section("Skill: starts the agent's first message", this.field(this.skillInput, p, "sparkles"), p))
              .when(this.launchMode === "worktree", (el) => el.child(this.section("Agent", this.agentRow(p), p)))
              .when(Boolean(hasModels), (el) =>
                el
                  .child(this.section("Model", this.modelList(p), p))
                  .child(this.section("Reasoning", this.effortRow(p), p)),
              )
              .child(
                this.section(
                  "Options",
                  h_flex().child(
                    this.chip(
                      "subagents",
                      "Ask it to use subagents",
                      this.subagents,
                      () => {
                        this.subagents = !this.subagents;
                      },
                      p,
                      icon(this.subagents ? "check" : "sparkles", 11.5, this.subagents ? p.accent : p.dim),
                    ),
                  ),
                  p,
                ),
              ),
          )
          .child(Scrollbar.vertical("linear-agent-body").absolute().inset_0()),
      )
      .child(div().flex_none().child(this.footer(p)));
  }
}
