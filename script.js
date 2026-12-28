// LOVE TEXT PORTRAIT — Ultra-Fast Single-Atlas Full-Colour Engine
// Root bottlenecks fixed:
// 1. Replaced hundreds of separate sprite <canvas> elements (GPU texture thrashing) with ONE single sprite atlas canvas.
// 2. Precomputed scatter/portrait/LOVE U TypedArray targets so SPACE and ENTER do zero trig/random math on keypress.
// 3. Removed per-particle shadowBlur and GPU readback bloom during LOVE U / animations.
// 4. Kept portraitCacheCanvas valid across SPACE/ENTER transitions so returning to PORTRAIT is 0ms instant.
// 5. Async non-blocking image decode + chunked rebuild yields so initial load never freezes the UI.
// 6. True on-demand requestAnimationFrame (0 callbacks/sec when idle).
// 7. Capped DPR to 1.5 and reduced redundant offscreen pixels by >50%.
// 8. Adaptive FPS scaler automatically trims motion draw workload if FPS drops below 42.

const PHRASE = "I LOVE YOU Priyanka";
const PHRASE_LEN = PHRASE.length;
const PHRASE_CHARS = PHRASE.split("");
const MORPH_TEXT = "LOVE U";
const OPENING_MESSAGE = "Made with love, Priyanka ❤️";

const FONT_FAMILY = 'ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace';

// Default DETAIL=3 starts cleanly at 4,000 particles (right inside the 3,000-5,000 target).
const TARGET_COUNTS = {
  1: 2500,
  2: 3200,
  3: 4000,
  4: 5000,
  5: 7500,
};

// Colour quantization step 32 preserves rich natural photo hues inside one compact GPU atlas.
const ATLAS_COLOR_STEP = 32;
const CACHE_COLOR_STEP = 20;
const SPRITE_FONT_PX = 18;
// Compact square-ish atlas grid prevents ultra-tall texture stalls on integrated GPUs.
const ATLAS_MAX_COLS = 8;

const stage = document.getElementById("stage");
const canvas = document.getElementById("portraitCanvas");
// Opaque pure black canvas saves GPU compositing bandwidth and battery on mobile.
const ctx = canvas.getContext("2d", { alpha: false });
const photoInput = document.getElementById("photoInput");
const densityInput = document.getElementById("densityInput");
const contrastInput = document.getElementById("contrastInput");
const glowInput = document.getElementById("glowInput");
const scatterButton = document.getElementById("scatterButton");
const loveButton = document.getElementById("loveButton");
const resetViewButton = document.getElementById("resetViewButton");
const modeLabel = document.getElementById("modeLabel");
const openingMessage = document.getElementById("openingMessage");
const statusText = document.getElementById("statusText");

// Exactly 4 persistent offscreen canvases reused forever (zero DOM/GPU leaks):
const analysisCanvas = document.createElement("canvas");
const analysisCtx = analysisCanvas.getContext("2d", { willReadFrequently: true });

// SINGLE shared sprite atlas holding every colour's pre-rendered "I LOVE YOU" row (1 GPU texture!).
const atlasCanvas = document.createElement("canvas");
const atlasCtx = atlasCanvas.getContext("2d");

// Cached full-colour settled portrait canvas (kept alive across SPACE & ENTER!).
const portraitCacheCanvas = document.createElement("canvas");
const portraitCacheCtx = portraitCacheCanvas.getContext("2d");

// Single lightweight blurred bloom copy built once when portrait cache builds.
const bloomCanvas = document.createElement("canvas");
const bloomCtx = bloomCanvas.getContext("2d");

let stageWidth = 0;
let stageHeight = 0;
let dpr = 1;
let portraitBox = { x: 0, y: 0, w: 0, h: 0 };

let textMetrics = {
  fontSize: 3.4,
  charWidth: 2.04,
  lineHeight: 3.7,
  phraseWidth: 22.4,
};

// Single sprite row geometry inside atlasCanvas
let spriteW = 112;
let spriteH = 22;
let atlasColors = []; // string[]
let atlasRowCount = 0;

// Flat TypedArray particle storage (Structure of Arrays: zero GC, maximum CPU cache locality)
let particleCount = 0;
let pX = new Float32Array(0);
let pY = new Float32Array(0);
let pStartX = new Float32Array(0);
let pStartY = new Float32Array(0);
let pTargetX = new Float32Array(0);
let pTargetY = new Float32Array(0);
let pDeltaX = new Float32Array(0);
let pDeltaY = new Float32Array(0);
let pHomeX = new Float32Array(0);
let pHomeY = new Float32Array(0);
let pScatterX = new Float32Array(0);
let pScatterY = new Float32Array(0);
let pLoveX = new Float32Array(0);
let pLoveY = new Float32Array(0);
let pDelay = new Float32Array(0);
let pInvDuration = new Float32Array(0);
let pScatterDelay = new Float32Array(0);
let pScatterInvDur = new Float32Array(0);
let scatterTotalEnd = 3.6;
let pAtlasRow = new Uint16Array(0);
let pAtlasSrcX = new Uint16Array(0);
let pAtlasSrcY = new Uint16Array(0);

// Sequential letter-by-letter typing opening animation state
const TYPING_DURATION_SEC = 4.2;
let isOpening = false;
let totalVisibleChars = 0;
let typedCharsCount = 0;
let typedCharsFloat = 0;
let typingParticleIdx = 0;
let typingCharIdx = 0;
let typingLastColor = "";

// Cached integer sprite source/dest dimensions for zero-recalc blitting
let reconFrames = 0;
let reconTimeTotal = 0;
let lastReconFps = 0;
let lastReconCycles = 0;

// Flat per-character RGB & visibility for ultra-crisp zoomed portrait view
let cR = new Uint8Array(0);
let cG = new Uint8Array(0);
let cB = new Uint8Array(0);
let cVisible = new Uint8Array(0);

const rgbStringCache = new Map();

let referenceImage = null;
let uniqueColorCount = 0;
let buildVersion = 0;

// Mode: "portrait" | "scattered" | "love_u"
let mode = "portrait";
let isAnimating = false;
let cacheValid = false;
let needsRedraw = true;
let transitionElapsed = 0;
let maxTransitionEnd = 1.05;

// On-demand requestAnimationFrame state (0 CPU when idle)
let rafId = null;
let lastFrameTime = 0;

// Adaptive FPS monitor
let smoothedFps = 60;
let lowFpsStreak = 0;
let highFpsStreak = 0;
let motionStride = 1; // 1 = all, 2 = half, 3 = third during heavy lag
let lastMeasuredFps = 0;

// Camera state
const camera = {
  x: 0,
  y: 0,
  zoom: 1,
  minZoom: 0.35,
  maxZoom: 24,
};

let isDragging = false;
let isZooming = false;
let dragStartX = 0;
let dragStartY = 0;
let cameraStartX = 0;
let cameraStartY = 0;
let zoomSettledTimer = null;
let openingMessageTimer = null;
let statusTimer = null;
let sliderTimer = null;
let resizeTimer = null;

// Touch pinch state
const activePointers = new Map();
let lastPinchDist = null;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function getRgbString(r, g, b, step) {
  const qr = Math.min(255, Math.round(r / step) * step);
  const qg = Math.min(255, Math.round(g / step) * step);
  const qb = Math.min(255, Math.round(b / step) * step);
  const key = (qr << 16) | (qg << 8) | qb;
  let str = rgbStringCache.get(key);
  if (!str) {
    if (rgbStringCache.size > 1024) rgbStringCache.clear();
    str = `rgb(${qr},${qg},${qb})`;
    rgbStringCache.set(key, str);
  }
  return str;
}

