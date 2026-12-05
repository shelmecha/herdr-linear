// Adapted from dantech99/herdr-linear & obrunogonzaga/herdr-mods (MIT) for Windows, macOS & Linux.
import { exec, window } from "herdr";

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const PI_THINKING = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

async function runCli(command, args, on) {
  let r;
  try {
    r = await exec(command, args, { on, timeout: 10_000 });
  } catch {
    r = null;
  }
  if ((!r || r.code !== 0) && (Boolean(on) || window()?.platform !== "windows")) {
    r = await exec(
      "sh",
      ["-c", '"${SHELL:-sh}" -ic \'exec "$@"\' -- "$@"', "--", command, ...args],
      { on, timeout: 10_000 },
    ).catch(() => null);
  }
  if (!r || r.code !== 0) {
    throw new Error((r?.stderr || r?.stdout || "").trim().split(/\r?\n/)[0] || `${command} failed`);
  }
  return r.stdout;
}

export function parseCodexModels(out) {
  return (JSON.parse(out).models ?? [])
    .filter((m) => m.visibility === "list")
    .map((m) => ({
      id: m.slug,
      label: m.display_name,
      efforts: (m.supported_reasoning_levels ?? []).map((l) => l.effort),
      effort: m.default_reasoning_level,
    }));
}

function cursorModels(out) {
  return out
    .split(/\r?\n/)
    .map((l) => /^(\S+) - (.+)$/.exec(l.trim()))
    .filter(Boolean)
    .map(([, id, label]) => ({ id, label, efforts: [] }));
}

function piModels(out) {
  return out
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 5)
    .map(([provider, model, , , thinking]) => ({
      id: `${provider}/${model}`,
      efforts: thinking === "yes" ? PI_THINKING : [],
    }));
}

function lineModels(out) {
  return out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^\S+\/\S+$/.test(l))
    .map((id) => ({ id, efforts: [] }));
}

const ADAPTERS = {
  claude: {
    models: async () => ["opus", "sonnet", "haiku"].map((id) => ({ id, efforts: CLAUDE_EFFORTS, effort: "high" })),
    flags: (model, effort) => [...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : [])],
  },
  codex: {
    models: async (on) => parseCodexModels(await runCli("codex", ["debug", "models"], on)),
    flags: (model, effort, baseRun = []) => [
      ...(baseRun.includes("--no-daemon") ? [] : ["--no-daemon"]),
      ...(model ? ["-m", model] : []),
      ...(effort ? ["-c", `model_reasoning_effort=${effort}`] : []),
    ],
  },
  antigravity: {
    models: async () => [],
    flags: () => [],
  },
  gemini: {
    models: async () => [],
    flags: (model) => (model ? ["--model", model] : []),
  },
  opencode: {
    models: async (on) => lineModels(await runCli("opencode", ["models"], on)),
    flags: (model) => (model ? ["--model", model] : []),
  },
  cursor: {
    models: async (on) => cursorModels(await runCli("cursor-agent", ["--list-models"], on)),
    flags: (model) => (model ? ["--model", model] : []),
  },
  pi: {
    models: async (on) => piModels(await runCli("pi", ["--list-models"], on)),
    flags: (model, effort) => [
      ...(model ? ["--model", model] : []),
      ...(effort ? ["--thinking", effort] : []),
    ],
  },
};

const ALIASES = { "cursor-agent": "cursor", agent: "cursor", agy: "antigravity" };

export function adapterFor(agent) {
  if (!agent) return null;
  const name = ALIASES[agent.key] ?? agent.key;
  const program = agent.run?.[0]?.replace(/\\/g, "/").split("/").pop()?.replace(/\.exe$/i, "");
  return ADAPTERS[name] ?? ADAPTERS[ALIASES[program] ?? program] ?? null;
}
