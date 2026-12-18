import test, { after, afterEach, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import module from "node:module";
import { contrast, themmeyPalette } from "../mods/linear/themmey.js";

const BUS_SYM = Symbol.for("herdr.linear.bus.v2");
const HARNESS_SYM = Symbol.for("herdr.linear.test.harness.v1");
const CACHE_KEY = "herdr.linear.cache.v1";
const PREFS_KEY = "herdr.linear.prefs.v1";

const DEFAULT_THEME = {
  background: "#282a36",
  surface: "#282a36",
  canvas: "#242530",
  chrome: "#313342",
  popover: "#2f313f",
  raised: "#333545",
  hover: "#373a4b",
  selected: "#44475a",
  border: "#3e4153",
  input: "#2f313f",
  foreground: "#f8f8f2",
  muted: "#8692b9",
  dim: "#66686e",
  accent: "#ff79c6",
  accent_foreground: "#000000",
  solid: "#f8f8f2",
  solid_foreground: "#282a36",
  ansi1: "#ff5555",
  ansi2: "#50fa7b",
  ansi3: "#f1fa8c",
  ansi4: "#8be9fd",
  ansi5: "#bd93f9",
  ansi6: "#8be9fd",
  ansi9: "#ff5555",
};

function makeEl(tag, extra = {}) {
  const state = {
    tag,
    _id: null,
    _children: [],
    _onClick: null,
    _onMouseDown: null,
    _onKeyDown: null,
    _tooltip: null,
    _textColor: null,
    _bg: null,
    _cursorPointer: false,
    _hoverStyle: null,
    _onHover: null,
    _opacity: null,
    _transition: null,
    ...extra,
  };
  const proxy = new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === "id") {
        return (v) => {
          target._id = v;
          return proxy;
        };
      }
      if (prop === "child") {
        return (c) => {
          if (Array.isArray(c)) {
            for (const item of c) {
              if (item !== null && item !== undefined && item !== false) target._children.push(item);
            }
          } else if (c !== null && c !== undefined && c !== false) {
            target._children.push(c);
          }
          return proxy;
        };
      }
      if (prop === "children") {
        return (arr) => {
          if (Array.isArray(arr)) {
            for (const item of arr) {
              if (item !== null && item !== undefined && item !== false) target._children.push(item);
            }
          }
          return proxy;
        };
      }
      if (prop === "when") {
        return (cond, fn) => {
          if (cond && typeof fn === "function") {
            const res = fn(proxy);
            return res ?? proxy;
          }
          return proxy;
        };
      }
      if (prop === "on_click") {
        return (fn) => {
          target._onClick = fn;
          return proxy;
        };
      }
      if (prop === "on_link_click") {
        return (fn) => {
          target._onLinkClick = fn;
          return proxy;
        };
      }
      if (prop === "on_mouse_down") {
        return (_btn, fn) => {
          target._onMouseDown = fn;
          return proxy;
        };
      }
      if (prop === "on_key_down") {
        return (fn) => {
          target._onKeyDown = fn;
          return proxy;
        };
      }
      if (prop === "on_size_change") {
        return (fn) => {
          target._onSizeChange = fn;
          return proxy;
        };
      }
      if (prop === "on_hover") {
        return (fn) => {
          target._onHover = fn;
          return proxy;
        };
      }
      if (prop === "cursor_pointer") {
        return () => {
          target._cursorPointer = true;
          return proxy;
        };
      }
      if (prop === "opacity") {
        return (value) => {
          target._opacity = value;
          return proxy;
        };
      }
      if (prop === "transition") {
        return (property, policy) => {
          target._transition = { property, policy };
          return proxy;
        };
      }
      if (prop === "hover") {
        return (fn) => {
          if (typeof fn === "function") {
            const style = makeEl("hover");
            fn(style);
            target._hoverStyle = style;
          }
          return proxy;
        };
      }
      if (prop === "border_1") {
        return () => {
          target._outlined = true;
          return proxy;
        };
      }
      if (prop === "border_color") {
        return (c) => {
          target._borderColor = c;
          return proxy;
        };
      }
      if (prop === "tooltip") {
        return (t) => {
          target._tooltip = t;
          return proxy;
        };
      }
      if (prop === "text_color") {
        return (c) => {
          target._textColor = c;
          return proxy;
        };
      }
      if (prop === "bg") {
        return (c) => {
          target._bg = c;
          return proxy;
        };
      }
      if (["flex_wrap", "flex_none", "justify_between", "ml_auto", "w_full", "font_semibold", "px", "pt", "h", "gap", "text_size",
        "w", "flex_shrink", "min_w", "max_w", "overflow_y_scroll", "truncate", "size"].includes(prop)) {
        return (value = true) => {
          (target._layout ??= {})[prop] = value;
          return proxy;
        };
      }
      return () => proxy;
    },
  });
  return proxy;
}

class MockView {}

class MockInputState {
  constructor(opts = {}) {
    this.opts = opts;
    this._value = "";
    this._handlers = new Map();
    this.blurred = false;
    this.released = false;
  }
  on(ev, fn) {
    if (!this._handlers.has(ev)) this._handlers.set(ev, []);
    this._handlers.get(ev).push(fn);
  }
  emit(ev, payload, cx) {
    for (const fn of this._handlers.get(ev) ?? []) fn(payload, cx);
  }
  value() {
    return this._value;
  }
  set_value(v) {
    this._value = String(v ?? "");
  }
  set_auto_grow() {}
  focus() {
    this.emit("focus");
  }
  blur() {
    this.blurred = true;
    this.emit("blur");
  }
  release() {
    this.released = true;
  }
  static new(opts) {
    return new MockInputState(opts);
  }
}

class MockScrollHandle {
  constructor() {
    this.scrollToItemCalls = [];
    this.released = false;
  }
  scroll_to_item(idx) {
    this.scrollToItemCalls.push(idx);
  }
  release() {
    this.released = true;
  }
  static new() {
    return new MockScrollHandle();
  }
}

const VIRTUAL_GPUI_KIT = `
  const H = () => globalThis[Symbol.for("herdr.linear.test.harness.v1")];
  export class View {}
  export const div = () => H().makeEl("div");
  export const svg = (src) => H().makeEl("svg", { _svg: src });
  export const image = (src) => H().makeEl("image", { _image: src });
`;

const VIRTUAL_GPUI_BASE = `
  const H = () => globalThis[Symbol.for("herdr.linear.test.harness.v1")];
  export const v_flex = () => H().makeEl("v_flex");
  export const h_flex = () => H().makeEl("h_flex");
  export const Button = { new: (id) => H().makeEl("Button", { _id: id }) };
  export const InputState = { new: (opts) => H().createInputState(opts) };
  export const TextareaState = { new: (opts) => H().createInputState(opts) };
  export const ScrollHandle = { new: () => H().createScrollHandle() };
  export const Input = { new: (st) => H().makeEl("Input", { _inputState: st }) };
  export const Textarea = { new: (st) => H().makeEl("Textarea", { _inputState: st }) };
  export const Scrollbar = { vertical: (id) => H().makeEl("Scrollbar", { _id: id }) };
  export const TextView = { markdown: (id, md) => H().makeEl("TextView", { _id: id, _md: md }) };
`;

const VIRTUAL_HERDR = `
  const H = () => globalThis[Symbol.for("herdr.linear.test.harness.v1")];
  export const spaces = () => H().spaces;
  export const panes = () => H().panes;
  export const terminals = () => H().terminals;
  export const focused = () => H().focused;
  export const exec = (...a) => H().exec(...a);
  export const hc = (...a) => H().hc(...a);
  export const theme = () => H().theme;
  export const home = () => H().home;
  export const appHome = () => H().appHome;
  export const readTextFile = (p) => H().readTextFile(p);
  export const nextCommand = () => H().nextCommand();
  export const openOverlay = (opts) => H().openOverlays.push(opts);
  export const closeOverlay = (id) => H().closedOverlays.push(id);
  export const props = () => H().props;
  export const checking = () => H().checking;
  export const window = () => H().window;
  export const shared = (k) => H().sharedMap.get(k);
  export const setShared = (k, v) => H().sharedMap.set(k, v);
  export const notify = (n) => H().notifications.push(n);
  export const run = (cmd, args) => H().runs.push({ cmd, args });
  export const layout = () => H().layoutTree;
  export const settings = () => H().settings;
`;

function createFreshHarness() {
  const storageMap = new Map();
  const commandWaiters = [];
  const harness = {
    makeEl,
    createInputState: (opts) => new MockInputState(opts),
    createScrollHandle: () => new MockScrollHandle(),
    spaces: [],
    panes: [],
    terminals: [],
    focused: null,
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    hc: async () => ({ code: 0, stdout: "", stderr: "" }),
    theme: DEFAULT_THEME,
    home: "C:/Users/demo",
    appHome: "C:/Users/demo/.config/herdr-app",
    files: new Map(),
    readTextFile: async (p) => {
      if (!harness.files.has(p)) throw new Error(`ENOENT: ${p}`);
      return harness.files.get(p);
    },
    nextCommand: () =>
      new Promise((resolve) => {
        commandWaiters.push(resolve);
      }),
    releaseCommands: () => {
      while (commandWaiters.length) commandWaiters.shift()(null);
    },
    openOverlays: [],
    closedOverlays: [],
    props: {},
    checking: false,
    window: { platform: "windows", visible: true },
    sharedMap: new Map(),
    notifications: [],
    runs: [],
    layoutTree: { id: "root", children: [] },
    settings: { worktrees: { directory: "D:/worktrees" } },
    clipboard: null,
    openedUrls: [],
    pendingSpawns: new Set(),
    spawnErrors: [],
    storageMap,
    localStorageMock: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    },
    fetchHandler: async () => {
      throw new Error("Unexpected fetch in test");
    },
  };
  return harness;
}

function makeCx(harness) {
  const cx = {
    notifyCount: 0,
    phase: () => "update",
    notify: () => {
      cx.notifyCount++;
    },
    focus_handle: () => ({ focus() {}, release() {} }),
    stop_propagation: () => {},
    write_to_clipboard: (t) => {
      harness.clipboard = t;
    },
    open_url: (u) => {
      harness.openedUrls.push(u);
    },
    timer: {
      after: () => ({ cancel() {} }),
      every: () => ({ cancel() {} }),
    },
    spawn: (fn) => {
      const src = typeof fn === "function" ? fn.toString() : "";
      const isCmdLoop = src.includes("nextCommand");
      const p = Promise.resolve()
        .then(() => fn(cx))
        .catch((e) => {
          harness.spawnErrors.push(e);
        });
      if (!isCmdLoop) {
        harness.pendingSpawns.add(p);
        p.finally(() => harness.pendingSpawns.delete(p));
      }
      return p;
    },
  };
  return cx;
}

async function flushTasks(harness) {
  for (let i = 0; i < 20; i++) {
    if (harness.pendingSpawns.size > 0) {
      await Promise.allSettled([...harness.pendingSpawns]);
    }
    await new Promise((r) => setImmediate(r));
    if (harness.pendingSpawns.size === 0) break;
  }
}

function defaultConfigJson(workspacesOverride = null) {
  return JSON.stringify({
    repos: {
      APP: "C:/Users/demo/code/personal-app",
      ACME: "C:/Users/demo/code/acme-app",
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
    workspaces: workspacesOverride ?? {
      personal: { label: "Personal", apiKey: "test_personal_key" },
      work: { label: "Work", apiKey: "test_work_key" },
    },
  });
}

function makeWorkspaceFixtures() {
  const personalMeta = {
    viewer: { id: "u-pers", name: "Alex" },
    organization: { id: "o-pers", name: "Personal Org", urlKey: "personal" },
    teams: [
      {
        id: "t-app",
        key: "APP",
        name: "App",
        states: {
          nodes: [
            { id: "st-p-todo", name: "Todo", type: "unstarted", color: "#999999", position: 0 },
            { id: "st-p-prog", name: "In Progress", type: "started", color: "#f2c94c", position: 1 },
            { id: "st-p-done", name: "Done", type: "completed", color: "#5e6ad2", position: 2 },
          ],
        },
      },
    ],
    projects: [
      { id: "pr-core", name: "Core", state: "started", teams: { nodes: [{ id: "t-app", key: "APP" }] } },
      { id: "pr-empty-pers", name: "Empty Personal", state: "started", teams: { nodes: [{ id: "t-app", key: "APP" }] } },
    ],
    issues: [
      {
        id: "p-1",
        identifier: "APP-101",
        title: "Personal todo due",
        url: "https://linear.app/personal/issue/APP-101",
        priority: 2,
        dueDate: "2027-02-01",
        updatedAt: "2026-12-08T10:00:00Z",
        state: { id: "st-p-todo", name: "Todo", type: "unstarted", color: "#999999" },
        team: {
          id: "t-app",
          key: "APP",
          name: "App",
          states: {
            nodes: [
              { id: "st-p-todo", name: "Todo", type: "unstarted", color: "#999999", position: 0 },
              { id: "st-p-prog", name: "In Progress", type: "started", color: "#f2c94c", position: 1 },
              { id: "st-p-done", name: "Done", type: "completed", color: "#5e6ad2", position: 2 },
            ],
          },
        },
        project: { id: "pr-core", name: "Core" },
      },
      {
        id: "p-2",
        identifier: "APP-102",
        title: "Personal todo no project",
        url: "https://linear.app/personal/issue/APP-102",
        priority: 3,
        dueDate: null,
        updatedAt: "2026-12-08T09:00:00Z",
        state: { id: "st-p-todo", name: "Todo", type: "unstarted", color: "#999999" },
        team: { id: "t-app", key: "APP", name: "App" },
        project: null,
      },
      {
        id: "p-3",
        identifier: "APP-103",
        title: "Personal active",
        url: "https://linear.app/personal/issue/APP-103",
        priority: 1,
        dueDate: null,
        updatedAt: "2026-12-08T08:00:00Z",
        state: { id: "st-p-prog", name: "In Progress", type: "started", color: "#f2c94c" },
        team: { id: "t-app", key: "APP", name: "App" },
        project: { id: "pr-core", name: "Core" },
      },
    ],
  };

  const workMeta = {
    viewer: { id: "u-work", name: "Alex" },
    organization: { id: "o-work", name: "Acme Org", urlKey: "work" },
    teams: [
      {
        id: "t-acme",
        key: "ACME",
        name: "ACME",
        states: {
          nodes: [
            { id: "st-work-todo", name: "Todo", type: "unstarted", color: "#999999", position: 0 },
            { id: "st-work-prog", name: "In Progress", type: "started", color: "#f2c94c", position: 1 },
            { id: "st-work-done", name: "Done", type: "completed", color: "#5e6ad2", position: 2 },
          ],
        },
      },
      {
        id: "t-ops",
        key: "OPS",
        name: "Ops",
        states: { nodes: [{ id: "st-ops-todo", name: "Todo", type: "unstarted", color: "#999999", position: 0 }] },
      },
    ],
    projects: [
      { id: "pr-lead", name: "Acme Roadmap", state: "started", teams: { nodes: [{ id: "t-acme", key: "ACME" }] } },
      { id: "pr-archived", name: "Completed Work", state: "completed", teams: { nodes: [{ id: "t-acme", key: "ACME" }] } },
    ],
    issues: [
      {
        id: "c-1",
        identifier: "ACME-201",
        title: "Work roadmap sync",
        url: "https://linear.app/work/issue/ACME-201",
        priority: 2,
        dueDate: "2027-02-05",
        updatedAt: "2026-12-08T11:00:00Z",
        state: { id: "st-work-todo", name: "Todo", type: "unstarted", color: "#999999" },
        team: {
          id: "t-acme",
          key: "ACME",
          name: "ACME",
          states: {
            nodes: [
              { id: "st-work-todo", name: "Todo", type: "unstarted", color: "#999999", position: 0 },
              { id: "st-work-prog", name: "In Progress", type: "started", color: "#f2c94c", position: 1 },
              { id: "st-work-done", name: "Done", type: "completed", color: "#5e6ad2", position: 2 },
            ],
          },
        },
        project: { id: "pr-lead", name: "Acme Roadmap" },
      },
      {
        id: "c-2",
        identifier: "ACME-202",
        title: "Work review pipeline",
        url: "https://linear.app/work/issue/ACME-202",
        priority: 1,
        dueDate: "2027-02-06",
        updatedAt: "2026-12-08T10:30:00Z",
        state: { id: "st-work-prog", name: "In Review", type: "started", color: "#f2c94c" },
        team: { id: "t-acme", key: "ACME", name: "ACME" },
        project: { id: "pr-lead", name: "Acme Roadmap" },
      },
    ],
  };

  return { personal: personalMeta, work: workMeta };
}

function makeGraphqlResponder(fixturesByKey, overrides = {}) {
  return async (_url, opts) => {
    const token = opts?.headers?.Authorization ?? "";
    const body = JSON.parse(opts?.body ?? "{}");
    const query = body.query ?? "";

    if (typeof overrides.onRequest === "function") {
      const custom = await overrides.onRequest(token, body);
      if (custom) return custom;
    }

    const fx = fixturesByKey[token];
    if (!fx) {
      return { ok: false, status: 401, text: async () => '{"errors":[{"message":"Unauthorized"}]}' };
    }
    if (fx.errorStatus) {
      return {
        ok: false,
        status: fx.errorStatus,
        text: async () => JSON.stringify({ errors: [{ message: fx.errorMessage ?? "Failed" }] }),
      };
    }

    if (query.includes("WorkspaceMeta") || (query.includes("teams(") && !query.includes("issues("))) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              viewer: fx.viewer,
              organization: fx.organization,
              teams: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: fx.teams },
              projectStatuses: { nodes: fx.projectStatuses ?? [] },
              projects: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: fx.projects },
            },
          }),
      };
    }

    if (query.includes("issues(")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              viewer: fx.viewer,
              organization: fx.organization,
              teams: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: fx.teams },
              projects: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: fx.projects },
              issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: fx.issues },
            },
          }),
      };
    }

    if (query.includes("IssueDetail")) {
      const issue = fx.issues.find((issue) => issue.id === body.variables?.id);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              issue: {
                id: body.variables?.id,
                updatedAt: "2026-12-08T12:00:00Z",
                description: "Detail body",
                dueDate: null,
                snoozedUntilAt: null,
                project: issue?.project ?? null,
                projectMilestone: issue?.projectMilestone ?? null,
                comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
              },
            },
          }),
      };
    }

    return { ok: true, status: 200, text: async () => JSON.stringify({ data: {} }) };
  };
}

function findById(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node._id === id) return node;
  for (const ch of node._children ?? []) {
    const hit = findById(ch, id);
    if (hit) return hit;
  }
  return null;
}

function findAll(node, pred, out = []) {
  if (!node || typeof node !== "object") return out;
  if (pred(node)) out.push(node);
  for (const ch of node._children ?? []) findAll(ch, pred, out);
  return out;
}

function collectText(node, out = []) {
  if (node === null || node === undefined || node === false) return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  for (const ch of node._children ?? []) collectText(ch, out);
  return out;
}

function clickNode(tree, id, cx) {
  const el = findById(tree, id);
  assert.ok(el, `Expected element with id "${id}" to be rendered`);
  assert.equal(typeof el._onClick, "function", `Expected element "${id}" to have on_click handler`);
  el._onClick({ stop_propagation() {} }, cx);
}

function assertGlassFill(node, expected) {
  assert.match(node._bg, /^#[0-9a-f]{8}$/);
  assert.ok(!["00", "ff"].includes(node._bg.slice(-2)));
  assert.equal(node._bg, expected);
}

function navigate(inst, cx, section) {
  if (!inst.navDrawerOpen) clickNode(inst.render(cx), "nav-drawer-toggle", cx);
  if (section === "initiatives") return clickNode(inst.render(cx), "nav-initiatives", cx);
  const team = inst.effectiveTeamId();
  if (!inst.expandedTeamIds.has(team)) clickNode(inst.render(cx), "nav-team-" + team, cx);
  clickNode(inst.render(cx), "nav-team-" + team + "-" + section, cx);
}

let hookHandle = null;
let origFetch;
let hadOrigLocalStorage;
let origLocalStorage;
let hadOrigBus;
let origBus;
let Linear;
let LinearBoard;
let activeHarness;
const trackedInstances = [];

function mountView(Ctor, propsObj = {}) {
  activeHarness.props = propsObj;
  const cx = makeCx(activeHarness);
  const inst = new Ctor();
  inst.init(propsObj, cx);
  trackedInstances.push(inst);
  return { inst, cx };
}

function graphqlResponse(payload) {
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
}

function milestoneResponse(nodes) {
  return graphqlResponse({ data: { project: { projectMilestones: { nodes } } } });
}

async function mountProjectDetail(onRequest) {
  const fx = makeWorkspaceFixtures();
  fx.personal.issues[0].branchName = "app-101-branch";
  fx.personal.issues[0].projectMilestone = { id: "phase-1", name: "Phase 1" };
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({ test_personal_key: fx.personal, test_work_key: fx.work }, {
    onRequest: (_token, body) => onRequest?.(body, fx.personal),
  });
  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);
  return {
    inst,
    cx,
    open: (id) => inst.openDetail(inst.issues.find((issue) => issue.id === id), cx),
    render: () => inst.render(cx),
    click: (id) => clickNode(inst.render(cx), id, cx),
    key: (keystroke) => inst.render(cx)._onKeyDown({ keystroke }, cx),
  };
}

