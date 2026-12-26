// Turns a clean rendering into something like a phone photo: the bag lies on a table, the camera is
// tilted, the light is uneven, focus is imperfect and the file is compressed.
// Four levels: 0 scan, 1 careful photo, 2 ordinary photo, 3 poor photo.

import { createCanvas, ImageData } from '@napi-rs/canvas';

export const LEVELS = [
  { name: 'scan', tilt: 0, skew: 0, blur: [0, 0], light: 0, shadow: 0, noise: 0, fade: 0, side: 1500, quality: 90, margin: 0 },
  { name: 'careful photo', tilt: 2.5, skew: 0.02, blur: [0.4, 0.8], light: 0.12, shadow: 0.0, noise: 3, fade: 0.05, side: 1400, quality: 78, margin: 0.08 },
  { name: 'ordinary photo', tilt: 6, skew: 0.05, blur: [0.8, 1.4], light: 0.25, shadow: 0.22, noise: 6, fade: 0.12, side: 1200, quality: 60, margin: 0.12 },
  { name: 'poor photo', tilt: 11, skew: 0.085, blur: [1.3, 2.0], light: 0.38, shadow: 0.38, noise: 10, fade: 0.22, side: 1000, quality: 40, margin: 0.16 },
];

const TABLES = [[196, 164, 124], [92, 74, 60], [214, 214, 210], [58, 62, 70], [236, 230, 218], [150, 158, 150]];

/** Homography that maps the four `from` points onto the four `to` points. */
function homography(from, to) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i]; const [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const k = A[r][c] / A[c][c];
      for (let j = c; j < 9; j++) A[r][j] -= k * A[c][j];
    }
  }
  const h = A.map((row, i) => row[8] / row[i]);
  return [...h, 1];
}

export function photograph(bagCanvas, r, levelIndex, { zoom = 1, table: tableColour = null, lift = 0 } = {}) {
  const L = LEVELS[levelIndex];
  const bw = bagCanvas.width; const bh = bagCanvas.height;
  const src = bagCanvas.getContext('2d').getImageData(0, 0, bw, bh).data;
  if (levelIndex === 0) return encode(resizeTo(src, bw, bh, L.side), L.quality);

  const mx = Math.round(bw * L.margin); const my = Math.round(bh * L.margin);
  const W = bw + 2 * mx; const H = bh + 2 * my;
  const angle = (r.range(-L.tilt, L.tilt) * Math.PI) / 180;
  const cx = W / 2; const cy = H / 2;
  const corners = [[-bw / 2, -bh / 2], [bw / 2, -bh / 2], [bw / 2, bh / 2], [-bw / 2, bh / 2]].map(([x, y]) => {
    const jx = r.range(-L.skew, L.skew) * bw; const jy = r.range(-L.skew, L.skew) * bh;
    return [cx + x * Math.cos(angle) - y * Math.sin(angle) + jx, cy + x * Math.sin(angle) + y * Math.cos(angle) + jy];
  });
  const h = homography(corners, [[0, 0], [bw, 0], [bw, bh], [0, bh]]); // photo -> bag
  const picked = r.pick(TABLES);
  const table = tableColour || picked;
  const out = new Float32Array(W * H * 3);
  const grain = r.range(4, 14);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = h[6] * x + h[7] * y + 1;
      const sx = (h[0] * x + h[1] * y + h[2]) / d;
      const sy = (h[3] * x + h[4] * y + h[5]) / d;
      const o = (y * W + x) * 3;
      if (sx >= 0 && sy >= 0 && sx < bw - 1 && sy < bh - 1) {
        const x0 = sx | 0; const y0 = sy | 0; const wx = sx - x0; const wy = sy - y0;
        const a = (y0 * bw + x0) * 4; const b = a + 4; const c = a + bw * 4; const e = c + 4;
        for (let k = 0; k < 3; k++) out[o + k] = (src[a + k] * (1 - wx) + src[b + k] * wx) * (1 - wy) + (src[c + k] * (1 - wx) + src[e + k] * wx) * wy;
      } else {
        const wave = Math.sin(y / 37 + Math.sin(x / 91) * 2) * grain;
        // the shadow the paper casts on the table (only used for the sample photos)
        const away = lift ? Math.hypot(Math.max(0, lift * 0.5 - sx, sx - bw - lift * 0.35), Math.max(0, lift * 0.5 - sy, sy - bh - lift * 0.6)) : 0;
        const dark = lift ? 1 - 0.42 * Math.exp(-away / lift) : 1;
        for (let k = 0; k < 3; k++) out[o + k] = (table[k] + wave) * dark;
      }
    }
  }
  // uneven light and a soft shadow edge falling across the bag
  const dir = r.range(0, Math.PI * 2); const dx = Math.cos(dir); const dy = Math.sin(dir);
  const sAngle = r.range(0, Math.PI); const sx = Math.cos(sAngle); const sy = Math.sin(sAngle);
  const sOffset = r.range(0.25, 0.75); const sSoft = r.range(0.05, 0.2); const sDepth = r.chance(0.6) ? L.shadow * r.range(0.5, 1) : 0;
  const fade = L.fade * r.range(0.3, 1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x / W - 0.5) * dx + (y / H - 0.5) * dy;
      let gain = 1 + L.light * u * 2;
      const s = ((x / W) * sx + (y / H) * sy - sOffset) / sSoft;
      gain *= 1 - sDepth * (1 / (1 + Math.exp(-s)));
      const o = (y * W + x) * 3;
      for (let k = 0; k < 3; k++) out[o + k] = (out[o + k] * (1 - fade) + 255 * fade * 0.85) * gain; // thermal print fades towards grey
    }
  }
  // shrink to the photo size, then blur and add sensor noise
  const scale = (L.side * zoom) / Math.max(W, H);
  const dw = Math.round(W * scale); const dh = Math.round(H * scale);
  let img = shrink(out, W, H, dw, dh);
  const sigma = r.range(L.blur[0], L.blur[1]);
  if (sigma > 0.05) img = gaussian(img, dw, dh, sigma);
  const rgba = new Uint8ClampedArray(dw * dh * 4);
  for (let i = 0; i < dw * dh; i++) {
    const n = L.noise ? r.normal() * L.noise : 0;
    rgba[i * 4] = img[i * 3] + n; rgba[i * 4 + 1] = img[i * 3 + 1] + n * 0.9; rgba[i * 4 + 2] = img[i * 3 + 2] + n * 1.1; rgba[i * 4 + 3] = 255;
  }
  return encode({ data: rgba, width: dw, height: dh }, L.quality);
}

