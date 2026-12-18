import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  isValidEnvVarName,
  buildPwshEnvLookupArgs,
  expandHome,
  parseConfig,
  parseEnvKeyFromDotenv,
  parseWorkspaceMeta,
  parseIssues,
  ISSUES_QUERY,
  CREATE_ISSUE_MUTATION,
  UPDATE_ISSUE_MUTATION,
  parseIssueComments,
  graphqlRequest,
  fetchWorkspaceBundle,
  lookupIssuesByNumber,
  fetchIssueDetail,
  fetchProjectDetail,
  updateProjectFields,
  normPath,
  updateIssueFields,
  setIssueDueAndReminder,
  createLinearIssue,
  postIssueComment,
  serializeCache,
  hydrateCache,
} from "../mods/linear/api.js";
import {
  safeHexColor,
  stateIconName,
  priorityIconName,
  todayIso,
  isValidIsoDate,
  presetDueDate,
  localNineAmReminderIso,
  pruneReminders,
  reconcileRefreshedIssues,
  shortTargetDate,
  sortMilestones,
  dueInfo,
  commentAuthorLabels,
  commentPreview,
  urgentIssues,
  buildDailyToastPayload,
  teamsForFolder,
  scopeForFolder,
  resolveRepoForIssue,
  projectsForScope,
  workspacePickerOptions,
  projectPickerOptions,
  listKeyAction,
  statusCounts,
  resolveActiveWorkspace,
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
  sortInitiativeProjects,
} from "../mods/linear/model.js";

test("sortMilestones follows Linear sort order without mutating the result from the API", () => {
  const milestones = [
    { id: "later", sortOrder: 2.5 },
    { id: "missing", sortOrder: null },
    { id: "first", sortOrder: -1 },
    { id: "same-order", sortOrder: 2.5 },
  ];
  assert.deepEqual(sortMilestones(milestones).map(({ id }) => id), ["first", "later", "same-order", "missing"]);
  assert.equal(milestones[0].id, "later");
});

test("shortTargetDate formats a milestone's date and omits empty or invalid dates", () => {
  assert.equal(shortTargetDate("2026-12-20"), "Dec 20");
  assert.equal(shortTargetDate("2027-01-03"), "Jan 3");
  assert.equal(shortTargetDate("2027-02-30"), "");
  assert.equal(shortTargetDate(null), "");
});

test("commentAuthorLabels shortens to first names and keeps full names on a clash", () => {
  const labels = commentAuthorLabels([
    { author: "Shelvi Mae Alferez" },
    { author: "  Dave   Smith " },
    { author: "Shelvi Mae Alferez" },
    { author: "Unknown" },
    { author: null },
  ]);
  assert.equal(labels.get("Shelvi Mae Alferez"), "Shelvi");
  assert.equal(labels.get("Dave   Smith"), "Dave");
  assert.equal(labels.get("Unknown"), "Unknown");
  assert.equal(labels.size, 3);
  const clash = commentAuthorLabels([{ author: "Alex Reyes" }, { author: "Alex Tan" }, { author: "Bo Li" }]);
  assert.equal(clash.get("Alex Reyes"), "Alex Reyes");
  assert.equal(clash.get("Alex Tan"), "Alex Tan");
  assert.equal(clash.get("Bo Li"), "Bo");
  assert.equal(commentAuthorLabels().size, 0);
});

test("commentPreview flattens Markdown to plain text", () => {
  const body = "## Updates\r\n\r\n> **Fixed *today*** [the link](https://example.com/a_(b))\n- [x] `foo_bar`\n~~old~~";
  assert.equal(commentPreview(body), "Updates Fixed today the link foo_bar old");
  assert.equal(commentPreview("```js\nrun()\n```\n![Screenshot](preview.png)"), "run() Screenshot");
  assert.equal(commentPreview(null), "");
});

test("commentPreview caps the length including the ellipsis", () => {
  assert.equal(commentPreview("a".repeat(80)), "a".repeat(80));
  assert.equal(commentPreview("a".repeat(81)), `${"a".repeat(79)}…`);
  assert.equal(commentPreview("🌱 grows", 4), "🌱 g…");
  assert.equal(commentPreview("hello", 0), "");
});

test("list key actions map status keys and confine navigation to an open picker", () => {
  const statuses = ["all", "due", "todo", "doing", "backlog"];
  statuses.forEach((status, index) => {
    assert.deepEqual(listKeyAction(String(index + 1)), { type: "status", status });
  });
  for (const [key, delta] of [["j", 1], ["down", 1], ["k", -1], ["up", -1]]) {
    assert.deepEqual(listKeyAction(key), { type: "move", delta });
    assert.deepEqual(listKeyAction(key, "workspace"), { type: "move-picker", delta });
  }
  for (const [key, type] of Object.entries({
    enter: "detail", escape: "escape", n: "create", b: "board", g: "group",
    r: "refresh", "/": "search", o: "browser", a: "agent",
  })) {
    assert.deepEqual(listKeyAction(key), { type });
  }
  assert.deepEqual(listKeyAction("enter", "workspace"), { type: "pick" });
  assert.deepEqual(listKeyAction("escape", "workspace"), { type: "close-picker" });
  assert.equal(listKeyAction("p", "workspace", 2), null);
  assert.deepEqual(listKeyAction("w", "workspace", 2), { type: "toggle-picker", picker: "workspace" });
  assert.equal(listKeyAction("w", null, 1), null);
  assert.equal(listKeyAction("ctrl-1"), null);
  for (const key of ["n", "b", "g", "r", "/", "o", "a", "1", "2", "3", "4", "5"]) {
    assert.equal(listKeyAction(key, "workspace"), null);
  }
});

test("status counts share the filter predicates within the supplied workspace and space scope", () => {
  const base = [
    { ws: "personal", team: "APP", stateType: "unstarted", dueDate: "2026-12-12" },
    { ws: "personal", team: "APP", stateType: "started" },
    { ws: "personal", team: "APP", stateType: "triage", dueDate: "2026-12-13" },
    { ws: "personal", team: "APP", stateType: "backlog" },
    { ws: "personal", team: "WEB", stateType: "unstarted", dueDate: "2026-12-14" },
    { ws: "work", team: "APP", stateType: "unstarted", dueDate: "2026-12-15" },
  ];
  const scope = { ws: "personal", repoScope: "space", repoTeams: ["APP"] };
  const counts = statusCounts(filterIssues(base, scope));
  assert.deepEqual(counts, { all: 4, due: 2, todo: 1, doing: 1, backlog: 1 });
  for (const [status, count] of Object.entries(counts)) {
    assert.equal(filterIssues(base, { ...scope, status }).length, count);
  }
  assert.deepEqual(statusCounts(), { all: 0, due: 0, todo: 0, doing: 0, backlog: 0 });
});

test("picker options preserve workspace labels and project counts including empty projects", () => {
  const workspaces = workspacePickerOptions(
    ["personal", "work", "other"], [{ ws: "work" }, { ws: "work" }],
    { work: { label: "Work", issuesTruncated: true } }, { other: "Other" }, "work",
  );
  assert.deepEqual(workspaces.map(({ value, label, count, truncated, current }) =>
    [value, label, count, truncated, current]), [
    ["personal", "Personal", 0, false, false],
    ["work", "Work", 2, true, true],
    ["other", "Other", 0, false, false],
  ]);
  const projects = [{ name: "Core", count: 3 }, { name: "Empty", count: 0 }];
  assert.deepEqual(projectPickerOptions(projects, 2, 5, "work", "Core").map(({ id, label, count, current }) =>
    [id, label, count, current]), [
    ["pf-all", "All projects", 5, false],
    ["pf-none", "No project", 2, false],
    ["pf-item-work-Core", "Core", 3, true],
    ["pf-item-work-Empty", "Empty", 0, false],
  ]);
  assert.deepEqual(projectPickerOptions([], 0, 0, "work", "all").map(({ value }) => value), ["all"]);
});

test("parseEnvKeyFromDotenv handles export, quotes, comments, and CRLF", () => {
  const sample = [
    "# comment",
    "OTHER_KEY=abc",
    'export LINEAR_API_KEY="lin_api_example_123" # trailing',
  ].join("\r\n");
  assert.equal(parseEnvKeyFromDotenv(sample, "LINEAR_API_KEY"), "lin_api_example_123");
  assert.equal(parseEnvKeyFromDotenv("LINEAR_API_KEY='lin_single'\n", "LINEAR_API_KEY"), "lin_single");
  assert.equal(parseEnvKeyFromDotenv("LINEAR_API_KEY = spaced_val\n", "LINEAR_API_KEY"), "spaced_val");
  assert.equal(parseEnvKeyFromDotenv("LINEAR_API_KEY=first\nLINEAR_API_KEY=last\n", "LINEAR_API_KEY"), "last");
  assert.equal(parseEnvKeyFromDotenv("FOO=bar", "LINEAR_API_KEY"), null);
  assert.equal(expandHome("~/repo", "C:/"), "C:/repo");
  assert.equal(expandHome("~/repo", "/"), "/repo");
});

test("parseConfig expands tilde paths, normalizes Windows slashes, and merges repos into repoChoices", () => {
  const raw = JSON.stringify({
    repos: {
      eng: "~/code/acme-api",
      WEB: "C:\\Users\\demo\\code\\acme-web\\",
    },
    repoChoices: ["~/code/acme-infra"],
    workspaces: {
      Personal: { label: "Personal", envVar: "LINEAR_PERSONAL_KEY" },
    },
  });
  const cfg = parseConfig(raw, "C:\\Users\\demo");
  assert.equal(cfg.repos.ENG, "C:/Users/demo/code/acme-api");
  assert.equal(cfg.repos.WEB, "C:/Users/demo/code/acme-web");
  assert.deepEqual(cfg.repoChoices, [
    "C:/Users/demo/code/acme-infra",
    "C:/Users/demo/code/acme-api",
    "C:/Users/demo/code/acme-web",
  ]);
  assert.equal(cfg.workspaces.personal.envVar, "LINEAR_PERSONAL_KEY");
});

