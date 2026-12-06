"""Preset loading and merging (same format as the web app)."""
import copy
import json
import pathlib

PRESET_DIR = pathlib.Path(__file__).parent / "presets"


def merge(base, over):
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        out[k] = merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else copy.deepcopy(v)
    return out


def _read(name):
    return json.loads((PRESET_DIR / name).read_text(encoding="utf-8"))


DEFAULTS = _read("_defaults.json")
LIBRARY = _read("_library.json")
PRESETS = sorted((_read(p.name) for p in PRESET_DIR.glob("*.json") if not p.name.startswith("_")),
                 key=lambda p: p["name"].lower())


def migrate(data):
    """Bring presets saved by older versions up to date (in place)."""
    fp = data.get("faceplate")
    if fp and "width" in fp and "widthPx" not in fp:
        # 0.3.0-0.3.1: plate size in mm plus image width in px
        sides = fp.get("sides", {})
        sw = sides.get("width", 14.0) if sides.get("enabled") else 0
        total = fp["width"] + 2 * sw
        scale = fp.get("imageWidth", 800) / total
        fp["widthPx"] = round(total * scale)
        fp["heightPx"] = round(fp.get("height", 80) * scale)
        fp["detailScale"] = round(scale, 2)
    if fp:
        for k in ("width", "height", "imageWidth"):
            fp.pop(k, None)
    return data


def by_name(name):
    for p in PRESETS:
        if p["name"] == name:
            return merge(DEFAULTS, p)
    return merge(DEFAULTS, {})


def load_file(path):
    data = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    if data.get("format") != "terrorforge-preset":
        raise ValueError("Not a TerrorForge preset")
    return merge(DEFAULTS, migrate(data))