test("issue rows show local creation dates separately from due dates and omit unavailable dates", async () => {
  const view = await mountProjectDetail();
  const issue = view.inst.issues.find((item) => item.id === "p-1");
  const dateNode = () => findById(view.render(), "created-p-1");
  assert.equal(dateNode(), null);
  issue.createdAt = "invalid";
  assert.equal(dateNode(), null);
  issue.createdAt = new Date(2025, 0, 2, 0, 5).toISOString();
  assert.deepEqual(collectText(dateNode()), ["Jan 2"]);
  assert.equal(dateNode()._tooltip, "Created Jan 2, 2025");
});

test("detail metadata, chips, and header keep project and due controls in place", async () => {
  const view = await mountProjectDetail();
  for (const [id, projectLabel, tooltip, precedingButton] of [
    ["p-1", "Core › Phase 1", "Project: Core (p)", "detail-copy-branch"],
    ["p-3", "Core", "Project: Core (p)", "detail-open"],
    ["p-2", "No project", "Set project (p)", "detail-open"],
  ]) {
    view.open(id);
    await flushTasks(activeHarness);
    const tree = view.render();
    const meta = findById(tree, "detail-meta");
    assert.deepEqual(collectText(meta), ["Personal · App", "·", projectLabel]);
    assert.equal(findAll(meta, (node) => /folder\.svg$/.test(node._svg ?? "")).length, 0);
    assert.equal(findAll(meta, (node) => /layers\.svg$/.test(node._svg ?? "")).length, 1);
    assert.deepEqual(
      findAll(meta, (node) => typeof node._onClick === "function").map((node) => node._id),
      projectLabel === "No project" ? [] : ["detail-meta-project"],
    );
    const chips = findById(tree, "detail-properties");
    assert.deepEqual(chips._children.map((child) => child._id), ["pick-state", "pick-prio", "pick-due"]);
    assert.equal(findById(tree, "pick-proj"), null);
    const header = findAll(tree, (node) => node._children.some((child) => child?._id === "detail-project"))[0];
    const buttonIndex = header._children.findIndex((child) => child._id === "detail-project");
    assert.equal(header._children[buttonIndex - 1]._id, precedingButton);
    assert.equal(header._children[buttonIndex]._tooltip, tooltip);
  }
});

test("the detail project pane is a body overlay and responds to click, p, and Escape", async () => {
  const view = await mountProjectDetail(({ query }) => query.includes("ProjectMilestones") && milestoneResponse([]));
  view.open("p-1");
  await flushTasks(activeHarness);
  const inactiveBg = findById(view.render(), "detail-project")._bg;
  view.click("pick-prio");
  view.click("detail-project");
  assert.equal(view.inst.detailPicker, "project");
  let tree = view.render();
  assert.notEqual(findById(tree, "detail-project")._bg, inactiveBg);
  const body = findAll(tree, (node) => node._children.some((child) => child?._id === "linear-detail-scroll"))[0];
  assert.ok(findById(body, "detail-project-pane"));
  assert.ok(collectText(body).includes("Loading milestones…"));
  view.key("c");
  assert.equal(view.inst.commentsHidden, false);
  view.key("escape");
  assert.equal(view.inst.mode, "detail");
  assert.equal(findById(view.render(), "detail-project-pane"), null);
  view.key("p");
  await flushTasks(activeHarness);
  tree = view.render();
  const pane = findById(tree, "detail-project-pane");
  assert.ok(collectText(pane).includes("No milestones"));
  const catcher = findById(tree, "detail-project-catcher");
  const g = themmeyPalette(DEFAULT_THEME).glass;
  assertGlassFill(catcher, g.scrim);
  assertGlassFill(pane, g.surface);
  assertGlassFill(findById(pane, "detail-project-pr-core"), g.selected);
  assert.equal(findById(pane, "detail-project-clear")._bg, null);
  assert.equal(findById(pane, "detail-project-close")._bg, null);
  let stopped = 0;
  const eventCx = { ...view.cx, stop_propagation: () => { stopped++; } };
  pane._onMouseDown({}, eventCx);
  pane._onClick({}, eventCx);
  assert.equal(stopped, 2);
  assert.equal(view.inst.detailPicker, "project");
  catcher._onMouseDown({}, eventCx);
  catcher._onClick({}, eventCx);
  assert.equal(stopped, 4);
  assert.equal(view.inst.detailPicker, null);
  view.inst.commentInput.focus();
  view.key("p");
  assert.equal(view.inst.detailPicker, null);
  view.inst.commentInput.blur();
  view.key("p");
  view.click("detail-project-close");
  assert.equal(view.inst.detailPicker, null);
});

test("project and milestone picks update the detail optimistically and send the right mutation", async () => {
  const inputs = [];
  const oldProject = Promise.withResolvers();
  const milestones = [
    { id: "phase-3", name: "Phase 3", sortOrder: 3 },
    { id: "phase-2", name: "Phase 2", targetDate: "2026-12-20", sortOrder: 2 },
  ];
  const view = await mountProjectDetail(({ query, variables }, fx) => {
    if (query.includes("ProjectMilestones")) return variables.id === "pr-core" ? oldProject.promise : milestoneResponse(milestones);
    if (!query.includes("mutation UpdateIssue")) return null;
    const { input } = variables;
    inputs.push(input);
    const issue = fx.issues.find((item) => item.id === variables.id);
    if (Object.hasOwn(input, "projectId")) issue.project = fx.projects.find((project) => project.id === input.projectId) ?? null;
    issue.projectMilestone = milestones.find((milestone) => milestone.id === input.projectMilestoneId) ?? null;
    return graphqlResponse({ data: { issueUpdate: { success: true, issue } } });
  });
  view.open("p-1");
  await flushTasks(activeHarness);
  view.key("p");
  await new Promise((resolve) => setImmediate(resolve));
  view.click("detail-project-pr-empty-pers");
  assert.equal(view.inst.detailPicker, "project");
  assert.equal(collectText(findById(view.render(), "detail-meta")).at(-1), "Empty Personal");
  oldProject.resolve(milestoneResponse([{ id: "old-project", name: "Old project phase" }]));
  await flushTasks(activeHarness);
  assert.equal(view.inst.projectMilestones.has("personal:pr-core"), false);
  let pane = findById(view.render(), "detail-project-pane");
  assert.deepEqual(collectText(pane), ["Project", "No project", "Core", "Empty Personal", "No milestone", "Phase 2", "Dec 20", "Phase 3"]);
  view.click("detail-milestone-phase-2");
  assert.equal(view.inst.detailPicker, null);
  assert.equal(collectText(findById(view.render(), "detail-meta")).at(-1), "Empty Personal › Phase 2");
  await flushTasks(activeHarness);
  view.key("p");
  pane = findById(view.render(), "detail-project-pane");
  assert.ok(findById(pane, "detail-milestone-phase-2")._bg);
  view.click("detail-milestone-clear");
  assert.equal(view.inst.detailPicker, null);
  await flushTasks(activeHarness);
  view.key("p");
  view.click("detail-project-clear");
  assert.equal(view.inst.detailPicker, null);
  await flushTasks(activeHarness);
  assert.equal(collectText(findById(view.render(), "detail-meta")).at(-1), "No project");
  assert.deepEqual(inputs, [
    { projectId: "pr-empty-pers", projectMilestoneId: null },
    { projectMilestoneId: "phase-2" },
    { projectMilestoneId: null },
    { projectId: null, projectMilestoneId: null },
  ]);
});

test("milestone fetches are lazy, ignore a superseded issue, and expire between pane openings", async (t) => {
  const requests = [];
  const view = await mountProjectDetail(({ query, variables }) => {
    if (!query.includes("ProjectMilestones")) return null;
    const request = Promise.withResolvers();
    requests.push({ project: variables.id, resolve: request.resolve });
    return request.promise;
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  view.open("p-1");
  await flushTasks(activeHarness);
  assert.equal(requests.length, 0);
  view.key("p");
  view.key("p");
  view.key("p");
  await tick();
  assert.deepEqual(requests.map(({ project }) => project), ["pr-core"]);
  view.open("p-3");
  view.key("p");
  await tick();
  assert.deepEqual(requests.map(({ project }) => project), ["pr-core", "pr-core"]);
  requests[0].resolve(milestoneResponse([{ id: "stale", name: "Stale phase" }]));
  await tick();
  assert.equal(findById(view.render(), "detail-milestone-stale"), null);
  assert.ok(collectText(view.render()).includes("Loading milestones…"));
  requests[1].resolve(milestoneResponse([{ id: "active", name: "Active phase" }]));
  await flushTasks(activeHarness);
  assert.ok(findById(view.render(), "detail-milestone-active"));
  view.key("p");
  view.key("p");
  await tick();
  assert.equal(requests.length, 2);
  const liveNow = Date.now();
  t.mock.method(Date, "now", () => 61_000 + liveNow);
  view.key("p");
  view.key("p");
  await tick();
  assert.equal(requests.length, 3);
  requests[2].resolve(graphqlResponse({ errors: [{ message: "Milestones unavailable for this project" }] }));
  await flushTasks(activeHarness);
  assert.ok(collectText(view.render()).includes("Milestones unavailable for this project"));
  view.inst.selectWorkspace("work", view.cx);
  assert.equal(view.inst.projectMilestones.size, 0);
});

before(async () => {
  origFetch = globalThis.fetch;
  hadOrigLocalStorage = Object.hasOwn(globalThis, "localStorage");
  origLocalStorage = globalThis.localStorage;
  hadOrigBus = Object.hasOwn(globalThis, BUS_SYM);
  origBus = globalThis[BUS_SYM];

  hookHandle = module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "herdr" || specifier === "gpui-kit" || specifier === "gpui-base") {
        return { url: `mock://${specifier}`, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "mock://gpui-kit") {
        return { format: "module", source: VIRTUAL_GPUI_KIT, shortCircuit: true };
      }
      if (url === "mock://gpui-base") {
        return { format: "module", source: VIRTUAL_GPUI_BASE, shortCircuit: true };
      }
      if (url === "mock://herdr") {
        return { format: "module", source: VIRTUAL_HERDR, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });

  activeHarness = createFreshHarness();
  globalThis[HARNESS_SYM] = activeHarness;
  globalThis.localStorage = activeHarness.localStorageMock;
  globalThis.fetch = (...args) => activeHarness.fetchHandler(...args);

  Linear = (await import("../mods/linear/main.js")).default;
  LinearBoard = (await import("../mods/linear-board/main.js")).default;
});

beforeEach(() => {
  activeHarness = createFreshHarness();
  globalThis[HARNESS_SYM] = activeHarness;
  globalThis.localStorage = activeHarness.localStorageMock;
  globalThis.fetch = (...args) => activeHarness.fetchHandler(...args);
  delete globalThis[BUS_SYM];
});

afterEach(() => {
  while (trackedInstances.length) {
    const inst = trackedInstances.pop();
    try {
      inst.close?.();
    } catch {}
  }
  activeHarness?.releaseCommands?.();
  delete globalThis[BUS_SYM];
});

after(() => {
  hookHandle?.deregister?.();
  globalThis.fetch = origFetch;
  if (hadOrigLocalStorage) globalThis.localStorage = origLocalStorage;
  else delete globalThis.localStorage;
  if (hadOrigBus) globalThis[BUS_SYM] = origBus;
  else delete globalThis[BUS_SYM];
  delete globalThis[HARNESS_SYM];
});

test("Linear repeatedly switches personal <-> work with accurate counts, zero cross-workspace leakage, scroll reset, and menu cleanup", async () => {
  const fx = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  activeHarness.spaces = [{ id: "sp-1", name: "personal-app", folder: "C:/Users/demo/code/personal-app", active: true, tabs: [] }];

  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);
  const press = (keystroke) => inst.render(cx)._onKeyDown({ keystroke }, cx);

  // Switch status to "all" so all 3 personal / 2 work issues appear in list
  inst.status = "all";
  let tree = inst.render(cx);
  assert.equal(inst.ws, "personal");
  assert.deepEqual(collectText(findById(tree, "status-due")), ["Due", "1"]);
  assert.ok(findById(tree, "issue-p-1"));
  assert.ok(findById(tree, "issue-p-3"));
  assert.equal(findById(tree, "issue-c-1"), null);

  // Header badge shows 3 for personal
  assert.ok(collectText(tree).includes("3"));

  press("w");
  assert.equal(inst.listPicker, "workspace");
  tree = inst.render(cx);
  assert.ok(findById(tree, "ws-opt-work"), "wsMenu should use workspace-qualified id ws-opt-work");
  press("down");
  press("enter");

  assert.equal(inst.ws, "work");
  assert.equal(inst.listPicker, null);
  assert.equal(inst.project, "all");
  assert.equal(inst.selectedIdx, 0);
  assert.ok(inst.listScroll.scrollToItemCalls.includes(0));
  assert.equal(JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY)).ws, "work");

  // Render work: count = 2, Due (2), only ACME issues, zero personal leakage
  tree = inst.render(cx);
  assert.deepEqual(collectText(findById(tree, "status-due")), ["Due", "2"]);
  assert.ok(collectText(tree).includes("2"));
  assert.ok(findById(tree, "issue-c-1"));
  assert.ok(findById(tree, "issue-c-2"));
  assert.equal(findById(tree, "issue-p-1"), null);

  // Enabling "This space" while cwd is personal's APP repo must NOT show "This space · APP" on work
  assert.equal(findById(tree, "scope-toggle"), null);

  // Switch back to personal, then return to work.
  inst.status = "all";
  press("w");
  press("up");
  press("enter");
  assert.equal(inst.ws, "personal");

  tree = inst.render(cx);
  assert.ok(findById(tree, "scope-toggle"), "personal workspace sees This space for APP repo");
  assert.ok(findById(tree, "issue-p-1"));
  assert.equal(findById(tree, "issue-c-1"), null);

  press("w");
  press("down");
  press("enter");
  assert.equal(inst.ws, "work");
  tree = inst.render(cx);
  assert.ok(findById(tree, "issue-c-1"));
  assert.equal(findById(tree, "issue-p-1"), null);
});

test("Linear list connects shortcuts and picker navigation without acting on hidden rows", async () => {
  const fx = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);
  const press = (keystroke) => inst.render(cx)._onKeyDown({ keystroke }, cx);
  press("1");
  assert.equal(inst.status, "all");
  assert.equal(findById(inst.render(cx), "status-todo")._tooltip, "Show Todo (3)");
  press("p");
  assert.equal(inst.listPicker, null);
  assert.equal(inst.mode, "list");
  press("m");
  inst.render(cx);
  const active = inst.navFocusIdx;
  press("up");
  assert.equal(inst.navFocusIdx, Math.max(0, active - 1));
  press("down");
  assert.equal(inst.navFocusIdx, active);
  press("k");
  press("j");
  assert.equal(inst.navFocusIdx, active);
  assert.ok(inst.navScroll.scrollToItemCalls.length > 0);
  press("n");
  assert.equal(inst.mode, "list");
  press("escape");
  assert.equal(inst.navDrawerOpen, false);
  press("w");
  assert.ok(findById(inst.render(cx), "linear-list-picker"));
  press("down");
  press("enter");
  assert.equal(inst.ws, "work");
  assert.ok(findById(inst.render(cx), "linear-list"));
  clickNode(inst.render(cx), "group-state", cx);
  assert.equal(inst.groupBy, "state");
  press("g");
  assert.equal(inst.groupBy, "none");

  press("o");
  assert.equal(activeHarness.openedUrls.length, 1);
  const launched = [];
  inst.startAgent = (issue) => launched.push(issue.id);
  press("a");
  assert.equal(launched.length, 1);

  press("/");
  findById(inst.render(cx), "issue-search-field")._onSizeChange({ width: 400, height: 27 }, cx);
  assert.ok(inst.focusedInputs.has("search"));
  inst.searchInput.set_value("temporary query");
  inst.searchInput.emit("change", null, cx);
  press("3");
  assert.equal(inst.status, "all");
  press("escape");
  assert.equal(inst.focusedInputs.has("search"), false);
  assert.equal(inst.text, "");
  assert.equal(inst.searchInput.value(), "");
  assert.equal(findAll(inst.render(cx), el => el._inputState === inst.searchInput).length, 0);
});

test("Drawer shares a wrapping navigation and grouping row above the filters in both views", async () => {
  const fx = makeProjectViewFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson({
    personal: { label: "Personal", apiKey: "test_personal_key" },
    work: { label: "AC", apiKey: "test_work_key" },
  }));
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  const { inst, cx } = mountView(Linear, { overlay: "ov-header" });
  await flushTasks(activeHarness);

  const press = (keystroke) => inst.render(cx)._onKeyDown({ keystroke }, cx);
  const checkHeader = (tree, filterId, groupId, name = "App") => {
    const parent = (child) => findAll(tree, el => el._children.includes(child))[0];
    const modeRow = findById(tree, "list-mode-row");
    const topRow = findById(tree, "list-toolbar");
    const trigger = findById(tree, "nav-drawer-toggle");
    assert.deepEqual(modeRow._children.map(el => el._id), ["active-section-header", ...(groupId ? [groupId] : [])]);
    assert.equal(modeRow._layout.pt, 12);
    assert.equal(modeRow._layout.px, topRow._layout.px);
    assert.deepEqual(collectText(trigger), [name]);
    assert.equal(trigger._tooltip, "Open teams navigation (m)");
    assert.equal(findById(trigger, "workspace-label")._layout.flex_shrink, 1);
    assert.deepEqual(topRow._children.map(el => el._id),
      ["nav-drawer-toggle", "btn-new", "btn-board", "btn-refresh", "overlay-close"]);
    const header = parent(modeRow);
    const siblings = parent(header)._children;
    const filters = siblings[siblings.indexOf(header) + 1];
    assert.ok(findById(filters, filterId));
    assert.equal(filters._layout.px, modeRow._layout.px);
  };

  let tree = inst.render(cx);
  checkHeader(tree, "status-all", "group-control");
  const issueCount = collectText(findById(tree, "status-all"));
  assert.match(issueCount[1], /^\d+$/);
  inst.metas.personal.issuesTruncated = true;
  tree = inst.render(cx);
  const allIssues = findById(tree, "status-all");
  assert.deepEqual(collectText(allIssues), ["All", `${issueCount[1]}+`]);
  assert.match(allIssues._tooltip, /Showing first 1,000 open issues in /);

  inst.project = "Core";
  const scopedIssues = findById(inst.render(cx), "status-all");
  assert.match(collectText(scopedIssues)[1], /^[1-9]\d*$/);
  inst.project = "Empty Personal";
  const emptyIssues = findById(inst.render(cx), "status-all");
  assert.deepEqual(collectText(emptyIssues), ["All"]);
  assert.equal(emptyIssues._tooltip, allIssues._tooltip);

  inst.project = "all";
  navigate(inst, cx, "projects");
  tree = inst.render(cx);
  checkHeader(tree, "proj-tab-all", "proj-group-control");
  assert.deepEqual(collectText(findById(tree, "proj-tab-all")), ["All", "4"]);
  clickNode(tree, "proj-tab-completed", cx);
  checkHeader(inst.render(cx), "proj-tab-completed", null);
  assert.equal(findById(inst.render(cx), "proj-group-control"), null);
  clickNode(inst.render(cx), "proj-tab-all", cx);
  press("w");
  tree = inst.render(cx);
  assert.ok(findById(tree, "ws-opt-work"));
  checkHeader(tree, "proj-tab-all", "proj-group-control");
  press("down");
  press("enter");
  assert.equal(inst.ws, "work");
  assert.equal(inst.mode, "projects");
  tree = inst.render(cx);
  assert.equal(findById(tree, "ws-opt-work"), null);
  checkHeader(tree, "proj-tab-all", "proj-group-control", inst.metas.work.teams[0].name);
});

