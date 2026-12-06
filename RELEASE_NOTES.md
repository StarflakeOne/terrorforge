# Release Notes

## 0.2.0

- **Scale**: printed marks around knobs as dots, numbers, ticks (with minor marks) or triangles, with count, gap, size, line width, number range and colour
- **Value ring**: arc, radial bars, round LEDs or square LEDs that follow the value in bipolar, pointer or unipolar mode, with on/off colours, off opacity and glow
- Scale and value ring export as separate layers in the same frame size as the knob, or merged into a combined strip
- Manifest lists frame sizes and layers in stacking order
- Both tools show the marks live: in the web 3D view and filmstrip view, and on a viewport-only plane in Blender
- New presets: LED Ring, Scale Ticks
- Web preview now uses the same studio gradient lighting as Blender, so dark materials no longer look washed out from above

## 0.1.0

First version.

- **TerrorForge Web**: browser designer with live 3D preview, filmstrip view with value scrubbing, preset load/save, and filmstrip export (zip with PNG strips, manifest and preset)
- **TerrorForge for Blender**: sidebar add-on with live rebuild, Cycles filmstrip rendering at 1x/2x/3x/4x, manifest and preset output, perspective preview camera
- **Knobs**: taper, edge rounding, knurled ribs, skirt, top insert, dot/line/skirt-line indicator
- **Sliders**: fader caps with squareness, taper and travel; concave, flat or ridged top; indicator line
- **Materials**: per-part presets and custom values; brushed aluminium gets concentric brushing in Blender
- **Lighting**: Dramatic, Soft and Studio setups
- **Presets**: Aluminium Skirted, Fader Classic, Fader Concave, Rubber Knob, TB-303 Style
- Shared preset format and identical geometry in both tools (checked by `tools/check_geometry.py`)
