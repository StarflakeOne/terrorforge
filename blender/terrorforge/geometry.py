"""TerrorForge geometry.

Line-by-line port of web/src/geometry.js: builds knob and slider meshes from a preset.
All units are millimetres, Z is up, and a control is built at value 0.5 orientation
(knob indicator pointing +Y). Any change must be made in both files.
"""
import math

from .marks import marks_extent

TAU = math.pi * 2
SIDE_ROWS = 28
FILLET_ROWS = 10
DISH_ROWS = 12
INDICATOR_T = 0.04  # paint thickness


def clamp(v, a, b):
    return min(b, max(a, v))


def sign(v):
    return (v > 0) - (v < 0)


# ===== Mesh builder =====
# A part is {"name", "positions": [x, y, z, ...], "groups": {mat: [indices]}}.
def new_part(name):
    return {"name": name, "positions": [], "groups": {}}


def add_tri(part, mat, a, b, c):
    part["groups"].setdefault(mat, []).extend((a, b, c))


def add_vert(part, x, y, z):
    part["positions"].extend((x, y, z))
    return len(part["positions"]) // 3 - 1


def ring_segment(part, rings, segs):
    """rings: [{"z", "mat", "center"?, "cx"?, "cy"?, "pt"(theta) -> (x, y)}]; band j..j+1 uses rings[j+1]["mat"].
    A centre ring is a single vertex at (cx, cy), default the origin.
    Outlines run counter-clockwise seen from above; rings going up or inward give outward-facing triangles."""
    ids = []
    for r in rings:
        if r.get("center"):
            ids.append([add_vert(part, r.get("cx", 0), r.get("cy", 0), r["z"])])
            continue
        row = []
        for s in range(segs):
            x, y = r["pt"](TAU * s / segs)
            row.append(add_vert(part, x, y, r["z"]))
        ids.append(row)
    for j in range(len(rings) - 1):
        A, B, mat = ids[j], ids[j + 1], rings[j + 1]["mat"]
        for s in range(segs):
            s2 = (s + 1) % segs
            if len(A) == 1:
                add_tri(part, mat, A[0], B[s2], B[s])
            elif len(B) == 1:
                add_tri(part, mat, A[s], A[s2], B[0])
            else:
                add_tri(part, mat, A[s], A[s2], B[s2])
                add_tri(part, mat, A[s], B[s2], B[s])


def add_box(part, mat, x0, x1, y0, y1, z0, z1):
    """Axis-aligned box (separate faces for flat shading)."""
    def q(a, b, c, d):
        i = [add_vert(part, *p) for p in (a, b, c, d)]
        add_tri(part, mat, i[0], i[1], i[2])
        add_tri(part, mat, i[0], i[2], i[3])
    q((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1))  # top
    q((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1))  # -y
    q((x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1))  # +y
    q((x0, y1, z0), (x0, y0, z0), (x0, y0, z1), (x0, y1, z1))  # -x
    q((x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1))  # +x


def circle(r, rib=None):
    def pt(th):
        rr = r - rib(th) if rib else r
        return rr * math.cos(th), rr * math.sin(th)
    return pt


def add_disc(part, mat, cx, cy, r, z0, z1, segs=32):
    """Flat disc (dot indicator)."""
    def pt(th):
        return cx + r * math.cos(th), cy + r * math.sin(th)
    ring_segment(part, [{"z": z0, "pt": pt, "mat": mat}, {"z": z1, "pt": pt, "mat": mat}], segs)
    ring_segment(part, [{"z": z1, "pt": pt, "mat": mat}, {"z": z1, "center": True, "cx": cx, "cy": cy, "mat": mat}], segs)


def rounded_rect(cx, cy, a, b, rc):
    """Rounded rectangle outline centred at (cx, cy) with half sizes a, b and corner radius rc."""
    def pt(th):
        c, s = math.cos(th), math.sin(th)
        return cx + sign(c) * (a - rc) + rc * c, cy + sign(s) * (b - rc) + rc * s
    return pt


