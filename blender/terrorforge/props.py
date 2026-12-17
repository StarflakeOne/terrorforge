"""Scene properties mirroring the preset format.

Every preset value has a property named after its path ("knob.height" -> "knob__height").
to_preset()/from_preset() convert between properties and preset dicts.
"""
import json

import bpy
from bpy.props import (BoolProperty, BoolVectorProperty, EnumProperty, FloatProperty,
                       FloatVectorProperty, IntProperty, StringProperty)

from . import presets

SCALES = (1, 2, 3, 4)
MAT_SLOTS = ("body", "insert", "skirt", "indicator", "plate")  # editable materials
MODES = [("bipolar", "Bipolar", ""), ("pointer", "Pointer", ""), ("unipolar", "Unipolar", "")]

# path, label, kind, min, max  (kind: float / int / bool / enum items)
FIELDS = [
    ("knob.baseDiameter", "Base Diameter", "float", 4, 40),
    ("knob.topDiameter", "Top Diameter", "float", 4, 40),
    ("knob.height", "Height", "float", 2, 40),
    ("knob.fillet", "Edge Rounding", "float", 0.05, 5),
    ("knob.knurl.count", "Ribs", "int", 0, 96),
    ("knob.knurl.depth", "Depth", "float", 0, 1.5),
    ("knob.knurl.fade", "Fade", "float", 0.1, 6),
    ("knob.skirt.enabled", "Skirt", "bool", 0, 0),
    ("knob.skirt.diameter", "Diameter", "float", 6, 60),
    ("knob.skirt.height", "Height", "float", 0.5, 10),
    ("knob.skirt.bevel", "Bevel", "float", 0, 3),
    ("knob.insert.enabled", "Insert", "bool", 0, 0),
    ("knob.insert.diameter", "Diameter", "float", 1, 40),
    ("knob.insert.depth", "Depth", "float", 0, 3),
    ("knob.indicator.style", "Style", [("cut", "Cut", ""), ("dot", "Dot", ""), ("line", "Line", ""), ("none", "None", ""),
                                       ("skirt-line", "Skirt Line", "")], 0, 0),
    ("knob.indicator.width", "Width", "float", 0.1, 4),
    ("knob.indicator.start", "Start", "factor", 0, 1),
    ("knob.indicator.end", "End", "factor", 0, 1),
    ("knob.scale.enabled", "Scale", "bool", 0, 0),
    ("knob.scale.style", "Style", [("dots", "Dots", ""), ("numbers", "Numbers", ""), ("ticks", "Ticks", ""),
                                   ("triangles", "Triangles", "")], 0, 0),
    ("knob.scale.count", "Count", "int", 2, 41),
    ("knob.scale.minor", "Minor Marks", "int", 0, 9),
    ("knob.scale.gap", "Gap", "float", 0, 10),
    ("knob.scale.size", "Size", "float", 0.3, 6),
    ("knob.scale.width", "Line Width", "float", 0.05, 2),
    ("knob.scale.numberFrom", "From", "factor", -1000, 1000),
    ("knob.scale.numberTo", "To", "factor", -1000, 1000),
    ("knob.scale.color", "Color", "color", 0, 0),
    ("knob.ring.enabled", "Value Ring", "bool", 0, 0),
    ("knob.ring.style", "Style", [("arc", "Arc", ""), ("radial-bars", "Radial Bars", ""),
                                  ("round-leds", "Round LEDs", ""), ("square-leds", "Square LEDs", "")], 0, 0),
    ("knob.ring.mode", "Mode", MODES, 0, 0),
    ("knob.ring.count", "Count", "int", 2, 64),
    ("knob.ring.gap", "Gap", "float", 0, 10),
    ("knob.ring.size", "Size", "float", 0.2, 6),
    ("knob.ring.width", "Width", "float", 0.1, 4),
    ("knob.ring.onColor", "On Color", "color", 0, 0),
    ("knob.ring.offColor", "Off Color", "color", 0, 0),
    ("knob.ring.offOpacity", "Off Opacity", "factor", 0, 1),
    ("knob.ring.glow", "Glow", "factor", 0, 1),
    ("slider.width", "Width", "float", 4, 40),
    ("slider.length", "Length", "float", 4, 40),
    ("slider.height", "Height", "float", 2, 30),
    ("slider.fillet", "Edge Rounding", "float", 0.05, 5),
    ("slider.squareness", "Squareness", "factor", 2, 12),
    ("slider.taper", "Taper", "float", 0, 4),
    ("slider.travel", "Travel", "float", 10, 150),
    ("slider.top.style", "Style", [("concave", "Concave", ""), ("flat", "Flat", ""), ("ridged", "Ridged", "")], 0, 0),
    ("slider.top.depth", "Dish Depth", "float", 0, 4),
    ("slider.top.ridges", "Ridges", "int", 0, 12),
    ("slider.top.ridgeHeight", "Ridge Height", "float", 0.05, 3),
    ("slider.indicator.style", "Style", [("line", "Line", ""), ("none", "None", "")], 0, 0),
    ("slider.indicator.width", "Width", "float", 0.1, 4),
    ("slider.track.enabled", "Track", "bool", 0, 0),
    ("slider.track.width", "Width", "float", 0.5, 10),
    ("slider.track.color", "Color", "color", 0, 0),
    ("slider.scale.enabled", "Scale", "bool", 0, 0),
    ("slider.scale.style", "Style", [("dots", "Dots", ""), ("numbers", "Numbers", ""), ("ticks", "Ticks", "")], 0, 0),
    ("slider.scale.side", "Side", [("both", "Both", ""), ("left", "Left", ""), ("right", "Right", "")], 0, 0),
    ("slider.scale.count", "Count", "int", 2, 41),
    ("slider.scale.minor", "Minor Marks", "int", 0, 9),
    ("slider.scale.gap", "Gap", "float", 0, 10),
    ("slider.scale.size", "Size", "float", 0.3, 6),
    ("slider.scale.width", "Line Width", "float", 0.05, 2),
    ("slider.scale.numberFrom", "From", "factor", -1000, 1000),
    ("slider.scale.numberTo", "To", "factor", -1000, 1000),
    ("slider.scale.color", "Color", "color", 0, 0),
    ("slider.light.enabled", "Value Light", "bool", 0, 0),
    ("slider.light.style", "Style", [("bar", "Bar", ""), ("leds", "LEDs", "")], 0, 0),
    ("slider.light.mode", "Mode", MODES, 0, 0),
    ("slider.light.count", "Count", "int", 2, 64),
    ("slider.light.width", "Width", "float", 0.2, 6),
    ("slider.light.onColor", "On Color", "color", 0, 0),
    ("slider.light.offColor", "Off Color", "color", 0, 0),
    ("slider.light.offOpacity", "Off Opacity", "factor", 0, 1),
    ("slider.light.glow", "Glow", "factor", 0, 1),
    ("switch.orientation", "Orientation", [("horizontal", "Horizontal", ""), ("vertical", "Vertical", "")], 0, 0),
    ("switch.positions", "Positions", [("2", "2", ""), ("3", "3", ""), ("4", "4", ""), ("5", "5", "")], 0, 0),
    ("switch.travel", "Travel", "float", 1, 60),
    ("switch.width", "Width", "float", 1, 30),
    ("switch.length", "Length", "float", 1, 30),
    ("switch.height", "Height", "float", 1, 20),
    ("switch.fillet", "Edge Rounding", "float", 0.05, 3),
    ("switch.ribs", "Ribs", "int", 0, 20),
    ("switch.ribHeight", "Rib Height", "float", 0, 2),
    ("switch.slot.enabled", "Slot", "bool", 0, 0),
    ("switch.slot.width", "Width", "float", 1, 40),
    ("switch.slot.length", "Length", "float", 1, 80),
    ("switch.slot.color", "Color", "color", 0, 0),
    ("lever.armWidth", "Arm Width", "float", 1, 30),
    ("lever.armThickness", "Arm Thickness", "float", 1, 30),
    ("lever.armLength", "Arm Length", "float", 1, 60),
    ("lever.fillet", "Edge Rounding", "float", 0.05, 5),
    ("lever.drumRadius", "Drum Radius", "float", 1, 60),
    ("lever.drumLength", "Drum Length", "float", 1, 60),
    ("lever.drumRise", "Drum Rise", "float", 0, 20),
    ("lever.angleRange", "Swing", "angle", 5, 120),
    ("lever.slot.enabled", "Slot", "bool", 0, 0),
    ("lever.slot.width", "Width", "float", 1, 60),
    ("lever.slot.length", "Length", "float", 1, 120),
    ("lever.slot.color", "Color", "color", 0, 0),
    ("faceplate.format", "Format", [("custom", "Custom", ""), ("rack-19", "Rack 19-inch", ""),
                                    ("rack-extension", "Rack Extension", "")], 0, 0),
    ("faceplate.units", "Rack Units", "int", 1, 12),
    ("faceplate.widthPx", "Width (px)", "int", 100, 8000),
    ("faceplate.heightPx", "Height (px)", "int", 50, 8000),
    ("faceplate.detailScale", "Detail Scale (px/mm)", "float", 0.5, 20),
    ("faceplate.cornerRadius", "Corner Radius", "float", 0, 20),
    ("faceplate.bevel", "Edge Rounding", "float", 0, 1.8),
    ("faceplate.finish", "Finish", [("brushed", "Brushed", ""), ("grain", "Grain", ""), ("smooth", "Smooth", "")], 0, 0),
    ("faceplate.sides.enabled", "Wood Sides", "bool", 0, 0),
    ("faceplate.sides.width", "Width", "float", 2, 60),
    ("faceplate.sides.height", "Height", "float", 0, 40),
    ("faceplate.sides.wood", "Wood", sorted(((k, v["label"], "") for k, v in presets.LIBRARY["woods"].items()),
                                             key=lambda i: i[1]), 0, 0),
    ("faceplate.rack.ears", "Rack Ears", "bool", 0, 0),
    ("faceplate.rack.rackScrews", "Rack Screws", "bool", 0, 0),
    ("faceplate.rack.rackScrewDiameter", "Screw Diameter", "float", 4, 20),
    ("faceplate.grid", "Snap Grid (px)", "int", 0, 100),
    ("faceplate.controlShadows", "Control Shadows", "bool", 0, 0),
    ("faceplate.screws.enabled", "Screws", "bool", 0, 0),
    ("faceplate.screws.count", "Count", [("4", "4", ""), ("6", "6", ""), ("8", "8", "")], 0, 0),
    ("faceplate.screws.style", "Drive", [("cross", "Cross", ""), ("hex", "Hex", ""), ("pozidriv", "Pozidriv", ""),
                                         ("slot", "Slot", ""), ("square", "Square", ""), ("torx", "Torx", ""),
                                         ("torx-security", "Torx Security", "")], 0, 0),
    ("faceplate.screws.head", "Head", [("cylinder", "Cylinder", ""), ("domed", "Domed", ""), ("flat", "Flat", "")], 0, 0),
    ("faceplate.screws.finish", "Finish", sorted(((k, v["label"], "") for k, v in presets.LIBRARY["screwFinishes"].items()),
                                                 key=lambda i: i[1]), 0, 0),
    ("faceplate.screws.diameter", "Diameter", "float", 1, 10),
    ("faceplate.screws.inset", "Inset", "float", 1, 30),
    ("faceplate.screws.randomRotation", "Random Rotation", "bool", 0, 0),
    ("faceplate.screws.seed", "Seed", "int", 1, 9999),
    ("export.frames", "Frames", "int", 2, 512),
    ("export.angleRange", "Rotation Range", "angle", 30, 360),
    ("export.size", "Frame Width (1x)", "int", 16, 1024),
    ("export.margin", "Margin", "float", 0, 10),
    ("export.shadow", "Shadow", "bool", 0, 0),
    ("export.combined", "Combined Strip", "bool", 0, 0),
]


