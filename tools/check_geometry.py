"""Checks that the Python ports (geometry.py, marks.py) match web/src/geometry.js and marks.js.

    python3 tools/check_geometry.py
"""
import json
import pathlib
import subprocess
import sys
import types

ROOT = pathlib.Path(__file__).resolve().parent.parent
# load the add-on's pure-Python modules without running its __init__ (which needs Blender)
_pkg = types.ModuleType("terrorforge")
_pkg.__path__ = [str(ROOT / "blender" / "terrorforge")]
sys.modules["terrorforge"] = _pkg
from terrorforge import geometry, marks  # noqa: E402

JS = """
import { buildControl, frameCount, frameExtent, valueTransform } from "./web/src/geometry.js";
import { buildRing, buildScale, buildTrack } from "./web/src/marks.js";
import { DEFAULTS, PRESETS } from "./web/src/presets.js";
const merge = (a, b) => { const o = structuredClone(a); for (const [k, v] of Object.entries(b || {}))
  o[k] = v && typeof v === "object" && !Array.isArray(v) && o[k] ? merge(o[k], v) : v; return o; };
const out = {};
const MODES = ["bipolar", "pointer", "unipolar"], STYLES = ["arc", "radial-bars", "round-leds", "square-leds"];
const SCALES = ["dots", "numbers", "ticks", "triangles"];
for (const p of PRESETS) {
  const s = merge(DEFAULTS, p), b = buildControl(s);
  const marks = [];
  if (s.type === "knob") {
    for (const mode of MODES) for (const style of STYLES) for (const v of [0, 0.31, 0.5, 0.77, 1]) {
      const t = structuredClone(s); Object.assign(t.knob.ring, { enabled: true, mode, style });
      marks.push(buildRing(t, v));
    }
    for (const style of SCALES) {
      const t = structuredClone(s); Object.assign(t.knob.scale, { enabled: true, style, minor: 1, numberFrom: -5, numberTo: 5 });
      marks.push(buildScale(t));
    }
  }
  if (s.type === "slider") {
    for (const mode of MODES) for (const style of ["bar", "leds"]) for (const v of [0, 0.31, 0.5, 0.77, 1]) {
      const t = structuredClone(s); Object.assign(t.slider.light, { enabled: true, mode, style });
      marks.push(buildRing(t, v));
    }
    for (const style of ["dots", "numbers", "ticks"]) for (const side of ["both", "left", "right"]) {
      const t = structuredClone(s); Object.assign(t.slider.scale, { enabled: true, style, side, minor: 1, numberFrom: -5, numberTo: 5 });
      Object.assign(t.slider.track, { enabled: true });
      marks.push(buildScale(t), buildTrack(t), frameExtent(t, b));
    }
  }
  if (s.type === "switch" || s.type === "lever") {
    for (const orientation of ["horizontal", "vertical"]) {
      const t = structuredClone(s);
      if (s.type === "switch") t.switch.orientation = orientation;
      marks.push(buildTrack(t), frameExtent(t, buildControl(t)), [frameCount(t)]);
      for (const v of [0, 0.3, 0.5, 0.7, 1]) marks.push(valueTransform(t, v));
    }
  }
  const variants = [];
  if (s.type === "faceplate") {
    for (const style of ["cross", "hex", "pozidriv", "slot", "square", "torx", "torx-security"])
      for (const head of ["cylinder", "domed", "flat"]) for (const count of [4, 6, 8]) {
        const t = structuredClone(s);
        Object.assign(t.faceplate.screws, { enabled: true, style, head, count, randomRotation: true, seed: 7 });
        Object.assign(t.faceplate.sides, { enabled: true, height: 5.5 }); t.faceplate.detailScale = 3.3;
        variants.push(buildControl(t));
      }
    const ITEMS = [{ kind: "screw", x: 120, y: 60, mirror: "both" }, { kind: "screw", x: 400, y: 30, mirror: "vertical" },
      { kind: "screw", x: 400, y: 200, mirror: "horizontal" }, { kind: "control", x: 300, y: 150 }];
    for (const format of ["custom", "rack-19", "rack-extension"]) for (const units of [1, 3, 6]) {
      const t = structuredClone(s);
      Object.assign(t.faceplate, { format, units, items: ITEMS });
      variants.push(buildControl(t));
    }
  }
  out[p.name] = { ...b, extent: frameExtent(s, b), marks, variants };
}
console.log(JSON.stringify(out));
"""


def merge(a, b):
    o = json.loads(json.dumps(a))
    for k, v in (b or {}).items():
        o[k] = merge(o[k], v) if isinstance(v, dict) and isinstance(o.get(k), dict) else v
    return o


def close(a, b):
    """Deep comparison with float tolerance."""
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(close(a[k], b[k]) for k in a)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return len(a) == len(b) and all(close(x, y) for x, y in zip(a, b))
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool):
        return abs(a - b) < 1e-9
    return a == b


