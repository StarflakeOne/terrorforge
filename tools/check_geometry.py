"""Checks that blender/terrorforge/geometry.py and web/src/geometry.js build identical meshes.

    python3 tools/check_geometry.py
"""
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "blender" / "terrorforge"))
import geometry  # noqa: E402

JS = """
import { buildControl } from "./web/src/geometry.js";
import { DEFAULTS, PRESETS } from "./web/src/presets.js";
const merge = (a, b) => { const o = structuredClone(a); for (const [k, v] of Object.entries(b || {}))
  o[k] = v && typeof v === "object" && !Array.isArray(v) && o[k] ? merge(o[k], v) : v; return o; };
const out = {};
for (const p of PRESETS) { const s = merge(DEFAULTS, p); out[p.name] = buildControl(s); }
console.log(JSON.stringify(out));
"""


def merge(a, b):
    o = json.loads(json.dumps(a))
    for k, v in (b or {}).items():
        o[k] = merge(o[k], v) if isinstance(v, dict) and isinstance(o.get(k), dict) else v
    return o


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
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