test("A single workspace label omits the unavailable W shortcut", async () => {
  const { personal } = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson({
    personal: { label: "Personal", apiKey: "test_personal_key" },
  }));
  activeHarness.fetchHandler = makeGraphqlResponder({ test_personal_key: personal });
  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);

  const tree = inst.render(cx);
  assert.equal(findById(tree, "nav-drawer-toggle")._tooltip, "Open teams navigation (m)");
  tree._onKeyDown({ keystroke: "w" }, cx);
  assert.equal(inst.listPicker, null);
  clickNode(tree, "nav-drawer-toggle", cx);
  assert.equal(findById(inst.render(cx), "nav-workspace-toggle"), null);
});

test("Projects, Issues and selected filters keep the selection fill under the pointer", async () => {
  const { inst, cx, render, click, key } = await mountProjectDetail();
  const checkNav = (active, inactive) => {
    click("nav-drawer-toggle");
    const tree = render();
    const g = themmeyPalette(DEFAULT_THEME).glass;
    const backdrop = findById(tree, "nav-drawer-backdrop");
    const drawer = findById(backdrop, "linear-nav-drawer");
    assertGlassFill(backdrop, g.scrim);
    assertGlassFill(drawer, g.surface);
    assert.equal(findById(drawer, "nav-drawer-close")._bg, null);
    const row = (section) => findById(tree, "nav-team-t-app-" + section);
    assertGlassFill(row(active), g.selected);
    assert.equal(row(inactive)._bg, null);
    assertGlassFill(row(active)._hoverStyle, g.hover);
    let stopped = 0;
    const eventCx = { ...cx, stop_propagation: () => { stopped++; } };
    drawer._onMouseDown({}, eventCx);
    drawer._onClick({}, eventCx);
    assert.equal(stopped, 2);
    assert.equal(inst.navDrawerOpen, true);
    key("down");
    const focusedRows = findAll(findById(render(), "linear-nav-drawer"), (node) => node._id && node._bg === g.hover);
    assert.equal(focusedRows.length, 1);
    assertGlassFill(focusedRows[0], g.hover);
    backdrop._onMouseDown({}, eventCx);
    backdrop._onClick({}, eventCx);
    assert.equal(stopped, 4);
    assert.equal(inst.navDrawerOpen, false);
  };
  const checkSelected = id => {
    click(id);
    const tab = findById(render(), id);
    assert.equal(tab._hoverStyle?._bg ?? tab._bg, DEFAULT_THEME.selected, id);
  };
  const checkGrouping = (id, controlId) => {
    click(id);
    const control = findById(render(), controlId);
    const active = findById(control, id);
    const inactive = control._children.find(button => button !== active);
    assert.equal(active._hoverStyle._bg, active._bg, id);
    assert.equal(inactive._bg, null, id);
    assert.ok(contrast(active._bg, control._bg) >= 1.2, id);
    assert.ok(contrast(active._bg, inactive._hoverStyle._bg) >= 1.2, id);
    assert.ok(contrast(active._textColor, active._bg) >= 4.5, id);
  };
  checkNav("issues", "projects");
  checkGrouping("group-project", "group-control");
  checkSelected("status-todo");
  navigate(inst, cx, "projects");
  checkNav("projects", "issues");
  checkSelected("proj-tab-all");
  checkGrouping("proj-group-status", "proj-group-control");
  navigate(inst, cx, "issues");
  checkNav("issues", "projects");
  key("shift-p");
  checkNav("projects", "issues");

  activeHarness.theme = {
    background: "#fbfbfc",
    raised: "#eeeef1",
    hover: "#e6e6ea",
    selected: "#dce4fa",
    foreground: "#23252b",
  };
  checkGrouping("proj-group-none", "proj-group-control");
  navigate(inst, cx, "issues");
  checkGrouping("group-state", "group-control");
});

test("Project filters match the outlined Issue filters in both selection states", async () => {
  const { inst, cx, render, click } = await mountProjectDetail();
  const style = (chip) => ({
    layout: chip._layout,
    outlined: chip._outlined,
    border: chip._borderColor,
    background: chip._bg,
    hover: chip._hoverStyle?._bg,
    text: chip._textColor,
  });

  click("status-all");
  const issues = render();
  const issueAll = findById(issues, "status-all");
  const issueTodo = findById(issues, "status-todo");
  assert.equal(issueAll._layout.px, 5);
  assert.equal(issueAll._outlined, true);

  navigate(inst, cx, "projects");
  for (const selected of ["all", "active"]) {
    click(`proj-tab-${selected}`);
    const projects = render();
    for (const chip of findAll(projects, (el) => el._id?.startsWith("proj-tab-"))) {
      const issueChip = chip._id === `proj-tab-${selected}` ? issueAll : issueTodo;
      assert.deepEqual(style(chip), style(issueChip), chip._id);
      const count = chip._children[1];
      if (count) assert.equal(count._textColor, issueChip._children[1]._textColor, chip._id);
    }
    assert.deepEqual(collectText(findById(projects, "proj-tab-all")), ["All", "2"]);
    assert.deepEqual(collectText(findById(projects, "proj-tab-completed")), ["Completed"]);
  }
});

test("Issue magnifier follows Backlog, filters immediately and Escape preserves project and status", async () => {
  const { inst, cx, render, key, click } = await mountProjectDetail();
  inst.status = "all";
  inst.project = "Core";
  const inputCount = () => findAll(render(), el => el._inputState === inst.searchInput).length;
  const tree = render();
  const button = findById(tree, "btn-search");
  assert.ok(button);
  const pair = findAll(tree, el => el._children.includes(button))[0];
  const strip = findAll(tree, el => el._children.includes(pair))[0];
  assert.equal(strip._layout.flex_wrap, true);
  assert.equal(strip._children.at(-1), pair);
  assert.equal(pair._layout.flex_none, true);
  assert.deepEqual(pair._children.map(el => el._id), ["status-backlog", "btn-search"]);
  assert.ok([...strip._children.slice(0, -1), pair._children[0]].every(chip => chip._outlined));
  assert.equal(inputCount(), 0);
  click("btn-search");
  assert.equal(inputCount(), 1);
  findById(render(), "issue-search-field")._onSizeChange({ width: 400, height: 27 }, cx);
  assert.ok(inst.focusedInputs.has("search"));
  inst.searchInput.set_value("app-101");
  inst.searchInput.emit("change", null, cx);
  assert.ok(findById(render(), "issue-p-1"));
  assert.equal(findById(render(), "issue-p-3"), null);
  inst.searchInput.blur();
  findById(render(), "issue-search-field")._onSizeChange({ width: 300, height: 27 }, cx);
  assert.equal(inst.focusedInputs.has("search"), false);
  key("escape");
  assert.equal(inputCount(), 0);
  assert.equal(inst.searchInput.value(), "");
  assert.equal(inst.text, "");
  assert.equal(inst.project, "Core");
  assert.equal(inst.status, "all");
  assert.ok(findById(render(), "issue-p-3"));
  assert.equal(activeHarness.closedOverlays.length, 0);
});

test("Clicking the magnifier again hides empty or filtered search without leaving a hidden query", async () => {
  const { inst, cx, render, click, key } = await mountProjectDetail();
  inst.status = "all";
  inst.project = "Core";
  inst.groupBy = "state";
  const field = () => findById(render(), "issue-search-field");
  const toggle = () => click("btn-search");
  toggle();
  const pending = field();
  assert.ok(pending);
  toggle();
  pending._onSizeChange({ width: 400, height: 27 }, cx);
  assert.equal(field(), null);
  assert.equal(inst.focusedInputs.has("search"), false);
  toggle();
  field()._onSizeChange({ width: 400, height: 27 }, cx);
  inst.searchInput.set_value("APP-101");
  inst.searchInput.emit("change", null, cx);
  assert.equal(findById(render(), "issue-p-3"), null);
  inst.searchInput.blur();
  key("/");
  assert.ok(field());
  assert.equal(inst.text, "APP-101");
  toggle();
  assert.equal(field(), null);
  assert.equal(inst.searchInput.value(), "");
  assert.equal(inst.text, "");
  assert.equal(inst.focusedInputs.has("search"), false);
  assert.ok(findById(render(), "issue-p-3"));
  assert.deepEqual([inst.project, inst.status, inst.groupBy], ["Core", "all", "state"]);
  assert.equal(activeHarness.closedOverlays.length, 0);
  toggle();
  assert.ok(field());
  assert.equal(inst.searchInput.value(), "");
});

test("Issues and Projects share toolbar actions and the sidebar switches workspaces", async () => {
  const { inst, cx, render, click, key } = await mountProjectDetail();
  const node = (id) => findById(render(), id);
  const toolbar = ["btn-new", "btn-board", "btn-refresh"];
  for (const [tab, mode, input] of [
    ["issues", "list", inst.searchInput],
    ["projects", "projects", inst.projectSearchInput],
  ]) {
    navigate(inst, cx, tab);
    assert.deepEqual(node("list-toolbar")._children.map((el) => el._id), ["nav-drawer-toggle", ...toolbar]);
    assert.ok(toolbar.every((id) => node(id)._layout.flex_none && node(id)._layout.size === 24));
    assert.equal(node("workspace-label")._layout.flex_shrink, 1);
    click("btn-new");
    assert.equal(inst.mode, "create");
    click("create-back");
    assert.equal(inst.mode, mode);
    key("n");
    assert.equal(inst.mode, "create");
    key("escape");
    assert.equal(inst.mode, mode);
    const overlays = activeHarness.openOverlays.length;
    click("btn-board");
    key("b");
    assert.deepEqual(activeHarness.openOverlays.slice(overlays).map(({ mod }) => mod), ["linear-board", "linear-board"]);
    assert.equal(inst.mode, mode);

    click("nav-drawer-toggle");
    assert.equal(node("nav-ws-work"), null);
    click("nav-workspace-toggle");
    assert.equal(node("nav-ws-personal")._children[0]._svg, "mods/linear/icons/check.svg");
    assert.deepEqual(collectText(node("nav-ws-work")), ["Work", "2"]);
    if (mode === "list") click("nav-ws-work");
    else {
      key("down");
      key("down");
      key("enter");
    }
    assert.deepEqual([inst.mode, inst.ws, inst.project], [mode, "work", "all"]);
    assert.equal(inst.navWorkspacePickerOpen, false);
    assert.equal(node("linear-nav-drawer"), null);
    key("w");
    key("up");
    key("enter");
    assert.deepEqual([inst.mode, inst.ws], [mode, "personal"]);

    if (mode === "list") key("/");
    input.focus();
    click("nav-drawer-toggle");
    assert.equal(inst.focusedInputs.size, 0);
    key("escape");
    assert.equal(node("linear-nav-drawer"), null);
    const generation = inst.generation;
    click("btn-refresh");
    assert.equal(inst.generation, generation + 1);
    await flushTasks(activeHarness);
  }
});

test("A milestone-scoped Issues chip opens Project Detail and clears both filters", async () => {
  const { inst, cx, render, click } = await mountProjectDetail(({ query }) => {
    if (query.includes("ProjectMilestones")) return milestoneResponse([{ id: "phase-1", name: "Phase 1" }]);
  });
  const node = (id) => findById(render(), id);
  inst.setListStatus("all", cx);
  inst.pickListProject("Core", "phase-1", cx, "pr-core");
  await flushTasks(activeHarness);
  assert.deepEqual(collectText(node("project-filter-btn")), ["Core › Phase 1"]);
  assert.equal(node("project-filter-btn")._tooltip, "Open project details");
  assert.ok(node("issue-p-1"));
  assert.equal(node("issue-p-3"), null);
  assert.deepEqual(collectText(node("status-all")), ["All", "1"]);

  click("project-filter-btn");
  assert.deepEqual([inst.mode, inst.detailProjectId], ["project-detail", "pr-core"]);
  click("proj-detail-back");
  assert.equal(inst.mode, "list");
  click("project-filter-clear");
  assert.deepEqual([inst.project, inst.milestone, inst.listProjectId], ["all", "all", null]);
  assert.equal(node("project-filter-btn"), null);
  assert.ok(node("issue-p-3"));

  inst.pickListProject("Unknown project", "all", cx, "unknown");
  assert.equal(node("project-filter-btn")._tooltip, "View projects");
  click("project-filter-btn");
  assert.equal(inst.mode, "projects");
  inst.pickListProject("__none__", "all", cx);
  assert.equal(node("project-filter-btn")._tooltip, "View projects");
  click("project-filter-btn");
  assert.equal(inst.mode, "projects");
});

test("the list ignores milestone responses from a previous project", async () => {
  const previous = Promise.withResolvers();
  const { inst, cx } = await mountProjectDetail(({ query, variables }) => {
    if (!query.includes("ProjectMilestones")) return;
    if (variables.id === "pr-core") return previous.promise;
    return milestoneResponse([{ id: "current", name: "Current phase" }]);
  });
  inst.pickListProject("Core", "previous", cx, "pr-core");
  inst.pickListProject("Empty Personal", "current", cx, "pr-empty-pers");
  previous.resolve(milestoneResponse([{ id: "previous", name: "Previous phase" }]));
  await flushTasks(activeHarness);
  assert.equal(inst.projectMilestones.has("personal:pr-core"), false);
  assert.equal(inst.projectMilestones.get("personal:pr-empty-pers").milestones[0].id, "current");
  assert.equal(inst.milestone, "current");
});

test("milestone filters round-trip through preferences and synchronize between list instances", async () => {
  const view = await mountProjectDetail(({ query }) => query.includes("ProjectMilestones") &&
    milestoneResponse([{ id: "phase-1", name: "Phase 1" }]));
  const { inst, cx } = view;
  const { inst: peer } = mountView(Linear);
  await flushTasks(activeHarness);
  inst.pickListProject("Core", "phase-1", cx);
  await flushTasks(activeHarness);
  const prefs = JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY));
  assert.deepEqual([prefs.project, prefs.milestone], ["Core", "phase-1"]);
  assert.deepEqual([peer.project, peer.milestone], ["Core", "phase-1"]);
  await flushTasks(activeHarness);

  inst.close();
  peer.close();
  const { inst: restored, cx: restoredCx } = mountView(Linear);
  await flushTasks(activeHarness);
  assert.deepEqual([restored.project, restored.milestone], ["Core", "phase-1"]);
  restored.selectWorkspace("work", restoredCx);
  assert.deepEqual([restored.project, restored.milestone], ["all", "all"]);

  const bus = globalThis[BUS_SYM];
  bus.ws = "personal";
  bus.project = "Core";
  delete bus.milestone;
  restored.busListener();
  assert.deepEqual([restored.project, restored.milestone], ["Core", "all"]);
});

test("a successful milestone fetch drops a missing saved filter without opening the pane", async () => {
  activeHarness.localStorageMock.setItem(PREFS_KEY, JSON.stringify({ project: "Core", milestone: "deleted" }));
  const { inst, render } = await mountProjectDetail(({ query }) => query.includes("ProjectMilestones") && milestoneResponse([]));
  assert.deepEqual([inst.project, inst.milestone], ["Core", "all"]);
  assert.equal(JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY)).milestone, "all");
  assert.equal(globalThis[BUS_SYM].milestone, "all");
  assert.equal(findById(render(), "linear-nav-drawer"), null);
  assert.ok(findById(render(), "issue-p-1"));

  activeHarness.localStorageMock.setItem(PREFS_KEY, JSON.stringify({ project: "Empty Personal" }));
  inst.setProjectFilter("Core", "phase-1");
  inst.hydrateLocalState();
  assert.deepEqual([inst.project, inst.milestone], ["Empty Personal", "all"]);
});

test("200 Todos page correctly and only status filters get the new outlines", async () => {
  const fx = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({ test_personal_key: fx.personal, test_work_key: fx.work });
  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);
  const seed = inst.issues[0];
  inst.issues = Array.from({ length: 200 }, (_, i) => ({
    ...seed, id: "load-" + i, identifier: "LOAD-" + i, state: "Todo",
    stateType: "unstarted", doneStateId: "done", closed: false,
  }));
  inst.status = "todo";
  const original = inst.renderRow;
  const calls = [];
  let lastPalette;
  inst.renderRow = function (issue, selected, match, p, ...rest) {
    if (p !== lastPalette) {
      lastPalette = p;
      const ink = p.ink;
      p.ink = (...args) => {
        if (args[2] === 1.75) calls.push(args[1]);
        return ink(...args);
      };
    }
    return original.call(this, issue, selected, match, p, ...rest);
  };
  for (const border of [DEFAULT_THEME.background, "#cccccc"]) {
    activeHarness.theme = { ...DEFAULT_THEME, border };
    calls.length = 0;
    const tree = inst.render(cx);
    assert.equal(findAll(tree, el => el._id?.startsWith("issue-load-")).length, 20);
    assert.equal(findAll(tree, el => el._id?.startsWith("agent-load-")).length, 1);
    assert.notEqual(findById(tree, "btn-new")._outlined, true);
    assert.notEqual(findAll(tree, el => el._id?.startsWith("agent-load-"))[0]._outlined, true);
    for (const id of ["all", "due", "todo", "doing", "backlog"]) {
      const tab = findById(tree, "status-" + id);
      assert.ok(tab._outlined === true && tab._borderColor && tab._hoverStyle?._bg, id);
      assert.ok(contrast(tab._borderColor, tab._bg ?? activeHarness.theme.background) >= 1.7, id);
      if (border === "#cccccc") assert.equal(tab._borderColor, border);
    }
    assert.ok(calls.length > 0 && calls.length <= 5, String(calls.length));
    assert.equal(calls.length, new Set(calls).size);
  }
  const rows = tree => findAll(tree, el => el._id?.startsWith("issue-load-")).map(el => el._id);
  clickNode(inst.render(cx), "list-pager-next", cx);
  assert.equal(inst.selectedIdx, 20);
  clickNode(inst.render(cx), "list-pager-prev", cx);
  assert.equal(inst.selectedIdx, 0);
  const all = new Set();
  for (let offset = 0; offset < 200; offset += 20) {
    inst.selectedIdx = offset;
    const page = rows(inst.render(cx));
    assert.equal(page.length, 20);
    for (const id of page) all.add(id);
  }
  assert.equal(all.size, 200);
  inst.selectedIdx = 19;
  const first = rows(inst.render(cx));
  inst.render(cx)._onKeyDown({ keystroke: "j" }, cx);
  assert.equal(inst.selectedIdx, 20);
  assert.ok(rows(inst.render(cx)).every(id => !first.includes(id)));
  inst.render(cx)._onKeyDown({ keystroke: "k" }, cx);
  assert.equal(inst.selectedIdx, 19);
  assert.deepEqual(rows(inst.render(cx)), first);
  const last = [...all].at(-1);
  inst.text = last.replace("issue-load-", "LOAD-");
  assert.ok(rows(inst.render(cx)).includes(last));
});

test("Linear renders row actions on selection or hover and keeps hover ownership across row transitions", async () => {
  const fx = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);
  inst.status = "all";
  let tree = inst.render(cx);
  const rows = findAll(tree, (el) => el._id?.startsWith("issue-"));
  assert.equal(rows.length, 3);
  const [first, second, third] = rows;
  const actionId = (row) => row._id.replace(/^issue-/, "agent-");
  assert.ok(findById(tree, actionId(first)));
  assert.equal(findById(tree, actionId(second)), null);
  const issue = inst.issues.find((item) => second._id === `issue-${item.id}`);
  assert.equal(findById(second, `st-ico-${issue.id}`)._tooltip, issue.state);
  assert.equal(second._children.length, 2);
  const beforeHover = cx.notifyCount;
  second._onHover(true, cx);
  second._onHover(true, cx);
  assert.equal(cx.notifyCount, beforeHover + 1);
  tree = inst.render(cx);
  assert.ok(findById(tree, actionId(second)));
  third._onHover(true, cx);
  second._onHover(false, cx);
  tree = inst.render(cx);
  assert.ok(findById(tree, actionId(third)));
  assert.equal(findById(tree, actionId(second)), null);
  third._onHover(false, cx);
  assert.equal(findById(inst.render(cx), actionId(third)), null);
});

