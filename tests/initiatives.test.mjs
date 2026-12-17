import test from "node:test";
import assert from "node:assert/strict";
import { fetchInitiatives, fetchWorkspaceBundle, hydrateCache, serializeCache, METADATA_QUERY, METADATA_TEAMS_PAGE_SIZE } from "../mods/linear/api.js";

const connection = (nodes, endCursor = null) => ({ nodes, pageInfo: { hasNextPage: !!endCursor, endCursor } });
const response = (data) => ({ ok: true, text: async () => JSON.stringify({ data }) });

test("initiative and linked project pages are independent, deduplicated and cached per workspace", async () => {
  const requests = [];
  const rows = await fetchInitiatives("fixture", async (_, opts) => {
    const { query, variables } = JSON.parse(opts.body);
    assert.match(query, /^query /);
    requests.push(variables);
    if (query.includes("InitiativeProjects")) {
      return response({ initiative: { projects: connection([{ id: "a" }, { id: "b" }]) } });
    }
    return response({ initiatives: variables.after
      ? connection([{ id: "2", name: "Next", status: "Planned", projects: connection([]) }])
      : connection([{ id: "1", name: "Launch", status: "Active", projects: connection([{ id: "a" }], "p2") }], "i2") });
  });
  assert.deepEqual(requests, [{ after: null }, { after: "i2" }, { id: "1", after: "p2" }]);
  assert.deepEqual(rows, [
    { id: "1", name: "Launch", status: "Active", projectIds: ["a", "b"] },
    { id: "2", name: "Next", status: "Planned", projectIds: [] },
  ]);
  const cache = serializeCache({ metas: { one: { initiatives: [...rows, null, {}] }, two: {} } });
  assert.deepEqual(hydrateCache(cache).metas.one.initiatives, rows);
  assert.deepEqual(hydrateCache(cache).metas.two.initiatives, []);
  assert.deepEqual(hydrateCache('{"v":1,"metas":{"old":{}},"issues":[]}').metas.old.initiatives, []);
});

test("unavailable initiatives never block access to workspace projects", async () => {
  const { meta } = await fetchWorkspaceBundle("fixture", "demo", null, async (_, opts) => {
    const { query } = JSON.parse(opts.body);
    if (query.includes("WorkspaceInitiatives")) return { ok: false, status: 403, text: async () => "{}" };
    if (query.includes("OpenIssues")) return response({ issues: connection([]) });
    return response({ teams: connection([]), projects: connection([{ id: "a", name: "Example", state: "started" }]) });
  });
  assert.deepEqual(meta.initiatives, []);
  assert.equal(meta.projects[0].id, "a");
});

test("repeating initiative cursors cannot loop or pass off a partial list as complete", async () => {
  let requests = 0;
  await assert.rejects(fetchInitiatives("fixture", async () => {
    requests++;
    return response({ initiatives: connection([], "same") });
  }), /Incomplete/);
  assert.equal(requests, 2);
});

test("first metadata page stays under Linear's 10,000 query complexity cap", () => {
  // 50 teams x (50 members + 50 states) + 50 projects measured 10,107.5 live and failed with "Query too complex".
  assert.ok(METADATA_TEAMS_PAGE_SIZE <= 25);
  assert.match(METADATA_QUERY, new RegExp(`teams\\(first: ${METADATA_TEAMS_PAGE_SIZE}, after: \\$teamsAfter\\)`));
});
