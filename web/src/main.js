// TerrorForge web designer: live 3D preview of knobs/sliders and filmstrip export.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { buildControl, frameExtent, valueTransform } from "./geometry.js";
import { buildRing, buildScale, glowFor } from "./marks.js";
import { drawLayer } from "./marksCanvas.js";
import { DEFAULTS, LIBRARY, PRESETS, VERSION } from "./presets.js";
import { makeZip } from "./zip.js";

// ===== Preset state =====
const clone = o => JSON.parse(JSON.stringify(o));
function merge(base, over) {
  const out = clone(base);
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object"
      ? merge(out[k], v) : clone(v);
  }
  return out;
}
const getPath = (o, p) => p.split(".").reduce((a, k) => a[k], o);
function setPath(o, p, v) {
  const ks = p.split(".");
  const last = ks.pop();
  ks.reduce((a, k) => a[k], o)[last] = v;
}

let state = merge(DEFAULTS, PRESETS.find(p => p.name === "TB-303 Style") || PRESETS[0]);
let value = 0.5;

// ===== Materials =====
const MAT_SLOTS = ["body", "insert", "skirt", "indicator"];
const mats = {};
for (const slot of MAT_SLOTS) mats[slot] = new THREE.MeshPhysicalMaterial();
function syncMaterials() {
  for (const slot of MAT_SLOTS) {
    const m = state.materials[slot], mm = mats[slot];
    mm.color.setRGB(...m.color);
    mm.metalness = m.metallic;
    mm.roughness = m.roughness;
    mm.clearcoat = m.coat;
    mm.clearcoatRoughness = 0.08;
  }
}

// ===== Environment =====
// Studio gradient matching the Blender add-on's world: dark floor, dim ceiling (Z-up)
const ENV_STOPS = [[0.45, 0.015], [0.6, 0.16], [1.0, 0.5]];
function studioEnvironment() {
  const geo = new THREE.SphereGeometry(100, 64, 32);
  const pos = geo.attributes.position;
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getZ(i) / 100 + 1) / 2; // 0 = straight down, 1 = straight up
    let v = ENV_STOPS[0][1];
    for (let j = 1; j < ENV_STOPS.length; j++) {
      const [p0, v0] = ENV_STOPS[j - 1], [p1, v1] = ENV_STOPS[j];
      if (t >= p1) v = v1;
      else if (t > p0) { v = v0 + ((v1 - v0) * (t - p0)) / (p1 - p0); break; }
    }
    colors.push(v, v, v * 1.03);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  return env;
}

// ===== Scenes =====
// Two renderers: the orbit preview, and the top-down filmstrip view (also used for export).
function makeView(canvas, opts) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: !!opts.export });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(studioEnvironment(), 0.02).texture;
  const spin = new THREE.Group();
  scene.add(spin);
  const panelMat = opts.export
    ? new THREE.ShadowMaterial({ opacity: 0.5 })
    : new THREE.MeshStandardMaterial({ metalness: 0.6, roughness: 0.45 });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000), panelMat);
  panel.receiveShadow = true;
  scene.add(panel);
  const key = new THREE.DirectionalLight(0xffffff, 1);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.02;
  const fill = new THREE.DirectionalLight(0xffffff, 0.3);
  scene.add(key, key.target, fill, fill.target);
  return { renderer, scene, spin, panel, panelMat, key, fill, meshes: [] };
}

const views = {
  orbit: makeView(document.getElementById("view3d"), {}),
  top: makeView(document.getElementById("viewTop"), { export: true }),
};

const orbitCam = new THREE.PerspectiveCamera(30, 1, 1, 5000);
orbitCam.up.set(0, 0, 1);
orbitCam.position.set(0, -95, 75);
const controls = new OrbitControls(orbitCam, views.orbit.renderer.domElement);
controls.enableDamping = true;
const topCam = new THREE.OrthographicCamera(-10, 10, 10, -10, 1, 1000);
topCam.position.set(0, 0, 300);
topCam.lookAt(0, 0, 0);