test("LinearBoard (live-backed) syncs two-way with Linear bus across repeated switches and clears expanded card / column scrolls", async () => {
  const fx = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });

  const { inst: linear, cx: lcx } = mountView(Linear);
  await flushTasks(activeHarness);

  const { inst: board, cx: bcx } = mountView(LinearBoard, { overlay: "board-1" });
  assert.equal(board.ws, "personal");

  let bTree = board.render(bcx);
  assert.ok(findById(bTree, "bcard-p-1"));
  assert.equal(findById(bTree, "bcard-c-1"), null);
  assert.match(collectText(findById(bTree, "bproj-all")).join(""), /All \(3\)/);
  assert.ok(findById(bTree, "bproj-personal-0"), "Board project chips must use workspace-qualified IDs");

  // Expand a card on personal, then switch board to work
  board.expandedIssueId = "p-1";
  clickNode(bTree, "bws-work", bcx);

  // Two-way sync: Linear.ws, bus.ws, and PREFS_KEY all update to "work"
  assert.equal(board.ws, "work");
  assert.equal(linear.ws, "work");
  assert.equal(globalThis[BUS_SYM].ws, "work");
  assert.equal(JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY)).ws, "work");
  assert.equal(board.expandedIssueId, null);
  for (const colScroll of Object.values(board.colScrolls)) {
    assert.ok(colScroll.scrollToItemCalls.includes(0));
  }

  bTree = board.render(bcx);
  assert.ok(findById(bTree, "bcard-c-1"));
  assert.equal(findById(bTree, "bcard-p-1"), null);
  assert.match(collectText(findById(bTree, "bproj-all")).join(""), /All \(2\)/);
  assert.ok(findById(bTree, "bproj-work-0"));
  assert.doesNotMatch(collectText(bTree).join(" | "), /Core/);

  // Switch from Linear panel back to personal -> LinearBoard follows via bus listener
  board.expandedIssueId = "c-1";
  linear.selectWorkspace("personal", lcx);
  assert.equal(board.ws, "personal");
  assert.equal(board.expandedIssueId, null);

  bTree = board.render(bcx);
  assert.ok(findById(bTree, "bcard-p-1"));
  assert.equal(findById(bTree, "bcard-c-1"), null);

  // Repeat switch back to work from board
  clickNode(bTree, "bws-work", bcx);
  assert.equal(linear.ws, "work");
  assert.equal(board.ws, "work");
});

test("LinearBoard (standalone) reads/persists PREFS_KEY, fetches teams/projects/secondary repoChoices/org fallback, isolates This space, and prunes removed workspaces", async () => {
  const fx = makeWorkspaceFixtures();
  // No explicit label on work so organization.name ("Acme Org") should be used; array repos includes secondary repoChoice
  const cfgObj = {
    repos: {
      APP: ["C:/Users/demo/code/personal-app", "C:/Users/demo/code/con-secondary"],
      ACME: "C:/Users/demo/code/acme-app",
    },
    projects: {
      Core: "C:/Users/demo/code/core",
      "Acme Roadmap": "C:/Users/demo/code/acme-roadmap",
    },
    workspaces: {
      personal: { label: "Personal", apiKey: "test_personal_key" },
      work: { apiKey: "test_work_key" },
    },
  };
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", JSON.stringify(cfgObj));
  activeHarness.localStorageMock.setItem(
    PREFS_KEY,
    JSON.stringify({ ws: "work", status: "due", groupBy: "project", repoScope: "all" }),
  );
  activeHarness.spaces = [{ id: "sp-con", name: "personal-app", folder: "C:/Users/demo/code/personal-app", active: true, tabs: [] }];
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });

  const { inst: board, cx } = mountView(LinearBoard, { overlay: "board-standalone" });
  assert.equal(board.ws, "work", "Standalone LinearBoard must hydrate ws from PREFS_KEY");
  await flushTasks(activeHarness);

  // Secondary repos array path included in standaloneConfig.repoChoices
  assert.ok(board.standaloneConfig.repoChoices.includes("C:/Users/demo/code/con-secondary"));
  // Organization name fallback used when spec.label is omitted
  assert.equal(board.standaloneMetas.work.label, "Acme Org");
  // Teams with 0 open issues (OPS) and active projects (Acme Roadmap) populated; completed projects filtered out
  assert.ok(board.standaloneMetas.work.teams.some((t) => t.key === "OPS"));
  assert.deepEqual(
    board.standaloneMetas.work.projects.map((p) => p.name),
    ["Acme Roadmap"],
  );

  let bTree = board.render(cx);
  // Personal APP repo must NOT trigger "This space" while viewing work
  assert.equal(findById(bTree, "bscope"), null);
  assert.ok(findById(bTree, "bcard-c-1"));
  assert.equal(findById(bTree, "bcard-p-1"), null);

  // Click personal chip -> updates PREFS_KEY.ws non-destructively (keeps status/groupBy)
  clickNode(bTree, "bws-personal", cx);
  assert.equal(board.ws, "personal");
  const savedPrefs = JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY));
  assert.equal(savedPrefs.ws, "personal");
  assert.equal(savedPrefs.status, "due");
  assert.equal(savedPrefs.groupBy, "project");

  bTree = board.render(cx);
  assert.ok(findById(bTree, "bscope"), "This space matches APP on personal");
  assert.ok(findById(bTree, "bcard-p-1"));
  assert.equal(findById(bTree, "bcard-c-1"), null);

  // Switch back to work, then remove work from linear.json and re-fetch -> falls back to personal and prunes work
  clickNode(bTree, "bws-work", cx);
  assert.equal(board.ws, "work");
  activeHarness.files.set(
    "C:/Users/demo/.config/herdr-app/linear.json",
    defaultConfigJson({ personal: { label: "Personal", apiKey: "test_personal_key" } }),
  );
  board.project = "Acme Roadmap";
  board.expandedIssueId = "c-1";
  board.fetchStandalone(cx);
  await flushTasks(activeHarness);

  assert.equal(board.ws, "personal");
  assert.equal(board.project, "all");
  assert.equal(board.colLimit, 100);
  assert.equal(board.expandedIssueId, null);
  assert.equal(board.standaloneMetas.work, undefined);
  assert.equal(board.standaloneIssues.some((i) => i.ws === "work"), false);
  assert.equal(JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY)).ws, "personal");
});

test("Second Linear instance mount seeds from live bus.owner without clobbering bus, syncs via busListener & syncPeersFromRefresh, and overlay close keeps bus.ws", async () => {
  const fx = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });

  // 1. Mount docked Linear instance and switch to work
  const { inst: docked, cx: dcx } = mountView(Linear, { bare: true });
  await flushTasks(activeHarness);
  docked.selectWorkspace("work", dcx);
  assert.equal(globalThis[BUS_SYM].ws, "work");

  // Delay overlay's refresh so we observe immediate mount state before async fetch settles
  let releaseOverlayFetch;
  const origResp = activeHarness.fetchHandler;
  activeHarness.fetchHandler = async (url, opts) => {
    await new Promise((r) => {
      releaseOverlayFetch = r;
    });
    return origResp(url, opts);
  };

  // 2. Mount overlay Linear instance while docked is alive
  const { inst: overlay, cx: ocx } = mountView(Linear, { overlay: "linear-ov" });
  const bus = globalThis[BUS_SYM];
  assert.deepEqual(bus.workspaceIds, ["personal", "work"], "Overlay mount must not clobber bus.workspaceIds");
  assert.equal(bus.config.repos.APP, "C:/Users/demo/code/personal-app", "Overlay mount must not clobber bus.config");
  assert.equal(bus.issues.length, 5, "Overlay mount must not clobber bus.issues");
  assert.equal(bus.ws, "work", "Overlay mount must preserve bus.ws");
  assert.equal(overlay.ws, "work", "Overlay seeds ws from live bus.owner");

  // Allow overlay fetch to finish
  activeHarness.fetchHandler = origResp;
  releaseOverlayFetch?.();
  await flushTasks(activeHarness);

  // 3. Docked switches to personal -> overlay adopts via busListener & resets ephemeral state
  overlay.project = "Acme Roadmap";
  overlay.selectedIdx = 4;
  overlay.listPicker = "workspace";
  docked.selectWorkspace("personal", dcx);
  assert.equal(overlay.ws, "personal");
  assert.equal(overlay.project, "all");
  assert.equal(overlay.selectedIdx, 0);
  assert.equal(overlay.listPicker, null);

  // 4. Switch overlay to work, then close overlay -> bus.ws stays "work"
  overlay.selectWorkspace("work", ocx);
  assert.equal(docked.ws, "work");
  assert.equal(globalThis[BUS_SYM].ws, "work");
  overlay.close();
  assert.equal(globalThis[BUS_SYM].ws, "work", "Closing overlay must not revert bus.ws");

  // 5. syncPeersFromRefresh: mount peer on work with work detail open, remove work from linear.json, refresh docked
  const { inst: peer2 } = mountView(Linear, { overlay: "linear-ov-2" });
  await flushTasks(activeHarness);
  const ceIssue = docked.issues.find((i) => i.ws === "work");
  peer2.selectWorkspace("work", makeCx(activeHarness));
  peer2.openDetail(ceIssue, makeCx(activeHarness));
  await flushTasks(activeHarness);
  assert.equal(peer2.mode, "detail");

  activeHarness.files.set(
    "C:/Users/demo/.config/herdr-app/linear.json",
    defaultConfigJson({ personal: { label: "Personal", apiKey: "test_personal_key" } }),
  );
  docked.refresh(dcx);
  await flushTasks(activeHarness);

  assert.equal(peer2.ws, "personal");
  assert.equal(peer2.project, "all");
  assert.equal(peer2.selectedIdx, 0);
  assert.equal(peer2.mode, "list");
  assert.equal(peer2.detailIssueId, null);
});

test("bus.actions.setWorkspace exits mismatched detail cleanly (ignoring stale in-flight fetchIssueDetail), and inspectIssue / submitNewIssue sync Linear.ws", async () => {
  const fx = makeWorkspaceFixtures();
  let resolveStaleDetail;
  let blockP1Detail = true;
  let signalDetailStarted;
  const detailStarted = new Promise((r) => {
    signalDetailStarted = r;
  });
  const baseResponder = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = async (url, opts) => {
    const body = JSON.parse(opts?.body ?? "{}");
    if (blockP1Detail && body.query?.includes("IssueDetail") && body.variables?.id === "p-1") {
      blockP1Detail = false;
      return new Promise((resolve) => {
        resolveStaleDetail = () =>
          resolve({ ok: false, status: 500, text: async () => '{"errors":[{"message":"Stale detail boom"}]}' });
        signalDetailStarted();
      });
    }
    return baseResponder(url, opts);
  };

  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);

  const pIssue = inst.issues.find((i) => i.id === "p-1");
  const ceIssue = inst.issues.find((i) => i.id === "c-1");

  // Open personal issue in detail while detail fetch is in-flight
  inst.openDetail(pIssue, cx);
  await detailStarted;
  assert.equal(inst.mode, "detail");
  assert.equal(inst.detailIssueId, "p-1");
  assert.equal(inst.detailLoading, true);

  // Switch workspace to work via bus action -> exits mismatched detail cleanly
  globalThis[BUS_SYM].actions.setWorkspace("work");
  assert.equal(inst.ws, "work");
  assert.equal(inst.mode, "list");
  assert.equal(inst.detailIssueId, null);
  assert.equal(inst.lastDetailIssue, null);
  assert.equal(inst.detailLoading, false);
  assert.equal(inst.error, null);

  // Stale detail fetch now rejects; must NOT resurrect detail or set this.error
  resolveStaleDetail();
  await flushTasks(activeHarness);
  assert.equal(inst.mode, "list");
  assert.equal(inst.detailIssueId, null);
  assert.equal(inst.error, null);

  // inspectIssue on a personal issue while Linear is on work -> switches Linear.ws to personal
  globalThis[BUS_SYM].actions.inspectIssue(pIssue);
  await flushTasks(activeHarness);
  assert.equal(inst.mode, "detail");
  assert.equal(inst.ws, "personal");
  assert.equal(globalThis[BUS_SYM].ws, "personal");
  assert.equal(JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY)).ws, "personal");

  // Clicking detail-back returns to personal list
  let tree = inst.render(cx);
  clickNode(tree, "detail-back", cx);
  assert.equal(inst.mode, "list");
  assert.equal(inst.ws, "personal");

  // submitNewIssue creating a work issue while Linear.ws is personal -> post-create detail syncs Linear.ws to work
  activeHarness.fetchHandler = async (url, opts) => {
    const body = JSON.parse(opts?.body ?? "{}");
    if (body.query?.includes("CreateIssue")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              issueCreate: {
                success: true,
                issue: {
                  id: "c-new-1",
                  identifier: "ACME-999",
                  title: body.variables.input.title,
                  url: "https://linear.app/work/issue/ACME-999",
                  state: { id: "st-work-todo", name: "Todo", type: "unstarted", color: "#999999" },
                  team: { id: "t-acme", key: "ACME", name: "ACME" },
                  project: null,
                },
              },
            },
          }),
      };
    }
    return baseResponder(url, opts);
  };

  inst.openCreateForm(cx);
  tree = inst.render(cx);
  clickNode(tree, "cws-work", cx);
  inst.newTitleInput.set_value("Created in ACME");
  inst.submitNewIssue(cx);
  await flushTasks(activeHarness);

  assert.equal(inst.mode, "detail");
  assert.equal(inst.detailIssueId, "c-new-1");
  assert.equal(inst.ws, "work");
  assert.equal(globalThis[BUS_SYM].ws, "work");
  assert.equal(JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY)).ws, "work");

  // Inspecting ceIssue while on personal also switches cleanly
  inst.selectWorkspace("personal", cx);
  globalThis[BUS_SYM].actions.inspectIssue(ceIssue);
  await flushTasks(activeHarness);
  assert.equal(inst.ws, "work");
});

test("Per-workspace error isolation: partial and all-workspace failures stay scoped to affected workspace in Linear and LinearBoard", async () => {
  const fx = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });

  // 1. Seed cache via healthy initial fetch
  const { inst: linear, cx: lcx } = mountView(Linear);
  await flushTasks(activeHarness);
  const { inst: board, cx: bcx } = mountView(LinearBoard);

  // 2. Partial failure: personal healthy, work returns 401
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: { errorStatus: 401, errorMessage: "Invalid ACME key" },
  });
  linear.refresh(lcx);
  await flushTasks(activeHarness);

  // On healthy personal: no global error, emptyText on 0 search hits shows filter message (NOT ACME error)
  linear.selectWorkspace("personal", lcx);
  linear.text = "zzz_no_match_zzz";
  let lTree = linear.render(lcx);
  let lText = collectText(lTree).join(" | ");
  assert.equal(linear.error, null);
  assert.match(lText, /No issues match this filter/);
  assert.doesNotMatch(lText, /Invalid/);

  let bTree = board.render(bcx);
  assert.doesNotMatch(collectText(bTree).join(" | "), /Invalid/);

  // Switch to failed work: cached issues exist (wsIssueCount > 0), yet work error banner MUST surface!
  linear.text = "";
  linear.selectWorkspace("work", lcx);
  lTree = linear.render(lcx);
  lText = collectText(lTree).join(" | ");
  assert.match(lText, /Invalid/);
  assert.ok(findById(lTree, "issue-c-1"), "Cached fallback issues remain visible alongside workspace error banner");

  bTree = board.render(bcx);
  assert.match(collectText(bTree).join(" | "), /Invalid/);

  // 3. All-workspaces failure: personal=401, work=500 -> errors stay per-workspace, NOT thrown into global error
  board.close();
  linear.close();
  delete globalThis[BUS_SYM];

  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: { errorStatus: 401, errorMessage: "Bad personal key" },
    test_work_key: { errorStatus: 500, errorMessage: "ACME server down" },
  });

  const { inst: linearAllFail, cx: l2cx } = mountView(Linear);
  await flushTasks(activeHarness);
  assert.equal(linearAllFail.error, null, "All-workspace failure must not set global this.error");
  linearAllFail.selectWorkspace("personal", l2cx);
  let tPers = collectText(linearAllFail.render(l2cx)).join(" | ");
  assert.match(tPers, /Invalid.*Linear API key/);
  assert.doesNotMatch(tPers, /ACME server down|500/);

  linearAllFail.selectWorkspace("work", l2cx);
  let tCe = collectText(linearAllFail.render(l2cx)).join(" | ");
  assert.match(tCe, /ACME server down/);
  assert.doesNotMatch(tCe, /Invalid.*Linear API key/);

  linearAllFail.close();
  delete globalThis[BUS_SYM];

  // Standalone LinearBoard all-workspace failure isolation
  const { inst: boardAllFail, cx: b2cx } = mountView(LinearBoard);
  await flushTasks(activeHarness);
  assert.equal(boardAllFail.standaloneError, null);
  clickNode(boardAllFail.render(b2cx), "bws-personal", b2cx);
  let btPers = collectText(boardAllFail.render(b2cx)).join(" | ");
  assert.match(btPers, /Invalid Linear API key/);
  assert.doesNotMatch(btPers, /ACME server down|500/);

  clickNode(boardAllFail.render(b2cx), "bws-work", b2cx);
  let btCe = collectText(boardAllFail.render(b2cx)).join(" | ");
  assert.match(btCe, /ACME server down|500/);
  assert.doesNotMatch(btCe, /Invalid Linear API key/);
});

test("submitNewIssue captures targetWs synchronously before async createLinearIssue and cws-* switch resets picker/error & re-applies scopeForFolder", async () => {
  const fx = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.spaces = [
    { id: "sp-lead", name: "acme-roadmap", folder: "C:/Users/demo/code/acme-roadmap", active: true, tabs: [] },
  ];

  let resolveCreate;
  let signalCreateStarted;
  const createStarted = new Promise((r) => {
    signalCreateStarted = r;
  });
  let capturedCreateAuth = null;
  const baseResponder = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  activeHarness.fetchHandler = async (url, opts) => {
    const body = JSON.parse(opts?.body ?? "{}");
    if (body.query?.includes("CreateIssue")) {
      capturedCreateAuth = opts.headers.Authorization;
      return new Promise((resolve) => {
        resolveCreate = () =>
          resolve({
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                data: {
                  issueCreate: {
                    success: true,
                    issue: {
                      id: "p-race-1",
                      identifier: "APP-777",
                      title: body.variables.input.title,
                      url: "https://linear.app/personal/issue/APP-777",
                      state: { id: "st-p-todo", name: "Todo", type: "unstarted", color: "#999999" },
                      team: { id: "t-app", key: "APP", name: "App" },
                      project: null,
                    },
                  },
                },
              }),
          });
        signalCreateStarted();
      });
    }
    return baseResponder(url, opts);
  };

  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);

  // Open create form on personal, set stale picker & error, then click cws-work
  inst.openCreateForm(cx);
  inst.createPicker = "priority";
  inst.error = "Stale create error";
  let tree = inst.render(cx);
  clickNode(tree, "cws-work", cx);

  assert.equal(inst.createWs, "work");
  assert.equal(inst.createPicker, null);
  assert.equal(inst.error, null);
  assert.equal(inst.createProjectId, "pr-lead", "cws-* click re-applies scopeForFolder for Acme Roadmap");

  // Switch back to personal and submit while changing createWs to work mid-flight
  tree = inst.render(cx);
  clickNode(tree, "cws-personal", cx);
  assert.equal(inst.createWs, "personal");
  assert.equal(inst.createProjectId, null, "Acme Roadmap must not leak into personal create form");

  inst.newTitleInput.set_value("Race safe issue");
  inst.submitNewIssue(cx);
  await createStarted;

  // Mutate createWs mid-flight before GraphQL CreateIssue resolves
  inst.createWs = "work";
  resolveCreate();
  await flushTasks(activeHarness);

  assert.equal(capturedCreateAuth, "test_personal_key");
  const created = inst.issues.find((i) => i.id === "p-race-1");
  assert.ok(created);
  assert.equal(created.ws, "personal", "Created issue must keep captured targetWs ('personal'), not mid-flight 'work'");
  assert.equal(inst.ws, "personal");
});

test("effectiveProject resets when switching to empty/different workspace or '__none__' with 0 ungrouped issues", async () => {
  const fx = makeWorkspaceFixtures();
  // Make work have 0 issues in second check, and in first check all work issues have a project (ungroupedCount === 0)
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });

  const { inst: linear, cx: lcx } = mountView(Linear);
  await flushTasks(activeHarness);
  const { inst: board, cx: bcx } = mountView(LinearBoard);

  // 1. Set project = "__none__" on personal (which has ungrouped APP-102) -> valid on personal
  linear.project = "__none__";
  let lTree = linear.render(lcx);
  assert.match(collectText(findById(lTree, "project-filter-btn")).join(""), /No project/);

  // Switch to work (all work issues belong to Acme Roadmap -> ungroupedCount === 0)
  // Even if project is manually set to "__none__" after switching, effectiveProject must reset to "all"
  linear.selectWorkspace("work", lcx);
  linear.project = "__none__";
  lTree = linear.render(lcx);
  assert.equal(
    findById(lTree, "project-filter-btn"), null,
    "effectiveProject must reset '__none__' when active workspace has 0 ungrouped issues",
  );

  // 2. Linear switching to a workspace with 0 issues (while loaded) still resets stale effectiveProject
  linear.issues = linear.issues.filter((i) => i.ws !== "work");
  linear.metas.work = { ...linear.metas.work, projects: [] };
  linear.publishBus({ claim: true });
  linear.project = "Core";
  lTree = linear.render(lcx);
  assert.equal(
    findById(lTree, "project-filter-btn"), null,
    "effectiveProject must reset even when active workspace has 0 issues",
  );

  // 3. On LinearBoard: stale project on work (with ungrouped work issue -> projectCounts empty) resets to "all"
  linear.issues = [
    ...linear.issues,
    {
      id: "c-ungrouped",
      ws: "work",
      identifier: "ACME-300",
      title: "Ungrouped ACME task",
      url: "https://linear.app/work/issue/ACME-300",
      priority: 2,
      dueDate: null,
      updatedAt: "2026-12-08T11:00:00Z",
      stateId: "st-work-todo",
      state: "Todo",
      stateType: "unstarted",
      teamId: "t-acme",
      team: "ACME",
      project: null,
    },
  ];
  linear.publishBus({ claim: true });

  clickNode(board.render(bcx), "bws-personal", bcx);
  board.project = "Core";
  board.render(bcx);

  clickNode(board.render(bcx), "bws-work", bcx);
  assert.equal(board.project, "all");
  board.project = "Core";
  const bTree = board.render(bcx);
  assert.ok(findById(bTree, "bcard-c-ungrouped"), "Stale project from previous workspace must not hide work issues");
  assert.equal(findById(bTree, "breset-todo"), null, "Stale project must not leave Reset filters active");
});

