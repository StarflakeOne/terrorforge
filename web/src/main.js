// TerrorForge web designer: live 3D preview of knobs, sliders, switches, levers and faceplates, and image export.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { PLATE_T, buildControl, faceplateNormalize, frameCount, frameExtent, valueTransform } from "./geometry.js";
import { buildRing, buildScale, buildTrack, glowFor } from "./marks.js";
import { drawLayer } from "./marksCanvas.js";
import { DEFAULTS, LIBRARY, PRESETS, VERSION } from "./presets.js";
import { align, deviceLua, distribute, layoutJSON, slugify, snap, sortedItems, uniqueName } from "./layout.js";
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

// Bring presets saved by older versions up to date (same as presets.py migrate)
function migrate(data) {
  const fp = data.faceplate;
  if (fp && "width" in fp && !("widthPx" in fp)) {
    // 0.3.0-0.3.1: plate size in mm plus image width in px
    const sides = fp.sides || {};
    const sw = sides.enabled ? (sides.width ?? 14) : 0;
    const total = fp.width + 2 * sw;
    const scale = (fp.imageWidth ?? 800) / total;
    fp.widthPx = Math.round(total * scale);
    fp.heightPx = Math.round((fp.height ?? 80) * scale);
    fp.detailScale = Math.round(scale * 100) / 100;
  }
  if (fp) for (const k of ["width", "height", "imageWidth"]) delete fp[k];
  return data;
}

let state = merge(DEFAULTS, PRESETS.find(p => p.name === "TB-303 Style") || PRESETS[0]);
let value = 0.5;

// ===== Materials =====
// Editable slots come from the preset; wood, screw and recess are fixed materials.
const EDITABLE = ["body", "insert", "skirt", "indicator", "plate"];
const MAT_SLOTS = [...EDITABLE, "wood", "screw", "recess"];
const mats = {};
for (const slot of MAT_SLOTS) mats[slot] = new THREE.MeshPhysicalMaterial();
Object.assign(mats.recess, { metalness: 0, roughness: 0.6 });
mats.recess.color.setRGB(0.005, 0.005, 0.005);
Object.assign(mats.wood, { metalness: 0, roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.2 });

