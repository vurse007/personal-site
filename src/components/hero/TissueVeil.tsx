"use client";

import { useEffect, useRef } from "react";
import { getVeilActivity } from "@/lib/veilActivity";
import { INTRO_PLACEHOLDER } from "./introPlaceholder";
import { finishEntrance, resetEntrance, setIntroProgress } from "@/lib/entrance";

/* ─────────────────────────── Tuning ─────────────────────────── */

const BASE_SRC = "/xenium_img.webp"; // fluorescence (bottom layer)
const HEAT_SRC = "/xenium_heat.webp"; // heatmap (top layer, revealed)
/** Fallback pixel size of the source images, used until they load. */
const IMAGE_SIZE = { w: 5100, h: 2282 };
/** Part of the source images to show (fractions). Trims the scale bar at the bottom right. */
const CROP = { x: 0, y: 0, w: 1, h: 0.925 };
/** Point of the crop kept in view when the panel is narrower or taller than it (0–1). */
const FOCUS = { x: 0.62, y: 0.5 };

const CELL_SIZE = 6; // CSS px per dither cell; the heatmap arrives in cells this size
const REVEAL_SHARE = 0.204; // radius around the cursor, as a share of the panel's size (the square root of its area): 180px on a 1440 × 900 laptop
const REVEAL_MIN = 95; // CSS px; smaller would hide under a finger
const REVEAL_MAX = 280;
const REVEAL_CORE = 0.45; // inner fraction of the radius that is fully revealed
const LINGER_TIME = 1.2; // s for a revealed cell to knit back to fluorescence
const TAP_STRENGTH = 1.6; // touch reveals last LINGER_TIME × this

// Idle waves: every so often one wave sweeps across from left to right, the way the intro went.
const WAVE_SPEED = 420; // sweep speed (CSS px/s)
const WAVE_STRENGTH = 0.9; // crest strength, 0–1 (share of cells the crest flips)
const WAVE_INTERVAL = 8; // s of calm between sweeps (average)
const WAVE_INTERVAL_JITTER = 0.35; // ± fraction of WAVE_INTERVAL, so sweeps aren't metronomic
const WAVE_FIRST_DELAY = 6; // s after the intro sweep finishes before the first idle wave
const WAVE_THINKING_INTERVAL = 0.6; // s between sweeps while setVeilThinking(true)
const WAVE_HOVER_QUIET = 2; // s after the cursor unveil has fully knit back before a wave may start
const WAVE_FADE_OUT = 0.35; // s for a wave already on screen to fade away when the cursor arrives
const WAVE_LEAD = 80; // CSS px, dithered leading edge (its right side)
const WAVE_TAIL = 700; // CSS px, the wake that fades out behind the crest
const WAVE_WOBBLE = 45; // CSS px the front bends, so it isn't a ruler-straight line

// Intro: the heatmap starts as big blocks, in chunks that divide the panel evenly at any size, then is worked through a square chunk at a time: down
// a column of chunks, then on to the next, left to right. Each pass over a chunk fills in finer pixels, column by column.
const INTRO_MS = 3000;
const INTRO_CHUNK = 4; // blocks along each side of a chunk
const INTRO_CHUNKS_DOWN = [4, 5, 6]; // how many chunks tall it may be: whichever makes them closest to square
const INTRO_SMALLEST = 5; // CSS px; blocks stop splitting about here and go straight to sharp, as finer ones only shimmer
const INTRO_SETTLE = 0.3; // s the placeholder's rough colours take to become the exact ones
const INTRO_PASS = 0.12; // s one pass takes to cross a chunk
const INTRO_TICK = 0.03; // s between updates, so pixels land in batches, like work being finished
const INTRO_HANDOFF_MS = 250; // crossfade from the intro to the veil's own drawing of the same image
const INTRO_MAX_FRAME_MS = 50; // after a stall the intro carries on from where it was instead of skipping ahead
// Second stage: the sharp heatmap holds, then the veil sweeps open onto the fluorescence the way the
// intro went, left to right, at the pace of the idle waves and with the same bent front.
const INTRO_HOLD = 0.9; // s the sharp heatmap holds before the sweep
const INTRO_SWEEP_EDGE = 90; // CSS px, half-width of the dithered sweep edge

const FADE_MS = 600; // reduced motion: plain crossfade duration
const CSS_MASK_FPS = 24; // fallback mask refresh rate
const TEXTURE_MAX = 4096; // px, longest texture side
const MAX_DPR = 2;

/* ───────────────────── Shared math (CPU + GPU) ───────────────────── */

/** How far the front leans ahead (CSS px) at height `y`. The intro's sweep bends the same way. */
const waveBend = (y: number, t: number) =>
  WAVE_WOBBLE * (Math.sin(y * 0.006 + t * 0.9) * 0.7 + Math.sin(y * 0.017 - t * 0.7) * 0.3);