test("NO_KEY refresh clears cached metas, issues, localOverrides, and CACHE_KEY on both owner and peer Linear instances", async () => {
  const fx = makeWorkspaceFixtures();
  // Seed localStorage cache with personal + work data before mount
  activeHarness.localStorageMock.setItem(
    CACHE_KEY,
    JSON.stringify({
      v: 1,
      savedAt: Date.now(),
      metas: {
        personal: { ws: "personal", label: "Personal", teams: [{ id: "t-app", key: "APP", name: "App", states: [] }], projects: [] },
        work: { ws: "work", label: "Work", teams: [{ id: "t-acme", key: "ACME", name: "ACME", states: [] }], projects: [] },
      },
      issues: [
        { id: "cached-p1", ws: "personal", identifier: "APP-1", title: "Cached P", state: "Todo", stateType: "unstarted", team: "APP" },
        { id: "cached-c1", ws: "work", identifier: "ACME-1", title: "Cached C", state: "Todo", stateType: "unstarted", team: "ACME" },
      ],
    }),
  );
  // Empty credentials (no linear.json keys, no env key)
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", JSON.stringify({ workspaces: {} }));
  // Pause initial refresh so we can mount peer and confirm cache hydrated first
  let releaseRead;
  const origRead = activeHarness.readTextFile;
  activeHarness.readTextFile = async (p) => {
    await new Promise((r) => {
      releaseRead = r;
    });
    return origRead(p);
  };

  const { inst: owner, cx: ocx } = mountView(Linear, { bare: true });
  assert.equal(owner.issues.length, 2);
  assert.ok(owner.metas.work);
  owner.localOverrides.set("cached-p1", { seq: 1, until: Date.now() + 10_000, closed: false });

  const { inst: peer } = mountView(Linear, { overlay: "ov-nokey" });
  assert.equal(peer.issues.length, 2);

  activeHarness.readTextFile = origRead;
  releaseRead?.();
  await flushTasks(activeHarness);

  // Trigger clean NO_KEY refresh from owner
  owner.refresh(ocx);
  await flushTasks(activeHarness);

  assert.deepEqual(owner.metas, {});
  assert.deepEqual(owner.issues, []);
  assert.equal(owner.localOverrides.size, 0);
  assert.deepEqual(owner.activeWorkspaceIds(), []);
  assert.match(owner.error ?? "", /No Linear API key/);

  assert.deepEqual(peer.metas, {});
  assert.deepEqual(peer.issues, []);
  assert.deepEqual(peer.activeWorkspaceIds(), []);
  assert.match(peer.error ?? "", /No Linear API key/);

  const persistedCache = JSON.parse(activeHarness.localStorageMock.getItem(CACHE_KEY));
  assert.deepEqual(persistedCache.metas, {});
  assert.deepEqual(persistedCache.issues, []);
  // Keep fx referenced cleanly
  assert.ok(fx.personal);
});

test("In-flight mutateIssue / completeIssue failure on personal does not pollute healthy work after switching", async () => {
  const fx = makeWorkspaceFixtures();
  let rejectPersonalMut;
  let signalMutStarted;
  const mutStarted = new Promise((r) => {
    signalMutStarted = r;
  });
  const baseResponder = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = async (url, opts) => {
    const body = JSON.parse(opts?.body ?? "{}");
    if (body.query?.includes("UpdateIssue") && opts.headers.Authorization === "test_personal_key") {
      return new Promise((resolve) => {
        rejectPersonalMut = () =>
          resolve({ ok: false, status: 500, text: async () => '{"errors":[{"message":"Personal mut boom"}]}' });
        signalMutStarted();
      });
    }
    return baseResponder(url, opts);
  };

  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);

  const pIssue = inst.issues.find((i) => i.id === "p-1");
  inst.mutateIssue(pIssue, { priority: 1 }, "Priority updated", cx);
  await mutStarted;

  // Switch to healthy work before personal mutation settles
  inst.selectWorkspace("work", cx);
  assert.equal(inst.ws, "work");

  rejectPersonalMut();
  await flushTasks(activeHarness);

  assert.equal(inst.error, null, "Healthy work must not receive personal's in-flight mutation error in this.error");
  assert.match(inst.errorsByWs.personal ?? "", /Personal mut boom/);
  assert.equal(inst.errorsByWs.work, undefined);
  const ceTree = inst.render(cx);
  assert.doesNotMatch(collectText(ceTree).join(" | "), /Personal mut boom/);

  // Switching back to personal surfaces the routed personal error
  inst.selectWorkspace("personal", cx);
  const pTree = inst.render(cx);
  assert.match(collectText(pTree).join(" | "), /Personal mut boom/);
});

test("Standalone LinearBoard advanceIssue error on personal stays isolated from work on chip switch", async () => {
  const fx = makeWorkspaceFixtures();
  let rejectBoardMut;
  let signalBoardMutStarted;
  const boardMutStarted = new Promise((r) => {
    signalBoardMutStarted = r;
  });
  const baseResponder = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = async (url, opts) => {
    const body = JSON.parse(opts?.body ?? "{}");
    if (body.query?.includes("BoardUpdateIssue") && opts.headers.Authorization === "test_personal_key") {
      return new Promise((resolve) => {
        rejectBoardMut = () =>
          resolve({ ok: false, status: 500, text: async () => '{"errors":[{"message":"Board personal mut 500"}]}' });
        signalBoardMutStarted();
      });
    }
    return baseResponder(url, opts);
  };

  const { inst: board, cx } = mountView(LinearBoard);
  await flushTasks(activeHarness);
  assert.equal(board.ws, "personal");

  const pCard = board.standaloneIssues.find((i) => i.id === "p-1");
  const nextState = board.nextStateFor(pCard, board.standaloneMetas);
  board.advanceIssue(pCard, nextState, cx);
  await boardMutStarted;

  // Switch board to work while personal advanceIssue is still in-flight
  clickNode(board.render(cx), "bws-work", cx);
  assert.equal(board.ws, "work");

  rejectBoardMut();
  await flushTasks(activeHarness);

  assert.equal(board.standaloneError, null);
  assert.match(board.standaloneErrorsByWs.personal ?? "", /Linear HTTP 500/);
  assert.equal(board.standaloneErrorsByWs.work, undefined);
  const ceTree = board.render(cx);
  assert.doesNotMatch(collectText(ceTree).join(" | "), /Linear HTTP 500/);

  // Also verify switching away clears an already-surfaced personal standaloneError
  clickNode(ceTree, "bws-personal", cx);
  assert.match(collectText(board.render(cx)).join(" | "), /Linear HTTP 500/);
  clickNode(board.render(cx), "bws-work", cx);
  assert.equal(board.standaloneError, null);
  assert.doesNotMatch(collectText(board.render(cx)).join(" | "), /Linear HTTP 500/);
});

test("LinearBoard live-backed -> standalone transition preserves failed work while fetchStandalone is in-flight", async () => {
  const fx = makeWorkspaceFixtures();
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: { errorStatus: 401, errorMessage: "Invalid ACME key" },
  });

  const { inst: linear } = mountView(Linear);
  await flushTasks(activeHarness);
  assert.equal(linear.issues.some((i) => i.ws === "work"), false);
  assert.equal(linear.metas.work, undefined);
  assert.match(linear.errorsByWs.work ?? "", /Invalid/);

  const { inst: board, cx: bcx } = mountView(LinearBoard);
  clickNode(board.render(bcx), "bws-work", bcx);
  assert.equal(board.ws, "work");

  // Delay standalone fetch so we inspect render immediately after Linear closes while fetchStandalone is still in-flight
  let releaseStandalone;
  const origResp = activeHarness.fetchHandler;
  activeHarness.fetchHandler = async (url, opts) => {
    await new Promise((r) => {
      releaseStandalone = r;
    });
    return origResp(url, opts);
  };

  linear.close();
  assert.equal(board.ws, "work");
  const transitionTree = board.render(bcx);
  const transitionText = collectText(transitionTree).join(" | ");
  assert.match(transitionText, /Invalid/);
  assert.equal(findById(transitionTree, "bcard-p-1"), null, "Must stay on failed 'work' instead of flipping to 'personal'");

  activeHarness.fetchHandler = origResp;
  releaseStandalone?.();
  await flushTasks(activeHarness);
});

test("bus.actions.setWorkspace preserves createWs while submitNewIssue is in-flight", async () => {
  const fx = makeWorkspaceFixtures();
  let resolveCreate;
  let signalCreateStarted;
  const createStarted = new Promise((r) => {
    signalCreateStarted = r;
  });
  const baseResponder = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = async (url, opts) => {
    const body = JSON.parse(opts?.body ?? "{}");
    if (body.query?.includes("CreateIssue")) {
      return new Promise((resolve) => {
        resolveCreate = () =>
          resolve({
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                data: {
                  issueCreate: {
                    success: true,
                    issue: {
                      id: "work-inflight-1",
                      identifier: "ACME-888",
                      title: body.variables.input.title,
                      url: "https://linear.app/work/issue/ACME-888",
                      state: { id: "st-work-todo", name: "Todo", type: "unstarted", color: "#999999" },
                      team: { id: "t-acme", key: "ACME", name: "ACME" },
                      project: null,
                    },
                  },
                },
              }),
          });
        signalCreateStarted();
      });
    }
    return baseResponder(url, opts);
  };

  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);

  inst.openCreateForm(cx);
  const cTree = inst.render(cx);
  clickNode(cTree, "cws-work", cx);
  assert.equal(inst.createWs, "work");
  inst.newTitleInput.set_value("In-flight ACME issue");
  inst.submitNewIssue(cx);
  await createStarted;

  // Trigger bus.actions.setWorkspace("personal") while CreateIssue is still in-flight
  globalThis[BUS_SYM].actions.setWorkspace("personal");
  assert.equal(inst.createWs, "work", "createWs must remain 'work' while submitNewIssue is in-flight");

  resolveCreate();
  await flushTasks(activeHarness);
  assert.equal(inst.ws, "work");
  assert.equal(inst.detailIssueId, "work-inflight-1");
});

test("detail-back and Escape clear detail error and cancel late fetchIssueDetail failures", async () => {
  const fx = makeWorkspaceFixtures();
  let failDetailCount = 0;
  let rejectLateDetail;
  let signalLateStarted;
  let lateStarted = new Promise((r) => {
    signalLateStarted = r;
  });
  const baseResponder = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = async (url, opts) => {
    const body = JSON.parse(opts?.body ?? "{}");
    if (body.query?.includes("IssueDetail")) {
      failDetailCount++;
      if (failDetailCount === 1) {
        return { ok: false, status: 500, text: async () => '{"errors":[{"message":"Detail 500 error"}]}' };
      }
      return new Promise((resolve) => {
        rejectLateDetail = () =>
          resolve({ ok: false, status: 500, text: async () => '{"errors":[{"message":"Late detail 500"}]}' });
        signalLateStarted();
      });
    }
    return baseResponder(url, opts);
  };

  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);
  const pIssue = inst.issues.find((i) => i.id === "p-1");

  // 1. Open detail -> IssueDetail fails with 500 -> click detail-back -> list has this.error === null and no banner
  inst.openDetail(pIssue, cx);
  await flushTasks(activeHarness);
  assert.match(inst.error ?? "", /Detail 500 error/);

  let dTree = inst.render(cx);
  clickNode(dTree, "detail-back", cx);
  assert.equal(inst.mode, "list");
  assert.equal(inst.error, null);
  assert.doesNotMatch(collectText(inst.render(cx)).join(" | "), /Detail 500 error/);

  // 2. Open detail with in-flight IssueDetail -> press Escape -> late 500 rejection must NOT set this.error
  inst.openDetail(pIssue, cx);
  await lateStarted;
  dTree = inst.render(cx);
  dTree._onKeyDown({ keystroke: "escape" }, cx);
  assert.equal(inst.mode, "list");
  assert.equal(inst.error, null);

  rejectLateDetail();
  await flushTasks(activeHarness);
  assert.equal(inst.error, null);
  assert.doesNotMatch(collectText(inst.render(cx)).join(" | "), /Late detail 500/);
});

test("detail branch action and comment toggles keep the composer and stable Markdown keys", async () => {
  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);
  const issue = {
    id: "p-1", identifier: "P-1", ws: "personal", title: "Issue detail", team: "P",
    state: "Todo", branchName: "shel/p-1", assigneeName: "Hidden Assignee",
  };
  inst.openDetail(issue, cx);
  const comments = [
    { id: "first", author: "Alice", body: "**First**\ncomment" },
    { id: "second", author: "Bob", body: "[Second](https://example.com)" },
  ];
  inst.detailComments = comments;
  const rev = inst.detailRev;
  const sectionId = "detail-comments-toggle";
  const firstId = "detail-comment-toggle-first";
  const commentViews = (tree) => findAll(tree, (node) => node.tag === "TextView" && node._id.startsWith("cmt-"));

  let tree = inst.render(cx);
  const toolbar = findAll(tree, (node) => node._children?.some((child) => child?._id === "detail-open"))[0];
  const openIndex = toolbar._children.findIndex((child) => child?._id === "detail-open");
  const branchButton = toolbar._children[openIndex + 1];
  assert.equal(branchButton._id, "detail-copy-branch");
  assert.equal(branchButton._tooltip, "Copy branch: shel/p-1");
  assert.doesNotMatch(collectText(tree).join(" "), /shel\/p-1|Hidden Assignee/);
  clickNode(tree, "detail-copy-branch", cx);
  assert.equal(activeHarness.clipboard, issue.branchName);
  assert.match(findById(inst.render(cx), "detail-copy-branch")._children[0]._svg, /check\.svg$/);

  const keys = commentViews(tree).map((node) => node._id);
  assert.equal(keys.length, 2);
  clickNode(tree, firstId, cx);
  tree = inst.render(cx);
  assert.deepEqual(commentViews(tree).map((node) => node._id), [keys[1]]);
  assert.match(collectText(findById(tree, firstId)).join(" "), /Alice First comment/);
  commentViews(tree)[0]._onLinkClick("https://example.com", cx);
  assert.deepEqual(activeHarness.openedUrls, ["https://example.com/"]);

  clickNode(tree, sectionId, cx);
  tree = inst.render(cx);
  assert.equal(findById(tree, firstId), null);
  assert.deepEqual(collectText(findById(tree, sectionId)), ["Comments (2)"]);
  assert.ok(findById(tree, "post-comment-btn"));
  assert.ok(findAll(tree, (node) => node.tag === "Textarea").some((node) => node._inputState === inst.commentInput));

  inst.commentInput.focus();
  tree._onKeyDown({ keystroke: "c" }, cx);
  assert.equal(inst.commentsHidden, true);
  inst.commentInput.blur();
  tree._onKeyDown({ keystroke: "c" }, cx);
  assert.deepEqual(commentViews(inst.render(cx)).map((node) => node._id), [keys[1]]);
  clickNode(inst.render(cx), firstId, cx);
  assert.deepEqual(commentViews(inst.render(cx)).map((node) => node._id), keys);
  assert.equal(inst.detailRev, rev);

  clickNode(inst.render(cx), firstId, cx);
  inst.openDetail(issue, cx);
  assert.ok(inst.collapsedComments.has("first"));
  inst.openDetail({ ...issue, id: "p-2", branchName: null }, cx);
  assert.equal(inst.collapsedComments.size, 0);
  assert.equal(findById(inst.render(cx), "detail-copy-branch"), null);
});

test("openDetail blurs a mounted composer and c is inert while a detail picker is open", async () => {
  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);
  let rootFocus = 0;
  inst.focusHandle.focus = () => { rootFocus += 1; };
  const issue = { id: "p-1", identifier: "P-1", ws: "personal", title: "Issue detail", team: "P", state: "Todo" };
  inst.openDetail(issue, cx);
  assert.equal(rootFocus, 0);

  inst.commentInput.blurred = false;
  inst.commentInput.focus();
  assert.equal(inst.focusedInputs.size, 1);
  inst.openDetail({ ...issue, id: "p-2" }, cx);
  assert.equal(inst.commentInput.blurred, true);
  assert.equal(inst.focusedInputs.size, 0);
  assert.equal(rootFocus, 1);
  inst.render(cx)._onKeyDown({ keystroke: "c" }, cx);
  assert.equal(inst.commentsHidden, true);

  inst.detailPicker = "state";
  inst.render(cx)._onKeyDown({ keystroke: "c" }, cx);
  assert.equal(inst.commentsHidden, true);
  inst.detailPicker = null;
  inst.render(cx)._onKeyDown({ keystroke: "c" }, cx);
  assert.equal(inst.commentsHidden, false);
});

test("commentsHidden round-trips through existing preferences and c is detail-only", async () => {
  activeHarness.localStorageMock.setItem(PREFS_KEY, JSON.stringify({ collapsedGroups: { todo: true } }));
  const { inst, cx } = mountView(Linear);
  const { inst: peer } = mountView(Linear);
  await flushTasks(activeHarness);
  assert.equal(inst.commentsHidden, false);
  inst.render(cx)._onKeyDown({ keystroke: "c" }, cx);
  assert.equal(inst.commentsHidden, false);

  const issue = { id: "p-1", identifier: "P-1", ws: "personal", title: "Issue detail", team: "P", state: "Todo" };
  inst.openDetail(issue, cx);
  clickNode(inst.render(cx), "detail-comments-toggle", cx);
  assert.equal(peer.commentsHidden, true);
  peer.savePrefs();
  const saved = JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY));
  assert.equal(saved.commentsHidden, true);
  assert.deepEqual(saved.collapsedGroups, { todo: true });

  peer.close();
  inst.close();
  const { inst: remounted, cx: remountedCx } = mountView(Linear);
  await flushTasks(activeHarness);
  assert.equal(remounted.commentsHidden, true);
  remounted.openDetail({ ...issue, id: "p-2" }, remountedCx);
  assert.equal(remounted.commentsHidden, true);
  remounted.render(remountedCx)._onKeyDown({ keystroke: "c" }, remountedCx);
  assert.equal(JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY)).commentsHidden, false);
});