def add_rounded_box(part, mat, cx, cy, a, b, rc, z0, z1, bevel):
    """Box with rounded corners (plan view) and a rounded top edge."""
    segs = 128
    bv = clamp(bevel, 0, min(a, b, z1 - z0) * 0.9)
    r0 = clamp(rc, bv, min(a, b))
    ring_segment(part, [{"z": z0, "center": True, "cx": cx, "cy": cy, "mat": mat},
                        {"z": z0, "pt": rounded_rect(cx, cy, a, b, r0), "mat": mat}], segs)
    rings = [{"z": z0, "pt": rounded_rect(cx, cy, a, b, r0), "mat": mat},
             {"z": z1 - bv, "pt": rounded_rect(cx, cy, a, b, r0), "mat": mat}]
    for i in range(1, 5):
        al = (math.pi / 2) * i / 4
        k = bv - bv * math.cos(al)
        rings.append({"z": z1 - bv + bv * math.sin(al), "pt": rounded_rect(cx, cy, a - k, b - k, r0 - k), "mat": mat})
    ring_segment(part, rings, segs)
    # flat top as its own segment, so its normals stay straight up
    ring_segment(part, [{"z": z1, "pt": rounded_rect(cx, cy, a - bv, b - bv, r0 - bv), "mat": mat},
                        {"z": z1, "center": True, "cx": cx, "cy": cy, "mat": mat}], segs)


# ===== Knob =====
def build_knob(k):
    body = new_part("body")
    extra = new_part("indicator")
    R0, R1, H = k["baseDiameter"] / 2, k["topDiameter"] / 2, k["height"]
    f = clamp(k["fillet"], 0.05, min(R1 * 0.8, H * 0.5))
    z0 = k["skirt"]["height"] if k["skirt"]["enabled"] else 0

    def radius_at(z):
        return R0 + (R1 - R0) * (z - z0) / max(H - z0, 1e-6)

    n = max(0, round(k["knurl"]["count"]))
    segs = n * 8 if n > 0 else 128

    def groove(th):
        return (0.5 - 0.5 * math.cos(n * th)) ** 1.5

    side_top = H - f

    # bottom cap
    ring_segment(body, [{"z": z0, "center": True, "mat": "body"}, {"z": z0, "pt": circle(R0), "mat": "body"}], segs)

    # side + fillet + top
    rings = []
    for i in range(SIDE_ROWS + 1):
        z = z0 + (side_top - z0) * i / SIDE_ROWS
        amp = clamp((side_top - z) / max(k["knurl"]["fade"], 1e-3), 0, 1) * k["knurl"]["depth"] if n > 0 else 0
        rib = (lambda a: (lambda th: a * groove(th)))(amp) if amp > 0 else None
        rings.append({"z": z, "mat": "body", "pt": circle(radius_at(z), rib)})
    rs = radius_at(side_top)
    cx = rs - f
    for i in range(1, FILLET_ROWS + 1):
        a = (math.pi / 2) * i / FILLET_ROWS
        rings.append({"z": side_top + f * math.sin(a), "mat": "body", "pt": circle(cx + f * math.cos(a))})
    r_flat = cx
    ind_r, ind_z = r_flat, H
    if k["insert"]["enabled"]:
        ri = clamp(k["insert"]["diameter"] / 2, 0.5, r_flat - 0.3)
        zi = H - max(k["insert"]["depth"], 0)
        rings.append({"z": H, "mat": "body", "pt": circle(ri)})
        ring_segment(body, rings, segs)
        ring_segment(body, [{"z": H, "mat": "body", "pt": circle(ri)}, {"z": zi, "mat": "body", "pt": circle(ri)}], segs)
        ring_segment(body, [{"z": zi, "mat": "insert", "pt": circle(ri)}, {"z": zi, "center": True, "mat": "insert"}], segs)
        ind_r, ind_z = ri, zi
    else:
        rings.append({"z": H, "center": True, "mat": "body"})
        ring_segment(body, rings, segs)

    # skirt
    skirt = None
    if k["skirt"]["enabled"]:
        skirt = new_part("skirt")
        Rs, hs = max(k["skirt"]["diameter"] / 2, R0 + 0.5), k["skirt"]["height"]
        b = clamp(k["skirt"]["bevel"], 0, min(hs * 0.9, Rs - R0))
        ring_segment(skirt, [{"z": 0, "center": True, "mat": "skirt"}, {"z": 0, "pt": circle(Rs), "mat": "skirt"}], 128)
        ring_segment(skirt, [
            {"z": 0, "pt": circle(Rs), "mat": "skirt"},
            {"z": hs - b, "pt": circle(Rs), "mat": "skirt"},
            {"z": hs, "pt": circle(Rs - b), "mat": "skirt"},
            {"z": hs, "center": True, "mat": "skirt"},
        ], 128)

    # indicator
    ind = k["indicator"]
    w = max(ind["width"], 0.05)
    style = ind["style"]
    if style == "skirt-line" and not k["skirt"]["enabled"]:
        style = "line"
    if style == "line":
        r0, r1 = clamp(ind["start"], 0, 1) * ind_r, clamp(ind["end"], 0, 1) * ind_r
        add_box(extra, "indicator", -w / 2, w / 2, min(r0, r1), max(r0, r1), ind_z - 0.01, ind_z + INDICATOR_T)
    elif style == "dot":
        r = clamp((ind["start"] + ind["end"]) / 2, 0, 1) * ind_r
        add_disc(extra, "indicator", 0, r, w * 0.9, ind_z - 0.01, ind_z + INDICATOR_T)
    elif style == "skirt-line":
        Rs = max(k["skirt"]["diameter"] / 2, R0 + 0.5)
        b = clamp(k["skirt"]["bevel"], 0, min(k["skirt"]["height"] * 0.9, Rs - R0))
        add_box(extra, "indicator", -w / 2, w / 2, R0 + 0.4, Rs - b - 0.2,
                k["skirt"]["height"] - 0.01, k["skirt"]["height"] + INDICATOR_T)

    radius = max(k["skirt"]["diameter"] / 2, R0) if k["skirt"]["enabled"] else R0
    parts = [p for p in (body, skirt, extra) if p and p["positions"]]
    return {"parts": parts, "width": radius * 2, "length": radius * 2, "height": H}


