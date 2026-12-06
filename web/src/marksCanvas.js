// Draws marks primitives (see marks.js) on a 2D canvas.
// blender/terrorforge/marks_raster.py implements the same drawing with numpy: keep them in step.

const srgb = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
export const toSRGB = col => col.map(c => Math.min(1, Math.max(0, srgb(c))));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = (c, a = 1) => `rgba(${c.map(v => Math.round(v * 255)).join(",")},${a})`;

// LED dome shading: colour stops from centre (0) to edge (1), shared with the Blender rasterizer
export function ledStops(color, on) {
  const base = toSRGB(color);
  const center = mix(base, [1, 1, 1], on ? 0.55 : 0.15);
  const edge = base.map(v => v * (on ? 0.8 : 0.7));
  return [[0, center], [0.5, mix(edge, center, 0.75)], [0.75, mix(edge, center, 0.4375)], [1, edge]];
}
export const HIGHLIGHT = { dx: -0.35, dy: 0.35, radius: 0.7, on: 0.45, off: 0.3 };

function path(ctx, p, s, cx, cy) {
  const X = x => cx + x * s, Y = y => cy - y * s;
  ctx.beginPath();
  if (p.kind === "circle") ctx.arc(X(p.x), Y(p.y), p.r * s, 0, Math.PI * 2);
  else if (p.kind === "poly" || p.kind === "stroke") p.pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
  if (p.kind === "poly") ctx.closePath();
}

function drawPrim(ctx, p, s, cx, cy, override) {
  const color = override || toSRGB(p.color);
  ctx.save();
  ctx.globalAlpha = override ? 1 : p.alpha;
  if (p.kind === "box") {
    const t = [Math.cos(p.angle), Math.sin(p.angle)], u = [-Math.sin(p.angle), Math.cos(p.angle)];
    ctx.setTransform(s * t[0], -s * t[1], s * u[0], -s * u[1], cx + p.x * s, cy - p.y * s);
    ctx.beginPath();
    ctx.roundRect(-p.w / 2, -p.h / 2, p.w, p.h, p.radius);
    ctx.fillStyle = css(color);
    ctx.fill();
  } else if (p.kind === "stroke") {
    path(ctx, p, s, cx, cy);
    ctx.lineWidth = p.width * s;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = css(color);
    ctx.stroke();
  } else if (p.kind === "circle" && p.led && !override) {
    const X = cx + p.x * s, Y = cy - p.y * s, R = p.r * s;
    const g = ctx.createRadialGradient(X, Y, 0, X, Y, R);
    for (const [o, c] of ledStops(p.color, p.led === "on")) g.addColorStop(o, css(c));
    path(ctx, p, s, cx, cy);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.clip();
    const hx = X + HIGHLIGHT.dx * R, hy = Y - HIGHLIGHT.dy * R;
    const h = ctx.createRadialGradient(hx, hy, 0, hx, hy, HIGHLIGHT.radius * R);
    h.addColorStop(0, `rgba(255,255,255,${p.led === "on" ? HIGHLIGHT.on : HIGHLIGHT.off})`);
    h.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = h;
    ctx.fill();
  } else {
    path(ctx, p, s, cx, cy);
    ctx.fillStyle = css(color);
    ctx.fill();
  }
  ctx.restore();
}

// Draw one layer: glow (behind) for lit primitives, then the primitives.
// s = pixels per mm, (cx, cy) = knob centre in pixels.
export function drawLayer(ctx, prims, s, cx, cy, glow) {
  const lit = prims.filter(p => p.lit);
  if (glow && glow.strength > 0 && lit.length) {
    const off = document.createElement("canvas");
    off.width = ctx.canvas.width;
    off.height = ctx.canvas.height;
    const octx = off.getContext("2d");
    const col = toSRGB(glow.color);
    for (const p of lit) drawPrim(octx, p, s, cx, cy, col);
    ctx.save();
    ctx.filter = `blur(${glow.sigma * s}px)`;
    ctx.globalAlpha = glow.strength;
    ctx.drawImage(off, 0, 0);
    ctx.restore();
  }
  for (const p of prims) drawPrim(ctx, p, s, cx, cy, null);
}
