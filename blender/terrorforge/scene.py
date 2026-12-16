"""Builds the TerrorForge scene content: control mesh, materials, lights, world and cameras."""
import math
import re

import bpy
import numpy as np
from mathutils import Vector

from . import geometry, marks, marks_raster, presets, props

MM = 0.001
COLLECTION = "TerrorForge"
RIG = "TF_Control"
RIG_FIXED = "TF_Control_Fixed"  # parts that take the control's offset but not its turn or tilt (the lever's drum)
CAM_TOP = "TF_Camera_Filmstrip"
CAM_PREVIEW = "TF_Camera_Preview"
MESH_MATS = props.MAT_SLOTS + ("wood", "screw", "recess")  # material order on every mesh
MAT_NAMES = {slot: f"TF_{slot.capitalize()}" for slot in MESH_MATS}
MARKS = "TF_Marks"
PRINT, GLOW = "TF_Panel_Print", "TF_Panel_Glow"  # faceplate layout marks: printed (lit) and glowing
ITEM = "TF_Item_"  # prefix of objects, meshes and materials of controls placed on a faceplate
KEEP = {"TF_Panel", MARKS, PRINT, GLOW}  # helper meshes that are not part of the control
PANEL_PREVIEW_PX = 2048
MARKS_PREVIEW_PX = 512
_extent = {"w": 0.0, "h": 0.0}  # frame extent (mm) of the last build


# ===== Helpers =====
def _collection(context):
    col = bpy.data.collections.get(COLLECTION)
    if col is None:
        col = bpy.data.collections.new(COLLECTION)
    if col.name not in context.scene.collection.children:
        context.scene.collection.children.link(col)
    return col


def _object(col, name, data):
    ob = bpy.data.objects.get(name)
    if ob is None:
        ob = bpy.data.objects.new(name, data)
        col.objects.link(ob)
    elif data is not None and ob.data is not data:
        old = ob.data
        ob.data = data
        if isinstance(old, bpy.types.Mesh) and old.users == 0:
            bpy.data.meshes.remove(old)
    return ob


def _track(ob, target):
    c = ob.constraints.get("TF_Track") or ob.constraints.new("TRACK_TO")
    c.name = "TF_Track"
    c.target = target
    c.track_axis, c.up_axis = "TRACK_NEGATIVE_Z", "UP_Y"


# ===== Materials =====
def _material(slot, m, name=None):
    name = name or MAT_NAMES[slot]
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (400, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = (*m["color"], 1)
    bsdf.inputs["Metallic"].default_value = m["metallic"]
    bsdf.inputs["Roughness"].default_value = m["roughness"]
    bsdf.inputs["Coat Weight"].default_value = m["coat"]
    bsdf.inputs["Coat Roughness"].default_value = 0.08
    if "brushed" in m["preset"]:
        # concentric brushing around the knob axis
        tan = nt.nodes.new("ShaderNodeTangent")
        tan.direction_type, tan.axis = "RADIAL", "Z"
        tan.location = (-250, -350)
        nt.links.new(tan.outputs["Tangent"], bsdf.inputs["Tangent"])
        bsdf.inputs["Anisotropic"].default_value = 0.7
    elif m["metallic"] < 0.5 and slot != "plate":
        # subtle moulded-surface micro texture
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 900.0
        noise.inputs["Detail"].default_value = 6.0
        noise.location = (-450, -250)
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.03
        bump.location = (-200, -250)
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _bump(nt, bsdf, height_socket, strength, loc):
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    bump.location = loc
    nt.links.new(height_socket, bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])