// Procedural textures (canvas): brushed streaks, powder-coat grain, wood grain
function canvasTexture(w, h, fill, srgb) {
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(w, h);
  fill(img.data, w, h);
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const TEX = {
  brushed: canvasTexture(1024, 256, (d, w, h) => {
    seed = 7;
    for (let y = 0; y < h; y++) {
      const row = rand();
      for (let x = 0; x < w; x++) {
        const v = 128 + (row - 0.5) * 120 + (rand() - 0.5) * 30;
        const i = (y * w + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
      }
    }
  }),
  grain: canvasTexture(512, 512, (d, w, h) => {
    seed = 11;
    for (let i = 0; i < w * h * 4; i += 4) { d[i] = d[i + 1] = d[i + 2] = 128 + (rand() - 0.5) * 200; d[i + 3] = 255; }
  }),
};
const woodTextures = {};
function woodTexture(key) {
  if (woodTextures[key]) return woodTextures[key];
  const wd = LIBRARY.woods[key] || LIBRARY.woods.walnut;
  const toS = c => c.map(v => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
  const L = toS(wd.light), D = toS(wd.dark);
  seed = 5;
  // grain runs along Y: growth rings meander slowly, fibres are fine per-column streaks
  // frequencies are whole cycles per tile so the texture repeats without seams
  const wobble = Array.from({ length: 6 }, () => [((1 + Math.floor(rand() * 5)) * Math.PI * 2) / 1024, rand() * 6.28, rand() * 0.7]);
  const fibre = Array.from({ length: 256 }, () => rand());
  return (woodTextures[key] = canvasTexture(256, 1024, (d, w, h) => {
    for (let y = 0; y < h; y++) {
      let shift = 0;
      for (const [f, p, a] of wobble) shift += Math.sin(y * f + p) * a;
      for (let x = 0; x < w; x++) {
        const u = (x * 17 * Math.PI * 2) / 256 + shift;
        const ring = Math.pow(0.5 + 0.5 * Math.sin(u + 1.4 * Math.sin((x * 5 * Math.PI * 2) / 256 + shift * 0.5)), 4);
        const t = ring * 0.6 + fibre[x] * 0.25 + (rand() - 0.5) * 0.06;
        const i = (y * w + x) * 4;
        for (let k = 0; k < 3; k++) d[i + k] = L[k] + (D[k] - L[k]) * Math.min(1, Math.max(0, t));
        d[i + 3] = 255;
      }
    }
  }, true));
}

function syncMaterials() {
  for (const slot of EDITABLE) {
    const m = state.materials[slot], mm = mats[slot];
    mm.color.setRGB(...m.color);
    mm.metalness = m.metallic;
    mm.roughness = m.roughness;
    mm.clearcoat = m.coat;
    mm.clearcoatRoughness = 0.08;
  }
  const finish = state.faceplate.finish;
  mats.plate.bumpMap = finish === "smooth" ? null : TEX[finish];
  mats.plate.bumpScale = finish === "brushed" ? 0.6 : 0.12;
  mats.plate.needsUpdate = true;
  const sf = LIBRARY.screwFinishes[state.faceplate.screws.finish] || LIBRARY.screwFinishes.chrome;
  mats.screw.color.setRGB(...sf.color);
  Object.assign(mats.screw, { metalness: sf.metallic, roughness: sf.roughness });
  mats.wood.map = woodTexture(state.faceplate.sides.wood);
  mats.wood.needsUpdate = true;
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
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(studioEnvironment(), 0.02).texture;
  const spin = new THREE.Group();
  const fixed = new THREE.Group(); // parts that take the control's offset but not its turn or tilt
  scene.add(spin, fixed);
  const items = new THREE.Group(); // controls placed on a faceplate
  scene.add(items);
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
  return { renderer, scene, spin, fixed, items, panel, panelMat, key, fill, meshes: [] };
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
function partGeometries(parts) {
  return parts.map(part => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(part.positions, 3));
    // planar UVs (texture repeats every 100 mm) for the procedural textures
    const uv = [];
    for (let i = 0; i < part.positions.length; i += 3) uv.push(part.positions[i] / 100, part.positions[i + 1] / 100);
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    const index = [];
    for (const [mat, ids] of Object.entries(part.groups)) {
      g.addGroup(index.length, ids.length, MAT_SLOTS.indexOf(mat));
      for (const id of ids) index.push(id);
    }
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  });
}

function rebuild() {
  if (PLATE(state)) Object.assign(state.faceplate, faceplateNormalize(state.faceplate));
  syncMaterials();
  built = buildControl(state);
  const geos = partGeometries(built.parts);
  const matList = MAT_SLOTS.map(s => mats[s]);
  for (const v of Object.values(views)) {
    v.meshes.forEach(m => { m.parent.remove(m); m.geometry.dispose(); });
    v.meshes = geos.map((g, i) => {
      const m = new THREE.Mesh(v === views.orbit ? g : g.clone(), matList);
      m.castShadow = true;
      m.receiveShadow = true;
      (built.parts[i].fixed ? v.fixed : v.spin).add(m);
      return m;
    });
  }
  rebuildItems();
  applyLighting();
  applyValue();
  updateInfo();
}

// ===== Faceplate layout items =====
// Full preset of a placed control; the panel's Control shadows setting decides its shadow
const itemPreset = (it, fp = state.faceplate) => merge(DEFAULTS, merge(it.preset, { export: { shadow: fp.controlShadows } }));
const itemSize = it => Math.max(0.1, (it.size ?? 100) / 100);
let itemCache = []; // [{item, preset, built, mats}] for the control items on the current faceplate

function materialSet(preset) {
  const set = {};
  for (const slot of MAT_SLOTS) {
    const m = preset.materials[slot];
    if (!EDITABLE.includes(slot) || slot === "plate") { set[slot] = mats[slot]; continue; }
    const mm = new THREE.MeshPhysicalMaterial({ metalness: m.metallic, roughness: m.roughness, clearcoat: m.coat, clearcoatRoughness: 0.08 });
    mm.color.setRGB(...m.color);
    set[slot] = mm;
  }
  return MAT_SLOTS.map(s => set[s]);
}

// Place a control's groups for its value: knob turn, slider / switch offset, lever lift and tilt
// (fixed parts take the offset and lift only)
function applyTransform(spin, fixed, t) {
  spin.position.set(t.x, t.y, t.z);
  spin.rotation.set(0, t.tilt, t.rot);
  fixed.position.set(t.x, t.y, t.z);
}

// Item centre (panel pixels at 1x) to plate millimetres
function itemMM(it) {
  const fp = state.faceplate, ds = fp.detailScale;
  return [(it.x - fp.widthPx / 2) / ds, (fp.heightPx / 2 - it.y) / ds];
}

function rebuildItems() {
  for (const v of Object.values(views)) {
    for (const g of [...v.items.children]) {
      g.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
      v.items.remove(g);
    }
  }
  for (const c of itemCache) c.mats.forEach(m => { if (!Object.values(mats).includes(m)) m.dispose(); });
  itemCache = [];
  if (!PLATE(state)) return;
  for (const it of state.faceplate.items) {
    if (it.kind !== "control") continue;
    const preset = itemPreset(it);
    const b = buildControl(preset);
    const geos = partGeometries(b.parts);
    const list = materialSet(preset);
    itemCache.push({ item: it, preset, built: b, mats: list });
    const [x, y] = itemMM(it);
    const t = valueTransform(preset, it.value);
    for (const v of Object.values(views)) {
      const group = new THREE.Group();
      group.position.set(x, y, PLATE_T);
      group.scale.setScalar(itemSize(it));
      const spin = new THREE.Group(), fixed = new THREE.Group();
      applyTransform(spin, fixed, t);
      geos.forEach((g, i) => {
        const m = new THREE.Mesh(v === views.orbit ? g : g.clone(), list);
        m.castShadow = state.faceplate.controlShadows;
        m.receiveShadow = true;
        (b.parts[i].fixed ? fixed : spin).add(m);
      });
      group.add(spin, fixed);
      v.items.add(group);
    }
  }
}

function applyLighting() {
  const L = LIBRARY.lighting[state.lighting.preset] || LIBRARY.lighting.studio;
  const ext = frameExtent(state, built);
  const size = Math.max(ext.w, ext.h);
  for (const v of Object.values(views)) {
    const dir = new THREE.Vector3(...L.key.dir).normalize();
    v.key.position.copy(dir.multiplyScalar(size * 4));
    v.key.intensity = L.key.intensity * 2.6;
    v.key.shadow.radius = 2 + L.key.softness * 6;
    const sc = v.key.shadow.camera;
    sc.left = sc.bottom = -size; sc.right = sc.top = size;
    sc.near = 1; sc.far = size * 10;
    sc.updateProjectionMatrix();
    v.fill.position.copy(new THREE.Vector3(...L.fill.dir).normalize().multiplyScalar(size * 4));
    v.fill.intensity = L.fill.intensity * 2.6;
    v.scene.environmentIntensity = L.environment;
  }
  const plate = state.type === "faceplate";
  views.orbit.panelMat.color.setRGB(...state.lighting.panelColor);
  views.orbit.panel.visible = !plate;
  views.top.panel.visible = state.export.shadow && !plate;
  topCam.left = -ext.w / 2; topCam.right = ext.w / 2;
  topCam.top = ext.h / 2; topCam.bottom = -ext.h / 2;
  topCam.updateProjectionMatrix();
  // frame the whole extent when marks or a faceplate fill it, otherwise just the control
  frameOrbit(hasMarks() || plate ? size : Math.max(built.width, built.length, built.height) * 1.6);
}

// Keep the orbit view direction but move the camera when the subject size or view shape changes a lot
let framedSize = 0, framedAspect = 0;
function frameOrbit(size, force = false) {
  controls.target.set(0, 0, built.height * 0.4);
  const aspect = orbitCam.aspect;
  if (!force && framedSize && Math.abs(size - framedSize) / framedSize < 0.25 && Math.abs(aspect - framedAspect) / framedAspect < 0.25) return;
  framedSize = size;
  framedAspect = aspect;
  // far enough for the subject to fit both the height and the width of the view
  const tanV = Math.tan((orbitCam.fov * Math.PI) / 360), fit = Math.max(1, 1 / aspect);
  const dist = Math.max((size * 0.62 * fit) / tanV, 110);
  const dir = orbitCam.position.clone().sub(controls.target).normalize();
  orbitCam.position.copy(controls.target).addScaledVector(dir, dist);
  orbitCam.far = size * 40;
  orbitCam.near = size / 100;
  orbitCam.updateProjectionMatrix();
}

function applyValue() {
  const t = valueTransform(state, value);
  for (const v of Object.values(views)) applyTransform(v.spin, v.fixed, t);
  drawMarks();
}

// ===== Marks (scale + value ring) =====
const hasMarks = () => (state.type === "knob" && (state.knob.scale.enabled || state.knob.ring.enabled))
  || (state.type === "slider" && (state.slider.track.enabled || state.slider.scale.enabled || state.slider.light.enabled))
  || ((state.type === "switch" || state.type === "lever") && state[state.type].slot.enabled);

// Draw marks layers for value v on a canvas covering the frame extent ("ring" is the slider value light too)
function paintMarks(ctx, v, layers = ["track", "scale", "ring"]) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  if (!hasMarks()) return;
  const s = w / frameExtent(state, built).w;
  if (layers.includes("track")) drawLayer(ctx, buildTrack(state), s, w / 2, h / 2, null);
  if (layers.includes("scale")) drawLayer(ctx, buildScale(state), s, w / 2, h / 2, null);
  if (layers.includes("ring")) drawLayer(ctx, buildRing(state, v), s, w / 2, h / 2, glowFor(state));
}

const marksTop = document.getElementById("viewTopMarks");
// 3D views: printed marks on a lit plane (gets shadows), lit LEDs/lights + glow on an emissive plane above it.
// One canvas pair is shared; each view has its own planes using it.
function decalCanvas() {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1024, height: 1024 });
  return { canvas, textures: [] };
}
const decalPrint = decalCanvas(), decalGlow = decalCanvas();
const decalMeshes = [];
for (const v of Object.values(views)) {
  for (const [d, material, dz] of [
    [decalPrint, new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: 0.6, metalness: 0 }), 0.01],
    [decalGlow, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }), 0.02],
  ]) {
    const tex = new THREE.CanvasTexture(d.canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    material.map = tex;
    d.textures.push(tex);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    mesh.receiveShadow = d === decalPrint;
    mesh.userData = { view: v, dz };
    v.scene.add(mesh);
    decalMeshes.push(mesh);
  }
}