function makeProjectViewFixtures() {
  const fx = makeWorkspaceFixtures();
  const statuses = [
    { id: "ps-back", name: "Backlog", type: "backlog", color: "#66686e", position: 0 },
    { id: "ps-plan", name: "Planned", type: "planned", color: "#8692b9", position: 1 },
    { id: "ps-start", name: "In Progress", type: "started", color: "#50fa7b", position: 2 },
    { id: "ps-pause", name: "Paused", type: "paused", color: "#f1fa8c", position: 3 },
    { id: "ps-done", name: "Completed", type: "completed", color: "#5e6ad2", position: 4 },
    { id: "ps-can", name: "Canceled", type: "canceled", color: "#66686e", position: 5 },
  ];
  fx.personal.projectStatuses = statuses;
  fx.work.projectStatuses = statuses;
  fx.personal.projects = [
    {
      id: "pr-core",
      name: "Core",
      url: "https://linear.app/personal/project/core",
      state: "started",
      description: "Core runtime & sync",
      progress: 0.65,
      startDate: "2026-11-01",
      targetDate: "2026-12-31",
      priority: 2,
      priorityLabel: "High",
      health: "onTrack",
      status: statuses[2],
      lead: { id: "u-pers", name: "Alex" },
      teams: { nodes: [{ id: "t-app", key: "APP", name: "App" }] },
      projectMilestones: {
        nodes: [
          { id: "phase-1", name: "Phase 1", description: "Initial cut", targetDate: "2026-12-20", sortOrder: 1, status: "next", progress: 60 },
          { id: "phase-2", name: "Phase 2", description: "Polish", targetDate: "2026-12-30", sortOrder: 2, status: "unstarted", progress: 10 },
        ],
      },
    },
    {
      id: "pr-empty-pers",
      name: "Empty Personal",
      url: "https://linear.app/personal/project/empty-personal",
      state: "planned",
      description: "Upcoming work",
      progress: 0,
      priority: 3,
      status: statuses[1],
      teams: { nodes: [{ id: "t-app", key: "APP", name: "App" }] },
      projectMilestones: { nodes: [] },
    },
    {
      id: "pr-backlog",
      name: "Backlog Lab",
      url: "https://linear.app/personal/project/backlog-lab",
      state: "backlog",
      progress: 0,
      status: statuses[0],
      teams: { nodes: [{ id: "t-app", key: "APP", name: "App" }] },
      projectMilestones: { nodes: [] },
    },
    {
      id: "pr-shipped",
      name: "Shipped v0",
      url: "https://linear.app/personal/project/shipped-v0",
      state: "completed",
      progress: 1,
      completedAt: "2026-11-15T12:00:00Z",
      status: statuses[4],
      teams: { nodes: [{ id: "t-app", key: "APP", name: "App" }] },
      projectMilestones: { nodes: [] },
    },
  ];
  fx.personal.issues[0].projectMilestone = { id: "phase-1", name: "Phase 1" };
  fx.work.projects = [
    {
      id: "pr-lead",
      name: "Acme Roadmap",
      url: "https://linear.app/work/project/acme-roadmap",
      state: "started",
      progress: 0.4,
      status: statuses[2],
      teams: { nodes: [{ id: "t-acme", key: "ACME", name: "ACME" }] },
      projectMilestones: { nodes: [] },
    },
    {
      id: "pr-archived",
      name: "Completed Work",
      url: "https://linear.app/work/project/completed-work",
      state: "completed",
      progress: 1,
      status: statuses[4],
      teams: { nodes: [{ id: "t-acme", key: "ACME", name: "ACME" }] },
      projectMilestones: { nodes: [] },
    },
  ];
  return fx;
}

test("Projects view: Issues <-> Projects navigation, tabs, search, status grouping, 1-click completion, slow-refresh protection, and peer sync", async () => {
  const fx = makeProjectViewFixtures();
  const mutations = [];
  let holdSlowRefresh = false;
  let releaseSlowRefresh = null;
  let signalSlowRefreshStarted = null;
  const slowRefreshStarted = new Promise((r) => {
    signalSlowRefreshStarted = r;
  });

  const baseResponder = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });

  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = async (url, opts) => {
    const body = JSON.parse(opts?.body ?? "{}");
    const query = body.query ?? "";
    if (query.includes("UpdateProject")) {
      mutations.push(body.variables);
      const proj = fx.personal.projects.find((p) => p.id === body.variables.id);
      const nextStatus = fx.personal.projectStatuses.find((s) => s.id === body.variables.input.statusId) ?? proj.status;
      const updated = {
        ...proj,
        status: nextStatus,
        state: nextStatus.type,
        completedAt: nextStatus.type === "completed" ? "2026-12-13T10:00:00Z" : proj.completedAt,
      };
      return graphqlResponse({ data: { projectUpdate: { success: true, project: updated } } });
    }
    if (holdSlowRefresh && query.includes("WorkspaceMeta") && opts.headers.Authorization === "test_personal_key") {
      holdSlowRefresh = false;
      const staleSnapshot = await baseResponder(url, opts);
      return new Promise((resolve) => {
        releaseSlowRefresh = () => resolve(staleSnapshot);
        signalSlowRefreshStarted();
      });
    }
    return baseResponder(url, opts);
  };

  const { inst, cx } = mountView(Linear, { bare: true });
  await flushTasks(activeHarness);
  const { inst: peer } = mountView(Linear, { overlay: "ov-proj-peer" });
  await flushTasks(activeHarness);

  const press = (keystroke) => inst.render(cx)._onKeyDown({ keystroke }, cx);

  // Switch Issues -> Projects via nav-projects and back via nav-issues and shift-p
  navigate(inst, cx, "projects");
  assert.equal(inst.mode, "projects");
  navigate(inst, cx, "issues");
  assert.equal(inst.mode, "list");
  press("shift-p");
  assert.equal(inst.mode, "projects");
  press("shift-p");
  assert.equal(inst.mode, "list");

  // Selecting a section dismisses the navigation drawer.
  clickNode(inst.render(cx), "nav-drawer-toggle", cx);
  navigate(inst, cx, "projects");
  assert.equal(inst.mode, "projects");
  assert.equal(findById(inst.render(cx), "linear-nav-drawer"), null);

  // Active tab shows In Progress (Core) and Planned (Empty Personal) grouped by status
  let tree = inst.render(cx);
  assert.deepEqual(collectText(findById(tree, "proj-tab-active")), ["Active", "2"]);
  assert.deepEqual(collectText(findById(tree, "proj-tab-backlog")), ["Backlog", "1"]);
  assert.deepEqual(collectText(findById(tree, "proj-tab-completed")), ["Completed", "1"]);
  assert.ok(findById(tree, "proj-grp-started:In Progress"));
  assert.ok(findById(tree, "proj-grp-planned:Planned"));
  assert.ok(findById(tree, "proj-row-pr-core"));
  assert.ok(findById(tree, "proj-row-pr-empty-pers"));
  assert.equal(findById(tree, "proj-row-pr-shipped"), null);

  // Collapse Planned group and toggle Flat grouping via 'g'
  clickNode(tree, "proj-grp-planned:Planned", cx);
  assert.equal(findById(inst.render(cx), "proj-row-pr-empty-pers"), null);
  press("g");
  assert.equal(inst.projectGroupBy, "none");
  assert.equal(findById(inst.render(cx), "proj-grp-started:In Progress"), null);
  assert.ok(findById(inst.render(cx), "proj-row-pr-empty-pers"));
  press("g");
  assert.equal(inst.projectGroupBy, "status");

  // Search projects & reset
  inst.projectSearchInput.set_value("nonexistent-xyz");
  inst.projectSearchInput.emit("change", null, cx);
  tree = inst.render(cx);
  assert.equal(findById(tree, "proj-row-pr-core"), null);
  assert.ok(findById(tree, "reset-project-filters"));
  clickNode(tree, "reset-project-filters", cx);
  assert.equal(inst.projectTab, "all");
  assert.equal(inst.projectSearchText, "");

  // Switch back to Active tab via keyboard '2'
  press("2");
  assert.equal(inst.projectTab, "active");

  // Start a slow refresh BEFORE completing pr-core so it returns stale "started" snapshot afterwards
  holdSlowRefresh = true;
  inst.refresh(cx);
  await slowRefreshStarted;

  // 1-click Complete on pr-core (selected first row -> proj-complete-pr-core is rendered)
  clickNode(inst.render(cx), "proj-complete-pr-core", cx);
  // Wait for UpdateProject spawn without waiting for the intentionally-held slow refresh spawn
  for (let i = 0; i < 20 && inst.busyProjectIds.has("pr-core"); i++) {
    await new Promise((r) => setImmediate(r));
  }

  assert.deepEqual(mutations, [{ id: "pr-core", input: { statusId: "ps-done" } }]);
  assert.equal(inst.metas.personal.projects.some((p) => p.id === "pr-core"), false, "Completed project removed from open meta.projects");
  assert.equal(peer.metas.personal.projects.some((p) => p.id === "pr-core"), false, "Peer synced on project completion");
  assert.equal(findById(inst.render(cx), "proj-row-pr-core"), null, "Completed project leaves Active tab");

  // Now release the stale slow refresh -> projectOverrides MUST keep pr-core Completed!
  releaseSlowRefresh();
  await flushTasks(activeHarness);
  assert.equal(inst.metas.personal.projects.some((p) => p.id === "pr-core"), false, "Slow refresh must not resurrect completed project");
  assert.equal(inst.metas.personal.allProjects.find((p) => p.id === "pr-core")?.statusType, "completed");

  // Switch to Completed tab -> pr-core is present and has NO proj-complete button
  clickNode(inst.render(cx), "proj-tab-completed", cx);
  tree = inst.render(cx);
  assert.ok(findById(tree, "proj-row-pr-core"));
  assert.equal(findById(tree, "proj-complete-pr-core"), null);
});

test("Project Detail: opens from row & Issue Detail meta, loads detail, edits status/priority/target, completes, links milestones to Issues tab, returns cleanly, and isolates workspace switch/errors", async () => {
  const fx = makeProjectViewFixtures();
  const projectMutations = [];
  let holdDetailFetch = false;
  let rejectStaleDetail = null;
  let signalDetailStarted = null;
  const detailStarted = new Promise((r) => {
    signalDetailStarted = r;
  });
  let holdMutFail = false;
  let rejectMutFail = null;
  let signalMutFailStarted = null;
  const mutFailStarted = new Promise((r) => {
    signalMutFailStarted = r;
  });

  const baseResponder = makeGraphqlResponder({
    test_personal_key: fx.personal,
    test_work_key: fx.work,
  });

  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = async (url, opts) => {
    const body = JSON.parse(opts?.body ?? "{}");
    const query = body.query ?? "";
    if (query.includes("ProjectDetail")) {
      if (holdDetailFetch) {
        holdDetailFetch = false;
        return new Promise((resolve) => {
          rejectStaleDetail = () =>
            resolve({ ok: false, status: 500, text: async () => '{"errors":[{"message":"Stale project detail 500"}]}' });
          signalDetailStarted();
        });
      }
      const proj = fx.personal.projects.find((p) => p.id === body.variables.id) ?? fx.work.projects.find((p) => p.id === body.variables.id);
      return graphqlResponse({
        data: {
          project: {
            ...proj,
            content: "## Project Spec\nShip native projects view.",
            scope: 10,
            projectMilestones: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: proj.projectMilestones?.nodes ?? [],
            },
            projectUpdates: {
              nodes: [
                {
                  id: "upd-1",
                  body: "Milestone 1 is **on track**.",
                  health: "onTrack",
                  createdAt: "2026-12-12T10:00:00Z",
                  user: { id: "u-pers", name: "Alex Mercer" },
                },
              ],
            },
          },
        },
      });
    }
    if (query.includes("UpdateProject")) {
      if (holdMutFail) {
        holdMutFail = false;
        return new Promise((resolve) => {
          rejectMutFail = () =>
            resolve({ ok: false, status: 500, text: async () => '{"errors":[{"message":"Project mut failed"}]}' });
          signalMutFailStarted();
        });
      }
      projectMutations.push(body.variables);
      const proj = fx.personal.projects.find((p) => p.id === body.variables.id);
      const nextStatus = body.variables.input.statusId
        ? fx.personal.projectStatuses.find((s) => s.id === body.variables.input.statusId)
        : proj.status;
      Object.assign(proj, {
        status: nextStatus,
        state: nextStatus.type,
        priority: body.variables.input.priority ?? proj.priority,
        targetDate: Object.hasOwn(body.variables.input, "targetDate") ? body.variables.input.targetDate : proj.targetDate,
        completedAt: nextStatus.type === "completed" ? "2026-12-13T11:00:00Z" : proj.completedAt,
      });
      return graphqlResponse({ data: { projectUpdate: { success: true, project: proj } } });
    }
    return baseResponder(url, opts);
  };

  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);

  // 1. Open Project Detail from Issue Detail meta project link and return back to Issue Detail
  inst.openDetail(inst.issues.find((i) => i.id === "p-1"), cx);
  await flushTasks(activeHarness);
  clickNode(inst.render(cx), "detail-meta-project", cx);
  await flushTasks(activeHarness);
  assert.equal(inst.mode, "project-detail");
  assert.equal(inst.detailProjectId, "pr-core");
  assert.equal(inst.projectDetailReturnMode, "detail");

  let tree = inst.render(cx);
  const text = collectText(tree).join(" | ");
  assert.match(text, /Core runtime & sync/);
  assert.match(text, /Latest update/);
  assert.match(text, /Milestones \(2\)/);
  assert.ok(findAll(tree, (n) => n.tag === "TextView" && n._md?.includes("Ship native projects view")).length === 1);
  assert.ok(findAll(tree, (n) => n.tag === "TextView" && n._md?.includes("on track")).length === 1);

  clickNode(tree, "proj-detail-back", cx);
  assert.equal(inst.mode, "detail");
  assert.equal(inst.detailIssueId, "p-1");

  // 2. Open Project Detail from Projects list row
  inst.openProjectsView(cx);
  clickNode(inst.render(cx), "proj-row-pr-core", cx);
  await flushTasks(activeHarness);
  assert.equal(inst.mode, "project-detail");
  assert.equal(inst.projectDetailReturnMode, "projects");

  // Edit status, priority, targetDate, and Complete via header button
  clickNode(inst.render(cx), "proj-pick-status", cx);
  clickNode(inst.render(cx), "proj-st-ps-pause", cx);
  await flushTasks(activeHarness);
  assert.equal(inst.currentDetailProject().statusType, "paused");

  clickNode(inst.render(cx), "proj-pick-priority", cx);
  clickNode(inst.render(cx), "proj-pr-1", cx);
  await flushTasks(activeHarness);
  assert.equal(inst.currentDetailProject().priority, 1);

  clickNode(inst.render(cx), "proj-pick-target", cx);
  inst.projectTargetInput.set_value("2027-01-15");
  clickNode(inst.render(cx), "proj-due-apply-btn", cx);
  await flushTasks(activeHarness);
  assert.equal(inst.currentDetailProject().targetDate, "2027-01-15");

  clickNode(inst.render(cx), "proj-detail-complete", cx);
  await flushTasks(activeHarness);
  assert.equal(inst.currentDetailProject().statusType, "completed");
  // Clicking Completed pill toggles status picker
  clickNode(inst.render(cx), "proj-detail-complete", cx);
  assert.equal(inst.projectDetailPicker, "status");
  // Escape closes picker before exiting Project Detail
  inst.render(cx)._onKeyDown({ keystroke: "escape" }, cx);
  assert.equal(inst.mode, "project-detail");
  assert.equal(inst.projectDetailPicker, null);

  assert.deepEqual(projectMutations, [
    { id: "pr-core", input: { statusId: "ps-pause" } },
    { id: "pr-core", input: { priority: 1 } },
    { id: "pr-core", input: { targetDate: "2027-01-15" } },
    { id: "pr-core", input: { statusId: "ps-done" } },
  ]);

  // 3. Click milestone -> switches to Issues tab filtered to phase-1; open issue -> Back/Esc returns to Project Detail
  clickNode(inst.render(cx), "proj-ms-phase-1", cx);
  assert.equal(inst.projectDetailTab, "issues");
  assert.equal(inst.projectDetailMilestone, "phase-1");
  tree = inst.render(cx);
  assert.ok(findById(tree, "issue-p-1"));
  assert.equal(findById(tree, "issue-p-3"), null);
  const originalIssues = inst.issues;
  const seed = originalIssues.find(issue => issue.id === "p-1");
  inst.issues = Array.from({ length: 21 }, (_, i) => ({ ...seed, id: "bulk-" + i }));
  const detailRows = () => findAll(inst.render(cx), el => el._id?.startsWith("issue-bulk-")).length;
  assert.equal(detailRows(), 20);
  clickNode(inst.render(cx), "project-detail-pager-next", cx);
  assert.equal(detailRows(), 1);
  clickNode(inst.render(cx), "project-detail-pager-prev", cx);
  assert.equal(detailRows(), 20);
  inst.issues = originalIssues;

  // Stale projectDetailMilestone not in project's milestones falls back to "all"
  inst.projectDetailMilestone = "missing-ms-id";
  tree = inst.render(cx);
  assert.ok(findById(tree, "issue-p-1"));
  assert.ok(findById(tree, "issue-p-3"));
  inst.projectDetailMilestone = "phase-1";

  clickNode(tree, "issue-p-1", cx);
  await flushTasks(activeHarness);
  assert.equal(inst.mode, "detail");
  assert.equal(inst.detailReturnMode, "project-detail");
  clickNode(inst.render(cx), "detail-back", cx);
  assert.equal(inst.mode, "project-detail");
  assert.equal(inst.detailReturnMode, "list");

  // Also test Escape returning to project-detail
  clickNode(inst.render(cx), "issue-p-1", cx);
  await flushTasks(activeHarness);
  inst.render(cx)._onKeyDown({ keystroke: "escape" }, cx);
  assert.equal(inst.mode, "project-detail");

  // 4. "+ Issue" pre-fills Create form with project's workspace, team, and projectId
  clickNode(inst.render(cx), "proj-detail-new-issue", cx);
  assert.equal(inst.mode, "create");
  assert.equal(inst.createWs, "personal");
  assert.equal(inst.createTeamId, "t-app");
  assert.equal(inst.createProjectId, "pr-core");

  // 5. Workspace switch exits mismatched Project Detail cleanly & cancels stale fetchProjectDetail + isolates mutation errors
  inst.openProjectsView(cx);
  holdDetailFetch = true;
  inst.openProjectDetail(fx.personal.projects[1], cx, "projects", "personal");
  await detailStarted;
  assert.equal(inst.mode, "project-detail");
  assert.equal(inst.projectDetailLoading, true);

  holdMutFail = true;
  inst.mutateProject(fx.personal.projects[1], { priority: 2 }, "Priority updated", cx, { wsKey: "personal" });
  await mutFailStarted;

  inst.selectWorkspace("work", cx);
  assert.equal(inst.ws, "work");
  assert.equal(inst.mode, "projects");
  assert.equal(inst.detailProjectId, null);
  assert.equal(inst.projectDetailLoading, false);

  rejectStaleDetail();
  rejectMutFail();
  await flushTasks(activeHarness);

  assert.equal(inst.error, null, "Healthy work must not receive personal's stale project detail or mutation errors");
  assert.match(inst.errorsByWs.personal ?? "", /Project mut failed/);
  assert.equal(inst.errorsByWs.work, undefined);

  // 6. Status|Flat toggle is hidden on single-status tabs (Completed), and empty workspace shows "No projects"
  clickNode(inst.render(cx), "proj-tab-completed", cx);
  assert.equal(findById(inst.render(cx), "proj-group-control"), null);
  inst.metas = { ...inst.metas, work: { ...inst.metas.work, allProjects: [], projects: [] } };
  clickNode(inst.render(cx), "proj-tab-all", cx);
  assert.ok(collectText(inst.render(cx)).includes("No projects"));
});

test("Initiative projects sort by status (completed and canceled last) with a persisted Status|Name toggle", async () => {
  const { inst, cx, render, click, key } = await mountProjectDetail();
  const projects = [
    { id: "pr-done", name: "Alpha Done", statusType: "completed", statusName: "Completed", teamIds: ["t-app"] },
    { id: "pr-cxl", name: "Beta Canceled", statusType: "canceled", statusName: "Canceled", teamIds: ["t-app"] },
    { id: "pr-back", name: "Delta Backlog", statusType: "backlog", statusName: "Backlog", teamIds: ["t-app"] },
    { id: "pr-go", name: "Zulu Started", statusType: "started", statusName: "In Progress", teamIds: ["t-app"] },
  ];
  inst.metas.personal.allProjects = projects;
  inst.metas.personal.projects = projects.filter((p) => !["completed", "canceled"].includes(p.statusType));
  inst.metas.personal.initiatives = [
    { id: "mix", name: "Mixed", status: "Active", projectIds: ["pr-done", "pr-cxl", "pr-back", "pr-go"] },
  ];
  navigate(inst, cx, "initiatives");
  click("initiative-mix");
  const order = () => findAll(render(), (n) => /^initiative-mix-project-/.test(n._id ?? ""))
    .map((n) => n._id.replace("initiative-mix-project-", ""));
  assert.deepEqual(order(), ["pr-go", "pr-back", "pr-done", "pr-cxl"]);
  const statusOption = findById(render(), "initiative-sort-status");
  assert.ok(statusOption, "sort control renders in the initiatives header");
  assert.equal(findAll(statusOption, (n) => /proj-started\.svg$/.test(n._svg ?? "")).length, 1, "Status option shows a status icon");
  assert.equal(findAll(findById(render(), "initiative-sort-name"), (n) => n.tag === "svg").length, 0);
  click("initiative-sort-name");
  assert.deepEqual(order(), ["pr-done", "pr-cxl", "pr-back", "pr-go"]);
  assert.equal(JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY)).initiativeProjectSort, "name");
  key("g");
  assert.deepEqual(order(), ["pr-go", "pr-back", "pr-done", "pr-cxl"]);
  assert.equal(JSON.parse(activeHarness.localStorageMock.getItem(PREFS_KEY)).initiativeProjectSort, "status");
  assert.equal(inst.mode, "initiatives");
});