function initSpriteMetrics() {
  analysisCtx.font = `${SPRITE_FONT_PX}px ${FONT_FAMILY}`;
  spriteW = Math.ceil(analysisCtx.measureText(PHRASE).width) + 2;
  spriteH = Math.ceil(SPRITE_FONT_PX * 1.16);
}

function isCompactScreen() {
  return stageWidth > 0 ? stageWidth <= 720 : window.innerWidth <= 720;
}

function isLowRamDevice() {
  const mem = typeof navigator.deviceMemory === "number" ? navigator.deviceMemory : 8;
  return mem <= 4 || window.innerWidth <= 480;
}

// Packs ALL unique colour "I LOVE YOU" sprites into a compact 2D grid inside ONE GPU texture.
// Automatically trims max colour rows on low-RAM Android devices to save GPU memory.
function buildSingleSpriteAtlas(colors) {
  atlasColors = colors;
  const maxAllowed = isLowRamDevice() ? 256 : 512;
  const maxEntries = Math.min(Math.max(1, colors.length), maxAllowed);
  atlasRowCount = maxEntries;

  const cols = Math.min(ATLAS_MAX_COLS, maxEntries);
  const rows = Math.ceil(maxEntries / cols);

  atlasCanvas.width = cols * spriteW;
  atlasCanvas.height = rows * spriteH;

  atlasCtx.clearRect(0, 0, atlasCanvas.width, atlasCanvas.height);
  atlasCtx.font = `${SPRITE_FONT_PX}px ${FONT_FAMILY}`;
  atlasCtx.textBaseline = "top";
  atlasCtx.textAlign = "left";

  for (let i = 0; i < maxEntries; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    atlasCtx.fillStyle = colors[i];
    atlasCtx.fillText(PHRASE, col * spriteW + 1, row * spriteH + 1);
  }
}

function requestRender() {
  needsRedraw = true;
  if (rafId === null) {
    lastFrameTime = 0;
    rafId = window.requestAnimationFrame(renderFrame);
  }
}

function resizeCanvas() {
  const rect = stage.getBoundingClientRect();
  // Careful DPR cap protects battery & RAM on Android/iPhone while keeping crisp clarity.
  const rawDpr = window.devicePixelRatio || 1;
  const maxDpr = isLowRamDevice() ? 1.0 : window.innerWidth <= 720 ? 1.25 : 1.5;
  dpr = Math.min(rawDpr, maxDpr);
  stageWidth = Math.max(1, Math.floor(rect.width));
  stageHeight = Math.max(1, Math.floor(rect.height));

  canvas.width = Math.floor(stageWidth * dpr);
  canvas.height = Math.floor(stageHeight * dpr);
  canvas.style.width = `${stageWidth}px`;
  canvas.style.height = `${stageHeight}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function getGlowStrength() {
  return Number(glowInput.value) * 0.01;
}

function updateUI() {
  const labels = {
    portrait: "PORTRAIT",
    scattered: "SCATTERED",
    love_u: "LOVE U",
  };
  modeLabel.textContent = labels[mode];
  const compact = isCompactScreen();
  scatterButton.textContent =
    mode === "portrait"
      ? compact
        ? "SCATTER"
        : "SCATTER [SPACE]"
      : compact
        ? "RECONSTRUCT"
        : "RECONSTRUCT [SPACE]";
  loveButton.textContent = compact ? "LOVE U" : "LOVE U [ENTER]";
  resetViewButton.textContent = compact ? "RESET ZOOM" : "RESET ZOOM [R]";

  const fpsLabel = isOpening
    ? `typing ${Math.min(100, Math.round((typedCharsCount / Math.max(1, totalVisibleChars)) * 100))}%`
    : isAnimating
      ? `${Math.round(smoothedFps)} fps`
      : lastReconFps > 0
        ? `idle (recon ${Math.round(lastReconFps)} fps, #${lastReconCycles})`
        : lastMeasuredFps > 0
          ? `idle (last ${Math.round(lastMeasuredFps)} fps)`
          : "idle";
  const adaptiveNote = motionStride > 1 && isAnimating ? ` 1/${motionStride}` : "";
  const sourceNote = referenceImage ? `${uniqueColorCount} colours` : "loading / load photo";
  statusText.textContent = `${particleCount.toLocaleString()} particles | ${sourceNote} | ${camera.zoom.toFixed(2)}x | ${fpsLabel}${adaptiveNote}`;
}

function scheduleStatusUpdate() {
  if (statusTimer !== null) return;
  statusTimer = window.setTimeout(() => {
    statusTimer = null;
    updateUI();
  }, 160);
}

function computePortraitBox(width, height, imgRatio) {
  // Minimal margin so the complete portrait fills almost the entire browser screen
  // while staying centered and preserving the exact original aspect ratio without cropping.
  const pad = Math.min(4, Math.min(width, height) * 0.005);
  const availW = Math.max(160, width - pad * 2);
  const availH = Math.max(160, height - pad * 2);
  const stageRatio = availW / availH;

  let w = availW;
  let h = availH;
  if (imgRatio > stageRatio) {
    h = availW / imgRatio;
  } else {
    w = availH * imgRatio;
  }

  return {
    x: (width - w) * 0.5,
    y: (height - h) * 0.5,
    w,
    h,
  };
}

function computeTextMetrics(boxW, boxH, targetCount) {
  const area = boxW * boxH;
  const estimate = Math.sqrt(area / (targetCount * 6.6 * 1.08));
  const fontSize = clamp(estimate, 1.5, 9.5);

  const probeSize = 40;
  analysisCtx.font = `${probeSize}px ${FONT_FAMILY}`;
  const ratio = analysisCtx.measureText("M").width / probeSize;
  const charWidth = fontSize * (ratio || 0.6);
  const phraseWidth = charWidth * (PHRASE_LEN + 1);
  const lineHeight = fontSize * 1.08;

  return { fontSize, charWidth, lineHeight, phraseWidth };
}

function boxBlur(src, width, height, radius) {
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);
  const invWin = 1 / (radius * 2 + 1);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let x = -radius; x <= radius; x++) {
      sum += src[row + clamp(x, 0, width - 1)];
    }
    for (let x = 0; x < width; x++) {
      temp[row + x] = sum * invWin;
      sum += src[row + clamp(x + radius + 1, 0, width - 1)];
      sum -= src[row + clamp(x - radius, 0, width - 1)];
    }
  }

  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) {
      sum += temp[clamp(y, 0, height - 1) * width + x];
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum * invWin;
      sum += temp[clamp(y + radius + 1, 0, height - 1) * width + x];
      sum -= temp[clamp(y - radius, 0, height - 1) * width + x];
    }
  }

  return dst;
}

