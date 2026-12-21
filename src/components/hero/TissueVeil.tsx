"use client";

import { useEffect, useRef } from "react";
import { getVeilActivity } from "@/lib/veilActivity";

/* ─────────────────────────── Tuning ─────────────────────────── */

const BASE_SRC = "/xenium_img.png"; // fluorescence (bottom layer)
const HEAT_SRC = "/xenium_heat.png"; // heatmap (top layer, revealed)
/** Fallback pixel size of the source images, used until they load. */
const IMAGE_SIZE = { w: 5100, h: 2282 };
/** Part of the source images to show (fractions). Trims the scale bar at the bottom right. */
const CROP = { x: 0, y: 0, w: 1, h: 0.925 };
/** Point of the crop kept in view when the panel is narrower or taller than it (0–1). */
const FOCUS = { x: 0.62, y: 0.5 };

const CELL_SIZE = 6; // CSS px per dither cell; the heatmap arrives in cells this size
const REVEAL_RADIUS = 180; // CSS px around the cursor
const REVEAL_CORE = 0.45; // inner fraction of the radius that is fully revealed
const LINGER_TIME = 1.2; // s for a revealed cell to knit back to fluorescence
const TAP_STRENGTH = 1.6; // touch reveals last LINGER_TIME × this

// Idle waves: every so often one diagonal wave sweeps from the bottom-right corner to the top-left.
const WAVE_SPEED = 420; // sweep speed (CSS px/s)
const WAVE_STRENGTH = 0.9; // crest strength, 0–1 (share of cells the crest flips)
const WAVE_INTERVAL = 8; // s of calm between sweeps (average)
const WAVE_INTERVAL_JITTER = 0.35; // ± fraction of WAVE_INTERVAL, so sweeps aren't metronomic
const WAVE_FIRST_DELAY = 6; // s after the intro sweep finishes before the first idle wave
const WAVE_THINKING_INTERVAL = 0.6; // s between sweeps while setVeilThinking(true)
const WAVE_HOVER_QUIET = 2; // s after the cursor unveil has fully knit back before a wave may start
const WAVE_FADE_OUT = 0.35; // s for a wave already on screen to fade away when the cursor arrives
const WAVE_LEAD = 80; // CSS px, dithered leading edge (toward top-left)
const WAVE_TAIL = 700; // CSS px, the wake that fades out behind the crest
const WAVE_WOBBLE = 45; // CSS px the front bends, so it isn't a ruler-straight line

// Intro: the fluorescence image resolves in pixel steps, like a generated image coming in.
const INTRO_STEPS = [0.02, 0.05, 0.1, 0.25, 0.5, 1]; // share of full resolution per step; 1 = the sharp image
const INTRO_STEP_MS = 300; // hold per step (~1.8 s in all)
// Second stage: the sharp heatmap holds, then the veil sweeps open onto the fluorescence the same way the
// idle waves travel (bottom-right corner → top-left), with the same bent front.
const INTRO_HOLD = 0.4; // s the sharp heatmap holds before the sweep
const INTRO_SWEEP_EDGE = 90; // CSS px, half-width of the dithered sweep edge

const FADE_MS = 600; // reduced motion: plain crossfade duration
const CSS_MASK_FPS = 24; // fallback mask refresh rate
const TEXTURE_MAX = 4096; // px, longest texture side
const MAX_DPR = 2;

/* ───────────────────── Shared math (CPU + GPU) ───────────────────── */

/**
 * One diagonal wave; GLSL `wave()` below is the same formula.
 * `front` is the crest's distance from the top-left corner along the diagonal
 * (it shrinks as the wave sweeps); `t` (s) only animates the bend.
 */
function wave(x: number, y: number, front: number, t: number) {
  const along = (x + y) * Math.SQRT1_2; // 0 at top-left, grows toward bottom-right
  const across = (x - y) * Math.SQRT1_2;
  const bend = WAVE_WOBBLE * (Math.sin(across * 0.006 + t * 0.9) * 0.7 + Math.sin(across * 0.017 - t * 0.7) * 0.3);
  const d = along + bend - front; // < 0 ahead of the crest, > 0 in its wake
  return d < 0 ? 1 - smoothstep(0, WAVE_LEAD, -d) : 1 - smoothstep(0, WAVE_TAIL, d);
}