let built = null;
function rebuild() {
  syncMaterials();
  built = buildControl(state);
  const geos = built.parts.map(part => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(part.positions, 3));
    const index = [];
    for (const [mat, ids] of Object.entries(part.groups)) {
      g.addGroup(index.length, ids.length, MAT_SLOTS.indexOf(mat));
      index.push(...ids);
    }
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  });
  const matList = MAT_SLOTS.map(s => mats[s]);
  for (const v of Object.values(views)) {
    v.meshes.forEach(m => { v.spin.remove(m); m.geometry.dispose(); });
    v.meshes = geos.map(g => {
      const m = new THREE.Mesh(v === views.orbit ? g : g.clone(), matList);
      m.castShadow = true;
      m.receiveShadow = true;
      v.spin.add(m);
      return m;
    });
  }
  applyLighting();
  applyValue();
  updateInfo();
}

function applyLighting() {
  const L = LIBRARY.lighting[state.lighting.preset] || LIBRARY.lighting.studio;
  const ext = frameExtent(state, built);
  const size = Math.max(ext.w, ext.h);
  for (const v of Object.values(views)) {
    const dir = new THREE.Vector3(...L.key.dir).normalize();
    v.key.position.copy(dir.multiplyScalar(size * 4));
    v.key.intensity = L.key.intensity * 2.6;
    v.key.shadow.radius = 4 + L.key.softness * 16;
    v.key.shadow.blurSamples = 16;
    const sc = v.key.shadow.camera;
    sc.left = sc.bottom = -size; sc.right = sc.top = size;
    sc.near = 1; sc.far = size * 10;
    sc.updateProjectionMatrix();
    v.fill.position.copy(new THREE.Vector3(...L.fill.dir).normalize().multiplyScalar(size * 4));
    v.fill.intensity = L.fill.intensity * 2.6;
    v.scene.environmentIntensity = L.environment;
  }
  views.orbit.panelMat.color.setRGB(...state.lighting.panelColor);
  views.top.panel.visible = state.export.shadow;
  topCam.left = -ext.w / 2; topCam.right = ext.w / 2;
  topCam.top = ext.h / 2; topCam.bottom = -ext.h / 2;
  topCam.updateProjectionMatrix();
  controls.target.set(0, 0, built.height * 0.4);
}

function applyValue() {
  const t = valueTransform(state, value);
  for (const v of Object.values(views)) {
    v.spin.rotation.z = t.rot;
    v.spin.position.y = t.y;
  }
  drawMarks();
}

// ===== Marks (scale + value ring) =====
const hasMarks = () => state.type === "knob" && (state.knob.scale.enabled || state.knob.ring.enabled);

// Draw scale and ring for value v on a canvas covering the frame extent
function paintMarks(ctx, v, layers = ["scale", "ring"]) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  if (!hasMarks()) return;
  const s = w / frameExtent(state, built).w;
  if (layers.includes("scale")) drawLayer(ctx, buildScale(state), s, w / 2, h / 2, null);
  if (layers.includes("ring")) drawLayer(ctx, buildRing(state, v), s, w / 2, h / 2, glowFor(state));
}

const marksTop = document.getElementById("viewTopMarks");
const decalCanvas = document.createElement("canvas");
decalCanvas.width = decalCanvas.height = 1024;
const decalTex = new THREE.CanvasTexture(decalCanvas);
decalTex.colorSpace = THREE.SRGBColorSpace;
const decal = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false, toneMapped: false }));
decal.position.z = 0.01;
views.orbit.scene.add(decal);

function drawMarks() {
  if (!built) return;
  paintMarks(marksTop.getContext("2d"), value);
  decal.visible = hasMarks();
  if (!decal.visible) return;
  const ext = frameExtent(state, built);
  decal.scale.set(ext.w, ext.h, 1);
  paintMarks(decalCanvas.getContext("2d"), value);
  decalTex.needsUpdate = true;
}