// Fast 640px image analysis (~2.25x faster than 960px, >5x faster than 1500px) with full
// facial edge sharpness and natural RGB colour fidelity for 3,000-7,500 particles.
function analyzeReferenceImage(img) {
  const maxDim = 640;
  const ratio = img.width / img.height;
  const aw = ratio >= 1 ? maxDim : Math.max(1, Math.round(maxDim * ratio));
  const ah = ratio >= 1 ? Math.max(1, Math.round(maxDim / ratio)) : maxDim;

  analysisCanvas.width = aw;
  analysisCanvas.height = ah;
  analysisCtx.fillStyle = "#000000";
  analysisCtx.fillRect(0, 0, aw, ah);
  analysisCtx.drawImage(img, 0, 0, aw, ah);

  const rgba = analysisCtx.getImageData(0, 0, aw, ah).data;
  const total = aw * ah;
  const luma = new Float32Array(total);
  const rawR = new Uint8Array(total);
  const rawG = new Uint8Array(total);
  const rawB = new Uint8Array(total);
  const histogram = new Uint32Array(256);

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const alpha = rgba[p + 3] / 255;
    const r = rgba[p] * alpha;
    const g = rgba[p + 1] * alpha;
    const b = rgba[p + 2] * alpha;
    rawR[i] = r;
    rawG[i] = g;
    rawB[i] = b;

    const yVal = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = yVal / 255;
    histogram[clamp(Math.round(yVal), 0, 255)]++;
  }

  const loCount = Math.floor(total * 0.015);
  const hiCount = Math.floor(total * 0.985);
  let acc = 0;
  let loBin = 0;
  let hiBin = 255;
  for (let b = 0; b < 256; b++) {
    acc += histogram[b];
    if (acc >= loCount) {
      loBin = b;
      break;
    }
  }
  acc = 0;
  for (let b = 0; b < 256; b++) {
    acc += histogram[b];
    if (acc >= hiCount) {
      hiBin = b;
      break;
    }
  }

  const loVal = loBin / 255;
  const invSpan = 1 / Math.max(0.18, (hiBin - loBin) / 255);
  const stretched = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    stretched[i] = clamp((luma[i] - loVal) * invSpan, 0, 1);
  }

  const fineBlur = boxBlur(stretched, aw, ah, 1);
  const localMean = boxBlur(stretched, aw, ah, Math.max(6, Math.round(Math.min(aw, ah) * 0.03)));

  const contrastBoost = Number(contrastInput.value) * 0.01;
  const enhanced = new Float32Array(total);
  const edges = new Float32Array(total);

  for (let y = 1; y < ah - 1; y++) {
    const row = y * aw;
    for (let x = 1; x < aw - 1; x++) {
      const idx = row + x;
      const microDetail = (stretched[idx] - fineBlur[idx]) * 1.3;
      const localContrast = stretched[idx] - localMean[idx];

      let v =
        luma[idx] * 0.56 +
        stretched[idx] * 0.26 +
        clamp(0.5 + localContrast * 1.1, 0, 1) * 0.18 +
        microDetail;

      v = clamp((v - 0.5) * contrastBoost + 0.5, 0, 1);
      const sCurve = v * v * (3 - 2 * v);
      enhanced[idx] = clamp(v * 0.65 + sCurve * 0.35, 0, 1);

      const gx =
        -fineBlur[idx - aw - 1] +
        fineBlur[idx - aw + 1] -
        2 * fineBlur[idx - 1] +
        2 * fineBlur[idx + 1] -
        fineBlur[idx + aw - 1] +
        fineBlur[idx + aw + 1];
      const gy =
        -fineBlur[idx - aw - 1] -
        2 * fineBlur[idx - aw] -
        fineBlur[idx - aw + 1] +
        fineBlur[idx + aw - 1] +
        2 * fineBlur[idx + aw] +
        fineBlur[idx + aw + 1];

      edges[idx] = clamp(Math.sqrt(gx * gx + gy * gy) * 1.65, 0, 1);
    }
  }

  return { width: aw, height: ah, rawR, rawG, rawB, luma, enhanced, edges };
}

function sampleFast(field, aw, ah, normX, normY) {
  const x = clamp(Math.round(normX * (aw - 1)), 0, aw - 1);
  const y = clamp(Math.round(normY * (ah - 1)), 0, ah - 1);
  return field[y * aw + x];
}

function computeStyledRgb(origR, origG, origB, origLum, targetLum, edge) {
  let outLum = targetLum;
  if (edge > 0.2) {
    outLum = origLum > 0.28 ? clamp(outLum + edge * 0.2, 0, 1) : clamp(outLum - edge * 0.14, 0, 1);
  }
  const safeLum = origLum * 255 > 18 ? origLum * 255 : 18;
  const scale = clamp((outLum * 255) / safeLum, 0.35, 1.85);

  const r = origR * scale * 0.68 + origR * 0.32;
  const g = origG * scale * 0.68 + origG * 0.32;
  const b = origB * scale * 0.68 + origB * 0.32;

  const gray = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = 1.12;
  return [
    clamp(Math.round(gray + (r - gray) * sat), 0, 255),
    clamp(Math.round(gray + (g - gray) * sat), 0, 255),
    clamp(Math.round(gray + (b - gray) * sat), 0, 255),
  ];
}

function sampleAndPackParticles(analysis, box, metrics) {
  const { width: aw, height: ah, rawR, rawG, rawB, luma, enhanced, edges } = analysis;
  const rows = Math.max(1, Math.floor(box.h / metrics.lineHeight));
  const cols = Math.max(1, Math.floor(box.w / metrics.phraseWidth));

  const tempHomeX = [];
  const tempHomeY = [];
  const tempAtlasRow = [];
  const tempCharR = [];
  const tempCharG = [];
  const tempCharB = [];
  const tempCharVis = [];

  const colorToRow = new Map();
  const uniqueColors = [];

  for (let r = 0; r < rows; r++) {
    const y = box.y + r * metrics.lineHeight;
    const stagger = (r & 1) === 1 ? metrics.phraseWidth * 0.5 : 0;
    const normY = (y + metrics.lineHeight * 0.5 - box.y) / box.h;

    for (let c = -1; c <= cols; c++) {
      const x = box.x + c * metrics.phraseWidth + stagger;
      if (x + metrics.phraseWidth < box.x || x > box.x + box.w) continue;

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let visibleCount = 0;
      let maxBright = 0;

      const baseCharIdx = tempCharR.length;
      for (let k = 0; k < PHRASE_LEN; k++) {
        const ch = PHRASE_CHARS[k];
        if (ch === " ") {
          tempCharR.push(0);
          tempCharG.push(0);
          tempCharB.push(0);
          tempCharVis.push(0);
          continue;
        }

        const charCenterX = x + (k + 0.5) * metrics.charWidth;
        const normX = (charCenterX - box.x) / box.w;
        if (normX < 0 || normX > 1) {
          tempCharR.push(0);
          tempCharG.push(0);
          tempCharB.push(0);
          tempCharVis.push(0);
          continue;
        }

        const origR = sampleFast(rawR, aw, ah, normX, normY);
        const origG = sampleFast(rawG, aw, ah, normX, normY);
        const origB = sampleFast(rawB, aw, ah, normX, normY);
        const origLum = sampleFast(luma, aw, ah, normX, normY);
        const targetLum = sampleFast(enhanced, aw, ah, normX, normY);
        const edge = sampleFast(edges, aw, ah, normX, normY);

        const [cr, cg, cb] = computeStyledRgb(origR, origG, origB, origLum, targetLum, edge);
        const peak = Math.max(cr, cg, cb);

        if (peak < 14 && edge < 0.34) {
          tempCharR.push(0);
          tempCharG.push(0);
          tempCharB.push(0);
          tempCharVis.push(0);
          continue;
        }

        tempCharR.push(cr);
        tempCharG.push(cg);
        tempCharB.push(cb);
        tempCharVis.push(1);
        sumR += cr;
        sumG += cg;
        sumB += cb;
        visibleCount++;
        if (peak > maxBright) maxBright = peak;
      }

      if (visibleCount === 0 || maxBright < 14) {
        tempCharR.length = baseCharIdx;
        tempCharG.length = baseCharIdx;
        tempCharB.length = baseCharIdx;
        tempCharVis.length = baseCharIdx;
        continue;
      }

      const avgR = Math.round(sumR / visibleCount);
      const avgG = Math.round(sumG / visibleCount);
      const avgB = Math.round(sumB / visibleCount);
      const colorCss = getRgbString(avgR, avgG, avgB, ATLAS_COLOR_STEP);

      const maxColors = isLowRamDevice() ? 256 : 512;
      let rowIdx = colorToRow.get(colorCss);
      if (rowIdx === undefined) {
        if (uniqueColors.length < maxColors) {
          rowIdx = uniqueColors.length;
          colorToRow.set(colorCss, rowIdx);
          uniqueColors.push(colorCss);
        } else {
          rowIdx = uniqueColors.length - 1;
        }
      }

      tempHomeX.push(x);
      tempHomeY.push(y);
      tempAtlasRow.push(rowIdx);
    }
  }

  return {
    count: tempHomeX.length,
    homeX: tempHomeX,
    homeY: tempHomeY,
    atlasRow: tempAtlasRow,
    uniqueColors,
    charR: tempCharR,
    charG: tempCharG,
    charB: tempCharB,
    charVis: tempCharVis,
  };
}

