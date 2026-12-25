// Trains the small model that decides whether a match may be accepted without asking.
//
//   node eval/train-calibrator.mjs --set eval/out/dev --out data/matcher-model.json
//
// Every candidate match found on the development photos becomes one example: seven numbers
// (see FEATURES in src/core/matcher.js) and whether the product really was in that bag.
// A logistic regression is fitted, and the two thresholds are picked from out-of-fold
// predictions (5 folds, split by case) so they are not tuned on examples the model has seen.
// The reported test set is never touched here.

import fs from 'node:fs';
import path from 'node:path';
import { Registry, ingredientGroup, featureVector, probability, FEATURES } from '../src/core/matcher.js';
import { readBag } from '../src/core/bag.js';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((s) => { const [k, ...v] = s.trim().split(' '); return [k, v.join(' ') || true]; }));
const setDir = args.set || 'eval/out/dev';
const outFile = args.out || 'data/matcher-model.json';
const targetWrong = Number(args.wrong || 0.002);   // wrong medicines accepted, as a share of accepted ones
const root = new URL('..', import.meta.url).pathname;

const registry = new Registry(JSON.parse(fs.readFileSync(path.join(root, 'data/registry.json'), 'utf8')));
const truth = JSON.parse(fs.readFileSync(path.join(setDir, 'truth.json'), 'utf8'));
const cache = JSON.parse(fs.readFileSync(path.join(setDir, 'ocr.json'), 'utf8'));
const sig = (codes) => [...new Set(codes.map(ingredientGroup))].sort().join('+');

const examples = [];
truth.cases.forEach((c, caseIndex) => {
  for (const bag of c.bags) {
    const want = new Set(bag.meds.map((m) => sig(m.codes)));
    const ids = new Set(bag.meds.map((m) => m.productId));
    const { rows, quality } = readBag(cache[bag.file].boxes, registry, { keepAll: true });
    for (const row of rows) for (const m of row.matches) {
      examples.push({ conf: m.confidence, glued: m.glued, retake: quality.retake, x: featureVector(m), y: ids.has(m.product.id) || (m.codes.length && want.has(sig(m.codes))) ? 1 : 0, lead: m.lead, fold: caseIndex % 5, text: row.text, name: m.product.name, level: bag.levelName });
    }
  }
});

function fit(data, { iterations = 4000, rate = 1.0, l2 = 1e-3 } = {}) {
  const n = FEATURES.length;
  const w = new Array(n).fill(0);
  let b = 0;
  for (let it = 0; it < iterations; it++) {
    const gw = new Array(n).fill(0);
    let gb = 0;
    for (const e of data) {
      let z = b;
      for (let i = 0; i < n; i++) z += w[i] * e.x[i];
      const err = 1 / (1 + Math.exp(-z)) - e.y;
      for (let i = 0; i < n; i++) gw[i] += err * e.x[i];
      gb += err;
    }
    for (let i = 0; i < n; i++) w[i] -= rate * (gw[i] / data.length + l2 * w[i]);
    b -= rate * (gb / data.length);
  }
  return { weights: w, bias: b };
}

// out-of-fold probabilities
for (let f = 0; f < 5; f++) {
  const model = fit(examples.filter((e) => e.fold !== f));
  for (const e of examples) if (e.fold === f) e.p = probability(model, e.x);
}

const margin = registry.opt.margin;
const minConfidence = registry.opt.minConfidence;
// the same guards the app applies on top of the model
const mayAccept = (e) => e.lead >= margin && e.conf >= minConfidence && !e.glued && !e.retake;
const sorted = [...new Set(examples.map((e) => e.p))].sort((a, b) => a - b);
// accept: the lowest threshold whose accepted set keeps wrong medicines under the target
let acceptAt = 1;
for (const t of sorted) {
  const accepted = examples.filter((e) => e.p >= t && mayAccept(e));
  const wrong = accepted.filter((e) => !e.y).length;
  if (accepted.length && wrong / accepted.length <= targetWrong) { acceptAt = t; break; }
}
// ask: questions should be worth the user's time - at least two in three are about a real medicine
let askAt = acceptAt;
for (const t of sorted) {
  const asked = examples.filter((e) => e.p >= t && !(e.p >= acceptAt && mayAccept(e)));
  if (asked.length && asked.filter((e) => e.y).length / asked.length >= 2 / 3) { askAt = t; break; }
}
askAt = Math.min(askAt, acceptAt);