// Only the lit primitives of the value ring/light, with their glow
function paintGlow(ctx, v) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  const s = w / frameExtent(state, built).w;
  drawLayer(ctx, buildRing(state, v).filter(p => p.lit), s, w / 2, h / 2, glowFor(state));
}

// Marks of every control item on a faceplate. mode "preview": printed marks + value rings/lights;
// "background": printed marks only (the rings and lights are exported as their own filmstrips)
function paintPanel(printCtx, glowCtx, mode) {
  const { width: w, height: h } = printCtx.canvas;
  printCtx.clearRect(0, 0, w, h);
  if (glowCtx) glowCtx.clearRect(0, 0, w, h);
  const fp = state.faceplate, k = w / fp.widthPx;
  for (const c of itemCache) {
    const cx = c.item.x * k, cy = c.item.y * k, p = c.preset;
    const s = fp.detailScale * k * itemSize(c.item);
    drawLayer(printCtx, buildTrack(p), s, cx, cy, null);
    drawLayer(printCtx, buildScale(p), s, cx, cy, null);
    if (mode !== "preview") continue;
    drawLayer(printCtx, buildRing(p, c.item.value), s, cx, cy, null);
    if (glowCtx) drawLayer(glowCtx, buildRing(p, c.item.value).filter(q => q.lit), s, cx, cy, glowFor(p));
  }
}

const panelHasMarks = () => PLATE(state) && itemCache.length > 0;

function drawMarks() {
  if (!built) return;
  const plate = PLATE(state);
  if (plate) marksTop.getContext("2d").clearRect(0, 0, marksTop.width, marksTop.height);
  else paintMarks(marksTop.getContext("2d"), value);
  const show = plate ? panelHasMarks() : hasMarks();
  // controls: planes in the 3D view only (the filmstrip view draws marks in 2D); faceplates: both views
  for (const m of decalMeshes) m.visible = show && (plate || m.userData.view === views.orbit);
  drawOverlay();
  if (!show) return;
  const ext = frameExtent(state, built);
  const base = plate ? 2048 : 1024;
  for (const d of [decalPrint, decalGlow]) {
    // keep the canvas aspect equal to the frame so marks are not stretched
    const hpx = Math.max(1, Math.round((base * ext.h) / ext.w));
    if (d.canvas.width !== base || d.canvas.height !== hpx) {
      d.canvas.width = base;
      d.canvas.height = hpx;
      d.textures.forEach(t => t.dispose());
    }
  }
  for (const m of decalMeshes) {
    m.scale.set(ext.w, ext.h, 1);
    m.position.z = (plate ? PLATE_T : 0) + m.userData.dz;
  }
  if (plate) paintPanel(decalPrint.canvas.getContext("2d"), decalGlow.canvas.getContext("2d"), "preview");
  else {
    paintMarks(decalPrint.canvas.getContext("2d"), value);
    paintGlow(decalGlow.canvas.getContext("2d"), value);
  }
  for (const d of [decalPrint, decalGlow]) d.textures.forEach(t => { t.needsUpdate = true; });
}

// ===== Layout overlay (filmstrip view of a faceplate): selection outlines and dragging =====
const overlayTop = document.getElementById("viewTopOverlay");
let selected = null; // name of the selected layout item
const checked = new Set(); // names ticked for align/distribute

// Item outline in panel pixels at 1x: the visible control and its marks (no shadow margin);
// { x, y, w, h } for controls, { x, y, r } for screws
function itemBounds(it) {
  const fp = state.faceplate;
  if (it.kind === "screw") return { x: it.x, y: it.y, r: (fp.screws.diameter * fp.detailScale) / 2 + 3 };
  const c = itemCache.find(c => c.item === it);
  const ext = c ? frameExtent(merge(c.preset, { export: { shadow: false, margin: 0 } }), c.built) : { w: 10, h: 10 };
  const k = fp.detailScale * itemSize(it);
  const w = ext.w * k, h = ext.h * k;
  return { x: it.x - w / 2, y: it.y - h / 2, w, h };
}

