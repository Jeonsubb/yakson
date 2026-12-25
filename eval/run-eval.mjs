// Runs the shipped pipeline (same models, same JavaScript) over an evaluation set and reports what
// matters for safety: how often a medicine is read correctly, how often the app asks instead of
// guessing, and how often it silently accepts the wrong medicine.
//
//   node eval/run-eval.mjs --set eval/out/test --models models [--report eval/RESULTS.json]

import fs from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-node';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { Registry, ingredientGroup } from '../src/core/matcher.js';
import { DurEngine } from '../src/core/dur.js';
import { readBag } from '../src/core/bag.js';
import { createOcr } from '../src/ocr/pipeline.js';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((s) => { const [k, ...v] = s.trim().split(' '); return [k, v.join(' ') || true]; }));
const setDir = args.set || 'eval/out/test';
const modelDir = args.models || 'models';
const root = new URL('..', import.meta.url).pathname;
const options = args.options ? JSON.parse(args.options) : {};

const modelFile = path.join(root, 'data/matcher-model.json');
if (!args.nomodel && fs.existsSync(modelFile)) options.model = JSON.parse(fs.readFileSync(modelFile, 'utf8'));
const registry = new Registry(JSON.parse(fs.readFileSync(path.join(root, 'data/registry.json'), 'utf8')), options);
const ingredients = JSON.parse(fs.readFileSync(path.join(root, 'data/ingredients.json'), 'utf8'));
const engine = new DurEngine(JSON.parse(fs.readFileSync(path.join(root, 'data/dur.json'), 'utf8')), ingredients);
const truth = JSON.parse(fs.readFileSync(path.join(setDir, 'truth.json'), 'utf8'));

// ---- 1. read every photo (cached: the recogniser's raw output does not change when the matcher is tuned)
const cacheFile = path.join(setDir, args.cache || 'ocr.json');
const cache = fs.existsSync(cacheFile) && !args.fresh ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
const todo = truth.cases.flatMap((c) => c.bags).filter((b) => !cache[b.file]);
if (todo.length) {
  const ocr = await createOcr({
    ort, detModel: path.join(modelDir, 'det.onnx'), recModel: path.join(modelDir, 'rec_korean.onnx'),
    dictText: fs.readFileSync(path.join(modelDir, 'rec_korean_dict.txt'), 'utf8'),
    sessionOptions: { intraOpNumThreads: Number(args.threads || 4) },
    ...(args.ocr ? JSON.parse(args.ocr) : {}),
  });
  const started = Date.now();
  for (const [i, bag] of todo.entries()) {
    const image = await loadImage(path.join(setDir, bag.file));
    const canvas = createCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height);
    const t0 = Date.now();
    const out = await ocr.read({ data: pixels.data, width: image.width, height: image.height });
    cache[bag.file] = { ms: Date.now() - t0, turned: out.turned, boxes: out.boxes.map((b) => ({ text: b.text, confidence: Math.round(b.confidence * 1000) / 1000, box: b.box.map((v) => Math.round(v)), quad: b.quad.map((pt) => pt.map((v) => Math.round(v * 10) / 10)) })) };
    if ((i + 1) % 25 === 0) { console.error(`read ${i + 1}/${todo.length} photos, ${((Date.now() - started) / 1000).toFixed(0)}s`); fs.writeFileSync(cacheFile, JSON.stringify(cache)); }
  }
  fs.writeFileSync(cacheFile, JSON.stringify(cache));
}

// ---- 2. score
const sig = (codes) => [...new Set(codes.map(ingredientGroup))].sort().join('+');
const tally = () => ({ meds: 0, exact: 0, sameIngredient: 0, askedRight: 0, missed: 0, wrongAccepted: 0, needlessQuestions: 0, bags: 0 });
const total = tally();
const byLevel = {}; const byTemplate = {};
const dosing = { perDose: [0, 0], timesPerDay: [0, 0], days: [0, 0] };
const findings = { auto: {}, confirmed: {} };
const wrong = [];
const missedList = [];
const samples = [];
let msSum = 0;

