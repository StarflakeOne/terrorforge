// TerrorForge geometry.
//
// Builds knob, slider, switch, lever and faceplate meshes from a preset. All units are millimetres, Z is up,
// and a control is built at value 0.5 orientation (knob indicator pointing +Y).
// blender/terrorforge/geometry.py is a line-by-line port of this file: any change
// here must be made there too, so both tools produce identical meshes.

import { marksExtent } from "./marks.js";
import { LIBRARY } from "./presets.js";

const TAU = Math.PI * 2;
const SIDE_ROWS = 28;
const FILLET_ROWS = 10;
const DISH_ROWS = 12;
const INDICATOR_T = 0.04; // paint thickness
const MARK_FROM = 0.62, MARK_TO = 0.92; // the cut's mark, of its depth from the top
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ===== Mesh builder =====
// A part is {name, positions:[], groups:{mat:[indices]}}. Rings form segments; each segment
// gets its own vertices so hard edges between segments shade separately.
function newPart(name) { return { name, positions: [], groups: {} }; }

function addTri(part, mat, a, b, c) {
  (part.groups[mat] = part.groups[mat] || []).push(a, b, c);
}

function addVert(part, x, y, z) {
  part.positions.push(x, y, z);
  return part.positions.length / 3 - 1;
}

// rings: [{z, mat, center?, cx?, cy?, pt(theta) -> [x, y]}]; band between ring j and j+1 uses rings[j+1].mat.
// A centre ring is a single vertex at (cx, cy), default the origin.
// Outlines run counter-clockwise seen from above; rings going up or inward give outward-facing triangles.
function ringSegment(part, rings, segs) {
  const ids = rings.map(r => {
    if (r.center) return [addVert(part, r.cx || 0, r.cy || 0, r.z)];
    const row = [];
    for (let s = 0; s < segs; s++) {
      const [x, y] = r.pt(TAU * s / segs);
      row.push(addVert(part, x, y, r.z));
    }
    return row;
  });
  for (let j = 0; j < rings.length - 1; j++) {
    const A = ids[j], B = ids[j + 1], mat = rings[j + 1].mat;
    for (let s = 0; s < segs; s++) {
      const s2 = (s + 1) % segs;
      if (A.length === 1) addTri(part, mat, A[0], B[s2], B[s]);
      else if (B.length === 1) addTri(part, mat, A[s], A[s2], B[0]);
      else { addTri(part, mat, A[s], A[s2], B[s2]); addTri(part, mat, A[s], B[s2], B[s]); }
    }
  }
}

// Axis-aligned box (separate faces for flat shading)
function addBox(part, mat, x0, x1, y0, y1, z0, z1) {
  const q = (a, b, c, d) => {
    const i = [a, b, c, d].map(p => addVert(part, p[0], p[1], p[2]));
    addTri(part, mat, i[0], i[1], i[2]); addTri(part, mat, i[0], i[2], i[3]);
  };
  q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // top
  q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // -y
  q([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]); // +y
  q([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]); // -x
  q([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]); // +x
}

const circle = (r, rib) => th => {
  const rr = rib ? r - rib(th) : r;
  return [rr * Math.cos(th), rr * Math.sin(th)];
};

// Flat disc (dot indicator)
function addDisc(part, mat, cx, cy, r, z0, z1, segs = 32) {
  const pt = th => [cx + r * Math.cos(th), cy + r * Math.sin(th)];
  ringSegment(part, [{ z: z0, pt, mat }, { z: z1, pt, mat }], segs);
  ringSegment(part, [{ z: z1, pt, mat }, { z: z1, center: true, cx, cy, mat }], segs);
}

// Rounded rectangle outline centred at (cx, cy) with half sizes a, b and corner radius rc
const roundedRect = (cx, cy, a, b, rc) => th => {
  const c = Math.cos(th), s = Math.sin(th);
  return [cx + Math.sign(c) * (a - rc) + rc * c, cy + Math.sign(s) * (b - rc) + rc * s];
};