/**
 * One wave; GLSL `wave()` below is the same formula. `front` is the crest's
 * distance from the left edge; `t` (s) only animates the bend.
 */
function wave(x: number, y: number, front: number, t: number) {
  const d = front + waveBend(y, t) - x; // < 0 ahead of the crest, > 0 in its wake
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
  float bend = WOBBLE * (sin(p.y * 0.006 + t * 0.9) * 0.7 + sin(p.y * 0.017 - t * 0.7) * 0.3);
  float d = front + bend - p.x;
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
  /** How far the cursor reveals around itself (CSS px). */
  reveal: number;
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
    reveal: Math.min(REVEAL_MAX, Math.max(REVEAL_MIN, Math.sqrt(w * h) * REVEAL_SHARE)),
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

const INTRO_MAX_SPLITS = 6;

/** The intro's biggest blocks, across and down: whole chunks of them fill the panel exactly. */
function introBlocks({ w, h }: Layout) {
  const options = INTRO_CHUNKS_DOWN.map((down) => {
    const across = Math.max(1, Math.round((w * down) / h));
    return { across, down, skew: Math.abs(Math.log((w / across) * (down / h))) };
  });
  const { across, down } = options.reduce((a, b) => (b.skew < a.skew ? b : a));
  return [across * INTRO_CHUNK, down * INTRO_CHUNK] as const;
}

/** The part of the crop on screen, in fractions of the crop: x, y, width, height. */
const onScreen = (l: Layout) => [-l.cropLeft / l.cropW, -l.cropTop / l.cropH, l.w / l.cropW, l.h / l.cropH] as const;

/** The placeholder, cut to the same blocks as the intro's first frame. */
function placeholderFor(l: Layout, placeholder: HTMLImageElement): string {
  const c = document.createElement("canvas");
  [c.width, c.height] = introBlocks(l);
  const [x, y, w, h] = onScreen(l);
  const { naturalWidth: nw, naturalHeight: nh } = placeholder;
  c.getContext("2d")?.drawImage(placeholder, x * nw, y * nh, w * nw, h * nh, 0, 0, c.width, c.height);
  return c.toDataURL();
}

const INTRO_VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

/**
 * The image is a texture whose mip levels are exactly the block sizes, so a
 * block's colour is one lookup. Each pixel follows its own block down through
 * the sizes, for as many splits as that block's clock allows. Blocks average
 * light, not sRGB values, so one is exactly as bright as the detail replacing it.
 */
const INTRO_FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uImage;
uniform vec2 uRes;    // canvas, device px
uniform vec2 uBlocks; // the biggest blocks on screen, across and down
uniform int uTop;     // mip level of the biggest blocks
uniform int uSplits;  // splits until blocks are at their smallest; one more step then sharpens them
uniform float uTime;  // s
out vec4 outColor;
const float CHUNK = ${INTRO_CHUNK.toFixed(1)};
const float SETTLE = ${INTRO_SETTLE.toFixed(3)};
const float PASS = ${INTRO_PASS.toFixed(3)};
const float TICK = ${INTRO_TICK.toFixed(3)};
const float TOTAL = ${(INTRO_MS / 1000 - INTRO_TICK).toFixed(3)};

vec3 block(vec2 uv, int splits, out vec2 cell) {
  vec2 grid = uBlocks * exp2(float(splits));
  cell = clamp(floor(uv * grid), vec2(0.0), grid - 1.0);
  return texelFetch(uImage, ivec2(cell), uTop - splits).rgb;
}

void main() {
  vec2 uv = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uRes;
  vec2 chunks = uBlocks / CHUNK;
  vec3 sharp = texture(uImage, uv).rgb;
  vec2 cell;
  vec3 color = block(uv, 0, cell);
  vec2 chunk = floor(cell / CHUNK);
  // Chunks start one after another, the last just in time to finish.
  float turn = (chunk.x * chunks.y + chunk.y) / max(1.0, chunks.x * chunks.y - 1.0);
  float begin = turn * (TOTAL - PASS * float(uSplits + 1));
  float now = floor(uTime / TICK) * TICK;
  for (int i = 0; i <= uSplits; i++) {
    // How far across its chunk this block is, in columns of the size it is about to split into.
    float fine = exp2(float(min(i + 1, uSplits)));
    float across = fract(floor(uv.x * uBlocks.x * fine) / fine / CHUNK + 1e-4);
    float start = begin + PASS * (float(i) + across);
    if (now < start) break;
    color = i < uSplits ? block(uv, i + 1, cell) : sharp;
  }
  // The texture is read as light; back to sRGB for the screen.
  color = mix(color * 12.92, 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, color));
  float shown = min(1.0, uTime / SETTLE);
  outColor = vec4(color * shown, shown);
}
`;

/** Draws the intro at any moment of it, or null where WebGL 2 is missing. */
async function createIntro(img: HTMLImageElement, l: Layout, canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return null;
  const dpr = canvas.width / l.w;
  const blocks = introBlocks(l);
  const across = canvas.width / blocks[0]; // device px per block at the start
  const top = Math.min(INTRO_MAX_SPLITS, Math.max(1, Math.ceil(Math.log2(across))));
  const splits = Math.min(top, Math.max(1, Math.floor(Math.log2(across / (INTRO_SMALLEST * dpr)))));
  const { naturalWidth: nw, naturalHeight: nh } = img;
  const [x, y, w, h] = onScreen(l);
  const image = await createImageBitmap(img, nw * (CROP.x + x * CROP.w), nh * (CROP.y + y * CROP.h), nw * CROP.w * w, nh * CROP.h * h, {
    resizeWidth: blocks[0] << top,
    resizeHeight: blocks[1] << top,
    resizeQuality: "high",
  });

  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, INTRO_VERT], [gl.FRAGMENT_SHADER, INTRO_FRAG]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("TissueVeil intro:", gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  const corners = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, image); // sRGB, so the mip levels average light
  image.close();
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const at = (name: string) => gl.getUniformLocation(program, name);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.uniform2f(at("uRes"), canvas.width, canvas.height);
  gl.uniform2f(at("uBlocks"), blocks[0], blocks[1]);
  gl.uniform1i(at("uTop"), top);
  gl.uniform1i(at("uSplits"), splits);
  const time = at("uTime");

  return {
    draw(ms: number) {
      gl.uniform1f(time, ms / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    /** Frees the image; what was last drawn stays on the canvas. */
    destroy() {
      gl.deleteTexture(texture);
      gl.deleteBuffer(corners);
      gl.deleteProgram(program);
    },
  };
}

/* ─────────────────────────── Component ─────────────────────────── */

type Mode = "gl" | "css" | "fade";

/**
 * Two pixel-aligned layers of the same tissue section: fluorescence below,
 * an expression heatmap above. A dithered veil decides, cell by cell, which
 * one shows: every few seconds a wave sweeps heatmap across from left to right on its own, and the cursor
 * (or a tap) burns a pixelated hole that knits back after LINGER_TIME.
 *
 * WebGL draws both layers in one shader. Without WebGL the heatmap <img>
 * is masked with a CSS mask built from the same dither grid. With reduced
 * motion there are no waves: the heatmap just crossfades in on hover/tap.
 *
 * On load the heatmap sharpens from huge pixels to its full resolution,
 * chunk by chunk from left to right, on an overlay canvas; the veil only wakes up once that intro has finished.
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

    /* ── the intro's first frame, there before the images are ── */
    const placeholder = new Image();
    placeholder.onload = () => drawPlaceholder();
    placeholder.src = INTRO_PLACEHOLDER;
    let introStarted = false;
    const drawPlaceholder = () => {
      if (disposed || introStarted || !placeholder.naturalWidth || layout.w <= 1) return;
      intro.style.backgroundImage = `url(${placeholderFor(layout, placeholder)})`;
    };

    const applyLayout = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (!w || !h) return;
      const prev = layout;
      layout = computeLayout(w, h, natW, natH);
      placeImg(baseImg);
      placeImg(heatImg);
      drawPlaceholder();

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
      const r = layout.reveal;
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
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (layout.reveal * 0.25)));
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
        front = -WAVE_LEAD - WAVE_WOBBLE; // just off the left edge
      }
      if (sweeping) {
        front += dt * WAVE_SPEED;
        if (unveiling) waveFade = Math.max(0, waveFade - dt / WAVE_FADE_OUT);
        if (front > layout.w + WAVE_TAIL + WAVE_WOBBLE || waveFade === 0) {
          sweeping = false; // wake has left the right edge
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

    resetEntrance();
    setMode(mode);
    applyLayout();

    /* ── load images ── */
    /** Intro stages 1–2: write the veil straight into the trail grid, so the sweep uses the same Bayer edge. */
    const driveIntroVeil = (now: number) => {
      const t = phase === "sweep" ? (now - sweepStart) / 1000 : 0;
      // The front travels from just past the left edge to just past the right one, at the speed of an idle wave.
      const margin = INTRO_SWEEP_EDGE + WAVE_WOBBLE;
      const span = layout.w + 2 * margin;
      const sweepTime = span / WAVE_SPEED;
      if (t >= INTRO_HOLD + sweepTime) {
        trail.fill(0);
        goLive();
        return;
      }
      if (phase === "sweep" && t >= INTRO_HOLD) finishEntrance(sweepTime * 1000); // the icons and chat arrive during the sweep
      const eased = phase === "sweep" ? Math.max(0, t - INTRO_HOLD) / sweepTime : 0; // linear, like the waves
      const front = span * eased - margin;
      const time = now / 1000;
      const { cols, rows } = layout;
      for (let y = 0; y < rows; y++) {
        const cy = (y + 0.5) * CELL_SIZE;
        const bend = waveBend(cy, time);
        for (let x = 0; x < cols; x++) {
          const d = front + bend - (x + 0.5) * CELL_SIZE; // > 0: the front has passed (left side)
          // 1 ahead of the front (heatmap), 0 behind it (fluorescence), dithered in between.
          trail[y * cols + x] = eased === 0 ? 1 : 1 - smoothstep(-INTRO_SWEEP_EDGE, INTRO_SWEEP_EDGE, d);
        }
      }
    };

    const goLive = () => {
      phase = "live";
      introDone = true;
      finishEntrance();
      startWaves();
    };

    const startWaves = () => {
      if (introDone && heatReady) scheduleSweep(performance.now(), WAVE_FIRST_DELAY);
    };
    const finishIntro = () => {
      baseImg.style.opacity = "1";
      if (!reduced) intro.style.transition = `opacity ${INTRO_HANDOFF_MS}ms linear`;
      intro.style.opacity = "0";
      if (reduced) return goLive(); // reduced motion: sharp fluorescence, no sweep
      // The sharp heatmap is already showing under the overlay (veil shut); hold, then sweep.
      phase = "sweep";
      sweepStart = performance.now();
      kick();
    };

    /** Big blocks → sharp nuclei, one chunk after another. */
    const playIntro = async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      intro.width = Math.round(layout.w * dpr);
      intro.height = Math.round(layout.h * dpr);
      introStarted = true;
      const resolve = await createIntro(heatImg, layout, intro);
      if (disposed) return resolve?.destroy();
      if (resolve) {
        // Frames only run while the page is on screen, so the intro never plays out unseen in a background tab.
        const nextFrame = () => new Promise<number>(requestAnimationFrame);
        let last = await nextFrame();
        for (let t = 0; t < INTRO_MS && !disposed; ) {
          const now = await nextFrame();
          t = Math.min(INTRO_MS, t + Math.min(INTRO_MAX_FRAME_MS, now - last));
          last = now;
          resolve.draw(t);
          setIntroProgress(t / INTRO_MS);
        }
        resolve.destroy();
        if (disposed) return;
      }
      setIntroProgress(1);
      // The sharp heatmap is held here until the fluorescence is ready to sweep in.
      if (await veilReady) finishIntro();
    };

    // The intro needs only the small heatmap, so they start without waiting for the fluorescence.
    whenLoaded(heatImg).then((ok) => {
      if (ok && !disposed && !reduced) playIntro().catch(async () => (await veilReady) && finishIntro());
    });
    whenLoaded(baseImg).then((ok) => {
      if (disposed || !ok) return;
      natW = baseImg.naturalWidth;
      natH = baseImg.naturalHeight;
      applyLayout();
      if (reduced) finishIntro(); // reduced motion: straight to the sharp fluorescence
    });
    /** Both layers loaded and drawn, with the veil shut over the heatmap. */
    const veilReady = Promise.all([whenLoaded(baseImg), whenLoaded(heatImg)]).then(async ([a, b]) => {
      if (disposed) return false;
      if (!a || !b) {
        finishEntrance(); // an image is missing, so there is nothing to wait for
        return false;
      }
      heatReady = true;
      if (renderer) {
        const [bt, ht] = await Promise.all([
          cropForTexture(baseImg, renderer.maxTexture),
          cropForTexture(heatImg, renderer.maxTexture),
        ]);
        if (disposed || !renderer) return false;
        renderer.setImages(bt, ht);
        canvas.style.opacity = "1";
      }
      sampleOrange();
      startWaves();
      kick();
      return true;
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
        className="absolute max-w-none opacity-0"
      />
      <div ref={heatLayerRef} aria-hidden className="absolute inset-0 opacity-0 [image-rendering:pixelated]">
        <img ref={heatRef} src={HEAT_SRC} alt="" draggable={false} decoding="async" fetchPriority="high" className="absolute max-w-none [image-rendering:auto]" />
      </div>
      <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full opacity-0" />
      {/* Its background becomes the intro's first frame, so the tissue is there before the images load. */}
      <canvas
        ref={introRef}
        aria-hidden
        className="pointer-events-none absolute inset-0 size-full bg-[length:100%_100%] [image-rendering:pixelated]"
      />
    </div>
  );
  /* eslint-enable @next/next/no-img-element */
}