const model = fit(examples);
const round = (v) => Math.round(v * 1e4) / 1e4;
const accepted = examples.filter((e) => e.p >= acceptAt && mayAccept(e));
const asked = examples.filter((e) => e.p >= askAt && !(e.p >= acceptAt && mayAccept(e)));
// reliability of the out-of-fold probabilities, in ten equal-width bins
const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
for (const e of examples) { const b = bins[Math.min(9, Math.floor(e.p * 10))]; b.n++; b.p += e.p; b.y += e.y; }
const saved = {
  note: 'Logistic regression deciding whether a name match may be accepted without asking. Trained by eval/train-calibrator.mjs on the development set only.',
  features: FEATURES, weights: model.weights.map(round), bias: round(model.bias), acceptAt: round(acceptAt), askAt: round(askAt),
  trainedOn: {
    set: path.basename(setDir), seed: truth.seed, cases: truth.cases.length, examples: examples.length, positives: examples.filter((e) => e.y).length,
    targetWrongShare: targetWrong,
    outOfFold: {
      accepted: accepted.length, acceptedWrong: accepted.filter((e) => !e.y).length,
      asked: asked.length, askedAboutARealMedicine: asked.filter((e) => e.y).length,
      realMedicinesDropped: examples.filter((e) => e.y && e.p < askAt).length,
      reliability: bins.map((b, i) => ({ bin: `${i / 10}-${(i + 1) / 10}`, examples: b.n, meanPredicted: b.n ? round(b.p / b.n) : null, observed: b.n ? round(b.y / b.n) : null })),
    },
  },
};
fs.writeFileSync(outFile, JSON.stringify(saved, null, 1) + '\n');
if (args.curve) {
  const guarded = examples.filter(mayAccept);
  const negatives = guarded.filter((e) => !e.y).sort((a, b) => b.p - a.p).slice(0, 25);
  console.log('threshold just above each wrong match -> accepted right / wrong');
  for (const neg of negatives) console.log('  ', neg.p.toFixed(3), guarded.filter((e) => e.y && e.p > neg.p).length, '/', guarded.filter((e) => !e.y && e.p > neg.p).length, neg.level, JSON.stringify(neg.text.slice(0, 40)), '->', neg.name, 'sim', neg.x[0].toFixed(2), 'edits', Math.round(neg.x[6] * 6), 'len', Math.round(neg.x[2] * 40));
  console.log('real medicines that pass the guards:', guarded.filter((e) => e.y).length, 'of', examples.filter((e) => e.y).length);
  const ps = guarded.filter((e) => e.y).map((e) => e.p).sort((a, b) => a - b);
  console.log('their probabilities: ' + [0, 0.005, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5].map((q) => `p${q * 100}=${ps[Math.floor(q * (ps.length - 1))].toFixed(3)}`).join(' '));
  for (const t of [0.45, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95]) console.log('  at', t, 'accepted right', ps.filter((v) => v >= t).length, 'wrong', guarded.filter((e) => !e.y && e.p >= t).length);
  console.log('lowest real ones:'); for (const e of guarded.filter((x) => x.y).sort((a, b) => a.p - b.p).slice(0, 12)) console.log('  ', e.p.toFixed(3), e.level, JSON.stringify(e.text.slice(0, 50)), '->', e.name, 'sim', e.x[0].toFixed(2), 'cut', Math.round(e.x[3] * 10), 'edits', Math.round(e.x[6] * 6), 'len', Math.round(e.x[2] * 40), 'cov', e.x[5].toFixed(2));
}
console.log(JSON.stringify(saved, null, 1));
console.log('accepted but wrong (out of fold):');
for (const e of accepted.filter((x) => !x.y).slice(0, 15)) console.log('  ', e.level, e.p.toFixed(3), JSON.stringify(e.text.slice(0, 70)), '->', e.name, e.x.map((v) => v.toFixed(2)).join(' '));
console.log('real medicines scored lowest:');
for (const e of examples.filter((x) => x.y).sort((a, b) => a.p - b.p).slice(0, 10)) console.log('  ', e.level, e.p.toFixed(3), JSON.stringify(e.text.slice(0, 70)), '->', e.name, e.x.map((v) => v.toFixed(2)).join(' '));