// Box with rounded corners (plan view) and a rounded top edge
function addRoundedBox(part, mat, cx, cy, a, b, rc, z0, z1, bevel) {
  const segs = 128;
  const bv = clamp(bevel, 0, Math.min(a, b, z1 - z0) * 0.9);
  const r0 = clamp(rc, bv, Math.min(a, b));
  ringSegment(part, [{ z: z0, center: true, cx, cy, mat }, { z: z0, pt: roundedRect(cx, cy, a, b, r0), mat }], segs);
  const rings = [{ z: z0, pt: roundedRect(cx, cy, a, b, r0), mat }, { z: z1 - bv, pt: roundedRect(cx, cy, a, b, r0), mat }];
  for (let i = 1; i <= 4; i++) {
    const al = (Math.PI / 2) * i / 4;
    const k = bv - bv * Math.cos(al);
    rings.push({ z: z1 - bv + bv * Math.sin(al), pt: roundedRect(cx, cy, a - k, b - k, r0 - k), mat });
  }
  ringSegment(part, rings, segs);
  // flat top as its own segment, so its normals stay straight up
  ringSegment(part, [{ z: z1, pt: roundedRect(cx, cy, a - bv, b - bv, r0 - bv), mat }, { z: z1, center: true, cx, cy, mat }], segs);
}

// ===== Knob =====
function buildKnob(k) {
  const body = newPart("body");
  const extra = newPart("indicator");
  const R0 = k.baseDiameter / 2, R1 = k.topDiameter / 2, H = k.height;
  const f = clamp(k.fillet, 0.05, Math.min(R1 * 0.8, H * 0.5));
  const z0 = k.skirt.enabled ? k.skirt.height : 0;
  const radiusAt = z => R0 + (R1 - R0) * (z - z0) / Math.max(H - z0, 1e-6);
  const n = Math.max(0, Math.round(k.knurl.count));
  const segs = n > 0 ? n * 8 : 128;
  const groove = th => Math.pow(0.5 - 0.5 * Math.cos(n * th), 1.5);

  // a pointer cut into the cap (the TB-303's): a sloped flat facing +Y, from ind start (its chord's distance from
  // the middle at the top, of the top's radius) down to where it leaves the side (ind end, of the height from the top)
  const cut = k.indicator.style === "cut";
  const cTop = clamp(k.indicator.start, 0, 0.95) * R1;
  const cExit = Math.max(clamp(k.indicator.end, 0.05, 1) * (H - z0), 1e-3);
  const chord = z => cTop + (R0 - cTop) * (H - z) / cExit;
  const cutting = (fPt, z) => {
    if (!cut) return fPt;
    const c = chord(z);
    return th => { const [x, y] = fPt(th); return [x, Math.min(y, c)]; };
  };
  const sideTop = H - f;

  // bottom cap
  ringSegment(body, [{ z: z0, center: true, mat: "body" }, { z: z0, pt: circle(R0), mat: "body" }], segs);

  // side + fillet + top
  const rings = [];
  for (let i = 0; i <= SIDE_ROWS; i++) {
    const z = z0 + (sideTop - z0) * i / SIDE_ROWS;
    const amp = n > 0 ? clamp((sideTop - z) / Math.max(k.knurl.fade, 1e-3), 0, 1) * k.knurl.depth : 0;
    const r = radiusAt(z);
    rings.push({ z, mat: "body", pt: cutting(circle(r, amp > 0 ? th => amp * groove(th) : null), z) });
  }
  const rs = radiusAt(sideTop), cx = rs - f;
  for (let i = 1; i <= FILLET_ROWS; i++) {
    const a = (Math.PI / 2) * i / FILLET_ROWS;
    const zz = sideTop + f * Math.sin(a);
    rings.push({ z: zz, mat: "body", pt: cutting(circle(cx + f * Math.cos(a)), zz) });
  }
  const rFlat = cx;
  let indR = rFlat, indZ = H;
  if (k.insert.enabled) {
    const ri = clamp(k.insert.diameter / 2, 0.5, rFlat - 0.3);
    const zi = H - Math.max(k.insert.depth, 0);
    rings.push({ z: H, mat: "body", pt: circle(ri) });
    ringSegment(body, rings, segs);
    ringSegment(body, [{ z: H, mat: "body", pt: circle(ri) }, { z: zi, mat: "body", pt: circle(ri) }], segs);
    ringSegment(body, [{ z: zi, mat: "insert", pt: circle(ri) }, { z: zi, center: true, mat: "insert" }], segs);
    indR = ri; indZ = zi;
  } else {
    rings.push({ z: H, center: true, mat: "body" });
    ringSegment(body, rings, segs);
  }

  // skirt
  let skirt = null;
  if (k.skirt.enabled) {
    skirt = newPart("skirt");
    const Rs = Math.max(k.skirt.diameter / 2, R0 + 0.5), hs = k.skirt.height;
    const b = clamp(k.skirt.bevel, 0, Math.min(hs * 0.9, Rs - R0));
    ringSegment(skirt, [{ z: 0, center: true, mat: "skirt" }, { z: 0, pt: circle(Rs), mat: "skirt" }], 128);
    ringSegment(skirt, [
      { z: 0, pt: circle(Rs), mat: "skirt" },
      { z: hs - b, pt: circle(Rs), mat: "skirt" },
      { z: hs, pt: circle(Rs - b), mat: "skirt" },
      { z: hs, center: true, mat: "skirt" },
    ], 128);
  }

  // indicator
  const ind = k.indicator;
  const w = Math.max(ind.width, 0.05);
  let style = ind.style;
  if (style === "skirt-line" && !k.skirt.enabled) style = "line";
  if (style === "line") {
    const r0 = clamp(ind.start, 0, 1) * indR, r1 = clamp(ind.end, 0, 1) * indR;
    addBox(extra, "indicator", -w / 2, w / 2, Math.min(r0, r1), Math.max(r0, r1), indZ - 0.01, indZ + INDICATOR_T);
  } else if (style === "cut") {
    // the white mark on the cut, along its slope, toward its outer end
    const zt = H - cExit * MARK_FROM, zb = H - cExit * MARK_TO;
    const s = (R0 - cTop) / cExit;
    const ny = 1 / Math.hypot(1, s), nz = s / Math.hypot(1, s); // the cut's outward normal
    const o = INDICATOR_T;
    const q = [[-1, zt], [1, zt], [1, zb], [-1, zb]].map(([sx, z]) => addVert(extra, sx * w / 2, chord(z) + ny * o, z + nz * o));
    addTri(extra, "indicator", q[0], q[2], q[1]);
    addTri(extra, "indicator", q[0], q[3], q[2]);
  } else if (style === "dot") {
    const r = clamp((ind.start + ind.end) / 2, 0, 1) * indR;
    addDisc(extra, "indicator", 0, r, w * 0.9, indZ - 0.01, indZ + INDICATOR_T);
  } else if (style === "skirt-line") {
    const Rs = Math.max(k.skirt.diameter / 2, R0 + 0.5);
    const b = clamp(k.skirt.bevel, 0, Math.min(k.skirt.height * 0.9, Rs - R0));
    addBox(extra, "indicator", -w / 2, w / 2, R0 + 0.4, Rs - b - 0.2, k.skirt.height - 0.01, k.skirt.height + INDICATOR_T);
  }

  const radius = k.skirt.enabled ? Math.max(k.skirt.diameter / 2, R0) : R0;
  return { parts: [body, skirt, extra].filter(p => p && p.positions.length), width: radius * 2, length: radius * 2, height: H };
}