# ===== Slider =====
def superellipse(a, b, p):
    e = 2 / max(p, 2)

    def pt(th):
        c, s = math.cos(th), math.sin(th)
        return a * sign(c) * abs(c) ** e, b * sign(s) * abs(s) ** e
    return pt


def build_slider(sl):
    body = new_part("body")
    extra = new_part("indicator")
    H, p = sl["height"], sl["squareness"]
    a0, b0 = sl["width"] / 2, sl["length"] / 2
    f = clamp(sl["fillet"], 0.05, min(a0, b0, H) * 0.5)
    tp = clamp(sl["taper"], 0, min(a0, b0) * 0.5)

    def at(z):
        return a0 - tp * z / H

    def bt(z):
        return b0 - tp * z / H

    segs = 160
    side_top = H - f

    ring_segment(body, [{"z": 0, "center": True, "mat": "body"}, {"z": 0, "pt": superellipse(a0, b0, p), "mat": "body"}], segs)
    rings = []
    for i in range(13):
        z = side_top * i / 12
        rings.append({"z": z, "mat": "body", "pt": superellipse(at(z), bt(z), p)})
    aS, bS = at(side_top), bt(side_top)
    for i in range(1, FILLET_ROWS + 1):
        a = (math.pi / 2) * i / FILLET_ROWS
        inset = f - f * math.cos(a)
        rings.append({"z": side_top + f * math.sin(a), "mat": "body", "pt": superellipse(aS - inset, bS - inset, p)})
    aF, bF = aS - f, bS - f
    top = sl["top"]
    concave = top["style"] == "concave"
    depth = max(top["depth"], 0) if concave else 0
    if concave:
        for i in range(1, DISH_ROWS):
            s = 1 - i / DISH_ROWS
            rings.append({"z": H - depth * (1 - s * s), "mat": "body", "pt": superellipse(aF * s, bF * s, p)})
        rings.append({"z": H - depth, "center": True, "mat": "body"})
    else:
        rings.append({"z": H, "center": True, "mat": "body"})
    ring_segment(body, rings, segs)

    # ridges
    line_z = H
    if top["style"] == "ridged" and top["ridges"] > 0:
        n = round(top["ridges"])
        spacing = (2 * bF * 0.8) / n
        t, hgt = min(0.9, spacing * 0.45), max(top["ridgeHeight"], 0.01)
        for i in range(n):
            y = (i - (n - 1) / 2) * spacing
            if abs(y) < 1e-6:
                line_z = H + hgt
            add_box(body, "body", -aF * 0.88, aF * 0.88, y - t / 2, y + t / 2, H - 0.01, H + hgt)

    # indicator: strip across X at y = 0, following the dish
    if sl["indicator"]["style"] == "line":
        w, N = max(sl["indicator"]["width"], 0.05), 24
        x_max = aF * 0.85
        ids = []
        for i in range(N + 1):
            x = -x_max + 2 * x_max * i / N
            z = line_z - depth * (1 - (x / aF) ** 2) + INDICATOR_T
            ids.append((add_vert(extra, x, -w / 2, z), add_vert(extra, x, w / 2, z)))
        for i in range(N):
            add_tri(extra, "indicator", ids[i][0], ids[i + 1][0], ids[i + 1][1])
            add_tri(extra, "indicator", ids[i][0], ids[i + 1][1], ids[i][1])

    parts = [p for p in (body, extra) if p["positions"]]
    return {"parts": parts, "width": sl["width"], "length": sl["length"], "height": H}


