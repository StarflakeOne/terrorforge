# TerrorForge

TerrorForge generates photoreal knob and slider filmstrips for plugin and Rack Extension UIs.

It has two parts that share one preset format and one geometry definition:

- **TerrorForge Web**: a browser designer with a live 3D preview (three.js). Shape a control, check it in the filmstrip view, and export quick filmstrips.
- **TerrorForge for Blender**: a Blender add-on that builds the same control and renders final filmstrips in Cycles with real materials, soft shadows and studio lighting.

Design in the browser, save the preset, load it in Blender, and render.

## Features

- **Knobs**: base/top diameter (taper), height, edge rounding, knurled ribs (count, depth, fade), skirt, top insert, indicator (dot, line, skirt line)
- **Sliders**: fader cap with width, length, height, edge rounding, squareness, taper and travel; concave, flat or ridged top; indicator line
- **Materials**: per part (body, insert, skirt, indicator) with presets (anodized/brushed aluminium, chrome, plastics, rubber, paints) or custom colour, metallic, roughness and clear coat
- **Lighting**: Dramatic, Soft and Studio setups, matched between both tools
- **Export**: vertical filmstrips at 1x/2x/3x/4x, any frame count and rotation range, transparent background with optional shadow, plus `manifest.json` (frame sizes, frame count) and the preset used

## TerrorForge Web

Open `web/index.html` in a browser. No server or installation needed.

- **Preset** picks a starting point; **Load…** and **Save…** read and write preset `.json` files
- Drag in the 3D view to orbit; the **Filmstrip View** shows exactly what gets exported, and **Value** scrubs through the frames
- **Export Filmstrip** downloads a zip with the filmstrips, `manifest.json` and the preset

## TerrorForge for Blender

Requires Blender 5.2 or later.

1. **Edit → Preferences → Get Extensions → ⌄ → Install from Disk…** and pick `terrorforge-blender-<version>.zip`
2. Open the 3D View sidebar (**N**) and select the **TerrorForge** tab
3. Pick a preset and press the import button next to it, or **Load…** a preset saved from the web app
4. **Build** creates the control, lights and cameras in the `TerrorForge` collection; every change rebuilds it live
5. **Render Filmstrip** renders all frames with Cycles and writes the files to **Output Folder** (`//TerrorForge` next to the .blend, or `~/TerrorForge` for an unsaved file)

The `TF_Camera_Preview` camera gives a perspective beauty shot; `TF_Camera_Filmstrip` is the top-down camera used for export.

## Using the filmstrips

Each frame is stacked vertically. Frame 1 is value 0 (knob fully counter-clockwise, slider at the bottom); the last frame is value 1. Use `manifest.json` for frame width/height per scale.

## Development

- `presets/` is the single source for presets (`_defaults.json`, `_library.json` and one file per preset)
- `web/src/` holds the web app source; `web/terrorforge.js` is the bundled build
- `blender/terrorforge/` is the add-on; `geometry.py` is a line-by-line port of `web/src/geometry.js`

```sh
npm install
python3 tools/build.py              # sync presets, bundle the web app
python3 tools/build.py --release    # also write release zips to dist/
python3 tools/check_geometry.py     # verify both geometry builders produce identical meshes
```

## Credits

Lennie Winbladh, Vendor Sales Director - Nordics at Exclusive Networks Sweden