INT_ENUMS = {"faceplate.screws.count", "switch.positions"}  # enums whose preset value is a number


def key(path):
    return path.replace(".", "__")


def _get(d, path):
    for k in path.split("."):
        d = d[k]
    return d


def _set(d, path, v):
    ks = path.split(".")
    for k in ks[:-1]:
        d = d[k]
    d[ks[-1]] = v


_suspend = False


def _changed(self, context):
    if not _suspend:
        from . import scene
        scene.rebuild(context)


def _value_changed(self, context):
    from . import scene
    scene.apply_value(context)


def _material_preset_changed(slot):
    def upd(self, context):
        global _suspend
        lib = presets.LIBRARY["materials"].get(getattr(self, f"mat_{slot}_preset"))
        if lib and not _suspend:
            _suspend = True
            setattr(self, f"mat_{slot}_color", lib["color"])
            setattr(self, f"mat_{slot}_metallic", lib["metallic"])
            setattr(self, f"mat_{slot}_roughness", lib["roughness"])
            setattr(self, f"mat_{slot}_coat", lib["coat"])
            _suspend = False
        _changed(self, context)
    return upd


def _material_items():
    items = sorted(((k, v["label"], "") for k, v in presets.LIBRARY["materials"].items()), key=lambda i: i[1])
    return items + [("custom", "Custom", "")]


