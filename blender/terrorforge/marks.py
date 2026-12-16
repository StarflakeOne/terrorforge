"""TerrorForge marks: printed scales, value rings (knobs), track + value light (sliders), slots (switches, levers).

Line-by-line port of web/src/marks.js: builds flat 2D primitives in millimetres
(origin = knob centre, Y up). marks_raster.py draws them. Change both files together.
"""
import math


def clamp(v, a, b):
    return min(b, max(a, v))


# ===== Vector digits =====
def oval(cx, cy, rx, ry, n=20):
    return [[cx + rx * math.sin(math.pi * 2 * i / n), cy + ry * math.cos(math.pi * 2 * i / n)] for i in range(n + 1)]


SIX = [[0.5, 0.95], [0.3, 1.0], [0.12, 0.88], [0.04, 0.55], [0.06, 0.2], [0.2, 0.02], [0.4, 0.02],
       [0.55, 0.18], [0.56, 0.38], [0.42, 0.56], [0.25, 0.58], [0.08, 0.45]]
GLYPHS = {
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
    "9": [[[0.6 - x, 1 - y] for x, y in SIX]],
    "-": [[[0.1, 0.5], [0.5, 0.5]]],
    ".": [[[0.28, 0.03], [0.32, 0.03]]],
}
ADVANCE = 0.72


def format_number(v, decimals):
    s = f"{v:.{decimals}f}"
    return s[1:] if s.startswith("-") and float(s) == 0 else s


def text_width(text, h):
    return (len(text) - 1) * ADVANCE * h + 0.6 * h


def text_strokes(text, x, y, h):
    """Polylines for a text string centred at (x, y) with glyph height h."""
    w = text_width(text, h)
    x0, y0 = x - w / 2, y - h / 2
    out = []
    for i, ch in enumerate(text):
        for line in GLYPHS.get(ch, []):
            out.append([[x0 + (i * ADVANCE + gx) * h, y0 + gy * h] for gx, gy in line])
    return out


# ===== Layout =====
def knob_edge_radius(k):
    return max(k["skirt"]["diameter"] / 2, k["baseDiameter"] / 2) if k["skirt"]["enabled"] else k["baseDiameter"] / 2


def radii(k):
    edge = knob_edge_radius(k)
    ring, scale = k["ring"], k["scale"]
    ring_inner = edge + ring["gap"]
    ring_outer = ring_inner + ring["size"]
    scale_inner = (ring_outer if ring["enabled"] else edge) + scale["gap"]
    return {"edge": edge, "ringInner": ring_inner, "ringOuter": ring_outer,
            "scaleInner": scale_inner, "scaleOuter": scale_inner + scale["size"]}


def scale_labels(s, n):
    """Scale labels (text) for n marks between numberFrom and numberTo."""
    step = (s["numberTo"] - s["numberFrom"]) / (n - 1)
    ints = float(s["numberFrom"]).is_integer() and float(step).is_integer()
    return [format_number(s["numberFrom"] + step * i, 0 if ints else 1) for i in range(n)]


TRACK_RIM = 0.35


def marks_extent(preset):
    """Half extents [x, y] (mm) used by marks around the control centre (including glow), [0, 0] when none."""
    if preset["type"] == "knob":
        k = preset["knob"]
        r = radii(k)
        out = 0
        if k["ring"]["enabled"]:
            out = max(out, r["ringOuter"] + k["ring"]["glow"] * k["ring"]["size"] * 1.5)
        if k["scale"]["enabled"]:
            out = max(out, r["scaleOuter"])
        return [out, out]
    if preset["type"] in ("switch", "lever"):
        slot = build_track(preset)
        return [slot[0]["w"] / 2, slot[0]["h"] / 2] if slot else [0, 0]
    if preset["type"] != "slider":
        return [0, 0]
    sl = preset["slider"]
    half = sl["travel"] / 2
    hx = hy = 0
    if sl["track"]["enabled"]:
        hx = sl["track"]["width"] / 2 + TRACK_RIM
        hy = half + sl["track"]["width"] / 2 + TRACK_RIM
    if sl["light"]["enabled"]:
        g = sl["light"]["glow"] * sl["light"]["width"] * 1.5
        hx = max(hx, sl["light"]["width"] / 2 + g)
        hy = max(hy, half + sl["light"]["width"] / 2 + g)
    if sl["scale"]["enabled"]:
        s = sl["scale"]
        n = max(2, round(s["count"]))
        reach = max(text_width(t, s["size"]) for t in scale_labels(s, n)) if s["style"] == "numbers" else s["size"]
        hx = max(hx, sl["width"] / 2 + s["gap"] + reach)
        hy = max(hy, half + (s["width"] / 2 if s["style"] == "ticks" else s["size"] / 2))
    return [hx, hy]


