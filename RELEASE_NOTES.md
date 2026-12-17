# Release Notes

## 0.6.0

- **Cut indicator** for knobs: a sloped flat cut into the cap from its top edge down (Start sets how far from the middle it begins at the top, End how far down the side it runs out), with a painted mark along its slope near its outer end, as on the TB-303's knobs; in the web app and in Blender
- **TB-303 Knob preset**: a smooth satin-silver cap with the cut and a white mark, on a brushed silver skirt
- **TR-808 and TR-909 presets**: TR-808 Knob (a black ribbed body, a white cap, a black line), TR-808 Knob Level (its cap orange), TR-808 Master Volume (black, a ribbed skirt, an orange line), TR-808 Switch (a two-position voice switch) and TR-909 Knob (a dark blue body on a black skirt, a cream line)

## 0.5.0

- **Switches**: a new control type for slide switches: 2–5 positions, vertical or horizontal, a ribbed cap and its travel; the filmstrip has one frame per position, each with its own shadow; an optional slot (width, length, colour) exported as its own layer
- **Levers**: a new control type for bender levers: an arm standing on a drum, swinging left and right about an axis under the plate and leaning the way it is pushed (arm width, thickness and length, drum radius, length and rise, swing angle); only the drum's part above the plate is drawn; an optional slot
- **SH-101 presets**: SH-101 Bender, SH-101 Knob, SH-101 Slider Green, SH-101 Slider Orange, SH-101 Switch, SH-101 Switch 2-Way and SH-101 Switch Horizontal
- Switches and levers can be placed on a faceplate layout and edited with **Edit Control**, in the web app and in **Render Panel** in Blender
- The type buttons (Faceplate, Knob, Lever, Slider, Switch) fit the sidebar
- **Blender**: a control's soft shadow now fades out round the control instead of stopping at the frame's edge (a faint square showed round controls placed on a panel)
- LICENSE (GPL-3.0) added; README credits StarflakeOne
- Leftover test images removed from the repository

## 0.4.1

- **Size per control**: a placed control can be scaled (25–400 %); its ring, scale, shadow and exported filmstrips follow
- **Edit Control**: opens a placed control's preset in the knob or slider editor; **Done** writes it back to the panel, **Cancel** leaves it as it was
- **Control shadows**: a panel setting that turns the controls' shadows off in the panel and in their filmstrips without changing the light; frames get smaller without the shadow
- **Layout view**: only the selected and ticked items are outlined; clicking empty space clears the selection
- **Layout view**: the red warning now only shows when the control or its marks reach outside the panel, not its shadow margin
- **Web**: the side columns can be resized by dragging their edges (double-click restores the width), and the 3D view reframes the whole panel when its column changes size
- **Blender**: Control Shadows and item sizes from TerrorForge Web layouts are used by **Render Panel**

## 0.4.0

- **Rack formats**: faceplates can be Custom, Rack 19-inch (any image width, 1–12U) or Rack Extension (3770 px wide, 345 px per U, 1–9U); rack formats have rack ears with mounting slots and optional rack screws
- **Panel layout**: place knobs and sliders (built-in presets or preset files) and free screws on a faceplate; drag them in the layout view with a snap grid, set exact positions, align rows and columns, distribute evenly, mirror screws horizontally, vertically or both; items reaching outside the panel are outlined red
- **Panel export**: background image (plate, screws, printed scales and tracks), preview image, a filmstrip set per control at the panel's detail scale, `layout.json` with every item's frame position, and `device_2D.lua` for Rack Extensions
- **Blender**: loads layouts made in TerrorForge Web and renders the same panel files in Cycles with **Render Panel**
- **Web**: for faceplates the layout view takes the main area and the 3D view moves to the side panel
- New preset: Rack Extension 2U
- Fix: shadows were cut off at the frame edge; with shadows on, the frame margin now grows to hold the whole shadow (frames get larger, so raise **Frame width** to keep the control the same size in pixels)

## 0.3.2

- **Faceplate size in pixels**: Width and Height now set the exported 1x image size exactly (wood sides included); a new Detail scale (px per mm) sets how large screws, edges and wood sides appear, so resizing the plate no longer shrinks its details. Image width is gone, replaced by Width
- Presets saved by 0.3.0–0.3.1 are converted on load and keep their look
- **Web 3D view**: scale marks, tracks and unlit LEDs are now printed on a lit surface that takes the controls' shadows; only lit LEDs, value lights and their glow shine on their own
- **Web 3D view**: soft shadows without striped edges, and no more dotted line where the shadow area ended
- **Web 3D view**: sliders without track, scale or light are framed by the cap instead of the full travel, so they no longer appear tiny

## 0.3.1

- **Wood sides**: adjustable height above the plate
- **Screws**: 4, 6 or 8 per plate; extra screws are spread evenly along the long edges at the same inset as the corners
- **Screw drives**: Pozidriv, Square, Torx and Torx Security join Cross, Hex and Slot
- **Screw heads**: cylinder, domed or flat
- **Screw finish**: black, brass or chrome
- **Random rotation**: each screw gets its own turn from a seed, so the same seed always gives the same result

## 0.3.0

- **Faceplates**: new type for background panels with width, height, corner radius, edge rounding and a brushed, grain or smooth finish; optional wood sides (oak, rosewood, walnut) and corner screws (cross, hex, slot); exported as one image per scale at a set image width
- **Slider track**: the slot the cap runs in, with width and colour
- **Slider scale**: dots, numbers or ticks (with minor marks) beside the track, on the left, right or both sides
- **Slider value light**: a lit bar or LED column in the track that follows the value in bipolar, pointer or unipolar mode, with on/off colours, off opacity and glow
- Sliders export track, scale and value light as separate layers or merged into a combined strip, like knobs
- New materials: Powder Coat Black, Powder Coat Grey
- New presets: Faceplate Aluminium, Faceplate Black Wood, Fader Lit
- Manifest: the 3D layer is now called `control` for knobs and sliders
- Web: the type selector spans the sidebar, the export button reads **Export**, and the 3D view reframes when the subject size changes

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
