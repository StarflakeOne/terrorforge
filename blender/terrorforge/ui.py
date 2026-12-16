"""Operators and the TerrorForge sidebar panel (3D View > Sidebar > TerrorForge)."""
import json

import bpy
from bpy_extras.io_utils import ExportHelper, ImportHelper

from . import presets, props, render, scene


# ===== Operators =====
class TF_OT_apply_preset(bpy.types.Operator):
    bl_idname = "terrorforge.apply_preset"
    bl_label = "Apply Preset"
    bl_description = "Load the selected built-in preset"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        p = context.scene.terrorforge
        props.from_preset(p, presets.by_name(p.preset), context)
        return {"FINISHED"}


class TF_OT_rebuild(bpy.types.Operator):
    bl_idname = "terrorforge.rebuild"
    bl_label = "Build"
    bl_description = "Build the control, lights and cameras in the TerrorForge collection"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        scene.rebuild(context)
        return {"FINISHED"}


class TF_OT_load_preset(bpy.types.Operator, ImportHelper):
    bl_idname = "terrorforge.load_preset"
    bl_label = "Load Preset"
    bl_description = "Load a TerrorForge preset (.json), e.g. one saved from the web app"
    filename_ext = ".json"
    filter_glob: bpy.props.StringProperty(default="*.json", options={"HIDDEN"})

    def execute(self, context):
        try:
            props.from_preset(context.scene.terrorforge, presets.load_file(self.filepath), context)
        except (OSError, ValueError, KeyError) as e:
            self.report({"ERROR"}, f"Could not load preset: {e}")
            return {"CANCELLED"}
        return {"FINISHED"}


class TF_OT_save_preset(bpy.types.Operator, ExportHelper):
    bl_idname = "terrorforge.save_preset"
    bl_label = "Save Preset"
    bl_description = "Save the current settings as a TerrorForge preset (.json)"
    filename_ext = ".json"
    filter_glob: bpy.props.StringProperty(default="*.json", options={"HIDDEN"})

    def invoke(self, context, event):
        self.filepath = render.slug(context.scene.terrorforge.name) + ".json"
        return super().invoke(context, event)

    def execute(self, context):
        with open(self.filepath, "w", encoding="utf-8") as f:
            json.dump(props.to_preset(context.scene.terrorforge), f, indent=2)
        return {"FINISHED"}


class TF_OT_render_filmstrip(bpy.types.Operator):
    bl_idname = "terrorforge.render_filmstrip"
    bl_label = "Render Filmstrip"
    bl_description = "Render all frames with Cycles and write filmstrips, manifest and preset"

    def execute(self, context):
        p = props.to_preset(context.scene.terrorforge)
        folder = render.render_panel(context) if render.has_layout(p) else render.render_filmstrip(context)["folder"]
        self.report({"INFO"}, f"Files written to {folder}")
        return {"FINISHED"}


# ===== Panel =====
def _section(layout, p, prop, title, toggle=None):
    box = layout.box()
    row = box.row(align=True)
    row.prop(p, prop, icon="DOWNARROW_HLT" if getattr(p, prop) else "RIGHTARROW", emboss=False, text="")
    if toggle:
        row.prop(p, props.key(toggle), text="")
    row.label(text=title)
    if not getattr(p, prop) or (toggle and not getattr(p, props.key(toggle))):
        return None
    col = box.column(align=True)
    col.use_property_split = True
    col.use_property_decorate = False
    return col


def _fields(col, p, paths):
    for path in paths:
        col.prop(p, props.key(path))


def _material(col, p, slot, title):
    col.separator()
    col.label(text=title)
    col.prop(p, f"mat_{slot}_preset")
    col.prop(p, f"mat_{slot}_color")
    col.prop(p, f"mat_{slot}_metallic")
    col.prop(p, f"mat_{slot}_roughness")
    col.prop(p, f"mat_{slot}_coat")