// ===== Render loop =====
const viewTopWrap = document.getElementById("viewTopWrap");
function resize() {
  const c = views.orbit.renderer.domElement.parentElement;
  views.orbit.renderer.setPixelRatio(devicePixelRatio);
  views.orbit.renderer.setSize(c.clientWidth, c.clientHeight, false);
  orbitCam.aspect = c.clientWidth / c.clientHeight;
  orbitCam.updateProjectionMatrix();
  sizeTopView();
}
function sizeTopView() {
  if (!built) return;
  const ext = frameExtent(state, built);
  const maxW = viewTopWrap.clientWidth - 24, maxH = viewTopWrap.clientHeight - 24;
  const s = Math.min(maxW / ext.w, maxH / ext.h);
  const w = Math.round(ext.w * s), h = Math.round(ext.h * s);
  views.top.renderer.setPixelRatio(devicePixelRatio);
  views.top.renderer.setSize(w, h);
  marksTop.width = Math.round(w * devicePixelRatio);
  marksTop.height = Math.round(h * devicePixelRatio);
  Object.assign(marksTop.style, { width: w + "px", height: h + "px" });
  drawMarks();
}
addEventListener("resize", resize);
let exporting = false;
function loop() {
  controls.update();
  views.orbit.renderer.render(views.orbit.scene, orbitCam);
  if (!exporting) views.top.renderer.render(views.top.scene, topCam);
  requestAnimationFrame(loop);
}

// ===== UI =====
const $ = id => document.getElementById(id);
const sidebar = $("sidebar");
const KNOB = p => p.type === "knob", SLIDER = p => p.type === "slider";