function drawOverlay() {
  const ctx = overlayTop.getContext("2d");
  ctx.clearRect(0, 0, overlayTop.width, overlayTop.height);
  if (!PLATE(state)) return;
  const fp = state.faceplate, k = overlayTop.width / fp.widthPx;
  ctx.lineWidth = Math.max(1, devicePixelRatio);
  for (const it of fp.items) {
    const sel = it.name === selected, b = itemBounds(it);
    // only the selected and ticked items get an outline (plus anything reaching outside the panel)
    // red: the item's frame reaches outside the panel
    const out = it.kind === "screw" ? b.x - b.r < 0 || b.y - b.r < 0 || b.x + b.r > fp.widthPx || b.y + b.r > fp.heightPx
      : b.x < 0 || b.y < 0 || b.x + b.w > fp.widthPx || b.y + b.h > fp.heightPx;
    if (!sel && !checked.has(it.name) && !out) continue;
    ctx.strokeStyle = out ? "#ff3b3b" : sel ? "#ff7a1a" : "rgba(255,170,90,.9)";
    ctx.setLineDash(sel ? [] : [4 * devicePixelRatio, 3 * devicePixelRatio]);
    ctx.beginPath();
    if (it.kind === "screw") ctx.arc(b.x * k, b.y * k, b.r * k, 0, Math.PI * 2);
    else ctx.rect(b.x * k, b.y * k, b.w * k, b.h * k);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function hitItem(px, py) {
  const items = state.faceplate.items;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i], b = itemBounds(it);
    if (it.kind === "screw" ? Math.hypot(px - b.x, py - b.y) <= b.r * 1.5 : px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return it;
  }
  return null;
}

let drag = null;
const panelPoint = e => {
  const r = overlayTop.getBoundingClientRect(), fp = state.faceplate;
  return [((e.clientX - r.left) / r.width) * fp.widthPx, ((e.clientY - r.top) / r.height) * fp.heightPx];
};
overlayTop.addEventListener("pointerdown", e => {
  if (!PLATE(state)) return;
  const [px, py] = panelPoint(e);
  const it = hitItem(px, py);
  selected = it ? it.name : null;
  if (it) {
    drag = { it, dx: px - it.x, dy: py - it.y };
    overlayTop.setPointerCapture(e.pointerId);
  }
  buildSidebar();
});
// clicking the empty area around the panel also clears the selection
document.getElementById("viewTopWrap").addEventListener("pointerdown", e => {
  if (!PLATE(state) || e.target !== e.currentTarget || selected === null) return;
  selected = null;
  buildSidebar();
});
overlayTop.addEventListener("pointermove", e => {
  if (!drag) return;
  const fp = state.faceplate, [px, py] = panelPoint(e);
  const x = Math.min(fp.widthPx, Math.max(0, snap(px - drag.dx, fp.grid)));
  const y = Math.min(fp.heightPx, Math.max(0, snap(py - drag.dy, fp.grid)));
  if (x === drag.it.x && y === drag.it.y) return;
  drag.it.x = x;
  drag.it.y = y;
  changed();
});
overlayTop.addEventListener("pointerup", () => {
  if (!drag) return;
  drag = null;
  buildSidebar();
});

// ===== Render loop =====
const viewTopWrap = document.getElementById("viewTopWrap");
// Faceplates edit their layout in the main area: swap the layout view and the 3D view
function placeViews() {
  const plate = PLATE(state);
  const wrap3d = $("view3dWrap"), wrapTop = $("viewTopWrap");
  const want = plate ? [wrapTop, wrap3d] : [wrap3d, wrapTop];
  if (want[0].parentElement !== $("viewport")) {
    $("viewport").append(want[0]);
    $("sideTitle").after(want[1]);
  }
  $("sideTitle").textContent = plate ? "3D View" : "Filmstrip View";
  $("valueRow").hidden = plate;
}

function resize() {
  placeViews();
  const c = $("view3dWrap");
  views.orbit.renderer.setPixelRatio(devicePixelRatio);
  views.orbit.renderer.setSize(c.clientWidth, c.clientHeight, false);
  orbitCam.aspect = c.clientWidth / c.clientHeight;
  orbitCam.updateProjectionMatrix();
  if (built) {
    applyLighting();
    if (framedSize) frameOrbit(framedSize);
  }
  sizeTopView();
}
function sizeTopView() {
  if (!built) return;
  placeViews();
  const ext = frameExtent(state, built);
  const maxW = viewTopWrap.clientWidth - 24, maxH = viewTopWrap.clientHeight - 24;
  const s = Math.min(maxW / ext.w, maxH / ext.h);
  const w = Math.round(ext.w * s), h = Math.round(ext.h * s);
  views.top.renderer.setPixelRatio(devicePixelRatio);
  views.top.renderer.setSize(w, h);
  for (const c of [marksTop, overlayTop]) {
    c.width = Math.round(w * devicePixelRatio);
    c.height = Math.round(h * devicePixelRatio);
    Object.assign(c.style, { width: w + "px", height: h + "px" });
  }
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

// The view areas also change size when the columns are dragged or the 3D view moves between them
new ResizeObserver(() => resize()).observe($("viewport"));
new ResizeObserver(() => resize()).observe($("filmstrip"));

// ===== Column splitters =====
// Drag the edge of the sidebar or the side panel; widths are remembered per browser
const COLUMN_MIN = 240, VIEWPORT_MIN = 320;
function setColumnWidth(panel, w) {
  const other = panel === "sidebar" ? "filmstrip" : "sidebar";
  const max = innerWidth - $(other).offsetWidth - VIEWPORT_MIN;
  w = Math.round(Math.max(COLUMN_MIN, Math.min(max, w)));
  document.documentElement.style.setProperty(`--${panel}-w`, w + "px");
  return w;
}
for (const panel of ["sidebar", "filmstrip"]) {
  try {
    const w = Number(localStorage.getItem(`terrorforge.${panel}W`));
    if (w) setColumnWidth(panel, w);
  } catch {}
}
for (const split of document.querySelectorAll(".splitter")) {
  const panel = split.dataset.panel;
  split.addEventListener("pointerdown", e => {
    e.preventDefault();
    split.setPointerCapture(e.pointerId);
    split.classList.add("active");
    document.body.classList.add("resizing");
    const x0 = e.clientX, w0 = $(panel).offsetWidth, dir = panel === "sidebar" ? 1 : -1;
    let w = w0;
    const move = ev => { w = setColumnWidth(panel, w0 + dir * (ev.clientX - x0)); };
    const up = () => {
      split.removeEventListener("pointermove", move);
      split.classList.remove("active");
      document.body.classList.remove("resizing");
      try { localStorage.setItem(`terrorforge.${panel}W`, w); } catch {}
    };
    split.addEventListener("pointermove", move);
    split.addEventListener("pointerup", up, { once: true });
  });
  // double-click restores the default width
  split.addEventListener("dblclick", () => {
    document.documentElement.style.removeProperty(`--${panel}-w`);
    try { localStorage.removeItem(`terrorforge.${panel}W`); } catch {}
  });
}
const sidebar = $("sidebar");
const KNOB = p => p.type === "knob", SLIDER = p => p.type === "slider", PLATE = p => p.type === "faceplate";
const SWITCH = p => p.type === "switch", LEVER = p => p.type === "lever";
const CONTROL = p => p.type !== "faceplate";
const TYPE_LABELS = { faceplate: "Faceplate", knob: "Knob", lever: "Lever", slider: "Slider", switch: "Switch" };

// [path, label, min, max, step, unit]
const SECTIONS = [
  { title: "Shape", when: PLATE, fields: [
    ["faceplate.format", "Format", [["custom", "Custom"], ["rack-19", "Rack 19-inch"], ["rack-extension", "Rack Extension"]]],
    ["faceplate.units", "Rack units", 1, 12, 1, "U", p => p.faceplate.format !== "custom"],
    ["faceplate.widthPx", "Width", 100, 8000, 1, "px", p => p.faceplate.format !== "rack-extension"],
    ["faceplate.heightPx", "Height", 50, 8000, 1, "px", p => p.faceplate.format === "custom"],
    ["faceplate.detailScale", "Detail scale", 0.5, 20, 0.05, "px/mm", p => p.faceplate.format === "custom"],
    ["faceplate.cornerRadius", "Corner radius", 0, 20, 0.1, "mm"],
    ["faceplate.bevel", "Edge rounding", 0, 1.8, 0.05, "mm"],
    ["faceplate.finish", "Finish", [["brushed", "Brushed"], ["grain", "Grain"], ["smooth", "Smooth"]]]] },
  { title: "Rack Ears", when: p => PLATE(p) && p.faceplate.format !== "custom", toggle: "faceplate.rack.ears", fields: [
    ["faceplate.rack.rackScrews", "Rack screws", "check"],
    ["faceplate.rack.rackScrewDiameter", "Screw diameter", 4, 20, 0.1, "mm", p => p.faceplate.rack.rackScrews]] },
  { title: "Wood Sides", when: p => PLATE(p) && p.faceplate.format === "custom", toggle: "faceplate.sides.enabled", fields: [
    ["faceplate.sides.width", "Width", 2, 60, 0.5, "mm"],
    ["faceplate.sides.height", "Height", 0, 40, 0.1, "mm"],
    ["faceplate.sides.wood", "Wood", Object.entries(LIBRARY.woods).map(([k, v]) => [k, v.label]).sort((a, b) => a[1].localeCompare(b[1]))]] },
  { title: "Screws", when: PLATE, toggle: "faceplate.screws.enabled", fields: [
    ["faceplate.screws.count", "Count", [[4, "4"], [6, "6"], [8, "8"]]],
    ["faceplate.screws.style", "Drive", [["cross", "Cross"], ["hex", "Hex"], ["pozidriv", "Pozidriv"], ["slot", "Slot"],
      ["square", "Square"], ["torx", "Torx"], ["torx-security", "Torx Security"]]],
    ["faceplate.screws.head", "Head", [["cylinder", "Cylinder"], ["domed", "Domed"], ["flat", "Flat"]]],
    ["faceplate.screws.finish", "Finish", Object.entries(LIBRARY.screwFinishes).map(([k, v]) => [k, v.label]).sort((a, b) => a[1].localeCompare(b[1]))],
    ["faceplate.screws.diameter", "Diameter", 1, 10, 0.1, "mm"],
    ["faceplate.screws.inset", "Inset", 1, 30, 0.1, "mm"],
    ["faceplate.screws.randomRotation", "Random rotation", "check"],
    ["faceplate.screws.seed", "Seed", 1, 9999, 1, "", p => p.faceplate.screws.randomRotation]] },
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
  { title: "Shape", when: SWITCH, fields: [
    ["switch.orientation", "Orientation", [["horizontal", "Horizontal"], ["vertical", "Vertical"]]],
    ["switch.positions", "Positions", [[2, "2"], [3, "3"], [4, "4"], [5, "5"]]],
    ["switch.travel", "Travel", 1, 60, 0.1, "mm"],
    ["switch.width", "Width", 1, 30, 0.1, "mm"],
    ["switch.length", "Length", 1, 30, 0.1, "mm"],
    ["switch.height", "Height", 1, 20, 0.1, "mm"],
    ["switch.fillet", "Edge rounding", 0.05, 3, 0.05, "mm"],
    ["switch.ribs", "Ribs", 0, 20, 1, ""],
    ["switch.ribHeight", "Rib height", 0, 2, 0.05, "mm"]] },
  { title: "Slot", when: SWITCH, toggle: "switch.slot.enabled", fields: [
    ["switch.slot.width", "Width", 1, 40, 0.1, "mm"],
    ["switch.slot.length", "Length", 1, 80, 0.1, "mm"],
    ["switch.slot.color", "Color", "color"]] },
  { title: "Shape", when: LEVER, fields: [
    ["lever.armWidth", "Arm width", 1, 30, 0.1, "mm"],
    ["lever.armThickness", "Arm thickness", 1, 30, 0.1, "mm"],
    ["lever.armLength", "Arm length", 1, 60, 0.1, "mm"],
    ["lever.fillet", "Edge rounding", 0.05, 5, 0.05, "mm"],
    ["lever.drumRadius", "Drum radius", 1, 60, 0.1, "mm"],
    ["lever.drumLength", "Drum length", 1, 60, 0.1, "mm"],
    ["lever.drumRise", "Drum rise", 0, 20, 0.1, "mm"],
    ["lever.angleRange", "Swing", 5, 120, 1, "°"]] },
  { title: "Slot", when: LEVER, toggle: "lever.slot.enabled", fields: [
    ["lever.slot.width", "Width", 1, 60, 0.1, "mm"],
    ["lever.slot.length", "Length", 1, 120, 0.1, "mm"],
    ["lever.slot.color", "Color", "color"]] },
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
    ["knob.indicator.style", "Style", [["cut", "Cut"], ["dot", "Dot"], ["line", "Line"], ["none", "None"], ["skirt-line", "Skirt line"]]],
    ["knob.indicator.width", "Width", 0.1, 4, 0.05, "mm"],
    ["knob.indicator.start", "Start", 0, 1, 0.01, ""],
    ["knob.indicator.end", "End", 0, 1, 0.01, ""]] },
  { title: "Indicator", when: SLIDER, fields: [
    ["slider.indicator.style", "Style", [["line", "Line"], ["none", "None"]]],
    ["slider.indicator.width", "Width", 0.1, 4, 0.05, "mm"]] },
  { title: "Track", when: SLIDER, toggle: "slider.track.enabled", fields: [
    ["slider.track.width", "Width", 0.5, 10, 0.05, "mm"],
    ["slider.track.color", "Color", "color"]] },
  { title: "Scale", when: SLIDER, toggle: "slider.scale.enabled", fields: [
    ["slider.scale.style", "Style", [["dots", "Dots"], ["numbers", "Numbers"], ["ticks", "Ticks"]]],
    ["slider.scale.side", "Side", [["both", "Both"], ["left", "Left"], ["right", "Right"]]],
    ["slider.scale.count", "Count", 2, 41, 1, ""],
    ["slider.scale.minor", "Minor marks", 0, 9, 1, "", p => ["dots", "ticks"].includes(p.slider.scale.style)],
    ["slider.scale.gap", "Gap", 0, 10, 0.05, "mm"],
    ["slider.scale.size", "Size", 0.3, 6, 0.05, "mm"],
    ["slider.scale.width", "Line width", 0.05, 2, 0.05, "mm", p => ["numbers", "ticks"].includes(p.slider.scale.style)],
    ["slider.scale.numberFrom", "From", -1000, 1000, 0.1, "", p => p.slider.scale.style === "numbers"],
    ["slider.scale.numberTo", "To", -1000, 1000, 0.1, "", p => p.slider.scale.style === "numbers"],
    ["slider.scale.color", "Color", "color"]] },
  { title: "Value Light", when: SLIDER, toggle: "slider.light.enabled", fields: [
    ["slider.light.style", "Style", [["bar", "Bar"], ["leds", "LEDs"]]],
    ["slider.light.mode", "Mode", [["bipolar", "Bipolar"], ["pointer", "Pointer"], ["unipolar", "Unipolar"]]],
    ["slider.light.count", "Count", 2, 64, 1, ""],
    ["slider.light.width", "Width", 0.2, 6, 0.05, "mm"],
    ["slider.light.onColor", "On color", "color"],
    ["slider.light.offColor", "Off color", "color"],
    ["slider.light.offOpacity", "Off opacity", 0, 1, 0.01, ""],
    ["slider.light.glow", "Glow", 0, 1, 0.01, ""]] },
  { title: "Layout", when: PLATE, layout: true },
  { title: "Materials", materials: true },
  { title: "Lighting", fields: [
    ["lighting.preset", "Preset", Object.entries(LIBRARY.lighting).map(([k, v]) => [k, v.label]).sort((a, b) => a[1].localeCompare(b[1]))],
    ["lighting.panelColor", "Preview panel", "color"]] },
  { title: "Export", fields: [
    ["export.frames", "Frames", 2, 256, 1, "", p => CONTROL(p) && !SWITCH(p)],
    ["export.angleRange", "Rotation range", 30, 360, 1, "°", KNOB],
    ["export.size", "Frame width (1x)", 16, 512, 1, "px", CONTROL],
    ["export.margin", "Margin", 0, 10, 0.1, "mm", CONTROL],
    ["export.scales", "Scales", "scales"],
    ["export.shadow", "Shadow", "check", 0, 0, "", CONTROL],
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
  requestAnimationFrame(() => { rebuildQueued = false; rebuild(); resize(); });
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
  const numeric = typeof get() === "number";
  s.addEventListener("change", () => { set(numeric ? Number(s.value) : s.value); changed(); });
  return s;
}

function fieldControl(f) {
  const [path, label, a, b, step, unit, when] = f;
  if (when && !when(state)) return null;
  const get = () => getPath(state, path), set = v => setPath(state, path, v);
  const relayout = path.endsWith(".style") || path === "faceplate.format" || path === "switch.positions";
  if (Array.isArray(a)) return row(label, selectControl(get, relayout ? v => { set(v); buildSidebar(); } : set, a));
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

// ===== Editing a placed control =====
// The panel is set aside while the item's preset is edited in the Knob/Slider editor; Done writes it back.
let editing = null; // { panel, itemName }

function editControl(it) {
  editing = { panel: state, itemName: it.name };
  state = merge(DEFAULTS, clone(it.preset));
  buildSidebar();
  changed();
}

function finishEdit(save) {
  const panel = editing.panel;
  const it = panel.faceplate.items.find(i => i.name === editing.itemName);
  if (save && it && state.type !== "faceplate") it.preset = clone(state);
  state = panel;
  editing = null;
  selected = it ? it.name : null;
  buildSidebar();
  changed();
}

// ===== Layout editor (faceplate) =====
const CONTROL_PRESETS = PRESETS.filter(p => p.type !== "faceplate").sort((a, b) => a.name.localeCompare(b.name));
const panelCentre = () => [snap(state.faceplate.widthPx / 2, state.faceplate.grid), snap(state.faceplate.heightPx / 2, state.faceplate.grid)];

function addItem(item) {
  state.faceplate.items.push(item);
  selected = item.name;
  buildSidebar();
}
function addControl(preset) {
  const [x, y] = panelCentre();
  addItem({ name: uniqueName(state.faceplate.items, preset.name), kind: "control", x, y, value: 0.5, mirror: "none", preset: merge(DEFAULTS, migrate(clone(preset))) });
}
$("itemFile").addEventListener("change", async e => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.format !== "terrorforge-preset" || data.type === "faceplate") throw new Error("Not a control preset");
    addControl(data);
  } catch (err) {
    alert(`Could not add control: ${err.message}`);
  }
});

