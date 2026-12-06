"""Rasterizes marks primitives (see marks.py) with numpy.

Same drawing as web/src/marksCanvas.js: signed-distance shapes with analytic anti-aliasing,
LED dome shading from shared colour stops, and a gaussian glow behind lit primitives.
"""
import math

import numpy as np

HIGHLIGHT = {"dx": -0.35, "dy": 0.35, "radius": 0.7, "on": 0.45, "off": 0.3}


# ===== Colour =====
def to_srgb(col):
    c = np.clip(np.asarray(col, np.float64), 0, None)
    return np.clip(np.where(c <= 0.0031308, 12.92 * c, 1.055 * np.power(c, 1 / 2.4) - 0.055), 0, 1)


def _mix(a, b, t):
    return a + (b - a) * t


def led_stops(color, on):
    base = to_srgb(color)
    center = _mix(base, np.ones(3), 0.55 if on else 0.15)
    edge = base * (0.8 if on else 0.7)
    return [(0, center), (0.5, _mix(edge, center, 0.75)), (0.75, _mix(edge, center, 0.4375)), (1, edge)]


# ===== Signed distances (mm) =====
def _sd_circle(X, Y, p):
    return np.hypot(X - p["x"], Y - p["y"]) - p["r"]


def _sd_box(X, Y, p):
    a = p["angle"]
    dx, dy = X - p["x"], Y - p["y"]
    lx = dx * math.cos(a) + dy * math.sin(a)
    ly = -dx * math.sin(a) + dy * math.cos(a)
    rad = min(p["radius"], p["w"] / 2, p["h"] / 2)
    qx = np.abs(lx) - (p["w"] / 2 - rad)
    qy = np.abs(ly) - (p["h"] / 2 - rad)
    return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - rad


def _sd_poly(X, Y, p):
    pts = p["pts"]
    area = sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))
    sgn = 1 if area > 0 else -1
    d = np.full(X.shape, -np.inf)
    for i in range(len(pts)):
        ax, ay = pts[i]
        bx, by = pts[(i + 1) % len(pts)]
        ex, ey = bx - ax, by - ay
        ln = math.hypot(ex, ey) or 1
        nx, ny = sgn * ey / ln, -sgn * ex / ln  # outward normal
        d = np.maximum(d, (X - ax) * nx + (Y - ay) * ny)
    return d


def _sd_stroke(X, Y, p):
    d = np.full(X.shape, np.inf)
    pts = p["pts"]
    for (ax, ay), (bx, by) in zip(pts[:-1], pts[1:]):
        ex, ey = bx - ax, by - ay
        ll = ex * ex + ey * ey
        t = np.clip(((X - ax) * ex + (Y - ay) * ey) / ll, 0, 1) if ll > 0 else 0
        d = np.minimum(d, np.hypot(X - ax - ex * t, Y - ay - ey * t))
    return d - p["width"] / 2


SD = {"circle": _sd_circle, "box": _sd_box, "poly": _sd_poly, "stroke": _sd_stroke}


def _bounds(p):
    if p["kind"] == "circle":
        return p["x"] - p["r"], p["y"] - p["r"], p["x"] + p["r"], p["y"] + p["r"]
    if p["kind"] == "box":
        e = math.hypot(p["w"], p["h"]) / 2
        return p["x"] - e, p["y"] - e, p["x"] + e, p["y"] + e
    xs = [q[0] for q in p["pts"]]
    ys = [q[1] for q in p["pts"]]
    pad = p.get("width", 0) / 2
    return min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad


