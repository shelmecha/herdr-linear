// Native Themmey (`shelmecha/themmey`) palette & WCAG contrast engine for `herdr-linear`.
// Pure, zero-mutation O(1)-per-row contrast solver across all surfaces (resting, raised, selected, input, and hover).

export const ROLE_CONTRAST = 4.5;
export const SUBTLE_CONTRAST = 4.5;
export const ACRYLIC_GRAIN_MAX_ALPHA = 8;
const SOLVER_TARGET = 4.52;

const DARK_INK_FLOOR = "#020305";
const LIGHT_INK_FLOOR = "#fcfdfe";
// Exact WCAG 4.5:1 crossover luminance between `#fcfdfe` (light ink) and `#020305` (dark ink), with margin against RGB quantization.
const POLARITY_CROSSOVER_LUM = 0.179;
const MAX_DARK_SURFACE_LUM = 0.174;
const MIN_LIGHT_SURFACE_LUM = 0.184;

export function normalizeHex(raw, fallback = "#787c99") {
  if (typeof raw !== "string") return fallback;
  const s = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{8}$/.test(s)) return s.slice(0, 7);
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return fallback;
}

function avoidPureBw(hex) {
  return hex === "#000000" ? DARK_INK_FLOOR : hex === "#ffffff" ? LIGHT_INK_FLOOR : hex;
}

export function withAlpha(hex, alpha) {
  const rgb = avoidPureBw(normalizeHex(hex, "#1e1e2e"));
  const byte = Math.round(Math.max(0, Math.min(1, Number(alpha) || 0)) * 255);
  return rgb + byte.toString(16).padStart(2, "0");
}

function parseRgb(hex) {
  const h = normalizeHex(hex);
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

function formatRgb(rgb) {
  return (
    "#" +
    rgb
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
      .join("")
  );
}

/** Blend `a` toward `b` by `t` (0..1), always returning a concrete 6-digit `#rrggbb` hex string. */
export function mix(a, b, t) {
  const A = parseRgb(a);
  const B = parseRgb(b);
  const clamped = Math.max(0, Math.min(1, Number(t) || 0));
  return formatRgb(A.map((v, i) => v + (B[i] - v) * clamped));
}

/** Shift HSL lightness by `delta` (-1..1), preserving hue and saturation (matches `themmey/hooks/theme.ts`). */
export function lightness(hex, delta) {
  const [r, g, b] = parseRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  l = Math.max(0.008, Math.min(0.992, l + delta));
  if (s === 0) return formatRgb([l * 255, l * 255, l * 255]);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    let tc = t;
    if (tc < 0) tc += 1;
    if (tc > 1) tc -= 1;
    if (tc < 1 / 6) return p + (q - p) * 6 * tc;
    if (tc < 1 / 2) return q;
    if (tc < 2 / 3) return p + (q - p) * (2 / 3 - tc) * 6;
    return p;
  };
  return formatRgb([channel(h + 1 / 3) * 255, channel(h) * 255, channel(h - 1 / 3) * 255]);
}