// ===== Slider =====
function superellipse(a, b, p) {
  const e = 2 / Math.max(p, 2);
  return th => {
    const c = Math.cos(th), s = Math.sin(th);
    return [a * Math.sign(c) * Math.pow(Math.abs(c), e), b * Math.sign(s) * Math.pow(Math.abs(s), e)];
  };
}

function buildSlider(sl) {
  const body = newPart("body");
  const extra = newPart("indicator");
  const H = sl.height, p = sl.squareness;
  const a0 = sl.width / 2, b0 = sl.length / 2;
  const f = clamp(sl.fillet, 0.05, Math.min(a0, b0, H) * 0.5);
  const tp = clamp(sl.taper, 0, Math.min(a0, b0) * 0.5);
  const at = z => a0 - tp * z / H, bt = z => b0 - tp * z / H;
  const segs = 160;
  const sideTop = H - f;

  ringSegment(body, [{ z: 0, center: true, mat: "body" }, { z: 0, pt: superellipse(a0, b0, p), mat: "body" }], segs);
  const rings = [];
  for (let i = 0; i <= 12; i++) {
    const z = sideTop * i / 12;
    rings.push({ z, mat: "body", pt: superellipse(at(z), bt(z), p) });
  }
  const aS = at(sideTop), bS = bt(sideTop);
  for (let i = 1; i <= FILLET_ROWS; i++) {
    const a = (Math.PI / 2) * i / FILLET_ROWS;
    const inset = f - f * Math.cos(a);
    rings.push({ z: sideTop + f * Math.sin(a), mat: "body", pt: superellipse(aS - inset, bS - inset, p) });
  }
  const aF = aS - f, bF = bS - f;
  const top = sl.top;
  const concave = top.style === "concave";
  const depth = concave ? Math.max(top.depth, 0) : 0;
  if (concave) {
    for (let i = 1; i < DISH_ROWS; i++) {
      const s = 1 - i / DISH_ROWS;
      rings.push({ z: H - depth * (1 - s * s), mat: "body", pt: superellipse(aF * s, bF * s, p) });
    }
    rings.push({ z: H - depth, center: true, mat: "body" });
  } else {
    rings.push({ z: H, center: true, mat: "body" });
  }
  ringSegment(body, rings, segs);

  // ridges
  let lineZ = H;
  if (top.style === "ridged" && top.ridges > 0) {
    const n = Math.round(top.ridges);
    const spacing = (2 * bF * 0.8) / n;
    const t = Math.min(0.9, spacing * 0.45), hgt = Math.max(top.ridgeHeight, 0.01);
    for (let i = 0; i < n; i++) {
      const y = (i - (n - 1) / 2) * spacing;
      if (Math.abs(y) < 1e-6) lineZ = H + hgt;
      addBox(body, "body", -aF * 0.88, aF * 0.88, y - t / 2, y + t / 2, H - 0.01, H + hgt);
    }
  }

  // indicator: strip across X at y = 0, following the dish
  if (sl.indicator.style === "line") {
    const w = Math.max(sl.indicator.width, 0.05), N = 24;
    const xMax = aF * 0.85;
    const zAt = x => lineZ - depth * (1 - (x / aF) ** 2) + INDICATOR_T;
    const ids = [];
    for (let i = 0; i <= N; i++) {
      const x = -xMax + 2 * xMax * i / N, z = zAt(x);
      ids.push([addVert(extra, x, -w / 2, z), addVert(extra, x, w / 2, z)]);
    }
    for (let i = 0; i < N; i++) {
      addTri(extra, "indicator", ids[i][0], ids[i + 1][0], ids[i + 1][1]);
      addTri(extra, "indicator", ids[i][0], ids[i + 1][1], ids[i][1]);
    }
  }

  return { parts: [body, extra].filter(p => p.positions.length), width: sl.width, length: sl.length, height: H };
}