// [path, label, min, max, step, unit]
const SECTIONS = [
  { title: "Shape", when: KNOB, fields: [
    ["knob.baseDiameter", "Base diameter", 4, 40, 0.1, "mm"],
    ["knob.topDiameter", "Top diameter", 4, 40, 0.1, "mm"],
    ["knob.height", "Height", 2, 40, 0.1, "mm"],
    ["knob.fillet", "Edge rounding", 0.05, 5, 0.05, "mm"]] },
  { title: "Shape", when: SLIDER, fields: [
    ["slider.width", "Width", 4, 40, 0.1, "mm"],
    ["slider.length", "Length", 4, 40, 0.1, "mm"],
    ["slider.height", "Height", 2, 30, 0.1, "mm"],
    ["slider.fillet", "Edge rounding", 0.05, 5, 0.05, "mm"],
    ["slider.squareness", "Squareness", 2, 12, 0.1, ""],
    ["slider.taper", "Taper", 0, 4, 0.05, "mm"],
    ["slider.travel", "Travel", 10, 150, 1, "mm"]] },
  { title: "Knurl", when: KNOB, fields: [
    ["knob.knurl.count", "Ribs", 0, 96, 1, ""],
    ["knob.knurl.depth", "Depth", 0, 1.5, 0.01, "mm"],
    ["knob.knurl.fade", "Fade", 0.1, 6, 0.1, "mm"]] },
  { title: "Skirt", when: KNOB, toggle: "knob.skirt.enabled", fields: [
    ["knob.skirt.diameter", "Diameter", 6, 60, 0.1, "mm"],
    ["knob.skirt.height", "Height", 0.5, 10, 0.1, "mm"],
    ["knob.skirt.bevel", "Bevel", 0, 3, 0.05, "mm"]] },
  { title: "Insert", when: KNOB, toggle: "knob.insert.enabled", fields: [
    ["knob.insert.diameter", "Diameter", 1, 40, 0.1, "mm"],
    ["knob.insert.depth", "Depth", 0, 3, 0.05, "mm"]] },
  { title: "Scale", when: KNOB, toggle: "knob.scale.enabled", fields: [
    ["knob.scale.style", "Style", [["dots", "Dots"], ["numbers", "Numbers"], ["ticks", "Ticks"], ["triangles", "Triangles"]]],
    ["knob.scale.count", "Count", 2, 41, 1, ""],
    ["knob.scale.minor", "Minor marks", 0, 9, 1, "", p => ["dots", "ticks"].includes(p.knob.scale.style)],
    ["knob.scale.gap", "Gap", 0, 10, 0.05, "mm"],
    ["knob.scale.size", "Size", 0.3, 6, 0.05, "mm"],
    ["knob.scale.width", "Line width", 0.05, 2, 0.05, "mm", p => ["numbers", "ticks"].includes(p.knob.scale.style)],
    ["knob.scale.numberFrom", "From", -1000, 1000, 0.1, "", p => p.knob.scale.style === "numbers"],
    ["knob.scale.numberTo", "To", -1000, 1000, 0.1, "", p => p.knob.scale.style === "numbers"],
    ["knob.scale.color", "Color", "color"]] },
  { title: "Value Ring", when: KNOB, toggle: "knob.ring.enabled", fields: [
    ["knob.ring.style", "Style", [["arc", "Arc"], ["radial-bars", "Radial Bars"], ["round-leds", "Round LEDs"], ["square-leds", "Square LEDs"]]],
    ["knob.ring.mode", "Mode", [["bipolar", "Bipolar"], ["pointer", "Pointer"], ["unipolar", "Unipolar"]]],
    ["knob.ring.count", "Count", 2, 64, 1, ""],
    ["knob.ring.gap", "Gap", 0, 10, 0.05, "mm"],
    ["knob.ring.size", "Size", 0.2, 6, 0.05, "mm"],
    ["knob.ring.width", "Width", 0.1, 4, 0.05, "mm", p => ["radial-bars", "square-leds"].includes(p.knob.ring.style)],
    ["knob.ring.onColor", "On color", "color"],
    ["knob.ring.offColor", "Off color", "color"],
    ["knob.ring.offOpacity", "Off opacity", 0, 1, 0.01, ""],
    ["knob.ring.glow", "Glow", 0, 1, 0.01, ""]] },
  { title: "Top", when: SLIDER, fields: [
    ["slider.top.style", "Style", [["concave", "Concave"], ["flat", "Flat"], ["ridged", "Ridged"]]],
    ["slider.top.depth", "Dish depth", 0, 4, 0.05, "mm"],
    ["slider.top.ridges", "Ridges", 0, 12, 1, ""],
    ["slider.top.ridgeHeight", "Ridge height", 0.05, 3, 0.05, "mm"]] },
  { title: "Indicator", when: KNOB, fields: [
    ["knob.indicator.style", "Style", [["dot", "Dot"], ["line", "Line"], ["none", "None"], ["skirt-line", "Skirt line"]]],
    ["knob.indicator.width", "Width", 0.1, 4, 0.05, "mm"],
    ["knob.indicator.start", "Start", 0, 1, 0.01, ""],
    ["knob.indicator.end", "End", 0, 1, 0.01, ""]] },
  { title: "Indicator", when: SLIDER, fields: [
    ["slider.indicator.style", "Style", [["line", "Line"], ["none", "None"]]],
    ["slider.indicator.width", "Width", 0.1, 4, 0.05, "mm"]] },
  { title: "Materials", materials: true },
  { title: "Lighting", fields: [
    ["lighting.preset", "Preset", Object.entries(LIBRARY.lighting).map(([k, v]) => [k, v.label]).sort((a, b) => a[1].localeCompare(b[1]))],
    ["lighting.panelColor", "Preview panel", "color"]] },
  { title: "Export", fields: [
    ["export.frames", "Frames", 2, 256, 1, ""],
    ["export.angleRange", "Rotation range", 30, 360, 1, "°", KNOB],
    ["export.size", "Frame width (1x)", 16, 512, 1, "px"],
    ["export.margin", "Margin", 0, 10, 0.1, "mm"],
    ["export.scales", "Scales", "scales"],
    ["export.shadow", "Shadow", "check"],
    ["export.combined", "Combined strip", "check", 0, 0, "", p => hasMarks()]] },
];

const MATERIAL_OPTIONS = Object.entries(LIBRARY.materials).map(([k, v]) => [k, v.label])
  .sort((a, b) => a[1].localeCompare(b[1])).concat([["custom", "Custom"]]);