def _plate_finish(finish):
    """Add the faceplate finish (brushed along X, powder-coat grain, or smooth) to TF_Plate."""
    mat = bpy.data.materials[MAT_NAMES["plate"]]
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    for n in [n for n in nt.nodes if n.type in ("TANGENT", "TEX_NOISE", "BUMP", "TEX_COORD", "MAPPING", "COMBXYZ")]:
        nt.nodes.remove(n)
    if finish == "smooth":
        return
    tc = nt.nodes.new("ShaderNodeTexCoord")
    tc.location = (-900, -300)
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.location = (-700, -300)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-450, -300)
    nt.links.new(mp.outputs["Vector"], noise.inputs["Vector"])
    if finish == "brushed":
        # long streaks along X: stretch the noise and line the anisotropy up with X
        mp.inputs["Scale"].default_value = (1.0, 6000.0, 1.0)
        noise.inputs["Detail"].default_value = 2.0
        _bump(nt, bsdf, noise.outputs["Fac"], 0.08, (-200, -300))
        xyz = nt.nodes.new("ShaderNodeCombineXYZ")
        xyz.inputs["X"].default_value = 1.0
        xyz.location = (-200, -550)
        nt.links.new(xyz.outputs["Vector"], bsdf.inputs["Tangent"])
        bsdf.inputs["Anisotropic"].default_value = 0.8
    else:
        mp.inputs["Scale"].default_value = (4000.0, 4000.0, 4000.0)
        noise.inputs["Detail"].default_value = 8.0
        _bump(nt, bsdf, noise.outputs["Fac"], 0.12, (-200, -300))


def _fixed_material(slot, color, metallic, roughness):
    mat = bpy.data.materials.get(MAT_NAMES[slot]) or bpy.data.materials.new(MAT_NAMES[slot])
    mat.use_nodes = True
    b = mat.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = roughness
    return mat


def _wood_material(key):
    """Procedural wood: growth rings as waves along Y, plus fine fibres."""
    wood = presets.LIBRARY["woods"].get(key, presets.LIBRARY["woods"]["walnut"])
    mat = bpy.data.materials.get(MAT_NAMES["wood"]) or bpy.data.materials.new(MAT_NAMES["wood"])
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wave = nt.nodes.new("ShaderNodeTexWave")
    fib_map = nt.nodes.new("ShaderNodeMapping")
    fibre = nt.nodes.new("ShaderNodeTexNoise")
    mix = nt.nodes.new("ShaderNodeMath")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    for n, loc in ((tc, (-1100, 0)), (wave, (-850, 150)), (fib_map, (-850, -200)), (fibre, (-650, -200)),
                   (mix, (-450, 0)), (ramp, (-250, 0)), (bsdf, (50, 0)), (out, (350, 0))):
        n.location = loc
    wave.wave_type, wave.bands_direction = "BANDS", "X"
    wave.inputs["Scale"].default_value = 160.0
    wave.inputs["Distortion"].default_value = 1.5
    wave.inputs["Detail"].default_value = 2.0
    nt.links.new(tc.outputs["Object"], wave.inputs["Vector"])
    nt.links.new(tc.outputs["Object"], fib_map.inputs["Vector"])
    fib_map.inputs["Scale"].default_value = (3000.0, 40.0, 3000.0)
    nt.links.new(fib_map.outputs["Vector"], fibre.inputs["Vector"])
    mix.operation = "MULTIPLY_ADD"
    mix.inputs[1].default_value = 0.35
    nt.links.new(fibre.outputs["Fac"], mix.inputs[0])
    nt.links.new(wave.outputs["Fac"], mix.inputs[2])
    nt.links.new(mix.outputs["Value"], ramp.inputs["Fac"])
    el = ramp.color_ramp.elements
    el[0].position, el[0].color = 0.25, (*wood["light"], 1)
    el[1].position, el[1].color = 1.0, (*wood["dark"], 1)
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.55
    bsdf.inputs["Coat Weight"].default_value = 0.3
    bsdf.inputs["Coat Roughness"].default_value = 0.2
    _bump(nt, bsdf, fibre.outputs["Fac"], 0.05, (-200, -300))
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def _panel_material(color):
    mat = bpy.data.materials.get("TF_Panel") or bpy.data.materials.new("TF_Panel")
    mat.use_nodes = True
    b = mat.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = 0.6
    b.inputs["Roughness"].default_value = 0.45
    return mat