const fract = (v: number) => v - Math.floor(v);
const bayer2 = (x: number, y: number) => fract(x * 0.5 + y * y * 0.75);
/** 4×4 ordered-dither threshold in [0, 1). */
const bayer4 = (x: number, y: number) =>
  bayer2(Math.floor(x / 2), Math.floor(y / 2)) * 0.25 + bayer2(x % 2, y % 2);
const hash = (x: number, y: number) => fract(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453);
/** Per-cell reveal threshold: Bayer order plus a little jitter so knitting looks organic. */
const threshold = (x: number, y: number) => (bayer4(x, y) + 1 / 32) * 0.88 + hash(x, y) * 0.08;

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* ─────────────────────────── Shaders ─────────────────────────── */

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
uniform sampler2D uBase;
uniform sampler2D uHeat;
uniform sampler2D uTrail;
uniform vec2 uRes;        // canvas, device px
uniform vec2 uView;       // canvas, CSS px
uniform vec2 uCropOrigin; // top-left of the crop on screen, CSS px
uniform vec2 uCropSize;   // drawn size of the crop, CSS px
uniform vec2 uGrid;       // dither grid, cells
uniform float uCell;
uniform float uWaveFront;
uniform float uTime;
uniform float uWaveAmp;
const float LEAD = ${WAVE_LEAD.toFixed(1)};
const float TAIL = ${WAVE_TAIL.toFixed(1)};
const float WOBBLE = ${WAVE_WOBBLE.toFixed(1)};

float bayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float hash(vec2 c) { return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }

