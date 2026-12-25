// Text detection: PP-OCRv5 mobile detector (DBNet) and its post-processing.
// The network returns a probability map; the code below turns the blobs in that
// map into rotated rectangles, which is what lets a tilted photo still be read.

import { resize } from './image.js';

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export function detInput(img, maxSide = 960) {
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const dw = Math.max(32, Math.round((img.width * scale) / 32) * 32);
  const dh = Math.max(32, Math.round((img.height * scale) / 32) * 32);
  const small = resize(img, dw, dh);
  const n = dw * dh;
  const chw = new Float32Array(3 * n);
  const s = small.data;
  // PaddleOCR feeds images as BGR
  for (let i = 0; i < n; i++) {
    chw[i] = (s[i * 4 + 2] / 255 - MEAN[0]) / STD[0];
    chw[n + i] = (s[i * 4 + 1] / 255 - MEAN[1]) / STD[1];
    chw[2 * n + i] = (s[i * 4] / 255 - MEAN[2]) / STD[2];
  }
  return { data: chw, dims: [1, 3, dh, dw], scaleX: img.width / dw, scaleY: img.height / dh };
}

/**
 * @param {Float32Array} prob probability map, height * width
 * @returns {{quad:number[][], score:number}[]} boxes in map coordinates
 */
export function boxesFromMap(prob, width, height, { threshold = 0.3, boxThreshold = 0.55, unclip = 1.6, minSide = 4 } = {}) {
  const labels = new Int32Array(width * height);
  const stack = new Int32Array(width * height);
  const boxes = [];
  let current = 0;
  for (let start = 0; start < prob.length; start++) {
    if (prob[start] < threshold || labels[start]) continue;
    current++;
    let top = 0;
    stack[top++] = start;
    labels[start] = current;
    const xs = [];
    const ys = [];
    let sum = 0;
    while (top) {
      const p = stack[--top];
      const x = p % width;
      const y = (p - x) / width;
      xs.push(x); ys.push(y); sum += prob[p];
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const q = ny * width + nx;
          if (labels[q] || prob[q] < threshold) continue;
          labels[q] = current;
          stack[top++] = q;
        }
      }
    }
    if (xs.length < 8) continue;
    const score = sum / xs.length;
    if (score < boxThreshold) continue;
    const rect = minAreaRect(convexHull(xs, ys));
    if (Math.min(rect.w, rect.h) < minSide) continue;
    // DB predicts a shrunk text region; grow it back by area * ratio / perimeter
    const grow = ((rect.w * rect.h) * unclip) / (2 * (rect.w + rect.h));
    boxes.push({ quad: rectCorners({ ...rect, w: rect.w + 2 * grow, h: rect.h + 2 * grow }), score });
  }
  return boxes;
}

function convexHull(xs, ys) {
  const pts = xs.map((x, i) => [x, ys[i]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

/** Smallest enclosing rotated rectangle of a convex polygon (rotating calipers over the hull edges). */
function minAreaRect(hull) {
  if (hull.length < 3) {
    const xs = hull.map((p) => p[0]); const ys = hull.map((p) => p[1]);
    const x0 = Math.min(...xs); const x1 = Math.max(...xs); const y0 = Math.min(...ys); const y1 = Math.max(...ys);
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0 + 1, h: y1 - y0 + 1, angle: 0 };
  }
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    for (const p of hull) {
      const rx = p[0] * cos - p[1] * sin;
      const ry = p[0] * sin + p[1] * cos;
      if (rx < x0) x0 = rx; if (rx > x1) x1 = rx; if (ry < y0) y0 = ry; if (ry > y1) y1 = ry;
    }
    const area = (x1 - x0) * (y1 - y0);
    if (!best || area < best.area) {
      const mx = (x0 + x1) / 2; const my = (y0 + y1) / 2;
      const c = Math.cos(angle); const s = Math.sin(angle);
      best = { area, cx: mx * c - my * s, cy: mx * s + my * c, w: x1 - x0 + 1, h: y1 - y0 + 1, angle };
    }
  }
  return best;
}

/** Corners ordered top-left, top-right, bottom-right, bottom-left, with the long side horizontal when the text is. */
function rectCorners({ cx, cy, w, h, angle }) {
  // normalise so that the rectangle's own x axis points mostly to the right
  let a = angle;
  while (a > Math.PI / 2) { a -= Math.PI; }
  while (a <= -Math.PI / 2) { a += Math.PI; }
  if (a > Math.PI / 4) { a -= Math.PI / 2; [w, h] = [h, w]; }
  else if (a < -Math.PI / 4) { a += Math.PI / 2; [w, h] = [h, w]; }
  const c = Math.cos(a); const s = Math.sin(a);
  const hw = w / 2; const hh = h / 2;
  const pt = (dx, dy) => [cx + dx * c - dy * s, cy + dx * s + dy * c];
  return [pt(-hw, -hh), pt(hw, -hh), pt(hw, hh), pt(-hw, hh)];
}