test("parseWorkspaceMeta and parseIssues attach doneStateId and sort states", () => {
  const metaJson = {
    data: {
      viewer: { id: "u1", name: "Alex" },
      organization: { id: "o1", name: "Acme", urlKey: "acme" },
      teams: {
        nodes: [
          {
            id: "t1",
            key: "ENG",
            name: "Engineering",
            states: {
              nodes: [
                { id: "s_done", name: "Done", type: "completed", position: 1 },
                { id: "s_todo", name: "Todo", type: "unstarted", position: 0 },
                { id: "s_prog", name: "In Progress", type: "started", position: 0 },
              ],
            },
          },
        ],
      },
      projects: {
        nodes: [
          { id: "p1", name: "Core API", state: "started", teams: { nodes: [{ id: "t1", key: "ENG" }] } },
          { id: "p_done", name: "Archived Old", state: "completed", teams: { nodes: [] } },
        ],
      },
    },
  };
  const meta = parseWorkspaceMeta(metaJson, "personal");
  assert.equal(meta.teams[0].doneStateId, "s_done");
  assert.equal(meta.teams[0].defaultTodoStateId, "s_todo");
  assert.deepEqual(meta.teams[0].states.map((s) => s.id), ["s_todo", "s_prog", "s_done"]);
  assert.equal(meta.projects.length, 1);

  const issuesJson = {
    data: {
      issues: {
        nodes: [
          {
            id: "i1",
            identifier: "ENG-121",
            createdAt: "2025-12-31T17:00:00Z",
            title: "Fix token refresh race condition",
            url: "https://linear.app/acme/issue/ENG-121",
            priority: 2,
            priorityLabel: "High",
            dueDate: "2027-01-05",
            snoozedUntilAt: "2027-01-05T01:00:00.000Z",
            state: { id: "s_todo", name: "Todo", type: "unstarted", color: "#e2e2e2" },
            team: { id: "t1", key: "ENG", name: "Engineering" },
            project: { id: "p1", name: "Core API" },
          },
        ],
      },
    },
  };
  const issues = parseIssues(issuesJson, "personal", meta);
  assert.equal(issues[0].doneStateId, "s_done");
  assert.equal(issues[0].project, "Core API");
  for (const query of [ISSUES_QUERY, CREATE_ISSUE_MUTATION, UPDATE_ISSUE_MUTATION]) {
    assert.match(query, /\bcreatedAt\b/);
  }
  assert.equal(issues[0].createdAt, "2025-12-31T17:00:00Z");
  assert.equal(hydrateCache(serializeCache({ issues })).issues[0].createdAt, issues[0].createdAt);
});

test("parseIssueComments sorts comments chronologically", () => {
  const res = parseIssueComments({
    data: {
      issue: {
        id: "i1",
        description: "Body",
        comments: {
          nodes: [
            { id: "c2", body: "Later", createdAt: "2026-12-04T10:00:00Z", user: { name: "Alex" } },
            { id: "c1", body: "Earlier", createdAt: "2026-12-04T08:00:00Z", user: { name: "Sam" } },
          ],
        },
      },
    },
  });
  assert.deepEqual(res.comments.map((c) => c.id), ["c1", "c2"]);
});

test("setIssueDueAndReminder dispatches both issueUpdate and issueReminder", async () => {
  const calls = [];
  const fakeFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.query.includes("UpdateIssue")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              issueUpdate: {
                success: true,
                issue: {
                  id: "i1",
                  identifier: "ENG-121",
                  title: "Auth",
                  dueDate: body.variables.input.dueDate,
                  state: { id: "s1", name: "Todo", type: "unstarted" },
                  team: { id: "t1", key: "ENG", name: "Engineering" },
                },
              },
            },
          }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          data: {
            issueReminder: {
              success: true,
              issue: { id: "i1", snoozedUntilAt: body.variables.reminderAt },
            },
          },
        }),
    };
  };

  const updated = await setIssueDueAndReminder(
    "fake_token",
    "i1",
    { dueDate: "2027-01-05", reminderAt: "2027-01-05T01:00:00.000Z" },
    "personal",
    null,
    fakeFetch,
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].variables.input, { dueDate: "2027-01-05" });
  assert.equal(calls[1].variables.reminderAt, "2027-01-05T01:00:00.000Z");
  assert.equal(updated.reminderAt, "2027-01-05T01:00:00.000Z");
  assert.equal(updated.reminderScheduled, true);

  // Clearing due date must NOT touch snoozedUntilAt (Triage Snooze)
  await setIssueDueAndReminder("fake_token", "i1", { dueDate: null, reminderAt: null }, "personal", null, fakeFetch);
  assert.deepEqual(calls[2].variables.input, { dueDate: null });

  // Partial reminder failure still returns the saved dueDate + reminderWarning
  const failRemFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.query.includes("UpdateIssue")) return fakeFetch(_url, opts);
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: { issueReminder: { success: false } } }) };
  };
  const partial = await setIssueDueAndReminder(
    "fake_token",
    "i1",
    { dueDate: "2027-01-10", reminderAt: "2027-01-10T01:00:00.000Z" },
    "personal",
    null,
    failRemFetch,
  );
  assert.equal(partial.dueDate, "2027-01-10");
  assert.equal(partial.reminderScheduled, false);
  assert.match(partial.reminderWarning, /rejected issueReminder/);
});

test("createLinearIssue and postIssueComment work with mocked GraphQL", async () => {
  const fakeFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.query.includes("CreateIssue")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              issueCreate: {
                success: true,
                issue: {
                  id: "i99",
                  identifier: "ENG-199",
                  title: body.variables.input.title,
                  dueDate: body.variables.input.dueDate ?? null,
                  state: { id: "s1", name: "Todo", type: "unstarted" },
                  team: { id: "t1", key: "ENG", name: "Engineering" },
                },
              },
            },
          }),
      };
    }
    if (body.query.includes("SetIssueReminder")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: { issueReminder: { success: true } },
          }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          data: {
            commentCreate: {
              success: true,
              comment: { id: "c9", body: body.variables.input.body, createdAt: "2026-12-04T07:00:00Z", user: { name: "Alex" } },
            },
          },
        }),
    };
  };

  const { issue: created, reminderWarning } = await createLinearIssue(
    "fake_token",
    { teamId: "t1", title: "Ship Herdr Linear v1", dueDate: "2026-12-05" },
    "2026-12-05T01:00:00.000Z",
    "personal",
    null,
    fakeFetch,
  );
  assert.equal(reminderWarning, null);
  assert.equal(created.identifier, "ENG-199");
  assert.equal(created.reminderAt, "2026-12-05T01:00:00.000Z");

  const cmt = await postIssueComment("fake_token", "i99", "  Looks great!  ", fakeFetch);
  assert.equal(cmt.body, "Looks great!");
});

test("serializeCache strips unexpected fields & descriptions, and envVar/color validators reject unsafe strings", () => {
  assert.equal(isValidEnvVarName("LINEAR_API_KEY"), true);
  assert.equal(isValidEnvVarName("BAD; rm -rf /"), false);
  const pwshArgs = buildPwshEnvLookupArgs(["LINEAR_API_KEY", "BAD;evil"]);
  assert.equal(pwshArgs.includes("--"), false);
  assert.match(pwshArgs[3], /@('LINEAR_API_KEY')|\('LINEAR_API_KEY'\)/);
  const badCfg = parseConfig(JSON.stringify({ workspaces: { p: { envVar: "BAD$(whoami)" } } }), "C:/Users/demo");
  assert.match(badCfg.error, /Invalid envVar name/);

  assert.equal(safeHexColor("#5e6ad2", "#000000"), "#5e6ad2");
  assert.equal(safeHexColor("accent", "#888888"), "#888888");
  assert.equal(stateIconName("started", "In Review"), "state-review");
  assert.equal(stateIconName("started", "In Progress"), "state-started");
  assert.equal(stateIconName("backlog", "Backlog"), "state-backlog");
  assert.equal(priorityIconName(1), "prio-urgent");
  assert.equal(priorityIconName(2), "prio-high");
  assert.equal(priorityIconName(0), "prio-none");

  const raw = serializeCache({
    metas: { personal: { ws: "personal", label: "Personal", apiKey: "MUST_NOT_SAVE", teams: [], projects: [] } },
    issues: [{ id: "1", identifier: "ENG-1", title: "Test", description: "SECRET_LONG_BODY" }],
  });
  assert.equal(raw.includes("MUST_NOT_SAVE"), false);
  assert.equal(raw.includes("SECRET_LONG_BODY"), false);
  const hydrated = hydrateCache(raw);
  assert.equal(hydrated.issues.length, 1);
  assert.equal(hydrated.issues[0].description, null);
  assert.equal(hydrated.metas.personal.apiKey, undefined);
});