# ===== Faceplate =====
PLATE_T, SIDE_RISE = 2.0, 3.0


def add_screw(part, x, y, d, style, z):
    r = d / 2

    def ring(rr, zz):
        return {"z": zz, "mat": "screw", "pt": lambda th: (x + rr * math.cos(th), y + rr * math.sin(th))}
    ring_segment(part, [ring(r, z), ring(r, z + 0.3), ring(r * 0.75, z + 0.5), ring(r * 0.4, z + 0.6),
                        {"z": z + 0.62, "center": True, "cx": x, "cy": y, "mat": "screw"}], 48)
    L, w, z0, z1 = d * 0.62, d * 0.14, z + 0.4, z + 0.66
    if style == "hex":
        add_disc(part, "recess", x, y, d * 0.22, z0, z1, 6)
    else:
        add_box(part, "recess", x - L / 2, x + L / 2, y - w / 2, y + w / 2, z0, z1)
        if style == "cross":
            add_box(part, "recess", x - w / 2, x + w / 2, y - L / 2, y + L / 2, z0, z1)


def build_faceplate(fp):
    plate = new_part("plate")
    a, b = fp["width"] / 2, fp["height"] / 2
    add_rounded_box(plate, "plate", 0, 0, a, b, fp["cornerRadius"], 0, PLATE_T, fp["bevel"])
    sides, sw = None, 0
    if fp["sides"]["enabled"]:
        sides = new_part("sides")
        sw = max(fp["sides"]["width"], 1)
        for sx in (-1, 1):
            add_rounded_box(sides, "wood", sx * (a + sw / 2), 0, sw / 2, b, min(1.5, sw / 2), 0, PLATE_T + SIDE_RISE, 1.0)
    screws = None
    if fp["screws"]["enabled"]:
        screws = new_part("screws")
        ins = fp["screws"]["inset"]
        for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            add_screw(screws, sx * (a - ins), sy * (b - ins), fp["screws"]["diameter"], fp["screws"]["style"], PLATE_T)
    parts = [p for p in (plate, sides, screws) if p and p["positions"]]
    return {"parts": parts, "width": fp["width"] + 2 * sw, "length": fp["height"],
            "height": PLATE_T + (SIDE_RISE if sides else 0)}


# ===== Public =====
def build_control(preset):
    if preset["type"] == "faceplate":
        return build_faceplate(preset["faceplate"])
    return build_slider(preset["slider"]) if preset["type"] == "slider" else build_knob(preset["knob"])


def frame_extent(preset, built):
    """Frame extent (mm) of one filmstrip frame, including scale/ring marks and shadow margin."""
    if preset["type"] == "faceplate":
        return built["width"], built["length"]
    m = preset["export"]["margin"]
    mx, my = marks_extent(preset)
    if preset["type"] == "slider":
        return (2 * max(built["width"] / 2, mx) + 2 * m,
                max(built["length"] + preset["slider"]["travel"], 2 * my) + 2 * m)
    d = 2 * max(built["width"] / 2, mx) + 2 * m
    return d, d


def value_transform(preset, v):
    """Knob rotation (radians, about Z) or slider offset (mm, along Y) for a value 0..1."""
    if preset["type"] == "faceplate":
        return 0.0, 0.0
    if preset["type"] == "slider":
        return 0.0, (v - 0.5) * preset["slider"]["travel"]
    rng = math.radians(preset["export"]["angleRange"])
    return rng / 2 - rng * v, 0.0