# ===== Mesh =====
def _mesh(part, names=None, mesh_name=None):
    """Mesh from a geometry part; names maps material slots to material names (default: the TF_ materials)."""
    names = names or MAT_NAMES
    me = bpy.data.meshes.new(mesh_name or f"TF_{part['name']}")
    pos = part["positions"]
    verts = [(pos[i] * MM, pos[i + 1] * MM, pos[i + 2] * MM) for i in range(0, len(pos), 3)]
    faces, mats = [], []
    order = list(MESH_MATS)
    for mat, ids in part["groups"].items():
        for i in range(0, len(ids), 3):
            faces.append(ids[i:i + 3])
            mats.append(order.index(mat))
    me.from_pydata(verts, [], faces)
    for slot in order:
        me.materials.append(bpy.data.materials.get(names[slot]))
    me.polygons.foreach_set("material_index", mats)
    me.polygons.foreach_set("use_smooth", [True] * len(faces))
    me.update()
    return me


# ===== World + lights =====
def _world(strength):
    world = bpy.data.worlds.get("TF_World") or bpy.data.worlds.new("TF_World")
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    for i, n in enumerate((tc, sep, ramp, bg, out)):
        n.location = (i * 250 - 600, 0)
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    # studio gradient: dark floor, bright ceiling (gives metals something to reflect)
    el = ramp.color_ramp.elements
    el[0].position, el[0].color = 0.45, (0.015, 0.015, 0.017, 1)
    el[1].position, el[1].color = 1.0, (0.5, 0.5, 0.5, 1)
    mid = el.new(0.6)
    mid.color = (0.16, 0.16, 0.17, 1)
    bg.inputs["Strength"].default_value = strength
    return world


def _light(col, name, direction, intensity, softness, target, dist):
    ld = bpy.data.lights.get(name) or bpy.data.lights.new(name, "AREA")
    ob = _object(col, name, ld)
    d = Vector(direction).normalized() * dist
    ob.location = d
    ld.shape = "DISK"
    ld.size = max(0.002, softness * dist * 0.8)
    ld.energy = intensity * 18.0 * dist * dist  # keeps irradiance independent of control size
    _track(ob, target)
    return ob


# ===== Build =====
def current_preset(context):
    return props.to_preset(context.scene.terrorforge)