def _lighting_items():
    return sorted(((k, v["label"], "") for k, v in presets.LIBRARY["lighting"].items()), key=lambda i: i[1])


def _preset_items(self, context):
    return [(p["name"], p["name"], "") for p in presets.PRESETS]


def _make_group():
    ann = {
        "name": StringProperty(name="Name", default="Untitled"),
        "type": EnumProperty(name="Type", items=[("faceplate", "Faceplate", ""), ("knob", "Knob", ""),
                                                 ("lever", "Lever", ""), ("slider", "Slider", ""),
                                                 ("switch", "Switch", "")], update=_changed),
        "preset": EnumProperty(name="Preset", items=_preset_items),
        "value": FloatProperty(name="Value", min=0, max=1, default=0.5, subtype="FACTOR", update=_value_changed),
        "lighting_preset": EnumProperty(name="Lighting", items=_lighting_items(), update=_changed),
        "lighting_panelColor": FloatVectorProperty(name="Panel Color", subtype="COLOR", size=3, min=0, max=1,
                                                   default=(0.6, 0.6, 0.62), update=_changed),
        "export_scales": BoolVectorProperty(name="Scales", size=len(SCALES), default=(True, True, True, False)),
        "samples": IntProperty(name="Samples", min=1, max=4096, default=128),
        "output_dir": StringProperty(name="Output Folder", subtype="DIR_PATH", default="//TerrorForge"),
        # faceplate layout items as JSON (edited in TerrorForge Web)
        "faceplate_items": StringProperty(name="Layout Items", default="[]", options={"HIDDEN"}, update=_changed),
    }
    for path, label, kind, lo, hi in FIELDS:
        k = key(path)
        if isinstance(kind, list):
            ann[k] = EnumProperty(name=label, items=kind, update=_changed)
        elif kind == "bool":
            ann[k] = BoolProperty(name=label, update=_changed)
        elif kind == "color":
            ann[k] = FloatVectorProperty(name=label, subtype="COLOR", size=3, min=0, max=1, update=_changed)
        elif kind == "int":
            ann[k] = IntProperty(name=label, min=lo, max=hi, update=_changed)
        elif kind == "angle":
            ann[k] = FloatProperty(name=label, min=lo, max=hi, precision=0, update=_changed)
        elif kind == "factor":
            ann[k] = FloatProperty(name=label, min=lo, max=hi, precision=2, update=_changed)
        else:
            ann[k] = FloatProperty(name=label, min=lo, max=hi, precision=2, unit="NONE", update=_changed)
    for slot in MAT_SLOTS:
        ann[f"mat_{slot}_preset"] = EnumProperty(name="Preset", items=_material_items(),
                                                 update=_material_preset_changed(slot))
        ann[f"mat_{slot}_color"] = FloatVectorProperty(name="Color", subtype="COLOR", size=3, min=0, max=1,
                                                       update=_changed)
        for prop, label in (("metallic", "Metallic"), ("roughness", "Roughness"), ("coat", "Clear Coat")):
            ann[f"mat_{slot}_{prop}"] = FloatProperty(name=label, min=0, max=1, subtype="FACTOR", update=_changed)
    return type("TerrorForgeProps", (bpy.types.PropertyGroup,), {"__annotations__": ann})


