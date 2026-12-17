"""Rendering: control filmstrips (every frame with Cycles, stitched into vertical strips per scale) and faceplate
panels with their layout (panel images, one filmstrip set per placed control, layout.json, device_2D.lua)."""
import contextlib
import json
import os
import re
import tempfile

import bpy
import numpy as np

from . import VERSION, geometry, layout, marks_raster, presets, scene
from . import props as props_mod


# ===== Image helpers =====
def _area_weights(n_in, n_out):
    """(n_out x n_in) matrix averaging input pixels by their overlap with each output pixel."""
    edges = np.arange(n_out + 1) * (n_in / n_out)
    j = np.arange(n_in)
    m = np.clip(np.minimum(edges[1:, None], j + 1) - np.maximum(edges[:-1, None], j), 0, None)
    return m / m.sum(axis=1, keepdims=True)


def resample(img, h, w):
    """Area-average resize of a straight-alpha RGBA float image (rows top-down)."""
    H, W = img.shape[:2]
    if (H, W) == (h, w):
        return img
    pre = img.copy()
    pre[..., :3] *= pre[..., 3:4]
    tmp = (_area_weights(H, h) @ pre.reshape(H, W * 4)).reshape(h, W, 4)
    out = np.einsum("xw,hwc->hxc", _area_weights(W, w), tmp)
    a = out[..., 3:4]
    out[..., :3] = np.where(a > 1e-6, out[..., :3] / np.maximum(a, 1e-6), 0)
    return out


def _load_png(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)[::-1].copy()  # Blender stores rows bottom-up


