// Everything heavy happens here, off the main thread: the two networks, the registry lookup and the
// rule engine. The page sends pixels in and gets medicines and findings back. There is no server.

import * as ort from '../vendor/ort.wasm.min.mjs';
import { createOcr } from './ocr/pipeline.js';
import { Alphabet } from './core/lattice.js';
import { Registry } from './core/matcher.js';
import { DurEngine } from './core/dur.js';
import { readBag } from './core/bag.js';
import { readHeader } from './core/header.js';
import { allIngredients, joinParts } from './core/ingredients.js';
import { findProducts } from './find.js';
import { askForLess } from './memory.js';

askForLess();

const base = new URL('..', import.meta.url);
const FILES = [
  ['registry', 'data/registry.json', 3963139], ['dur', 'data/dur.json', 1261049], ['ingredients', 'data/ingredients.json', 709064],
  ['notes', 'data/notes.en.json', 327078], ['model', 'data/matcher-model.json', 1881], ['aliases', 'data/aliases.json', 5898],
  ['dict', 'models/rec_korean_dict.txt', 47451], ['det', 'models/det.onnx', 4819576], ['rec', 'models/rec_korean.onnx', 13401252],
];

let ocr = null;
let registry = null;
let engine = null;
let ingredients = null;
let notes = null;
let aliases = null;
let ready = null;
let limitNames = null; // Korean ingredient name in the daily-limit table -> English

const post = (message, transfer) => self.postMessage(message, transfer || []);

async function fetchCounted(path, onBytes) {
  const res = await fetch(new URL(path, base));
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  if (!res.body) { const buffer = await res.arrayBuffer(); onBytes(buffer.byteLength); return buffer; }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); size += value.length; onBytes(value.length);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out.buffer;
}

/** Does this browser let a worker start helper threads that share memory? Some start them and never load their script. */
function helpersWork() {
  if (!self.crossOriginIsolated) return Promise.resolve(false);
  return new Promise((resolve) => {
    const helper = new Worker(new URL('./helper.js', import.meta.url), { type: 'module' });
    const answer = (yes) => { helper.terminate(); resolve(yes); };
    helper.onmessage = () => answer(true);
    helper.onerror = () => answer(false);
    helper.postMessage(new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }));
  }).catch(() => false);
}

const within = (ms, promise, otherwise) => Promise.race([promise, new Promise((resolve) => { setTimeout(resolve, ms, otherwise); })]);