test("fetchWorkspaceBundle paginates teams, projects, and issues across multiple pages", async () => {
  const fakeFetch = async (_url, opts) => {
    const { query, variables } = JSON.parse(opts.body);
    if (query.includes("WorkspaceMeta")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              viewer: { id: "u1", name: "Alex" },
              organization: { id: "o1", name: "Org", urlKey: "org" },
              teams: { pageInfo: { hasNextPage: true, endCursor: "tc1" }, nodes: [{ id: "t1", key: "ENG", name: "Eng", states: { nodes: [] } }] },
              projects: { pageInfo: { hasNextPage: true, endCursor: "pc1" }, nodes: [{ id: "p1", name: "Alpha", state: "started", teams: { nodes: [] } }] },
            },
          }),
      };
    }
    if (query.includes("TeamsPage")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: { teams: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: "t2", key: "WEB", name: "Web", states: { nodes: [] } }] } },
          }),
      };
    }
    if (query.includes("ProjectsPage")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: { projects: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: "p2", name: "Beta", state: "started", teams: { nodes: [] } }] } },
          }),
      };
    }
    const page2 = variables.after === "ic1";
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          data: {
            issues: {
              pageInfo: { hasNextPage: !page2, endCursor: page2 ? null : "ic1" },
              nodes: [{ id: page2 ? "i2" : "i1", identifier: page2 ? "ENG-2" : "ENG-1", title: "Item", state: { id: "s", name: "Todo", type: "unstarted" }, team: { id: "t1", key: "ENG", name: "Eng" } }],
            },
          },
        }),
    };
  };
  const bundle = await fetchWorkspaceBundle("fake_token", "personal", "Personal", fakeFetch);
  assert.equal(bundle.meta.teams.length, 2);
  assert.equal(bundle.meta.projects.length, 2);
  assert.equal(bundle.issues.length, 2);
  assert.equal(bundle.meta.issuesTruncated, false);
});

test("due date presets, calendar validation, and 9:00 AM reminder math", () => {
  assert.equal(isValidIsoDate("2026-12-04"), true);
  assert.equal(isValidIsoDate("2026-02-30"), false);
  assert.equal(isValidIsoDate("not-a-date"), false);

  // Friday Dec 4, 2026 07:00 local time
  const friMorning = new Date(2026, 11, 4, 7, 0, 0, 0);
  assert.equal(todayIso(friMorning), "2026-12-04");
  assert.equal(presetDueDate("today", friMorning), "2026-12-04");
  assert.equal(presetDueDate("tomorrow", friMorning), "2026-12-05");
  assert.equal(presetDueDate("next_mon", friMorning), "2026-12-07");
  assert.equal(presetDueDate("plus_7d", friMorning), "2026-12-11");
  assert.equal(presetDueDate("clear", friMorning), null);

  // Before 9 AM: schedules 9:00 AM same day
  const remMorning = new Date(localNineAmReminderIso("2026-12-04", friMorning));
  assert.equal(remMorning.getHours(), 9);
  assert.equal(remMorning.getMinutes(), 0);

  // After 9 AM on same day: returns null rather than scheduling a surprise non-9AM time
  const friAfternoon = new Date(2026, 11, 4, 14, 15, 0, 0);
  assert.equal(localNineAmReminderIso("2026-12-04", friAfternoon), null);

  assert.equal(dueInfo("2026-12-01", "2026-12-04").kind, "overdue");
  assert.equal(dueInfo("2026-12-04", "2026-12-04").kind, "today");
  assert.equal(dueInfo("2027-01-05", "2026-12-04").kind, "upcoming");
});

test("teamsForFolder matches both main checkout and D:/worktrees/<repo>/<branch>", () => {
  const repos = {
    ENG: "C:/Users/demo/code/acme-api",
    WEB: "C:/Users/demo/code/acme-web",
  };
  assert.deepEqual(teamsForFolder("C:\\Users\\demo\\code\\acme-api\\src", repos), ["ENG"]);
  assert.deepEqual(teamsForFolder("D:/worktrees/acme-api/eng-121-auth", repos), ["ENG"]);
  assert.deepEqual(teamsForFolder("D:/scratch/random", repos), []);

  // Project-per-repo auto-slug & explicit project mapping win over Team-per-repo
  const cfg = {
    repos: { ENG: "C:/Users/demo/code/acme-api" },
    projects: { "design system": "C:/Users/demo/code/ui-kit" },
    repoChoices: ["C:/Users/demo/code/acme-cli", "C:/Users/demo/code/acme-api", "C:/Users/demo/code/ui-kit"],
  };
  const issues = [{ id: "1", team: "P", project: "acme-cli" }, { id: "2", team: "P", project: "Design System" }];
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/acme-cli", cfg, issues, {}), {
    teams: [],
    projects: ["acme-cli"],
    label: "acme-cli",
  });
  assert.equal(resolveRepoForIssue({ team: "P", project: "acme-cli" }, cfg), "C:/Users/demo/code/acme-cli");
  assert.equal(resolveRepoForIssue({ team: "P", project: "Design System" }, cfg), "C:/Users/demo/code/ui-kit");
  assert.equal(resolveRepoForIssue({ team: "ENG", project: "Q1 Roadmap" }, cfg), "C:/Users/demo/code/acme-api");
});

test("filterIssues, groupIssues, projectsForScope, and urgent toast payload", () => {
  const sample = [
    {
      id: "1",
      ws: "personal",
      identifier: "ENG-121",
      title: "Token refresh check",
      team: "ENG",
      project: "Core API",
      state: "Todo",
      stateType: "unstarted",
      dueDate: "2026-12-04",
      priority: 2,
      updatedAt: "2026-12-04T01:00:00Z",
    },
    {
      id: "2",
      ws: "work",
      identifier: "WEB-88",
      title: "Session router",
      team: "WEB",
      project: null,
      state: "In Progress",
      stateType: "started",
      dueDate: "2026-12-01",
      priority: 1,
      updatedAt: "2026-12-04T02:00:00Z",
    },
  ];

  assert.equal(filterIssues(sample, { ws: "personal", status: "all" }).length, 1);
  assert.equal(filterIssues(sample, { repoScope: "space", repoTeams: ["WEB"], status: "all" })[0].id, "2");
  assert.equal(filterIssues(sample, { project: "__none__", status: "all" })[0].id, "2");

  const byProj = groupIssues(sample, "project");
  assert.deepEqual(byProj.map((g) => g.label), ["Core API", "No project"]);

  const byState = groupIssues(sample, "state");
  assert.deepEqual(byState.map((g) => g.label), ["In Progress", "Todo"]);

  const pScope = projectsForScope(sample, {}, { ws: "all" });
  assert.equal(pScope.ungroupedCount, 1);
  assert.equal(pScope.projects[0].name, "Core API");

  const urgent = urgentIssues(sample, "2026-12-04");
  assert.deepEqual(urgent.map((i) => i.id), ["2", "1"]);
  const toast = buildDailyToastPayload(sample, "2026-12-04");
  assert.match(toast.title, /1 due today · 1 overdue/);
  assert.match(toast.body, /WEB-88/);
});

test("matchLiveHerdrTargets enforces token boundaries so ENG-12 never matches ENG-121", () => {
  const issues = [
    { id: "a", identifier: "ENG-12", branchName: "eng-12-short" },
    { id: "b", identifier: "ENG-121", branchName: "eng-121-auth" },
  ];
  const spacesList = [
    {
      id: "sp1",
      name: "acme-api",
      folder: "D:/worktrees/acme-api/eng-121-auth",
      branch: "eng-121-auth",
      active: true,
      tabs: [{ id: "tb1", name: "ENG-121 Auth", active: true, status: "working" }],
    },
  ];
  const panesList = [
    {
      pane: "pa1",
      tab: "tb1",
      terminal: "t9",
      branch: "eng-121-auth",
      cwd: "D:/worktrees/acme-api/eng-121-auth",
      status: "working",
      focused: true,
    },
  ];

  const matched = matchLiveHerdrTargets(issues, spacesList, panesList);
  assert.equal(matched.has("a"), false);
  assert.equal(matched.get("b")?.tabId, "tb1");
  assert.equal(matched.get("b")?.status, "working");

  const brief = formatTerminalBrief(
    { identifier: "ENG-121", title: "Auth", url: "https://linear.app/x", state: "Todo", description: "Check expiry" },
    [{ author: "Alex", body: "Ready for review" }],
  );
  assert.match(brief, /ENG-121/);
  assert.match(brief, /Ready for review/);
});

test("fetchWorkspaceBundle rejects cleanly without unhandledRejection when metadata fails early", async () => {
  let unhandled = false;
  const onUnhandled = () => {
    unhandled = true;
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    const slowIssuesFastFailMeta = async (_url, opts) => {
      const { query } = JSON.parse(opts.body);
      if (query.includes("WorkspaceMeta")) {
        return { ok: false, status: 401, text: async () => '{"errors":[{"message":"Unauthorized"}]}' };
      }
      await new Promise((r) => setTimeout(r, 25));
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: { issues: { pageInfo: { hasNextPage: false }, nodes: [] } } }),
      };
    };
    await assert.rejects(() => fetchWorkspaceBundle("bad_key", "personal", "Personal", slowIssuesFastFailMeta), /Invalid/);
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(unhandled, false);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("hydrateCache tolerates corrupt null entries, and setIssueDueAndReminder clears stale reminderAt when afternoon due date has no reminder", async () => {
  const corrupt = JSON.stringify({
    v: 1,
    savedAt: 123,
    metas: { personal: null, valid: { ws: "valid", teams: [null, { id: "t1" }], projects: "bad" } },
    issues: [null, 42, {}, { id: "ok1", identifier: "ENG-9", title: "Safe", children: [null], labels: [null] }],
  });
  const hydrated = hydrateCache(corrupt);
  assert.equal(hydrated.issues.length, 1);
  assert.equal(hydrated.issues[0].id, "ok1");
  assert.deepEqual(hydrated.issues[0].children, []);
  assert.equal(hydrated.metas.personal, undefined);
  assert.deepEqual(hydrated.metas.valid.projects, []);

  const fakeUpdateOnly = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          data: {
            issueUpdate: {
              success: true,
              issue: {
                id: "i1",
                identifier: "ENG-1",
                title: "Today PM",
                dueDate: body.variables.input.dueDate,
                reminderAt: "2027-02-01T01:00:00.000Z",
                state: { id: "s1", name: "Todo", type: "unstarted" },
                team: { id: "t1", key: "ENG", name: "Eng" },
              },
            },
          },
        }),
    };
  };
  const updated = await setIssueDueAndReminder(
    "fake_token",
    "i1",
    { dueDate: "2026-12-04", reminderAt: null },
    "personal",
    null,
    fakeUpdateOnly,
  );
  assert.equal(updated.dueDate, "2026-12-04");
  assert.equal(updated.reminderAt, null);
  assert.equal(updated.reminderScheduled, false);
});