function resizeTo(src, w, h, side) {
  const scale = Math.min(1, side / Math.max(w, h));
  const f = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { f[i * 3] = src[i * 4]; f[i * 3 + 1] = src[i * 4 + 1]; f[i * 3 + 2] = src[i * 4 + 2]; }
  const dw = Math.round(w * scale); const dh = Math.round(h * scale);
  const s = shrink(f, w, h, dw, dh);
  const rgba = new Uint8ClampedArray(dw * dh * 4);
  for (let i = 0; i < dw * dh; i++) { rgba[i * 4] = s[i * 3]; rgba[i * 4 + 1] = s[i * 3 + 1]; rgba[i * 4 + 2] = s[i * 3 + 2]; rgba[i * 4 + 3] = 255; }
  return { data: rgba, width: dw, height: dh };
}

/** Area-average shrink. */
function shrink(src, w, h, dw, dh) {
  if (dw === w && dh === h) return src;
  const out = new Float32Array(dw * dh * 3);
  const xr = w / dw; const yr = h / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * yr); const y1 = Math.max(y0 + 1, Math.min(h, Math.floor((y + 1) * yr)));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * xr); const x1 = Math.max(x0 + 1, Math.min(w, Math.floor((x + 1) * xr)));
      let r = 0; let g = 0; let b = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const i = (yy * w + xx) * 3; r += src[i]; g += src[i + 1]; b += src[i + 2]; }
      const n = (y1 - y0) * (x1 - x0); const o = (y * dw + x) * 3;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
    }
  }
  return out;
}

function gaussian(src, w, h, sigma) {
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const kernel = [];
  let sum = 0;
  for (let i = -radius; i <= radius; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); kernel.push(v); sum += v; }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) {
    let v = 0;
    for (let i = -radius; i <= radius; i++) { const xx = Math.min(w - 1, Math.max(0, x + i)); v += src[(y * w + xx) * 3 + k] * kernel[i + radius]; }
    tmp[(y * w + x) * 3 + k] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) {
    let v = 0;
    for (let i = -radius; i <= radius; i++) { const yy = Math.min(h - 1, Math.max(0, y + i)); v += tmp[(yy * w + x) * 3 + k] * kernel[i + radius]; }
    out[(y * w + x) * 3 + k] = v;
  }
  return out;
}

function encode(img, quality) {
  const canvas = createCanvas(img.width, img.height);
  canvas.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return { jpeg: canvas.toBuffer('image/jpeg', quality), width: img.width, height: img.height };
}