// ===== Switch =====
// A slide switch's cap: a rounded block with ribs across its travel, built at its middle position.
// Vertical switches travel along Y, horizontal ones along X.
// A ridge across the switch's top at u along its travel: base t wide, hgt high, from -across to +across
function addRib(part, mat, u, t, hgt, z, across, vertical) {
  // built with the travel along Y; a horizontal switch's swaps X and Y (a mirror, so its faces turn round)
  const P = (q, w, h) => (vertical ? addVert(part, q, w, h) : addVert(part, w, q, h));
  const tri = (i, j, k) => (vertical ? addTri(part, mat, i, j, k) : addTri(part, mat, i, k, j));
  const pts = s => [P(s, u - t / 2, z), P(s, u, z + hgt), P(s, u + t / 2, z)];
  // each face its own vertices, so the ridge stays sharp
  let [A, B] = pts(-across), [A2, B2] = pts(across);
  tri(A, A2, B); tri(A2, B2, B);              // the side towards -travel
  let [, D, C] = pts(-across), [, D2, C2] = pts(across);
  tri(D, D2, C); tri(D2, C2, C);              // the side towards +travel
  [A, B, C] = pts(-across); [A2, B2, C2] = pts(across);
  tri(A, B, C); tri(A2, C2, B2);              // the ends
}

