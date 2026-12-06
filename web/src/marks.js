// TerrorForge marks: the printed scale and the value ring around a knob.
//
// Builds flat 2D primitives in millimetres (origin = knob centre, Y up). The renderers
// (web/src/marksCanvas.js and blender/terrorforge/marks_raster.py) only draw these primitives.
// blender/terrorforge/marks.py is a line-by-line port of this file: change both together.
//
// Primitives:
//   {kind: "circle", x, y, r, color, alpha, led, lit}         led: "on" | "off" | null (dome shading)
//   {kind: "box", x, y, w, h, angle, radius, color, alpha, lit} w along the tangent, h along the radius
//   {kind: "poly", pts, color, alpha, lit}                       convex polygon
//   {kind: "stroke", pts, width, color, alpha, lit}              polyline with round caps and joins

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ===== Vector digits =====
// Glyphs on a 0..0.6 (x) by 0..1 (y) grid, as one or more polylines.
function oval(cx, cy, rx, ry, n = 20) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (Math.PI * 2 * i) / n;
    pts.push([cx + rx * Math.sin(a), cy + ry * Math.cos(a)]);
  }
  return pts;
}
const SIX = [[0.5, 0.95], [0.3, 1.0], [0.12, 0.88], [0.04, 0.55], [0.06, 0.2], [0.2, 0.02], [0.4, 0.02],
  [0.55, 0.18], [0.56, 0.38], [0.42, 0.56], [0.25, 0.58], [0.08, 0.45]];
export const GLYPHS = {
  "0": [oval(0.3, 0.5, 0.27, 0.48)],
  "1": [[[0.15, 0.8], [0.3, 1.0], [0.3, 0.0]]],
  "2": [[[0.05, 0.78], [0.15, 0.95], [0.3, 1.0], [0.45, 0.95], [0.55, 0.78], [0.5, 0.6], [0.05, 0.0], [0.58, 0.0]]],
  "3": [[[0.05, 0.92], [0.3, 1.0], [0.52, 0.9], [0.55, 0.75], [0.45, 0.58], [0.25, 0.52], [0.45, 0.48], [0.57, 0.3],
    [0.52, 0.1], [0.3, 0.0], [0.05, 0.08]]],
  "4": [[[0.45, 0.0], [0.45, 1.0], [0.02, 0.3], [0.6, 0.3]]],
  "5": [[[0.55, 1.0], [0.1, 1.0], [0.07, 0.55], [0.3, 0.62], [0.5, 0.55], [0.58, 0.35], [0.52, 0.12], [0.3, 0.0],
    [0.05, 0.08]]],
  "6": [SIX],
  "7": [[[0.03, 1.0], [0.58, 1.0], [0.22, 0.0]]],
  "8": [oval(0.3, 0.76, 0.2, 0.24), oval(0.3, 0.27, 0.25, 0.27)],
  "9": [SIX.map(([x, y]) => [0.6 - x, 1 - y])],
  "-": [[[0.1, 0.5], [0.5, 0.5]]],
  ".": [[[0.28, 0.03], [0.32, 0.03]]],
};
const ADVANCE = 0.72;

export function formatNumber(v, decimals) {
  const s = v.toFixed(decimals);
  return s === "-0" || /^-0\.0+$/.test(s) ? s.slice(1) : s;
}

// Polylines for a text string centred at (x, y) with glyph height h
function textStrokes(text, x, y, h) {
  const w = (text.length - 1) * ADVANCE * h + 0.6 * h;
  const x0 = x - w / 2, y0 = y - h / 2;
  const out = [];
  [...text].forEach((ch, i) => {
    for (const line of GLYPHS[ch] || []) {
      out.push(line.map(([gx, gy]) => [x0 + (i * ADVANCE + gx) * h, y0 + gy * h]));
    }
  });
  return out;
}

// ===== Layout =====
export function knobEdgeRadius(k) {
  return k.skirt.enabled ? Math.max(k.skirt.diameter / 2, k.baseDiameter / 2) : k.baseDiameter / 2;
}

function radii(k) {
  const edge = knobEdgeRadius(k);
  const ring = k.ring, scale = k.scale;
  const ringInner = edge + ring.gap;
  const ringOuter = ringInner + ring.size;
  const scaleInner = (ring.enabled ? ringOuter : edge) + scale.gap;
  return { edge, ringInner, ringOuter, scaleInner, scaleOuter: scaleInner + scale.size };
}

// Outermost radius used by marks (including glow), or 0 when no marks are enabled
export function marksRadius(preset) {
  if (preset.type !== "knob") return 0;
  const k = preset.knob, r = radii(k);
  let out = 0;
  if (k.ring.enabled) out = Math.max(out, r.ringOuter + k.ring.glow * k.ring.size * 1.5);
  if (k.scale.enabled) out = Math.max(out, r.scaleOuter);
  return out;
}

// Angle (radians, counter-clockwise from +Y) for value v, matching the knob rotation
const angleAt = (preset, v) => {
  const range = (preset.export.angleRange * Math.PI) / 180;
  return range / 2 - range * v;
};
const polar = (r, a) => [-r * Math.sin(a), r * Math.cos(a)];