function button(label, onClick, disabled = false) {
  const b = document.createElement("button");
  b.textContent = label;
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}

function layoutEditor(el) {
  const fp = state.faceplate;
  el.append(fieldControl(["faceplate.grid", "Snap grid", 0, 100, 1, "px"]));
  el.append(fieldControl(["faceplate.controlShadows", "Control shadows", "check"]));

  // add controls (built-in control presets or a preset file) and screws
  const actions = document.createElement("div");
  actions.className = "layout-actions";
  const add = document.createElement("select");
  add.add(new Option("Add control…", ""));
  for (const p of CONTROL_PRESETS) add.add(new Option(p.name, p.name));
  add.add(new Option("From file…", "__file"));
  add.addEventListener("change", () => {
    if (add.value === "__file") $("itemFile").click();
    else if (add.value) addControl(CONTROL_PRESETS.find(p => p.name === add.value));
    add.value = "";
  });
  actions.append(add, button("Add Screw", () => {
    const [x, y] = panelCentre();
    addItem({ name: uniqueName(fp.items, "Screw"), kind: "screw", x, y, value: 0.5, mirror: "none", preset: null });
  }));
  el.append(actions);

  // item list (alphabetical): tick for align/distribute, click a name to select
  const list = document.createElement("div");
  list.className = "layout-list";
  if (!fp.items.length) list.innerHTML = '<div class="empty">No items yet</div>';
  for (const it of sortedItems(fp.items)) {
    const r = document.createElement("div");
    r.className = "layout-item" + (it.name === selected ? " selected" : "");
    const tick = Object.assign(document.createElement("input"), { type: "checkbox", checked: checked.has(it.name) });
    tick.addEventListener("change", () => { tick.checked ? checked.add(it.name) : checked.delete(it.name); buildSidebar(); });
    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = it.kind === "screw" ? "Screw" : TYPE_LABELS[itemPreset(it).type];
    r.append(tick, button(it.name, () => { selected = it.name; buildSidebar(); }), kind);
    list.append(r);
  }
  el.append(list);

  const sel = fp.items.find(i => i.name === selected);
  const ticked = fp.items.filter(i => checked.has(i.name));
  const edit = document.createElement("div");
  edit.className = "layout-actions";
  edit.append(
    button("Duplicate", () => {
      const copy = clone(sel);
      copy.name = uniqueName(fp.items, sel.name.replace(/ \d+$/, ""));
      copy.x = Math.min(fp.widthPx, snap(sel.x + Math.max(fp.grid, 5) * 4, fp.grid));
      addItem(copy);
    }, !sel),
    button("Remove", () => {
      fp.items.splice(fp.items.indexOf(sel), 1);
      checked.delete(sel.name);
      selected = null;
      buildSidebar();
      changed();
    }, !sel));
  el.append(edit);

  const grid = document.createElement("div");
  grid.className = "layout-grid4";
  const act = (fn) => () => { fn(); buildSidebar(); changed(); };
  grid.append(
    button("Align Column", act(() => align(ticked, "x", fp.grid)), ticked.length < 2),
    button("Align Row", act(() => align(ticked, "y", fp.grid)), ticked.length < 2),
    button("Distribute Column", act(() => distribute(ticked, "y")), ticked.length < 3),
    button("Distribute Row", act(() => distribute(ticked, "x")), ticked.length < 3));
  el.append(grid);

  if (!sel) return;
  const box = document.createElement("div");
  box.className = "layout-edit";
  const name = Object.assign(document.createElement("input"), { type: "text", value: sel.name });
  name.addEventListener("change", () => {
    const v = name.value.trim();
    if (!v || fp.items.some(i => i !== sel && i.name === v)) { name.value = sel.name; return; }
    if (checked.delete(sel.name)) checked.add(v);
    sel.name = selected = v;
    buildSidebar();
  });
  box.append(row("Name", name));
  box.append(row("X", numberControl(() => sel.x, v => { sel.x = Math.round(v); }, 0, fp.widthPx, 1), "px"));
  box.append(row("Y", numberControl(() => sel.y, v => { sel.y = Math.round(v); }, 0, fp.heightPx, 1), "px"));
  if (sel.kind === "control") {
    box.append(row("Size", numberControl(() => sel.size ?? 100, v => { sel.size = Math.round(v); }, 25, 400, 1), "%"));
    box.append(row("Value", numberControl(() => sel.value, v => { sel.value = v; }, 0, 1, 0.01), ""));
    const actions = document.createElement("div");
    actions.className = "layout-actions";
    actions.append(button("Edit Control", () => editControl(sel)));
    box.append(actions);
  } else {
    box.append(row("Mirror", selectControl(() => sel.mirror, v => { sel.mirror = v; },
      [["both", "Both"], ["horizontal", "Horizontal"], ["none", "None"], ["vertical", "Vertical"]])));
  }
  el.append(box);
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
  if (editing) {
    const note = document.createElement("div");
    note.className = "edit-note";
    note.textContent = `Editing ${editing.itemName} on ${editing.panel.name}`;
    const bar = document.createElement("div");
    bar.className = "layout-actions";
    bar.append(button("Cancel", () => finishEdit(false)), button("Done", () => finishEdit(true)));
    head.append(note, bar);
  }
  for (const [t, l] of editing ? [] : Object.entries(TYPE_LABELS)) {
    const b = document.createElement("button");
    b.textContent = l;
    b.className = state.type === t ? "on" : "";
    b.addEventListener("click", () => { state.type = t; buildSidebar(); changed(); });
    seg.append(b);
  }
  if (!editing) head.append(seg);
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
    if (sec.layout) {
      layoutEditor(el);
    } else if (sec.materials && PLATE(state)) {
      el.append(materialEditor("plate", "Plate"));
    } else if (sec.materials && LEVER(state)) {
      el.append(materialEditor("body", "Arm"));
      el.append(materialEditor("insert", "Drum"));
    } else if (sec.materials) {
      el.append(materialEditor("body", "Body"));
      if (KNOB(state) && state.knob.insert.enabled) el.append(materialEditor("insert", "Insert"));
      if (KNOB(state) && state.knob.skirt.enabled) el.append(materialEditor("skirt", "Skirt"));
      if (!SWITCH(state)) el.append(materialEditor("indicator", "Indicator"));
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
  editing = null;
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
    editing = null;
    state = merge(DEFAULTS, migrate(data));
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
  if (PLATE(state)) {
    return state.export.scales.map(s => ({ scale: s, w: Math.round(state.faceplate.widthPx * s), h: Math.round(state.faceplate.heightPx * s) }));
  }
  return state.export.scales.map(s => {
    const w = Math.round(state.export.size * s);
    return { scale: s, w, h: Math.round(w * ext.h / ext.w) };
  });
}
function updateInfo() {
  if (!built) return;
  const sizes = frameSizes().map(f => `${f.scale}x: ${f.w}×${f.h} px`).join(" · ");
  if (PLATE(state)) { $("info").textContent = sizes; return; }
  const frames = frameCount(state), frame = Math.round(value * (frames - 1));
  $("info").textContent = `Frame ${frame + 1} / ${frames}  ·  ${sizes}`;
}

// ===== Export =====
const MAX_CANVAS = 32767;
const overlay = $("overlay");
const canvasOf = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
const pngBytes = async c => new Uint8Array(await (await new Promise(res => c.toBlob(res, "image/png"))).arrayBuffer());

// Layers in stacking order (bottom to top); every layer uses the same frame size.
// "marks" names the marks layer drawn by paintMarks(); the control layer is the 3D render.
function exportLayers() {
  if (PLATE(state)) return [{ name: "faceplate", frames: 1, suffix: "" }];
  const frames = frameCount(state);
  const out = [];
  const add = (on, name, n, suffix, marks) => on && out.push({ name, frames: n, suffix, marks });
  if (KNOB(state)) {
    add(state.knob.scale.enabled, "scale", 1, "_scale", "scale");
    add(state.knob.ring.enabled, "ring", frames, "_ring", "ring");
  } else if (SWITCH(state) || LEVER(state)) {
    add(state[state.type].slot.enabled, "slot", 1, "_slot", "track");
  } else {
    add(state.slider.track.enabled, "track", 1, "_track", "track");
    add(state.slider.scale.enabled, "scale", 1, "_scale", "scale");
    add(state.slider.light.enabled, "light", frames, "_light", "ring");
  }
  out.push({ name: "control", frames, suffix: "" });
  return out;
}

// Render the current control's layers at every scale. includeStatic: also the static mark layers
// (left out on a faceplate, where they are printed on the panel). Returns the files and layer list.
async function renderControlLayers({ includeStatic = true, combined = false } = {}) {
  const sizes = frameSizes();
  const layers = exportLayers().filter(L => includeStatic || !L.marks || L.frames > 1);
  const frames = layers[layers.length - 1].frames;
  const tooTall = sizes.find(f => f.h * frames > MAX_CANVAS);
  if (tooTall) throw new Error(`The ${tooTall.scale}x filmstrip of ${state.name} would be ${tooTall.h * frames} px tall (browser limit ${MAX_CANVAS} px). Reduce frames, size or scales.`);
  const r = views.top.renderer;
  const files = [];
  for (const f of sizes) {
    r.setPixelRatio(1);
    r.setSize(f.w, f.h, false);
    const strips = {};
    for (const L of layers) strips[L.name] = canvasOf(f.w, f.h * L.frames);
    if (combined) strips.combined = canvasOf(f.w, f.h * frames);
    const frame = canvasOf(f.w, f.h);
    const fctx = frame.getContext("2d");
    for (const L of layers) if (L.marks && L.frames === 1) paintMarks(strips[L.name].getContext("2d"), 0, [L.marks]);
    for (let i = 0; i < frames; i++) {
      value = frames > 1 ? i / (frames - 1) : 0.5;
      applyValue();
      r.render(views.top.scene, topCam);
      const cctx = combined && strips.combined.getContext("2d");
      for (const L of layers) {
        const dst = strips[L.name].getContext("2d");
        if (!L.marks) {
          dst.drawImage(r.domElement, 0, i * f.h);
          if (cctx) cctx.drawImage(r.domElement, 0, i * f.h);
        } else if (L.frames === 1) {
          if (cctx) cctx.drawImage(strips[L.name], 0, i * f.h);
        } else {
          paintMarks(fctx, value, [L.marks]);
          dst.drawImage(frame, 0, i * f.h);
          if (cctx) cctx.drawImage(frame, 0, i * f.h);
        }
      }
      if (i % 8 === 0) {
        overlay.textContent = `Rendering ${state.name} ${f.scale}x … ${i + 1} / ${frames}`;
        await new Promise(requestAnimationFrame);
      }
    }
    for (const L of layers) files.push({ name: `${slug()}${L.suffix}_${f.scale}x.png`, data: await pngBytes(strips[L.name]) });
    if (combined) files.push({ name: `${slug()}_combined_${f.scale}x.png`, data: await pngBytes(strips.combined) });
  }
  const images = suffix => sizes.map(f => `${slug()}${suffix}_${f.scale}x.png`);
  return { files, sizes, frames, images, layers: layers.map(L => ({ name: L.name, frames: L.frames, images: images(L.suffix) })) };
}

async function exportControl() {
  const combined = state.export.combined && hasMarks();
  const out = await renderControlLayers({ combined });
  const manifest = {
    generator: `TerrorForge ${VERSION} (web)`,
    name: state.name,
    type: state.type,
    frames: out.frames,
    orientation: "vertical",
    angleRange: KNOB(state) ? state.export.angleRange : LEVER(state) ? state.lever.angleRange : null,
    travelMM: SLIDER(state) ? state.slider.travel : SWITCH(state) ? state.switch.travel : null,
    positions: SWITCH(state) ? out.frames : null,
    travelAxis: SWITCH(state) && state.switch.orientation === "horizontal" ? "x" : SLIDER(state) || SWITCH(state) ? "y" : null,
    sizes: out.sizes.map(f => ({ scale: f.scale, frameWidth: f.w, frameHeight: f.h })),
    layers: out.layers.map(L => ({ ...L, images: L.images.map((file, k) => ({ file, scale: out.sizes[k].scale })) })),
    combined: combined ? { frames: out.frames, images: out.images("_combined").map((file, k) => ({ file, scale: out.sizes[k].scale })) } : null,
  };
  const enc = new TextEncoder();
  out.files.push({ name: "manifest.json", data: enc.encode(JSON.stringify(manifest, null, 2)) });
  out.files.push({ name: `${slug()}.json`, data: enc.encode(presetJSON()) });
  download(makeZip(out.files), `${slug()}_${PLATE(state) ? "faceplate" : "filmstrip"}.zip`);
}

// Faceplate with layout items: panel background + preview, one filmstrip set per control, layout.json
async function exportPanel() {
  const panel = state;
  const fp = panel.faceplate;
  const sizes = frameSizes();
  const maxSize = views.top.renderer.capabilities.maxTextureSize;
  const big = sizes.find(f => Math.max(f.w, f.h) > maxSize);
  if (big) throw new Error(`The ${big.scale}x panel would be ${big.w}×${big.h} px; this browser renders at most ${maxSize} px. Leave out that scale.`);
  const files = [];
  const controlsOut = {};
  const panelSlug = slug();
  try {
    for (const it of sortedItems(fp.items)) {
      if (it.kind !== "control") continue;
      const preset = itemPreset(it, fp);
      const ext = frameExtent(preset, buildControl(preset));
      const size = Math.max(1, Math.round(ext.w * fp.detailScale * itemSize(it)));
      state = merge(preset, { name: it.name, export: { size, scales: panel.export.scales, combined: false } });
      rebuild();
      const out = await renderControlLayers({ includeStatic: false });
      files.push(...out.files);
      const f1 = out.sizes[0], k = f1.scale;
      const w = f1.w / k, h = f1.h / k;
      controlsOut[it.name] = { type: preset.type, frames: out.frames, width: Math.round(w), height: Math.round(h),
        left: Math.round(it.x - w / 2), top: Math.round(it.y - h / 2), layers: out.layers };
    }
  } finally {
    state = panel;
    rebuild();
  }
  // panel images: background (printed marks, no controls) and preview (everything at the item values)
  const r = views.top.renderer;
  const panelFiles = { background: [], preview: [] };
  for (const mode of ["background", "preview"]) {
    views.top.items.visible = mode === "preview";
    paintPanel(decalPrint.canvas.getContext("2d"), decalGlow.canvas.getContext("2d"), mode);
    for (const d of [decalPrint, decalGlow]) d.textures.forEach(t => { t.needsUpdate = true; });
    for (const f of sizes) {
      overlay.textContent = `Rendering panel ${mode} ${f.scale}x …`;
      await new Promise(requestAnimationFrame);
      r.setPixelRatio(1);
      r.setSize(f.w, f.h, false);
      r.render(views.top.scene, topCam);
      const c = canvasOf(f.w, f.h);
      c.getContext("2d").drawImage(r.domElement, 0, 0);
      const name = `${panelSlug}${mode === "preview" ? "_preview" : ""}_${f.scale}x.png`;
      files.push({ name, data: await pngBytes(c) });
      panelFiles[mode].push(name);
    }
  }
  views.top.items.visible = true;
  drawMarks();
  const layout = layoutJSON({ generator: `TerrorForge ${VERSION} (web)`, name: panel.name, faceplate: fp, sizes, panelFiles, controls: controlsOut });
  const enc = new TextEncoder();
  files.push({ name: "layout.json", data: enc.encode(JSON.stringify(layout, null, 2)) });
  if (fp.format === "rack-extension") files.push({ name: "device_2D.lua", data: enc.encode(deviceLua(layout)) });
  files.push({ name: `${panelSlug}.json`, data: enc.encode(presetJSON()) });
  download(makeZip(files), `${panelSlug}_panel.zip`);
}

$("export").addEventListener("click", async () => {
  exporting = true;
  overlay.hidden = false;
  const keep = value;
  try {
    if (PLATE(state) && state.faceplate.items.some(i => i.kind === "control")) await exportPanel();
    else await exportControl();
  } catch (err) {
    alert(err.message);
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
