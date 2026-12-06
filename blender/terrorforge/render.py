"""Filmstrip rendering: renders every frame with Cycles and stitches vertical strips per scale."""
import json
import os
import re
import tempfile

import bpy
import numpy as np

from . import VERSION, marks_raster, scene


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
    frames = p["export"]["frames"]
    out = []

    def add(on, name, n, suffix, marks):
        if on:
            out.append({"name": name, "frames": n, "suffix": suffix, "marks": marks})
    if p["type"] == "knob":
        add(p["knob"]["scale"]["enabled"], "scale", 1, "_scale", "scale")
        add(p["knob"]["ring"]["enabled"], "ring", frames, "_ring", "ring")
    else:
        sl = p["slider"]
        add(sl["track"]["enabled"], "track", 1, "_track", "track")
        add(sl["scale"]["enabled"], "scale", 1, "_scale", "scale")
        add(sl["light"]["enabled"], "light", frames, "_light", "ring")
    out.append({"name": "control", "frames": frames, "suffix": "", "marks": None})
    return out


def render_filmstrip(context):
    props = context.scene.terrorforge
    p, built = scene.rebuild(context)
    sizes = scene.frame_sizes(p, built)
    big = max(sizes, key=lambda s: s["w"])
    layers = export_layers(p)
    frames = layers[-1]["frames"]
    sc = context.scene
    r = sc.render

    keep = {
        "camera": sc.camera, "engine": r.engine, "x": r.resolution_x, "y": r.resolution_y,
        "pct": r.resolution_percentage, "transparent": r.film_transparent, "path": r.filepath,
        "format": r.image_settings.file_format, "mode": r.image_settings.color_mode,
        "samples": sc.cycles.samples, "denoise": sc.cycles.use_denoising,
        "view": sc.view_settings.view_transform, "value": props.value,
    }
    folder = os.path.join(output_dir(props), slug(p["name"]))
    os.makedirs(folder, exist_ok=True)
    tmp = os.path.join(tempfile.gettempdir(), "terrorforge_frame.png")
    combined = p["export"]["combined"] and scene.has_marks(p) and p["type"] != "faceplate"
    names = [L["name"] for L in layers] + (["combined"] if combined else [])
    nframes = {L["name"]: L["frames"] for L in layers}
    nframes["combined"] = frames
    strips = {(n, s["scale"]): np.zeros((s["h"] * nframes[n], s["w"], 4), np.float32) for n in names for s in sizes}
    for L in layers:
        if L["marks"] and L["frames"] == 1:
            for s in sizes:
                strips[(L["name"], s["scale"])][:] = scene.draw_marks(p, 0, s["w"], s["h"], (L["marks"],))

    wm = context.window_manager
    wm.progress_begin(0, frames)
    try:
        sc.camera = bpy.data.objects[scene.CAM_TOP]
        r.engine = "CYCLES"
        r.resolution_x, r.resolution_y, r.resolution_percentage = big["w"], big["h"], 100
        r.film_transparent = True
        r.image_settings.file_format = "PNG"
        r.image_settings.color_mode = "RGBA"
        r.filepath = tmp
        sc.cycles.samples = props.samples
        sc.cycles.use_denoising = True
        sc.view_settings.view_transform = "AgX"
        for i in range(frames):
            v = i / (frames - 1) if frames > 1 else 0.5
            props.value = v
            bpy.ops.render.render(write_still=True)
            frame = _load_png(tmp)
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
            print(f"TerrorForge: frame {i + 1}/{frames}")
        name = slug(p["name"])
        suffix = {L["name"]: L["suffix"] for L in layers}
        suffix["combined"] = "_combined"
        for (layer, sc_), arr in strips.items():
            _save_png(arr, os.path.join(folder, f"{name}{suffix[layer]}_{sc_}x.png"))

        def images(sfx):
            return [{"file": f"{name}{sfx}_{s['scale']}x.png", "scale": s["scale"]} for s in sizes]
        manifest = {
            "generator": f"TerrorForge {VERSION} (Blender)",
            "name": p["name"],
            "type": p["type"],
            "frames": frames,
            "orientation": "vertical",
            "angleRange": p["export"]["angleRange"] if p["type"] == "knob" else None,
            "travelMM": p["slider"]["travel"] if p["type"] == "slider" else None,
            "sizes": [{"scale": s["scale"], "frameWidth": s["w"], "frameHeight": s["h"]} for s in sizes],
            "layers": [{"name": L["name"], "frames": L["frames"], "images": images(L["suffix"])} for L in layers],
            "combined": {"frames": frames, "images": images("_combined")} if combined else None,
        }
        with open(os.path.join(folder, "manifest.json"), "w", encoding="utf-8") as f:
            json.dump(manifest, f, indent=2)
        with open(os.path.join(folder, f"{name}.json"), "w", encoding="utf-8") as f:
            json.dump(p, f, indent=2)
    finally:
        wm.progress_end()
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
    return folder