test("Initiatives show only with data, keep the toolbar and drill down to matching issues", async () => {
  const mutations = [];
  const { inst, cx, render, click, key } = await mountProjectDetail(({ query }, fx) => {
    if (query.startsWith("mutation")) mutations.push(query);
    if (query.includes("WorkspaceMeta")) {
      fx.projects[0].progress = 0.8;
      fx.projects[1].progress = 0.2;
    }
  });
  const node = (id) => findById(render(), id);
  click("nav-drawer-toggle");
  assert.equal(node("nav-initiatives"), null);
  key("escape");
  inst.metas.personal.initiatives = [
    { id: "one", name: "Launch", status: "Active", projectIds: ["pr-core", "pr-empty-pers", "missing"] },
    { id: "empty", name: "Idea", status: "Planned", projectIds: [] },
  ];
  navigate(inst, cx, "projects");
  navigate(inst, cx, "initiatives");
  for (const id of ["btn-new", "btn-board", "btn-refresh"]) assert.ok(node(id), id);
  assert.match(collectText(node("initiative-one")).join(" "), /50%/);
  assert.equal(node("initiative-one-project-pr-core"), null);
  click("initiative-empty");
  assert.match(collectText(render()).join(" "), /No linked projects/);
  click("initiative-one");
  assert.match(collectText(render()).join(" "), /1 project unavailable/);
  key("enter");
  assert.equal(inst.mode, "initiatives");
  key("p");
  assert.equal(inst.mode, "initiatives");
  key("n");
  assert.equal(inst.mode, "create");
  key("escape");
  assert.equal(inst.mode, "initiatives");
  inst.status = "backlog";
  inst.searchInput.set_value("not a match");
  inst.searchInput.emit("change", null, cx);
  click("initiative-one-project-pr-core");
  assert.equal(inst.mode, "list");
  assert.equal(inst.status, "all");
  assert.equal(inst.project, "Core");
  assert.match(collectText(render()).join(" "), /APP-101/);
  navigate(inst, cx, "initiatives");
  key("w");
  key("down");
  key("enter");
  assert.equal(inst.ws, "work");
  assert.equal(node("nav-initiatives"), null);
  assert.equal(inst.mode, "projects");
  assert.deepEqual(mutations, []);
});

test("Initiative project identity survives a milestone, a peer and a remount with duplicate names", async () => {
  const { inst, cx, render, click, key } = await mountProjectDetail(({ query }, fx) => {
    if (query.includes("ProjectMilestones")) return milestoneResponse([{ id: "phase-1", name: "Phase 1" }]);
    if (query.includes("WorkspaceMeta") && fx.projects.length === 2) {
      fx.projects[0].progress = 0.6;
      fx.projects.push({ ...fx.projects[0], id: "other-core", progress: null });
      fx.issues.push(
        { ...fx.issues[0], id: "sibling", identifier: "APP-900", project: { id: "other-core", name: "Core" } },
        { ...fx.issues[0], id: "another", identifier: "APP-901", projectMilestone: null },
      );
    }
    if (query.includes("WorkspaceInitiatives")) return {
      ok: true, text: async () => JSON.stringify({ data: { initiatives: { nodes: [{
        id: "launch", name: "Launch", status: "Active", projects: { nodes: [{ id: "pr-core" }, { id: "other-core" }] },
      }] } } }),
    };
  });
  const { inst: peer } = mountView(Linear);
  await flushTasks(activeHarness);
  navigate(inst, cx, "initiatives");
  assert.match(collectText(render()).join(" "), /60%/);
  click("initiative-launch");
  click("initiative-launch-project-pr-core");
  assert.match(collectText(render()).join(" "), /APP-901/);
  assert.doesNotMatch(collectText(render()).join(" "), /APP-900/);
  inst.pickListProject("Core", "phase-1", cx, inst.listProjectId);
  await flushTasks(activeHarness);
  assert.equal(peer.listProjectId, "pr-core");
  assert.equal(peer.milestone, "phase-1");
  assert.doesNotMatch(collectText(render()).join(" "), /APP-90[01]/);
  inst.close();
  peer.close();
  const { inst: restored, cx: restoredCx } = mountView(Linear);
  await flushTasks(activeHarness);
  assert.equal(restored.listProjectId, "pr-core");
  assert.match(collectText(restored.render(restoredCx)).join(" "), /APP-101/);
  assert.doesNotMatch(collectText(restored.render(restoredCx)).join(" "), /APP-90[01]/);
  restored.validateListMilestone({ milestones: [] });
  assert.equal(restored.listProjectId, "pr-core");
  assert.equal(restored.milestone, "all");
  const meta = restored.metas.personal;
  meta.allProjects = meta.allProjects.filter((project) => project.id !== "pr-core");
  assert.match(collectText(restored.render(restoredCx)).join(" "), /APP-901/);
  assert.doesNotMatch(collectText(restored.render(restoredCx)).join(" "), /APP-900/);
  for (const name of ["all", "__none__"]) {
    restored.setProjectFilter(name, "phase-1", "pr-core");
    assert.equal(restored.listMilestoneTarget().projectId, "pr-core");
    assert.equal(restored.milestone, "phase-1");
    assert.ok(findById(restored.render(restoredCx), "project-filter-clear"));
    restored.syncProjectMilestones(restoredCx);
    await flushTasks(activeHarness);
    assert.equal(restored.listProjectId, "pr-core");
    assert.doesNotMatch(collectText(restored.render(restoredCx)).join(" "), /APP-90[01]/);
  }
  restored.selectWorkspace("work", restoredCx);
  assert.equal(restored.listProjectId, null);
});

test("Initiative progress distinguishes missing data from zero, partial and complete averages", async () => {
  const { inst, cx, click, render } = await mountProjectDetail();
  const meta = inst.metas.personal;
  meta.initiatives = [{ id: "sample", name: "Launch", status: "Active", projectIds: ["pr-core"] }];
  const project = meta.allProjects.find((row) => row.id === "pr-core");
  navigate(inst, cx, "initiatives");
  const node = (suffix) => findById(render(), "initiative-sample-" + suffix);
  assert.equal(node("fill"), null);
  assert.doesNotMatch(collectText(render()).join(" "), /Avg project progress|0%/i);
  project.progressAvailable = true;
  project.progress = 0;
  assert.ok(node("track"));
  assert.equal(node("fill")?._layout.w ?? 0, 0);
  assert.match(collectText(node("progress")).join(" "), /0%/);
  const width = node("track")._layout.w;
  assert.ok(width > 0);
  for (const value of [0.5, 1]) {
    project.progress = value;
    assert.equal(node("fill")._layout.w, Math.round(width * value));
    assert.ok(collectText(node("progress")).includes(value * 100 + "%"));
    assert.doesNotMatch(collectText(render()).join(" "), /avg project progress|average project progress/i);
  }
});

test("a released scroll handle from a retired view cannot interrupt the next drawer", async () => {
  const { inst } = await mountProjectDetail();
  const bus = globalThis[BUS_SYM];
  const retired = { alive: true, busListener() { throw new Error("this scroll handle has been released"); } };
  bus.instances.set(retired, {});
  bus.listeners.add(retired.busListener);
  let received = false;
  bus.listeners.add(() => { received = true; });
  inst.publishBus({ claim: true });
  assert.equal(received, true);
  assert.equal(bus.instances.has(retired), false);
  assert.equal(bus.listeners.has(retired.busListener), false);
  assert.equal(bus.owner, inst);
  const unrelated = () => { throw new Error("unexpected error"); };
  bus.listeners.add(unrelated);
  assert.throws(() => inst.publishBus(), /unexpected error/);
  bus.listeners.delete(unrelated);
});

for (const retiredOwner of [false, true]) {
  test(`refresh retires a released drawer on workspace removal (retired owner: ${retiredOwner})`, async () => {
    const { inst: old } = await mountProjectDetail();
    const { inst } = mountView(Linear);
    await flushTasks(activeHarness);
    const bus = globalThis[BUS_SYM];
    assert.ok(bus.instances.has(old));
    if (retiredOwner) old.publishBus({ claim: true });
    assert.equal(bus.owner, retiredOwner ? old : inst);
    old.listScroll.scroll_to_item = () => { throw new Error("this scroll handle has been released"); };
    inst.workspaceKeys.delete("personal");
    delete inst.metas.personal;
    inst.issues = inst.issues.filter((issue) => issue.ws === "work");
    inst.syncPeersFromRefresh();
    assert.equal(bus.instances.has(old), false);
    assert.equal(bus.listeners.has(old.busListener), false);
    assert.equal(bus.owner, inst);
    assert.equal(bus.actions, bus.instances.get(inst));
  });
}

test("Team drawer, Home documents, Triage, saved views and Board share team scope", async () => {
  const fixtures = makeWorkspaceFixtures();
  const personal = fixtures.personal;
  const team = personal.teams[0];
  team.icon = "AvatarEmpty";
  team.triageEnabled = true;
  team.members = { nodes: [{ id: "member" }] };
  Object.assign(personal.projects[0], { progress: 0.25, projectMilestones: { nodes: [{ id: "phase", name: "First release" }] } });
  const triage = { id: "triage", name: "Triage", type: "triage" };
  const canceled = { id: "canceled", name: "Canceled", type: "canceled" };
  team.states.nodes.push(triage, canceled);
  personal.teams.push({ id: "plt", key: "PLT", name: "Platform", icon: "Ethereum", triageEnabled: true, states: { nodes: [] } });
  const source = personal.issues[0];
  const waiting = ["accept", "snooze", "decline"].map((id) => ({
    ...source, id, identifier: id.toUpperCase(), state: triage, snoozedUntilAt: null,
    creator: { displayName: "Alex" }, createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  }));
  personal.issues.push(...waiting, {
    ...source, id: "plt-only", identifier: "PLT-1", team: personal.teams[1],
  });
  const mutations = [];
  const requests = [];
  const data = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: payload }) });
  const page = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({ test_personal_key: personal, test_work_key: fixtures.work }, {
    onRequest(token, { query, variables }) {
      requests.push({ token, query, variables });
      if (query.includes("WorkspaceCustomViews")) {
        return data({ customViews: page(token === "test_personal_key" ? [
          { id: "issue-view", name: "Idea Inbox", modelName: "Issue", team, owner: { displayName: "Alex" } },
          { id: "project-view", name: "Timeline", modelName: "Project", team },
          { id: "shared-view", name: "Shared", modelName: "Issue" },
        ] : []) });
      }
      if (query.includes("TeamDocuments")) return data({ documents: page([
        { id: "recent", title: "Release notes", updatedAt: new Date().toISOString(), creator: { name: "Alex" } },
      ]) });
      if (query.includes("TeamHome")) return data({
        teamResourceSections: [{ id: "res", title: "Resources", sortOrder: 0 }],
        teamPinnedResources: [{ id: "pin", section: { id: "res" }, document: { id: "doc", title: "Blockers" } }],
      });
      if (query.includes("DocumentDetail")) return data({ document: { id: "doc", title: "Blockers", content: "Resolve the dependency" } });
      if (query.includes("CustomViewItems")) return data({
        customView: variables.id === "project-view" ? { projects: page([personal.projects[0]]) } : { issues: page([source]) },
      });
      if (query.includes("mutation UpdateIssue")) {
        const { id, input } = variables;
        mutations.push({ id, input });
        const issue = waiting.find((issue) => issue.id === id);
        const state = team.states.nodes.find((state) => state.id === input.stateId) ?? triage;
        const snoozedUntilAt = "snoozedUntilAt" in input ? input.snoozedUntilAt : issue.snoozedUntilAt;
        return data({ issueUpdate: { success: true, issue: { ...issue, snoozedUntilAt, state } } });
      }
    },
  });
  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);
  const node = (id) => findById(inst.render(cx), id);
  const click = (id) => clickNode(inst.render(cx), id, cx);
  const key = (keystroke) => inst.render(cx)._onKeyDown({ keystroke }, cx);
  const app = "nav-team-t-app";
  assert.equal(inst.teamId, team.id);
  click("nav-drawer-toggle");
  assert.ok(node("linear-nav-drawer"));
  assert.notEqual(node(app)._bg, node(app + "-issues")._bg);
  assert.ok(node(app + "-triage-dot"));
  assert.equal(node("nav-team-plt-triage-dot-plt"), null);
  const triageBackground = node(app + "-triage")._bg;
  key("up");
  assert.notEqual(node(app + "-triage")._bg, triageBackground);
  key("enter");
  assert.equal(inst.mode, "triage");
  assert.equal(inst.navDrawerOpen, false);
  key("m");
  click("nav-all-teams");
  assert.deepEqual(collectText(node("workspace-label")), ["All teams"]);
  assert.equal(node("nav-trigger-triage-dot")._tooltip, "3 waiting in Triage");
  key("m");
  click("nav-teams-header");
  assert.equal(node(app), null);
  click("nav-teams-header");
  click(app);
  assert.ok(node("nav-team-triage-dot-t-app"));
  assert.equal(node(app + "-home"), null);
  click(app);
  inst.repoScope = "space";
  click(app + "-home");
  assert.equal(inst.repoScope, "all");
  assert.equal(inst.mode, "home");
  await flushTasks(activeHarness);
  assert.ok(node("home-tab-overview"));
  assert.ok(node("home-pinned-empty"));
  assert.ok(collectText(node("linear-home-scroll")).includes("1 member"));
  assert.ok(collectText(node("home-recent-doc-recent")).includes("alex"));
  click("home-section-recent");
  assert.equal(node("home-recent-doc-recent"), null);
  click("home-tab-documents");
  assert.ok(node("home-doc-col-header"));
  assert.ok(node("home-recent-doc-doc"));
  assert.ok(node("home-recent-doc-recent"));
  assert.equal(node("home-pinned-empty"), null);
  click("home-tab-overview");
  click("team-doc-doc");
  await flushTasks(activeHarness);
  assert.ok(node("linear-doc-scroll"));
  assert.ok(requests.some(({ query, variables }) => query.includes("DocumentDetail") && variables.id === "doc"));
  key("escape");
  assert.equal(inst.mode, "home");
  assert.equal(requests.filter(({ query }) => query.includes("TeamHome")).length, 1);

  key("m");
  click(app + "-triage");
  assert.equal(node("nav-trigger-triage-dot"), null);
  const otherTriage = { ...inst.issues.find((issue) => issue.id === "plt-only"), stateType: "triage" };
  inst.issues.push(otherTriage);
  assert.equal(node("nav-trigger-triage-dot")._tooltip, "1 waiting in other team Triage");
  inst.issues.pop();
  key("down");
  assert.equal(inst.selectedIdx, 1);
  key("up");
  assert.equal(inst.selectedIdx, 0);
  key("j");
  assert.equal(inst.selectedIdx, 1);
  key("k");
  assert.equal(inst.selectedIdx, 0);
  const triageRowText = collectText(node("triage-row-accept")).join(" ");
  assert.match(triageRowText, /alex.*5m ago/);
  assert.doesNotMatch(triageRowText, /\[object Object\]/);
  click("triage-accept-accept");
  await flushTasks(activeHarness);
  assert.equal(node("triage-row-accept"), null);
  click("triage-snooze-snooze");
  click("triage-preset-tomorrow-snooze");
  await flushTasks(activeHarness);
  assert.equal(node("triage-row-snooze"), null);
  click("triage-snoozed-toggle");
  click("triage-unsnooze-snooze");
  await flushTasks(activeHarness);
  assert.ok(node("triage-row-snooze"));
  click("triage-row-decline");
  const detailNotifyBefore = cx.notifyCount;
  click("triage-snooze-decline");
  assert.ok(cx.notifyCount > detailNotifyBefore);
  assert.ok(node("triage-preset-tomorrow-decline"));
  click("triage-decline-decline");
  await flushTasks(activeHarness);
  assert.equal(inst.mode, "triage");
  assert.equal(node("triage-row-decline"), null);
  assert.deepEqual(mutations.map(({ id, input }) => [id, input.stateId ?? Boolean(input.snoozedUntilAt)]),
    [["accept", "st-p-todo"], ["snooze", true], ["snooze", false], ["decline", "canceled"]]);

  navigate(inst, cx, "issues");
  click("status-all");
  assert.equal(node("issue-snooze"), null);
  navigate(inst, cx, "triage");
  click("triage-accept-snooze");
  await flushTasks(activeHarness);
  assert.ok(collectText(node("linear-triage-scroll")).includes("No issues to triage"));
  click("triage-empty-create");
  assert.equal(inst.mode, "create");
  assert.equal(inst.createStateId, "triage");
  key("escape");
  navigate(inst, cx, "projects");
  assert.ok(node("projects-col-header"));
  assert.ok(collectText(node("proj-row-pr-core")).includes("First release"));
  assert.ok(collectText(node("proj-row-pr-core")).includes("25%"));
  navigate(inst, cx, "views");
  assert.ok(node("views-tab-issues"));
  assert.ok(node("views-tab-projects"));
  assert.ok(node("views-col-header"));
  assert.ok(collectText(node("custom-view-issue-view")).includes("alex"));
  assert.equal(node("custom-view-project-view"), null);
  click("custom-view-issue-view");
  await flushTasks(activeHarness);
  const issueRow = findAll(node("linear-view-detail-scroll"), (el) => el._id?.endsWith("-" + source.id))
    .find((el) => el._onClick);
  assert.ok(issueRow);
  click(issueRow._id);
  assert.equal(inst.mode, "detail");
  key("escape");
  assert.equal(inst.mode, "view-detail");
  key("escape");
  click("views-tab-projects");
  assert.equal(node("custom-view-issue-view"), null);
  click("custom-view-project-view");
  await flushTasks(activeHarness);
  click("proj-row-pr-core");
  assert.equal(inst.mode, "project-detail");
  key("escape");
  assert.equal(inst.mode, "view-detail");
  key("escape");
  key("m");
  click("nav-team-plt-issues");
  assert.equal(globalThis[BUS_SYM].teamId, "plt");
  click("btn-new");
  assert.equal(inst.createTeamId, "plt");
  key("escape");
  const { inst: board, cx: boardCx } = mountView(LinearBoard);
  assert.equal(board.teamId, "plt");
  assert.ok(collectText(findById(board.render(boardCx), "board-team")).includes("Platform"));
  inst.selectWorkspace("work", cx);
  assert.equal(board.teamId, fixtures.work.teams[0].id);
  assert.equal(inst.customViewCache.size, 0);
  navigate(inst, cx, "views");
  assert.ok(collectText(node("linear-views-scroll")).includes(
    "Create custom views using filters to show only the projects you want to see."));
});