function scoreFindings(bucket, want, got) {
  const key = (f) => f.type + '|' + f.key;
  const wantKeys = new Map(want.map((f) => [key(f), f]));
  const gotKeys = new Map(got.map((f) => [key(f), f]));
  for (const [k, f] of wantKeys) { const b = (bucket[f.type] ||= { tp: 0, fn: 0, fp: 0 }); if (gotKeys.has(k)) b.tp++; else b.fn++; }
  for (const [k, f] of gotKeys) { if (!wantKeys.has(k)) (bucket[f.type] ||= { tp: 0, fn: 0, fp: 0 }).fp++; }
}
const keyed = (result, meds) => result.findings.map((f) => ({
  type: f.type,
  key: f.meds.map((id) => meds.find((m) => m.id === id).sig).sort().join('&') + (f.ingredientKo ? '|' + f.ingredientKo : ''),
}));

for (const c of truth.cases) {
  const trueMeds = []; const autoMeds = []; const confirmedMeds = [];
  c.bags.forEach((bag, bagIndex) => {
    const read = cache[bag.file];
    msSum += read.ms;
    const { meds } = readBag(read.boxes, registry);
    const buckets = [total, (byLevel[bag.levelName] ||= tally()), (byTemplate[bag.template] ||= tally())];
    for (const b of buckets) { b.bags++; b.meds += bag.meds.length; }
    const add = (field) => { for (const b of buckets) b[field]++; };

    const left = bag.meds.map((m) => ({ ...m, sig: sig(m.codes), taken: false }));
    const printsDose = bag.template !== 'front';
    left.forEach((m, i) => trueMeds.push({ id: `${bagIndex}:${i}`, sig: m.sig, codes: m.codes, perDay: printsDose ? m.perDose * m.timesPerDay : undefined, days: m.days }));

    const order = [...meds].sort((a, b) => (b.match.status === 'accepted') - (a.match.status === 'accepted'));
    order.forEach((med, k) => {
      const m = med.match;
      const id = `${bagIndex}:p${k}`;
      const perDay = med.dosing.perDay; const days = med.dosing.days;
      if (m.status === 'accepted') {
        const hit = left.find((t) => !t.taken && t.productId === m.product.id) || left.find((t) => !t.taken && t.sig === sig(m.codes));
        if (hit) {
          hit.taken = true;
          add(hit.productId === m.product.id ? 'exact' : 'sameIngredient');
          const entry = { id, sig: sig(m.codes), codes: m.codes, perDay, days };
          autoMeds.push(entry); confirmedMeds.push(entry);
          if (printsDose) { dosing.perDose[1]++; if (med.dosing.perDose === hit.perDose) dosing.perDose[0]++; }
          dosing.timesPerDay[1]++; if (med.dosing.timesPerDay === hit.timesPerDay) dosing.timesPerDay[0]++;
          dosing.days[1]++; if (med.dosing.days === hit.days) dosing.days[0]++;
        } else {
          add('wrongAccepted');
          wrong.push({ file: bag.file, level: bag.levelName, read: med.text, accepted: m.product.name, similarity: +m.similarity.toFixed(3), lead: +m.lead.toFixed(3), printed: bag.meds.map((x) => x.printed) });
          const entry = { id, sig: sig(m.codes), codes: m.codes, perDay, days };
          autoMeds.push(entry); confirmedMeds.push(entry);
        }
      } else {
        const offered = [m.product, ...m.alternatives.map((a) => a.product)];
        const hit = left.find((t) => !t.taken && offered.some((p) => p.id === t.productId || (p.codes.length && sig(p.codes) === t.sig)));
        if (hit) {
          hit.taken = true; add('askedRight');
          confirmedMeds.push({ id, sig: hit.sig, codes: hit.codes, perDay, days }); // the user taps the right suggestion
        } else add('needlessQuestions');
      }
    });
    for (const t of left) if (!t.taken) { add('missed'); missedList.push({ file: bag.file, level: bag.levelName, template: bag.template, printed: t.printed, name: t.name }); }
    if (samples.length < 3) samples.push({ file: bag.file, meds: meds.map((x) => [x.match.status, x.text, x.match.product.name, +x.match.similarity.toFixed(2)]) });
  });
  const profile = { ageYears: c.patient.age };
  const want = keyed(engine.check(trueMeds, profile), trueMeds);
  scoreFindings(findings.auto, want, keyed(engine.check(autoMeds, profile), autoMeds));
  scoreFindings(findings.confirmed, want, keyed(engine.check(confirmedMeds, profile), confirmedMeds));
}