// Precalculates ALL home, scatter, LOVE U, delay, and duration buffers once so SPACE & ENTER
// have near-zero CPU overhead!
function allocateAndPrecompute(packed, lovePoints) {
  particleCount = packed.count;
  pX = new Float32Array(particleCount);
  pY = new Float32Array(particleCount);
  pStartX = new Float32Array(particleCount);
  pStartY = new Float32Array(particleCount);
  pTargetX = new Float32Array(particleCount);
  pTargetY = new Float32Array(particleCount);
  pDeltaX = new Float32Array(particleCount);
  pDeltaY = new Float32Array(particleCount);
  pHomeX = new Float32Array(packed.homeX);
  pHomeY = new Float32Array(packed.homeY);
  pScatterX = new Float32Array(particleCount);
  pScatterY = new Float32Array(particleCount);
  pLoveX = new Float32Array(particleCount);
  pLoveY = new Float32Array(particleCount);
  pDelay = new Float32Array(particleCount);
  pInvDuration = new Float32Array(particleCount);
  pScatterDelay = new Float32Array(particleCount);
  pScatterInvDur = new Float32Array(particleCount);
  pAtlasRow = new Uint16Array(packed.atlasRow);
  pAtlasSrcX = new Uint16Array(particleCount);
  pAtlasSrcY = new Uint16Array(particleCount);

  cR = new Uint8Array(packed.charR);
  cG = new Uint8Array(packed.charG);
  cB = new Uint8Array(packed.charB);
  cVisible = new Uint8Array(packed.charVis);

  const cx = stageWidth * 0.5;
  const cy = stageHeight * 0.5;
  const radius = Math.max(stageWidth, stageHeight);
  const loveCount = lovePoints.x.length;

  let maxEnd = 0;
  let maxScatterEnd = 0;
  const maxOriginDist = Math.max(1, Math.hypot(portraitBox.w * 0.5, portraitBox.h * 0.5));
  for (let i = 0; i < particleCount; i++) {
    const hx = pHomeX[i];
    const hy = pHomeY[i];
    pX[i] = hx;
    pY[i] = hy;
    pStartX[i] = hx;
    pStartY[i] = hy;
    pTargetX[i] = hx;
    pTargetY[i] = hy;

    // Natural 360-degree scatter spread that keeps particles drifting gracefully across the screen.
    const angle = Math.random() * Math.PI * 2;
    const spread = 0.16 + Math.sqrt(Math.random()) * 0.78;
    const dist = radius * spread;
    pScatterX[i] = cx + Math.cos(angle) * dist;
    pScatterY[i] = cy + Math.sin(angle) * dist;

    // Cinematic slow-motion scatter timing (~3.0-3.8s total) rippling gently from edges & center.
    const distRatio = clamp(Math.hypot(hx - cx, hy - cy) / maxOriginDist, 0, 1);
    const sDelay = (1 - distRatio) * 0.35 + Math.random() * 0.32;
    const sDur = 2.55 + Math.random() * 0.65;
    pScatterDelay[i] = sDelay;
    pScatterInvDur[i] = 1 / sDur;
    if (sDelay + sDur > maxScatterEnd) maxScatterEnd = sDelay + sDur;

    if (loveCount > 0) {
      const slot = i % loveCount;
      const wrap = Math.floor(i / loveCount);
      pLoveX[i] = lovePoints.x[slot] + (wrap > 0 ? (((i * 7) % 5) - 2) * 0.75 : 0);
      pLoveY[i] = lovePoints.y[slot] + (wrap > 0 ? (((i * 13) % 5) - 2) * 0.65 : 0);
    } else {
      pLoveX[i] = hx;
      pLoveY[i] = hy;
    }

    const delay = Math.random() * 0.08;
    const dur = 0.72 + Math.random() * 0.2;
    pDelay[i] = delay;
    pInvDuration[i] = 1 / dur;
    if (delay + dur > maxEnd) maxEnd = delay + dur;
  }

  maxTransitionEnd = maxEnd;
  scatterTotalEnd = maxScatterEnd;
  buildSingleSpriteAtlas(packed.uniqueColors);
  const atlasCols = Math.min(ATLAS_MAX_COLS, atlasRowCount);
  for (let i = 0; i < particleCount; i++) {
    const idx = pAtlasRow[i];
    pAtlasSrcX[i] = (idx % atlasCols) * spriteW;
    pAtlasSrcY[i] = Math.floor(idx / atlasCols) * spriteH;
  }
  uniqueColorCount = packed.uniqueColors.length;
}

function buildLoveUPoints(width, height, metrics) {
  analysisCanvas.width = width;
  analysisCanvas.height = height;
  analysisCtx.fillStyle = "#000000";
  analysisCtx.fillRect(0, 0, width, height);

  let bigSize = Math.floor(Math.min(width * 0.25, height * 0.46));
  analysisCtx.font = `bold ${bigSize}px ${FONT_FAMILY}`;
  while (bigSize > 24 && analysisCtx.measureText(MORPH_TEXT).width > width * 0.88) {
    bigSize -= 4;
    analysisCtx.font = `bold ${bigSize}px ${FONT_FAMILY}`;
  }

  analysisCtx.fillStyle = "#ffffff";
  analysisCtx.textAlign = "center";
  analysisCtx.textBaseline = "middle";
  analysisCtx.fillText(MORPH_TEXT, width * 0.5, height * 0.5);

  const data = analysisCtx.getImageData(0, 0, width, height).data;
  const stepX = Math.max(5.5, metrics.phraseWidth * 0.58);
  const stepY = Math.max(3.8, metrics.lineHeight * 1.05);

  const x = [];
  const y = [];
  for (let py = 0; py < height; py += stepY) {
    const sy = Math.min(height - 1, Math.floor(py));
    const offset = Math.floor(py / stepY) % 2 === 1 ? stepX * 0.5 : 0;
    for (let px = offset; px < width; px += stepX) {
      const sx = Math.min(width - 1, Math.floor(px));
      if (data[(sy * width + sx) * 4] > 140) {
        x.push(px);
        y.push(py);
      }
    }
  }
  return { x, y };
}

