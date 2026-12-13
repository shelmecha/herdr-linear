import test from "node:test";
import assert from "node:assert/strict";

import {
  ROLE_CONTRAST,
  SUBTLE_CONTRAST,
  normalizeHex,
  contrast,
  readableOn,
  themmeyPalette,
} from "../mods/linear/themmey.js";

const DRACULA_THEMMEY = {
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
  ansi13: "#ff79c6",
  ansi14: "#8be9fd",
};

const SAKURA_LIGHT_THEMMEY = {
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
  accent_foreground: "#ffffff",
  solid: "#2d222b",
  solid_foreground: "#faf4f7",
  // Even if ANSI yellow/cyan are bright pastel, themmeyPalette must darken them to >=4.5:1 on light bg!
  ansi1: "#d13b5c",
  ansi2: "#3b9c64",
  ansi3: "#f1fa8c",
  ansi4: "#4b7fd1",
  ansi5: "#9b5de5",
  ansi6: "#7de2f7",
  ansi9: "#e06c4f",
};

test("themmeyPalette enforces WCAG contrast and avoids pure #000/#fff across Dark and Light Themmey themes", () => {
  for (const [name, rawTheme] of [
    ["dracula-dark", DRACULA_THEMMEY],
    ["sakura-light", SAKURA_LIGHT_THEMMEY],
  ]) {
    const p = themmeyPalette(rawTheme);
    assert.equal(p.isDark, name === "dracula-dark");

    for (const [token, val] of Object.entries(p)) {
      if (typeof val === "string" && val.startsWith("#")) {
        assert.notEqual(val, "#000000", `${name}.${token} must not be pure #000000`);
        assert.notEqual(val, "#ffffff", `${name}.${token} must not be pure #ffffff`);
        assert.match(val, /^#[0-9a-f]{6}$/, `${name}.${token} must be a 6-digit hex color`);
      }
    }

    assert.ok(contrast(p.bg, p.danger) >= ROLE_CONTRAST, `${name} danger contrast`);
    assert.ok(contrast(p.bg, p.warning) >= ROLE_CONTRAST, `${name} warning contrast`);
    assert.ok(contrast(p.bg, p.success) >= ROLE_CONTRAST, `${name} success contrast`);
    assert.ok(contrast(p.bg, p.info) >= ROLE_CONTRAST, `${name} info contrast`);
    assert.ok(contrast(p.ctaBg, p.ctaFg) >= ROLE_CONTRAST, `${name} CTA ink contrast`);

    // Workflow states (including pale Linear yellow/gray cases) always stay readable on both dark & light themes
    assert.ok(contrast(p.bg, p.stateColor("triage", "Triage")) >= ROLE_CONTRAST);
    assert.ok(contrast(p.bg, p.stateColor("backlog", "Backlog")) >= SUBTLE_CONTRAST);
    assert.ok(contrast(p.bg, p.stateColor("unstarted", "Todo")) >= ROLE_CONTRAST);
    assert.ok(contrast(p.bg, p.stateColor("started", "In Progress")) >= ROLE_CONTRAST);
    assert.ok(contrast(p.bg, p.stateColor("started", "In Review")) >= ROLE_CONTRAST);
    assert.ok(contrast(p.bg, p.stateColor("completed", "Done")) >= ROLE_CONTRAST);
    for (const surface of [p.bg, p.hover, p.selected]) {
      assert.equal(p.stateColor("started", "In Progress", surface), p.success);
      assert.equal(p.stateColor("completed", "Done", surface), p.info);
    }
    const customSurface = "#767676";
    assert.equal(p.stateColor("started", "In Progress", customSurface), readableOn(customSurface, rawTheme.ansi2, ROLE_CONTRAST));
    assert.equal(p.stateColor("started", "In Review", customSurface), readableOn(customSurface, rawTheme.ansi6, ROLE_CONTRAST));
    assert.equal(p.stateColor("completed", "Done", customSurface), readableOn(customSurface, rawTheme.ansi4, ROLE_CONTRAST));

    // Tinted pills maintain >=4.5:1 between tintInk and tintBg
    for (const sem of [p.accentRaw, p.danger, p.warning, p.success]) {
      const pillBg = p.tintBg(sem);
      const pillInk = p.tintInk(sem);
      assert.ok(contrast(pillBg, pillInk) >= ROLE_CONTRAST, `${name} pill contrast for ${sem}`);
    }

    // Custom Linear label colors (#e2e2e2 pale gray, #f2c94c bright yellow) become readable on light & dark
    assert.ok(contrast(p.bg, p.labelColor("#e2e2e2")) >= ROLE_CONTRAST);
    assert.ok(contrast(p.bg, p.labelColor("#f2c94c")) >= ROLE_CONTRAST);
  }
});

test("themmeyPalette updates cache-busting key whenever Themmey palette changes", () => {
  const darkP = themmeyPalette(DRACULA_THEMMEY);
  const lightP = themmeyPalette(SAKURA_LIGHT_THEMMEY);
  const shiftedAccent = themmeyPalette({ ...DRACULA_THEMMEY, accent: "#50fa7b" });
  assert.notEqual(darkP.key, lightP.key);
  assert.notEqual(darkP.key, shiftedAccent.key);
  assert.equal(normalizeHex("#abc"), "#aabbcc");
  assert.equal(normalizeHex("#112233ff"), "#112233");
  assert.equal(normalizeHex("not-hex", "#282a36"), "#282a36");

  // Mid-tone gray stress test (`#000000` through `#ffffff`, including `#757575`–`#888888`) meets >= 4.5:1 everywhere!
  for (let v = 0; v <= 255; v += 17) {
    const hex = `#${v.toString(16).padStart(2, "0").repeat(3)}`;
    assert.ok(contrast(hex, readableOn(hex, hex)) >= ROLE_CONTRAST, `readableOn failed at ${hex}`);
  }
  for (const tricky of ["#757575", "#767676", "#777777", "#888888"]) {
    const tp = themmeyPalette({ surface: tricky, foreground: tricky, accent: tricky });
    assert.ok(contrast(tp.bg, tp.fg) >= ROLE_CONTRAST, `fg contrast at ${tricky}`);
    assert.ok(contrast(tp.bg, tp.danger) >= ROLE_CONTRAST, `danger contrast at ${tricky}`);
    assert.ok(contrast(tp.ctaBg, tp.ctaFg) >= ROLE_CONTRAST, `CTA contrast at ${tricky}`);
  }

  // Surface token changes (`input`, `raised`, and raw `muted`/`dim` closure inputs) always bust `p.key`
  assert.notEqual(themmeyPalette({ input: "#123456" }).key, themmeyPalette({ input: "#abcdef" }).key);
  assert.notEqual(themmeyPalette({ muted: "#000000" }).key, themmeyPalette({ muted: "#030303" }).key);

  // Pure deterministic output + adversarial mixed-polarity surfaces (`hover #888888`, `input #f5f5f5` on dark `#111111`)
  const firstTheme = { accent: "#100000" };
  assert.equal(themmeyPalette(firstTheme).key, themmeyPalette(firstTheme).key);
  assert.equal(themmeyPalette(firstTheme).accent, themmeyPalette(firstTheme).accent);

  const adversarialDark = themmeyPalette({
    surface: "#111111",
    raised: "#111111",
    hover: "#888888",
    selected: "#999999",
    input: "#f5f5f5",
    muted: "#888888",
    dim: "#777777",
  });
  for (const surf of [
    adversarialDark.bg,
    adversarialDark.raised,
    adversarialDark.hover,
    adversarialDark.selected,
    adversarialDark.input,
  ]) {
    for (const role of [
      adversarialDark.fg,
      adversarialDark.muted,
      adversarialDark.dim,
      adversarialDark.accent,
      adversarialDark.stateColor("backlog", "Backlog", surf),
      adversarialDark.priorityColor(4, surf),
    ]) {
      assert.ok(
        contrast(surf, role) >= ROLE_CONTRAST,
        `Adversarial dark contrast failed: ${role} on ${surf} = ${contrast(surf, role).toFixed(2)}`,
      );
    }
  }

  // `dim`, `muted`, and `fg` meet >= 4.5:1 on `bg`, and `p.ink(role, surface)` meets >= 4.5:1 on every surface!
  const fallbackP = themmeyPalette({});
  assert.ok(contrast(fallbackP.bg, fallbackP.dim) >= ROLE_CONTRAST);
  assert.ok(contrast(fallbackP.bg, fallbackP.muted) >= ROLE_CONTRAST);
  for (const surf of [
    fallbackP.bg,
    fallbackP.raised,
    fallbackP.hover,
    fallbackP.selected,
    fallbackP.input,
    fallbackP.chrome,
    fallbackP.popover,
    fallbackP.canvas,
  ]) {
    assert.ok(contrast(surf, fallbackP.ink(fallbackP.dim, surf)) >= ROLE_CONTRAST, `ink(dim) >= 4.5:1 on ${surf}`);
    assert.ok(contrast(surf, fallbackP.ink(fallbackP.muted, surf)) >= ROLE_CONTRAST, `ink(muted) >= 4.5:1 on ${surf}`);
    assert.ok(contrast(surf, fallbackP.ink(fallbackP.fg, surf)) >= ROLE_CONTRAST, `ink(fg) >= 4.5:1 on ${surf}`);
  }

  // Solarized Dark (`#002b36`) `tintInk` maintains >= 4.5:1 on BOTH its tinted pill surface AND `p.hover`!
  const solarized = themmeyPalette({
    surface: "#002b36",
    chrome: "#073642",
    hover: "#194854",
    accent: "#268bd2",
  });
  const wsTintInk = solarized.tintInk(solarized.accentRaw, 0.14, solarized.chrome);
  const scopeTintInk = solarized.tintInk(solarized.accentRaw);
  assert.ok(contrast(solarized.hover, wsTintInk) >= ROLE_CONTRAST, `ws-toggle tintInk on p.hover >= 4.5`);
  assert.ok(contrast(solarized.hover, scopeTintInk) >= ROLE_CONTRAST, `scope-toggle tintInk on p.hover >= 4.5`);

  // Crossover-boundary surface (`#d128a8`, lum ~0.18) maintains strictly >= 4.5:1 across all roles & surfaces without rounding underflow
  const boundary = themmeyPalette({ surface: "#d128a8" });
  for (const role of [boundary.fg, boundary.muted, boundary.dim, boundary.accent, boundary.success, boundary.danger]) {
    assert.ok(contrast(boundary.bg, role) >= ROLE_CONTRAST, `#d128a8 contrast for ${role}`);
  }
  assert.ok(contrast(themmeyPalette(null).bg, themmeyPalette(null).fg) >= ROLE_CONTRAST);

  // QBasic / PowerShell / Command Prompt colored surfaces preserve >= 4.5:1 contrast across all semantic roles and surfaces
  const qbasic = themmeyPalette({
    surface: "#0000aa",
    chrome: "#000084",
    raised: "#003f9e",
    hover: "#003899",
    selected: "#006a8e",
    input: "#000077",
    foreground: "#ffffff",
    muted: "#d0d8f0",
    dim: "#8da6ec",
    accent: "#ffff55",
    ansi1: "#ff6b6b",
    ansi2: "#4ce86a",
    ansi3: "#ffbe44",
    ansi4: "#6ea8ff",
    ansi5: "#ee77ff",
    ansi6: "#3ce6e6",
    ansi9: "#ff8888",
  });
  for (const surf of [qbasic.bg, qbasic.chrome, qbasic.raised, qbasic.hover, qbasic.selected, qbasic.input]) {
    for (const role of [qbasic.fg, qbasic.muted, qbasic.dim, qbasic.accent, qbasic.danger, qbasic.warning, qbasic.success, qbasic.info]) {
      assert.ok(contrast(surf, role) >= ROLE_CONTRAST, `qbasic ${role} on ${surf}`);
    }
  }
});

test("projectStatusColor and projectHealthColor enforce WCAG >= 4.5:1 across dark, light, and custom surfaces", () => {
  const statusTypes = ["backlog", "planned", "started", "paused", "completed", "canceled", "unknown"];
  const healths = ["onTrack", "atRisk", "offTrack", null, "unknown"];

  for (const [name, rawTheme] of [
    ["dracula-dark", DRACULA_THEMMEY],
    ["sakura-light", SAKURA_LIGHT_THEMMEY],
  ]) {
    const p = themmeyPalette(rawTheme);
    for (const surface of [p.bg, p.chrome, p.raised, p.hover, p.selected, "#767676"]) {
      for (const st of statusTypes) {
        const col = p.projectStatusColor(st, surface);
        assert.notEqual(col, "#000000");
        assert.notEqual(col, "#ffffff");
        assert.ok(
          contrast(surface, col) >= ROLE_CONTRAST,
          `${name} projectStatusColor(${st}) on ${surface} = ${contrast(surface, col).toFixed(2)}`,
        );
      }
      for (const h of healths) {
        const col = p.projectHealthColor(h, surface);
        assert.notEqual(col, "#000000");
        assert.notEqual(col, "#ffffff");
        assert.ok(
          contrast(surface, col) >= ROLE_CONTRAST,
          `${name} projectHealthColor(${h}) on ${surface} = ${contrast(surface, col).toFixed(2)}`,
        );
      }
    }
    assert.equal(p.projectStatusColor("started", p.bg), p.success);
    assert.equal(p.projectStatusColor("paused", p.bg), p.warning);
    assert.equal(p.projectStatusColor("completed", p.bg), p.info);
    assert.equal(p.projectHealthColor("onTrack", p.bg), p.success);
    assert.equal(p.projectHealthColor("atRisk", p.bg), p.warning);
    assert.equal(p.projectHealthColor("offTrack", p.bg), p.danger);
  }
});