float wave(vec2 p, float front, float t) {
  float along = (p.x + p.y) * 0.70710678;
  float across = (p.x - p.y) * 0.70710678;
  float bend = WOBBLE * (sin(across * 0.006 + t * 0.9) * 0.7 + sin(across * 0.017 - t * 0.7) * 0.3);
  float d = along + bend - front;
  return d < 0.0 ? 1.0 - smoothstep(0.0, LEAD, -d) : 1.0 - smoothstep(0.0, TAIL, d);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) * (uView / uRes);
  vec2 cell = floor(px / uCell);
  vec2 cc = (cell + 0.5) * uCell;

  vec2 uv = (px - uCropOrigin) / uCropSize;
  vec3 base = texture2D(uBase, uv).rgb;
  vec3 heat = texture2D(uHeat, uv).rgb;

  // The wave leans slightly toward orange (high-expression) cells.
  vec3 hc = texture2D(uHeat, (cc - uCropOrigin) / uCropSize).rgb;
  float orange = clamp(hc.r * 1.2 - hc.b * 0.6, 0.0, 1.0);
  float w = uWaveAmp > 0.0 ? wave(cc, uWaveFront, uTime) * uWaveAmp * (0.85 + 0.25 * orange) : 0.0;

  float trail = texture2D(uTrail, (cell + 0.5) / uGrid).r;
  float m = max(trail, w);
  float th = (bayer4(cell) + 1.0 / 32.0) * 0.88 + hash(cell) * 0.08;
  float on = step(th, m);
  // Cells that only just crossed their threshold glow a little: a burning edge.
  float rim = on * (1.0 - smoothstep(0.0, 0.14, m - th));

  vec3 col = mix(base, heat, on) + rim * heat * 0.55;
  gl_FragColor = vec4(col, 1.0);
}
`;

type Renderer = NonNullable<ReturnType<typeof createRenderer>>;

function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;

  const compile = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn("TissueVeil shader:", gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  };
  const vs = compile(gl.VERTEX_SHADER, VERT);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = (n: string) => gl.getUniformLocation(prog, n);
  const U = {
    res: u("uRes"),
    view: u("uView"),
    origin: u("uCropOrigin"),
    size: u("uCropSize"),
    grid: u("uGrid"),
    cell: u("uCell"),
    front: u("uWaveFront"),
    time: u("uTime"),
    amp: u("uWaveAmp"),
  };
  gl.uniform1i(u("uBase"), 0);
  gl.uniform1i(u("uHeat"), 1);
  gl.uniform1i(u("uTrail"), 2);
  gl.uniform1f(U.cell, CELL_SIZE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const makeTex = (unit: number, filter: number) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const textures = [makeTex(0, gl.LINEAR), makeTex(1, gl.LINEAR), makeTex(2, gl.NEAREST)];
  let ready = false;

  return {
    maxTexture: Math.min(TEXTURE_MAX, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number),
    get ready() {
      return ready;
    },
    setImages(base: TexImageSource, heat: TexImageSource) {
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, base);
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, heat);
      ready = true;
    },
    resize(w: number, h: number) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    },
    draw(l: Layout, trail: Uint8Array, front: number, time: number, amp: number) {
      gl.activeTexture(gl.TEXTURE2);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, l.cols, l.rows, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, trail);
      gl.uniform2f(U.res, canvas.width, canvas.height);
      gl.uniform2f(U.view, l.w, l.h);
      gl.uniform2f(U.origin, l.cropLeft, l.cropTop);
      gl.uniform2f(U.size, l.cropW, l.cropH);
      gl.uniform2f(U.grid, l.cols, l.rows);
      gl.uniform1f(U.front, front);
      gl.uniform1f(U.time, time);
      gl.uniform1f(U.amp, amp);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    destroy() {
      textures.forEach((t) => gl.deleteTexture(t));
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      // Don't lose the context: a remount (e.g. React StrictMode) gets the same one back.
    },
  };
}

/* ─────────────────────────── Layout ─────────────────────────── */

type Layout = {
  w: number;
  h: number;
  /** Crop rect on screen (CSS px): both layers sample through this. */
  cropLeft: number;
  cropTop: number;
  cropW: number;
  cropH: number;
  /** Whole-image rect on screen (CSS px), for the <img> layers. */
  imgLeft: number;
  imgTop: number;
  imgW: number;
  imgH: number;
  cols: number;
  rows: number;
};

/** object-fit: cover of the crop rect, anchored at FOCUS. One rect for both layers. */
function computeLayout(w: number, h: number, natW: number, natH: number): Layout {
  const cw = natW * CROP.w;
  const ch = natH * CROP.h;
  const s = Math.max(w / cw, h / ch);
  const cropLeft = (w - cw * s) * FOCUS.x;
  const cropTop = (h - ch * s) * FOCUS.y;
  return {
    w,
    h,
    cropLeft,
    cropTop,
    cropW: cw * s,
    cropH: ch * s,
    imgLeft: cropLeft - natW * CROP.x * s,
    imgTop: cropTop - natH * CROP.y * s,
    imgW: natW * s,
    imgH: natH * s,
    cols: Math.max(1, Math.ceil(w / CELL_SIZE)),
    rows: Math.max(1, Math.ceil(h / CELL_SIZE)),
  };
}

function whenLoaded(img: HTMLImageElement) {
  if (img.complete && img.naturalWidth > 0) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    img.addEventListener("load", () => resolve(true), { once: true });
    img.addEventListener("error", () => resolve(false), { once: true });
  });
}

async function cropForTexture(img: HTMLImageElement, maxSide: number): Promise<TexImageSource> {
  const sx = img.naturalWidth * CROP.x;
  const sy = img.naturalHeight * CROP.y;
  const sw = img.naturalWidth * CROP.w;
  const sh = img.naturalHeight * CROP.h;
  const k = Math.min(1, maxSide / sw, maxSide / sh);
  const w = Math.round(sw * k);
  const h = Math.round(sh * k);
  try {
    return await createImageBitmap(img, sx, sy, sw, sh, {
      resizeWidth: w,
      resizeHeight: h,
      resizeQuality: "high",
    });
  } catch {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d")?.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    return c;
  }
}

/* ─────────────────────────── Intro ─────────────────────────── */

function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Average `src` down to tw×th, halving as it goes so every source pixel counts. */
function downscale(src: HTMLCanvasElement | ImageBitmap, tw: number, th: number) {
  let cur: HTMLCanvasElement | ImageBitmap = src;
  while (cur.width / 2 >= tw && cur.height / 2 >= th) {
    const half = makeCanvas(Math.ceil(cur.width / 2), Math.ceil(cur.height / 2));
    const ctx = half.getContext("2d");
    if (!ctx) break;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cur, 0, 0, half.width, half.height);
    cur = half;
  }
  const out = makeCanvas(tw, th);
  const ctx = out.getContext("2d");
  if (ctx) {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cur, 0, 0, out.width, out.height);
  }
  return out;
}

/**
 * One tiny canvas per intro step (all but the last): the visible part of the
 * image averaged down to `step` × the panel's resolution. Drawn back up with
 * smoothing off, each becomes a grid of flat blocks.
 */
async function buildIntroFrames(img: HTMLImageElement, l: Layout) {
  const k = img.naturalWidth / l.imgW; // source px per CSS px
  const sx = -l.imgLeft * k;
  const sy = -l.imgTop * k;
  const sw = l.w * k;
  const sh = l.h * k;
  let region: HTMLCanvasElement | ImageBitmap;
  try {
    region = await createImageBitmap(img, sx, sy, sw, sh, {
      resizeWidth: Math.round(l.w),
      resizeHeight: Math.round(l.h),
      resizeQuality: "high",
    });
  } catch {
    region = makeCanvas(l.w, l.h);
    region.getContext("2d")?.drawImage(img, sx, sy, sw, sh, 0, 0, region.width, region.height);
  }
  return INTRO_STEPS.filter((p) => p < 1).map((p) =>
    downscale(region, Math.max(1, Math.round(l.w * p)), Math.max(1, Math.round(l.h * p))),
  );
}

/* ─────────────────────────── Component ─────────────────────────── */

type Mode = "gl" | "css" | "fade";

/**
 * Two pixel-aligned layers of the same tissue section: fluorescence below,
 * an expression heatmap above. A dithered veil decides, cell by cell, which
 * one shows: every few seconds a diagonal wave sweeps heatmap across on its own, and the cursor
 * (or a tap) burns a pixelated hole that knits back after LINGER_TIME.
 *
 * WebGL draws both layers in one shader. Without WebGL the heatmap <img>
 * is masked with a CSS mask built from the same dither grid. With reduced
 * motion there are no waves: the heatmap just crossfades in on hover/tap.
 *
 * On load the fluorescence image resolves in pixel steps (INTRO_STEPS) on
 * an overlay canvas; the veil only wakes up once that intro has finished.
 */
export default function TissueVeil() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLImageElement>(null);
  const heatRef = useRef<HTMLImageElement>(null);
  const heatLayerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const introRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const baseImg = baseRef.current;
    const heatImg = heatRef.current;
    const heatLayer = heatLayerRef.current;
    const canvas = canvasRef.current;
    const intro = introRef.current;
    if (!wrap || !baseImg || !heatImg || !heatLayer || !canvas || !intro) return;

    let disposed = false;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let renderer: Renderer | null = reduced ? null : createRenderer(canvas);
    let mode: Mode = reduced ? "fade" : renderer ? "gl" : "css";

    let natW = IMAGE_SIZE.w;
    let natH = IMAGE_SIZE.h;
    let layout = computeLayout(1, 1, natW, natH);
    let trail = new Float32Array(1);
    let trailBytes = new Uint8Array(1);
    let thresholds = new Float32Array(1);
    let orange = new Float32Array(1);
    let heatReady = false;
    let introDone = false; // the veil stays inert (no waves, no hover) until the intro finishes
    // "intro": veil fully shut (all heatmap) under the pixel intro; "sweep": hold, then the veil
    // sweeps open left → right onto the fluorescence; "live": waves + hover.
    let phase: "intro" | "sweep" | "live" = reduced ? "live" : "intro";
    let sweepStart = 0;

    /* ── layers ── */
    const placeImg = (img: HTMLImageElement) => {
      img.style.left = `${layout.imgLeft}px`;
      img.style.top = `${layout.imgTop}px`;
      img.style.width = `${layout.imgW}px`;
      img.style.height = `${layout.imgH}px`;
    };

    const setMode = (m: Mode) => {
      mode = m;
      wrap.dataset.mode = m;
      heatLayer.style.transition = m === "fade" ? `opacity ${FADE_MS}ms ease` : "";
      if (m === "css") {
        // Fully masked until the first dither mask is drawn, so the heatmap never flashes in.
        for (const p of ["mask-image", "-webkit-mask-image"]) heatLayer.style.setProperty(p, "linear-gradient(transparent, transparent)");
        heatLayer.style.opacity = "1";
        canvas.style.opacity = "0";
      } else {
        heatLayer.style.opacity = "0";
      }
    };

    /** Average orange per dither cell, for the CSS fallback's waves. */
    const sampleOrange = () => {
      if (mode !== "css" || !heatReady) return;
      const c = document.createElement("canvas");
      c.width = layout.cols;
      c.height = layout.rows;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      const k = 1 / CELL_SIZE;
      ctx.drawImage(heatImg, layout.imgLeft * k, layout.imgTop * k, layout.imgW * k, layout.imgH * k);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < orange.length; i++) {
        orange[i] = Math.min(1, Math.max(0, (d[i * 4] * 1.2 - d[i * 4 + 2] * 0.6) / 255));
      }
    };

    const applyLayout = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (!w || !h) return;
      const prev = layout;
      layout = computeLayout(w, h, natW, natH);
      placeImg(baseImg);
      placeImg(heatImg);

      const n = layout.cols * layout.rows;
      if (layout.cols !== prev.cols || layout.rows !== prev.rows) {
        trail = new Float32Array(n);
        trailBytes = new Uint8Array(n);
        orange = new Float32Array(n);
        thresholds = new Float32Array(n);
        for (let y = 0; y < layout.rows; y++)
          for (let x = 0; x < layout.cols; x++) thresholds[y * layout.cols + x] = threshold(x, y);
      }
      if (renderer) {
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
        renderer.resize(Math.round(w * dpr), Math.round(h * dpr));
      }
      sampleOrange();
      kick();
    };

    /* ── reveal trail ── */
    const stamp = (cx: number, cy: number, strength: number) => {
      const { cols, rows } = layout;
      const r = REVEAL_RADIUS;
      const x0 = Math.max(0, Math.floor((cx - r) / CELL_SIZE));
      const x1 = Math.min(cols - 1, Math.floor((cx + r) / CELL_SIZE));
      const y0 = Math.max(0, Math.floor((cy - r) / CELL_SIZE));
      const y1 = Math.min(rows - 1, Math.floor((cy + r) / CELL_SIZE));
      for (let y = y0; y <= y1; y++) {
        const dy = (y + 0.5) * CELL_SIZE - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = (x + 0.5) * CELL_SIZE - cx;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d >= r) continue;
          const v = strength * (1 - smoothstep(r * REVEAL_CORE, r, d));
          const i = y * cols + x;
          if (v > trail[i]) trail[i] = v;
        }
      }
    };

    const pointer = { active: false, x: 0, y: 0, lx: NaN, ly: NaN, strength: 1 };
    const stampPointer = () => {
      const { x, y } = pointer;
      if (Number.isNaN(pointer.lx)) {
        stamp(x, y, pointer.strength);
      } else {
        // Fill in fast moves so the trail stays continuous.
        const dx = x - pointer.lx;
        const dy = y - pointer.ly;
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (REVEAL_RADIUS * 0.25)));
        for (let s = 1; s <= steps; s++) stamp(pointer.lx + (dx * s) / steps, pointer.ly + (dy * s) / steps, pointer.strength);
      }
      pointer.lx = x;
      pointer.ly = y;
    };

    /* ── CSS mask fallback ── */
    const maskCanvas = document.createElement("canvas");
    const maskCtx = maskCanvas.getContext("2d");
    let lastMask = 0;
    const drawCssMask = (now: number, front: number, time: number, amp: number) => {
      if (!maskCtx || now - lastMask < 1000 / CSS_MASK_FPS) return;
      lastMask = now;
      const { cols, rows } = layout;
      if (maskCanvas.width !== cols || maskCanvas.height !== rows) {
        maskCanvas.width = cols;
        maskCanvas.height = rows;
      }
      const img = maskCtx.createImageData(cols, rows);
      const d = img.data;
      for (let y = 0; y < rows; y++) {
        const cy = (y + 0.5) * CELL_SIZE;
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          const w = amp > 0 ? wave((x + 0.5) * CELL_SIZE, cy, front, time) * amp * (0.85 + 0.25 * orange[i]) : 0;
          if (Math.max(trail[i], w) >= thresholds[i]) d[i * 4 + 3] = 255;
        }
      }
      maskCtx.putImageData(img, 0, 0);
      const url = `url(${maskCanvas.toDataURL()})`;
      const size = `${cols * CELL_SIZE}px ${rows * CELL_SIZE}px`;
      for (const p of ["mask", "-webkit-mask"]) {
        heatLayer.style.setProperty(`${p}-image`, url);
        heatLayer.style.setProperty(`${p}-size`, size);
        heatLayer.style.setProperty(`${p}-repeat`, "no-repeat");
        heatLayer.style.setProperty(`${p}-position`, "0 0");
      }
    };

    /* ── frame loop ── */
    let raf = 0;
    let last = performance.now();
    let visible = true;
    // Sweep schedule: calm until nextSweepAt, then one wave crosses the panel.
    let sweeping = false;
    let front = 0;
    let nextSweepAt = Infinity; // set once the images are in
    let waveFade = 1; // 1 = full wave; drops to 0 while the cursor unveil is in use
    let trailLive = false; // any revealed cell still lingering
    let lastUnveilAt = -Infinity;
    const scheduleSweep = (now: number, delay: number) => {
      nextSweepAt = now + delay * 1000;
    };

    const frame = (now: number) => {
      raf = 0;
      const elapsed = Math.min(0.5, (now - last) / 1000); // real time: linger stays ~LINGER_TIME at any fps
      const dt = Math.min(0.05, elapsed); // waves: no jumps after a stall
      last = now;

      const thinking = getVeilActivity().thinking;
      // The cursor/tap unveil owns the panel: no wave starts while it's in use or
      // still knitting back, and one already crossing fades away.
      const unveiling = pointer.active || trailLive;
      if (unveiling) lastUnveilAt = now;
      const quiet = now - lastUnveilAt >= WAVE_HOVER_QUIET * 1000;
      if (thinking && !sweeping) nextSweepAt = Math.min(nextSweepAt, now + WAVE_THINKING_INTERVAL * 1000);
      if (!sweeping && now >= nextSweepAt && quiet) {
        sweeping = true;
        waveFade = 1;
        front = (layout.w + layout.h) * Math.SQRT1_2 + WAVE_LEAD + WAVE_WOBBLE; // just off the bottom-right corner
      }
      if (sweeping) {
        front -= dt * WAVE_SPEED;
        if (unveiling) waveFade = Math.max(0, waveFade - dt / WAVE_FADE_OUT);
        if (front < -WAVE_TAIL - WAVE_WOBBLE || waveFade === 0) {
          sweeping = false; // wake has left the top-left corner
          const jitter = 1 + (Math.random() * 2 - 1) * WAVE_INTERVAL_JITTER;
          scheduleSweep(now, thinking ? WAVE_THINKING_INTERVAL : WAVE_INTERVAL * jitter);
        }
      }
      const amp = sweeping ? WAVE_STRENGTH * waveFade : 0;
      const time = now / 1000;

      // Fade first, then stamp: a still cursor then holds every cell at exactly the same value each
      // frame, so edge cells near their dither threshold don't flicker with frame-time jitter.
      const decay = elapsed / LINGER_TIME;
      trailLive = false;
      for (let i = 0; i < trail.length; i++) {
        const v = trail[i];
        if (v > 0) {
          trail[i] = v > decay ? v - decay : 0;
          trailLive = true;
        }
      }

      if (phase !== "live") driveIntroVeil(now);
      if (pointer.active) stampPointer();

      if (mode === "gl" && renderer?.ready) {
        for (let i = 0; i < trail.length; i++) trailBytes[i] = Math.min(255, trail[i] * 255);
        renderer.draw(layout, trailBytes, front, time, amp);
      } else if (mode === "css" && heatReady) {
        drawCssMask(now, front, time, amp);
      }

      if (visible) raf = requestAnimationFrame(frame);
    };

    function kick() {
      if (mode === "fade" || raf || !visible || disposed) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }

    /* ── reduced motion: plain crossfade ── */
    let fadeTimer = 0;
    const showHeat = (on: boolean) => {
      heatLayer.style.opacity = on ? "1" : "0";
    };

    /* ── input ── */
    const local = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onMove = (e: PointerEvent) => {
      if (!introDone) return;
      if (mode === "fade") {
        if (e.pointerType === "mouse") showHeat(true);
        return;
      }
      if (e.pointerType === "touch" && !pointer.active) return; // touch: only while pressed
      const p = local(e);
      pointer.x = p.x;
      pointer.y = p.y;
      if (!pointer.active) {
        pointer.active = true;
        pointer.strength = 1;
        pointer.lx = NaN;
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!introDone) return;
      if (e.pointerType !== "touch") return;
      if (mode === "fade") {
        showHeat(true);
        window.clearTimeout(fadeTimer);
        fadeTimer = window.setTimeout(() => showHeat(false), LINGER_TIME * TAP_STRENGTH * 1000);
        return;
      }
      const p = local(e);
      Object.assign(pointer, { active: true, x: p.x, y: p.y, lx: NaN, ly: NaN, strength: TAP_STRENGTH });
      stampPointer();
      kick();
    };
    const onEnd = (e: PointerEvent) => {
      if (mode === "fade") {
        if (e.pointerType === "mouse") showHeat(false);
        return;
      }
      if (e.type === "pointerleave" || e.pointerType === "touch") {
        pointer.active = false;
        pointer.lx = NaN;
      }
    };
    wrap.addEventListener("pointermove", onMove);
    wrap.addEventListener("pointerdown", onDown);
    wrap.addEventListener("pointerup", onEnd);
    wrap.addEventListener("pointercancel", onEnd);
    wrap.addEventListener("pointerleave", onEnd);

    /* ── observers ── */
    const ro = new ResizeObserver(applyLayout);
    ro.observe(wrap);
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && document.visibilityState === "visible";
      if (visible) kick();
    });
    io.observe(wrap);
    const onVisibility = () => {
      visible = document.visibilityState === "visible";
      if (visible) kick();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      renderer = null;
      setMode("css");
      sampleOrange();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);

    setMode(mode);
    applyLayout();

    /* ── load images ── */
    /** Intro stages 1–2: write the veil straight into the trail grid, so the sweep uses the same Bayer edge. */
    const driveIntroVeil = (now: number) => {
      const t = phase === "sweep" ? (now - sweepStart) / 1000 : 0;
      // Front position along the diagonal (0 = top-left corner), starting just past the bottom-right corner.
      // It travels at WAVE_SPEED, exactly like an idle wave.
      const span = (layout.w + layout.h) * Math.SQRT1_2 + 2 * (INTRO_SWEEP_EDGE + WAVE_WOBBLE);
      const sweepTime = span / WAVE_SPEED;
      if (t >= INTRO_HOLD + sweepTime) {
        trail.fill(0);
        goLive();
        return;
      }
      const eased = phase === "sweep" ? Math.max(0, t - INTRO_HOLD) / sweepTime : 0; // linear, like the waves
      const front = span - INTRO_SWEEP_EDGE - WAVE_WOBBLE - span * eased;
      const time = now / 1000;
      const { cols, rows } = layout;
      for (let y = 0; y < rows; y++) {
        const cy = (y + 0.5) * CELL_SIZE;
        for (let x = 0; x < cols; x++) {
          const cx = (x + 0.5) * CELL_SIZE;
          const across = (cx - cy) * Math.SQRT1_2;
          const bend =
            WAVE_WOBBLE * (Math.sin(across * 0.006 + time * 0.9) * 0.7 + Math.sin(across * 0.017 - time * 0.7) * 0.3);
          const d = (cx + cy) * Math.SQRT1_2 + bend - front; // > 0: the front has passed (bottom-right side)
          // 1 ahead of the front (heatmap), 0 behind it (fluorescence), dithered in between.
          trail[y * cols + x] = eased === 0 ? 1 : 1 - smoothstep(-INTRO_SWEEP_EDGE, INTRO_SWEEP_EDGE, d);
        }
      }
    };

    const goLive = () => {
      phase = "live";
      introDone = true;
      startWaves();
    };

    const startWaves = () => {
      if (introDone && heatReady) scheduleSweep(performance.now(), WAVE_FIRST_DELAY);
    };
    const finishIntro = () => {
      baseImg.style.opacity = "1";
      intro.style.display = "none";
      if (reduced) return goLive(); // reduced motion: sharp fluorescence, no sweep
      // The sharp heatmap is already showing under the overlay (veil shut); hold, then sweep.
      phase = "sweep";
      sweepStart = performance.now();
      kick();
    };

    /** Pixel-steps intro: blocky colour → tissue shape → sharp nuclei. */
    const playIntro = async () => {
      const frames = await buildIntroFrames(heatImg, layout);
      if (disposed) return;
      const ctx = intro.getContext("2d");
      if (!ctx) return finishIntro();
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      intro.width = Math.round(layout.w * dpr);
      intro.height = Math.round(layout.h * dpr);
      for (let i = 0; i < frames.length; i++) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(frames[i], 0, 0, intro.width, intro.height);
        if (i === 0) baseImg.style.opacity = "1"; // sharp image waits underneath for the last step
        await new Promise((r) => window.setTimeout(r, INTRO_STEP_MS));
        if (disposed) return;
      }
      finishIntro(); // last step (100%): the real image, full resolution
    };

    whenLoaded(baseImg).then((ok) => {
      if (disposed || !ok) return;
      natW = baseImg.naturalWidth;
      natH = baseImg.naturalHeight;
      applyLayout();
      if (reduced) finishIntro(); // reduced motion: straight to the sharp fluorescence
    });
    Promise.all([whenLoaded(baseImg), whenLoaded(heatImg)]).then(async ([a, b]) => {
      if (disposed || !a || !b) return;
      heatReady = true;
      if (renderer) {
        const [bt, ht] = await Promise.all([
          cropForTexture(baseImg, renderer.maxTexture),
          cropForTexture(heatImg, renderer.maxTexture),
        ]);
        if (disposed || !renderer) return;
        renderer.setImages(bt, ht);
        canvas.style.opacity = "1";
      }
      sampleOrange();
      startWaves();
      kick();
      // Both layers are ready, with the veil shut over the heatmap: play the pixel intro on it.
      if (!reduced) playIntro().catch(finishIntro);
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(fadeTimer);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      wrap.removeEventListener("pointermove", onMove);
      wrap.removeEventListener("pointerdown", onDown);
      wrap.removeEventListener("pointerup", onEnd);
      wrap.removeEventListener("pointercancel", onEnd);
      wrap.removeEventListener("pointerleave", onEnd);
      renderer?.destroy();
    };
  }, []);

  /* eslint-disable @next/next/no-img-element -- both layers must share one hand-computed rect */
  return (
    <div ref={wrapRef} className="absolute inset-0 select-none overflow-hidden bg-black">
      <img
        ref={baseRef}
        src={BASE_SRC}
        alt="Fluorescence image of a tissue section; hovering reveals its gene-expression heatmap."
        draggable={false}
        decoding="async"
        fetchPriority="high"
        className="absolute max-w-none opacity-0"
      />
      <div ref={heatLayerRef} aria-hidden className="absolute inset-0 opacity-0 [image-rendering:pixelated]">
        <img ref={heatRef} src={HEAT_SRC} alt="" draggable={false} decoding="async" className="absolute max-w-none [image-rendering:auto]" />
      </div>
      <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full opacity-0" />
      <canvas ref={introRef} aria-hidden className="pointer-events-none absolute inset-0 size-full bg-black" />
    </div>
  );
  /* eslint-enable @next/next/no-img-element */
}