const linToHex = c => "#" + new THREE.Color().setRGB(...c).getHexString();
const hexToLin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b].map(v => +v.toFixed(4)); };

let rebuildQueued = false;
function changed() {
  if (rebuildQueued) return;
  rebuildQueued = true;
  requestAnimationFrame(() => { rebuildQueued = false; rebuild(); sizeTopView(); });
}

function row(label, control, unit) {
  const r = document.createElement("label");
  r.className = "row";
  r.innerHTML = `<span class="lbl">${label}</span>`;
  r.append(control);
  if (unit !== undefined) {
    const u = document.createElement("span");
    u.className = "unit";
    u.textContent = unit;
    r.append(u);
  }
  return r;
}

function numberControl(get, set, min, max, step) {
  const wrap = document.createElement("span");
  wrap.className = "num";
  const range = Object.assign(document.createElement("input"), { type: "range", min, max, step });
  const num = Object.assign(document.createElement("input"), { type: "number", min, max, step });
  const show = () => { range.value = num.value = get(); };
  const commit = v => { v = Math.min(max, Math.max(min, +v)); if (Number.isFinite(v)) { set(v); show(); changed(); } };
  range.addEventListener("input", () => commit(range.value));
  num.addEventListener("change", () => commit(num.value));
  show();
  wrap.append(range, num);
  return wrap;
}

function selectControl(get, set, options) {
  const s = document.createElement("select");
  for (const [v, l] of options) s.add(new Option(l, v));
  s.value = get();
  s.addEventListener("change", () => { set(s.value); changed(); });
  return s;
}

function fieldControl(f) {
  const [path, label, a, b, step, unit, when] = f;
  if (when && !when(state)) return null;
  const get = () => getPath(state, path), set = v => setPath(state, path, v);
  if (Array.isArray(a)) return row(label, selectControl(get, path.endsWith(".style") ? v => { set(v); buildSidebar(); } : set, a));
  if (a === "color") {
    const c = Object.assign(document.createElement("input"), { type: "color", value: linToHex(get()) });
    c.addEventListener("input", () => { set(hexToLin(c.value)); changed(); });
    return row(label, c);
  }
  if (a === "check") {
    const c = Object.assign(document.createElement("input"), { type: "checkbox", checked: get() });
    c.addEventListener("change", () => { set(c.checked); buildSidebar(); changed(); });
    return row(label, c);
  }
  if (a === "scales") {
    const wrap = document.createElement("span");
    wrap.className = "scales";
    for (const s of [1, 2, 3, 4]) {
      const c = Object.assign(document.createElement("input"), { type: "checkbox", checked: get().includes(s) });
      c.addEventListener("change", () => {
        const set_ = new Set(get());
        c.checked ? set_.add(s) : set_.delete(s);
        if (!set_.size) { c.checked = true; return; }
        set([...set_].sort());
        updateInfo();
      });
      const l = document.createElement("label");
      l.append(c, `${s}x`);
      wrap.append(l);
    }
    return row(label, wrap);
  }
  return row(label, numberControl(get, set, a, b, step), unit);
}

function materialEditor(slot, title) {
  const box = document.createElement("div");
  box.className = "mat";
  const m = state.materials[slot];
  const h = document.createElement("div");
  h.className = "mat-title";
  h.textContent = title;
  box.append(h);
  const preset = selectControl(() => m.preset, v => {
    m.preset = v;
    const lib = LIBRARY.materials[v];
    if (lib) Object.assign(m, { color: [...lib.color], metallic: lib.metallic, roughness: lib.roughness, coat: lib.coat });
    buildSidebar();
  }, MATERIAL_OPTIONS);
  box.append(row("Preset", preset));
  const custom = () => { m.preset = "custom"; preset.value = "custom"; };
  const color = Object.assign(document.createElement("input"), { type: "color", value: linToHex(m.color) });
  color.addEventListener("input", () => { m.color = hexToLin(color.value); custom(); changed(); });
  box.append(row("Color", color));
  for (const [k, l] of [["metallic", "Metallic"], ["roughness", "Roughness"], ["coat", "Clear coat"]]) {
    box.append(row(l, numberControl(() => m[k], v => { m[k] = v; custom(); }, 0, 1, 0.01), ""));
  }
  return box;
}

