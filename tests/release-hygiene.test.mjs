import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("package.json version matches top CHANGELOG.md release heading", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
  assert.match(pkg.version, /^\d+\.\d+\.\d+/);

  const topHeading = changelog.split(/\r?\n/).find((l) => /^##\s+\[?v?\d+\.\d+\.\d+/.test(l));
  assert.ok(topHeading, "CHANGELOG.md must start with a SemVer release heading");
  const m = /^##\s+\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(topHeading);
  assert.equal(m?.[1], pkg.version, "top CHANGELOG.md heading must match package.json version");
});

test("GitHub workflows enforce least-privilege permissions and 40-char commit-SHA pinned Actions", () => {
  const wfDir = join(ROOT, ".github", "workflows");
  assert.equal(existsSync(wfDir), true, ".github/workflows directory must exist");
  const files = readdirSync(wfDir).filter((f) => /\.ya?ml$/i.test(f));
  assert.ok(files.length > 0, "at least one workflow must exist");

  for (const file of files) {
    const text = readFileSync(join(wfDir, file), "utf8");
    assert.match(text, /(?:^|\r?\n)[ \t]*permissions\s*:/, `${file} must declare explicit permissions`);
    for (const line of text.split(/\r?\n/)) {
      if (/^[ \t]*#/.test(line)) continue;
      const m = /^[ \t]*(?:-\s*)?uses\s*:\s*([^\s#]+)/.exec(line);
      if (!m) continue;
      const ref = m[1].replace(/^['"]|['"]$/g, "");
      if (ref.startsWith("./") || ref.startsWith("docker://")) continue;
      assert.match(ref, /@[0-9a-f]{40}$/, `${file} must pin "${ref}" to a 40-char commit SHA`);
    }
  }
});