function buildSwitch(sw) {
  const body = newPart("body");
  const H = sw.height, f = clamp(sw.fillet, 0.05, Math.min(sw.width, sw.length, H) * 0.45);
  const vertical = sw.orientation !== "horizontal";
  const a = (vertical ? sw.width : sw.length) / 2, b = (vertical ? sw.length : sw.width) / 2;
  addRoundedBox(body, "body", 0, 0, a, b, f, 0, H, f);
  const n = Math.max(0, Math.round(sw.ribs));
  if (n > 0) {
    // ribs spread over the flat top, across the travel: ridges with sloped sides, so the light catches one
    // side and not the other and they read from straight above
    const along = (vertical ? b : a) - f, across = (vertical ? a : b) - f;
    const spacing = (2 * along) / n, t = spacing * 0.9, hgt = Math.max(sw.ribHeight, 0.01);
    for (let i = 0; i < n; i++) addRib(body, "body", (i - (n - 1) / 2) * spacing, t, hgt, H - 0.01, across, vertical);
  }
  return { parts: [body], width: 2 * a, length: 2 * b, height: H + Math.max(sw.ribHeight, 0) };
}

// ===== Lever =====
// A bender lever: an arm standing on a drum that turns about an axis along Y, under the plate.
// Built round its pivot (the drum's axis at the origin); valueTransform lifts it so the drum's top
// stands drumRise above the plate, and tilts the arm about the axis. The drum is only the part above the
// plate and does not turn (a round drum looks the same turned): a part marked fixed takes the lift, not the tilt.
function addDrum(part, mat, r, zCut, y0, y1, segs) {
  const t0 = Math.asin(clamp(zCut / r, -1, 1)), t1 = Math.PI - t0;
  const arc = [...Array(segs + 1).keys()].map(i => { const t = t0 + ((t1 - t0) * i) / segs; return [r * Math.cos(t), r * Math.sin(t)]; });
  const row = y => arc.map(([x, z]) => addVert(part, x, y, z));
  const A = row(y0), B = row(y1);
  for (let i = 0; i < segs; i++) {
    addTri(part, mat, A[i], B[i], B[i + 1]); addTri(part, mat, A[i], B[i + 1], A[i + 1]);
  }
  // end caps: the circular segment above the cut, fanned from the middle of its chord
  for (const [y, front] of [[y0, true], [y1, false]]) {
    const ids = row(y), c = addVert(part, 0, y, zCut);
    for (let i = 0; i < segs; i++) {
      if (front) addTri(part, mat, ids[i], ids[i + 1], c); else addTri(part, mat, ids[i + 1], ids[i], c);
    }
  }
}

function buildLever(lv) {
  const body = newPart("body"), drum = newPart("insert");
  drum.fixed = true;
  const R = Math.max(lv.drumRadius, 1), rise = clamp(lv.drumRise, 0, R);
  addDrum(drum, "insert", R, R - rise, -lv.drumLength / 2, lv.drumLength / 2, 96);
  const f = clamp(lv.fillet, 0.05, Math.min(lv.armWidth, lv.armThickness) * 0.45);
  addRoundedBox(body, "body", 0, 0, lv.armWidth / 2, lv.armThickness / 2, f, R - 0.5, R + lv.armLength, f);
  const reach = R + lv.armLength, half = (lv.angleRange * Math.PI) / 360;
  const swing = 2 * reach * Math.sin(half) + lv.armWidth;
  const chord = 2 * Math.sqrt(Math.max(0, R * R - (R - rise) ** 2));
  return { parts: [drum, body], width: Math.max(swing, chord), length: Math.max(lv.drumLength, lv.armThickness),
    height: rise + lv.armLength };
}

// ===== Faceplate =====
export const PLATE_T = 2.0;

// Deterministic random numbers (Park-Miller), identical in geometry.py
function makeRandom(seed) {
  let state = (Math.abs(Math.round(seed)) % 2147483646) + 1;
  return () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
}

// Prism from a polygon that is star-shaped around (cx, cy): fan top + side walls
function addPrism(part, mat, cx, cy, pts, z0, z1) {
  const n = pts.length;
  const top = pts.map(([x, y]) => addVert(part, x, y, z1));
  const c = addVert(part, cx, cy, z1);
  for (let i = 0; i < n; i++) addTri(part, mat, top[i], top[(i + 1) % n], c);
  for (let i = 0; i < n; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % n];
    const q = [addVert(part, ax, ay, z0), addVert(part, bx, by, z0), addVert(part, bx, by, z1), addVert(part, ax, ay, z1)];
    addTri(part, mat, q[0], q[1], q[2]); addTri(part, mat, q[0], q[2], q[3]);
  }
}

