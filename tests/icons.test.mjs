import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { ACRYLIC_GRAIN_MAX_ALPHA } from "../mods/linear/themmey.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODS = ["linear", "linear-agent", "linear-board"];
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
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

test("direct mod images resolve to bundled assets with valid PNG signatures", () => {
  const modsDir = path.join(ROOT, "mods");
  for (const mod of fs.readdirSync(modsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    const modDir = path.join(modsDir, mod.name);
    const realModDir = fs.realpathSync(modDir);
    for (const file of fs.readdirSync(modDir).filter((name) => name.endsWith(".js"))) {
      const src = fs.readFileSync(path.join(modDir, file), "utf8");
      for (const [, asset] of src.matchAll(/\bimage\(\s*["'](mods\/[^"']+)["']/g)) {
        const label = `${mod.name}/${file} image "${asset}"`;
        const assetPath = path.resolve(ROOT, asset);
        assert.ok(assetPath.startsWith(modDir + path.sep), `${label} must be inside its mod`);
        assert.ok(fs.statSync(assetPath, { throwIfNoEntry: false })?.isFile(), `${label} must be a bundled file`);
        assert.ok(fs.realpathSync(assetPath).startsWith(realModDir + path.sep), `${label} must resolve inside its mod`);
        if (path.extname(asset).toLowerCase() === ".png") {
          const buf = fs.readFileSync(assetPath);
          assert.deepEqual(buf.subarray(0, PNG_SIGNATURE.length), PNG_SIGNATURE, label);
          if (asset.endsWith("acrylic-grain.png")) {
            let off = PNG_SIGNATURE.length;
            let ihdr = null;
            const idat = [];
            while (off + 8 <= buf.length) {
              const len = buf.readUInt32BE(off);
              const type = buf.subarray(off + 4, off + 8).toString("ascii");
              const data = buf.subarray(off + 8, off + 8 + len);
              if (type === "IHDR") ihdr = data;
              else if (type === "IDAT") idat.push(data);
              else if (type === "IEND") break;
              off += 12 + len;
            }
            assert.ok(ihdr && ihdr.length === 13, `${label} missing valid IHDR`);
            const width = ihdr.readUInt32BE(0);
            const height = ihdr.readUInt32BE(4);
            assert.deepEqual([width, height, ihdr[8], ihdr[9], ihdr[12]], [256, 256, 8, 6, 0], `${label} must be 256x256 8-bit non-interlaced RGBA`);
            const raw = zlib.inflateSync(Buffer.concat(idat));
            const stride = width * 4;
            assert.equal(raw.length, height * (stride + 1), `${label} decoded scanline length mismatch`);
            const prev = Buffer.alloc(stride);
            const cur = Buffer.alloc(stride);
            let maxAlpha = 0;
            for (let y = 0; y < height; y++) {
              const filter = raw[y * (stride + 1)];
              assert.ok(filter >= 0 && filter <= 4, `${label} unsupported PNG filter ${filter}`);
              const rowOff = y * (stride + 1) + 1;
              for (let i = 0; i < stride; i++) {
                const x = raw[rowOff + i];
                const a = i >= 4 ? cur[i - 4] : 0;
                const b = prev[i];
                const c = i >= 4 ? prev[i - 4] : 0;
                let recon = x;
                if (filter === 1) recon = (x + a) & 0xff;
                else if (filter === 2) recon = (x + b) & 0xff;
                else if (filter === 3) recon = (x + ((a + b) >> 1)) & 0xff;
                else if (filter === 4) {
                  const p = a + b - c;
                  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
                  recon = (x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
                }
                cur[i] = recon;
              }
              for (let px = 0; px < width; px++) {
                const r = cur[px * 4], g = cur[px * 4 + 1], b = cur[px * 4 + 2], al = cur[px * 4 + 3];
                if (al > 0) {
                  const okRgb = (r === 252 && g === 253 && b === 254) || (r === 2 && g === 3 && b === 5);
                  assert.ok(okRgb, `${label} unexpected grain RGB (${r},${g},${b})`);
                }
                if (al > maxAlpha) maxAlpha = al;
              }
              cur.copy(prev);
            }
            assert.ok(maxAlpha > 0 && maxAlpha <= ACRYLIC_GRAIN_MAX_ALPHA, `${label} maxAlpha=${maxAlpha} must be in 1..${ACRYLIC_GRAIN_MAX_ALPHA}`);
          }
        }
      }
    }
  }
});