function buildSidebar() {
  sidebar.innerHTML = "";
  // name + type
  const head = document.createElement("section");
  head.className = "sec";
  const name = Object.assign(document.createElement("input"), { type: "text", value: state.name });
  name.addEventListener("input", () => { state.name = name.value; });
  head.append(row("Name", name));
  const seg = document.createElement("div");
  seg.className = "seg";
  for (const [t, l] of [["knob", "Knob"], ["slider", "Slider"]]) {
    const b = document.createElement("button");
    b.textContent = l;
    b.className = state.type === t ? "on" : "";
    b.addEventListener("click", () => { state.type = t; buildSidebar(); changed(); });
    seg.append(b);
  }
  head.append(row("Type", seg));
  sidebar.append(head);

  for (const sec of SECTIONS) {
    if (sec.when && !sec.when(state)) continue;
    const el = document.createElement("section");
    el.className = "sec";
    const h = document.createElement("h3");
    h.textContent = sec.title;
    el.append(h);
    if (sec.toggle) {
      const c = Object.assign(document.createElement("input"), { type: "checkbox", checked: getPath(state, sec.toggle) });
      c.addEventListener("change", () => { setPath(state, sec.toggle, c.checked); buildSidebar(); changed(); });
      h.prepend(c);
      if (!c.checked) { sidebar.append(el); continue; }
    }
    if (sec.materials) {
      el.append(materialEditor("body", "Body"));
      if (KNOB(state) && state.knob.insert.enabled) el.append(materialEditor("insert", "Insert"));
      if (KNOB(state) && state.knob.skirt.enabled) el.append(materialEditor("skirt", "Skirt"));
      el.append(materialEditor("indicator", "Indicator"));
    } else {
      for (const f of sec.fields) {
        const c = fieldControl(f);
        if (c) el.append(c);
      }
    }
    sidebar.append(el);
  }
  changed();
}

// ===== Top bar =====
const presetSel = $("preset");
for (const p of [...PRESETS].sort((a, b) => a.name.localeCompare(b.name))) presetSel.add(new Option(p.name, p.name));
presetSel.value = state.name;
presetSel.addEventListener("change", () => {
  state = merge(DEFAULTS, PRESETS.find(p => p.name === presetSel.value));
  buildSidebar();
});

const slug = () => (state.name || "control").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "control";
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const presetJSON = () => JSON.stringify(state, null, 2);

$("save").addEventListener("click", () => download(new Blob([presetJSON()], { type: "application/json" }), `${slug()}.json`));
$("load").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async e => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.format !== "terrorforge-preset") throw new Error("Not a TerrorForge preset");
    state = merge(DEFAULTS, data);
    buildSidebar();
  } catch (err) {
    alert(`Could not load preset: ${err.message}`);
  }
  e.target.value = "";
});

// ===== Value scrub + info =====
const valueIn = $("value");
valueIn.addEventListener("input", () => { value = +valueIn.value; applyValue(); updateInfo(); });

function frameSizes() {
  const ext = frameExtent(state, built);
  return state.export.scales.map(s => {
    const w = Math.round(state.export.size * s);
    return { scale: s, w, h: Math.round(w * ext.h / ext.w) };
  });
}
function updateInfo() {
  if (!built) return;
  const frame = Math.round(value * (state.export.frames - 1));
  const sizes = frameSizes().map(f => `${f.scale}x: ${f.w}×${f.h} px`).join(" · ");
  $("info").textContent = `Frame ${frame + 1} / ${state.export.frames}  ·  ${sizes}`;
}

// ===== Export =====
const MAX_CANVAS = 32767;
const overlay = $("overlay");
const canvasOf = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
const pngBytes = async c => new Uint8Array(await (await new Promise(res => c.toBlob(res, "image/png"))).arrayBuffer());