TerrorForgeProps = _make_group()


def to_preset(p):
    d = presets.merge(presets.DEFAULTS, {})
    d["name"] = p.name
    d["type"] = p.type
    for path, _label, kind, _lo, _hi in FIELDS:
        v = getattr(p, key(path))
        if kind == "color":
            v = [round(c, 4) for c in v]
        elif path in INT_ENUMS:
            v = int(v)
        elif isinstance(v, float):
            v = round(v, 4)
        _set(d, path, v)
    d["faceplate"]["items"] = json.loads(p.faceplate_items or "[]")
    d["lighting"] = {"preset": p.lighting_preset, "panelColor": [round(c, 4) for c in p.lighting_panelColor]}
    d["export"]["scales"] = [s for s, on in zip(SCALES, p.export_scales) if on] or [1]
    for slot in MAT_SLOTS:
        d["materials"][slot] = {
            "preset": getattr(p, f"mat_{slot}_preset"),
            "color": [round(c, 4) for c in getattr(p, f"mat_{slot}_color")],
            "metallic": round(getattr(p, f"mat_{slot}_metallic"), 4),
            "roughness": round(getattr(p, f"mat_{slot}_roughness"), 4),
            "coat": round(getattr(p, f"mat_{slot}_coat"), 4),
        }
    return d