// Points of a w x h rectangle centred at (cx, cy) rotated by angle (counter-clockwise order)
function rectPts(cx, cy, w, h, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
    .map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}

// Head profiles: [radius factor, height] rings from the plate up, then the top height
const HEADS = {
  cylinder: { rings: [[0.85, 0], [0.85, 1.0], [0.78, 1.1], [0.5, 1.2]], top: 1.24 },
  domed: { rings: [[1, 0], [1, 0.3], [0.75, 0.5], [0.4, 0.6]], top: 0.62 },
  flat: { rings: [[1, 0], [0.97, 0.06], [0.6, 0.12]], top: 0.14 },
};

function addScrew(part, x, y, d, style, head, angle, z) {
  const r = d / 2, H = HEADS[head] || HEADS.domed;
  const ring = (rr, zz) => ({ z: zz, mat: "screw", pt: th => [x + rr * Math.cos(th), y + rr * Math.sin(th)] });
  ringSegment(part, [...H.rings.map(([f, h]) => ring(r * f, z + h)), { z: z + H.top, center: true, cx: x, cy: y, mat: "screw" }], 48);
  // drive recess: dark slab sitting just into the head top
  const z0 = z + H.top - 0.22, z1 = z + H.top + 0.04;
  const L = d * 0.62, w = d * 0.14;
  const rect = (rw, rh, a) => addPrism(part, "recess", x, y, rectPts(x, y, rw, rh, a), z0, z1);
  if (style === "slot") rect(L, w, angle);
  else if (style === "cross" || style === "pozidriv") {
    rect(L, w, angle);
    rect(L, w, angle + Math.PI / 2);
    if (style === "pozidriv") {
      for (let k = 0; k < 4; k++) {
        const a = angle + Math.PI / 4 + (k * Math.PI) / 2;
        const off = d * 0.16;
        addPrism(part, "recess", x + off * Math.cos(a), y + off * Math.sin(a),
          rectPts(x + off * Math.cos(a), y + off * Math.sin(a), d * 0.12, d * 0.04, a), z0, z1);
      }
    }
  } else if (style === "square") rect(d * 0.34, d * 0.34, angle);
  else if (style === "hex") {
    const pts = [];
    for (let k = 0; k < 6; k++) pts.push([x + d * 0.25 * Math.cos(angle + (k * Math.PI) / 3), y + d * 0.25 * Math.sin(angle + (k * Math.PI) / 3)]);
    addPrism(part, "recess", x, y, pts, z0, z1);
  } else if (style === "torx" || style === "torx-security") {
    const pts = [];
    for (let k = 0; k < 48; k++) {
      const a = (k * Math.PI * 2) / 48;
      const rr = d * (0.21 + 0.055 * Math.cos(6 * a));
      pts.push([x + rr * Math.cos(a + angle), y + rr * Math.sin(a + angle)]);
    }
    addPrism(part, "recess", x, y, pts, z0, z1);
    if (style === "torx-security") addDisc(part, "screw", x, y, d * 0.06, z0, z1 + 0.02, 16);
  }
}

// Screw positions: corners, plus evenly spaced extra screws along the long edges (6 or 8 in total)
function screwPositions(a, b, ins, count) {
  const ex = a - ins, ey = b - ins;
  const pts = [[-ex, -ey], [ex, -ey], [ex, ey], [-ex, ey]];
  const extra = count >= 8 ? 2 : count >= 6 ? 1 : 0;
  for (let i = 1; i <= extra; i++) {
    const t = -1 + (2 * i) / (extra + 1);
    for (const side of [-1, 1]) pts.push(a >= b ? [t * ex, side * ey] : [side * ex, t * ey]);
  }
  return pts;
}

// ===== Faceplate formats =====
// Rack formats follow a 19-inch rack: 482.6 mm wide, 44.45 mm per rack unit.
// Rack Extension images are 3770 px wide and 345 px per rack unit (max 9U).
export const RACK_W = 482.6, RACK_U = 44.45, RE_WIDTH = 3770, RE_UNIT = 345;