// Layers in stacking order (bottom to top); every layer uses the same frame size
function exportLayers() {
  const out = [];
  if (state.type === "knob" && state.knob.scale.enabled) out.push({ name: "scale", frames: 1, suffix: "_scale" });
  if (state.type === "knob" && state.knob.ring.enabled) out.push({ name: "ring", frames: state.export.frames, suffix: "_ring" });
  out.push({ name: "knob", frames: state.export.frames, suffix: "" });
  return out;
}

$("export").addEventListener("click", async () => {
  const sizes = frameSizes();
  const frames = state.export.frames;
  const tooTall = sizes.find(f => f.h * frames > MAX_CANVAS);
  if (tooTall) {
    alert(`The ${tooTall.scale}x filmstrip would be ${tooTall.h * frames} px tall (browser limit ${MAX_CANVAS} px). Reduce frames, frame width or scales.`);
    return;
  }
  exporting = true;
  overlay.hidden = false;
  const r = views.top.renderer;
  const keep = value;
  const files = [];
  const layers = exportLayers();
  const combined = state.export.combined && hasMarks();
  try {
    for (const f of sizes) {
      r.setPixelRatio(1);
      r.setSize(f.w, f.h, false);
      const strips = {};
      for (const L of layers) strips[L.name] = canvasOf(f.w, f.h * L.frames);
      if (combined) strips.combined = canvasOf(f.w, f.h * frames);
      const frame = canvasOf(f.w, f.h);
      const fctx = frame.getContext("2d");
      if (strips.scale) paintMarks(strips.scale.getContext("2d"), 0, ["scale"]);
      for (let i = 0; i < frames; i++) {
        value = i / (frames - 1);
        applyValue();
        r.render(views.top.scene, topCam);
        strips.knob.getContext("2d").drawImage(r.domElement, 0, i * f.h);
        if (strips.ring) {
          paintMarks(fctx, value, ["ring"]);
          strips.ring.getContext("2d").drawImage(frame, 0, i * f.h);
        }
        if (combined) {
          const cctx = strips.combined.getContext("2d");
          if (strips.scale) cctx.drawImage(strips.scale, 0, i * f.h);
          if (strips.ring) cctx.drawImage(frame, 0, i * f.h);
          cctx.drawImage(r.domElement, 0, i * f.h);
        }
        if (i % 8 === 0) {
          overlay.textContent = `Rendering ${f.scale}x … ${i + 1} / ${frames}`;
          await new Promise(requestAnimationFrame);
        }
      }
      for (const L of layers) files.push({ name: `${slug()}${L.suffix}_${f.scale}x.png`, data: await pngBytes(strips[L.name]) });
      if (combined) files.push({ name: `${slug()}_combined_${f.scale}x.png`, data: await pngBytes(strips.combined) });
    }
    const images = suffix => sizes.map(f => ({ file: `${slug()}${suffix}_${f.scale}x.png`, scale: f.scale }));
    const manifest = {
      generator: `TerrorForge ${VERSION} (web)`,
      name: state.name,
      type: state.type,
      frames,
      orientation: "vertical",
      angleRange: state.type === "knob" ? state.export.angleRange : null,
      travelMM: state.type === "slider" ? state.slider.travel : null,
      sizes: sizes.map(f => ({ scale: f.scale, frameWidth: f.w, frameHeight: f.h })),
      layers: layers.map(L => ({ name: L.name, frames: L.frames, images: images(L.suffix) })),
      combined: combined ? { frames, images: images("_combined") } : null,
    };
    const enc = new TextEncoder();
    files.push({ name: "manifest.json", data: enc.encode(JSON.stringify(manifest, null, 2)) });
    files.push({ name: `${slug()}.json`, data: enc.encode(presetJSON()) });
    download(makeZip(files), `${slug()}_filmstrip.zip`);
  } finally {
    value = keep;
    applyValue();
    exporting = false;
    overlay.hidden = true;
    sizeTopView();
  }
});

// ===== Start =====
$("version").textContent = VERSION;
buildSidebar();
rebuild();
resize();
loop();
