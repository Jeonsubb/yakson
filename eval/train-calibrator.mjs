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
import { readSet, loadAlphabet } from './lib/read-set.mjs';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((s) => { const [k, ...v] = s.trim().split(' '); return [k, v.join(' ') || true]; }));
const setDir = args.set || 'eval/out/dev';
const outFile = args.out || 'data/matcher-model.json';
const modelDir = args.models || 'models';
const targetWrong = Number(args.wrong || 0.001);   // wrong medicines accepted, as a share of accepted ones
const root = new URL('..', import.meta.url).pathname;

const registry = new Registry(JSON.parse(fs.readFileSync(path.join(root, 'data/registry.json'), 'utf8')), { alphabet: loadAlphabet(modelDir), ...(args.options ? JSON.parse(args.options) : {}) });
const { truth, photos } = await readSet(setDir, { modelDir, partial: Boolean(args.partial) });
const sig = (codes) => [...new Set(codes.map(ingredientGroup))].sort().join('+');

const letters = (s) => s.normalize('NFKC').replace(/[^가-힣a-z0-9]/gi, '');
/** Was this stretch of text really (part of) that printed name, or does the ingredient match by coincidence? */
function sameLine(text, printed) {
  const a = letters(text); const b = letters(printed);
  let common = 0;
  for (let i = 0; i + 2 <= b.length; i++) if (a.includes(b.slice(i, i + 2))) common++;
  return common >= 1 || a.length < 3;
}

/** Every ingredient code of the printed product is among the codes that would be checked. */
const right = (m, t) => t.productId === m.product.id || (registry.products[t.productId].family === m.product.family && t.codes.every((c) => m.codes.includes(c)))
  || (m.codes.length > 0 && sig(t.codes) === sig(m.codes) && sameLine(m.read, t.printed));

const examples = [];
let retakes = 0;
truth.cases.forEach((c, caseIndex) => {
  for (const bag of c.bags) {
    const { rows, quality } = readBag(photos[bag.file].boxes, registry, { keepAll: true });
    if (quality.retake) retakes++;
    for (const row of rows) for (const m of row.matches) {
      examples.push({
        file: bag.file, confidence: m.confidence, lead: m.lead, contradicted: m.contradicted, retake: quality.retake, x: featureVector(m), fold: caseIndex % 5,
        y: bag.meds.some((t) => right(m, t)) ? 1 : 0,
        // is there a medicine at all, and is the right answer among the ones offered? Then the question is worth asking.
        real: bag.meds.some((t) => right(m, t) || (sameLine(m.read, t.printed) && m.alternatives.slice(0, 3).some((a) => a.product.id === t.productId || a.product.family === registry.products[t.productId].family))),
        text: row.text, read: m.read, name: m.product.name, evidence: m.evidence, letters: m.letters, cut: m.cut, similarity: m.similarity, level: bag.levelName,
      });
    }
  }
});

// Newton's method on the penalised log-likelihood: a handful of steps, no learning rate to choose.
function fit(data, l2 = 1) {
  const n = FEATURES.length + 1;
  const w = new Array(n).fill(0);
  for (let it = 0; it < 30; it++) {
    const g = new Array(n).fill(0);
    const H = Array.from({ length: n }, () => new Array(n).fill(0));
    for (const e of data) {
      const x = [...e.x, 1];
      let z = 0; for (let i = 0; i < n; i++) z += w[i] * x[i];
      const p = 1 / (1 + Math.exp(-z)); const s = Math.max(1e-6, p * (1 - p));
      for (let i = 0; i < n; i++) { g[i] += (e.y - p) * x[i]; for (let j = 0; j <= i; j++) H[i][j] += s * x[i] * x[j]; }
    }
    for (let i = 0; i < n; i++) { for (let j = i + 1; j < n; j++) H[i][j] = H[j][i]; if (i < n - 1) { g[i] -= l2 * w[i]; H[i][i] += l2; } else H[i][i] += 1e-6; }
    // solve H d = g
    const A = H.map((r, i) => [...r, g[i]]);
    for (let i = 0; i < n; i++) {
      let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
      [A[i], A[p]] = [A[p], A[i]];
      for (let k = 0; k < n; k++) if (k !== i) { const f = A[k][i] / A[i][i]; for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j]; }
    }
    let step = 0;
    for (let i = 0; i < n; i++) { const d = A[i][n] / A[i][i]; w[i] += d; step = Math.max(step, Math.abs(d)); }
    if (step < 1e-7) break;
  }
  return { weights: w.slice(0, -1), bias: w[n - 1] };
}

// out-of-fold probabilities
for (let f = 0; f < 5; f++) {
  const model = fit(examples.filter((e) => e.fold !== f));
  for (const e of examples) if (e.fold === f) e.p = probability(model, e.x);
}