// Faceplate settings with the size fields filled in from the format (rack formats have no wood sides)
export function faceplateNormalize(fp) {
  if (fp.format === "rack-extension") {
    const u = clamp(Math.round(fp.units), 1, 9);
    return { ...fp, units: u, widthPx: RE_WIDTH, heightPx: RE_UNIT * u, detailScale: RE_WIDTH / RACK_W,
      sides: { ...fp.sides, enabled: false } };
  }
  if (fp.format === "rack-19") {
    const u = clamp(Math.round(fp.units), 1, 12);
    const w = Math.max(Math.round(fp.widthPx), 100);
    return { ...fp, units: u, widthPx: w, heightPx: Math.round((w * RACK_U * u) / RACK_W), detailScale: w / RACK_W,
      sides: { ...fp.sides, enabled: false } };
  }
  return fp;
}

// Plate size in mm from the image size in pixels: widthPx covers the plate plus both wood sides
export function faceplateSize(fp) {
  const ds = Math.max(fp.detailScale, 0.1);
  const sw = fp.sides.enabled ? Math.max(fp.sides.width, 1) : 0;
  return { w: Math.max(fp.widthPx / ds - 2 * sw, 10), h: Math.max(fp.heightPx / ds, 10), sw };
}

// Rack mounting slots: x centres 8.75 mm in from each side; 1U one slot per side, 2-4U two, 5U+ three
function rackSlots(fp, w, h) {
  const k = w / RACK_W, unitH = h / fp.units;
  const x = w / 2 - 8.75 * k;
  const top = h / 2 - 6.35 * (unitH / RACK_U);
  const ys = fp.units === 1 ? [0] : fp.units >= 5 ? [top, 0, -top] : [top, -top];
  const out = [];
  for (const y of ys) out.push([-x, y], [x, y]);
  return { slots: out, slotW: 10 * k, slotH: 6.4 * k };
}