def rebuild(context):
    p = current_preset(context)
    if p["type"] == "faceplate":
        p["faceplate"] = geometry.faceplate_normalize(p["faceplate"])
        props.sync_normalized(context.scene.terrorforge, p["faceplate"])
    col = _collection(context)
    for slot in props.MAT_SLOTS:
        _material(slot, p["materials"][slot])
    _plate_finish(p["faceplate"]["finish"])
    _wood_material(p["faceplate"]["sides"]["wood"])
    sf = presets.LIBRARY["screwFinishes"].get(p["faceplate"]["screws"]["finish"], presets.LIBRARY["screwFinishes"]["chrome"])
    _fixed_material("screw", sf["color"], sf["metallic"], sf["roughness"])
    _fixed_material("recess", (0.005, 0.005, 0.005), 0.0, 0.6)
    plate = p["type"] == "faceplate"

    rig = _object(col, RIG, None)
    rig.empty_display_type = "CIRCLE"
    rig_fixed = _object(col, RIG_FIXED, None)
    rig_fixed.empty_display_size = 0.001

    built = geometry.build_control(p)
    names = set()
    for part in built["parts"]:
        name = f"TF_{part['name'].capitalize()}"
        ob = _object(col, name, _mesh(part))
        ob.parent = rig_fixed if part.get("fixed") else rig
        names.add(name)
    for ob in list(col.objects):
        if ob.name.startswith("TF_") and ob.type == "MESH" and ob.name not in names and ob.name not in KEEP:
            me = ob.data
            bpy.data.objects.remove(ob)
            if me.users == 0:
                bpy.data.meshes.remove(me)

    ext_w, ext_h = geometry.frame_extent(p, built)
    _extent["w"], _extent["h"] = ext_w, ext_h
    size = max(ext_w, ext_h) * MM
    _marks_plane(col)
    build_items(col, p)
    if plate:
        _panel_plane(col, PRINT, (geometry.PLATE_T + 0.01) * MM, False)
        _panel_plane(col, GLOW, (geometry.PLATE_T + 0.02) * MM, True)
    else:
        for name in (PRINT, GLOW):
            ob = bpy.data.objects.get(name)
            if ob:
                ob.hide_viewport = ob.hide_render = True
    rig.empty_display_size = max(built["width"], built["length"]) * MM * 0.6

    # panel / shadow catcher
    panel_me = bpy.data.meshes.get("TF_Panel")
    if panel_me is None:
        panel_me = bpy.data.meshes.new("TF_Panel")
        s = 0.5
        panel_me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    panel = _object(col, "TF_Panel", panel_me)
    if not panel_me.materials:
        panel_me.materials.append(None)
    panel_me.materials[0] = _panel_material(p["lighting"]["panelColor"])
    panel.is_shadow_catcher = True
    panel.hide_render = plate or not p["export"]["shadow"]
    panel.hide_viewport = plate

    # lights
    lib = presets.LIBRARY["lighting"].get(p["lighting"]["preset"], presets.LIBRARY["lighting"]["studio"])
    dist = size * 5
    _light(col, "TF_Light_Key", lib["key"]["dir"], lib["key"]["intensity"], lib["key"]["softness"], rig, dist)
    _light(col, "TF_Light_Fill", lib["fill"]["dir"], lib["fill"]["intensity"], 1.0, rig, dist)
    context.scene.world = _world(lib["environment"])

    # cameras
    cd = bpy.data.cameras.get(CAM_TOP) or bpy.data.cameras.new(CAM_TOP)
    cd.type = "ORTHO"
    cd.ortho_scale = size
    cd.clip_start, cd.clip_end = 0.001, 10
    cam = _object(col, CAM_TOP, cd)
    cam.location = (0, 0, max(0.1, built["height"] * MM * 4))
    cam.rotation_euler = (0, 0, 0)
    pd = bpy.data.cameras.get(CAM_PREVIEW) or bpy.data.cameras.new(CAM_PREVIEW)
    pd.lens = 100
    pd.clip_start, pd.clip_end = 0.001, 10
    pv = _object(col, CAM_PREVIEW, pd)
    near = max(built["width"], built["length"], built["height"]) * MM * (0.8 if plate else 1.6)
    pv.location = (0, -near * 4.2, near * 3.3)
    _track(pv, rig)
    if context.scene.camera is None:
        context.scene.camera = cam

    apply_value(context)
    return p, built


def place(ob, fixed, t):
    """Place a control's empties for its value: knob turn, slider / switch offset, lever lift and tilt
    (the fixed empty takes the offset and lift only)."""
    ob.rotation_euler = (0, t["tilt"], t["rot"])
    ob.location = fixed.location = (t["x"] * MM, t["y"] * MM, t["z"] * MM)


def apply_value(context):
    rig = bpy.data.objects.get(RIG)
    if rig is None:
        return
    p = current_preset(context)
    place(rig, bpy.data.objects[RIG_FIXED], geometry.value_transform(p, context.scene.terrorforge.value))
    update_marks_preview(p, context.scene.terrorforge.value)
    if p["type"] == "faceplate":
        update_panel_planes(p, PANEL_PREVIEW_PX)


# ===== Faceplate layout: controls placed on the plate =====
def item_slug(name):
    return re.sub(r"[^a-z0-9]+", "-", (name or "item").lower()).strip("-") or "item"


def item_size(it):
    """Size factor of a placed control (its Size % in the layout)."""
    return max(0.1, it.get("size", 100) / 100)