test("pruneReminders, reconcileRefreshedIssues, repoProjects in projectsForScope, and multi-org identifier disambiguation", async () => {
  const nowTs = Date.parse("2026-12-04T09:05:00Z");
  const { next, changed } = pruneReminders(
    {
      expired: "2026-12-04T09:00:00Z",
      future: "2026-12-05T09:00:00Z",
      corrupt: "not-a-date",
    },
    nowTs,
  );
  assert.equal(changed, true);
  assert.deepEqual(next, { future: "2026-12-05T09:00:00Z" });

  // Tombstone & in-flight mutation reconciliation prevents completed-card resurrection even past wall-clock TTL
  // when `refreshStartSeq < entry.seq` (a slow refresh started before the mutation finished).
  const overrides = new Map([
    ["done-1", { seq: 2, until: nowTs + 20_000, closed: true }],
    [
      "edited-1",
      {
        seq: 2,
        until: nowTs + 15_000,
        closed: false,
        patch: { id: "edited-1", state: "In Progress", updatedAt: "2026-12-04T09:05:00Z" },
      },
    ],
    [
      "created-1",
      {
        seq: 2,
        until: nowTs + 15_000,
        closed: false,
        created: true,
        patch: { id: "created-1", identifier: "ENG-200", state: "Todo", updatedAt: "2026-12-04T09:05:00Z" },
      },
    ],
  ]);
  const staleServerSnapshot = [
    { id: "done-1", identifier: "ENG-10", state: "Todo", updatedAt: "2026-12-04T09:00:00Z" },
    { id: "edited-1", identifier: "ENG-11", state: "Todo", updatedAt: "2026-12-04T09:00:00Z" },
  ];
  // Even 5 minutes later (`nowTs + 300_000`), a pre-mutation refresh (`refreshStartSeq = 1 < seq 2`) cannot resurrect `done-1`!
  const reconciledSlow = reconcileRefreshedIssues(staleServerSnapshot, overrides, nowTs + 300_000, 1);
  assert.deepEqual(reconciledSlow.map((i) => i.id), ["created-1", "edited-1"]);
  assert.equal(reconciledSlow[1].state, "In Progress");

  // Once a post-mutation refresh (`refreshStartSeq = 2`) arrives after TTL, expired tombstones clean up cleanly.
  reconcileRefreshedIssues([], overrides, nowTs + 300_000, 2);
  assert.equal(overrides.size, 0);

  // Removed-workspace created overrides are purged immediately so removed orgs never linger
  const removedOrgMap = new Map([
    ["gone-1", { seq: 5, until: nowTs + 60_000, created: true, patch: { id: "gone-1", ws: "removed" } }],
  ]);
  assert.deepEqual(reconcileRefreshedIssues([], removedOrgMap, nowTs, 1, new Set(["personal"])), []);
  assert.equal(removedOrgMap.size, 0);

  // Cross-org project name in orgB never shadows orgA's mapped team in scopeForFolder + filterIssues
  const crossScope = scopeForFolder("/root/repo", { repos: { ENG: "/root/repo" } }, [], { orgB: { projects: [{ name: "Repo" }] } }, "all");
  assert.deepEqual(crossScope.teams, ["ENG"]);
  assert.deepEqual(crossScope.projects, ["Repo"]);
  assert.equal(
    filterIssues(
      [{ id: "a1", ws: "orgA", team: "ENG", project: null, stateType: "unstarted" }],
      { ws: "orgA", status: "all", repoScope: "space", repoTeams: crossScope.teams, repoProjects: crossScope.projects },
    ).length,
    1,
  );

  // Disambiguated worktree slugs & custom worktreeRoot prevent same-basename repos from cross-matching
  const sameBaseCfg = {
    repos: { PAPI: "C:/Users/demo/personal/api", WAPI: "C:/Users/demo/work/api" },
    repoChoices: ["C:/Users/demo/personal/api", "C:/Users/demo/work/api"],
    worktreeRoot: "D:/custom-wt",
  };
  assert.deepEqual(scopeForFolder("D:/custom-wt/work-api/eng-1", sameBaseCfg, [], {}, "all").teams, ["WAPI"]);
  assert.deepEqual(scopeForFolder("D:/custom-wt/api/eng-1", sameBaseCfg, [], {}, "all").teams, []);

  // Hash-suffixed repo slugs emitted by `repoWorktreeSlug(..., true)` also match cleanly
  const { repoWorktreeSlug } = await import("../mods/linear-agent/task.js");
  const hashedSlug = repoWorktreeSlug("C:/Users/demo/work/api", [], true);
  assert.deepEqual(scopeForFolder(`D:/custom-wt/${hashedSlug}/eng-1`, sameBaseCfg, [], {}, "all").teams, ["WAPI"]);

  // projectsForScope respects repoProjects in 1-project-per-repo spaces
  const scopedProjs = projectsForScope(
    [
      { id: "1", ws: "personal", team: "P", project: "acme-cli" },
      { id: "2", ws: "personal", team: "P", project: "acme-web" },
    ],
    { personal: { projects: [{ id: "p1", name: "acme-cli" }, { id: "p2", name: "acme-web" }] } },
    { ws: "personal", repoScope: "space", repoProjects: ["acme-cli"] },
  );
  assert.deepEqual(scopedProjs.projects.map((p) => p.name), ["acme-cli"]);

  // Multi-org duplicate identifier (`ENG-12` in Personal vs Work) only matches the mapped repo's pane!
  const dupIssues = [
    { id: "pers-12", ws: "personal", identifier: "ENG-12", team: "ENG", project: null, branchName: null },
    { id: "work-12", ws: "work", identifier: "ENG-12", team: "WENG", project: "Work App", branchName: null },
  ];
  const cfg = {
    projects: { "work app": "C:/Users/demo/code/work-app" },
    repoChoices: ["C:/Users/demo/code/work-app"],
  };
  const workSpaces = [
    {
      id: "sp-work",
      name: "work-app",
      folder: "C:/Users/demo/code/work-app",
      active: true,
      tabs: [{ id: "tb-work", name: "ENG-12 Fix", active: true, status: "working" }],
    },
  ];
  const workPanes = [
    {
      pane: "pa-work",
      tab: "tb-work",
      terminal: "t1",
      cwd: "C:/Users/demo/code/work-app",
      title: "ENG-12",
      status: "working",
      focused: true,
    },
  ];
  const matches = matchLiveHerdrTargets(dupIssues, workSpaces, workPanes, cfg);
  assert.equal(matches.has("work-12"), true);
  assert.equal(matches.has("pers-12"), false);

  // Even with ZERO repo mapping, an ambiguous bare `ENG-12` pane never attaches to both orgs' issues,
  // while an exact branchName disambiguates to the owning org only!
  const unmappedAmbiguous = matchLiveHerdrTargets(
    [
      { id: "p12", ws: "personal", identifier: "ENG-12", team: "ENG", project: null, branchName: "eng-12-personal" },
      { id: "w12", ws: "acme", identifier: "ENG-12", team: "ENG", project: null, branchName: "eng-12-acme" },
    ],
    [{ id: "sp1", name: "scratch", folder: "C:/scratch", tabs: [{ id: "tb1", name: "ENG-12", status: "working" }] }],
    [{ pane: "pa1", tab: "tb1", terminal: "t1", cwd: "C:/scratch", title: "ENG-12", branch: "", status: "working" }],
    {},
  );
  assert.equal(unmappedAmbiguous.size, 0);

  const branchDisambiguated = matchLiveHerdrTargets(
    [
      { id: "p12", ws: "personal", identifier: "ENG-12", team: "ENG", project: null, branchName: "eng-12-personal" },
      { id: "w12", ws: "acme", identifier: "ENG-12", team: "ENG", project: null, branchName: "eng-12-acme" },
    ],
    [{ id: "sp1", name: "scratch", folder: "C:/scratch", tabs: [{ id: "tb1", name: "ENG-12", status: "working" }] }],
    [{ pane: "pa1", tab: "tb1", terminal: "t1", cwd: "C:/scratch", title: "ENG-12", branch: "eng-12-acme", status: "working" }],
    {},
  );
  assert.equal(branchDisambiguated.has("w12"), true);
  assert.equal(branchDisambiguated.has("p12"), false);

  // Even when two orgs have the exact same branchName and no repo/project mapping, cross-org ties are
  // rejected deterministically in BOTH input orders instead of picking whichever org came first!
  const sameBranchPair = [
    { id: "p12", ws: "personal", identifier: "ENG-12", team: "ENG", project: null, branchName: "eng-12" },
    { id: "w12", ws: "acme", identifier: "ENG-12", team: "ENG", project: null, branchName: "eng-12" },
  ];
  const sameBranchSpaces = [{ id: "sp1", name: "scratch", folder: "C:/scratch", tabs: [{ id: "tb1", name: "ENG-12", status: "working" }] }];
  const sameBranchPanes = [{ pane: "pa1", tab: "tb1", terminal: "t1", cwd: "C:/scratch", title: "ENG-12", branch: "eng-12", status: "working" }];
  assert.equal(matchLiveHerdrTargets(sameBranchPair, sameBranchSpaces, sameBranchPanes, {}).size, 0);
  assert.equal(matchLiveHerdrTargets([...sameBranchPair].reverse(), sameBranchSpaces, sameBranchPanes, {}).size, 0);
});

