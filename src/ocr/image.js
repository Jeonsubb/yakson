// Pixel helpers on plain RGBA buffers, so the same code runs in a browser and in Node.

/** @typedef {{data: Uint8ClampedArray|Uint8Array, width: number, height: number}} Image */

/** Resize with bilinear sampling; when shrinking a lot, average first so thin strokes survive. */
export function resize(img, dw, dh) {
  const { data, width: sw, height: sh } = img;
  dw = Math.max(1, Math.round(dw));
  dh = Math.max(1, Math.round(dh));
  let src = img;
  // halve repeatedly while the target is less than half the source
  while (src.width >= dw * 2 && src.height >= dh * 2) src = halve(src);
  if (src.width === dw && src.height === dh) return src;
  const out = new Uint8ClampedArray(dw * dh * 4);
  const xr = src.width / dw;
  const yr = src.height / dh;
  const s = src.data;
  const w = src.width;
  const h = src.height;
  for (let y = 0; y < dh; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * yr - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(h - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < dw; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * xr - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(w - 1, x0 + 1);
      const wx = fx - x0;
      const o = (y * dw + x) * 4;
      const a = (y0 * w + x0) * 4;
      const b = (y0 * w + x1) * 4;
      const c = (y1 * w + x0) * 4;
      const d = (y1 * w + x1) * 4;
      for (let k = 0; k < 3; k++) {
        out[o + k] = (s[a + k] * (1 - wx) + s[b + k] * wx) * (1 - wy) + (s[c + k] * (1 - wx) + s[d + k] * wx) * wy;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, width: dw, height: dh };
}

function halve(img) {
  const w = img.width >> 1;
  const h = img.height >> 1;
  const s = img.data;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = ((y * 2) * img.width + x * 2) * 4;
      const b = a + 4;
      const c = a + img.width * 4;
      const d = c + 4;
      const o = (y * w + x) * 4;
      out[o] = (s[a] + s[b] + s[c] + s[d]) >> 2;
      out[o + 1] = (s[a + 1] + s[b + 1] + s[c + 1] + s[d + 1]) >> 2;
      out[o + 2] = (s[a + 2] + s[b + 2] + s[c + 2] + s[d + 2]) >> 2;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

/**
 * Cut a rotated rectangle out of the image and lay it flat.
 * @param {Image} img
 * @param {number[][]} quad corners in order top-left, top-right, bottom-right, bottom-left
 */
export function cropQuad(img, quad, outW, outH) {
  const { data: s, width: w, height: h } = img;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const [tl, tr, br, bl] = quad;
  for (let y = 0; y < outH; y++) {
    const v = outH === 1 ? 0 : y / (outH - 1);
    const lx = tl[0] + (bl[0] - tl[0]) * v;
    const ly = tl[1] + (bl[1] - tl[1]) * v;
    const rx = tr[0] + (br[0] - tr[0]) * v;
    const ry = tr[1] + (br[1] - tr[1]) * v;
    for (let x = 0; x < outW; x++) {
      const u = outW === 1 ? 0 : x / (outW - 1);
      const fx = Math.min(w - 1, Math.max(0, lx + (rx - lx) * u));
      const fy = Math.min(h - 1, Math.max(0, ly + (ry - ly) * u));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(w - 1, x0 + 1);
      const y1 = Math.min(h - 1, y0 + 1);
      const wx = fx - x0;
      const wy = fy - y0;
      const a = (y0 * w + x0) * 4;
      const b = (y0 * w + x1) * 4;
      const c = (y1 * w + x0) * 4;
      const d = (y1 * w + x1) * 4;
      const o = (y * outW + x) * 4;
      for (let k = 0; k < 3; k++) {
        out[o + k] = (s[a + k] * (1 - wx) + s[b + k] * wx) * (1 - wy) + (s[c + k] * (1 - wx) + s[d + k] * wx) * wy;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, width: outW, height: outH };
}

export function rotate90(img) {
  const { data: s, width: w, height: h } = img;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (x * h + (h - 1 - y)) * 4;
      const i = (y * w + x) * 4;
      out[o] = s[i]; out[o + 1] = s[i + 1]; out[o + 2] = s[i + 2]; out[o + 3] = 255;
    }
  }
  return { data: out, width: h, height: w };
}

export const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
