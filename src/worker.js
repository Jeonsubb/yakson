// Everything heavy happens here, off the main thread: the two networks, the registry lookup and the
// rule engine. The page sends pixels in and gets medicines and findings back. There is no server.

import * as ort from '../vendor/ort.wasm.min.mjs';
import { createOcr } from './ocr/pipeline.js';
import { Alphabet } from './core/lattice.js';
import { Registry } from './core/matcher.js';
import { DurEngine } from './core/dur.js';
import { readBag } from './core/bag.js';
import { readHeader } from './core/header.js';

const base = new URL('..', import.meta.url);
const FILES = [
  ['registry', 'data/registry.json', 3963139], ['dur', 'data/dur.json', 1261049], ['ingredients', 'data/ingredients.json', 709064],
  ['notes', 'data/notes.en.json', 327078], ['model', 'data/matcher-model.json', 1881], ['aliases', 'data/aliases.json', 4314],
  ['dict', 'models/rec_korean_dict.txt', 47451], ['det', 'models/det.onnx', 4819576], ['rec', 'models/rec_korean.onnx', 13401252],
];

let ocr = null;
let registry = null;
let engine = null;
let ingredients = null;
let notes = null;
let aliases = null;
let ready = null;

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

async function load() {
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
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  ort.env.logLevel = 'error';
  ocr = await createOcr({ ort, detModel: new Uint8Array(got.det), recModel: new Uint8Array(got.rec), dictText: text.decode(got.dict), sessionOptions: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' } });
  ingredients = json('ingredients');
  notes = json('notes');
  aliases = json('aliases');
  registry = new Registry(json('registry'), { alphabet: new Alphabet(ocr.dict), model: json('model') });
  engine = new DurEngine(json('dur'), ingredients);
  post({ type: 'progress', stage: 'ready', threads: ort.env.wasm.numThreads, products: registry.products.length });
}

/** "amlodipine besylate (as amlodipine)" -> "amlodipine" */
function plainIngredient(code) {
  const { en, ko } = engine.ingredientName(code);
  const as = en.match(/\(as ([^)]+)\)/);
  const name = (as ? as[1] : en).replace(/\s+/g, ' ').trim();
  return { en: name, ko };
}

function publicProduct(p) {
  const codes = p.codes;
  const seen = new Set();
  const names = [];
  for (const c of codes) { const n = plainIngredient(c); const key = n.en || n.ko; if (key && !seen.has(key)) { seen.add(key); names.push(n); } }
  const inBrackets = p.name.match(/\(([^()]*[가-힣][^()]*)\)/);
  return {
    id: p.id, name: p.name.replace(/\[[^\]]*\]/g, '').replace(/\(수출명[^)]*\)/g, ''), short: p.name.replace(/\([^()]*\)|\[[^\]]*\]/g, '').trim(), maker: p.maker,
    codes, ingredientEn: names.length ? names.map((n) => n.en).filter(Boolean).join(' / ') : '', ingredientKo: inBrackets ? inBrackets[1] : '', classNo: codes.length && ingredients[codes[0]] ? ingredients[codes[0]][2] : '', checkable: codes.length > 0, ended: p.ended,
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
    if (f.reasonKo) {
      if (f.type === 'contraindicated_pair') f.reasonEn = notes.reasons[f.reasonIndex];
      else if (f.type === 'dose_over' || f.type === 'dose_shared') f.reasonEn = notes.doseNotes[engine.dur.doseNotes.indexOf(f.reasonKo)] || '';
      else { const i = engine.dur.details.indexOf(f.reasonKo); f.reasonEn = i >= 0 ? notes.details[i] : ''; }
    }
    if (f.classKo) f.classEn = notes.dupClasses[f.classKo] || f.classKo;
  }
  return out;
}

function search({ query }) {
  const q = String(query).trim().toLowerCase();
  const names = [];
  // English shelf names that people actually type ("tylenol") -> the Korean registered name
  for (const [en, ko] of Object.entries(aliases.names)) if (q.length >= 3 && en.startsWith(q)) names.push(...ko);
  const found = [];
  const seen = new Set();
  const add = (list) => { for (const p of list) if (!seen.has(p.id)) { seen.add(p.id); found.push(p); } };
  for (const ko of names) add(registry.search(ko, ingredients, 6));
  add(registry.search(query, ingredients, 12));
  return found.slice(0, 12).map(publicProduct);
}

const handlers = { init: () => { ready ||= load(); return ready; }, read, check, search };

self.onmessage = async ({ data }) => {
  const { id, type, ...payload } = data;
  try {
    if (type !== 'init') { ready ||= load(); await ready; }
    const result = await handlers[type](payload);
    post({ type: 'result', id, result: result === undefined ? null : result });
  } catch (error) {
    post({ type: 'error', id, message: String((error && error.message) || error) });
  }
};