test("repository source tree contains zero live API tokens or private keys", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const secretRegex =
    /lin_api_(?!example_123\b)[A-Za-z0-9]{12,}|lin_oauth_[A-Za-z0-9]{12,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[0-9A-Za-z-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;

  const walk = (dir) => {
    const out = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === ".git" || ent.name === "node_modules") continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walk(full));
      else out.push(full);
    }
    return out;
  };

  for (const filePath of walk(repoRoot)) {
    const rel = path.relative(repoRoot, filePath);
    assert.notEqual(path.basename(filePath).toLowerCase(), "linear.json", `linear.json must never live in repo (${rel})`);
    const content = fs.readFileSync(filePath, "utf8");
    assert.equal(secretRegex.test(content), false, `Potential token/secret detected in ${rel}`);
  }
});

test("updateIssueFields rejects null payload and open.js safeUrl enforces strict credential-free https:// URLs", async () => {
  await assert.rejects(
    () =>
      updateIssueFields("fake_token", "i1", { priority: 1 }, "personal", null, async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: { issueUpdate: null } }),
      })),
    /rejected issueUpdate/,
  );

  // Evaluate pure safeUrl helper from open.js without Herdr host module
  const openSrc = fs
    .readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../mods/linear/open.js"), "utf8")
    .replace(/^import\s+.*from\s+"herdr";\r?\n/m, "const exec = () => {}, window = () => null, checking = () => true;\n");
  const modUrl = `data:text/javascript;base64,${Buffer.from(openSrc).toString("base64")}`;
  const { safeUrl } = await import(modUrl);
  assert.equal(safeUrl("https://linear.app/acme/issue/ENG-1"), "https://linear.app/acme/issue/ENG-1");
  assert.equal(safeUrl("https:example.com"), null);
  assert.equal(safeUrl("https://user:pass@example.com/path"), null);
  assert.equal(safeUrl("http://linear.app/acme"), null);
  assert.equal(safeUrl("javascript:alert(1)"), null);
});

test("fetchIssueDetail paginates >50 comments, GraphQL parsers tolerate null nodes, and POSIX paths preserve case & literal backslashes", async () => {
  // 1. Multi-page comment pagination (>50 comments) + nullable comment entries
  let calls = 0;
  const pagedDetailFetch = async (_url, opts) => {
    calls++;
    const { variables } = JSON.parse(opts.body);
    if (!variables.after) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              issue: {
                id: "iss-1",
                updatedAt: "2026-12-04T09:00:00.000Z",
                description: null,
                dueDate: null,
                snoozedUntilAt: null,
                comments: {
                  pageInfo: { hasNextPage: true, endCursor: "cur-50" },
                  nodes: [
                    null,
                    { id: "c2", body: "Second", createdAt: "2026-12-04T08:02:00.000Z", user: { name: "Bob" } },
                  ],
                },
              },
            },
          }),
      };
    }
    assert.equal(variables.after, "cur-50");
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          data: {
            issue: {
              comments: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  { id: "c1", body: "First", createdAt: "2026-12-04T08:01:00.000Z", user: null },
                  { id: "c2", body: "Second", createdAt: "2026-12-04T08:02:00.000Z", user: { name: "Bob" } },
                ],
              },
            },
          },
        }),
    };
  };
  const detail = await fetchIssueDetail("fake_token", "iss-1", pagedDetailFetch);
  assert.equal(calls, 2);
  assert.equal(detail.hasIssue, true);
  assert.equal(detail.updatedAt, "2026-12-04T09:00:00.000Z");
  assert.equal(detail.description, null);
  assert.equal(detail.dueDate, null);
  assert.deepEqual(detail.comments.map((c) => c.id), ["c1", "c2"]);

  // 2. Nullable entries in teams, states, projects, issues, children, and labels never throw
  const metaWithNulls = parseWorkspaceMeta({
    data: {
      organization: { name: "Acme", urlKey: "acme" },
      viewer: { id: "u1", name: "Dev" },
      teams: { nodes: [null, { id: "t1", key: "ENG", name: "Eng", states: { nodes: [null, { id: "s1", name: "Done", type: "completed" }] } }] },
      projects: { nodes: [null, { id: "p1", name: "Core", state: "started", teams: { nodes: [null, { id: "t1", key: "ENG" }] } }] },
    },
  });
  assert.equal(metaWithNulls.teams.length, 1);
  assert.equal(metaWithNulls.teams[0].doneStateId, "s1");
  assert.equal(metaWithNulls.projects.length, 1);

  const issuesWithNulls = parseIssues(
    {
      data: {
        issues: {
          nodes: [
            null,
            {
              id: "i1",
              identifier: "ENG-7",
              title: "Nullable test",
              team: { id: "t1", key: "ENG", states: { nodes: [null, { id: "s1", type: "completed" }] } },
              children: { nodes: [null, { id: "c9", identifier: "ENG-8", title: "Child" }] },
              labels: { nodes: [null, { id: "l1", name: "bug" }] },
            },
          ],
        },
      },
    },
    "personal",
    metaWithNulls,
  );
  assert.equal(issuesWithNulls.length, 1);
  assert.equal(issuesWithNulls[0].doneStateId, "s1");
  assert.equal(issuesWithNulls[0].children.length, 1);
  assert.equal(issuesWithNulls[0].labels.length, 1);

  // 3. POSIX case sensitivity (`/repos/App` !== `/repos/app`) + literal POSIX backslashes vs Windows case-insensitivity
  const posixRepos = { UPPER: "/repos/App", LOWER: "/repos/app", BACK: "/tmp/foo\\bar" };
  assert.deepEqual(teamsForFolder("/repos/App/src", posixRepos), ["UPPER"]);
  assert.deepEqual(teamsForFolder("/repos/app/src", posixRepos), ["LOWER"]);
  assert.deepEqual(teamsForFolder("/tmp/foo\\bar/sub", posixRepos), ["BACK"]);
  assert.equal(normPath("/tmp/foo\\bar/"), "/tmp/foo\\bar");
  assert.equal(expandHome("~/foo\\bar", "/home/alice"), "/home/alice/foo\\bar");
  assert.equal(expandHome("~/foo\\bar", "C:\\Users\\alice"), "C:/Users/alice/foo/bar");

  const winRepos = { WIN: "C:\\Code\\App" };
  assert.deepEqual(teamsForFolder("c:/code/app/src", winRepos), ["WIN"]);

  // 4. `graphqlRequest` enforces GPUI-style `scheduleTimeout` across BOTH response headers AND stalled body streaming (`res.text()`),
  //    and cancels scheduled timers once the response settles.
  let cancelledCount = 0;
  const nodeTimerAdapter = (ms, cb) => {
    const id = setTimeout(cb, ms);
    return () => {
      cancelledCount++;
      clearTimeout(id);
    };
  };
  await assert.rejects(
    () =>
      graphqlRequest(
        "fake_token",
        "query { viewer { id } }",
        {},
        async () => ({
          ok: true,
          status: 200,
          text: () => new Promise(() => {}),
        }),
        30,
        nodeTimerAdapter,
      ),
    /timed out/,
  );
  assert.equal(cancelledCount, 1);

  const okJson = await graphqlRequest(
    "fake_token",
    "query { viewer { id } }",
    {},
    async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: { viewer: { id: "v1" } } }),
    }),
    5000,
    nodeTimerAdapter,
  );
  assert.equal(okJson?.data?.viewer?.id, "v1");
  assert.equal(cancelledCount, 2);

  // 5. `fetchWorkspaceBundle` deduplicates shifted cursor-page issues by `id` (keeping newest `updatedAt`), and `parseConfig` ignores `__proto__`
  let pageCall = 0;
  const dupPageFetch = async (_url, opts) => {
    const { query } = JSON.parse(opts.body);
    if (query.includes("WorkspaceMeta")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              viewer: { id: "v1", name: "Me" },
              organization: { name: "Org", urlKey: "org" },
              teams: { pageInfo: { hasNextPage: false }, nodes: [{ id: "t1", key: "ENG", name: "Eng", states: { nodes: [] } }] },
              projects: { pageInfo: { hasNextPage: false }, nodes: [] },
            },
          }),
      };
    }
    pageCall++;
    if (pageCall === 1) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              issues: {
                pageInfo: { hasNextPage: true, endCursor: "c1" },
                nodes: [{ id: "dup-1", identifier: "ENG-1", title: "Old", updatedAt: "2026-12-04T01:00:00.000Z", team: { id: "t1", key: "ENG" } }],
              },
            },
          }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          data: {
            issues: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [{ id: "dup-1", identifier: "ENG-1", title: "Newer", updatedAt: "2026-12-04T02:00:00.000Z", team: { id: "t1", key: "ENG" } }],
            },
          },
        }),
    };
  };
  const deduped = await fetchWorkspaceBundle("fake_token", "personal", "Personal", dupPageFetch);
  assert.equal(deduped.issues.length, 1);
  assert.equal(deduped.issues[0].title, "Newer");

  const protoCfg = parseConfig('{"workspaces":{"__proto__":{"envVar":"LINEAR_API_KEY"}},"projects":{"__proto__":"/tmp/x"}}', "/home/dev");
  assert.equal(Object.hasOwn(protoCfg.workspaces, "__proto__"), false);
  assert.equal(({}).envVar, undefined);

  // 6. `resolveRepoForIssue` uses Object.hasOwn so project/team names like "Constructor" or "__proto__" never match Object.prototype
  assert.equal(resolveRepoForIssue({ project: "Constructor", team: "toString" }, { projects: {}, repos: {} }), null);
  assert.equal(resolveRepoForIssue({ project: "__proto__" }, { projects: {} }), null);

  // 7. Root-path repo (`/` or `C:/`) matches subfolders without `//` mismatch, and array `repos` keeps secondary choices
  assert.deepEqual(teamsForFolder("C:/sub/project", { ROOT: "C:\\" }), ["ROOT"]);
  assert.deepEqual(teamsForFolder("/sub/project", { PROOT: "/" }), ["PROOT"]);
  const arrCfg = parseConfig('{"repos":{"ENG":["/a","/b"]}}', "/home/dev");
  assert.deepEqual(arrCfg.repoChoices, ["/a", "/b"]);
});

