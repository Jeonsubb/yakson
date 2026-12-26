// Runs the shipped pipeline (same models, same JavaScript) over an evaluation set and reports what
// matters for safety: how often a medicine is read correctly, how often the app asks instead of
// guessing, and how often it silently accepts the wrong medicine.
//
//   node eval/run-eval.mjs --set eval/out/test --models models [--report eval/RESULTS.json]
//
// The networks' output is cached next to the photos, so a second run only repeats the matching.

import fs from 'node:fs';
import path from 'node:path';
import { Registry, ingredientGroup } from '../src/core/matcher.js';
import { DurEngine } from '../src/core/dur.js';
import { readBag } from '../src/core/bag.js';
import { readHeader } from '../src/core/header.js';
import { readSet, loadAlphabet } from './lib/read-set.mjs';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((s) => { const [k, ...v] = s.trim().split(' '); return [k, v.join(' ') || true]; }));
const setDir = args.set || 'eval/out/test';
const modelDir = args.models || 'models';
const root = new URL('..', import.meta.url).pathname;
const options = args.options ? JSON.parse(args.options) : {};
const load = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

if (!args.nomodel) options.model = JSON.parse(fs.readFileSync(args.model || path.join(root, 'data/matcher-model.json'), 'utf8'));
options.alphabet = loadAlphabet(modelDir);
const registry = new Registry(load('data/registry.json'), options);
const ingredients = load('data/ingredients.json');
const engine = new DurEngine(load('data/dur.json'), ingredients);

const { truth, photos } = await readSet(setDir, { modelDir, processes: Number(args.processes || 6), partial: Boolean(args.partial) });

const sig = (codes) => [...new Set(codes.map(ingredientGroup))].sort().join('+');
const tally = () => ({ meds: 0, exact: 0, sameIngredient: 0, wrongStrength: 0, askedRight: 0, shownUnread: 0, missed: 0, missedOnKept: 0, wrongAccepted: 0, needlessQuestions: 0, needlessUnread: 0, bags: 0, retake: 0 });
const total = tally();
const byLevel = {}; const byTemplate = {};
const dosing = { perDose: [0, 0], timesPerDay: [0, 0], days: [0, 0] };
const wrongDose = { perDose: 0, timesPerDay: 0, days: 0 };
const header = { age: [0, 0, 0], dispensed: [0, 0, 0], pharmacy: [0, 0, 0], phone: [0, 0, 0] };
const findings = { auto: {}, confirmed: {}, kept: {} };
const photoSentBack = new Set();
const wrong = []; const wrongStrength = []; const missedList = []; const wrongDoses = []; const reasons = {};
let msSum = 0; let matchMs = 0;

function scoreFindings(bucket, want, got) {
  const key = (f) => f.type + '|' + f.key;
  const wantKeys = new Map(want.map((f) => [key(f), f]));
  const gotKeys = new Map(got.map((f) => [key(f), f]));
  const slot = (type) => (bucket[type] ||= { tp: 0, fn: 0, fp: 0 });
  for (const [k, f] of wantKeys) slot(f.type)[gotKeys.has(k) ? 'tp' : 'fn']++;
  for (const [k, f] of gotKeys) if (!wantKeys.has(k)) slot(f.type).fp++;
}
const keyed = (result, meds) => result.findings.map((f) => ({
  type: f.type,
  key: f.meds.map((id) => meds.find((m) => m.id === id).sig).sort().join('&') + (f.ingredientKo ? '|' + f.ingredientKo : ''),
}));
const letters = (s) => s.normalize('NFKC').replace(/[^가-힣a-z0-9]/gi, '');
/** Does an unread line on screen show (part of) this printed name? */
function sameLine(text, printed) {
  const a = letters(text); const b = letters(printed);
  if (!a || !b) return false;
  let common = 0;
  for (let i = 0; i + 2 <= b.length; i++) if (a.includes(b.slice(i, i + 2))) common++;
  return common >= Math.max(1, (b.length - 1) * 0.3);
}