def control_items(p):
    """Control items of a faceplate, sorted by name, with their full preset and built geometry.
    The panel's Control Shadows setting decides each control's shadow."""
    if p["type"] != "faceplate":
        return []
    shadow = p["faceplate"].get("controlShadows", True)
    out = []
    for it in sorted(p["faceplate"].get("items", []), key=lambda i: i["name"].lower()):
        if it["kind"] != "control":
            continue
        ip = presets.merge(presets.DEFAULTS, presets.migrate(dict(it["preset"])))
        ip["export"]["shadow"] = shadow
        out.append((it, ip, geometry.build_control(ip)))
    return out


def _remove_items():
    for ob in [o for o in bpy.data.objects if o.name.startswith(ITEM)]:
        me = ob.data if ob.type == "MESH" else None
        bpy.data.objects.remove(ob)
        if me is not None and me.users == 0:
            bpy.data.meshes.remove(me)
    for mat in [m for m in bpy.data.materials if m.name.startswith(ITEM) and m.users == 0]:
        bpy.data.materials.remove(mat)


def build_items(col, p):
    """Objects for every control item: an empty at the item position, a spin empty for its value, the meshes."""
    _remove_items()
    if p["type"] != "faceplate":
        return
    fp = geometry.faceplate_normalize(p["faceplate"])
    ds = fp["detailScale"]
    for it, ip, ib in control_items(p):
        tag = ITEM + item_slug(it["name"])
        names = dict(MAT_NAMES)
        for slot in ("body", "insert", "skirt", "indicator"):
            names[slot] = f"{tag}_{slot.capitalize()}"
            _material(slot, ip["materials"][slot], names[slot])
        root = _object(col, tag, None)
        root.empty_display_type = "PLAIN_AXES"
        root.empty_display_size = 0.005
        root.location = ((it["x"] - fp["widthPx"] / 2) / ds * MM, (fp["heightPx"] / 2 - it["y"]) / ds * MM,
                         geometry.PLATE_T * MM)
        root.scale = (item_size(it),) * 3
        spin = _object(col, tag + "_Spin", None)
        spin.empty_display_size = 0.003
        spin.parent = root
        fixed = _object(col, tag + "_Fixed", None)
        fixed.empty_display_size = 0.001
        fixed.parent = root
        place(spin, fixed, geometry.value_transform(ip, it["value"]))
        for part in ib["parts"]:
            ob = _object(col, f"{tag}_{part['name'].capitalize()}", _mesh(part, names, f"{tag}_{part['name']}"))
            ob.parent = fixed if part.get("fixed") else spin
            if hasattr(ob, "visible_shadow"):
                ob.visible_shadow = ip["export"]["shadow"]


def set_items_visible(visible):
    for ob in bpy.data.objects:
        if ob.name.startswith(ITEM):
            ob.hide_render = not visible


def panel_marks(p, w, h, mode):
    """Straight-alpha RGBA (rows top-down) of the marks of every control item on a w x h panel image.
    mode "print": printed marks only; "preview": printed marks + value rings/lights; "glow": lit parts + glow."""
    fp = geometry.faceplate_normalize(p["faceplate"])
    out = np.zeros((h, w, 4), np.float32)
    k = w / fp["widthPx"]
    for it, ip, ib in control_items(p):
        s = fp["detailScale"] * k * item_size(it)  # pixels per mm of this control
        ew, eh = geometry.frame_extent(ip, ib)
        iw, ih = int(math.ceil(ew * s)) + 2, int(math.ceil(eh * s)) + 2
        cx, cy = it["x"] * k, it["y"] * k
        x0, y0 = int(math.floor(cx - iw / 2)), int(math.floor(cy - ih / 2))
        buf = marks_raster.new_buffer(iw, ih)
        lx, ly = cx - x0, cy - y0  # exact centre inside the item buffer
        if mode in ("print", "preview"):
            marks_raster.draw_layer(buf, marks.build_track(ip), s, lx, ly)
            marks_raster.draw_layer(buf, marks.build_scale(ip), s, lx, ly)
        if mode == "preview":
            marks_raster.draw_layer(buf, marks.build_ring(ip, it["value"]), s, lx, ly)
        if mode == "glow":
            lit = [q for q in marks.build_ring(ip, it["value"]) if q["lit"]]
            marks_raster.draw_layer(buf, lit, s, lx, ly, marks.glow_for(ip))
        img = marks_raster.straight(buf).astype(np.float32)
        # composite into the panel, clipped to its edges
        ax0, ay0, ax1, ay1 = max(x0, 0), max(y0, 0), min(x0 + iw, w), min(y0 + ih, h)
        if ax0 >= ax1 or ay0 >= ay1:
            continue
        src = img[ay0 - y0:ay1 - y0, ax0 - x0:ax1 - x0]
        out[ay0:ay1, ax0:ax1] = marks_raster.over(src, out[ay0:ay1, ax0:ax1])
    return out