test("QuickJS shell compatibility: mods never call setTimeout, clearTimeout, setInterval, clearInterval, or AbortController", () => {
  const modsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "mods");
  const banned = /\b(?:setTimeout|clearTimeout|setInterval|clearInterval|AbortController)\b/;
  const jsFiles = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && ent.name.endsWith(".js")) jsFiles.push(full);
    }
  };
  walk(modsRoot);
  assert.ok(jsFiles.length >= 9, "expected all mod JS files to be scanned");
  for (const file of jsFiles) {
    const src = fs.readFileSync(file, "utf8");
    const hit = src.match(banned);
    assert.equal(
      hit,
      null,
      `Forbidden QuickJS shell global '${hit?.[0] ?? ""}' found in ${path.relative(modsRoot, file)} (use cx.timer.after / cx.timer.every instead)`,
    );
  }
});

test("resolveActiveWorkspace never returns 'all' and projects stay inside the active workspace", () => {
  assert.equal(resolveActiveWorkspace("all", ["personal", "work"]), "personal");
  assert.equal(resolveActiveWorkspace("nope", ["personal", "work"]), "personal");
  assert.equal(resolveActiveWorkspace("work", ["personal", "work"]), "work");
  assert.equal(resolveActiveWorkspace("all", []), null);
  assert.equal(resolveActiveWorkspace("work", []), "work");

  const issues = [
    { id: "1", ws: "personal", project: "Core" },
    { id: "2", ws: "personal", project: null },
    { id: "3", ws: "work", project: "Launch Bot" },
    { id: "4", ws: "work", project: "Launch Bot" },
  ];
  const metas = {
    personal: { projects: [{ name: "Core" }] },
    work: { projects: [{ name: "Launch Bot" }, { name: "Empty Work" }] },
  };
  const work = projectsForScope(issues, metas, { ws: resolveActiveWorkspace("work", ["personal", "work"]) });
  assert.deepEqual(work.projects.map((p) => [p.name, p.count]), [["Launch Bot", 2], ["Empty Work", 0]]);
  assert.equal(work.ungroupedCount, 0);
  const personal = projectsForScope(issues, metas, { ws: resolveActiveWorkspace("all", ["personal", "work"]) });
  assert.deepEqual(personal.projects.map((p) => [p.name, p.count]), [["Core", 1]]);
  assert.equal(personal.ungroupedCount, 1);
});

test("scopeForFolder isolates explicit repos and projects per workspace while preserving 'all' and missing-meta fallbacks", () => {
  const config = parseConfig(
    JSON.stringify({
      repos: {
        APP: "C:/Users/demo/code/personal-app",
        ACME: "C:/Users/demo/code/acme-app",
        "OPS": "C:/Users/demo/code/ops-app",
      },
      projects: {
        Core: "C:/Users/demo/code/core",
        "Acme Roadmap": "C:/Users/demo/code/acme-roadmap",
      },
      repoChoices: [
        "C:/Users/demo/code/personal-app",
        "C:/Users/demo/code/acme-app",
        "C:/Users/demo/code/core",
        "C:/Users/demo/code/acme-roadmap",
      ],
    }),
    "C:/Users/demo",
  );

  const metas = {
    personal: {
      ws: "personal",
      teams: [{ id: "t-app", key: "APP", name: "App" }],
      projects: [{ id: "p-core", name: "Core" }],
    },
    work: {
      ws: "work",
      teams: [
        { id: "t-acme", key: "ACME", name: "ACME" },
        { id: "t-ops", key: "OPS", name: "OPS" },
      ],
      projects: [{ id: "p-lead", name: "Acme Roadmap" }],
    },
  };
  const issues = [
    { id: "1", ws: "personal", team: "APP", project: "Core" },
    { id: "2", ws: "work", team: "ACME", project: "Acme Roadmap" },
  ];

  // Active workspace = work: must NOT match personal team (APP) or personal project (Core)
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/personal-app", config, issues, metas, "work"), {
    teams: [],
    projects: [],
    label: null,
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/core", config, issues, metas, "work"), {
    teams: [],
    projects: [],
    label: null,
  });
  assert.deepEqual(scopeForFolder("D:/worktrees/personal-app/app-1", config, issues, metas, "work"), {
    teams: [],
    projects: [],
    label: null,
  });

  // Active workspace = work: matches work team (ACME) and work project (Acme Roadmap)
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/acme-app", config, issues, metas, "work"), {
    teams: ["ACME"],
    projects: [],
    label: "ACME",
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/acme-roadmap", config, issues, metas, "work"), {
    teams: [],
    projects: ["Acme Roadmap"],
    label: "Acme Roadmap",
  });
  assert.deepEqual(scopeForFolder("D:/worktrees/acme-app/acme-42", config, issues, metas, "work"), {
    teams: ["ACME"],
    projects: [],
    label: "ACME",
  });

  // Active workspace = personal: matches personal team (APP) and personal project (Core), excludes work
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/personal-app", config, issues, metas, "personal"), {
    teams: ["APP"],
    projects: [],
    label: "APP",
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/core", config, issues, metas, "personal"), {
    teams: [],
    projects: ["Core"],
    label: "Core",
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/acme-app", config, issues, metas, "personal"), {
    teams: [],
    projects: [],
    label: null,
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/acme-roadmap", config, issues, metas, "personal"), {
    teams: [],
    projects: [],
    label: null,
  });

  // Fallback 1: activeWs === "all" keeps all configured repos and projects active
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/personal-app", config, issues, metas, "all"), {
    teams: ["APP"],
    projects: [],
    label: "APP",
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/acme-roadmap", config, issues, metas, "all"), {
    teams: [],
    projects: ["Acme Roadmap"],
    label: "Acme Roadmap",
  });

  // Fallback 2: when metas[activeWs] is absent (e.g. before initial fetch), config mappings remain usable
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/personal-app", config, [], {}, "work"), {
    teams: ["APP"],
    projects: [],
    label: "APP",
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/core", config, [], {}, "work"), {
    teams: [],
    projects: ["core"],
    label: "core",
  });

  // When metas[activeWs] IS populated with only teams (projects: []) or only projects (teams: []),
  // it still constrains against that workspace without leaking another workspace's config!
  const workTeamsOnlyMeta = { ...metas, work: { ws: "work", teams: [{ id: "t-acme", key: "ACME" }], projects: [] } };
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/personal-app", config, issues, workTeamsOnlyMeta, "work"), {
    teams: [],
    projects: [],
    label: null,
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/core", config, issues, workTeamsOnlyMeta, "work"), {
    teams: [],
    projects: [],
    label: null,
  });
  const workProjectsOnlyMeta = { ...metas, work: { ws: "work", teams: [], projects: [{ id: "p-lead", name: "Acme Roadmap" }] } };
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/personal-app", config, issues, workProjectsOnlyMeta, "work"), {
    teams: [],
    projects: [],
    label: null,
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/core", config, issues, workProjectsOnlyMeta, "work"), {
    teams: [],
    projects: [],
    label: null,
  });

  // Failed-workspace cross-org isolation: when metas.personal is populated and metas.work is absent
  // (e.g. work failed initial fetch with 0 work issues), personal's teams/projects must NEVER leak onto work,
  // while cold-start (metas = {}, issues = []) still preserves fallback!
  const personalIssuesOnly = [{ id: "1", ws: "personal", team: "APP", project: "Core" }];
  const personalMetaOnly = { personal: metas.personal };
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/personal-app", config, personalIssuesOnly, personalMetaOnly, "work"), {
    teams: [],
    projects: [],
    label: null,
  });
  assert.deepEqual(scopeForFolder("C:/Users/demo/code/core", config, personalIssuesOnly, personalMetaOnly, "work"), {
    teams: [],
    projects: [],
    label: null,
  });
});