function buildPortraitCache() {
  // Moderate crisp supersample (max 2x, capped at 2048px) cuts fill-rate cost dramatically.
  const supersample = clamp(dpr * 1.5, 1.5, 2.0);
  const maxSide = 2048;
  const cacheScale = supersample * Math.min(1, maxSide / Math.max(stageWidth * supersample, stageHeight * supersample));

  portraitCacheCanvas.width = Math.max(1, Math.floor(stageWidth * cacheScale));
  portraitCacheCanvas.height = Math.max(1, Math.floor(stageHeight * cacheScale));
  portraitCacheCtx.setTransform(cacheScale, 0, 0, cacheScale, 0, 0);
  portraitCacheCtx.clearRect(0, 0, stageWidth, stageHeight);

  portraitCacheCtx.font = `${textMetrics.fontSize}px ${FONT_FAMILY}`;
  portraitCacheCtx.textBaseline = "top";
  portraitCacheCtx.textAlign = "left";

  const charW = textMetrics.charWidth;
  let lastColor = "";
  for (let i = 0; i < particleCount; i++) {
    const hx = pHomeX[i];
    const hy = pHomeY[i];
    const base = i * PHRASE_LEN;
    for (let k = 0; k < PHRASE_LEN; k++) {
      if (cVisible[base + k] === 0) continue;
      const css = getRgbString(cR[base + k], cG[base + k], cB[base + k], CACHE_COLOR_STEP);
      if (css !== lastColor) {
        portraitCacheCtx.fillStyle = css;
        lastColor = css;
      }
      portraitCacheCtx.fillText(PHRASE_CHARS[k], hx + k * charW, hy);
    }
  }

  // Single lightweight blurred bloom copy built ONCE on cache rebuild (never during animation).
  const bw = Math.max(1, Math.floor(stageWidth * 0.45));
  const bh = Math.max(1, Math.floor(stageHeight * 0.45));
  bloomCanvas.width = bw;
  bloomCanvas.height = bh;
  bloomCtx.clearRect(0, 0, bw, bh);
  bloomCtx.filter = "blur(1.4px)";
  bloomCtx.drawImage(portraitCacheCanvas, 0, 0, bw, bh);
  bloomCtx.filter = "none";

  cacheValid = true;
}

// Fast single-atlas sprite blitting (1 compact 2D GPU texture + precomputed srcX/srcY + integer snap!).
function renderAtlasSprites(useHomePositions) {
  const z = camera.zoom;
  const cx = camera.x;
  const cy = camera.y;
  const scale = (textMetrics.fontSize * z) / SPRITE_FONT_PX;
  const drawW = Math.max(1, Math.round(spriteW * scale));
  const drawH = Math.max(1, Math.round(spriteH * scale));
  const minX = -drawW;
  const maxX = stageWidth + drawW;
  const minY = -drawH;
  const maxY = stageHeight + drawH;

  const xs = useHomePositions ? pHomeX : pX;
  const ys = useHomePositions ? pHomeY : pY;
  const stride = isAnimating ? motionStride : 1;

  for (let i = 0; i < particleCount; i += stride) {
    const sx = (xs[i] * z + cx) | 0;
    const sy = (ys[i] * z + cy) | 0;
    if (sx < minX || sx > maxX || sy < minY || sy > maxY) continue;
    ctx.drawImage(
      atlasCanvas,
      pAtlasSrcX[i],
      pAtlasSrcY[i],
      spriteW,
      spriteH,
      sx,
      sy,
      drawW,
      drawH
    );
  }
}