// Stadium (rounded slot) outline centred at (cx, cy), counter-clockwise
function stadiumPts(cx, cy, w, h) {
  const r = h / 2, c = w / 2 - r, pts = [];
  for (let i = 0; i <= 12; i++) { const a = -Math.PI / 2 + (Math.PI * i) / 12; pts.push([cx + c + r * Math.cos(a), cy + r * Math.sin(a)]); }
  for (let i = 0; i <= 12; i++) { const a = Math.PI / 2 + (Math.PI * i) / 12; pts.push([cx - c + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}

// Free screws from layout items (pixel positions, optional mirroring) in plate millimetres
export function freeScrewPositions(fp) {
  const ds = Math.max(fp.detailScale, 0.1), out = [];
  for (const it of fp.items || []) {
    if (it.kind !== "screw") continue;
    const x = (it.x - fp.widthPx / 2) / ds, y = (fp.heightPx / 2 - it.y) / ds;
    const pts = [[x, y]];
    const mh = it.mirror === "horizontal" || it.mirror === "both", mv = it.mirror === "vertical" || it.mirror === "both";
    if (mh && Math.abs(x) > 1e-6) pts.push([-x, y]);
    if (mv && Math.abs(y) > 1e-6) pts.push([x, -y]);
    if (mh && mv && Math.abs(x) > 1e-6 && Math.abs(y) > 1e-6) pts.push([-x, -y]);
    out.push(...pts);
  }
  return out;
}

function buildFaceplate(fpIn) {
  const fp = faceplateNormalize(fpIn);
  const plate = newPart("plate");
  const { w, h, sw } = faceplateSize(fp);
  const a = w / 2, b = h / 2;
  addRoundedBox(plate, "plate", 0, 0, a, b, fp.cornerRadius, 0, PLATE_T, fp.bevel);
  let sides = null;
  const rise = Math.max(fp.sides.height, 0);
  if (fp.sides.enabled) {
    sides = newPart("sides");
    for (const sx of [-1, 1]) {
      addRoundedBox(sides, "wood", sx * (a + sw / 2), 0, sw / 2, b, Math.min(1.5, sw / 2), 0, PLATE_T + rise, 1.0);
    }
  }
  const screws = newPart("screws");
  const sc = fp.screws;
  const rnd = makeRandom(sc.seed);
  const turn = () => (sc.randomRotation ? rnd() * Math.PI * 2 : 0);
  if (sc.enabled) {
    for (const [x, y] of screwPositions(a, b, sc.inset, sc.count)) addScrew(screws, x, y, sc.diameter, sc.style, sc.head, turn(), PLATE_T);
  }
  if (fp.format !== "custom" && fp.rack.ears) {
    const { slots, slotW, slotH } = rackSlots(fp, w, h);
    for (const [x, y] of slots) {
      addPrism(plate, "recess", x, y, stadiumPts(x, y, slotW, slotH), PLATE_T - 0.2, PLATE_T + 0.03);
      if (fp.rack.rackScrews) addScrew(screws, x, y, fp.rack.rackScrewDiameter, sc.style, sc.head, turn(), PLATE_T);
    }
  }
  for (const [x, y] of freeScrewPositions(fp)) addScrew(screws, x, y, sc.diameter, sc.style, sc.head, turn(), PLATE_T);
  return { parts: [plate, sides, screws].filter(p => p && p.positions.length), width: w + 2 * sw,
    length: h, height: PLATE_T + (sides ? rise : 0) };
}

// ===== Public =====
export function buildControl(preset) {
  if (preset.type === "faceplate") return buildFaceplate(preset.faceplate);
  if (preset.type === "switch") return buildSwitch(preset.switch);
  if (preset.type === "lever") return buildLever(preset.lever);
  return preset.type === "slider" ? buildSlider(preset.slider) : buildKnob(preset.knob);
}

// Frames in a filmstrip: one per position for a switch, otherwise the export setting
export function frameCount(preset) {
  if (preset.type === "switch") return clamp(Math.round(preset.switch.positions), 2, 5);
  return preset.export.frames;
}

// How far the key light throws the control's shadow (mm), so the frame margin can hold it
export function shadowReach(preset, built) {
  const L = LIBRARY.lighting[preset.lighting.preset] || LIBRARY.lighting.studio;
  const [dx, dy, dz] = L.key.dir;
  return (built.height * Math.hypot(dx, dy)) / dz + 1 + L.key.softness * 1.5;
}

// Frame extent (mm) of one filmstrip frame, including scale/ring marks and shadow margin
export function frameExtent(preset, built) {
  if (preset.type === "faceplate") return { w: built.width, h: built.length };
  const m = preset.export.shadow ? Math.max(preset.export.margin, shadowReach(preset, built)) : preset.export.margin;
  const [mx, my] = marksExtent(preset);
  if (preset.type === "slider") {
    return { w: 2 * Math.max(built.width / 2, mx) + 2 * m, h: Math.max(built.length + preset.slider.travel, 2 * my) + 2 * m };
  }
  if (preset.type === "switch") {
    const vertical = preset.switch.orientation !== "horizontal", tr = preset.switch.travel;
    const w = Math.max(built.width + (vertical ? 0 : tr), 2 * mx), h = Math.max(built.length + (vertical ? tr : 0), 2 * my);
    return { w: w + 2 * m, h: h + 2 * m };
  }
  if (preset.type === "lever") return { w: Math.max(built.width, 2 * mx) + 2 * m, h: Math.max(built.length, 2 * my) + 2 * m };
  const d = 2 * Math.max(built.width / 2, mx) + 2 * m;
  return { w: d, h: d };
}

// Transform for a value 0..1: rot (radians, about Z: knobs), x / y (mm: sliders, switches), z (mm: the lever's
// pivot under the plate) and tilt (radians, about the Y axis through the pivot: the lever, value 0 leaning left).
// Parts marked fixed take x, y and z only.
export function valueTransform(preset, v) {
  const t = { rot: 0, x: 0, y: 0, z: 0, tilt: 0 };
  if (preset.type === "faceplate") return t;
  if (preset.type === "slider") return { ...t, y: (v - 0.5) * preset.slider.travel };
  if (preset.type === "switch") {
    const n = frameCount(preset), u = Math.round(clamp(v, 0, 1) * (n - 1)) / (n - 1);
    const off = (u - 0.5) * preset.switch.travel;
    return preset.switch.orientation === "horizontal" ? { ...t, x: off } : { ...t, y: off };
  }
  if (preset.type === "lever") {
    const lv = preset.lever;
    const R = Math.max(lv.drumRadius, 1);
    return { ...t, z: clamp(lv.drumRise, 0, R) - R, tilt: (v - 0.5) * (lv.angleRange * Math.PI) / 180 };
  }
  const range = preset.export.angleRange * Math.PI / 180;
  return { ...t, rot: range / 2 - range * v };
}