test("Council ripple guards: multi-team initiative drill-down, live saved-view refetch, peer team sync, and unavailable views message", async () => {
  const fixtures = makeWorkspaceFixtures();
  const personal = fixtures.personal;
  const t1 = personal.teams[0];
  const t2 = { id: "plt", key: "PLT", name: "Platform", icon: "Ethereum", triageEnabled: false, states: { nodes: t1.states.nodes } };
  personal.teams.push(t2);
  const sharedProj = { ...personal.projects[0], id: "pr-shared", name: "Shared Rollout", teams: { nodes: [t1, t2] } };
  personal.projects.push(sharedProj);
  const i1 = { ...personal.issues[0], id: "i-t1", identifier: "APP-11", project: { id: "pr-shared", name: "Shared Rollout" }, team: t1 };
  const i2 = { ...personal.issues[0], id: "i-t2", identifier: "PLT-22", project: { id: "pr-shared", name: "Shared Rollout" }, team: t2 };
  personal.issues = [i1, i2];
  let viewFetches = 0;
  let viewsAvailable = true;
  const data = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: payload }) });
  const page = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
  activeHarness.files.set("C:/Users/demo/.config/herdr-app/linear.json", defaultConfigJson());
  activeHarness.fetchHandler = makeGraphqlResponder({ test_personal_key: personal, test_work_key: fixtures.work }, {
    onRequest(token, { query, variables }) {
      if (query.includes("WorkspaceInitiatives")) {
        return data({ initiatives: page(token === "test_personal_key" ? [{ id: "init-1", name: "Cross-Team", status: "Active", projects: page([{ id: "pr-shared" }]) }] : []) });
      }
      if (query.includes("WorkspaceCustomViews")) {
        if (!viewsAvailable) return { ok: false, status: 403, text: async () => JSON.stringify({ errors: [{ message: "Forbidden" }] }) };
        return data({ customViews: page(token === "test_personal_key" ? [{ id: "v-live", name: "Now", modelName: "Issue", team: t1 }] : []) });
      }
      if (query.includes("CustomViewItems")) {
        viewFetches++;
        return data({ customView: { issues: page(viewFetches === 1 ? [i1, i2] : [i2]) } });
      }
      if (query.includes("mutation UpdateIssue")) {
        const doneState = t1.states.nodes.find((s) => s.type === "completed") ?? { id: "st-p-done", name: "Done", type: "completed" };
        return data({ issueUpdate: { success: true, issue: { ...i1, state: doneState } } });
      }
    },
  });

  const { inst, cx } = mountView(Linear);
  await flushTasks(activeHarness);

  // 1. Multi-team initiative drill-down keeps BOTH teams' issues visible.
  inst.openInitiativeProjectIssues(inst.metas.personal.allProjects.find((p) => p.id === "pr-shared"), cx);
  assert.equal(inst.teamId, "all");
  const drillTree = inst.render(cx);
  assert.ok(findById(drillTree, "issue-i-t1"));
  assert.ok(findById(drillTree, "issue-i-t2"));

  // 2. Peer instance seeds active team from owner and stays in sync on team + project switch.
  const { inst: peer, cx: peerCx } = mountView(Linear);
  assert.equal(peer.effectiveTeamId("personal"), "all");
  inst.selectTeamSection("plt", "list", cx);
  assert.equal(peer.effectiveTeamId("personal"), "plt");
  inst.pickListProject("Shared Rollout", "all", cx, "pr-shared");
  assert.equal(peer.effectiveTeamId("personal"), "plt");
  assert.ok(findById(peer.render(peerCx), "issue-i-t2"));

  // 3. Mutating an issue in a live saved view preserves remaining items without empty flash and triggers immediate refetch.
  inst.selectTeamSection(t1.id, "views", cx);
  clickNode(inst.render(cx), "custom-view-v-live", cx);
  await flushTasks(activeHarness);
  assert.equal(viewFetches, 1);
  assert.ok(findById(inst.render(cx), "issue-i-t1"));
  assert.ok(findById(inst.render(cx), "issue-i-t2"));
  inst.completeIssue(inst.issues.find((i) => i.id === "i-t1"), cx);
  await flushTasks(activeHarness);
  assert.equal(viewFetches, 2);
  const viewTextAfter = collectText(findById(inst.render(cx), "linear-view-detail-scroll")).join(" ");
  assert.doesNotMatch(viewTextAfter, /No items in this view/);
  assert.ok(findById(inst.render(cx), "issue-i-t2"));
  assert.equal(findById(inst.render(cx), "issue-i-t1"), null);

  // 4. Revoked/failed customViews access displays "Saved views unavailable" instead of "No saved views".
  viewsAvailable = false;
  inst.refresh(cx);
  await flushTasks(activeHarness);
  inst.selectTeamSection(t1.id, "views", cx);
  const unavailText = collectText(findById(inst.render(cx), "linear-views-scroll")).join(" ");
  assert.match(unavailText, /Saved views unavailable/);
});

test("All top-level sections have three toolbar actions and an optional overlay close", async () => {
  const { inst, cx, render } = await mountProjectDetail();
  inst.metas.personal.teams[0].triageEnabled = true;
  inst.metas.personal.initiatives = [{ id: "launch", name: "Launch", projectIds: [] }];
  for (const overlay of [undefined, "test-overlay"]) {
    activeHarness.props.overlay = overlay;
    for (const section of ["home", "triage", "issues", "projects", "views", "initiatives"]) {
      navigate(inst, cx, section);
      const toolbar = findById(render(), "list-toolbar");
      assert.deepEqual(toolbar._children.map((node) => node._id), [
        "nav-drawer-toggle", "btn-new", "btn-board", "btn-refresh", ...(overlay ? ["overlay-close"] : []),
      ], section);
    }
  }
});

test("Home counts match the Issues and Projects tabs they open", async () => {
  const { inst, cx, click, render } = await mountProjectDetail();
  const node = (id) => findById(render(), id);
  const personal = inst.issues.filter((issue) => issue.ws === "personal");
  for (const issue of personal) {
    issue.stateType = "unstarted";
    issue.dueDate = issue.id === "p-1" ? "2020-01-01" : null;
  }
  navigate(inst, cx, "home");
  assert.deepEqual(collectText(node("home-issues")), ["Issues", "1 due · 3 open"]);
  inst.setProjectFilter("__none__");
  click("home-issues");
  assert.deepEqual([inst.mode, inst.status, inst.project], ["list", "due", "all"]);
  assert.ok(node("issue-p-1"));

  personal.find((issue) => issue.id === "p-1").dueDate = null;
  navigate(inst, cx, "home");
  assert.deepEqual(collectText(node("home-issues")), ["Issues", "3"]);
  click("home-issues");
  assert.equal(inst.status, "all");

  personal[0].stateType = "started";
  navigate(inst, cx, "home");
  assert.deepEqual(collectText(node("home-issues")), ["Issues", "1 active · 3 open"]);
  click("home-issues");
  assert.equal(inst.status, "doing");

  navigate(inst, cx, "home");
  assert.deepEqual(collectText(node("home-projects")), ["Projects", "2"]);
  inst.projectTab = "completed";
  click("home-projects");
  assert.equal(inst.projectTab, "active");
  inst.metas.personal.allProjects = inst.metas.personal.allProjects.map((project) => ({ ...project, statusType: "completed" }));
  navigate(inst, cx, "home");
  assert.deepEqual(collectText(node("home-projects")), ["Projects", "2"]);
  click("home-projects");
  assert.equal(inst.projectTab, "all");
  assert.ok(node("proj-row-pr-core"));
});

test("All teams Issues view excludes triage when workspace teams use Triage", async () => {
  const { inst, cx, render } = await mountProjectDetail();
  inst.metas.personal.teams[0].triageEnabled = true;
  inst.metas.personal.teams.push({ id: "t-plt", key: "PLT", name: "Platform", triageEnabled: true, states: [] });
  inst.issues.push({ ...inst.issues[0], id: "p-triage", identifier: "P-99", stateType: "triage", state: "Triage", teamId: inst.metas.personal.teams[0].id });
  inst.selectTeamSection("all", "list", cx);
  const tree = render();
  const allCount = Number(collectText(findById(tree, "status-all"))[1]);
  const sum = ["status-todo", "status-doing", "status-backlog"]
    .map((id) => Number(collectText(findById(tree, id))[1] ?? 0))
    .reduce((a, b) => a + b, 0);
  assert.equal(allCount, sum);
  assert.equal(findById(tree, "issue-p-triage"), null);
});

function assertAcrylicGrain(drawer, glass) {
  const [grain, highlight] = drawer._children;
  assert.equal(grain.tag, "v_flex");
  assert.equal(grain._children.length, 8);
  for (const tile of grain._children) {
    assert.equal(tile.tag, "image");
    assert.equal(tile._image, "mods/linear/assets/acrylic-grain.png");
  }
  for (const layer of [grain, ...grain._children]) {
    assert.equal(layer._onClick, null);
    assert.equal(layer._onMouseDown, null);
  }
  assert.equal(highlight._bg, glass.specular);
}

test("Glass drawers adapt to light themes, solve dark team icons, and preserve focus/badge/border tokens", async () => {
  const { inst, cx, render, click, key, open } = await mountProjectDetail();
  const lightTheme = {
    ...DEFAULT_THEME,
    background: "#faf4f7",
    surface: "#faf4f7",
    canvas: "#f3e9ef",
    chrome: "#f1e4ec",
    popover: "#f5eaf0",
    raised: "#efe1e9",
    hover: "#e8d6e0",
    selected: "#dfcad7",
    border: "#d5bccb",
    input: "#f5eaf0",
    foreground: "#2d222b",
    muted: "#6e5868",
    dim: "#927b8c",
    accent: "#d45d95",
  };
  activeHarness.theme = lightTheme;
  inst.metas.personal.teams[0].color = "#e2e2e2";
  inst.metas.personal.initiatives = [{ id: "init-1", name: "Q4", status: "Active", projects: [] }];
  inst.metas.work = { label: "Work", teams: [{ id: "t-work", key: "WRK", name: "Work", states: [] }], projects: [], allProjects: [] };
  inst.issues.push({ ...inst.issues[0], id: "w-1", ws: "work", identifier: "WRK-1", teamId: "t-work", team: "WRK" });
  const g = themmeyPalette(lightTheme).glass;

  click("nav-drawer-toggle");
  let tree = render();
  const backdrop = findById(tree, "nav-drawer-backdrop");
  const drawer = findById(backdrop, "linear-nav-drawer");
  assertGlassFill(backdrop, g.scrim);
  assertGlassFill(drawer, g.surface);
  assertAcrylicGrain(drawer, g);
  assert.equal(drawer._borderColor, g.border);
  assert.equal(findById(drawer, "nav-drawer-close")._bg, null);

  const activeIssues = findById(drawer, "nav-team-t-app-issues");
  assertGlassFill(activeIssues, g.selected);
  assert.equal(activeIssues._borderColor, g.activeBorder);

  const initBadge = findAll(findById(drawer, "nav-initiatives"), (n) => n._bg === g.badge);
  assert.equal(initBadge.length, 1);

  const teamRow = findById(drawer, "nav-team-t-app");
  assert.equal(teamRow._bg, null);
  const teamIcon = findAll(teamRow, (n) => n.tag === "svg")[0];
  assert.equal(teamIcon._textColor, g.ink("#e2e2e2", 3));

  // Focus moves cleanly onto nav-teams-header and nav-workspace-toggle with g.hover
  const focusUntil = (targetId) => {
    for (let i = 0; i < 12; i++) {
      key("up");
      const target = findById(render(), targetId);
      if (target?._bg === g.hover) return target;
    }
    return null;
  };
  assert.ok(focusUntil("nav-teams-header"), "nav-teams-header should receive glass hover focus fill");
  assert.ok(focusUntil("nav-workspace-toggle"), "nav-workspace-toggle should receive glass hover focus fill");
  click("nav-drawer-close");
  assert.equal(inst.navDrawerOpen, false);

  // Detail project pane uses matching light glass tokens with transparent resting rows and bordered active row
  open("p-1");
  await flushTasks(activeHarness);
  key("p");
  tree = render();
  const catcher = findById(tree, "detail-project-catcher");
  const pane = findById(catcher, "detail-project-pane");
  assertGlassFill(catcher, g.scrim);
  assertGlassFill(pane, g.surface);
  assertAcrylicGrain(pane, g);
  assert.equal(pane._borderColor, g.border);
  assert.equal(findById(pane, "detail-project-close")._bg, null);
  assert.equal(findById(pane, "detail-project-clear")._bg, null);
  const selectedProj = findById(pane, "detail-project-pr-core");
  assertGlassFill(selectedProj, g.selected);
  assert.equal(selectedProj._borderColor, g.activeBorder);

  // Palette memoizes across renders for the same theme and rebuilds immediately on theme token change
  const cachedPalette = inst.paletteCache;
  render();
  assert.equal(inst.paletteCache, cachedPalette);
  activeHarness.theme = { ...lightTheme, popover: "#efe0ea" };
  render();
  assert.notEqual(inst.paletteCache, cachedPalette);
});

test("Compact width, single-line projects, and group header create presets stay responsive", async () => {
  const { inst, cx, render, click } = await mountProjectDetail();
  const teamId = inst.metas.personal.teams[0].id;
  const recentDoc = { id: "doc-1", title: "Roadmap", updatedAt: "2026-12-16T00:00:00Z", ownerName: "alex" };
  inst.teamHomeCache.set(inst.resourceKey(teamId), {
    data: { sections: [], pinned: [], documents: [recentDoc] },
    loading: false,
    error: null,
    savedAt: Date.now(),
  });

  // Home document table adapts cleanly between wide (454dp) and compact (210dp) widths
  inst.selectTeamSection(teamId, "home", cx);
  let tree = render();
  assert.deepEqual(collectText(findById(tree, "home-doc-col-header")), ["Name", "Last edited", "Owner"]);
  assert.ok(collectText(findById(tree, "home-recent-doc-doc-1")).includes("alex"));
  tree._onSizeChange({ width: 210, height: 600 }, cx);
  tree = render();
  assert.deepEqual(collectText(findById(tree, "home-doc-col-header")), ["Name", "Edited"]);
  assert.equal(collectText(findById(tree, "home-recent-doc-doc-1")).includes("alex"), false);
  tree._onSizeChange({ width: 454, height: 600 }, cx);
  tree = render();
  assert.deepEqual(collectText(findById(tree, "home-doc-col-header")), ["Name", "Last edited", "Owner"]);

  // Single-line project rows (no milestone/health/priority/target) still expose inline actions when selected
  navigate(inst, cx, "projects");
  inst.metas.personal.projectStatuses = [{ id: "ps-done", name: "Completed", type: "completed" }];
  const bareProject = inst.metas.personal.allProjects.find((pr) => pr.id === "pr-core");
  bareProject.milestones = [];
  bareProject.health = null;
  bareProject.priority = 0;
  bareProject.targetDate = null;
  inst.projectSelectedIdx = 0;
  tree = render();
  const bareRow = findById(tree, "proj-row-pr-core");
  assert.equal(bareRow._children.length, 1);
  assert.ok(findById(bareRow, "proj-ext-pr-core"));
  assert.ok(findById(bareRow, "proj-complete-pr-core"));
  // At compact width (210dp), selected actions move below Line 1 so the project name stays readable
  tree._onSizeChange({ width: 210, height: 600 }, cx);
  tree = render();
  const compactBareRow = findById(tree, "proj-row-pr-core");
  assert.equal(compactBareRow._children.length, 2);
  assert.ok(findById(compactBareRow, "proj-ext-pr-core"));
  tree._onSizeChange({ width: 454, height: 600 }, cx);

  // Clicking + on a state or project group header pre-fills the matching state/project in Create form
  navigate(inst, cx, "issues");
  click("group-state");
  tree = render();
  const statePlus = findAll(tree, (el) => el._id?.startsWith("grp-new-state:"))[0];
  assert.ok(statePlus);
  click(statePlus._id);
  assert.equal(inst.mode, "create");
  assert.ok(inst.createStateId);
  inst.cancelCreateForm(cx);

  click("group-project");
  tree = render();
  const projPlus = findAll(tree, (el) => el._id?.startsWith("grp-new-proj:") && !el._id.includes("No project"))[0];
  assert.ok(projPlus);
  click(projPlus._id);
  assert.equal(inst.mode, "create");
  assert.equal(inst.createProjectId, "pr-core");
  inst.cancelCreateForm(cx);

  // Clicking + on the "No project" group clears any default space project preset
  inst.issues.push({ ...inst.issues[0], id: "no-proj-1", identifier: "APP-99", projectId: null, project: null });
  tree = render();
  const nonePlus = findById(tree, "grp-new-proj:No project");
  assert.ok(nonePlus);
  click(nonePlus._id);
  assert.equal(inst.mode, "create");
  assert.equal(inst.createProjectId, null);
  inst.cancelCreateForm(cx);

  // Project row picks the next/incomplete milestone over a done one, and Home shows "50+ members" when truncated
  bareProject.milestones = [
    { id: "m-done", name: "Phase 0", status: "done", sortOrder: 0 },
    { id: "m-next", name: "Phase 1", status: "next", sortOrder: 1 },
  ];
  navigate(inst, cx, "projects");
  const milestoneRowText = collectText(findById(render(), "proj-row-pr-core"));
  assert.ok(milestoneRowText.includes("Phase 1"));
  assert.equal(milestoneRowText.includes("Phase 0"), false);

  // Saved project view excludes completed/canceled issues from its open issue count
  const projView = { id: "pv-1", name: "All projects", modelName: "Project", teamId };
  inst.customViewCache.set(inst.resourceKey(projView.id), {
    data: { modelName: "Project", projects: [bareProject], issues: [], truncated: false },
    loading: false,
    error: null,
    savedAt: Date.now(),
  });
  const openCountBefore = inst.issues.filter((i) => i.ws === "personal" && i.projectId === "pr-core"
    && !["completed", "canceled"].includes(i.stateType)).length;
  inst.issues.push({ ...inst.issues[0], id: "done-in-core", projectId: "pr-core", stateType: "completed" });
  inst.openCustomView(projView, cx);
  const viewTree = render();
  assert.ok(findById(viewTree, "view-projects-col-header"));
  assert.ok(collectText(findById(viewTree, "proj-row-pr-core")).includes(String(openCountBefore)));

  // Multi-team project create preset preserves the active team when it belongs to the project
  const secondTeam = { id: "t-second", key: "SEC", name: "Second", states: [{ id: "st-sec-todo", name: "Todo", type: "unstarted", position: 1 }], defaultTodoStateId: "st-sec-todo" };
  inst.metas.personal.teams.push(secondTeam);
  const sharedProj = { ...bareProject, id: "pr-shared", name: "Shared", teamIds: [teamId, secondTeam.id] };
  inst.metas.personal.projects.push(sharedProj);
  inst.metas.personal.allProjects.push(sharedProj);
  inst.selectTeamSection(secondTeam.id, "list", cx);
  inst.openCreateForm(cx, { ws: "personal", project: sharedProj });
  assert.equal(inst.createTeamId, secondTeam.id);
  assert.equal(inst.createProjectId, sharedProj.id);
  inst.cancelCreateForm(cx);

  // Truncated team member lists render "50+ members" instead of an inaccurate exact count
  const activeTeam = inst.metas.personal.teams[0];
  activeTeam.memberCount = 50;
  activeTeam.membersTruncated = true;
  inst.selectTeamSection(teamId, "home", cx);
  assert.ok(collectText(findById(render(), "linear-home-scroll")).includes("50+ members"));
});

test("Issue search finds issues by number (ce-177 / 177) across filters, completed remote issues, and workspaces", async () => {
  const { inst, cx, render, click } = await mountProjectDetail();
  // Local issue in Backlog (issue-p-3 = APP-103) is hidden when filtered to Todo + project Core
  inst.status = "todo";
  inst.project = "Core";
  inst.issues.push({
    id: "ce-local-99",
    identifier: "CE-99",
    title: "Hidden in backlog and other project",
    url: "https://linear.app/acme/issue/CE-99/hidden",
    state: "Backlog",
    stateType: "backlog",
    teamId: "t-other",
    team: "CE",
    project: "Other",
    projectId: "pr-other",
    ws: "personal",
    updatedAt: "2026-12-15T00:00:00Z",
    labels: [],
  });
  click("btn-search");

  // Flexible formats find CE-99 despite Todo + Core filters
  for (const query of ["ce-99", "CE 99", "ce99", "#99"]) {
    inst.searchInput.set_value(query);
    inst.searchInput.emit("change", null, cx);
    assert.ok(findById(render(), "issue-ce-local-99"), `Expected ${query} to find CE-99 across active filters`);
  }

  // Remote lookup for a completed issue (CE-177) not in local open issues
  let resolveRemote;
  const remoteCalls = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    remoteCalls.push(body);
    if (body.query.includes("LookupIssueByTeamNumber")) {
      return await new Promise((resolve) => {
        resolveRemote = () => resolve({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            data: {
              issues: {
                nodes: [
                  {
                    id: "ce-remote-177",
                    identifier: "CE-177",
                    title: "Completed remote issue",
                    url: "https://linear.app/acme/issue/CE-177/completed-remote",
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
        });
      });
    }
    return prevFetch(_url, opts);
  };

  try {
    inst.searchInput.set_value("ce-177");
    inst.searchInput.emit("change", null, cx);
    // Submit triggers immediate lookup without waiting on timer debounce
    inst.searchInput.emit("submit", null, cx);
    assert.ok(collectText(render()).some((t) => t.includes("Searching Linear for CE-177")));
    await new Promise((r) => setImmediate(r));
    resolveRemote();
    await flushTasks(activeHarness);

    const tree = render();
    assert.ok(findById(tree, "issue-ce-remote-177"), "Expected remote completed issue CE-177 to render");
    assert.equal(findById(tree, "done-ce-remote-177"), null, "Completed remote issue must not show Mark Done");
    assert.equal(remoteCalls.length, 1);

    // Pressing Enter again opens the found remote issue's detail view
    inst.searchInput.emit("submit", null, cx);
    assert.equal(inst.mode, "detail");
    assert.equal(inst.detailIssueId, "ce-remote-177");

    // Editing a field on an already-closed remote issue keeps Detail open
    inst.patchIssueInMemory({ ...inst.lastDetailIssue, priority: 1 }, {}, cx);
    assert.equal(inst.mode, "detail");
    assert.equal(inst.detailIssueId, "ce-remote-177");
    assert.equal(inst.lastDetailIssue.priority, 1);

    // Returning to list and clearing search drops remote search state cleanly
    inst.mode = "list";
    inst.closeIssueSearch(cx);
    assert.equal(inst.remoteSearchQuery, "");
    assert.deepEqual(inst.remoteSearchIssues, []);
    assert.equal(inst.remoteSearchLoading, false);
  } finally {
    globalThis.fetch = prevFetch;
  }
});
