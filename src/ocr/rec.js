// Text recognition: PP-OCRv5 Korean recogniser (CTC head).

import { cropQuad, resize, rotate90, distance } from './image.js';

const HEIGHT = 48;

/**
 * Flatten one detected box into a 48-pixel-high strip.
 * A box that is taller than wide is either vertical text or a single character ("1", "7").
 * The caller cannot tell which from the shape, so `upright` asks for the strip as it stands
 * and the pipeline reads both and keeps the more confident reading.
 */
export function cropLine(img, quad, { upright = false } = {}) {
  const w = Math.max(distance(quad[0], quad[1]), distance(quad[3], quad[2]));
  const h = Math.max(distance(quad[0], quad[3]), distance(quad[1], quad[2]));
  let strip = cropQuad(img, quad, Math.max(2, Math.round(w)), Math.max(2, Math.round(h)));
  if (!upright && isTall(quad)) strip = rotate90(strip);
  const outW = Math.max(8, Math.min(1600, Math.round((strip.width / strip.height) * HEIGHT)));
  return resize(strip, outW, HEIGHT);
}

export function isTall(quad) {
  const w = Math.max(distance(quad[0], quad[1]), distance(quad[3], quad[2]));
  const h = Math.max(distance(quad[0], quad[3]), distance(quad[1], quad[2]));
  return h > w * 1.5;
}

/** The same strip turned upside down, for photos taken the wrong way up. */
export function flip180(img) {
  const { data: s, width: w, height: h } = img;
  const out = new Uint8ClampedArray(s.length);
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = (n - 1 - i) * 4;
    out[o] = s[i * 4]; out[o + 1] = s[i * 4 + 1]; out[o + 2] = s[i * 4 + 2]; out[o + 3] = 255;
  }
  return { data: out, width: w, height: h };
}

/** Pack strips of similar width into one zero-padded batch tensor. */
export function recInput(strips) {
  const maxW = Math.max(320, ...strips.map((s) => s.width));
  const width = Math.ceil(maxW / 8) * 8;
  const plane = HEIGHT * width;
  const data = new Float32Array(strips.length * 3 * plane);
  strips.forEach((s, n) => {
    const base = n * 3 * plane;
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < s.width; x++) {
        const i = (y * s.width + x) * 4;
        const o = y * width + x;
        data[base + o] = (s.data[i + 2] / 255 - 0.5) / 0.5;
        data[base + plane + o] = (s.data[i + 1] / 255 - 0.5) / 0.5;
        data[base + 2 * plane + o] = (s.data[i] / 255 - 0.5) / 0.5;
      }
    }
  });
  return { data, dims: [strips.length, 3, HEIGHT, width] };
}

export const LATTICE_K = 8;

/**
 * Greedy CTC decoding that also keeps what the network was hesitating between.
 *
 * Besides the text, each line returns a small lattice: for every time step the LATTICE_K most likely
 * characters with their log-probabilities. The matcher uses it to ask how well the pixels support a
 * registered medicine name, instead of trusting the single best guess (see src/core/lattice.js).
 * @param {Float32Array} probs  batch * steps * classes, softmax already applied by the network
 * @param {number[]} [validSteps] steps that carry image content; the rest of the row is padding
 */
export function decode(probs, batch, steps, classes, dict, validSteps) {
  const out = [];
  const K = LATTICE_K;
  for (let n = 0; n < batch; n++) {
    const S = validSteps ? Math.min(steps, validSteps[n]) : steps;
    let text = '';
    const conf = [];
    const chars = []; // [first step, last step] of every character of `text`
    const ids = new Uint16Array(S * K);
    const logp = new Float32Array(S * K);
    const rest = new Float32Array(S);
    let last = 0;
    const topP = new Float64Array(K);
    const topC = new Int32Array(K);
    for (let t = 0; t < S; t++) {
      const base = (n * steps + t) * classes;
      topP.fill(-1);
      for (let c = 0; c < classes; c++) {
        const p = probs[base + c];
        if (p <= topP[K - 1]) continue;
        let i = K - 1;
        while (i > 0 && topP[i - 1] < p) { topP[i] = topP[i - 1]; topC[i] = topC[i - 1]; i--; }
        topP[i] = p; topC[i] = c;
      }
      let sum = 0;
      for (let i = 0; i < K; i++) { ids[t * K + i] = topC[i]; logp[t * K + i] = Math.log(Math.max(topP[i], 1e-12)); sum += topP[i]; }
      rest[t] = Math.log(Math.max((1 - sum) / (classes - K), 1e-12));
      const best = topC[0];
      if (best !== 0 && best === last) chars[chars.length - 1][1] = t;
      if (best !== 0 && best !== last) { text += dict[best] || ''; conf.push(topP[0]); chars.push([t, t]); }
      last = best;
    }
    const confidence = conf.length ? conf.reduce((x, y) => x + y, 0) / conf.length : 0;
    out.push({ text, confidence, charConfidence: conf, lattice: { steps: S, k: K, ids, logp, rest, chars } });
  }
  return out;
}

/** The character table: index 0 is the CTC blank, the last entry is the space. */
export function parseDict(text) {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return ['', ...lines.map((l) => l.replace(/\r$/, '')), ' '];
}
