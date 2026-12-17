# TerrorForge

TerrorForge generates photoreal knob, slider, switch and lever filmstrips, faceplate backgrounds and complete panel layouts for plugin and Rack Extension UIs.

It has two parts that share one preset format and one geometry definition:

- **TerrorForge Web**: a browser designer with a live 3D preview (three.js). Shape a control, check it in the filmstrip view, and export quick filmstrips.
- **TerrorForge for Blender**: a Blender add-on that builds the same control and renders final filmstrips in Cycles with real materials, soft shadows and studio lighting.

Design in the browser, save the preset, load it in Blender, and render.

## Features

- **Knobs**: base/top diameter (taper), height, edge rounding, knurled ribs (count, depth, fade), skirt, top insert, indicator (cut, dot, line, skirt line; a cut is a sloped flat cut into the cap from its top edge down, with a painted mark on it, as on the TB-303)
- **Scale**: printed marks around a knob as dots, numbers, ticks (with minor marks) or triangles
- **Value ring**: arc, radial bars, round LEDs or square LEDs that follow the value (bipolar, pointer or unipolar), with on/off colours and glow
- **Sliders**: fader cap with width, length, height, edge rounding, squareness, taper and travel; concave, flat or ridged top; indicator line
- **Slider track, scale and value light**: the slot the cap runs in, dots/numbers/ticks beside it (left, right or both), and a lit bar or LED column in the slot that follows the value
- **Switches**: slide switches with 2–5 positions, vertical or horizontal, a ribbed cap (width, length, height, edge rounding, ribs, rib height) and travel; one filmstrip frame per position; optional slot
- **Levers**: a bender lever whose arm stands on a drum and swings left and right about an axis under the plate (arm width, thickness and length, drum radius, length and rise, swing angle), leaning the way it is pushed; optional slot
- **Faceplates**: background panels sized in pixels (width × height of the exported 1x image, wood sides included) with a detail scale (px per mm) for screws, edges and sides, plus corner radius, edge rounding and a brushed, grain or smooth finish; optional wood sides (oak, rosewood, walnut) with adjustable height, and 4, 6 or 8 screws with a choice of drive (cross, hex, Pozidriv, slot, square, Torx, Torx Security), head (cylinder, domed, flat) and finish (black, brass, chrome), optionally turned at random from a seed
- **Rack formats**: Rack 19-inch (any image width, 1–12U) and Rack Extension (3770 px wide, 345 px per U, 1–9U) with rack ears, mounting slots and rack screws
- **Panel layout**: place knobs, sliders, switches, levers and free screws on a faceplate, drag them with a snap grid, align and distribute them, mirror screws; export renders the panel background, a preview and one filmstrip set per control, plus `layout.json` (and `device_2D.lua` for Rack Extensions)
- **Materials**: per part (body, insert, skirt, indicator, plate) with presets (anodized/brushed aluminium, chrome, plastics, rubber, paints) or custom colour, metallic, roughness and clear coat
- **Lighting**: Dramatic, Soft and Studio setups, matched between both tools
- **Export**: vertical filmstrips at 1x/2x/3x/4x, any frame count and rotation range, transparent background with optional shadow; marks as separate layers or merged into a combined strip; faceplates as single images at exactly the set pixel size per scale; plus `manifest.json` and the preset used

## TerrorForge Web

Open `web/index.html` in a browser. No server or installation needed.

- **Preset** picks a starting point; **Load…** and **Save…** read and write preset `.json` files
- Drag in the 3D view to orbit; the **Filmstrip View** shows exactly what gets exported, and **Value** scrubs through the frames
- For a faceplate the layout view takes the main area and the 3D view moves to the side panel: drag items to place them, tick items in the **Layout** list to align or distribute them
- A selected control has a **Size** (%) and **Edit Control**, which opens its preset in its own editor (Knob, Lever, Slider or Switch); **Done** puts it back on the panel
- **Control shadows** in **Layout** turns the controls' shadows on or off for the whole panel, without changing the light
- Drag the edges of the side columns to resize them; double-click an edge to restore its width
- **Export** downloads a zip with the filmstrips (or the faceplate image), `manifest.json` and the preset

## TerrorForge for Blender

Requires Blender 5.2 or later.

1. **Edit → Preferences → Get Extensions → ⌄ → Install from Disk…** and pick `terrorforge-blender-<version>.zip`
2. Open the 3D View sidebar (**N**) and select the **TerrorForge** tab
3. Pick a preset and press the import button next to it, or **Load…** a preset saved from the web app
4. **Build** creates the control, lights and cameras in the `TerrorForge` collection; every change rebuilds it live
5. **Render Filmstrip** (**Render Image** for faceplates) renders with Cycles and writes the files to **Output Folder** (`//TerrorForge` next to the .blend, or `~/TerrorForge` for an unsaved file)

A faceplate with a layout is edited in TerrorForge Web; load its preset here and **Render Panel** renders the same files as the web export, in Cycles.

The `TF_Camera_Preview` camera gives a perspective beauty shot; `TF_Camera_Filmstrip` is the top-down camera used for export. Marks (scales, value rings, slider tracks and lights) show in the viewport on the `TF_Marks` plane, which is never rendered: they are drawn as separate 2D layers on export.

## Using the filmstrips

Each frame is stacked vertically. Frame 1 is value 0 (knob fully counter-clockwise, slider at the bottom, a vertical switch in its bottom position and a horizontal one in its left, the lever leaning fully left); the last frame is value 1. A switch has one frame per position.

All layers share the same frame size and are drawn on top of each other in this order (bottom first):

| Control | Layer | File | Frames |
|---|---|---|---|
| Knob | Scale | `<name>_scale_<n>x.png` | 1 (static) |
| Knob | Value ring | `<name>_ring_<n>x.png` | all |
| Slider | Track | `<name>_track_<n>x.png` | 1 (static) |
| Slider | Scale | `<name>_scale_<n>x.png` | 1 (static) |
| Slider | Value light | `<name>_light_<n>x.png` | all |
| Switch, lever | Slot | `<name>_slot_<n>x.png` | 1 (static) |
| All | Control | `<name>_<n>x.png` | all |

With **Combined strip** on, `<name>_combined_<n>x.png` holds all layers merged. A faceplate exports one image per scale, `<name>_<n>x.png`. `manifest.json` lists the frame size per scale and the layers in stacking order, and for a switch its positions and the axis it travels along (`travelAxis`: `x` or `y`).

When shadows are on, the frame margin grows automatically so the whole shadow fits; **Frame width** sets the full frame, shadow included.

## Panel layouts

A faceplate with control items exports:

| File | Contents |
|---|---|
| `<panel>_<n>x.png` | Background: plate, screws and every control's printed marks (scales, tracks) |
| `<panel>_preview_<n>x.png` | The whole panel with controls at their values, for reference |
| `<item>_<n>x.png`, `<item>_ring_<n>x.png`, `<item>_light_<n>x.png` | Filmstrips per control, at the panel's detail scale |
| `layout.json` | Panel size, and per item its centre, frame position and size, frame count and files (1x pixels) |
| `device_2D.lua` | Rack Extension only: a starting point for the front panel section |

Positions are panel pixels at 1x, origin top-left. Each control's frame is centred on the item, so its top-left corner in `layout.json` is where its filmstrip goes.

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

StarflakeOne

## License

GPL-3.0-or-later. See `LICENSE`.