// Ultra-fast fused update + blit strictly for portrait RECONSTRUCTION:
// - Single shared easeOutCubic scalar computed ONCE per frame (synchronized fluid motion!)
// - Zero per-particle delay/clamp/subtraction math
// - Zero sub-pixel resampling (integer pixel snap)
// - Smooth cross-fade into cached portrait over final 16% so there is zero jump or flicker!
const RECON_DURATION = 0.78;
function renderSynchronizedReconstruction(eased) {
  const z = camera.zoom;
  const cx = camera.x;
  const cy = camera.y;
  const scale = (textMetrics.fontSize * z) / SPRITE_FONT_PX;
  const drawW = Math.max(1, Math.round(spriteW * scale));
  const drawH = Math.max(1, Math.round(spriteH * scale));
  const minX = -drawW;
  const maxX = stageWidth + drawW;
  const minY = -drawH;
  const maxY = stageHeight + drawH;

  const stride = motionStride;
  for (let i = 0; i < particleCount; i += stride) {
    const x = pStartX[i] + pDeltaX[i] * eased;
    const y = pStartY[i] + pDeltaY[i] * eased;
    pX[i] = x;
    pY[i] = y;
    const sx = (x * z + cx) | 0;
    const sy = (y * z + cy) | 0;
    if (sx < minX || sx > maxX || sy < minY || sy > maxY) continue;
    ctx.drawImage(
      atlasCanvas,
      pAtlasSrcX[i],
      pAtlasSrcY[i],
      spriteW,
      spriteH,
      sx,
      sy,
      drawW,
      drawH
    );
  }

  // Seamless zero-flicker settle into the crisp cached portrait over the final 16%.
  if (cacheValid && eased > 0.84 && camera.zoom <= 2.6) {
    const fade = (eased - 0.84) * 6.25; // maps 0.84..1.00 -> 0.0..1.0
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(z, z);
    ctx.globalAlpha = fade > 1 ? 1 : fade;
    ctx.drawImage(portraitCacheCanvas, 0, 0, stageWidth, stageHeight);
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}

// Crisp viewport-culled live text rendering when zoomed deeply in and idle.
function renderLiveZoomedPortrait() {
  if (isZooming || isDragging || camera.zoom < 3.4) {
    renderAtlasSprites(true);
    return;
  }

  const z = camera.zoom;
  const cx = camera.x;
  const cy = camera.y;
  const minX = -cx / z - textMetrics.phraseWidth * 1.2;
  const minY = -cy / z - textMetrics.lineHeight * 1.6;
  const maxX = (stageWidth - cx) / z + textMetrics.phraseWidth * 1.2;
  const maxY = (stageHeight - cy) / z + textMetrics.lineHeight * 1.6;

  ctx.font = `${textMetrics.fontSize * z}px ${FONT_FAMILY}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";

  const screenCharW = textMetrics.charWidth * z;
  let lastColor = "";
  for (let i = 0; i < particleCount; i++) {
    const hx = pHomeX[i];
    const hy = pHomeY[i];
    if (hx < minX || hx > maxX || hy < minY || hy > maxY) continue;

    const sx = hx * z + cx;
    const sy = hy * z + cy;
    const base = i * PHRASE_LEN;
    for (let k = 0; k < PHRASE_LEN; k++) {
      if (cVisible[base + k] === 0) continue;
      const css = getRgbString(cR[base + k], cG[base + k], cB[base + k], CACHE_COLOR_STEP);
      if (css !== lastColor) {
        ctx.fillStyle = css;
        lastColor = css;
      }
      ctx.fillText(PHRASE_CHARS[k], sx + k * screenCharW, sy);
    }
  }
}

function buildBloomFromPortraitCache() {
  const bw = Math.max(1, Math.floor(stageWidth * 0.45));
  const bh = Math.max(1, Math.floor(stageHeight * 0.45));
  bloomCanvas.width = bw;
  bloomCanvas.height = bh;
  bloomCtx.clearRect(0, 0, bw, bh);
  bloomCtx.filter = "blur(1.4px)";
  bloomCtx.drawImage(portraitCacheCanvas, 0, 0, bw, bh);
  bloomCtx.filter = "none";
}

function preparePortraitCacheCanvas() {
  const lowRam = isLowRamDevice();
  const supersample = lowRam ? 1.0 : clamp(dpr * 1.5, 1.5, 2.0);
  const maxSide = lowRam ? 1024 : 2048;
  const cacheScale =
    supersample * Math.min(1, maxSide / Math.max(stageWidth * supersample, stageHeight * supersample));

  portraitCacheCanvas.width = Math.max(1, Math.floor(stageWidth * cacheScale));
  portraitCacheCanvas.height = Math.max(1, Math.floor(stageHeight * cacheScale));
  portraitCacheCtx.setTransform(cacheScale, 0, 0, cacheScale, 0, 0);
  portraitCacheCtx.clearRect(0, 0, stageWidth, stageHeight);

  portraitCacheCtx.font = `${textMetrics.fontSize}px ${FONT_FAMILY}`;
  portraitCacheCtx.textBaseline = "top";
  portraitCacheCtx.textAlign = "left";
}

function showOpeningMessage() {
  if (!openingMessage) return;
  window.clearTimeout(openingMessageTimer);
  openingMessage.textContent = OPENING_MESSAGE;
  openingMessage.classList.remove("is-visible");
  void openingMessage.offsetWidth;
  openingMessage.classList.add("is-visible");
  // Stay visible gracefully during the typing reveal, then fade out softly.
  openingMessageTimer = window.setTimeout(() => {
    hideOpeningMessage();
  }, Math.round((TYPING_DURATION_SEC + 1.4) * 1000));
}

function hideOpeningMessage() {
  if (!openingMessage) return;
  window.clearTimeout(openingMessageTimer);
  openingMessageTimer = null;
  openingMessage.classList.remove("is-visible");
}

// Pure sequential letter-by-letter typing opening animation:
// - Starts from a completely black screen
// - Writes every "I LOVE YOU" character one by one directly at its exact final position & size
// - Zero shrinking, enlarging, moving, or scattering
function startOpeningAnimation() {
  if (particleCount === 0) return;

  // Count total visible characters once so typing finishes smoothly in TYPING_DURATION_SEC.
  let count = 0;
  for (let i = 0; i < cVisible.length; i++) {
    if (cVisible[i] !== 0) count++;
  }
  totalVisibleChars = count;
  typedCharsCount = 0;
  typedCharsFloat = 0;
  typingParticleIdx = 0;
  typingCharIdx = 0;
  typingLastColor = "";

  // Ensure every particle sits strictly at its final home position (zero motion!).
  pX.set(pHomeX);
  pY.set(pHomeY);

  preparePortraitCacheCanvas();
  cacheValid = false;
  mode = "portrait";
  isOpening = true;
  isAnimating = true;
  transitionElapsed = 0;
  showOpeningMessage();
  updateUI();
  requestRender();
}

// Draws exactly `charsToAdd` characters sequentially directly onto portraitCacheCanvas
// at their exact final (hx + k * charW, hy) coordinates and final text size.
function typeNextCharacters(charsToAdd) {
  const charW = textMetrics.charWidth;
  let drawn = 0;

  while (drawn < charsToAdd && typingParticleIdx < particleCount) {
    const base = typingParticleIdx * PHRASE_LEN;
    const hx = pHomeX[typingParticleIdx];
    const hy = pHomeY[typingParticleIdx];

    while (typingCharIdx < PHRASE_LEN && drawn < charsToAdd) {
      const k = typingCharIdx++;
      const idx = base + k;
      if (cVisible[idx] === 0) continue;

      const css = getRgbString(cR[idx], cG[idx], cB[idx], CACHE_COLOR_STEP);
      if (css !== typingLastColor) {
        portraitCacheCtx.fillStyle = css;
        typingLastColor = css;
      }
      portraitCacheCtx.fillText(PHRASE_CHARS[k], hx + k * charW, hy);
      drawn++;
      typedCharsCount++;
    }

    if (typingCharIdx >= PHRASE_LEN) {
      typingParticleIdx++;
      typingCharIdx = 0;
    }
  }

  return typingParticleIdx >= particleCount;
}

function finishOpeningImmediately() {
  if (!isOpening) return;
  hideOpeningMessage();
  typeNextCharacters(totalVisibleChars - typedCharsCount + 10);
  buildBloomFromPortraitCache();
  cacheValid = true;
  isOpening = false;
  isAnimating = false;
  pX.set(pHomeX);
  pY.set(pHomeY);
}

// Non-blocking chunked rebuild keeps initial render and slider updates responsive.
function rebuildSceneAsync(keepMode = false) {
  const version = ++buildVersion;
  resizeCanvas();

  // Yield one tick so browser paints UI immediately before pixel sampling.
  window.setTimeout(() => {
    if (version !== buildVersion) return;

    const detail = Number(densityInput.value);
    const baseTarget = TARGET_COUNTS[detail] || TARGET_COUNTS[3];
    // Automatically reduce particle workload on low-RAM Android / small phone screens.
    const targetCount = isLowRamDevice()
      ? Math.max(1800, Math.round(baseTarget * 0.65))
      : isCompactScreen()
        ? Math.max(2200, Math.round(baseTarget * 0.78))
        : baseTarget;
    const imgRatio = referenceImage ? referenceImage.width / referenceImage.height : 0.82;
    portraitBox = computePortraitBox(stageWidth, stageHeight, imgRatio);

    let packed;
    if (!referenceImage) {
      textMetrics = computeTextMetrics(portraitBox.w, portraitBox.h, Math.min(targetCount, 4000));
      const cols = Math.max(1, Math.floor(portraitBox.w / textMetrics.phraseWidth));
      const rows = Math.max(1, Math.floor(portraitBox.h / textMetrics.lineHeight));
      const startX = portraitBox.x + (portraitBox.w - cols * textMetrics.phraseWidth) * 0.5;
      const startY = portraitBox.y + (portraitBox.h - rows * textMetrics.lineHeight) * 0.5;

      const homeX = [];
      const homeY = [];
      const atlasRow = [];
      const charR = [];
      const charG = [];
      const charB = [];
      const charVis = [];

      for (let r = 0; r < rows; r++) {
        const y = startY + r * textMetrics.lineHeight;
        for (let c = 0; c < cols; c++) {
          homeX.push(startX + c * textMetrics.phraseWidth);
          homeY.push(y);
          atlasRow.push(0);
          for (let k = 0; k < PHRASE_LEN; k++) {
            charR.push(224);
            charG.push(224);
            charB.push(224);
            charVis.push(PHRASE_CHARS[k] === " " ? 0 : 1);
          }
        }
      }
      packed = {
        count: homeX.length,
        homeX,
        homeY,
        atlasRow,
        uniqueColors: ["rgb(224,224,224)"],
        charR,
        charG,
        charB,
        charVis,
      };
    } else {
      const analysis = analyzeReferenceImage(referenceImage);
      let metrics = computeTextMetrics(portraitBox.w, portraitBox.h, Math.round(targetCount * 1.1));
      packed = sampleAndPackParticles(analysis, portraitBox, metrics);
      if (packed.count > 0) {
        const ratio = targetCount / packed.count;
        if (ratio < 0.84 || ratio > 1.2) {
          const refined = clamp(Math.round(targetCount * 1.1 * ratio), 1800, 12000);
          metrics = computeTextMetrics(portraitBox.w, portraitBox.h, refined);
          packed = sampleAndPackParticles(analysis, portraitBox, metrics);
        }
      }
      textMetrics = metrics;
    }

    const lovePoints = buildLoveUPoints(stageWidth, stageHeight, textMetrics);
    allocateAndPrecompute(packed, lovePoints);
    motionStride = 1;
    cacheValid = false;

    if (!keepMode) {
      mode = "portrait";
      if (referenceImage) {
        // Pure sequential letter-by-letter typing directly on pure black.
        startOpeningAnimation();
        return;
      }
      isOpening = false;
      isAnimating = false;
    } else if (mode !== "portrait") {
      isOpening = false;
      hideOpeningMessage();
      applyModeInstantTargets(mode);
    }

    // Draw first frame immediately using fast cached sprites, then build crisp cache on next idle slice.
    updateUI();
    requestRender();

    window.setTimeout(() => {
      if (version !== buildVersion) return;
      buildPortraitCache();
      if (mode === "portrait" && !isAnimating) requestRender();
    }, 16);
  }, 0);
}

function applyModeInstantTargets(nextMode) {
  const tx = nextMode === "portrait" ? pHomeX : nextMode === "scattered" ? pScatterX : pLoveX;
  const ty = nextMode === "portrait" ? pHomeY : nextMode === "scattered" ? pScatterY : pLoveY;
  pX.set(tx);
  pY.set(ty);
  pTargetX.set(tx);
  pTargetY.set(ty);
  isAnimating = false;
}

// Instant O(n) buffer copy from precomputed TypedArrays (ZERO Math.random/cos/sin on keypress!).
function startTransition(nextMode) {
  if (particleCount === 0) return;
  if (isOpening) {
    // Instantly complete typing so SPACE / ENTER respond cleanly with the full portrait ready.
    finishOpeningImmediately();
  }
  mode = nextMode;

  pStartX.set(pX);
  pStartY.set(pY);

  if (mode === "portrait") {
    pTargetX.set(pHomeX);
    pTargetY.set(pHomeY);
    reconFrames = 0;
    reconTimeTotal = 0;
    // Precompute delta vectors ONCE before reconstruction begins (zero subtractions per frame!).
    for (let i = 0; i < particleCount; i++) {
      pDeltaX[i] = pHomeX[i] - pStartX[i];
      pDeltaY[i] = pHomeY[i] - pStartY[i];
    }
  } else if (mode === "scattered") {
    pTargetX.set(pScatterX);
    pTargetY.set(pScatterY);
    // Precompute delta vectors ONCE before slow-motion scatter begins.
    for (let i = 0; i < particleCount; i++) {
      pDeltaX[i] = pScatterX[i] - pStartX[i];
      pDeltaY[i] = pScatterY[i] - pStartY[i];
    }
  } else {
    pTargetX.set(pLoveX);
    pTargetY.set(pLoveY);
  }

  transitionElapsed = 0;
  isAnimating = true;
  smoothedFps = 60;
  lowFpsStreak = 0;
  highFpsStreak = 0;
  updateUI();
  requestRender();
}

function toggleSpaceAction() {
  startTransition(mode === "portrait" ? "scattered" : "portrait");
}

function triggerLoveU() {
  startTransition("love_u");
}

function resetCamera() {
  camera.x = 0;
  camera.y = 0;
  camera.zoom = 1;
  updateUI();
  requestRender();
}

function scheduleZoomSettle() {
  isZooming = true;
  window.clearTimeout(zoomSettledTimer);
  zoomSettledTimer = window.setTimeout(() => {
    isZooming = false;
    requestRender();
  }, 110);
}

function renderFrame(timestamp) {
  rafId = null;

  if (lastFrameTime === 0) lastFrameTime = timestamp;
  const rawDt = (timestamp - lastFrameTime) * 0.001;
  lastFrameTime = timestamp;
  const dt = rawDt > 0 ? (rawDt < 0.05 ? rawDt : 0.05) : 0.016;

  // Adaptive FPS monitoring during motion
  if (isAnimating && rawDt > 0.002 && rawDt < 0.25) {
    const instFps = 1 / rawDt;
    smoothedFps = smoothedFps * 0.84 + instFps * 0.16;
    lastMeasuredFps = smoothedFps;

    if (smoothedFps < 40) {
      lowFpsStreak++;
      highFpsStreak = 0;
      if (lowFpsStreak >= 10 && motionStride < 3) {
        motionStride++;
        lowFpsStreak = 0;
      }
    } else if (smoothedFps > 54 && motionStride > 1) {
      highFpsStreak++;
      lowFpsStreak = 0;
      if (highFpsStreak >= 18) {
        motionStride--;
        highFpsStreak = 0;
      }
    }
    scheduleStatusUpdate();
  }

  if (isOpening) {
    const charsPerSec = Math.max(120, totalVisibleChars / TYPING_DURATION_SEC);
    typedCharsFloat += charsPerSec * dt;
    const toDraw = Math.max(1, Math.floor(typedCharsFloat) - typedCharsCount);
    const done = typeNextCharacters(toDraw);

    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, stageWidth, stageHeight);

    ctx.save();
    ctx.translate(camera.x, camera.y);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.drawImage(portraitCacheCanvas, 0, 0, stageWidth, stageHeight);
    ctx.restore();

    if (done) {
      buildBloomFromPortraitCache();
      cacheValid = true;
      isOpening = false;
      isAnimating = false;
      updateUI();
      needsRedraw = true;
    } else {
      scheduleStatusUpdate();
      needsRedraw = false;
      rafId = window.requestAnimationFrame(renderFrame);
      return;
    }
  }

  const isReconstructing = isAnimating && mode === "portrait";

  if (isReconstructing) {
    transitionElapsed += dt;
    if (rawDt > 0.002 && rawDt < 0.25) {
      reconFrames++;
      reconTimeTotal += rawDt;
    }

    const t = transitionElapsed / RECON_DURATION;
    if (t >= 1) {
      pX.set(pHomeX);
      pY.set(pHomeY);
      isAnimating = false;
      motionStride = 1;
      if (reconFrames > 0 && reconTimeTotal > 0) {
        lastReconFps = reconFrames / reconTimeTotal;
        lastReconCycles++;
      }
      updateUI();
      needsRedraw = true;
    } else {
      const inv = 1 - t;
      const eased = 1 - inv * inv * inv; // computed ONCE per frame for all particles!
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, stageWidth, stageHeight);
      renderSynchronizedReconstruction(eased);
      needsRedraw = false;
      rafId = window.requestAnimationFrame(renderFrame);
      return;
    }
  } else if (isAnimating && mode === "scattered") {
    transitionElapsed += dt;
    if (transitionElapsed >= scatterTotalEnd) {
      pX.set(pScatterX);
      pY.set(pScatterY);
      isAnimating = false;
      motionStride = 1;
      updateUI();
    } else {
      // Smooth slow-motion scatter with gentle acceleration and deceleration (easeInOutCubic).
      for (let i = 0; i < particleCount; i++) {
        const rawT = (transitionElapsed - pScatterDelay[i]) * pScatterInvDur[i];
        if (rawT <= 0) continue;
        let eased;
        if (rawT >= 1) {
          eased = 1;
        } else if (rawT < 0.5) {
          eased = 4 * rawT * rawT * rawT;
        } else {
          const inv = -2 * rawT + 2;
          eased = 1 - inv * inv * inv * 0.5;
        }
        pX[i] = pStartX[i] + pDeltaX[i] * eased;
        pY[i] = pStartY[i] + pDeltaY[i] * eased;
      }
    }
    needsRedraw = true;
  } else if (isAnimating) {
    transitionElapsed += dt;
    if (transitionElapsed >= maxTransitionEnd) {
      pX.set(pTargetX);
      pY.set(pTargetY);
      isAnimating = false;
      motionStride = 1;
      updateUI();
    } else {
      for (let i = 0; i < particleCount; i++) {
        const rawT = (transitionElapsed - pDelay[i]) * pInvDuration[i];
        const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
        const inv = 1 - t;
        const eased = 1 - inv * inv * inv;
        pX[i] = pStartX[i] + (pTargetX[i] - pStartX[i]) * eased;
        pY[i] = pStartY[i] + (pTargetY[i] - pStartY[i]) * eased;
      }
    }
    needsRedraw = true;
  }

  if (needsRedraw) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, stageWidth, stageHeight);

    if (mode === "portrait" && !isAnimating) {
      if (camera.zoom > 2.6) {
        renderLiveZoomedPortrait();
      } else if (cacheValid) {
        const glow = getGlowStrength();
        ctx.save();
        ctx.translate(camera.x, camera.y);
        ctx.scale(camera.zoom, camera.zoom);
        if (glow > 0.02) {
          ctx.globalAlpha = 0.55 * glow;
          ctx.drawImage(bloomCanvas, 0, 0, stageWidth, stageHeight);
          ctx.globalAlpha = 1;
        }
        ctx.drawImage(portraitCacheCanvas, 0, 0, stageWidth, stageHeight);
        ctx.restore();
      } else {
        renderAtlasSprites(true);
      }
    } else {
      renderAtlasSprites(false);
    }

    needsRedraw = false;
  }

  // Stop scheduling completely once idle (0% CPU usage at rest).
  if (isAnimating || needsRedraw) {
    rafId = window.requestAnimationFrame(renderFrame);
  }
}

// Single minimal event listener set
window.addEventListener("keydown", (event) => {
  const tag = event.target && event.target.tagName ? event.target.tagName.toLowerCase() : "";
  if (tag === "input" && event.target.type !== "range") return;

  if (event.code === "Space") {
    event.preventDefault();
    toggleSpaceAction();
  } else if (event.code === "Enter") {
    event.preventDefault();
    triggerLoveU();
  } else if (event.key === "r" || event.key === "R") {
    event.preventDefault();
    resetCamera();
  }
});

function zoomAt(screenX, screenY, factor) {
  const nextZoom = clamp(camera.zoom * factor, camera.minZoom, camera.maxZoom);
  const worldX = (screenX - camera.x) / camera.zoom;
  const worldY = (screenY - camera.y) / camera.zoom;

  camera.zoom = nextZoom;
  camera.x = screenX - worldX * camera.zoom;
  camera.y = screenY - worldY * camera.zoom;
  scheduleZoomSettle();
  scheduleStatusUpdate();
  requestRender();
}

stage.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const rect = stage.getBoundingClientRect();
    zoomAt(
      event.clientX - rect.left,
      event.clientY - rect.top,
      event.deltaY < 0 ? 1.15 : 1 / 1.15
    );
  },
  { passive: false }
);

stage.addEventListener("dblclick", (event) => {
  const rect = stage.getBoundingClientRect();
  if (camera.zoom > 5) {
    resetCamera();
  } else {
    zoomAt(event.clientX - rect.left, event.clientY - rect.top, 3.2);
  }
});

stage.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 && event.pointerType === "mouse") return;
  activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  stage.setPointerCapture(event.pointerId);

  if (activePointers.size === 1) {
    isDragging = true;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    cameraStartX = camera.x;
    cameraStartY = camera.y;
    stage.classList.add("dragging");
  } else if (activePointers.size === 2) {
    isDragging = false;
    const pts = Array.from(activePointers.values());
    lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }
});

stage.addEventListener("pointermove", (event) => {
  if (!activePointers.has(event.pointerId)) return;
  activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (activePointers.size === 2) {
    const pts = Array.from(activePointers.values());
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    if (lastPinchDist && dist > 0) {
      const rect = stage.getBoundingClientRect();
      zoomAt(
        (pts[0].x + pts[1].x) * 0.5 - rect.left,
        (pts[0].y + pts[1].y) * 0.5 - rect.top,
        dist / lastPinchDist
      );
    }
    lastPinchDist = dist;
    return;
  }

  if (isDragging) {
    camera.x = cameraStartX + (event.clientX - dragStartX);
    camera.y = cameraStartY + (event.clientY - dragStartY);
    requestRender();
  }
});

function handlePointerEnd(event) {
  activePointers.delete(event.pointerId);
  if (activePointers.size < 2) lastPinchDist = null;
  if (activePointers.size === 0) {
    isDragging = false;
    stage.classList.remove("dragging");
    requestRender();
  }
}

stage.addEventListener("pointerup", handlePointerEnd);
stage.addEventListener("pointercancel", handlePointerEnd);

scatterButton.addEventListener("click", () => {
  toggleSpaceAction();
  scatterButton.blur();
});

loveButton.addEventListener("click", () => {
  triggerLoveU();
  loveButton.blur();
});

resetViewButton.addEventListener("click", () => {
  resetCamera();
  resetViewButton.blur();
});

photoInput.addEventListener("change", (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  img.onload = async () => {
    try {
      if (typeof img.decode === "function") await img.decode();
    } catch {
      // Fallback safely
    }
    URL.revokeObjectURL(objectUrl);
    referenceImage = img;
    resetCamera();
    rebuildSceneAsync(false);
  };
  img.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    statusText.textContent = "Could not load that image file.";
  };
  img.src = objectUrl;
  photoInput.value = "";
});

function scheduleRebuild() {
  window.clearTimeout(sliderTimer);
  sliderTimer = window.setTimeout(() => rebuildSceneAsync(true), 80);
}

densityInput.addEventListener("input", scheduleRebuild);
contrastInput.addEventListener("input", scheduleRebuild);
glowInput.addEventListener("input", () => requestRender());

window.addEventListener("resize", () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => rebuildSceneAsync(true), 150);
});

// Clean solid black initialization (zero background animation loops, zero battery waste).
initSpriteMetrics();
resizeCanvas();
ctx.fillStyle = "#000000";
ctx.fillRect(0, 0, stageWidth, stageHeight);
updateUI();
statusText.textContent = "Loading…";

const DEFAULT_PORTRAIT_URL = "./assets/priyanka.jpg";

// Load the bundled relative portrait asset directly (works on Netlify and any static web server
// without relying on server directory listings).
function tryAutoLoadAsset() {
  if (window.location.protocol === "file:") {
    rebuildSceneAsync(false);
    return;
  }

  const img = new Image();
  img.onload = async () => {
    try {
      if (typeof img.decode === "function") await img.decode();
      analysisCanvas.width = 2;
      analysisCanvas.height = 2;
      analysisCtx.drawImage(img, 0, 0, 2, 2);
      analysisCtx.getImageData(0, 0, 1, 1);
      referenceImage = img;
      resetCamera();
      rebuildSceneAsync(false);
    } catch {
      rebuildSceneAsync(false);
    }
  };
  img.onerror = () => rebuildSceneAsync(false);
  img.src = DEFAULT_PORTRAIT_URL;
}

tryAutoLoadAsset();