// Wilson 95% interval for a proportion.
function wilson(k, n) {
  if (!n) return [0, 0];
  const z = 1.96; const p = k / n; const d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d; const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}
const pct = (k, n) => (n ? (100 * k) / n : 0);
const row = (t) => ({
  bags: t.bags, medicines: t.meds,
  acceptedCorrect: +pct(t.exact + t.sameIngredient, t.meds).toFixed(1), ofWhichExactProduct: +pct(t.exact, t.meds).toFixed(1),
  askedWithRightAnswerOffered: +pct(t.askedRight, t.meds).toFixed(1), missed: +pct(t.missed, t.meds).toFixed(1),
  wrongAccepted: t.wrongAccepted, wrongAcceptedPer100Medicines: +pct(t.wrongAccepted, t.meds).toFixed(2), needlessQuestions: t.needlessQuestions,
});
const sum = (bucket) => Object.values(bucket).reduce((a, b) => ({ tp: a.tp + b.tp, fn: a.fn + b.fn, fp: a.fp + b.fp }), { tp: 0, fn: 0, fp: 0 });
const pr = (b) => ({ ...b, recall: +pct(b.tp, b.tp + b.fn).toFixed(1), precision: +pct(b.tp, b.tp + b.fp).toFixed(1) });
const report = {
  set: path.basename(setDir), split: truth.split, seed: truth.seed, cases: truth.cases.length, productPool: truth.pool,
  matcher: registry.opt,
  overall: row(total),
  wrongAcceptedInterval95: wilson(total.wrongAccepted, total.meds).map((v) => +(100 * v).toFixed(2)),
  byPhotoQuality: Object.fromEntries(Object.entries(byLevel).map(([k, v]) => [k, row(v)])),
  byLayout: Object.fromEntries(Object.entries(byTemplate).map(([k, v]) => [k, row(v)])),
  dosingReadCorrectly: Object.fromEntries(Object.entries(dosing).map(([k, [ok, n]]) => [k, { correct: ok, of: n, percent: +pct(ok, n).toFixed(1) }])),
  warnings: {
    withoutAnyConfirmation: { all: pr(sum(findings.auto)), byType: Object.fromEntries(Object.entries(findings.auto).map(([k, v]) => [k, pr(v)])) },
    afterAnsweringTheQuestions: { all: pr(sum(findings.confirmed)), byType: Object.fromEntries(Object.entries(findings.confirmed).map(([k, v]) => [k, pr(v)])) },
  },
  secondsPerPhotoInNode: +(msSum / 1000 / total.bags).toFixed(2),
  wrongAcceptedCases: wrong,
};
if (args.report) fs.writeFileSync(args.report, JSON.stringify(report, null, 1) + '\n');
if (args.misses) fs.writeFileSync(args.misses, JSON.stringify({ missedList, samples }, null, 1));
const { wrongAcceptedCases, ...brief } = report;
console.log(JSON.stringify(brief, null, 1));
console.log('wrong accepted:', JSON.stringify(wrongAcceptedCases.slice(0, 12), null, 1));