def main():
    js = json.loads(subprocess.run(["node", "--input-type=module", "-e", JS], cwd=ROOT,
                                   capture_output=True, text=True, check=True).stdout)
    defaults = json.loads((ROOT / "presets" / "_defaults.json").read_text())
    ok = True
    for f in sorted((ROOT / "presets").glob("*.json")):
        if f.name.startswith("_"):
            continue
        preset = merge(defaults, json.loads(f.read_text()))
        py = geometry.build_control(preset)
        ref = js[preset["name"]]
        for pp, pj in zip(py["parts"], ref["parts"]):
            dmax = max((abs(a - b) for a, b in zip(pp["positions"], pj["positions"])), default=0)
            same = (len(pp["positions"]) == len(pj["positions"]) and dmax < 1e-9
                    and pp["groups"] == {k: v for k, v in pj["groups"].items()})
            ok &= same
            print(f'{"OK  " if same else "FAIL"} {preset["name"]:<20} {pp["name"]:<10} {len(pp["positions"]) // 3} verts')
        ok &= len(py["parts"]) == len(ref["parts"])
        ext = geometry.frame_extent(preset, py)
        same = abs(ext[0] - ref["extent"]["w"]) < 1e-9 and abs(ext[1] - ref["extent"]["h"]) < 1e-9
        pm = []
        if preset["type"] == "knob":
            for mode in ("bipolar", "pointer", "unipolar"):
                for style in ("arc", "radial-bars", "round-leds", "square-leds"):
                    for v in (0, 0.31, 0.5, 0.77, 1):
                        t = merge(preset, {"knob": {"ring": {"enabled": True, "mode": mode, "style": style}}})
                        pm.append(marks.build_ring(t, v))
            for style in ("dots", "numbers", "ticks", "triangles"):
                t = merge(preset, {"knob": {"scale": {"enabled": True, "style": style, "minor": 1,
                                                      "numberFrom": -5, "numberTo": 5}}})
                pm.append(marks.build_scale(t))
        if preset["type"] == "slider":
            for mode in ("bipolar", "pointer", "unipolar"):
                for style in ("bar", "leds"):
                    for v in (0, 0.31, 0.5, 0.77, 1):
                        t = merge(preset, {"slider": {"light": {"enabled": True, "mode": mode, "style": style}}})
                        pm.append(marks.build_ring(t, v))
            for style in ("dots", "numbers", "ticks"):
                for side in ("both", "left", "right"):
                    t = merge(preset, {"slider": {"scale": {"enabled": True, "style": style, "side": side, "minor": 1,
                                                            "numberFrom": -5, "numberTo": 5},
                                                  "track": {"enabled": True}}})
                    w, h = geometry.frame_extent(t, py)
                    pm.extend([marks.build_scale(t), marks.build_track(t), {"w": w, "h": h}])
        if preset["type"] in ("switch", "lever"):
            for orientation in ("horizontal", "vertical"):
                t = merge(preset, {"switch": {"orientation": orientation}} if preset["type"] == "switch" else {})
                w, h = geometry.frame_extent(t, geometry.build_control(t))
                pm.extend([marks.build_track(t), {"w": w, "h": h}, [geometry.frame_count(t)]])
                pm.extend(geometry.value_transform(t, v) for v in (0, 0.3, 0.5, 0.7, 1))
        same &= close(pm, ref["marks"])
        pv = []
        if preset["type"] == "faceplate":
            for style in ("cross", "hex", "pozidriv", "slot", "square", "torx", "torx-security"):
                for head in ("cylinder", "domed", "flat"):
                    for count in (4, 6, 8):
                        t = merge(preset, {"faceplate": {"screws": {"enabled": True, "style": style, "head": head,
                                                                    "count": count, "randomRotation": True, "seed": 7},
                                                         "sides": {"enabled": True, "height": 5.5}, "detailScale": 3.3}})
                        pv.append(geometry.build_control(t))
            items = [{"kind": "screw", "x": 120, "y": 60, "mirror": "both"},
                     {"kind": "screw", "x": 400, "y": 30, "mirror": "vertical"},
                     {"kind": "screw", "x": 400, "y": 200, "mirror": "horizontal"},
                     {"kind": "control", "x": 300, "y": 150}]
            for fmt in ("custom", "rack-19", "rack-extension"):
                for units in (1, 3, 6):
                    t = merge(preset, {"faceplate": {"format": fmt, "units": units, "items": items}})
                    pv.append(geometry.build_control(t))
        same &= close(pv, ref["variants"])
        ok &= same
        print(f'{"OK  " if same else "FAIL"} {preset["name"]:<20} extent + {sum(len(m) for m in pm)} mark primitives')
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