function arcPoints(r, a0, a1) {
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 90)) + 1);
  const pts = [];
  for (let i = 0; i < n; i++) pts.push(polar(r, a0 + ((a1 - a0) * i) / (n - 1)));
  return pts;
}

// ===== Scale =====
export function buildScale(preset) {
  if (preset.type !== "knob" || !preset.knob.scale.enabled) return [];
  const s = preset.knob.scale, r = radii(preset.knob);
  const n = Math.max(2, Math.round(s.count));
  const minor = Math.max(0, Math.round(s.minor));
  const out = [];
  const color = s.color;
  const steps = (n - 1) * (minor + 1);
  for (let i = 0; i <= steps; i++) {
    const major = i % (minor + 1) === 0;
    const a = angleAt(preset, i / steps);
    if (s.style === "ticks") {
      const len = major ? s.size : s.size * 0.55;
      const [x, y] = polar(r.scaleInner + len / 2, a);
      out.push({ kind: "box", x, y, w: major ? s.width : s.width * 0.8, h: len, angle: a, radius: 0, color, alpha: 1, lit: false });
    } else if (s.style === "dots") {
      const d = major ? s.size : s.size * 0.6;
      const [x, y] = polar(r.scaleInner + s.size / 2, a);
      out.push({ kind: "circle", x, y, r: d / 2, color, alpha: 1, led: null, lit: false });
    } else if (s.style === "triangles" && major) {
      const base = s.size * 0.9;
      const tip = polar(r.scaleInner, a);
      const [bx, by] = polar(r.scaleInner + s.size, a);
      const tx = Math.cos(a) * base / 2, ty = Math.sin(a) * base / 2;
      out.push({ kind: "poly", pts: [tip, [bx + tx, by + ty], [bx - tx, by - ty]], color, alpha: 1, lit: false });
    } else if (s.style === "numbers" && major) {
      const step = (s.numberTo - s.numberFrom) / (n - 1);
      const ints = Number.isInteger(s.numberFrom) && Number.isInteger(step);
      const v = s.numberFrom + step * (i / (minor + 1));
      const text = formatNumber(v, ints ? 0 : 1);
      const textW = (text.length - 1) * ADVANCE * s.size + 0.6 * s.size;
      // keep the text clear of the inner radius whatever its width
      const rr = r.scaleInner + Math.max(s.size, textW) / 2;
      const [x, y] = polar(rr, a);
      for (const pts of textStrokes(text, x, y, s.size)) {
        out.push({ kind: "stroke", pts, width: s.width, color, alpha: 1, lit: false });
      }
    }
  }
  return out;
}

// ===== Value ring =====
function litRange(mode, v) {
  if (mode === "bipolar") return [Math.min(v, 0.5), Math.max(v, 0.5)];
  return [0, v];
}

export function buildRing(preset, value) {
  if (preset.type !== "knob" || !preset.knob.ring.enabled) return [];
  const g = preset.knob.ring, r = radii(preset.knob);
  const v = clamp(value, 0, 1);
  const rc = r.ringInner + g.size / 2;
  const out = [];
  if (g.style === "arc") {
    const span = 1 / Math.max(1, Math.round(g.count) - 1);
    const a0 = angleAt(preset, 0), a1 = angleAt(preset, 1);
    out.push({ kind: "stroke", pts: arcPoints(rc, a0, a1), width: g.size, color: g.offColor, alpha: g.offOpacity, lit: false });
    const [lo, hi] = g.mode === "pointer" ? [clamp(v - span / 2, 0, 1), clamp(v + span / 2, 0, 1)] : litRange(g.mode, v);
    if (hi > lo + 1e-6) {
      out.push({ kind: "stroke", pts: arcPoints(rc, angleAt(preset, lo), angleAt(preset, hi)), width: g.size,
        color: g.onColor, alpha: 1, lit: true });
    }
    return out;
  }
  const n = Math.max(2, Math.round(g.count));
  const k = Math.floor(v * (n - 1) + 0.5); // nearest LED to the value
  const c = (n - 1) / 2;
  for (let i = 0; i < n; i++) {
    const lit = g.mode === "pointer" ? i === k
      : g.mode === "bipolar" ? i >= Math.min(k, c) && i <= Math.max(k, c)
      : i <= k;
    const a = angleAt(preset, i / (n - 1));
    const color = lit ? g.onColor : g.offColor, alpha = lit ? 1 : g.offOpacity;
    if (g.style === "round-leds") {
      const [x, y] = polar(rc, a);
      out.push({ kind: "circle", x, y, r: g.size / 2, color, alpha, led: lit ? "on" : "off", lit });
    } else {
      const [x, y] = polar(rc, a);
      const w = g.style === "square-leds" ? Math.max(g.width, g.size * 0.6) : g.width;
      out.push({ kind: "box", x, y, w, h: g.size, angle: a, radius: Math.min(w, g.size) * 0.15, color, alpha, lit });
    }
  }
  return out;
}

// Glow settings shared by both rasterizers (all in mm)
export function glowFor(preset) {
  const g = preset.knob.ring;
  return { sigma: g.size * 0.6, strength: Math.min(1, g.glow * 1.6), color: g.onColor };
}
