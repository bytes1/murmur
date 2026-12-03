"use client";

import * as THREE from "three";

export interface TexturePair {
  readonly map: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
}

const textureCache = new Map<string, THREE.CanvasTexture>();
const pairCache = new Map<string, TexturePair>();

function hash2d(x: number, y: number, seed = 1): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  srgb = true,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Rich mottled meadow grass + mossy ground texture with subtle sunlit tufts.
 */
export function getGrassTexturePair(repeat = 10): TexturePair | null {
  const key = `grass:${repeat}`;
  const cached = pairCache.get(key);
  if (cached) return cached;

  const colorCanvas = makeCanvas(512, 512);
  const bumpCanvas = makeCanvas(512, 512);
  if (!colorCanvas || !bumpCanvas) return null;

  const [cEl, ctx] = colorCanvas;
  const [bEl, bCtx] = bumpCanvas;

  // Base warm mossy meadow green
  ctx.fillStyle = "#3c623d";
  ctx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = "#808080";
  bCtx.fillRect(0, 0, 512, 512);

  // Soft painterly sunlight & moss patches
  for (let i = 0; i < 160; i++) {
    const x = hash2d(i, 1, 11) * 512;
    const y = hash2d(i, 2, 11) * 512;
    const r = 18 + hash2d(i, 3, 11) * 48;
    const warm = hash2d(i, 4, 11);
    const fill =
      warm > 0.66
        ? "rgba(110, 148, 72, 0.22)"
        : warm > 0.33
          ? "rgba(44, 82, 54, 0.24)"
          : "rgba(86, 125, 68, 0.18)";
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Stylized grass blades and tiny clover flecks
  for (let i = 0; i < 1400; i++) {
    const x = hash2d(i, 5, 29) * 512;
    const y = hash2d(i, 6, 29) * 512;
    const h = 4 + hash2d(i, 7, 29) * 8;
    const tilt = (hash2d(i, 8, 29) - 0.5) * 4;
    const bright = hash2d(i, 9, 29);

    ctx.strokeStyle =
      bright > 0.72
        ? "rgba(154, 190, 96, 0.45)"
        : bright > 0.35
          ? "rgba(74, 118, 66, 0.45)"
          : "rgba(35, 62, 42, 0.42)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + tilt, y - h);
    ctx.stroke();

    bCtx.strokeStyle = bright > 0.5 ? "rgba(215,215,215,0.45)" : "rgba(75,75,75,0.4)";
    bCtx.lineWidth = 1.5;
    bCtx.beginPath();
    bCtx.moveTo(x, y);
    bCtx.lineTo(x + tilt, y - h);
    bCtx.stroke();
  }

  const pair: TexturePair = {
    map: finalizeTexture(cEl, repeat, repeat, true),
    bumpMap: finalizeTexture(bEl, repeat, repeat, false),
  };
  pairCache.set(key, pair);
  return pair;
}

/**
 * Hand-laid medieval cobblestone street pavers with warm sandstone/slate tones,
 * dark mortar joints, moss flecks, and a matching relief bump map.
 */
export function getCobblestoneTexturePair(
  repeatX = 1,
  repeatY = 4,
): TexturePair | null {
  const key = `cobble:${repeatX}:${repeatY}`;
  const cached = pairCache.get(key);
  if (cached) return cached;

  const colorCanvas = makeCanvas(512, 512);
  const bumpCanvas = makeCanvas(512, 512);
  if (!colorCanvas || !bumpCanvas) return null;

  const [cEl, ctx] = colorCanvas;
  const [bEl, bCtx] = bumpCanvas;

  // Deep earthy mortar groove background
  ctx.fillStyle = "#2b303a";
  ctx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = "#242424";
  bCtx.fillRect(0, 0, 512, 512);

  const rows = 12;
  const rowH = 512 / rows;
  const stonePalette = [
    "#7c8696",
    "#8b929d",
    "#9b988f",
    "#707b8c",
    "#8d897f",
    "#6b7485",
  ];

  for (let row = 0; row < rows; row++) {
    const cols = row % 2 === 0 ? 7 : 8;
    const offset = (row % 2) * (512 / cols / 2);
    const colW = 512 / cols;

    for (let col = -1; col <= cols; col++) {
      const seed = row * 31 + col * 17;
      const jitterW = (hash2d(row, col, 3) - 0.5) * 6;
      const x = col * colW + offset + 3;
      const y = row * rowH + 3;
      const w = colW - 6 + jitterW;
      const h = rowH - 6;

      const toneIdx = Math.floor(hash2d(row, col, 5) * stonePalette.length);
      const baseColor = stonePalette[toneIdx] ?? "#818a99";

      // Rounded paver stone
      ctx.fillStyle = baseColor;
      ctx.beginPath();
      ctx.roundRect(x, y, Math.max(10, w), Math.max(10, h), 6);
      ctx.fill();

      // Top-left warm bevel highlight
      ctx.strokeStyle = "rgba(255, 244, 224, 0.24)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x + 1.5, y + 1.5, Math.max(8, w - 3), Math.max(8, h - 3), 5);
      ctx.stroke();

      // Occasional warm moss speck tucked into mortar edge
      if (hash2d(seed, row, 19) > 0.78) {
        ctx.fillStyle = "rgba(92, 134, 72, 0.52)";
        ctx.beginPath();
        ctx.arc(x + 2, y + h, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Raised bump height
      const bVal = 175 + Math.floor(hash2d(row, col, 9) * 55);
      bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      bCtx.beginPath();
      bCtx.roundRect(x + 1, y + 1, Math.max(8, w - 2), Math.max(8, h - 2), 6);
      bCtx.fill();
    }
  }

  const pair: TexturePair = {
    map: finalizeTexture(cEl, repeatX, repeatY, true),
    bumpMap: finalizeTexture(bEl, repeatX, repeatY, false),
  };
  pairCache.set(key, pair);
  return pair;
}

/**
 * Concentric circular cobblestone paver texture tailored for Central Plaza.
 */
export function getPlazaPaverTexturePair(): TexturePair | null {
  const key = "plaza-radial";
  const cached = pairCache.get(key);
  if (cached) return cached;

  const colorCanvas = makeCanvas(512, 512);
  const bumpCanvas = makeCanvas(512, 512);
  if (!colorCanvas || !bumpCanvas) return null;

  const [cEl, ctx] = colorCanvas;
  const [bEl, bCtx] = bumpCanvas;

  ctx.fillStyle = "#2d3440";
  ctx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = "#262626";
  bCtx.fillRect(0, 0, 512, 512);

  const cx = 256;
  const cy = 256;
  const rings = 10;
  const maxR = 248;

  for (let r = 1; r <= rings; r++) {
    const inner = ((r - 1) / rings) * maxR + 2;
    const outer = (r / rings) * maxR - 2;
    const segments = Math.max(8, r * 8);
    for (let s = 0; s < segments; s++) {
      const a0 = (s / segments) * Math.PI * 2 + 0.015;
      const a1 = ((s + 1) / segments) * Math.PI * 2 - 0.015;
      const shade = hash2d(r, s, 41);
      const isAccentRing = r === 5 || r === 10;
      ctx.fillStyle = isAccentRing
        ? shade > 0.5
          ? "#b89b6e"
          : "#a3875c"
        : shade > 0.66
          ? "#999a94"
          : shade > 0.33
            ? "#848b97"
            : "#727b89";

      ctx.beginPath();
      ctx.arc(cx, cy, outer, a0, a1);
      ctx.arc(cx, cy, inner, a1, a0, true);
      ctx.closePath();
      ctx.fill();

      const bTone = 175 + Math.floor(shade * 55);
      bCtx.fillStyle = `rgb(${bTone},${bTone},${bTone})`;
      bCtx.beginPath();
      bCtx.arc(cx, cy, outer - 0.5, a0, a1);
      bCtx.arc(cx, cy, inner + 0.5, a1, a0, true);
      bCtx.closePath();
      bCtx.fill();
    }
  }

  const pair: TexturePair = {
    map: finalizeTexture(cEl, 1, 1, true),
    bumpMap: finalizeTexture(bEl, 1, 1, false),
  };
  pairCache.set(key, pair);
  return pair;
}

export type RoofPalette =
  | "terracotta"
  | "slate-blue"
  | "emerald"
  | "crimson"
  | "charcoal"
  | "warm-wood";

const ROOF_PALETTES: Readonly<Record<RoofPalette, readonly [string, string, string]>> = {
  terracotta: ["#9e4425", "#b85531", "#7c3219"],
  "slate-blue": ["#354e6b", "#456385", "#273b52"],
  emerald: ["#26634d", "#317a60", "#1b4a39"],
  crimson: ["#88243c", "#a3304b", "#64172a"],
  charcoal: ["#364152", "#475569", "#242d3b"],
  "warm-wood": ["#7c4928", "#945932", "#5d341a"],
};

/**
 * Overlapping curved shingle / tile roof texture with subtle highlight and shadow rows.
 */
export function getRoofShingleTexture(
  palette: RoofPalette,
  repeatX = 3,
  repeatY = 3,
): THREE.CanvasTexture | null {
  const key = `roof:${palette}:${repeatX}:${repeatY}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const res = makeCanvas(256, 256);
  if (!res) return null;
  const [el, ctx] = res;
  const [base, light, dark] = ROOF_PALETTES[palette];

  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, 256, 256);

  const rows = 8;
  const cols = 8;
  const rh = 256 / rows;
  const cw = 256 / cols;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw / 2);
    for (let c = -1; c <= cols; c++) {
      const n = hash2d(r, c, 63);
      ctx.fillStyle = n > 0.65 ? light : n > 0.25 ? base : dark;
      const x = c * cw + offset + 1.5;
      const y = r * rh + 1.5;
      ctx.beginPath();
      ctx.roundRect(x, y, cw - 3, rh - 2.5, [2, 2, 7, 7]);
      ctx.fill();

      ctx.strokeStyle = "rgba(255, 240, 215, 0.16)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  const tex = finalizeTexture(el, repeatX, repeatY, true);
  textureCache.set(key, tex);
  return tex;
}

export type WallPalette = "warm-stone" | "cream-timber" | "slate-masonry" | "marble";

/**
 * Dressed stone / half-timbered plaster building wall texture.
 */
export function getWallTexture(
  palette: WallPalette,
  repeatX = 2,
  repeatY = 2,
): THREE.CanvasTexture | null {
  const key = `wall:${palette}:${repeatX}:${repeatY}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const res = makeCanvas(256, 256);
  if (!res) return null;
  const [el, ctx] = res;

  if (palette === "cream-timber") {
    ctx.fillStyle = "#e6dbc8";
    ctx.fillRect(0, 0, 256, 256);
    // Warm plaster grain
    for (let i = 0; i < 240; i++) {
      const x = hash2d(i, 1, 71) * 256;
      const y = hash2d(i, 2, 71) * 256;
      ctx.fillStyle =
        i % 2 === 0 ? "rgba(180, 152, 118, 0.14)" : "rgba(255, 248, 232, 0.16)";
      ctx.fillRect(x, y, 10, 8);
    }
    // Timber framing cross-beams
    ctx.fillStyle = "#5c361d";
    ctx.fillRect(0, 0, 256, 18);
    ctx.fillRect(0, 118, 256, 18);
    ctx.fillRect(0, 238, 256, 18);
    ctx.fillRect(0, 0, 18, 256);
    ctx.fillRect(118, 0, 18, 256);
    ctx.fillRect(238, 0, 18, 256);
    // Diagonal timber brace
    ctx.strokeStyle = "#5c361d";
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(14, 126);
    ctx.lineTo(124, 16);
    ctx.moveTo(242, 126);
    ctx.lineTo(132, 16);
    ctx.stroke();
  } else {
    const mortar =
      palette === "marble"
        ? "#b6bec9"
        : palette === "slate-masonry"
          ? "#1e293b"
          : "#57524b";
    const tones =
      palette === "marble"
        ? ["#eceef2", "#e2e6ec", "#d8dde6"]
        : palette === "slate-masonry"
          ? ["#33465e", "#2b3d54", "#3d526e"]
          : ["#c9bfb0", "#bdb2a1", "#d4cab9"];

    ctx.fillStyle = mortar;
    ctx.fillRect(0, 0, 256, 256);

    const rows = 6;
    const cols = 4;
    const rh = 256 / rows;
    const cw = 256 / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * (cw / 2);
      for (let c = -1; c <= cols; c++) {
        const idx = Math.floor(hash2d(r, c, 83) * tones.length);
        ctx.fillStyle = tones[idx]!;
        ctx.beginPath();
        ctx.roundRect(c * cw + off + 2, r * rh + 2, cw - 4, rh - 4, 3);
        ctx.fill();
      }
    }
  }

  const tex = finalizeTexture(el, repeatX, repeatY, true);
  textureCache.set(key, tex);
  return tex;
}

/**
 * Cozy warm glowing paned window texture with timber/iron mullions.
 */
export function getGlowingWindowTexture(
  tint: "amber" | "emerald" | "cyan" | "violet" = "amber",
): THREE.CanvasTexture | null {
  const key = `window:${tint}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const res = makeCanvas(128, 128);
  if (!res) return null;
  const [el, ctx] = res;

  const grad = ctx.createRadialGradient(64, 58, 10, 64, 64, 72);
  if (tint === "amber") {
    grad.addColorStop(0, "#fffbeb");
    grad.addColorStop(0.55, "#fbbf24");
    grad.addColorStop(1, "#d97706");
  } else if (tint === "emerald") {
    grad.addColorStop(0, "#ecfdf5");
    grad.addColorStop(0.55, "#34d399");
    grad.addColorStop(1, "#059669");
  } else if (tint === "cyan") {
    grad.addColorStop(0, "#ecfeff");
    grad.addColorStop(0.55, "#22d3ee");
    grad.addColorStop(1, "#0891b2");
  } else {
    grad.addColorStop(0, "#f5f3ff");
    grad.addColorStop(0.55, "#a78bfa");
    grad.addColorStop(1, "#6d28d9");
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // Dark frame & cross-pane mullions
  ctx.strokeStyle = "#29201a";
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 118, 118);

  ctx.fillStyle = "#29201a";
  ctx.fillRect(60, 0, 8, 128);
  ctx.fillRect(0, 60, 128, 8);

  const tex = finalizeTexture(el, 1, 1, true);
  textureCache.set(key, tex);
  return tex;
}

/**
 * Soft warm radial lantern glow sprite texture for cozy golden halos.
 */
export function getLanternGlowTexture(
  tint: "gold" | "emerald" | "rose" | "cyan" = "gold",
): THREE.CanvasTexture | null {
  const key = `glow:${tint}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const res = makeCanvas(128, 128);
  if (!res) return null;
  const [el, ctx] = res;

  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  if (tint === "gold") {
    grad.addColorStop(0, "rgba(255, 246, 200, 0.95)");
    grad.addColorStop(0.32, "rgba(251, 191, 36, 0.48)");
    grad.addColorStop(0.7, "rgba(245, 158, 11, 0.12)");
    grad.addColorStop(1, "rgba(245, 158, 11, 0)");
  } else if (tint === "emerald") {
    grad.addColorStop(0, "rgba(209, 250, 229, 0.9)");
    grad.addColorStop(0.38, "rgba(52, 211, 153, 0.42)");
    grad.addColorStop(1, "rgba(16, 185, 129, 0)");
  } else if (tint === "rose") {
    grad.addColorStop(0, "rgba(255, 228, 230, 0.9)");
    grad.addColorStop(0.38, "rgba(251, 113, 133, 0.4)");
    grad.addColorStop(1, "rgba(244, 63, 94, 0)");
  } else {
    grad.addColorStop(0, "rgba(207, 250, 254, 0.9)");
    grad.addColorStop(0.38, "rgba(34, 211, 238, 0.4)");
    grad.addColorStop(1, "rgba(6, 182, 212, 0)");
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = finalizeTexture(el, 1, 1, true);
  textureCache.set(key, tex);
  return tex;
}