const { margin, minConfidence } = registry.opt;
// the same guards the app applies on top of the model
const mayAccept = (e) => e.lead >= margin && !e.contradicted && e.confidence >= minConfidence && !e.retake;
// Accept: the lowest threshold that keeps wrong medicines under the target AND sits above every wrong
// match that passed the guards by a clear distance (half of its remaining doubt).
const guarded = examples.filter(mayAccept);
const ps = [...new Set(guarded.map((e) => e.p))].sort((a, b) => a - b);
let acceptAt = 1;
for (const t of ps) {
  const accepted = guarded.filter((e) => e.p >= t);
  if (accepted.length && accepted.filter((e) => !e.y).length / accepted.length <= targetWrong) { acceptAt = t; break; }
}
const worst = Math.max(0, ...guarded.filter((e) => !e.y && e.p < acceptAt).map((e) => e.p));
acceptAt = Math.max(acceptAt, worst + (1 - worst) * 0.25);
// ask: questions should be worth the user's time - on photos good enough to keep, at least two in three
// are about a real medicine
let askAt = acceptAt;
const keepable = examples.filter((e) => !e.retake);
for (const t of [...new Set(keepable.map((e) => e.p))].sort((a, b) => a - b)) {
  const asked = keepable.filter((e) => e.p >= t && !(e.p >= acceptAt && mayAccept(e)));
  if (asked.length && asked.filter((e) => e.real).length / asked.length >= 2 / 3) { askAt = t; break; }
}
askAt = Math.min(askAt, acceptAt);

const model = fit(examples);
const round = (v) => Math.round(v * 1e4) / 1e4;
const accepted = guarded.filter((e) => e.p >= acceptAt);
const asked = examples.filter((e) => e.p >= askAt && !(e.p >= acceptAt && mayAccept(e)));
const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
for (const e of examples) { const b = bins[Math.min(9, Math.floor(e.p * 10))]; b.n++; b.p += e.p; b.y += e.y; }
const saved = {
  note: 'Logistic regression deciding whether a name match may be accepted without asking. Trained by eval/train-calibrator.mjs on the development set only.',
  features: FEATURES, weights: model.weights.map(round), bias: round(model.bias), acceptAt: round(acceptAt), askAt: round(askAt),
  trainedOn: {
    set: path.basename(setDir), seed: truth.seed, cases: truth.cases.length, photos: truth.cases.reduce((s, c) => s + c.bags.length, 0), photosSentBack: retakes, examples: examples.length, positives: examples.filter((e) => e.y).length,
    targetWrongShare: targetWrong,
    outOfFold: {
      accepted: accepted.length, acceptedWrong: accepted.filter((e) => !e.y).length,
      asked: asked.length, askedAboutARealMedicine: asked.filter((e) => e.real).length,
      realMedicinesDropped: examples.filter((e) => e.y && e.p < askAt).length,
      reliability: bins.map((b, i) => ({ bin: `${i / 10}-${(i + 1) / 10}`, examples: b.n, meanPredicted: b.n ? round(b.p / b.n) : null, observed: b.n ? round(b.y / b.n) : null })),
    },
  },
};
if (!args.dry) fs.writeFileSync(outFile, JSON.stringify(saved, null, 1) + '\n');
console.log(JSON.stringify(saved, null, 1));

if (args.curve) {
  const show = (e) => `${e.p.toFixed(3)} ${e.level} ${JSON.stringify(e.read)} -> ${e.name} | ev ${e.evidence.toFixed(1)} lead ${e.lead.toFixed(1)} conf ${e.confidence.toFixed(2)} letters ${e.letters} cut ${e.cut} sim ${e.similarity.toFixed(2)} | ${e.file} | ${JSON.stringify(e.text.slice(0, 60))}`;
  console.log('\nthreshold just above each wrong match that passes the guards -> accepted right / wrong');
  for (const neg of guarded.filter((e) => !e.y).sort((a, b) => b.p - a.p).slice(0, 25)) console.log(String(guarded.filter((e) => e.y && e.p > neg.p).length).padStart(5), '/', guarded.filter((e) => !e.y && e.p > neg.p).length, ' ', show(neg));
  const real = guarded.filter((e) => e.y).sort((a, b) => a.p - b.p);
  console.log('\nreal medicines that pass the guards:', real.length, 'of', examples.filter((e) => e.y).length);
  for (const t of [0.3, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.98]) console.log('  at', t, 'accepted right', real.filter((e) => e.p >= t).length, 'wrong', guarded.filter((e) => !e.y && e.p >= t).length);
  console.log('\nlowest real ones that pass the guards:'); for (const e of real.slice(0, 15)) console.log('  ', show(e));
  console.log('\nreal medicines the guards turn into questions, highest first:'); for (const e of examples.filter((x) => x.y && !mayAccept(x) && !x.retake).sort((a, b) => b.p - a.p).slice(0, 15)) console.log('  ', show(e));
  console.log('\nreal medicines scored lowest:'); for (const e of examples.filter((x) => x.y).sort((a, b) => a.p - b.p).slice(0, 15)) console.log('  ', show(e));
}