def _save_png(arr, path):
    h, w = arr.shape[:2]
    img = bpy.data.images.new("TF_Strip", w, h, alpha=True)
    img.pixels.foreach_set(np.ascontiguousarray(arr[::-1]).ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", (name or "control").lower()).strip("-") or "control"


def output_dir(props):
    d = props.output_dir or "//TerrorForge"
    if d.startswith("//") and not bpy.data.filepath:
        d = os.path.join(os.path.expanduser("~"), "TerrorForge")
    return bpy.path.abspath(d)


# ===== Render =====
def export_layers(p):
    """Layers in stacking order (bottom to top); every layer uses the same frame size.
    "marks" names the marks layer drawn by scene.draw_marks(); the control layer is the 3D render."""
    if p["type"] == "faceplate":
        return [{"name": "faceplate", "frames": 1, "suffix": "", "marks": None}]
    frames = geometry.frame_count(p)
    out = []

    def add(on, name, n, suffix, marks):
        if on:
            out.append({"name": name, "frames": n, "suffix": suffix, "marks": marks})
    if p["type"] == "knob":
        add(p["knob"]["scale"]["enabled"], "scale", 1, "_scale", "scale")
        add(p["knob"]["ring"]["enabled"], "ring", frames, "_ring", "ring")
    elif p["type"] in ("switch", "lever"):
        add(p[p["type"]]["slot"]["enabled"], "slot", 1, "_slot", "track")
    else:
        sl = p["slider"]
        add(sl["track"]["enabled"], "track", 1, "_track", "track")
        add(sl["scale"]["enabled"], "scale", 1, "_scale", "scale")
        add(sl["light"]["enabled"], "light", frames, "_light", "ring")
    out.append({"name": "control", "frames": frames, "suffix": "", "marks": None})
    return out


@contextlib.contextmanager
def _render_settings(context, w, h):
    """Cycles, top camera, transparent PNG at w x h; restores the scene's own settings afterwards."""
    props = context.scene.terrorforge
    sc = context.scene
    r = sc.render
    keep = {
        "camera": sc.camera, "engine": r.engine, "x": r.resolution_x, "y": r.resolution_y,
        "pct": r.resolution_percentage, "transparent": r.film_transparent, "path": r.filepath,
        "format": r.image_settings.file_format, "mode": r.image_settings.color_mode,
        "samples": sc.cycles.samples, "denoise": sc.cycles.use_denoising,
        "view": sc.view_settings.view_transform, "value": props.value,
    }
    tmp = os.path.join(tempfile.gettempdir(), "terrorforge_frame.png")
    try:
        sc.camera = bpy.data.objects[scene.CAM_TOP]
        r.engine = "CYCLES"
        r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, 100
        r.film_transparent = True
        r.image_settings.file_format = "PNG"
        r.image_settings.color_mode = "RGBA"
        r.filepath = tmp
        sc.cycles.samples = props.samples
        sc.cycles.use_denoising = True
        sc.view_settings.view_transform = "AgX"
        yield tmp
    finally:
        sc.camera = keep["camera"]
        r.engine = keep["engine"]
        r.resolution_x, r.resolution_y, r.resolution_percentage = keep["x"], keep["y"], keep["pct"]
        r.film_transparent = keep["transparent"]
        r.filepath = keep["path"]
        r.image_settings.file_format = keep["format"]
        r.image_settings.color_mode = keep["mode"]
        sc.cycles.samples = keep["samples"]
        sc.cycles.use_denoising = keep["denoise"]
        sc.view_settings.view_transform = keep["view"]
        props.value = keep["value"]


def _render(tmp):
    bpy.ops.render.render(write_still=True)
    return _load_png(tmp)


def shadow_reach_px(p, built, w):
    """The shadow margin in pixels at a frame width of w, or None when the control has no shadow."""
    if p["type"] == "faceplate" or not p["export"]["shadow"]:
        return None
    ext_w, _ = geometry.frame_extent(p, built)
    return max(p["export"]["margin"], geometry.shadow_reach(p, built)) * w / ext_w


def shadow_falloff(frame, m):
    """The shadow catcher also catches the soft light and the sky the control hides (a faint darkening reaching the
    frame's edge, which showed as a square round the control): each shadow pixel faded by its distance from the
    control, to nothing at the shadow margin (where the frame begins), so it ends round the control, not at the
    frame. The control itself (opaque) is kept."""
    alpha = frame[..., 3]
    near = alpha > 0.97                                 # the control
    steps = max(1, int(np.ceil(m)))
    dist = np.full(alpha.shape, float(steps), np.float32)
    dist[near] = 0
    cur = near.copy()
    for i in range(1, steps + 1):
        grown = cur.copy()
        grown[1:] |= cur[:-1]
        grown[:-1] |= cur[1:]
        grown[:, 1:] |= cur[:, :-1]
        grown[:, :-1] |= cur[:, 1:]
        if i % 2 == 0:                                  # every other step diagonally too: about round
            grown[1:, 1:] |= cur[:-1, :-1]
            grown[:-1, :-1] |= cur[1:, 1:]
            grown[1:, :-1] |= cur[:-1, 1:]
            grown[:-1, 1:] |= cur[1:, :-1]
        dist[grown & ~cur] = i
        cur = grown
    t = np.clip(1 - dist / steps, 0, 1)
    frame[..., 3] = np.where(near, alpha, alpha * t * t * (3 - 2 * t))


def render_filmstrip(context, folder=None, include_static=True, write_meta=True):
    """Render the current control (or a faceplate without layout) into filmstrips.
    include_static: also the static mark layers (left out for faceplate items, where they are printed on the panel).
    Returns {"folder", "sizes", "frames", "layers": [{"name", "frames", "images"}]}."""
    props = context.scene.terrorforge
    p, built = scene.rebuild(context)
    sizes = scene.frame_sizes(p, built)
    big = max(sizes, key=lambda s: s["w"])
    layers = [L for L in export_layers(p) if include_static or not L["marks"] or L["frames"] > 1]
    frames = layers[-1]["frames"]
    folder = folder or os.path.join(output_dir(props), slug(p["name"]))
    os.makedirs(folder, exist_ok=True)
    combined = p["export"]["combined"] and scene.has_marks(p) and p["type"] != "faceplate"
    names = [L["name"] for L in layers] + (["combined"] if combined else [])
    nframes = {L["name"]: L["frames"] for L in layers}
    nframes["combined"] = frames
    strips = {(n, s["scale"]): np.zeros((s["h"] * nframes[n], s["w"], 4), np.float32) for n in names for s in sizes}
    for L in layers:
        if L["marks"] and L["frames"] == 1:
            for s in sizes:
                strips[(L["name"], s["scale"])][:] = scene.draw_marks(p, 0, s["w"], s["h"], (L["marks"],))

    reach = shadow_reach_px(p, built, big["w"])

    wm = context.window_manager
    wm.progress_begin(0, frames)
    try:
        with _render_settings(context, big["w"], big["h"]) as tmp:
            for i in range(frames):
                v = i / (frames - 1) if frames > 1 else 0.5
                props.value = v
                frame = _render(tmp)
                if reach is not None:
                    shadow_falloff(frame, reach)
                for s in sizes:
                    rows = slice(i * s["h"], (i + 1) * s["h"])
                    stack = np.zeros((s["h"], s["w"], 4), np.float32)
                    for L in layers:
                        key = (L["name"], s["scale"])
                        if not L["marks"]:
                            img = resample(frame, s["h"], s["w"])
                            strips[key][rows] = img
                        elif L["frames"] == 1:
                            img = strips[key]
                        else:
                            img = scene.draw_marks(p, v, s["w"], s["h"], (L["marks"],))
                            strips[key][rows] = img
                        if combined:
                            stack = marks_raster.over(img, stack)
                    if combined:
                        strips[("combined", s["scale"])][rows] = stack
                wm.progress_update(i + 1)
                print(f"TerrorForge: {p['name']} frame {i + 1}/{frames}")
    finally:
        wm.progress_end()
    name = slug(p["name"])
    suffix = {L["name"]: L["suffix"] for L in layers}
    suffix["combined"] = "_combined"
    for (layer, sc_), arr in strips.items():
        _save_png(arr, os.path.join(folder, f"{name}{suffix[layer]}_{sc_}x.png"))

    def images(sfx):
        return [f"{name}{sfx}_{s['scale']}x.png" for s in sizes]
    result = {"folder": folder, "sizes": sizes, "frames": frames,
              "layers": [{"name": L["name"], "frames": L["frames"], "images": images(L["suffix"])} for L in layers]}
    if write_meta:
        def with_scale(files):
            return [{"file": f, "scale": s["scale"]} for f, s in zip(files, sizes)]
        manifest = {
            "generator": f"TerrorForge {VERSION} (Blender)",
            "name": p["name"],
            "type": p["type"],
            "frames": frames,
            "orientation": "vertical",
            "angleRange": (p["export"]["angleRange"] if p["type"] == "knob"
                           else p["lever"]["angleRange"] if p["type"] == "lever" else None),
            "travelMM": p[p["type"]]["travel"] if p["type"] in ("slider", "switch") else None,
            "positions": frames if p["type"] == "switch" else None,
            "travelAxis": ("x" if p["type"] == "switch" and p["switch"]["orientation"] == "horizontal"
                           else "y" if p["type"] in ("slider", "switch") else None),
            "sizes": [{"scale": s["scale"], "frameWidth": s["w"], "frameHeight": s["h"]} for s in sizes],
            "layers": [{"name": L["name"], "frames": L["frames"], "images": with_scale(L["images"])}
                       for L in result["layers"]],
            "combined": {"frames": frames, "images": with_scale(images("_combined"))} if combined else None,
        }
        with open(os.path.join(folder, "manifest.json"), "w", encoding="utf-8") as f:
            json.dump(manifest, f, indent=2)
        with open(os.path.join(folder, f"{name}.json"), "w", encoding="utf-8") as f:
            json.dump(p, f, indent=2)
    return result


def has_layout(p):
    return p["type"] == "faceplate" and any(i["kind"] == "control" for i in p["faceplate"].get("items", []))


def render_panel(context):
    """Faceplate with layout items: one filmstrip set per control, then the panel background (printed marks,
    no controls) and preview (everything at the item values), layout.json and device_2D.lua."""
    props = context.scene.terrorforge
    panel = scene.current_preset(context)
    fp = geometry.faceplate_normalize(panel["faceplate"])
    folder = os.path.join(output_dir(props), slug(panel["name"]))
    os.makedirs(folder, exist_ok=True)
    controls = {}
    try:
        for it, ip, ib in scene.control_items(panel):
            ew, _eh = geometry.frame_extent(ip, ib)
            item = presets.merge(ip, {"name": it["name"], "export": {
                "size": max(1, round(ew * fp["detailScale"] * scene.item_size(it))), "scales": panel["export"]["scales"], "combined": False}})
            props_mod.from_preset(props, item, context)
            out = render_filmstrip(context, folder, include_static=False, write_meta=False)
            s0 = out["sizes"][0]
            w, h = s0["w"] / s0["scale"], s0["h"] / s0["scale"]
            controls[it["name"]] = {"type": ip["type"], "frames": out["frames"], "width": round(w), "height": round(h),
                                    "left": round(it["x"] - w / 2), "top": round(it["y"] - h / 2),
                                    "layers": out["layers"]}
    finally:
        props_mod.from_preset(props, panel, context)

    p, built = scene.rebuild(context)
    sizes = scene.frame_sizes(p, built)
    big = max(sizes, key=lambda s: s["w"])
    name = slug(p["name"])
    panel_files = {"background": [], "preview": []}
    with _render_settings(context, big["w"], big["h"]) as tmp:
        # background: plate and screws only; the printed marks are drawn on afterwards at each exact size
        scene.set_items_visible(False)
        for ob_name in (scene.PRINT, scene.GLOW):
            bpy.data.objects[ob_name].hide_render = True
        frame = _render(tmp)
        for s in sizes:
            img = marks_raster.over(scene.panel_marks(p, s["w"], s["h"], "print"), resample(frame, s["h"], s["w"]))
            f = f"{name}_{s['scale']}x.png"
            _save_png(img, os.path.join(folder, f))
            panel_files["background"].append(f)
        # preview: controls in place, marks lit on the plate, rings and lights glowing
        scene.set_items_visible(True)
        scene.update_panel_planes(p, min(big["w"], 8192))
        frame = _render(tmp)
        for s in sizes:
            f = f"{name}_preview_{s['scale']}x.png"
            _save_png(resample(frame, s["h"], s["w"]), os.path.join(folder, f))
            panel_files["preview"].append(f)
    scene.update_panel_planes(p, scene.PANEL_PREVIEW_PX)

    data = layout.layout_json(f"TerrorForge {VERSION} (Blender)", p["name"], fp, sizes, panel_files, controls)
    with open(os.path.join(folder, "layout.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    if fp["format"] == "rack-extension":
        with open(os.path.join(folder, "device_2D.lua"), "w", encoding="utf-8") as f:
            f.write(layout.device_lua(data))
    with open(os.path.join(folder, f"{name}.json"), "w", encoding="utf-8") as f:
        json.dump(p, f, indent=2)
    return folder
