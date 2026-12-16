"""TerrorForge: photoreal knob, slider, switch and lever filmstrips for plugin UIs."""
import pathlib
import tomllib

import bpy

VERSION = tomllib.loads((pathlib.Path(__file__).parent / "blender_manifest.toml").read_text())["version"]

from . import presets, props, ui  # noqa: E402


@bpy.app.handlers.persistent
def _init_defaults(_dummy=None):
    """Give new scenes the default preset values (property defaults alone are zeros)."""
    for sc in bpy.data.scenes:
        p = sc.terrorforge
        if not p.get("_initialised"):
            props.from_preset(p, presets.by_name("TB-303 Style"))
            p["_initialised"] = True


def register():
    bpy.utils.register_class(props.TerrorForgeProps)
    for c in ui.CLASSES:
        bpy.utils.register_class(c)
    bpy.types.Scene.terrorforge = bpy.props.PointerProperty(type=props.TerrorForgeProps)
    bpy.types.WindowManager.terrorforge_ui = bpy.props.PointerProperty(type=ui.TF_UIState)
    bpy.app.handlers.load_post.append(_init_defaults)
    bpy.app.timers.register(_init_defaults, first_interval=0.1)


def unregister():
    if _init_defaults in bpy.app.handlers.load_post:
        bpy.app.handlers.load_post.remove(_init_defaults)
    del bpy.types.WindowManager.terrorforge_ui
    del bpy.types.Scene.terrorforge
    for c in reversed(ui.CLASSES):
        bpy.utils.unregister_class(c)
    bpy.utils.unregister_class(props.TerrorForgeProps)
