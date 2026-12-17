import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchCustomViews, fetchCustomViewItems, fetchTeamHome, fetchDocumentDetail,
  fetchWorkspaceBundle, serializeCache, hydrateCache,
} from "../mods/linear/api.js";
import {
  customViewsForTeam, resolveActiveTeam, teamTriageIssues, presetSnoozeIso,
  filterIssues, filterProjects, projectsForScope, relativeAge, avatarInitial,
} from "../mods/linear/model.js";

const page = (nodes, endCursor = null) => ({ nodes, pageInfo: { hasNextPage: Boolean(endCursor), endCursor } });
const response = (data) => ({ ok: true, text: async () => JSON.stringify({ data }) });
const graphql = (handler) => async (_url, options) => response(handler(JSON.parse(options.body)));
const team = { id: "plt", key: "PLT", name: "Platform", icon: "Ethereum", color: "#467ad4", triageEnabled: true, description: "Team", members: { nodes: [{ id: "member" }] },
  states: { nodes: ["triage", "backlog", "unstarted", "canceled"].map((type) => ({ id: type, type })) } };
const view = { id: "view", name: "Timeline", modelName: "Project", team, slugId: "timeline", shared: true, owner: { name: "Alex", displayName: "alex" } };
const issue = { id: "issue", team, creator: { name: "Alex", displayName: "alex" }, snoozedUntilAt: "2027-01-01T12:00:00Z", state: { id: "triage", type: "triage" } };
const project = { id: "project", name: "Build", teams: { nodes: [team] } };