# ===== Drawing =====
def _draw(buf, p, s, cx, cy, override=None):
    """Composite one primitive over a premultiplied RGBA buffer (rows top-down)."""
    h, w = buf.shape[:2]
    x0, y0, x1, y1 = _bounds(p)
    c0 = max(0, int(math.floor(cx + x0 * s)) - 2)
    c1 = min(w, int(math.ceil(cx + x1 * s)) + 2)
    r0 = max(0, int(math.floor(cy - y1 * s)) - 2)
    r1 = min(h, int(math.ceil(cy - y0 * s)) + 2)
    if c0 >= c1 or r0 >= r1:
        return
    X = (np.arange(c0, c1) + 0.5 - cx)[None, :] / s
    Y = (cy - (np.arange(r0, r1) + 0.5))[:, None] / s
    X, Y = np.broadcast_arrays(X, Y)
    cov = np.clip(0.5 - SD[p["kind"]](X, Y, p) * s, 0, 1)
    if override is not None:
        col = np.broadcast_to(override, cov.shape + (3,))
        a = cov
    elif p["kind"] == "circle" and p.get("led"):
        on = p["led"] == "on"
        d = np.clip(np.hypot(X - p["x"], Y - p["y"]) / p["r"], 0, 1)
        stops = led_stops(p["color"], on)
        pos = [o for o, _ in stops]
        col = np.stack([np.interp(d, pos, [c[i] for _, c in stops]) for i in range(3)], -1)
        hd = np.hypot(X - (p["x"] + HIGHLIGHT["dx"] * p["r"]), Y - (p["y"] + HIGHLIGHT["dy"] * p["r"]))
        hi = np.clip(1 - hd / (HIGHLIGHT["radius"] * p["r"]), 0, 1) * (HIGHLIGHT["on"] if on else HIGHLIGHT["off"])
        col = _mix(col, np.ones(3), hi[..., None])
        a = cov * p["alpha"]
    else:
        col = np.broadcast_to(to_srgb(p["color"]), cov.shape + (3,))
        a = cov * p["alpha"]
    region = buf[r0:r1, c0:c1]
    region[..., :3] = col * a[..., None] + region[..., :3] * (1 - a[..., None])
    region[..., 3] = a + region[..., 3] * (1 - a)


def _blur_matrix(n, sigma):
    i = np.arange(n)
    k = np.exp(-((i[:, None] - i[None, :]) ** 2) / (2 * sigma * sigma))
    k[np.abs(i[:, None] - i[None, :]) > 3 * sigma] = 0
    return k / (sigma * math.sqrt(2 * math.pi))


def draw_layer(buf, prims, s, cx, cy, glow=None):
    """Glow (behind) for lit primitives, then the primitives. s = pixels per mm, (cx, cy) = centre in pixels."""
    lit = [p for p in prims if p["lit"]]
    if glow and glow["strength"] > 0 and lit:
        h, w = buf.shape[:2]
        cov = np.zeros((h, w, 4))
        for p in lit:
            _draw(cov, p, s, cx, cy, override=np.ones(3))
        sig = max(glow["sigma"] * s, 0.3)
        g = _blur_matrix(h, sig) @ cov[..., 3] @ _blur_matrix(w, sig).T
        a = np.clip(g, 0, 1) * glow["strength"]
        col = to_srgb(glow["color"])
        buf[..., :3] = col * a[..., None] + buf[..., :3] * (1 - a[..., None])
        buf[..., 3] = a + buf[..., 3] * (1 - a)
    for p in prims:
        _draw(buf, p, s, cx, cy)


def new_buffer(w, h):
    return np.zeros((h, w, 4))


def straight(buf):
    """Premultiplied buffer -> straight-alpha RGBA."""
    out = buf.copy()
    a = out[..., 3:4]
    out[..., :3] = np.where(a > 1e-6, out[..., :3] / np.maximum(a, 1e-6), 0)
    return out


def over(top, bottom):
    """Straight-alpha 'over' composite of two RGBA images."""
    ta, ba = top[..., 3:4], bottom[..., 3:4]
    a = ta + ba * (1 - ta)
    rgb = np.where(a > 1e-6, (top[..., :3] * ta + bottom[..., :3] * ba * (1 - ta)) / np.maximum(a, 1e-6), 0)
    return np.concatenate([rgb, a], -1)