def _panel_plane(col, name, z, glow):
    me = bpy.data.meshes.get(name)
    if me is None:
        me = bpy.data.meshes.new(name)
        me.from_pydata([(-0.5, -0.5, 0), (0.5, -0.5, 0), (0.5, 0.5, 0), (-0.5, 0.5, 0)], [], [(0, 1, 2, 3)])
        uv = me.uv_layers.new()
        for loop, co in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop.uv = co
    ob = _object(col, name, me)
    ob.location = (0, 0, z)
    ob.scale = (_extent["w"] * MM, _extent["h"] * MM, 1)
    if hasattr(ob, "visible_shadow"):
        ob.visible_shadow = False
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        mix = nt.nodes.new("ShaderNodeMixShader")
        tr = nt.nodes.new("ShaderNodeBsdfTransparent")
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.name = "Marks"
        if glow:
            sh = nt.nodes.new("ShaderNodeEmission")
            sh.inputs["Strength"].default_value = 1.5
            nt.links.new(tex.outputs["Color"], sh.inputs["Color"])
            nt.links.new(sh.outputs["Emission"], mix.inputs[2])
        else:
            sh = nt.nodes.new("ShaderNodeBsdfPrincipled")
            sh.inputs["Roughness"].default_value = 0.6
            nt.links.new(tex.outputs["Color"], sh.inputs["Base Color"])
            nt.links.new(sh.outputs["BSDF"], mix.inputs[2])
        for i, n in enumerate((tex, sh, tr, mix, out)):
            n.location = (i * 220 - 600, 0)
        nt.links.new(tex.outputs["Alpha"], mix.inputs["Fac"])
        nt.links.new(tr.outputs["BSDF"], mix.inputs[1])
        nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
    if not me.materials:
        me.materials.append(mat)
    return ob


def update_panel_planes(p, width_px):
    """Paint the print and glow planes of a faceplate layout at width_px (aspect of the panel)."""
    show = bool(control_items(p))
    for name in (PRINT, GLOW):
        ob = bpy.data.objects.get(name)
        if ob:
            ob.hide_viewport = ob.hide_render = not show
    if not show:
        return
    fp = geometry.faceplate_normalize(p["faceplate"])
    w = int(width_px)
    h = max(1, round(w * fp["heightPx"] / fp["widthPx"]))
    for name, mode in ((PRINT, "preview"), (GLOW, "glow")):
        img = bpy.data.images.get(name)
        if img is None or tuple(img.size) != (w, h):
            if img:
                bpy.data.images.remove(img)
            img = bpy.data.images.new(name, w, h, alpha=True)
            img.alpha_mode = "STRAIGHT"
        img.pixels.foreach_set(panel_marks(p, w, h, mode)[::-1].ravel())
        img.update()
        bpy.data.materials[name].node_tree.nodes["Marks"].image = img


# ===== Marks preview (viewport only; marks are exported as separate 2D layers) =====
def has_marks(p):
    if p["type"] == "knob":
        return p["knob"]["scale"]["enabled"] or p["knob"]["ring"]["enabled"]
    if p["type"] == "slider":
        sl = p["slider"]
        return sl["track"]["enabled"] or sl["scale"]["enabled"] or sl["light"]["enabled"]
    if p["type"] in ("switch", "lever"):
        return p[p["type"]]["slot"]["enabled"]
    return False