test("parseWorkspaceMeta separates allProjects vs open projects, sorts projectStatuses, and cache stays v1 compatible", () => {
  const meta = parseWorkspaceMeta(
    {
      data: {
        viewer: { id: "u1", name: "Dev" },
        organization: { name: "Acme", urlKey: "acme" },
        teams: { nodes: [{ id: "t1", key: "ENG", name: "Engineering", states: { nodes: [] } }] },
        projectStatuses: {
          nodes: [
            { id: "ps-done", name: "Completed", type: "completed", color: "#5e6ad2", position: 4 },
            { id: "ps-start", name: "In Progress", type: "started", color: "#50fa7b", position: 1 },
            { id: "ps-plan", name: "Planned", type: "planned", color: "#8692b9", position: 2 },
            { id: "ps-can", name: "Canceled", type: "canceled", color: "#66686e", position: 5 },
          ],
        },
        projects: {
          nodes: [
            {
              id: "p-open",
              name: "Core Platform",
              url: "https://linear.app/acme/project/core",
              state: "started",
              description: "Main API",
              progress: 0.64,
              startDate: "2026-11-01",
              targetDate: "2026-12-31",
              priority: 2,
              priorityLabel: "High",
              health: "onTrack",
              status: { id: "ps-start", name: "In Progress", type: "started", color: "#50fa7b", position: 1 },
              lead: { id: "u1", name: "Dev Lead" },
              teams: { nodes: [{ id: "t1", key: "ENG", name: "Engineering" }] },
              projectMilestones: {
                nodes: [
                  { id: "m2", name: "Beta", sortOrder: 2, status: "next", progress: 25 },
                  { id: "m1", name: "Alpha", sortOrder: 1, status: "done", progress: 100 },
                ],
              },
            },
            {
              id: "p-done",
              name: "Completed Legacy",
              state: "completed",
              status: { id: "ps-done", name: "Completed", type: "completed", position: 4 },
              completedAt: "2026-12-01T10:00:00Z",
              progress: 1,
            },
            {
              id: "p-can",
              name: "Canceled Spike",
              state: "canceled",
              status: { id: "ps-can", name: "Canceled", type: "canceled", position: 5 },
            },
          ],
        },
      },
    },
    "work",
    "Work",
  );

  assert.deepEqual(meta.projectStatuses.map((s) => s.id), ["ps-start", "ps-plan", "ps-done", "ps-can"]);
  assert.deepEqual(meta.allProjects.map((p) => p.id), ["p-can", "p-done", "p-open"]);
  assert.deepEqual(meta.projects.map((p) => p.id), ["p-open"]);
  assert.equal(meta.projects[0].leadName, "Dev Lead");
  assert.deepEqual(meta.projects[0].milestones.map((m) => m.id), ["m1", "m2"]);
  assert.equal(completedStatusForWorkspace(meta.projectStatuses)?.id, "ps-done");
  assert.equal(completedStatusForWorkspace([]), null);

  // serializeCache strips heavy content/updates while keeping allProjects & projectStatuses
  const serialized = serializeCache({
    metas: {
      work: {
        ...meta,
        allProjects: meta.allProjects.map((p) => ({ ...p, content: "# Big doc", updates: [{ id: "u1", body: "hi" }] })),
      },
    },
    issues: [],
  });
  const hydrated = hydrateCache(serialized);
  assert.equal(hydrated.metas.work.allProjects.length, 3);
  assert.equal(hydrated.metas.work.projectStatuses.length, 4);
  assert.equal(hydrated.metas.work.allProjects[0].content, undefined);
  assert.equal(hydrated.metas.work.allProjects[0].updates, undefined);

  // Legacy v1 cache without allProjects / projectStatuses hydrates cleanly & normalizes legacy projects
  const legacyRaw = JSON.stringify({
    v: 1,
    savedAt: 100,
    metas: { personal: { ws: "personal", label: "Personal", teams: [], projects: [{ id: "p1", name: "Alpha", state: "started", teamKeys: ["P"] }] } },
    issues: [],
  });
  const legacy = hydrateCache(legacyRaw);
  assert.equal(legacy.metas.personal.allProjects[0].id, "p1");
  assert.equal(legacy.metas.personal.allProjects[0].name, "Alpha");
  assert.equal(legacy.metas.personal.allProjects[0].statusType, "started");
  assert.equal(legacy.metas.personal.allProjects[0].progress, 0);
  assert.deepEqual(legacy.metas.personal.allProjects[0].teamKeys, ["P"]);
  assert.deepEqual(legacy.metas.personal.allProjects[0].milestones, []);
  assert.deepEqual(legacy.metas.personal.projectStatuses, []);
});

test("fetchProjectDetail paginates milestones, sorts updates newest-first, and updateProjectFields validates response", async () => {
  let calls = 0;
  const mockFetch = async (_url, opts) => {
    calls++;
    const { query, variables } = JSON.parse(opts.body);
    if (query.includes("ProjectDetail")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              project: {
                id: variables.id,
                name: "Roadmap",
                url: "https://linear.app/acme/project/roadmap",
                state: "started",
                description: "Short desc",
                content: "## Long Markdown Overview",
                progress: 0.42,
                scope: 12,
                health: "atRisk",
                status: { id: "ps-start", name: "In Progress", type: "started", position: 1 },
                projectMilestones: {
                  pageInfo: { hasNextPage: true, endCursor: "ms-c1" },
                  nodes: [{ id: "m2", name: "Phase 2", description: "Later", sortOrder: 2, status: "next", progress: 15 }],
                },
                projectUpdates: {
                  nodes: [
                    { id: "u1", body: "Older update", health: "onTrack", createdAt: "2026-12-01T10:00:00Z", user: { name: "Alex" } },
                    { id: "u2", body: "Newest update", health: "atRisk", createdAt: "2026-12-10T10:00:00Z", user: { name: "Sam" } },
                  ],
                },
              },
            },
          }),
      };
    }
    if (query.includes("ProjectMilestones")) {
      assert.equal(variables.after, "ms-c1");
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              project: {
                projectMilestones: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [{ id: "m1", name: "Phase 1", description: "First", sortOrder: 1, status: "done", progress: 100 }],
                },
              },
            },
          }),
      };
    }
    if (query.includes("UpdateProject")) {
      if (variables.id === "bad") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ data: { projectUpdate: { success: false, project: null } } }) };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              projectUpdate: {
                success: true,
                project: {
                  id: variables.id,
                  name: "Roadmap",
                  state: "completed",
                  status: { id: variables.input.statusId, name: "Completed", type: "completed", position: 4 },
                  completedAt: "2026-12-13T09:00:00Z",
                  progress: 1,
                },
              },
            },
          }),
      };
    }
    throw new Error(`Unexpected query: ${query}`);
  };

  const detail = await fetchProjectDetail("tok", "pr-1", mockFetch);
  assert.equal(calls, 2);
  assert.equal(detail.content, "## Long Markdown Overview");
  assert.equal(detail.scope, 12);
  assert.deepEqual(detail.milestones.map((m) => m.id), ["m1", "m2"]);
  assert.equal(detail.milestones[0].description, "First");
  assert.deepEqual(detail.updates.map((u) => u.id), ["u2", "u1"]);
  assert.equal(detail.updates[0].author, "Sam");

  const updated = await updateProjectFields("tok", "pr-1", { statusId: "ps-done" }, mockFetch);
  assert.equal(updated.statusType, "completed");
  assert.equal(updated.statusId, "ps-done");

  await assert.rejects(() => updateProjectFields("tok", "bad", { statusId: "ps-done" }, mockFetch), /rejected projectUpdate/);
});

test("project model helpers: tabs, filtering, sorting, grouping, progress, dates, overrides, and keys", () => {
  assert.equal(PROJECT_TABS.length, 5);
  assert.equal(PROJECT_TARGET_PRESETS.length, 5);

  const refNow = new Date(2026, 11, 13, 10, 0, 0);
  assert.equal(presetProjectTargetDate("today", refNow), "2026-12-13");
  assert.equal(presetProjectTargetDate("plus_7d", refNow), "2026-12-20");
  assert.equal(presetProjectTargetDate("plus_14d", refNow), "2026-12-27");
  assert.equal(presetProjectTargetDate("plus_30d", refNow), "2027-01-12");
  assert.equal(presetProjectTargetDate("clear", refNow), null);

  assert.equal(projectStatusIconName("started"), "proj-started");
  assert.equal(projectStatusIconName("paused"), "proj-paused");
  assert.equal(projectStatusIconName("completed"), "proj-completed");
  assert.equal(projectStatusIconName("canceled"), "proj-canceled");
  assert.equal(projectStatusIconName("backlog"), "proj-backlog");
  assert.equal(projectStatusIconName("planned"), "proj-planned");
  assert.equal(projectHealthMeta("onTrack")?.label, "On track");
  assert.equal(projectHealthMeta("atRisk")?.tone, "warning");
  assert.equal(projectHealthMeta("offTrack")?.tone, "danger");
  assert.equal(projectHealthMeta(null), null);

  // Project.progress is 0..1 while ProjectMilestone.progress is 0..100
  assert.equal(projectProgressPercent(0.676), 68);
  assert.equal(projectProgressPercent(1.5), 100);
  assert.equal(projectProgressPercent(-0.2), 0);
  assert.equal(milestoneProgressPercent(42.4), 42);
  assert.equal(milestoneProgressPercent(120), 100);
  assert.equal(milestoneProgressPercent(null), 0);

  assert.equal(projectDateRangeLabel("2026-12-01", "2026-12-20"), "Dec 1 → Dec 20");
  assert.equal(projectDateRangeLabel(null, "2026-12-20"), "Dec 20");
  assert.equal(projectDateRangeLabel("2026-12-01", null), "Started Dec 1");
  assert.equal(projectDateRangeLabel(null, null), "");

  assert.equal(isProjectOverdue({ targetDate: "2026-12-10", statusType: "started" }, "2026-12-13"), true);
  assert.equal(isProjectOverdue({ targetDate: "2026-12-10", statusType: "completed" }, "2026-12-13"), false);
  assert.equal(isProjectOverdue({ targetDate: "2026-12-10", statusType: "canceled" }, "2026-12-13"), false);
  assert.equal(isProjectOverdue({ targetDate: "2026-12-20", statusType: "started" }, "2026-12-13"), false);

  const sample = [
    { id: "p-back", name: "Backlog Idea", statusType: "backlog", statusName: "Backlog", priority: 0, targetDate: null },
    { id: "p-plan", name: "Planned Q1", statusType: "planned", statusName: "Planned", priority: 2, targetDate: "2027-01-15", leadName: "Sam", milestones: [{ name: "Kickoff" }] },
    { id: "p-start-late", name: "Started Late", statusType: "started", statusName: "In Progress", priority: 1, targetDate: "2026-12-25", teamKeys: ["ENG"], health: "onTrack" },
    { id: "p-start-early", name: "Started Early", statusType: "started", statusName: "In Progress", priority: 1, targetDate: "2026-12-18", teamKeys: ["WEB"] },
    { id: "p-pause", name: "Paused Beta", statusType: "paused", statusName: "Paused", priority: 3, targetDate: null },
    { id: "p-done", name: "Shipped v1", statusType: "completed", statusName: "Completed", priority: 0, targetDate: "2026-11-01" },
    { id: "p-can", name: "Dropped", statusType: "canceled", statusName: "Canceled", priority: 0, targetDate: null },
  ];

  assert.deepEqual(projectTabCounts(sample), { all: 7, active: 4, backlog: 1, completed: 1, canceled: 1 });

  // Active tab sorts started (priority 1, earlier targetDate first) -> planned -> paused
  const active = filterProjects(sample, { tab: "active" });
  assert.deepEqual(active.map((p) => p.id), ["p-start-early", "p-start-late", "p-plan", "p-pause"]);

  // Search matches milestone names, leadName, teamKeys, and health label
  assert.deepEqual(filterProjects(sample, { tab: "all", text: "kickoff" }).map((p) => p.id), ["p-plan"]);
  assert.deepEqual(filterProjects(sample, { tab: "all", text: "on track" }).map((p) => p.id), ["p-start-late"]);
  assert.deepEqual(filterProjects(sample, { tab: "all", text: "web" }).map((p) => p.id), ["p-start-early"]);

  // Grouping by status preserves native Linear order and collapses single-status lists to flat
  const grouped = groupProjectsByStatus(active, "status");
  assert.deepEqual(grouped.map((g) => g.label), ["In Progress", "Planned", "Paused"]);
  assert.deepEqual(groupProjectsByStatus(active, "none")[0].label, null);
  assert.deepEqual(groupProjectsByStatus([sample[2], sample[3]], "status")[0].label, null);

  // reconcileRefreshedProjects protects slow pre-mutation refreshes and isolates workspaces
  const nowTs = Date.parse("2026-12-13T10:00:00Z");
  const projOverrides = new Map([
    ["p-start-late", { seq: 5, until: nowTs + 20_000, ws: "personal", patch: { id: "p-start-late", statusType: "completed", statusName: "Completed" } }],
    ["p-other-ws", { seq: 1, until: nowTs - 1_000, ws: "work", patch: { id: "p-other-ws", statusType: "completed" } }],
  ]);
  const slowRec = reconcileRefreshedProjects(
    [{ id: "p-start-late", name: "Started Late", statusType: "started", statusName: "In Progress" }],
    projOverrides,
    nowTs + 60_000,
    4,
    "personal",
  );
  assert.equal(slowRec[0].statusType, "completed");
  assert.equal(projOverrides.has("p-other-ws"), true, "Reconciling personal must not prune work overrides");

  // Once caught up after TTL, personal override cleans up
  const caughtUp = reconcileRefreshedProjects(
    [{ id: "p-start-late", name: "Started Late", statusType: "completed", statusName: "Completed" }],
    projOverrides,
    nowTs + 60_000,
    5,
    "personal",
  );
  assert.equal(caughtUp[0].statusType, "completed");
  assert.equal(projOverrides.has("p-start-late"), false);

  // projectListKeyAction
  assert.deepEqual(projectListKeyAction("j", null, 2), { type: "move", delta: 1 });
  assert.deepEqual(projectListKeyAction("k", null, 2), { type: "move", delta: -1 });
  assert.deepEqual(projectListKeyAction("1", null, 2), { type: "tab", tab: "all" });
  assert.deepEqual(projectListKeyAction("4", null, 2), { type: "tab", tab: "completed" });
  assert.deepEqual(projectListKeyAction("g", null, 2), { type: "group" });
  assert.deepEqual(projectListKeyAction("shift-p", null, 2), { type: "issues" });
  assert.deepEqual(projectListKeyAction("w", null, 2), { type: "toggle-picker", picker: "workspace" });
  assert.equal(projectListKeyAction("w", null, 1), null);
  assert.equal(projectListKeyAction("p", null, 2), null);
  assert.deepEqual(projectListKeyAction("down", "workspace", 2), { type: "move-picker", delta: 1 });
  assert.deepEqual(projectListKeyAction("enter", "workspace", 2), { type: "pick" });
  assert.deepEqual(projectListKeyAction("escape", "workspace", 2), { type: "close-picker" });
  assert.equal(projectListKeyAction("g", "workspace", 2), null);
});