def angle_at(preset, v):
    """Angle (radians, counter-clockwise from +Y) for value v, matching the knob rotation."""
    rng = math.radians(preset["export"]["angleRange"])
    return rng / 2 - rng * v


def polar(r, a):
    return [-r * math.sin(a), r * math.cos(a)]


def arc_points(r, a0, a1):
    n = max(2, math.ceil(abs(a1 - a0) / (math.pi / 90)) + 1)
    return [polar(r, a0 + (a1 - a0) * i / (n - 1)) for i in range(n)]


# ===== Scale =====
def build_slider_scale(sl):
    s = sl["scale"]
    n = max(2, round(s["count"]))
    minor = max(0, round(s["minor"]))
    steps = (n - 1) * (minor + 1)
    sides = [-1] if s["side"] == "left" else [1] if s["side"] == "right" else [-1, 1]
    x0 = sl["width"] / 2 + s["gap"]
    labels = scale_labels(s, n)
    out = []
    for i in range(steps + 1):
        major = i % (minor + 1) == 0
        y = -sl["travel"] / 2 + sl["travel"] * i / steps
        for side in sides:
            if s["style"] == "ticks":
                ln = s["size"] if major else s["size"] * 0.55
                out.append({"kind": "box", "x": side * (x0 + ln / 2), "y": y,
                            "w": s["width"] if major else s["width"] * 0.8, "h": ln, "angle": math.pi / 2,
                            "radius": 0, "color": s["color"], "alpha": 1, "lit": False})
            elif s["style"] == "dots":
                d = s["size"] if major else s["size"] * 0.6
                out.append({"kind": "circle", "x": side * (x0 + s["size"] / 2), "y": y, "r": d / 2,
                            "color": s["color"], "alpha": 1, "led": None, "lit": False})
            elif s["style"] == "numbers" and major:
                text = labels[i // (minor + 1)]
                for pts in text_strokes(text, side * (x0 + text_width(text, s["size"]) / 2), y, s["size"]):
                    out.append({"kind": "stroke", "pts": pts, "width": s["width"], "color": s["color"], "alpha": 1,
                                "lit": False})
    return out


def build_scale(preset):
    if preset["type"] == "slider":
        return build_slider_scale(preset["slider"]) if preset["slider"]["scale"]["enabled"] else []
    if preset["type"] != "knob" or not preset["knob"]["scale"]["enabled"]:
        return []
    s = preset["knob"]["scale"]
    r = radii(preset["knob"])
    n = max(2, round(s["count"]))
    minor = max(0, round(s["minor"]))
    out = []
    color = s["color"]
    steps = (n - 1) * (minor + 1)
    labels = scale_labels(s, n)
    for i in range(steps + 1):
        major = i % (minor + 1) == 0
        a = angle_at(preset, i / steps)
        if s["style"] == "ticks":
            ln = s["size"] if major else s["size"] * 0.55
            x, y = polar(r["scaleInner"] + ln / 2, a)
            out.append({"kind": "box", "x": x, "y": y, "w": s["width"] if major else s["width"] * 0.8, "h": ln,
                        "angle": a, "radius": 0, "color": color, "alpha": 1, "lit": False})
        elif s["style"] == "dots":
            d = s["size"] if major else s["size"] * 0.6
            x, y = polar(r["scaleInner"] + s["size"] / 2, a)
            out.append({"kind": "circle", "x": x, "y": y, "r": d / 2, "color": color, "alpha": 1, "led": None,
                        "lit": False})
        elif s["style"] == "triangles" and major:
            base = s["size"] * 0.9
            tip = polar(r["scaleInner"], a)
            bx, by = polar(r["scaleInner"] + s["size"], a)
            tx, ty = math.cos(a) * base / 2, math.sin(a) * base / 2
            out.append({"kind": "poly", "pts": [tip, [bx + tx, by + ty], [bx - tx, by - ty]], "color": color,
                        "alpha": 1, "lit": False})
        elif s["style"] == "numbers" and major:
            text = labels[i // (minor + 1)]
            text_w = text_width(text, s["size"])
            # keep the text clear of the inner radius whatever its width
            rr = r["scaleInner"] + max(s["size"], text_w) / 2
            x, y = polar(rr, a)
            for pts in text_strokes(text, x, y, s["size"]):
                out.append({"kind": "stroke", "pts": pts, "width": s["width"], "color": color, "alpha": 1,
                            "lit": False})
    return out


# ===== Lit ranges =====
def lit_range(mode, v):
    if mode == "bipolar":
        return min(v, 0.5), max(v, 0.5)
    return 0, v


# ===== Slider track + value light =====
def slot_box(preset):
    """Slot of a switch or lever: width across its travel, length along it (a switch's travel is along Y when
    vertical, a horizontal switch's and the lever's along X)."""
    s = preset[preset["type"]]["slot"]
    along_x = preset["type"] == "lever" or preset["switch"]["orientation"] == "horizontal"
    w, h = (s["length"], s["width"]) if along_x else (s["width"], s["length"])
    rim = [min(1, c + 0.06) for c in s["color"]]
    r = min(w, h) * 0.15
    return [
        {"kind": "box", "x": 0, "y": 0, "w": w + 2 * TRACK_RIM, "h": h + 2 * TRACK_RIM, "angle": 0, "radius": r + TRACK_RIM,
         "color": rim, "alpha": 1, "lit": False},
        {"kind": "box", "x": 0, "y": 0, "w": w, "h": h, "angle": 0, "radius": r, "color": s["color"], "alpha": 1, "lit": False},
    ]


def build_track(preset):
    if preset["type"] in ("switch", "lever"):
        return slot_box(preset) if preset[preset["type"]]["slot"]["enabled"] else []
    if preset["type"] != "slider" or not preset["slider"]["track"]["enabled"]:
        return []
    t = preset["slider"]["track"]
    ln = preset["slider"]["travel"] + t["width"]
    rim = [min(1, c + 0.06) for c in t["color"]]
    return [
        {"kind": "box", "x": 0, "y": 0, "w": t["width"] + 2 * TRACK_RIM, "h": ln + 2 * TRACK_RIM, "angle": 0,
         "radius": t["width"] / 2 + TRACK_RIM, "color": rim, "alpha": 1, "lit": False},
        {"kind": "box", "x": 0, "y": 0, "w": t["width"], "h": ln, "angle": 0, "radius": t["width"] / 2,
         "color": t["color"], "alpha": 1, "lit": False},
    ]


def build_light(sl, value):
    g = sl["light"]
    v = clamp(value, 0, 1)

    def y_at(u):
        return -sl["travel"] / 2 + sl["travel"] * u
    lw = g["width"]
    out = []
    if g["style"] == "bar":
        out.append({"kind": "box", "x": 0, "y": 0, "w": lw, "h": sl["travel"], "angle": 0, "radius": lw * 0.3,
                    "color": g["offColor"], "alpha": g["offOpacity"], "lit": False})
        span = 1 / max(1, round(g["count"]) - 1)
        if g["mode"] == "pointer":
            lo, hi = clamp(v - span / 2, 0, 1), clamp(v + span / 2, 0, 1)
        else:
            lo, hi = lit_range(g["mode"], v)
        if hi > lo + 1e-6:
            out.append({"kind": "box", "x": 0, "y": (y_at(lo) + y_at(hi)) / 2, "w": lw, "h": (hi - lo) * sl["travel"],
                        "angle": 0, "radius": min(lw * 0.3, (hi - lo) * sl["travel"] / 2), "color": g["onColor"],
                        "alpha": 1, "lit": True})
        return out
    n = max(2, round(g["count"]))
    k = math.floor(v * (n - 1) + 0.5)
    c = (n - 1) / 2
    h = sl["travel"] / (n - 1) * 0.6
    for i in range(n):
        if g["mode"] == "pointer":
            lit = i == k
        elif g["mode"] == "bipolar":
            lit = min(k, c) <= i <= max(k, c)
        else:
            lit = i <= k
        out.append({"kind": "box", "x": 0, "y": y_at(i / (n - 1)), "w": lw, "h": h, "angle": 0,
                    "radius": min(lw, h) * 0.15, "color": g["onColor"] if lit else g["offColor"],
                    "alpha": 1 if lit else g["offOpacity"], "lit": lit})
    return out


# ===== Value ring (knobs) / value light (sliders) =====
def build_ring(preset, value):
    if preset["type"] == "slider":
        return build_light(preset["slider"], value) if preset["slider"]["light"]["enabled"] else []
    if preset["type"] != "knob" or not preset["knob"]["ring"]["enabled"]:
        return []
    g = preset["knob"]["ring"]
    r = radii(preset["knob"])
    v = clamp(value, 0, 1)
    rc = r["ringInner"] + g["size"] / 2
    out = []
    if g["style"] == "arc":
        span = 1 / max(1, round(g["count"]) - 1)
        a0, a1 = angle_at(preset, 0), angle_at(preset, 1)
        out.append({"kind": "stroke", "pts": arc_points(rc, a0, a1), "width": g["size"], "color": g["offColor"],
                    "alpha": g["offOpacity"], "lit": False})
        if g["mode"] == "pointer":
            lo, hi = clamp(v - span / 2, 0, 1), clamp(v + span / 2, 0, 1)
        else:
            lo, hi = lit_range(g["mode"], v)
        if hi > lo + 1e-6:
            out.append({"kind": "stroke", "pts": arc_points(rc, angle_at(preset, lo), angle_at(preset, hi)),
                        "width": g["size"], "color": g["onColor"], "alpha": 1, "lit": True})
        return out
    n = max(2, round(g["count"]))
    k = math.floor(v * (n - 1) + 0.5)  # nearest LED to the value
    c = (n - 1) / 2
    for i in range(n):
        if g["mode"] == "pointer":
            lit = i == k
        elif g["mode"] == "bipolar":
            lit = min(k, c) <= i <= max(k, c)
        else:
            lit = i <= k
        a = angle_at(preset, i / (n - 1))
        color, alpha = (g["onColor"], 1) if lit else (g["offColor"], g["offOpacity"])
        x, y = polar(rc, a)
        if g["style"] == "round-leds":
            out.append({"kind": "circle", "x": x, "y": y, "r": g["size"] / 2, "color": color, "alpha": alpha,
                        "led": "on" if lit else "off", "lit": lit})
        else:
            w = max(g["width"], g["size"] * 0.6) if g["style"] == "square-leds" else g["width"]
            out.append({"kind": "box", "x": x, "y": y, "w": w, "h": g["size"], "angle": a,
                        "radius": min(w, g["size"]) * 0.15, "color": color, "alpha": alpha, "lit": lit})
    return out


def glow_for(preset):
    """Glow settings shared by both rasterizers (all in mm)."""
    slider = preset["type"] == "slider"
    g = preset["slider"]["light"] if slider else preset["knob"]["ring"]
    size = g["width"] if slider else g["size"]
    return {"sigma": size * 0.6, "strength": min(1, g["glow"] * 1.6), "color": g["onColor"]}