for (const c of truth.cases) {
  const trueMeds = []; const autoMeds = []; const confirmedMeds = [];
  c.bags.forEach((bag, bagIndex) => {
    const read = photos[bag.file];
    msSum += read.ms;
    const t0 = performance.now();
    const { meds, unread, quality, rows } = readBag(read.boxes, registry);
    matchMs += performance.now() - t0;
    const buckets = [total, (byLevel[bag.levelName] ||= tally()), (byTemplate[bag.template] ||= tally())];
    const add = (field, n = 1) => { for (const b of buckets) b[field] += n; };
    add('bags'); add('meds', bag.meds.length); if (quality.retake) { add('retake'); photoSentBack.add(bag.file); }

    const head = readHeader(rows);
    const headTruth = { age: bag.template === 'table' || bag.template === 'list' ? c.patient.age : null, dispensed: bag.date, pharmacy: bag.pharmacy, phone: bag.phone };
    for (const [k, want] of Object.entries(headTruth)) { if (want === null) continue; header[k][1]++; if (head[k] === want) header[k][0]++; else if (head[k] !== undefined && head[k] !== null && head[k] !== '') header[k][2]++; }

    const left = bag.meds.map((m) => ({ ...m, sig: sig(m.codes), taken: false }));
    const printsDose = bag.template !== 'front';
    left.forEach((m, i) => trueMeds.push({ id: `${bagIndex}:${i}`, sig: m.sig, codes: m.codes, perDay: printsDose ? m.perDose * m.timesPerDay : undefined, days: m.days }));

    const order = [...meds].sort((a, b) => (b.match.status === 'accepted') - (a.match.status === 'accepted'));
    order.forEach((med, k) => {
      const m = med.match;
      const id = `${bagIndex}:p${k}`;
      const perDay = med.dosing.perDay; const days = med.dosing.days;
      if (m.status === 'accepted') {
        // When the strength is not legible, or two products carry the very same name, the app checks every
        // variant. That is right as long as the true ingredient codes are among those checked.
        const hit = left.find((t) => !t.taken && t.productId === m.product.id) || left.find((t) => !t.taken && t.sig === sig(m.codes)) || left.find((t) => !t.taken && registry.products[t.productId].family === m.product.family && t.codes.every((x) => m.codes.includes(x)));
        // warnings are compared medicine by medicine, so a correctly read one goes by its true identity
        const entry = { id, sig: hit ? hit.sig : sig(m.codes), codes: m.codes, perDay, days };
        autoMeds.push(entry); confirmedMeds.push(entry);
        if (hit) {
          hit.taken = true;
          add(hit.productId === m.product.id ? 'exact' : 'sameIngredient');
          if (!hit.codes.some((x) => m.codes.includes(x))) { add('wrongStrength'); wrongStrength.push({ file: bag.file, printed: hit.printed, read: med.text, accepted: m.product.name }); }
          const field = (name, got, want) => { dosing[name][1]++; if (got === want) dosing[name][0]++; else if (got !== undefined) { wrongDose[name]++; wrongDoses.push({ file: bag.file, level: bag.levelName, template: bag.template, retake: quality.retake, name: hit.printed, field: name, got, want, lines: rows.map((r) => r.text) }); } };
          if (printsDose) field('perDose', med.dosing.perDose, hit.perDose);
          field('timesPerDay', med.dosing.timesPerDay, hit.timesPerDay);
          field('days', med.dosing.days, hit.days);
        } else {
          add('wrongAccepted');
          wrong.push({ file: bag.file, level: bag.levelName, read: med.text, accepted: m.product.name, probability: +m.probability.toFixed(3), evidence: +m.evidence.toFixed(2), lead: +m.lead.toFixed(2), confidence: +m.confidence.toFixed(3), printed: bag.meds.map((x) => x.printed) });
        }
      } else {
        reasons[m.reason] = (reasons[m.reason] || 0) + 1;
        const offered = [m.product, ...m.alternatives.slice(0, 3).map((a) => a.product)];
        const hit = left.find((t) => !t.taken && offered.some((p) => p.id === t.productId || (p.codes.length && sig(p.codes) === t.sig)));
        if (hit) {
          hit.taken = true; add('askedRight');
          confirmedMeds.push({ id, sig: hit.sig, codes: hit.codes, perDay, days }); // the user taps the right suggestion
        } else {
          const line = left.find((t) => !t.taken && sameLine(med.text, t.printed));
          if (line) { line.taken = true; add('shownUnread'); } else add('needlessQuestions');
        }
      }
    });
    for (const u of unread) {
      // a line whose name is illegible is still recognisably this medicine's line by its three amounts
      const amounts = (t) => u.dosing && u.dosing.perDose === t.perDose && u.dosing.timesPerDay === t.timesPerDay && u.dosing.days === t.days;
      const hit = left.find((t) => !t.taken && sameLine(u.text, t.printed)) || left.find((t) => !t.taken && amounts(t));
      if (hit) { hit.taken = true; add('shownUnread'); } else add('needlessUnread');
    }
    for (const t of left) if (!t.taken) { add('missed'); if (!quality.retake) add('missedOnKept'); missedList.push({ file: bag.file, level: bag.levelName, template: bag.template, retake: quality.retake, printed: t.printed, name: t.name, lines: rows.map((r) => r.text) }); }
  });
  const profile = { ageYears: c.patient.age };
  const want = keyed(engine.check(trueMeds, profile), trueMeds);
  // the bags a user would keep: nobody is shown a result for a photo the app sent back
  const kept = c.bags.every((bag) => !photoSentBack.has(bag.file));
  if (kept) scoreFindings(findings.kept, want, keyed(engine.check(confirmedMeds, profile), confirmedMeds));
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
  bags: t.bags, medicines: t.meds, photosSentBack: t.retake,
  acceptedCorrect: +pct(t.exact + t.sameIngredient, t.meds).toFixed(1), ofWhichExactProduct: +pct(t.exact, t.meds).toFixed(1),
  askedWithRightAnswerOffered: +pct(t.askedRight, t.meds).toFixed(1), shownAsUnreadLine: +pct(t.shownUnread, t.meds).toFixed(1),
  missedWithoutAWord: +pct(t.missed, t.meds).toFixed(1), missedCount: t.missed, missedOnPhotosNotSentBack: t.missedOnKept,
  rightMedicineWrongStrength: t.wrongStrength, wrongAccepted: t.wrongAccepted, wrongAcceptedPer100Medicines: +pct(t.wrongAccepted, t.meds).toFixed(2), needlessQuestions: t.needlessQuestions + t.needlessUnread,
});
const sum = (bucket) => Object.values(bucket).reduce((a, b) => ({ tp: a.tp + b.tp, fn: a.fn + b.fn, fp: a.fp + b.fp }), { tp: 0, fn: 0, fp: 0 });
const pr = (b) => ({ ...b, recall: +pct(b.tp, b.tp + b.fn).toFixed(1), precision: +pct(b.tp, b.tp + b.fp).toFixed(1) });
const { model: usedModel, alphabet, ...usedOptions } = registry.opt;
const report = {
  set: path.basename(setDir), split: truth.split, seed: truth.seed, cases: truth.cases.length, productPool: truth.pool,
  matcher: { ...usedOptions, acceptAt: usedModel ? usedModel.acceptAt : null, askAt: usedModel ? usedModel.askAt : null },
  overall: row(total),
  wrongAcceptedPercentInterval95: wilson(total.wrongAccepted, total.meds).map((v) => +(100 * v).toFixed(2)),
  byPhotoQuality: Object.fromEntries(Object.entries(byLevel).map(([k, v]) => [k, row(v)])),
  byLayout: Object.fromEntries(Object.entries(byTemplate).map(([k, v]) => [k, row(v)])),
  whyItAsked: reasons,
  dosingReadCorrectly: Object.fromEntries(Object.entries(dosing).map(([k, [ok, n]]) => [k, { correct: ok, of: n, percent: +pct(ok, n).toFixed(1), wrongValue: wrongDose[k] }])),
  headerReadCorrectly: Object.fromEntries(Object.entries(header).map(([k, [ok, n, bad]]) => [k, { correct: ok, of: n, percent: +pct(ok, n).toFixed(1), wrongValue: bad }])),
  warnings: {
    withoutAnyConfirmation: { all: pr(sum(findings.auto)), byType: Object.fromEntries(Object.entries(findings.auto).map(([k, v]) => [k, pr(v)])) },
    afterAnsweringTheQuestions: { all: pr(sum(findings.confirmed)), byType: Object.fromEntries(Object.entries(findings.confirmed).map(([k, v]) => [k, pr(v)])) },
  },
  warningsWhenEveryPhotoWasGoodEnough: { all: pr(sum(findings.kept)), byType: Object.fromEntries(Object.entries(findings.kept).map(([k, v]) => [k, pr(v)])) },
  secondsPerPhotoInNode: +(msSum / 1000 / total.bags).toFixed(2), matchingMsPerPhoto: +(matchMs / total.bags).toFixed(0),
  wrongAcceptedCases: wrong, wrongStrengthCases: wrongStrength,
};
if (args.report) fs.writeFileSync(args.report, JSON.stringify(report, null, 1) + '\n');
if (args.misses) fs.writeFileSync(args.misses, JSON.stringify(missedList, null, 1));
if (args.doses) fs.writeFileSync(args.doses, JSON.stringify(wrongDoses, null, 1));
const { wrongAcceptedCases, wrongStrengthCases, ...brief } = report;
console.log(JSON.stringify(brief, null, 1));
console.log('wrong accepted:', JSON.stringify(wrongAcceptedCases.slice(0, 12), null, 1));
console.log('wrong strength:', JSON.stringify(wrongStrengthCases.slice(0, 12), null, 1));
