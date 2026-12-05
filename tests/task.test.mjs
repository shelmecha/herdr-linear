import test from "node:test";
import assert from "node:assert/strict";

import {
  branchFor,
  worktreeFolder,
  disambiguatedWorktreeFolder,
  unquoteGitPath,
  branchProblem,
  checkoutOf,
  blockingPrunablePaths,
  hasPrunableWorktree,
  mainCheckoutFromPorcelain,
  pickOfflineBaseRef,
  repoWorktreeSlug,
  repoChipLabel,
  taskFor,
} from "../mods/linear-agent/task.js";

test("branchFor prefers Linear branchName and slugifies titles cleanly", () => {
  assert.equal(
    branchFor({ identifier: "ENG-121", title: "Fix Token Refresh Race (v2)!", branchName: "dev/eng-121-auth" }),
    "dev/eng-121-auth",
  );
  assert.equal(
    branchFor({ identifier: "ENG-121", title: "Fix Token Refresh Race (v2)!" }),
    "eng-121-fix-token-refresh-race-v2",
  );
});

test("worktreeFolder and branchProblem reject unsafe branch names and escape Windows reserved names", () => {
  assert.equal(worktreeFolder("dev/eng-121-auth", "ENG-121"), "dev-eng-121-auth");
  assert.equal(worktreeFolder("...", "ENG-121"), "ENG-121");
  assert.equal(worktreeFolder("CON", "CON-1"), "wt-CON");
  assert.equal(worktreeFolder("aux.txt", "ENG-1"), "wt-aux.txt");
  assert.notEqual(
    disambiguatedWorktreeFolder("feature/ENG-1", "ENG-1"),
    disambiguatedWorktreeFolder("feature-ENG-1", "ENG-1"),
  );
  assert.equal(branchProblem(""), "The branch name is empty");
  assert.match(branchProblem("-bad"), /cannot start with "-"/);
  assert.match(branchProblem("bad..ref"), /Invalid git branch/);
  assert.equal(branchProblem("feat/eng-121"), null);
});

test("checkoutOf decodes Git octal-quoted UTF-8 paths and skips prunable worktrees", () => {
  const crlf = [
    'worktree "C:/Users/demo/caf\\303\\251/herdr-linear"',
    "HEAD e139643",
    "branch refs/heads/main",
    "",
    "worktree D:\\worktrees\\herdr-linear\\eng-121",
    "HEAD e139643",
    "branch refs/heads/eng-121-auth",
    "",
    "worktree D:\\worktrees\\herdr-linear\\stale-branch",
    "HEAD e139643",
    "branch refs/heads/stale-branch",
    "prunable gitdir file points to non-existent location",
    "",
  ].join("\r\n");

  assert.equal(unquoteGitPath('"C:/demo/caf\\303\\251"'), "C:/demo/café");
  assert.equal(unquoteGitPath('"/tmp/foo\\\\bar"'), "/tmp/foo\\bar");
  assert.equal(unquoteGitPath('"/tmp/🚀-launch"'), "/tmp/🚀-launch");
  assert.equal(repoWorktreeSlug("C:/Users/demo/code/CON", []), "wt-CON");
  assert.equal(
    repoWorktreeSlug("C:/Users/demo/CON.foo/api", ["C:/Users/demo/CON.foo/api", "C:/Users/demo/work/api"]),
    "wt-CON.foo-api",
  );
  assert.equal(repoWorktreeSlug("/tmp/foo\\bar", []), "foo-bar");
  assert.equal(mainCheckoutFromPorcelain(crlf), "C:/Users/demo/café/herdr-linear");
  assert.equal(checkoutOf(crlf, "eng-121-auth"), "D:/worktrees/herdr-linear/eng-121");
  assert.equal(checkoutOf(crlf, "stale-branch"), null);
  assert.equal(hasPrunableWorktree(crlf), true);
  assert.equal(checkoutOf(crlf, "nonexistent"), null);
});

test("taskFor strips control characters and includes repo rule reminder", () => {
  const out = taskFor(
    {
      identifier: "ENG-121\n",
      title: "Fix\tAuth",
      url: "https://linear.app/acme/issue/ENG-121",
      description: "Line 1\r\nLine 2",
    },
    "eng-121-fix-auth",
    { subagents: true, skill: "/plan", instructions: "Keep changes minimal" },
  );
  assert.equal(out.includes("\n"), false);
  assert.match(out, /^\/plan Work on Linear issue ENG-121: Fix Auth/);
  assert.match(out, /AGENTS\.md and CLAUDE\.md/);
  assert.match(out, /subagents/);
});

