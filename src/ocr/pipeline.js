// The reading pipeline: find text boxes, flatten each one, recognise it.
// `ort` is injected (onnxruntime-web in the browser, onnxruntime-node in the tests and the evaluation),
// so the exact same pre- and post-processing is measured and shipped.

import { detInput, boxesFromMap } from './det.js';
import { cropLine, recInput, decode, parseDict, isTall, flip180, tightQuad } from './rec.js';
import { rotate90 } from './image.js';

export async function createOcr({ ort, detModel, recModel, dictText, sessionOptions = {}, maxSide = 960, batchSize = 8, detOptions = {} }) {
  const det = await ort.InferenceSession.create(detModel, sessionOptions);
  const rec = await ort.InferenceSession.create(recModel, sessionOptions);
  const dict = parseDict(dictText);

  async function detect(img) {
    const input = detInput(img, maxSide);
    const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', input.data, input.dims) });
    const map = out[det.outputNames[0]];
    const [, , mh, mw] = map.dims;
    return boxesFromMap(map.data, mw, mh, detOptions).map((b) => ({
      score: b.score,
      quad: b.quad.map(([x, y]) => [x * input.scaleX, y * input.scaleY]),
    }));
  }

  /** Recognise strips in batches of similar width. */
  async function recognise(strips, onBatch = () => {}) {
    const order = strips.map((_, i) => i).sort((a, b) => strips[a].width - strips[b].width);
    const results = new Array(strips.length);
    for (let i = 0; i < order.length; i += batchSize) {
      const ids = order.slice(i, i + batchSize);
      const tensor = recInput(ids.map((k) => strips[k]));
      const out = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', tensor.data, tensor.dims) });
      const y = out[rec.outputNames[0]];
      const perStep = tensor.dims[3] / y.dims[1]; // pixels per time step
      const decoded = decode(y.data, y.dims[0], y.dims[1], y.dims[2], dict, ids.map((k) => Math.ceil(strips[k].width / perStep) + 1));
      ids.forEach((k, j) => { results[k] = decoded[j]; });
      onBatch(Math.min(order.length, i + batchSize), order.length);
    }
    return results;
  }

  const meanConfidence = (list) => (list.length ? list.reduce((s, r) => s + r.confidence * Math.min(r.text.length, 12), 0) / Math.max(1, list.reduce((s, r) => s + Math.min(r.text.length, 12), 0)) : 0);

  /**
   * @param {{data:Uint8ClampedArray, width:number, height:number}} img RGBA pixels
   * @returns {Promise<{boxes:object[], timing:object, size:number[], turned:number}>}
   *   boxes are in the coordinates of the returned upright image; `turned` is how many
   *   quarter turns were applied to the photo to get the text upright.
   */
  async function read(img, onProgress = () => {}) {
    const timing = {};
    let t = now();
    let found = await detect(img);
    let turned = 0;
    // A bag photographed sideways: most boxes stand on end. Turn the photo and look again.
    const wide = found.filter((b) => !isTall(b.quad)).length;
    if (found.length >= 6 && wide < found.length * 0.4) {
      img = rotate90(img);
      turned = 1;
      found = await detect(img);
    }
    timing.detect = now() - t;
    onProgress({ stage: 'detected', boxes: found.length });

    t = now();
    // Upside down? Read the longest few lines both ways and keep the direction that reads better.
    const probe = found.map((b, i) => i).filter((i) => !isTall(found[i].quad))
      .sort((a, b) => width(found[b].quad) - width(found[a].quad)).slice(0, 5);
    if (probe.length >= 3) {
      const up = probe.map((i) => cropLine(img, found[i].quad));
      const both = await recognise([...up, ...up.map(flip180)]);
      if (meanConfidence(both.slice(probe.length)) > meanConfidence(both.slice(0, probe.length)) + 0.08) {
        img = rotate90(rotate90(img));
        turned += 2;
        found = await detect(img);
      }
    }
    timing.orient = now() - t;

    t = now();
    // Recognise from the full-resolution photo, not from the shrunken copy the detector saw.
    const strips = found.map((b) => cropLine(img, b.quad));
    // Tall boxes are read a second time as they stand; the better reading wins.
    const tall = found.map((b, i) => i).filter((i) => isTall(found[i].quad));
    const extra = tall.map((i) => cropLine(img, found[i].quad, { upright: true }));
    const all = await recognise([...strips, ...extra], (done, total) => onProgress({ stage: 'recognising', done, total }));
    const results = all.slice(0, strips.length);
    tall.forEach((i, k) => { const alt = all[strips.length + k]; if (alt.text && alt.confidence > results[i].confidence) results[i] = alt; });
    // Bare numbers are the amounts, and they have no context that would give a misreading away. They are read a
    // second time from a tighter crop; a number that does not come out the same both times is marked as doubted.
    const doubted = new Set();
    const numbers = found.map((b, i) => i).filter((i) => /^[\d.,\s]+$/.test(results[i].text) && results[i].text.trim().length <= 8);
    const again = numbers.map((i) => [i, tightQuad(img, found[i].quad)]).filter(([, quad]) => quad);
    const second = await recognise(again.map(([, quad]) => cropLine(img, quad, { upright: true })));
    again.forEach(([i], k) => { if (digitsOf(second[k].text) !== digitsOf(results[i].text)) doubted.add(i); });
    timing.recognise = now() - t;

    const boxes = found.map((b, i) => {
      const xs = b.quad.map((p) => p[0]);
      const ys = b.quad.map((p) => p[1]);
      return {
        text: results[i].text, confidence: results[i].confidence, charConfidence: results[i].charConfidence, lattice: results[i].lattice,
        quad: b.quad, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], detScore: b.score, ...(doubted.has(i) ? { doubted: true } : {}),
      };
    }).filter((b) => b.text.trim().length > 0);
    return { boxes, timing, size: [img.width, img.height], turned: turned % 4, image: img };
  }

  return { read, dict };
}

/** "2  60" and "260" show the same digits; "2 6" does not. A decimal point counts. */
const digitsOf = (text) => text.replace(/[\s.,]+/g, (gap) => (/[.,]/.test(gap) ? '.' : ''));
const width = (quad) => Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]);
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