test("sortInitiativeProjects keeps completed/canceled last by status and supports a name sort without mutating input", () => {
  const input = [
    { id: "d", name: "alpha", statusType: "completed" },
    { id: "c", name: "Beta", statusType: "canceled" },
    { id: "b", name: "gamma", state: "backlog" },
    { id: "s", name: "Zeta", statusType: "started" },
    null,
  ];
  const before = input.map((p) => p?.id);
  assert.deepEqual(sortInitiativeProjects(input).map((p) => p.id), ["s", "b", "d", "c"]);
  assert.deepEqual(sortInitiativeProjects(input, "unknown").map((p) => p.id), ["s", "b", "d", "c"]);
  assert.deepEqual(sortInitiativeProjects(input, "name").map((p) => p.id), ["d", "c", "b", "s"]);
  assert.deepEqual(input.map((p) => p?.id), before);
  assert.deepEqual(sortInitiativeProjects(undefined), []);
});

test("parseIssueSearchQuery, issueMatchesSearchQuery, mergeIssueSearchHits, and lookupIssuesByNumber handle identifiers, numbers, and Linear URLs", async () => {
  // Parsing variants
  assert.deepEqual(parseIssueSearchQuery("ce-177"), {
    kind: "identifier", teamKey: "CE", number: 177, identifier: "CE-177", explicit: true, key: "CE-177",
  });
  assert.deepEqual(parseIssueSearchQuery("  #CE-177 "), {
    kind: "identifier", teamKey: "CE", number: 177, identifier: "CE-177", explicit: true, key: "CE-177",
  });
  assert.deepEqual(parseIssueSearchQuery("ce 177"), {
    kind: "identifier", teamKey: "CE", number: 177, identifier: "CE-177", explicit: true, key: "CE-177",
  });
  assert.deepEqual(parseIssueSearchQuery("ce_177"), {
    kind: "identifier", teamKey: "CE", number: 177, identifier: "CE-177", explicit: true, key: "CE-177",
  });
  assert.deepEqual(parseIssueSearchQuery("ce177"), {
    kind: "identifier", teamKey: "CE", number: 177, identifier: "CE-177", explicit: false, key: "CE-177",
  });
  assert.deepEqual(parseIssueSearchQuery("https://linear.app/acme/issue/ce-177/fix-login?tab=comments"), {
    kind: "identifier", teamKey: "CE", number: 177, identifier: "CE-177", explicit: true, key: "CE-177",
  });
  assert.deepEqual(parseIssueSearchQuery("177"), {
    kind: "number", teamKey: null, number: 177, identifier: null, explicit: true, key: "#177",
  });
  assert.deepEqual(parseIssueSearchQuery("#177"), {
    kind: "number", teamKey: null, number: 177, identifier: null, explicit: true, key: "#177",
  });
  assert.equal(parseIssueSearchQuery(""), null);
  assert.equal(parseIssueSearchQuery("0"), null);
  assert.equal(parseIssueSearchQuery("ce-0"), null);
  assert.equal(parseIssueSearchQuery("fix login bug"), null);

  // Matching + ranking exact hits above substring hits
  const issues = [
    { id: "i-1770", identifier: "CE-1770", title: "Later issue", team: "CE", state: "Todo", stateType: "unstarted", updatedAt: "2026-12-18T12:00:00Z", ws: "work" },
    { id: "i-177", identifier: "CE-177", title: "Target issue", team: "CE", state: "Backlog", stateType: "backlog", updatedAt: "2026-12-17T12:00:00Z", ws: "work" },
    { id: "i-done", identifier: "ENG-177", title: "Done issue", team: "ENG", state: "Done", stateType: "completed", updatedAt: "2026-12-16T12:00:00Z", ws: "work" },
  ];
  assert.equal(issueMatchesSearchQuery(issues[1], parseIssueSearchQuery("ce 177")), true);
  assert.equal(issueMatchesSearchQuery(issues[0], parseIssueSearchQuery("ce 177")), false);
  assert.equal(issueMatchesSearchQuery(issues[1], parseIssueSearchQuery("#177")), true);
  assert.equal(issueMatchesSearchQuery(issues[0], parseIssueSearchQuery("#177")), false);

  const byNum = filterIssues(issues.slice(0, 2), { text: "177" });
  assert.deepEqual(byNum.map((i) => i.identifier), ["CE-177", "CE-1770"]);

  const byCompact = filterIssues(issues.slice(0, 2), { text: "ce177" });
  assert.deepEqual(byCompact.map((i) => i.identifier), ["CE-177"]);

  const merged = mergeIssueSearchHits([issues[0]], [issues[1], issues[2]], parseIssueSearchQuery("177"));
  assert.deepEqual(merged.map((i) => i.identifier), ["CE-177", "ENG-177", "CE-1770"]);

  // GraphQL lookupIssuesByNumber
  const calls = [];
  const mockFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        data: {
          issues: {
            nodes: [
              {
                id: "remote-ce-177",
                identifier: "CE-177",
                title: "Completed target",
                url: "https://linear.app/acme/issue/CE-177/completed-target",
                priority: 2,
                priorityLabel: "High",
                createdAt: "2026-12-01T00:00:00Z",
                updatedAt: "2026-12-10T00:00:00Z",
                state: { id: "st-done", name: "Done", type: "completed", color: "#5e6ad2" },
                team: { id: "t-ce", key: "CE", name: "ConstructEdge" },
                labels: { nodes: [] },
              },
            ],
          },
        },
      }),
    };
  };
  const foundTeam = await lookupIssuesByNumber("key-1", { teamKey: "ce", number: 177 }, "work", null, mockFetch);
  assert.equal(foundTeam.length, 1);
  assert.equal(foundTeam[0].identifier, "CE-177");
  assert.equal(foundTeam[0].stateType, "completed");
  assert.match(calls[0].query, /includeArchived:\s*true/);
  assert.deepEqual(calls[0].variables, { teamKey: "CE", number: 177 });

  const foundNum = await lookupIssuesByNumber("key-1", { teamKey: null, number: 177 }, "work", null, mockFetch);
  assert.equal(foundNum.length, 1);
  assert.deepEqual(calls[1].variables, { number: 177 });

  const invalid = await lookupIssuesByNumber("key-1", { teamKey: "CE", number: 0 }, "work", null, mockFetch);
  assert.deepEqual(invalid, []);
  assert.equal(calls.length, 2);
});