test("mainCheckoutFromPorcelain, pickOfflineBaseRef, and repoWorktreeSlug handle offline & same-basename repos", () => {
  const porcelain = [
    "worktree C:\\Users\\demo\\code\\main-repo",
    "HEAD 1111111",
    "branch refs/heads/main",
    "",
    "worktree D:\\worktrees\\main-repo\\feat-1",
    "HEAD 2222222",
    "branch refs/heads/feat-1",
  ].join("\r\n");

  // Even when `--git-common-dir` is a submodule `.git/modules/sub` path, porcelain's first worktree wins cleanly.
  assert.equal(
    mainCheckoutFromPorcelain(porcelain, "C:/Users/demo/parent/.git/modules/main-repo"),
    "C:/Users/demo/code/main-repo",
  );

  // Offline fallback prefers local remote-tracking ref -> local main -> HEAD
  assert.equal(pickOfflineBaseRef("main", { fetchedOk: false, hasRemoteRef: true, hasLocalRef: true }), "origin/main");
  assert.equal(pickOfflineBaseRef("main", { fetchedOk: false, hasRemoteRef: false, hasLocalRef: true }), "main");
  assert.equal(pickOfflineBaseRef("main", { fetchedOk: false, hasRemoteRef: false, hasLocalRef: false }), "HEAD");
  assert.equal(pickOfflineBaseRef("", { fetchedOk: true }), "HEAD");

  // Same-basename repos (`~/personal/api` vs `~/work/api`) never collide in worktrees or UI chips
  const allRepos = ["C:/Users/demo/personal/api", "C:/Users/demo/work/api", "C:/Users/demo/personal/web"];
  assert.equal(repoWorktreeSlug("C:/Users/demo/personal/web", allRepos), "web");
  assert.equal(repoWorktreeSlug("C:/Users/demo/personal/api", allRepos), "personal-api");
  assert.equal(repoWorktreeSlug("C:/Users/demo/work/api", allRepos), "work-api");
  assert.notEqual(
    repoWorktreeSlug("C:/Users/demo/personal/api", [], true),
    repoWorktreeSlug("C:/Users/demo/work/api", [], true),
  );

  const chipObjs = allRepos.map((cwd) => ({ cwd, on: null }));
  assert.equal(repoChipLabel("C:/Users/demo/personal/api", null, chipObjs), "personal/api");
  assert.equal(repoChipLabel("C:/Users/demo/work/api", null, chipObjs), "work/api");
  assert.equal(repoChipLabel("C:/Users/demo/personal/web", null, chipObjs), "web");

  // POSIX paths differing only by case (`/repos/App` vs `/repos/app`) stay distinct and never collide on worktree slugs
  const caseRepos = ["/repos/App", "/repos/app"];
  const slugUpper = repoWorktreeSlug("/repos/App", caseRepos);
  const slugLower = repoWorktreeSlug("/repos/app", caseRepos);
  assert.notEqual(slugUpper.toLowerCase(), slugLower.toLowerCase());

  // Overlong branch and repo names stay bounded well below Windows MAX_PATH
  const longBranch = `eng-99-${"very-long-segment-".repeat(12)}`;
  const longRepo = `C:/Users/demo/${"nested-organization-name-".repeat(4)}/${"monorepo-service-name-".repeat(4)}`;
  assert.ok(worktreeFolder(longBranch, "ENG-99").length <= 64);
  assert.ok(repoWorktreeSlug(longRepo, [longRepo]).length <= 48);

  // Targeted prunable check ignores unrelated unplugged worktrees while catching matching branch/path blocks
  const mixedPrunable = [
    "worktree E:/unplugged/other-feat",
    "HEAD 1111111",
    "branch refs/heads/other-feat",
    "prunable gitdir file points to non-existent location",
    "",
    "worktree D:/worktrees/app/blocked-feat",
    "HEAD 2222222",
    "branch refs/heads/blocked-feat",
    "prunable gitdir file points to non-existent location",
  ].join("\n");
  assert.equal(hasPrunableWorktree(mixedPrunable, "unrelated-branch", "D:/worktrees/app/unrelated"), false);
  assert.equal(hasPrunableWorktree(mixedPrunable, "blocked-feat", "D:/worktrees/app/unrelated"), true);
  assert.equal(hasPrunableWorktree(mixedPrunable, "unrelated-branch", "D:/worktrees/app/blocked-feat"), true);
  assert.deepEqual(blockingPrunablePaths(mixedPrunable, "blocked-feat", "D:/worktrees/app/unrelated"), [
    "D:/worktrees/app/blocked-feat",
  ]);
});

test("agents.js pi adapter preserves explicit --thinking off while omitting null default", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const src = fs
    .readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../mods/linear-agent/agents.js"), "utf8")
    .replace(/^import\s+.*from\s+"herdr";\r?\n/m, "const exec = async () => ({ code: 1 }), window = () => null;\n");
  const { adapterFor } = await import(`data:text/javascript;base64,${Buffer.from(src).toString("base64")}`);
  const pi = adapterFor({ key: "pi", run: ["pi"] });
  assert.deepEqual(pi.flags("anthropic/claude", "off"), ["--model", "anthropic/claude", "--thinking", "off"]);
  assert.deepEqual(pi.flags("anthropic/claude", null), ["--model", "anthropic/claude"]);
});