def draw_marks(p, value, w, h, layers=("track", "scale", "ring")):
    """Straight-alpha RGBA (rows top-down) of the marks for one frame of w x h pixels.
    "ring" is the knob value ring or the slider value light."""
    buf = marks_raster.new_buffer(w, h)
    s = w / _extent["w"]
    if "track" in layers:
        marks_raster.draw_layer(buf, marks.build_track(p), s, w / 2, h / 2)
    if "scale" in layers:
        marks_raster.draw_layer(buf, marks.build_scale(p), s, w / 2, h / 2)
    if "ring" in layers:
        marks_raster.draw_layer(buf, marks.build_ring(p, value), s, w / 2, h / 2, marks.glow_for(p))
    return marks_raster.straight(buf)


def _marks_plane(col):
    me = bpy.data.meshes.get(MARKS)
    if me is None:
        me = bpy.data.meshes.new(MARKS)
        me.from_pydata([(-0.5, -0.5, 0), (0.5, -0.5, 0), (0.5, 0.5, 0), (-0.5, 0.5, 0)], [], [(0, 1, 2, 3)])
        uv = me.uv_layers.new()
        for loop, co in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop.uv = co
    ob = _object(col, MARKS, me)
    ob.hide_render = True
    ob.location = (0, 0, 0.00002)
    ob.scale = (_extent["w"] * MM, _extent["h"] * MM, 1)

    img = bpy.data.images.get(MARKS)
    size = _preview_size()
    if img is None or tuple(img.size) != size:
        if img:
            bpy.data.images.remove(img)
        img = bpy.data.images.new(MARKS, *size, alpha=True)
        img.alpha_mode = "STRAIGHT"
    mat = bpy.data.materials.get(MARKS)
    if mat is None:
        mat = bpy.data.materials.new(MARKS)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        mix = nt.nodes.new("ShaderNodeMixShader")
        tr = nt.nodes.new("ShaderNodeBsdfTransparent")
        em = nt.nodes.new("ShaderNodeEmission")
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.name = "Marks"
        for i, n in enumerate((tex, em, tr, mix, out)):
            n.location = (i * 220 - 600, 0)
        nt.links.new(tex.outputs["Color"], em.inputs["Color"])
        nt.links.new(tex.outputs["Alpha"], mix.inputs["Fac"])
        nt.links.new(tr.outputs["BSDF"], mix.inputs[1])
        nt.links.new(em.outputs["Emission"], mix.inputs[2])
        nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
    mat.node_tree.nodes["Marks"].image = img
    if not me.materials:
        me.materials.append(mat)


def _preview_size():
    """Preview image size: longest side MARKS_PREVIEW_PX, same aspect as the frame."""
    w, h = _extent["w"], _extent["h"]
    if w >= h:
        return MARKS_PREVIEW_PX, max(1, round(MARKS_PREVIEW_PX * h / w))
    return max(1, round(MARKS_PREVIEW_PX * w / h)), MARKS_PREVIEW_PX


def update_marks_preview(p, value):
    ob = bpy.data.objects.get(MARKS)
    if ob is None or _extent["w"] <= 0:
        return
    show = has_marks(p)
    ob.hide_viewport = not show
    if not show:
        return
    img = bpy.data.images[MARKS]
    px = draw_marks(p, value, *img.size)
    img.pixels.foreach_set(px[::-1].astype("float32").ravel())
    img.update()


def frame_sizes(p, built):
    if p["type"] == "faceplate":
        fp = geometry.faceplate_normalize(p["faceplate"])
        return [{"scale": s, "w": round(fp["widthPx"] * s), "h": round(fp["heightPx"] * s)} for s in p["export"]["scales"]]
    ext_w, ext_h = geometry.frame_extent(p, built)
    out = []
    for s in p["export"]["scales"]:
        w = round(p["export"]["size"] * s)
        out.append({"scale": s, "w": w, "h": round(w * ext_h / ext_w)})
    return out