/** Relative WCAG luminance (0..1) of a hex color. */
export function luminance(hex) {
  const [r, g, b] = parseRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio (1..21) between two hex colors. */
export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Keeps secondary surfaces (`hover`, `raised`, `selected`, `input`, etc.) in the same polarity band as `bg`
 * so hover/input state transitions never cross into the foreground ink band or drop below 4.5:1.
 */
function normalizeSurface(raw, fallback, isDark) {
  const seed = avoidPureBw(normalizeHex(raw, fallback));
  const lum = luminance(seed);
  if (isDark && lum <= MAX_DARK_SURFACE_LUM) return seed;
  if (!isDark && lum >= MIN_LIGHT_SURFACE_LUM) return seed;

  const anchor = isDark ? DARK_INK_FLOOR : LIGHT_INK_FLOOR;
  let lo = 1;
  let hi = 100;
  let best = anchor;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cand = avoidPureBw(mix(seed, anchor, mid / 100));
    const cl = luminance(cand);
    if (isDark ? cl <= MAX_DARK_SURFACE_LUM : cl >= MIN_LIGHT_SURFACE_LUM) {
      best = cand;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return best;
}

/**
 * Binary-searches the smallest 1% lightness adjustment that meets `minContrast` against `bg`
 * (without pure `#000000` or `#ffffff`). Runs in <= 9 contrast evaluations and mutates zero state.
 */
export function readableOn(bg, color, minContrast = ROLE_CONTRAST) {
  const cleanBg = normalizeHex(bg, "#1e1e2e");
  const cleanColor = avoidPureBw(normalizeHex(color, "#8692b9"));
  const target = minContrast === ROLE_CONTRAST ? SOLVER_TARGET : minContrast;
  const isLegal = (cand) => cand !== "#000000" && cand !== "#ffffff" && contrast(cleanBg, cand) >= minContrast;
  const isTarget = (cand) => cand !== "#000000" && cand !== "#ffffff" && contrast(cleanBg, cand) >= target;
  if (isLegal(cleanColor)) return cleanColor;

  const primaryDir = luminance(cleanBg) < POLARITY_CROSSOVER_LUM ? 0.01 : -0.01;
  for (const step of [primaryDir, -primaryDir]) {
    const far = lightness(cleanColor, step * 99);
    if (!isLegal(far)) continue;
    let lo = 1;
    let hi = 99;
    let best = far;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const cand = lightness(cleanColor, step * mid);
      if (isTarget(cand) || (cand === far && isLegal(cand))) {
        best = cand;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return best;
  }
  return contrast(cleanBg, LIGHT_INK_FLOOR) >= contrast(cleanBg, DARK_INK_FLOOR) ? LIGHT_INK_FLOOR : DARK_INK_FLOOR;
}

/**
 * Solves ink strictly on the `wantLightInk` side of `worstSurface`.
 * By monotonicity of `(L_hi + 0.05) / (L_lo + 0.05)`, any ink meeting `minContrast` on `worstSurface`
 * simultaneously meets `>= minContrast` across EVERY surface in `{bg, canvas, chrome, popover, raised, hover, selected, input}`!
 */
function readableInPolarity(worstSurface, color, minContrast, wantLightInk) {
  const surfLum = luminance(worstSurface);
  const cleanColor = avoidPureBw(normalizeHex(color, wantLightInk ? LIGHT_INK_FLOOR : DARK_INK_FLOOR));
  const target = minContrast === ROLE_CONTRAST ? SOLVER_TARGET : minContrast;
  const check = (cand, thresh) =>
    cand !== "#000000" &&
    cand !== "#ffffff" &&
    (wantLightInk ? luminance(cand) > surfLum : luminance(cand) < surfLum) &&
    contrast(worstSurface, cand) >= thresh;
  if (check(cleanColor, minContrast)) return cleanColor;

  const step = wantLightInk ? 0.01 : -0.01;
  const far = lightness(cleanColor, step * 99);
  if (check(far, minContrast)) {
    let lo = 1;
    let hi = 99;
    let best = far;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const cand = lightness(cleanColor, step * mid);
      if (check(cand, target) || (cand === far && check(cand, minContrast))) {
        best = cand;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return best;
  }
  return wantLightInk ? LIGHT_INK_FLOOR : DARK_INK_FLOOR;
}

/** High-contrast foreground ink for a filled pill/CTA button (never pure #000000 or #ffffff). */
export function inkOn(fillHex, preferredInk = null) {
  const fill = normalizeHex(fillHex, "#bd93f9");
  if (preferredInk && preferredInk !== "#000000" && preferredInk !== "#ffffff") {
    const cleanPref = normalizeHex(preferredInk, "");
    if (cleanPref && cleanPref !== "#000000" && cleanPref !== "#ffffff" && contrast(fill, cleanPref) >= ROLE_CONTRAST) {
      return cleanPref;
    }
  }
  const darkTinted = mix(fill, DARK_INK_FLOOR, 0.92);
  const lightTinted = mix(fill, LIGHT_INK_FLOOR, 0.94);
  const bestTinted = contrast(fill, lightTinted) >= contrast(fill, darkTinted) ? lightTinted : darkTinted;
  if (contrast(fill, bestTinted) >= ROLE_CONTRAST) return bestTinted;
  return contrast(fill, LIGHT_INK_FLOOR) >= contrast(fill, DARK_INK_FLOOR) ? LIGHT_INK_FLOOR : DARK_INK_FLOOR;
}

function shortHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function themeSignature(rawTheme = {}) {
  const t = rawTheme && typeof rawTheme === "object" ? rawTheme : {};
  return [
    t.background,
    t.surface,
    t.canvas,
    t.chrome,
    t.popover,
    t.raised,
    t.hover,
    t.selected,
    t.border,
    t.input,
    t.foreground,
    t.muted,
    t.dim,
    t.accent,
    t.accent_foreground,
    t.blocked,
    t.done,
    t.working,
    t.ansi1,
    t.ansi2,
    t.ansi3,
    t.ansi4,
    t.ansi5,
    t.ansi6,
    t.ansi9,
    t.ansi13,
    t.ansi14,
  ]
    .map((v) => String(v ?? ""))
    .join("|");
}

function glassPalette({ isDark, bg, canvas, popover, raised, hover, selected, border, fg, muted, dim, accent, accentRaw, worstSurface, allSurfaces }) {
  const scrimRgb = isDark ? mix(canvas, DARK_INK_FLOOR, 0.35) : mix(bg, fg, 0.40);
  const scrim = withAlpha(scrimRgb, isDark ? 0.48 : 0.26);
  const surfaceRgb = isDark
    ? normalizeSurface(mix(mix(popover, raised, 0.50), accentRaw, 0.07), raised, true)
    : normalizeSurface(mix(popover, LIGHT_INK_FLOOR, 0.62), popover, false);
  const composite = (under, fill) => mix(under, fill.slice(0, 7), parseInt(fill.slice(7), 16) / 255);
  const underlays = [...new Set(allSurfaces?.length ? allSurfaces : [worstSurface, bg])];
  // Reserve contrast for the strongest pixel of acrylic-grain.png in the adverse direction.
  const grain = withAlpha(isDark ? LIGHT_INK_FLOOR : DARK_INK_FLOOR, ACRYLIC_GRAIN_MAX_ALPHA / 255);
  const inkFloor = isDark ? LIGHT_INK_FLOOR : DARK_INK_FLOOR;
  const safe = (under) => (isDark ? luminance(under) < POLARITY_CROSSOVER_LUM : luminance(under) >= POLARITY_CROSSOVER_LUM)
    && contrast(under, inkFloor) >= SOLVER_TARGET;

  // On borderline themes, adjust the actual tint by the smallest 1% step that keeps both composites readable.
  const safeFill = (rgb, alpha, fits) => {
    let fill = withAlpha(rgb, alpha);
    if (fits(fill)) return fill;
    const anchor = isDark ? DARK_INK_FLOOR : LIGHT_INK_FLOOR;
    let lo = 1;
    let hi = 100;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const candidate = withAlpha(mix(rgb, anchor, mid / 100), alpha);
      if (fits(candidate)) {
        fill = candidate;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return fill;
  };

  const scrimmed = underlays.map((under) => composite(under, scrim));
  const surface = safeFill(surfaceRgb, isDark ? 0.88 : 0.89,
    (fill) => scrimmed.every((under) => safe(composite(composite(under, fill), grain))));
  const bases = scrimmed.map((under) => composite(under, surface));
  const grainedBases = bases.map((base) => composite(base, grain));
  const overlay = (rgb, alpha, underlays = grainedBases) =>
    safeFill(rgb, alpha, (fill) => underlays.every((under) => safe(composite(under, fill))));

  const header = overlay(LIGHT_INK_FLOOR, isDark ? 0.05 : 0.28);
  const headers = bases.map((base) => composite(base, header));
  const grainedHeaders = grainedBases.map((base) => composite(base, header));
  const hoverFill = overlay(mix(hover, fg, isDark ? 0.32 : 0.18), isDark ? 0.17 : 0.20, [...grainedBases, ...grainedHeaders]);
  const selectedFill = overlay(mix(selected, fg, isDark ? 0.24 : 0.16), isDark ? 0.28 : 0.32);
  const rowStates = (surfaces) => surfaces.flatMap((base) => [composite(base, hoverFill), composite(base, selectedFill)]);
  const grainedRows = rowStates(grainedBases);
  const badge = overlay(mix(raised, fg, isDark ? 0.25 : 0.15), isDark ? 0.20 : 0.22, [...grainedBases, ...grainedRows]);
  const worst = (a, b) => (isDark ? luminance(b) > luminance(a) : luminance(b) < luminance(a)) ? b : a;
  const effectiveSurface = [
    ...bases, ...headers, ...rowStates(bases), ...bases.map((base) => composite(base, badge)),
  ].reduce(worst, worstSurface);
  // Controls in the header and badges on highlighted rows have one more layer under their ink.
  const inkSurface = [
    ...grainedBases, ...grainedHeaders, ...grainedRows,
    ...grainedHeaders.map((under) => composite(under, hoverFill)),
    ...[...grainedBases, ...grainedRows].map((under) => composite(under, badge)),
  ].reduce(worst, effectiveSurface);
  const solve = (color, minC = ROLE_CONTRAST) => {
    const ink = isDark === (luminance(effectiveSurface) < POLARITY_CROSSOVER_LUM)
      ? readableInPolarity(effectiveSurface, color, minC, isDark)
      : readableOn(effectiveSurface, color, minC);
    if (contrast(inkSurface, ink) >= minC) return ink;
    return isDark === (luminance(inkSurface) < POLARITY_CROSSOVER_LUM)
      ? readableInPolarity(inkSurface, ink, minC, isDark)
      : readableOn(inkSurface, ink, minC);
  };

  return {
    scrim, surface, header,
    border: withAlpha(mix(border, fg, isDark ? 0.48 : 0.25), isDark ? 0.38 : 0.52),
    specular: withAlpha(isDark ? fg : LIGHT_INK_FLOOR, isDark ? 0.18 : 0.72),
    divider: withAlpha(mix(border, fg, isDark ? 0.30 : 0.20), isDark ? 0.22 : 0.28),
    hover: hoverFill,
    selected: selectedFill,
    activeBorder: withAlpha(isDark ? fg : mix(border, fg, 0.25), isDark ? 0.15 : 0.34),
    badge,
    effectiveSurface,
    fg: solve(fg),
    muted: solve(muted),
    dim: solve(dim),
    accent: solve(accent),
    ink: (color, minC = ROLE_CONTRAST) => solve(color, minC),
  };
}

/**
 * Pure, zero-side-effect palette builder from Herdr's `theme()` map.
 * Precomputes multi-surface contrast roles once so per-row lookups run in O(1) without mutating any cache.
 */
export function themmeyPalette(rawTheme = {}) {
  const t = rawTheme && typeof rawTheme === "object" ? rawTheme : {};
  const sig = themeSignature(t);
  const rawBg = avoidPureBw(normalizeHex(t.surface || t.background, "#1e1e2e"));
  const isDark = luminance(rawBg) < POLARITY_CROSSOVER_LUM;
  const bg = normalizeSurface(rawBg, "#1e1e2e", isDark);

  const canvas = normalizeSurface(t.canvas, lightness(bg, isDark ? -0.02 : -0.03), isDark);
  const chrome = normalizeSurface(t.chrome, lightness(bg, isDark ? 0.02 : -0.02), isDark);
  const popover = normalizeSurface(t.popover, lightness(bg, isDark ? 0.03 : -0.02), isDark);
  const raised = normalizeSurface(t.raised, lightness(bg, isDark ? 0.05 : -0.04), isDark);
  const hover = normalizeSurface(t.hover, lightness(bg, isDark ? 0.07 : -0.06), isDark);
  const selected = normalizeSurface(t.selected, lightness(bg, isDark ? 0.11 : -0.09), isDark);
  const input = normalizeSurface(t.input || t.background, lightness(bg, isDark ? 0.02 : 0.01), isDark);
  const border = avoidPureBw(normalizeHex(t.border, lightness(bg, isDark ? 0.12 : -0.12)));

  const allSurfaces = [bg, canvas, chrome, popover, raised, hover, selected, input];
  let worstSurface = bg;
  let worstLum = luminance(bg);
  for (let i = 1; i < allSurfaces.length; i++) {
    const sl = luminance(allSurfaces[i]);
    if (isDark ? sl > worstLum : sl < worstLum) {
      worstLum = sl;
      worstSurface = allSurfaces[i];
    }
  }

  const fgRaw = normalizeHex(t.foreground, isDark ? LIGHT_INK_FLOOR : DARK_INK_FLOOR);
  const fg = readableInPolarity(worstSurface, fgRaw, ROLE_CONTRAST, isDark);
  const muted = readableInPolarity(worstSurface, t.muted || mix(bg, fg, 0.68), ROLE_CONTRAST, isDark);
  const dim = readableInPolarity(worstSurface, t.dim || mix(bg, fg, 0.56), ROLE_CONTRAST, isDark);

  const accentRaw = normalizeHex(t.accent, "#bd93f9");
  const accent = readableInPolarity(worstSurface, accentRaw, ROLE_CONTRAST, isDark);

  const ctaBg = avoidPureBw(accentRaw);
  const ctaFg = inkOn(ctaBg, t.accent_foreground);

  const redRaw = normalizeHex(t.ansi1 || t.blocked, "#ff5555");
  const greenRaw = normalizeHex(t.ansi2 || t.done, "#50fa7b");
  const yellowRaw = normalizeHex(t.ansi9 || t.ansi3 || t.working, "#f1fa8c");
  const blueRaw = normalizeHex(t.ansi4 || accentRaw, "#8be9fd");
  const purpleRaw = normalizeHex(t.ansi5 || t.ansi13 || accentRaw, "#bd93f9");
  const cyanRaw = normalizeHex(t.ansi6 || t.ansi14 || blueRaw, "#8be9fd");

  const danger = readableInPolarity(worstSurface, redRaw, ROLE_CONTRAST, isDark);
  const warning = readableInPolarity(worstSurface, yellowRaw, ROLE_CONTRAST, isDark);
  const success = readableInPolarity(worstSurface, greenRaw, ROLE_CONTRAST, isDark);
  const info = readableInPolarity(worstSurface, blueRaw, ROLE_CONTRAST, isDark);
  const purple = readableInPolarity(worstSurface, purpleRaw, ROLE_CONTRAST, isDark);
  const cyan = readableInPolarity(worstSurface, cyanRaw, ROLE_CONTRAST, isDark);

  const stateBacklog = readableInPolarity(worstSurface, t.dim || muted, SUBTLE_CONTRAST, isDark);
  const stateUnstarted = readableInPolarity(worstSurface, t.muted || fg, ROLE_CONTRAST, isDark);
  const prioLow = readableInPolarity(worstSurface, t.muted || muted, ROLE_CONTRAST, isDark);
  const prioNone = readableInPolarity(worstSurface, t.dim || dim, SUBTLE_CONTRAST, isDark);

  const knownSurfaces = new Set(allSurfaces);
  const knownInks = new Set([
    fg,
    muted,
    dim,
    accent,
    danger,
    warning,
    success,
    info,
    purple,
    cyan,
    stateBacklog,
    stateUnstarted,
    prioLow,
    prioNone,
  ]);

  const key = shortHash(
    `${sig}::${bg}|${hover}|${input}|${fg}|${muted}|${dim}|${accent}|${ctaBg}|${ctaFg}`,
  );

  const ink = (roleHex, surface = bg, minC = ROLE_CONTRAST) => {
    if (minC <= ROLE_CONTRAST && knownSurfaces.has(surface) && knownInks.has(roleHex)) {
      return roleHex;
    }
    return readableOn(surface, roleHex, minC);
  };

  const tintBg = (hex, weight = isDark ? 0.15 : 0.11, base = bg) =>
    normalizeSurface(mix(base, normalizeHex(hex, accentRaw), weight), base, isDark);
  const tintInk = (hex, weight = isDark ? 0.15 : 0.11, base = bg) => {
    const surfaceBg = tintBg(hex, weight, base);
    const sLum = luminance(surfaceBg);
    const effectiveWorst = isDark
      ? sLum > worstLum
        ? surfaceBg
        : worstSurface
      : sLum < worstLum
        ? surfaceBg
        : worstSurface;
    return readableInPolarity(effectiveWorst, normalizeHex(hex, accentRaw), ROLE_CONTRAST, isDark);
  };

  const stateColor = (stateType, stateName = "", surface = bg) => {
    const onKnown = knownSurfaces.has(surface);
    if (stateType === "triage") return onKnown ? purple : readableOn(surface, purpleRaw, ROLE_CONTRAST);
    if (stateType === "backlog") return onKnown ? stateBacklog : readableOn(surface, t.dim || muted, SUBTLE_CONTRAST);
    if (stateType === "unstarted") return onKnown ? stateUnstarted : readableOn(surface, t.muted || fg, ROLE_CONTRAST);
    if (stateType === "started") {
      const isRev = /review|qa|test|verify/i.test(String(stateName ?? ""));
      if (onKnown) return isRev ? cyan : success;
      return readableOn(surface, isRev ? cyanRaw : greenRaw, ROLE_CONTRAST);
    }
    if (stateType === "completed") return onKnown ? info : readableOn(surface, blueRaw, ROLE_CONTRAST);
    if (stateType === "canceled") return onKnown ? stateBacklog : readableOn(surface, t.dim || muted, SUBTLE_CONTRAST);
    return onKnown ? muted : readableOn(surface, muted, ROLE_CONTRAST);
  };

  const projectStatusColor = (statusType, surface = bg) => {
    const onKnown = knownSurfaces.has(surface);
    if (statusType === "backlog" || statusType === "canceled") {
      return onKnown ? stateBacklog : readableOn(surface, t.dim || muted, SUBTLE_CONTRAST);
    }
    if (statusType === "planned") return onKnown ? stateUnstarted : readableOn(surface, t.muted || fg, ROLE_CONTRAST);
    if (statusType === "started") return onKnown ? success : readableOn(surface, greenRaw, ROLE_CONTRAST);
    if (statusType === "paused") return onKnown ? warning : readableOn(surface, yellowRaw, ROLE_CONTRAST);
    if (statusType === "completed") return onKnown ? info : readableOn(surface, blueRaw, ROLE_CONTRAST);
    return onKnown ? muted : readableOn(surface, muted, ROLE_CONTRAST);
  };

  const projectHealthColor = (health, surface = bg) => {
    const onKnown = knownSurfaces.has(surface);
    if (health === "onTrack") return onKnown ? success : readableOn(surface, greenRaw, ROLE_CONTRAST);
    if (health === "atRisk") return onKnown ? warning : readableOn(surface, yellowRaw, ROLE_CONTRAST);
    if (health === "offTrack") return onKnown ? danger : readableOn(surface, redRaw, ROLE_CONTRAST);
    return onKnown ? dim : readableOn(surface, dim, SUBTLE_CONTRAST);
  };

  const priorityColor = (priority = 0, surface = bg) => {
    const onKnown = knownSurfaces.has(surface);
    if (priority === 1) return onKnown ? danger : readableOn(surface, redRaw, ROLE_CONTRAST);
    if (priority === 2) return onKnown ? warning : readableOn(surface, yellowRaw, ROLE_CONTRAST);
    if (priority === 3) return onKnown ? info : readableOn(surface, blueRaw, ROLE_CONTRAST);
    if (priority === 4) return onKnown ? prioLow : readableOn(surface, t.muted || muted, ROLE_CONTRAST);
    return onKnown ? prioNone : readableOn(surface, t.dim || dim, SUBTLE_CONTRAST);
  };

  const labelColor = (apiHex, surface = bg) => {
    if (typeof apiHex === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(apiHex.trim())) {
      const harmonized = mix(normalizeHex(apiHex), accentRaw, 0.2);
      if (knownSurfaces.has(surface)) {
        return readableInPolarity(worstSurface, harmonized, ROLE_CONTRAST, isDark);
      }
      return readableOn(surface, harmonized, ROLE_CONTRAST);
    }
    return knownSurfaces.has(surface) ? accent : readableOn(surface, accentRaw, ROLE_CONTRAST);
  };

  return {
    key,
    isDark,
    bg,
    canvas,
    chrome,
    popover,
    raised,
    hover,
    selected,
    border,
    input,
    fg,
    muted,
    dim,
    accent,
    accentRaw,
    glass: glassPalette({ isDark, bg, canvas, popover, raised, hover, selected, border, fg, muted, dim, accent, accentRaw, worstSurface, allSurfaces }),
    ctaBg,
    ctaFg,
    danger,
    warning,
    success,
    info,
    purple,
    cyan,
    ink,
    tintBg,
    tintInk,
    stateColor,
    projectStatusColor,
    projectHealthColor,
    priorityColor,
    labelColor,
  };
}