async function load({ cores }) {
  const helpers = cores ? Promise.resolve(false) : helpersWork(); // finds out while the files are loading
  const total = FILES.reduce((s, f) => s + f[2], 0);
  let done = 0;
  let last = 0;
  const report = (n) => { done += n; if (done - last > 200000) { last = done; post({ type: 'progress', stage: 'loading', done: Math.min(done, total), total }); } };
  const got = {};
  const text = new TextDecoder();
  await Promise.all(FILES.map(async ([key, path]) => { got[key] = await fetchCounted(path, report); }));
  post({ type: 'progress', stage: 'starting', done: total, total });

  const json = (key) => JSON.parse(text.decode(got[key]));
  ort.env.wasm.wasmPaths = new URL('vendor/', base).href;
  ort.env.wasm.numThreads = cores || ((await within(4000, helpers, false)) ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1);
  ort.env.logLevel = 'error';
  ocr = await createOcr({ ort, detModel: new Uint8Array(got.det), recModel: new Uint8Array(got.rec), dictText: text.decode(got.dict), sessionOptions: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' } });
  ingredients = json('ingredients');
  notes = json('notes');
  aliases = json('aliases');
  registry = new Registry(json('registry'), { alphabet: new Alphabet(ocr.dict), model: json('model') });
  engine = new DurEngine(json('dur'), ingredients);
  limitNames = englishLimitNames();
  post({ type: 'progress', stage: 'ready', threads: ort.env.wasm.numThreads, products: registry.products.length });
}

const partsCache = new Map();
/** The English ingredient names behind one code. */
function partsOf(code) {
  let parts = partsCache.get(code);
  if (!parts) partsCache.set(code, (parts = allIngredients(ingredients[code], (engine.dur.dose[code] || []).map(([ko]) => limitNames[ko]).filter(Boolean))));
  return parts;
}

// Ingredients of the daily-limit table that are only sold in combinations.
const COMBINED_ONLY = { 에제티미브: 'ezetimibe', 리나글립틴: 'linagliptin', 글리벤클라미드: 'glibenclamide', 로베글리타존황산염: 'lobeglitazone', 엔타카폰: 'entacapone', 카페인무수물: 'caffeine', 삭사글립틴: 'saxagliptin', 레보도파: 'levodopa', 히드로클로로티아지드: 'hydrochlorothiazide', 옥시코돈염산염: 'oxycodone', 알로글립틴: 'alogliptin', 트리플루리딘: 'trifluridine', 파마브롬: 'pamabrom' };

/** The daily-limit table names ingredients in Korean only; products that contain nothing else give the English name. */
function englishLimitNames() {
  const out = { ...COMBINED_ONLY };
  for (const [code, list] of Object.entries(engine.dur.dose)) {
    if (list.length !== 1 || out[list[0][0]]) continue;
    const parts = allIngredients(ingredients[code]);
    if (parts.length === 1) out[list[0][0]] = parts[0];
  }
  return out;
}

/** "에페신정(에페리손염산염)(수출명:에페잔정(Epezantablet))": without the export name, and without any brackets. */
function plainNames(name) {
  const at = name.search(/[([]수출명/);
  let official = name;
  if (at >= 0) {
    let depth = 0; let end = at;
    for (; end < name.length; end++) { if ('(['.includes(name[end])) depth++; if (')]'.includes(name[end]) && --depth === 0) break; }
    official = name.slice(0, at) + name.slice(end + 1);
  }
  let short = official;
  for (let prev = null; prev !== short;) { prev = short; short = short.replace(/\([^()]*\)|\[[^[\]]*\]/g, ''); }
  return { name: official.trim(), short: short.trim() || official.trim() };
}

function publicProduct(p) {
  const codes = p.codes;
  // one name may stand for several strengths, which share their ingredients
  const names = [...new Map(codes.map((code) => { const text = joinParts(partsOf(code)); return [text, text]; })).keys()].filter(Boolean);
  const inBrackets = p.name.match(/\(([^()]*[가-힣][^()]*)\)/);
  return {
    id: p.id, ...plainNames(p.name), maker: p.maker,
    codes, ingredientEn: names.slice(0, 2).join(' / ') || (inBrackets && limitNames[inBrackets[1]]) || '', ingredientKo: inBrackets ? inBrackets[1] : '', classNo: codes.length && ingredients[codes[0]] ? ingredients[codes[0]][2] : '', checkable: codes.length > 0, ended: p.ended,
  };
}

const publicMatch = (m) => ({
  status: m.status, reason: m.reason, probability: m.probability, evidence: m.evidence, lead: m.lead, confidence: m.confidence, read: m.read,
  strengthRead: m.strengthRead, strengthOther: m.strengthOther, codes: m.codes, product: publicProduct(m.product),
  alternatives: m.alternatives.slice(0, 4).map((a) => ({ product: publicProduct(a.product), evidence: a.evidence })),
});

async function read({ image }) {
  const img = { data: new Uint8ClampedArray(image.data), width: image.width, height: image.height };
  const out = await ocr.read(img, (p) => post({ type: 'progress', ...p, job: 'read' }));
  const t = performance.now();
  const bag = readBag(out.boxes, registry);
  const matching = performance.now() - t;
  return {
    size: out.size, turned: out.turned, quality: bag.quality, header: readHeader(bag.rows, { today: new Date() }), bagDosing: bag.bagDosing,
    lines: out.boxes.map((b) => ({ quad: b.quad, text: b.text, confidence: b.confidence })),
    meds: bag.meds.map((m) => ({ quad: m.quad, box: m.box, text: m.text, dosing: m.dosing, match: publicMatch(m.match) })),
    unread: bag.unread.map((u) => ({ quad: u.quad, box: u.box, text: u.text, dosing: u.dosing })),
    timing: { ...out.timing, matching },
  };
}

function check({ meds, profile }) {
  const out = engine.check(meds, profile);
  for (const f of out.findings) {
    if (f.ingredientKo) f.ingredientEn = limitNames[f.ingredientKo] || '';
    if (f.reasonKo) {
      if (f.type === 'contraindicated_pair') f.reasonEn = notes.reasons[f.reasonIndex];
      else if (f.type === 'dose_over' || f.type === 'dose_shared') f.reasonEn = notes.doseNotes[engine.dur.doseNotes.indexOf(f.reasonKo)] || '';
      else { const i = engine.dur.details.indexOf(f.reasonKo); f.reasonEn = i >= 0 ? notes.details[i] : ''; }
    }
    if (f.classKo) f.classEn = notes.dupClasses[f.classKo] || f.classKo;
  }
  return out;
}

const search = ({ query }) => findProducts(query, { registry, aliases: aliases.names, englishOf: partsOf }).map(publicProduct);

const handlers = { init: (options) => { ready ||= load(options); return ready; }, read, check, search };

self.onmessage = async ({ data }) => {
  const { id, type, ...payload } = data;
  try {
    if (type !== 'init') await ready;
    const result = await handlers[type](payload);
    post({ type: 'result', id, result: result === undefined ? null : result });
  } catch (error) {
    post({ type: 'error', id, message: String((error && error.message) || error) });
  }
};