def sync_normalized(p, fp):
    """Show the size fields a faceplate format fills in (see geometry.faceplate_normalize)."""
    global _suspend
    _suspend = True
    try:
        for k in ("units", "widthPx", "heightPx", "detailScale"):
            if abs(getattr(p, key("faceplate." + k)) - fp[k]) > 1e-6:
                setattr(p, key("faceplate." + k), fp[k])
        if p.faceplate__sides__enabled != fp["sides"]["enabled"]:
            p.faceplate__sides__enabled = fp["sides"]["enabled"]
    finally:
        _suspend = False


def from_preset(p, d, context=None):
    global _suspend
    _suspend = True
    try:
        p.name = d["name"]
        p.type = d["type"]
        for path, _label, kind, _lo, _hi in FIELDS:
            v = _get(d, path)
            setattr(p, key(path), str(v) if path in INT_ENUMS else v)
        p.faceplate_items = json.dumps(d["faceplate"].get("items", []))
        lighting = d["lighting"]["preset"]
        if lighting in presets.LIBRARY["lighting"]:
            p.lighting_preset = lighting
        p.lighting_panelColor = d["lighting"]["panelColor"]
        p.export_scales = [s in d["export"]["scales"] for s in SCALES]
        for slot in MAT_SLOTS:
            m = d["materials"][slot]
            mp = m["preset"] if m["preset"] in presets.LIBRARY["materials"] or m["preset"] == "custom" else "custom"
            setattr(p, f"mat_{slot}_preset", mp)
            setattr(p, f"mat_{slot}_color", m["color"])
            setattr(p, f"mat_{slot}_metallic", m["metallic"])
            setattr(p, f"mat_{slot}_roughness", m["roughness"])
            setattr(p, f"mat_{slot}_coat", m["coat"])
    finally:
        _suspend = False
    if context is not None:
        from . import scene
        scene.rebuild(context)
