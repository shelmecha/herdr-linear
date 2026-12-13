import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODS = ["linear", "linear-agent", "linear-board"];
const PUA_RE = /[\uE000-\uF8FF]|[\u{F0000}-\u{10FFFF}]|\\u(?:[eE][0-9a-fA-F]{3}|[fF][0-8][0-9a-fA-F]{2}|\{(?:[eE][0-9a-fA-F]{3}|[fF][0-8][0-9a-fA-F]{2}|[fF][0-9a-fA-F]{4}|10[0-9a-fA-F]{4})\})/gu;

test("all Linear mod icons are self-contained SVGs with zero Nerd Font PUA dependencies", () => {
  for (const mod of MODS) {
    const modDir = path.join(ROOT, "mods", mod);
    const iconsDir = path.join(modDir, "icons");
    assert.ok(fs.existsSync(iconsDir), `${mod} missing icons/ directory`);

    for (const file of fs.readdirSync(modDir).filter((f) => f.endsWith(".js"))) {
      const src = fs.readFileSync(path.join(modDir, file), "utf8");
      assert.deepEqual(src.match(PUA_RE) ?? [], [], `${mod}/${file} must not contain PUA glyphs`);

      // Every icon("name", ...) helper call must resolve inside this mod's local icons/*.svg folder.
      for (const m of src.matchAll(/\bicon\(\s*["']([^"']+)["']/g)) {
        const svgPath = path.join(iconsDir, `${m[1]}.svg`);
        assert.ok(fs.existsSync(svgPath), `${mod}/${file} references missing icon "${m[1]}"`);
      }

      // Dynamic icon name tables (model/state/priority/project status) must point to valid local SVGs as well.
      for (const m of src.matchAll(/["'](state-[a-z-]+|prio-[a-z-]+|proj-(?:backlog|planned|started|paused|completed|canceled))["']/g)) {
        const svgPath = path.join(iconsDir, `${m[1]}.svg`);
        assert.ok(fs.existsSync(svgPath), `${mod}/${file} missing icon ${m[1]}.svg`);
      }

      // Direct svg("mods/...") calls must point inside this mod's folder (never external chrome paths).
      for (const m of src.matchAll(/\bsvg\(\s*`?["']?(mods\/[^"'`)$]+)/g)) {
        assert.ok(m[1].startsWith(`mods/${mod}/`), `${mod}/${file} must not depend on external svg "${m[1]}"`);
      }
    }

    for (const svgFile of fs.readdirSync(iconsDir).filter((f) => f.endsWith(".svg"))) {
      const content = fs.readFileSync(path.join(iconsDir, svgFile), "utf8");
      assert.doesNotMatch(content, /<polyline\b|<line\b/i, `${mod}/icons/${svgFile} should avoid <line>/<polyline> primitives`);
    }
  }
});