test("saved views paginate, reject cursor cycles, and normalize each model", async () => {
  const fetchViews = graphql(({ query, variables }) => {
    assert.match(query, /customViews\(first: 50/);
    return { customViews: variables.after ? page([{ ...view, id: "workspace", team: null }]) : page([view], "next") };
  });
  const views = await fetchCustomViews("fixture", fetchViews);
  assert.deepEqual(customViewsForTeam(views, "plt"), { teamViews: [views[0]], workspaceViews: [views[1]] });
  assert.equal(views[0].teamKey, "PLT");
  assert.equal(views[0].ownerName, "alex");
  await assert.rejects(fetchCustomViews("fixture", graphql(() => ({ customViews: page([], "cycle") }))), /Incomplete/);
  for (const modelName of ["Issue", "Project"]) {
    const field = modelName === "Issue" ? "issues" : "projects";
    const row = modelName === "Issue" ? issue : project;
    let calls = 0;
    const data = await fetchCustomViewItems("fixture", { ...view, modelName }, "work", null, graphql(({ query, variables }) => {
      assert.match(query, new RegExp(field + "\\(first:"));
      assert.equal(variables.id, "view");
      return { customView: { [field]: page([{ ...row, id: row.id + ++calls }], "page-" + calls) } };
    }));
    assert.equal(data.modelName, modelName);
    assert.equal(data[field].length, 3);
    assert.equal(data.truncated, true);
    assert.equal(data[field][0].teamId ?? data[field][0].teamIds[0], "plt");
  }
});

test("team home sorts resources and isolates errors while document detail reports failure", async () => {
  const homeData = await fetchTeamHome("fixture", "plt", graphql(({ query, variables }) => {
    assert.equal(variables.teamId, "plt");
    if (query.includes("TeamDocuments")) return { documents: { nodes: [
      { id: "older", title: "Notes", updatedAt: "2026-12-15T00:00:00Z" },
      { id: "newer", updatedAt: "2026-12-16T00:00:00Z", creator: { name: "Alex" } },
    ] } };
    return {
      teamResourceSections: [{ id: "second", sortOrder: 2 }, { id: "first", sortOrder: 1 }],
      teamPinnedResources: [{ id: "b", sortOrder: 2 }, { id: "a", sortOrder: 1 }],
    };
  }));
  assert.deepEqual(homeData.sections.map(({ id }) => id), ["first", "second"]);
  assert.deepEqual(homeData.pinned.map(({ id }) => id), ["a", "b"]);
  assert.deepEqual(homeData.documents.map(({ id }) => id), ["newer", "older"]);
  assert.deepEqual(homeData.documents[0], { id: "newer", title: "Untitled document", url: null,
    updatedAt: "2026-12-16T00:00:00Z", ownerName: "Alex" });
  const legacy = await fetchTeamHome("fixture", "plt", graphql(({ query }) => {
    if (!query.includes("TeamHome")) throw Error("Forbidden");
    return { teamResourceSections: [], teamPinnedResources: [{ id: "pin" }] };
  }));
  assert.deepEqual(legacy, { sections: [], pinned: [{ id: "pin" }], documents: [] });
  const unavailable = async () => { throw Error("Forbidden"); };
  assert.deepEqual(await fetchTeamHome("fixture", "plt", unavailable), { sections: [], pinned: [], documents: [], unavailable: true });
  await assert.rejects(fetchDocumentDetail("fixture", "d", unavailable), /Forbidden/);
  const document = await fetchDocumentDetail("fixture", "d", graphql(({ query, variables }) => {
    assert.match(query, /title url content/);
    return { document: { id: variables.id, content: "Blockers" } };
  }));
  assert.equal(document.content, "Blockers");
});

test("workspace bundle survives optional query errors, and enriched metadata and snoozes round-trip", async () => {
  const loader = (allowViews) => graphql(({ query }) => {
    if (query.includes("WorkspaceMeta")) {
      assert.match(query, /members\(first: 50\)\s*\{ pageInfo \{ hasNextPage \} nodes \{ id \} \}/);
      return { teams: page([team], "next"), projects: page([project]) };
    }
    if (query.includes("TeamsPage")) {
      assert.match(query, /members\(first: 50\)\s*\{ pageInfo \{ hasNextPage \} nodes \{ id \} \}/);
      return { teams: page([{ ...team, id: "operations", key: "OPS", name: "Operations",
        members: { pageInfo: { hasNextPage: true }, nodes: [{ id: "m1" }, { id: "m2" }] } }]) };
    }
    if (query.includes("OpenIssues")) {
      assert.match(query, /creator \{ name displayName \}/);
      return { issues: page([issue]) };
    }
    if (allowViews && query.includes("WorkspaceCustomViews")) return { customViews: page([view]) };
    throw Error("Unsupported");
  });
  const limited = await fetchWorkspaceBundle("fixture", "work", null, loader(false));
  assert.deepEqual(limited.meta.customViews, []);
  assert.equal(limited.meta.customViewsUnavailable, true);
  assert.equal(limited.issues.length, 1);
  const { meta, issues } = await fetchWorkspaceBundle("fixture", "work", null, loader(true));
  assert.equal(meta.customViewsUnavailable, false);
  const hydrated = hydrateCache(serializeCache({ metas: { work: meta }, issues }));
  assert.equal(hydrated.metas.work.customViewsUnavailable, false);
  const hydratedUnavailable = hydrateCache(serializeCache({ metas: { work: limited.meta }, issues: limited.issues }));
  assert.equal(hydratedUnavailable.metas.work.customViewsUnavailable, true);
  const cachedTeam = hydrated.metas.work.teams[0];
  assert.equal(cachedTeam.memberCount, 1);
  assert.equal(cachedTeam.membersTruncated, false);
  const opsTeam = hydrated.metas.work.teams.find(({ id }) => id === "operations");
  assert.equal(opsTeam.memberCount, 2);
  assert.equal(opsTeam.membersTruncated, true);
  assert.equal(issues[0].creatorName, "alex");
  assert.equal(hydrated.issues[0].creatorName, "alex");
  assert.equal(hydrated.metas.work.customViews[0].ownerName, "alex");
  assert.equal(cachedTeam.icon, "Ethereum");
  assert.equal(cachedTeam.color, team.color);
  assert.equal(cachedTeam.triageEnabled, true);
  assert.equal(cachedTeam.description, "Team");
  assert.equal(cachedTeam.defaultTodoStateId, "unstarted");
  assert.equal(cachedTeam.triageStateId, "triage");
  assert.equal(cachedTeam.backlogStateId, "backlog");
  assert.equal(cachedTeam.canceledStateId, "canceled");
  assert.equal(hydrated.metas.work.customViews[0].teamId, "plt");
  assert.equal(hydrated.issues[0].snoozedUntilAt, issue.snoozedUntilAt);
  assert.deepEqual(hydrateCache('{"v":1,"metas":{"work":{}},"issues":[]}').metas.work.customViews, []);
});

test("team issue and project scopes isolate workspaces, triage, legacy keys and snooze dates", () => {
  const base = { ws: "work", teamId: "plt", stateType: "triage", project: "Build" };
  const now = new Date(2026, 11, 21, 15);
  const nextMonday = new Date(presetSnoozeIso("next_mon", now));
  assert.deepEqual([nextMonday.getDate(), nextMonday.getHours()], [28, 9]);
  const plus3 = new Date(presetSnoozeIso("plus_3d", now));
  assert.deepEqual([plus3.getDate(), plus3.getHours()], [24, 9]);
  assert.equal(presetSnoozeIso("clear", now), null);
  const items = [
    { ...base, id: "snoozed", snoozedUntilAt: presetSnoozeIso("tomorrow", now) },
    { ...base, id: "later", priority: 3 },
    { ...base, id: "urgent", priority: 1, snoozedUntilAt: now.toISOString() },
    { ...base, id: "foreign", ws: "other" },
    { ...base, id: "backlog", stateType: "backlog" },
    { ...base, id: "legacy", teamId: null, team: "PLT", stateType: "started" },
    { ...base, id: "personal", teamId: "personal" },
  ];
  const triage = teamTriageIssues(items, "work", "plt", +now);
  assert.deepEqual(triage.active.map(({ id }) => id), ["urgent", "later"]);
  assert.deepEqual(triage.snoozed.map(({ id }) => id), ["snoozed"]);
  assert.equal(triage.total, 3);
  const scope = { ws: "work", teamId: "plt", teamKey: "PLT", excludeTriage: true };
  assert.deepEqual(filterIssues(items, scope).map(({ id }) => id), ["backlog", "legacy"]);
  assert.deepEqual(filterIssues(items, { ...scope, excludeTriage: false, status: "backlog" }).map(({ id }) => id), ["backlog"]);
  const projects = [{ id: "build", name: "Build", teamIds: ["plt"] }, { id: "else", name: "Other", teams: [{ id: "personal" }] }];
  assert.deepEqual(filterProjects(projects, { tab: "all", teamId: "plt" }).map(({ id }) => id), ["build"]);
  assert.deepEqual(projectsForScope(items, { work: { projects } }, scope).projects, [{ id: "Build", name: "Build", count: 2 }]);
  assert.equal(resolveActiveTeam("unknown", [team]), "plt");
  assert.equal(resolveActiveTeam("all", [team]), "all");
  assert.equal(resolveActiveTeam(null), "all");
});

test("relative ages and avatar initials are compact and handle missing data", () => {
  const now = Date.UTC(2026, 11, 17);
  for (const [minutes, label] of [[0, "just now"], [5, "5m ago"], [180, "3h ago"], [1440, "1d ago"],
    [14 * 1440, "2w ago"], [90 * 1440, "3mo ago"], [365 * 1440, "1y ago"]]) {
    assert.equal(relativeAge(new Date(now - minutes * 60_000).toISOString(), now), label);
  }
  assert.equal(relativeAge(null, now), "");
  assert.equal(relativeAge("invalid", now), "");
  assert.equal(relativeAge("2026-02-30T00:00:00Z", now), "");
  assert.equal(relativeAge("12/16/2026", now), "");
  assert.equal(avatarInitial(" @alex "), "A");
  assert.equal(avatarInitial(""), "?");
});