class TF_PT_main(bpy.types.Panel):
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "TerrorForge"
    bl_label = "TerrorForge"

    def draw(self, context):
        p = context.scene.terrorforge
        ui = context.window_manager.terrorforge_ui
        lay = self.layout

        row = lay.row(align=True)
        row.prop(p, "preset", text="")
        row.operator("terrorforge.apply_preset", text="", icon="IMPORT")
        row = lay.row(align=True)
        row.operator("terrorforge.load_preset", text="Load…", icon="FILE_FOLDER")
        row.operator("terrorforge.save_preset", text="Save…", icon="FILE_TICK")
        col = lay.column()
        col.use_property_split = True
        col.prop(p, "name")
        lay.row().prop(p, "type", expand=True)

        knob = p.type == "knob"
        plate = p.type == "faceplate"
        if plate:
            fmt = p.faceplate__format
            c = _section(lay, ui, "shape", "Shape")
            if c:
                _fields(c, p, ("faceplate.format",))
                if fmt != "custom":
                    _fields(c, p, ("faceplate.units",))
                if fmt != "rack-extension":
                    _fields(c, p, ("faceplate.widthPx",))
                if fmt == "custom":
                    _fields(c, p, ("faceplate.heightPx", "faceplate.detailScale"))
                _fields(c, p, ("faceplate.cornerRadius", "faceplate.bevel", "faceplate.finish"))
            if fmt != "custom":
                c = _section(lay, ui, "rack", "Rack Ears", toggle="faceplate.rack.ears")
                if c:
                    _fields(c, p, ("faceplate.rack.rackScrews",))
                    if p.faceplate__rack__rackScrews:
                        _fields(c, p, ("faceplate.rack.rackScrewDiameter",))
            else:
                c = _section(lay, ui, "sides", "Wood Sides", toggle="faceplate.sides.enabled")
                if c:
                    _fields(c, p, ("faceplate.sides.width", "faceplate.sides.height", "faceplate.sides.wood"))
            c = _section(lay, ui, "screws", "Screws", toggle="faceplate.screws.enabled")
            if c:
                _fields(c, p, ("faceplate.screws.count", "faceplate.screws.style", "faceplate.screws.head",
                               "faceplate.screws.finish", "faceplate.screws.diameter", "faceplate.screws.inset",
                               "faceplate.screws.randomRotation"))
                if p.faceplate__screws__randomRotation:
                    _fields(c, p, ("faceplate.screws.seed",))
        elif knob:
            c = _section(lay, ui, "shape", "Shape")
            if c:
                _fields(c, p, ("knob.baseDiameter", "knob.topDiameter", "knob.height", "knob.fillet"))
            c = _section(lay, ui, "knurl", "Knurl")
            if c:
                _fields(c, p, ("knob.knurl.count", "knob.knurl.depth", "knob.knurl.fade"))
            c = _section(lay, ui, "skirt", "Skirt", toggle="knob.skirt.enabled")
            if c:
                _fields(c, p, ("knob.skirt.diameter", "knob.skirt.height", "knob.skirt.bevel"))
            c = _section(lay, ui, "insert", "Insert", toggle="knob.insert.enabled")
            if c:
                _fields(c, p, ("knob.insert.diameter", "knob.insert.depth"))
            c = _section(lay, ui, "indicator", "Indicator")
            if c:
                _fields(c, p, ("knob.indicator.style", "knob.indicator.width", "knob.indicator.start",
                               "knob.indicator.end"))
            c = _section(lay, ui, "scale", "Scale", toggle="knob.scale.enabled")
            if c:
                style = p.knob__scale__style
                _fields(c, p, ("knob.scale.style", "knob.scale.count"))
                if style in ("dots", "ticks"):
                    _fields(c, p, ("knob.scale.minor",))
                _fields(c, p, ("knob.scale.gap", "knob.scale.size"))
                if style in ("numbers", "ticks"):
                    _fields(c, p, ("knob.scale.width",))
                if style == "numbers":
                    _fields(c, p, ("knob.scale.numberFrom", "knob.scale.numberTo"))
                _fields(c, p, ("knob.scale.color",))
            c = _section(lay, ui, "ring", "Value Ring", toggle="knob.ring.enabled")
            if c:
                _fields(c, p, ("knob.ring.style", "knob.ring.mode", "knob.ring.count", "knob.ring.gap",
                               "knob.ring.size"))
                if p.knob__ring__style in ("radial-bars", "square-leds"):
                    _fields(c, p, ("knob.ring.width",))
                _fields(c, p, ("knob.ring.onColor", "knob.ring.offColor", "knob.ring.offOpacity", "knob.ring.glow"))
        elif p.type == "switch":
            c = _section(lay, ui, "shape", "Shape")
            if c:
                _fields(c, p, ("switch.orientation", "switch.positions", "switch.travel", "switch.width",
                               "switch.length", "switch.height", "switch.fillet", "switch.ribs", "switch.ribHeight"))
            c = _section(lay, ui, "track", "Slot", toggle="switch.slot.enabled")
            if c:
                _fields(c, p, ("switch.slot.width", "switch.slot.length", "switch.slot.color"))
        elif p.type == "lever":
            c = _section(lay, ui, "shape", "Shape")
            if c:
                _fields(c, p, ("lever.armWidth", "lever.armThickness", "lever.armLength", "lever.fillet",
                               "lever.drumRadius", "lever.drumLength", "lever.drumRise", "lever.angleRange"))
            c = _section(lay, ui, "track", "Slot", toggle="lever.slot.enabled")
            if c:
                _fields(c, p, ("lever.slot.width", "lever.slot.length", "lever.slot.color"))
        else:
            c = _section(lay, ui, "shape", "Shape")
            if c:
                _fields(c, p, ("slider.width", "slider.length", "slider.height", "slider.fillet",
                               "slider.squareness", "slider.taper", "slider.travel"))
            c = _section(lay, ui, "top", "Top")
            if c:
                _fields(c, p, ("slider.top.style", "slider.top.depth", "slider.top.ridges", "slider.top.ridgeHeight"))
            c = _section(lay, ui, "indicator", "Indicator")
            if c:
                _fields(c, p, ("slider.indicator.style", "slider.indicator.width"))
            c = _section(lay, ui, "track", "Track", toggle="slider.track.enabled")
            if c:
                _fields(c, p, ("slider.track.width", "slider.track.color"))
            c = _section(lay, ui, "scale", "Scale", toggle="slider.scale.enabled")
            if c:
                style = p.slider__scale__style
                _fields(c, p, ("slider.scale.style", "slider.scale.side", "slider.scale.count"))
                if style in ("dots", "ticks"):
                    _fields(c, p, ("slider.scale.minor",))
                _fields(c, p, ("slider.scale.gap", "slider.scale.size"))
                if style in ("numbers", "ticks"):
                    _fields(c, p, ("slider.scale.width",))
                if style == "numbers":
                    _fields(c, p, ("slider.scale.numberFrom", "slider.scale.numberTo"))
                _fields(c, p, ("slider.scale.color",))
            c = _section(lay, ui, "ring", "Value Light", toggle="slider.light.enabled")
            if c:
                _fields(c, p, ("slider.light.style", "slider.light.mode", "slider.light.count", "slider.light.width",
                               "slider.light.onColor", "slider.light.offColor", "slider.light.offOpacity",
                               "slider.light.glow"))

        if plate:
            c = _section(lay, ui, "layout", "Layout")
            if c:
                items = sorted(json.loads(p.faceplate_items or "[]"), key=lambda i: i["name"].lower())
                _fields(c, p, ("faceplate.controlShadows",))
                if not items:
                    c.label(text="No items yet")
                for it in items:
                    kind = "Screw" if it["kind"] == "screw" else it["preset"]["type"].capitalize()
                    size = "" if it["kind"] == "screw" else f'  ·  {it.get("size", 100)} %'
                    c.label(text=f'{it["name"]}  ·  {kind}  ·  {it["x"]}, {it["y"]} px{size}',
                            icon="DOT" if it["kind"] == "screw" else "MESH_CYLINDER")
                c.label(text="Edit the layout in TerrorForge Web, then Load… here", icon="INFO")
        c = _section(lay, ui, "materials", "Materials")
        if c and plate:
            _material(c, p, "plate", "Plate")
        elif c and p.type == "lever":
            _material(c, p, "body", "Arm")
            _material(c, p, "insert", "Drum")
        elif c:
            _material(c, p, "body", "Body")
            if knob and p.knob__insert__enabled:
                _material(c, p, "insert", "Insert")
            if knob and p.knob__skirt__enabled:
                _material(c, p, "skirt", "Skirt")
            if p.type != "switch":
                _material(c, p, "indicator", "Indicator")
        c = _section(lay, ui, "lighting", "Lighting")
        if c:
            c.prop(p, "lighting_preset")
            c.prop(p, "lighting_panelColor")
        c = _section(lay, ui, "export", "Export")
        if c and not plate:
            if p.type != "switch":
                _fields(c, p, ("export.frames",))
            if knob:
                _fields(c, p, ("export.angleRange",))
            _fields(c, p, ("export.size", "export.margin", "export.shadow"))
            if scene.has_marks(props.to_preset(p)):
                _fields(c, p, ("export.combined",))
        if c:
            row = c.row(heading="Scales", align=True)
            for i, s in enumerate(props.SCALES):
                row.prop(p, "export_scales", index=i, text=f"{s}x", toggle=True)
            c.prop(p, "samples")
            c.prop(p, "output_dir")

        lay.separator()
        col = lay.column()
        col.use_property_split = True
        col.prop(p, "value", slider=True)
        row = lay.row(align=True)
        row.scale_y = 1.4
        row.operator("terrorforge.rebuild", icon="MESH_CYLINDER")
        label = ("Render Panel" if render.has_layout(props.to_preset(p)) else "Render Image") if plate else "Render Filmstrip"
        row.operator("terrorforge.render_filmstrip", icon="RENDER_ANIMATION", text=label)


class TF_UIState(bpy.types.PropertyGroup):
    shape: bpy.props.BoolProperty(default=True)
    knurl: bpy.props.BoolProperty(default=True)
    skirt: bpy.props.BoolProperty(default=True)
    insert: bpy.props.BoolProperty(default=True)
    top: bpy.props.BoolProperty(default=True)
    indicator: bpy.props.BoolProperty(default=True)
    sides: bpy.props.BoolProperty(default=True)
    rack: bpy.props.BoolProperty(default=True)
    layout: bpy.props.BoolProperty(default=True)
    screws: bpy.props.BoolProperty(default=True)
    track: bpy.props.BoolProperty(default=True)
    scale: bpy.props.BoolProperty(default=True)
    ring: bpy.props.BoolProperty(default=True)
    materials: bpy.props.BoolProperty(default=False)
    lighting: bpy.props.BoolProperty(default=False)
    export: bpy.props.BoolProperty(default=False)


CLASSES = (TF_UIState, TF_OT_apply_preset, TF_OT_rebuild, TF_OT_load_preset, TF_OT_save_preset,
           TF_OT_render_filmstrip, TF_PT_main)
