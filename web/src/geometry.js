// TerrorForge geometry.
//
// Builds knob and slider meshes from a preset. All units are millimetres, Z is up,
// and a control is built at value 0.5 orientation (knob indicator pointing +Y).
// blender/terrorforge/geometry.py is a line-by-line port of this file: any change
// here must be made there too, so both tools produce identical meshes.

import { marksExtent } from "./marks.js";

const TAU = Math.PI * 2;
const SIDE_ROWS = 28;
const FILLET_ROWS = 10;
const DISH_ROWS = 12;
const INDICATOR_T = 0.04; // paint thickness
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
  const sideTop = H - f;

  // bottom cap
  ringSegment(body, [{ z: z0, center: true, mat: "body" }, { z: z0, pt: circle(R0), mat: "body" }], segs);

  // side + fillet + top
  const rings = [];
  for (let i = 0; i <= SIDE_ROWS; i++) {
    const z = z0 + (sideTop - z0) * i / SIDE_ROWS;
    const amp = n > 0 ? clamp((sideTop - z) / Math.max(k.knurl.fade, 1e-3), 0, 1) * k.knurl.depth : 0;
    const r = radiusAt(z);
    rings.push({ z, mat: "body", pt: circle(r, amp > 0 ? th => amp * groove(th) : null) });
  }
  const rs = radiusAt(sideTop), cx = rs - f;
  for (let i = 1; i <= FILLET_ROWS; i++) {
    const a = (Math.PI / 2) * i / FILLET_ROWS;
    rings.push({ z: sideTop + f * Math.sin(a), mat: "body", pt: circle(cx + f * Math.cos(a)) });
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

// ===== Faceplate =====
const PLATE_T = 2.0;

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

// Plate size in mm from the image size in pixels: widthPx covers the plate plus both wood sides
export function faceplateSize(fp) {
  const ds = Math.max(fp.detailScale, 0.1);
  const sw = fp.sides.enabled ? Math.max(fp.sides.width, 1) : 0;
  return { w: Math.max(fp.widthPx / ds - 2 * sw, 10), h: Math.max(fp.heightPx / ds, 10), sw };
}

function buildFaceplate(fp) {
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
  let screws = null;
  if (fp.screws.enabled) {
    screws = newPart("screws");
    const sc = fp.screws;
    const rnd = makeRandom(sc.seed);
    for (const [x, y] of screwPositions(a, b, sc.inset, sc.count)) {
      const angle = sc.randomRotation ? rnd() * Math.PI * 2 : 0;
      addScrew(screws, x, y, sc.diameter, sc.style, sc.head, angle, PLATE_T);
    }
  }
  return { parts: [plate, sides, screws].filter(p => p && p.positions.length), width: w + 2 * sw,
    length: h, height: PLATE_T + (sides ? rise : 0) };
}

// ===== Public =====
export function buildControl(preset) {
  if (preset.type === "faceplate") return buildFaceplate(preset.faceplate);
  return preset.type === "slider" ? buildSlider(preset.slider) : buildKnob(preset.knob);
}

// Frame extent (mm) of one filmstrip frame, including scale/ring marks and shadow margin
export function frameExtent(preset, built) {
  if (preset.type === "faceplate") return { w: built.width, h: built.length };
  const m = preset.export.margin;
  const [mx, my] = marksExtent(preset);
  if (preset.type === "slider") {
    return { w: 2 * Math.max(built.width / 2, mx) + 2 * m, h: Math.max(built.length + preset.slider.travel, 2 * my) + 2 * m };
  }
  const d = 2 * Math.max(built.width / 2, mx) + 2 * m;
  return { w: d, h: d };
}

// Transform for a value 0..1: knob rotation (radians, about Z) or slider offset (mm, along Y)
export function valueTransform(preset, v) {
  if (preset.type === "faceplate") return { rot: 0, y: 0 };
  if (preset.type === "slider") return { rot: 0, y: (v - 0.5) * preset.slider.travel };
  const range = preset.export.angleRange * Math.PI / 180;
  return { rot: range / 2 - range * v, y: 0 };
}
