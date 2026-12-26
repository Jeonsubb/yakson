import { h, mount } from './h.js';
import { t, setLang, lang, formatDate, number } from './i18n.js';
import { loadPhoto, pixels, turn, toUrl, strip } from './photo.js';
import { buildSchedule, defaultSlots } from '../core/dosing.js';
import { daysPastSupply, differentPeople } from '../core/header.js';
import { canSpeak, speak, hush, whenVoicesChange } from './speak.js';

// ---------------------------------------------------------------- the worker

let started = null; // resolves to the worker
const waiting = new Map();
let callId = 0;
let onReadProgress = null;

async function call(type, payload = {}, transfer = []) {
  const worker = await started;
  return new Promise((resolve, reject) => {
    const id = ++callId;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, type, ...payload }, transfer);
  });
}
function onMessage({ data }) {
  if (data.type === 'progress') { if (onReadProgress) onReadProgress(data); return; }
  const w = waiting.get(data.id);
  waiting.delete(data.id);
  if (!w) return;
  if (data.type === 'error') w.reject(new Error(data.message)); else w.resolve(data.result);
}

/**
 * The service worker keeps everything on the device and switches on multi-core WebAssembly. It takes effect
 * from the second page load, so the very first visit reloads once, before anything heavy is fetched.
 */
async function underServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  try {
    await navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url));
    if (!navigator.serviceWorker.controller) await new Promise((resolve) => { navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }); setTimeout(resolve, 5000); });
    if (!window.crossOriginIsolated && navigator.serviceWorker.controller && !sessionStorage.getItem('reloaded')) {
      sessionStorage.setItem('reloaded', '1');
      location.reload();
      await new Promise((resolve) => { setTimeout(resolve, 4000); }); // if the reload was cancelled, go on with one core
    }
  } catch { /* without it the page still works, on one core and online */ }
}

/** A worker with the networks loaded. Without `cores` it takes as many as the browser allows. */
async function launch(cores) {
  const worker = new Worker(new URL('../worker.js', import.meta.url), { type: 'module' });
  let patience;
  try {
    await new Promise((resolve, reject) => {
      worker.onerror = (e) => reject(new Error(e.message || 'worker'));
      worker.onmessage = ({ data }) => {
        if (data.type === 'error') { reject(new Error(data.message)); return; }
        if (data.type !== 'progress') return;
        state.loader = data;
        if (data.stage === 'starting' && !cores) patience = setTimeout(reject, 30000, new Error('no answer'));
        if (data.stage === 'ready') { state.ready = data; resolve(); }
        renderStatus();
      };
      worker.postMessage({ id: 0, type: 'init', cores });
    });
  } catch (error) { worker.terminate(); throw error; } finally { clearTimeout(patience); }
  worker.onmessage = onMessage;
  worker.onerror = (e) => { for (const w of waiting.values()) w.reject(new Error(e.message || 'worker')); waiting.clear(); };
  return worker;
}

async function start() {
  await underServiceWorker();
  try { return await launch(); } catch { return launch(1); } // one core is slower and reads the same
}

/** Read one photo. If the networks break down half-way, start them again on one core and try once more. */
async function readPixels(canvas) {
  const once = () => { const image = pixels(canvas); return call('read', { image }, [image.data]); };
  try { return await once(); } catch {
    const broken = await started;
    broken.terminate();
    started = launch(1);
    return once();
  }
}

// ---------------------------------------------------------------- state

const state = {
  profile: { age: '', pregnant: false, breastfeeding: false, ageFromBag: false },
  bags: [], manual: [], nextBag: 1, nextMed: 1,
  loader: null, ready: null, error: null, check: null, sheetOpen: false, reading: false, sampled: false, today: new Date(), highlight: null,
};
window.yakson = state; // handy for the tests and for anyone curious

const $ = (id) => document.getElementById(id);
const allMeds = () => [...state.bags.flatMap((b) => b.meds), ...state.manual];
const settled = (m) => m.status === 'sure' || m.status === 'set';
const bagOf = (m) => state.bags.find((b) => b.id === m.bagId);

/** What to call a medicine: the ingredient in English, the printed Korean name in Korean. */
const spoken = (m) => (lang() === 'en' && m.product.ingredientEn ? m.product.ingredientEn : m.product.short);
const longName = (m) => (lang() === 'en' && m.product.ingredientEn ? `${m.product.ingredientEn} (${m.product.short})` : m.product.short);

// ---------------------------------------------------------------- actions

let queue = Promise.resolve();

async function addPhoto(source) {
  const bag = { id: `bag${state.nextBag}`, n: state.nextBag++, status: 'queued', meds: [], unread: [], lines: [], header: {}, progress: null };
  state.bags.push(bag);
  renderBags();
  queue = queue.then(() => readPhoto(bag, source)).catch((error) => { bag.status = 'error'; bag.message = error.message; renderAll(); });
  await queue;
}

async function readPhoto(bag, source) {
  if (!state.bags.includes(bag)) return;
  bag.status = 'loading';
  let canvas = await loadPhoto(source);
  bag.url = await toUrl(canvas);
  bag.size = [canvas.width, canvas.height];
  bag.status = 'reading';
  renderBags();
  onReadProgress = (p) => { bag.progress = p; updateProgress(bag); };
  const out = await readPixels(canvas);
  onReadProgress = null;
  if (out.turned) { canvas = turn(canvas, out.turned); URL.revokeObjectURL(bag.url); bag.url = await toUrl(canvas); }
  Object.assign(bag, { status: 'done', size: out.size, header: out.header, quality: out.quality, lines: out.lines, timing: out.timing });
  bag.meds = out.meds.map((m) => ({
    id: `m${state.nextMed++}`, bagId: bag.id, status: m.match.status === 'accepted' ? 'sure' : 'ask', match: m.match,
    product: m.match.product, codes: m.match.codes, strengthRead: m.match.strengthRead, strengthOther: m.match.strengthOther, quad: m.quad, box: m.box, read: m.text,
    strip: strip(canvas, m.quad, m.box), dosing: m.dosing,
  }));
  bag.unread = out.unread.map((u) => ({ id: `m${state.nextMed++}`, bagId: bag.id, quad: u.quad, box: u.box, read: u.text, strip: strip(canvas, u.quad, u.box), dosing: u.dosing }));
  if (state.profile.age === '' && out.header.age) { state.profile.age = out.header.age; state.profile.ageFromBag = true; }
  await recheck();
}

function removeBag(bag) {
  state.bags = state.bags.filter((b) => b !== bag);
  if (bag.url) URL.revokeObjectURL(bag.url);
  if (!state.bags.length) { state.nextBag = 1; if (state.profile.ageFromBag) Object.assign(state.profile, { age: '', ageFromBag: false }); }
  recheck();
}

function settle(med, product, codes) {
  med.product = product;
  med.codes = codes || product.codes;
  med.status = 'set';
  recheck();
}

function drop(med) {
  const bag = bagOf(med);
  if (bag) { bag.meds = bag.meds.filter((m) => m !== med); bag.unread = bag.unread.filter((m) => m !== med); }
  state.manual = state.manual.filter((m) => m !== med);
  recheck();
}

function fromUnread(line, product) {
  const bag = bagOf(line);
  bag.unread = bag.unread.filter((u) => u !== line);
  bag.meds.push({ ...line, status: 'set', product, codes: product.codes, strengthRead: true, match: null });
  recheck();
}

function addByName(product) {
  state.manual.push({ id: `m${state.nextMed++}`, bagId: null, status: 'set', product, codes: product.codes, strengthRead: true, match: null, read: product.short, strip: null, dosing: { slots: [], asNeeded: false } });
  recheck();
}

function setDose(med, field, value) {
  const d = { ...med.dosing, [field]: value === '' ? undefined : Number(value) };
  if (field === 'timesPerDay') { d.slots = d.timesPerDay ? defaultSlots(d.timesPerDay) : []; delete d.notDaily; }
  med.dosing = d;
  recheck();
}

async function recheck() {
  const meds = allMeds().filter(settled).map((m) => ({
    id: m.id, name: m.product.name, codes: m.codes, days: m.dosing.days,
    // no daily total when the amount per tablet, or the number per day, is not known
    perDay: !m.strengthOther && !m.dosing.notDaily && m.dosing.perDose !== undefined && m.dosing.timesPerDay !== undefined ? m.dosing.perDose * m.dosing.timesPerDay : undefined,
  }));
  const age = Number(state.profile.age);
  const profile = { pregnant: state.profile.pregnant, breastfeeding: state.profile.breastfeeding, ...(state.profile.age !== '' && Number.isFinite(age) ? { ageYears: age } : {}) };
  state.check = meds.length ? await call('check', { meds, profile }) : null;
  renderAll();
}

// ---------------------------------------------------------------- pieces shared by several sections

function searchBox({ label, onPick, onCancel, key, idea }) {
  const list = h('ul', { class: 'hits' });
  let token = 0;
  const input = h('input', {
    type: 'search', 'data-key': key, 'aria-label': label, placeholder: t('searchPlaceholder'), autocomplete: 'off', spellcheck: 'false',
    oninput: async () => {
      const query = input.value;
      const mine = ++token;
      if (query.trim().length < 2) { list.replaceChildren(); return; }
      const hits = await call('search', { query });
      if (mine !== token) return;
      list.replaceChildren(...(hits.length ? hits.map((p) => h('li', {}, h('button', { type: 'button', class: 'hit', onclick: () => onPick(p) }, h('b', {}, p.short), h('span', {}, p.ingredientEn || p.ingredientKo || p.maker)))) : [h('li', { class: 'none' }, t('noHits'))]));
    },
  });
  return h('div', { class: 'search' }, h('label', {}, label), h('div', { class: 'searchrow' }, input, onCancel && h('button', { type: 'button', class: 'quiet', onclick: onCancel }, t('notMedicine'))), list, idea && h('p', { class: 'idea' }, idea));
}

function doseFields(med) {
  const d = med.dosing;
  const field = (name, label, value, max) => h('label', { class: 'dose' }, h('span', {}, label), h('input', {
    type: 'number', min: '0', max: String(max), step: name === 'perDose' ? '0.5' : '1', inputmode: 'decimal', value: value === undefined ? '' : String(value), placeholder: '?', 'data-key': `${med.id}-${name}`,
    onchange: (e) => setDose(med, name, e.target.value),
  }));
  return h('div', {}, d.notDaily && h('p', { class: 'weekly' }, everyText(d.notDaily)), h('div', { class: 'doses' }, field('perDose', t('perDose'), d.perDose, 50), field('timesPerDay', t('timesADay'), d.timesPerDay, 12), field('days', t('days'), d.days, 365)));
}

const everyText = ({ times, every }) => (times === 1 ? t(`every_${every}`) : t(`every_${every}_n`, { n: times }));

const ingredientLine = (p) => (lang() === 'en' ? p.ingredientEn || p.ingredientKo : p.ingredientKo || p.ingredientEn);

/** The candidates with the evidence for each, so that a decision can be checked by eye. */
function howRead(med) {
  if (!med.match) return null;
  const { match } = med;
  const rows = [{ product: match.product, evidence: match.evidence }, ...match.alternatives].slice(0, 4);
  return h('details', { class: 'how' }, h('summary', {}, t('how')),
    h('p', {}, t('howRead', { text: match.read })),
    h('div', { class: 'scale' }, rows.map((r) => h('div', { class: 'scalerow' }, h('span', { class: 'who' }, r.product.short), h('span', { class: 'track' }, h('i', { style: `width:${Math.max(2, 100 + Math.max(-20, r.evidence) * 5)}%` })), h('span', { class: 'num' }, r.evidence > -0.05 ? '0' : r.evidence.toFixed(1).replace('-', '−'))))),
    h('p', { class: 'fine' }, t('howScale')));
}

// ---------------------------------------------------------------- sections

function renderStatus() {
  const el = $('status');
  const { loader } = state;
  if (state.error) return mount(el, h('p', { class: 'bad' }, t('error', { message: state.error })));
  if (!loader) return mount(el);
  if (loader.stage === 'loading') {
    const mb = (n) => (n / 1e6).toFixed(0);
    return mount(el, h('p', {}, t('loading', { done: mb(loader.done), total: mb(loader.total) })), h('div', { class: 'bar' }, h('i', { style: `width:${(100 * loader.done) / loader.total}%` })));
  }
  if (loader.stage === 'starting') return mount(el, h('p', {}, t('starting')), h('div', { class: 'bar' }, h('i', { style: 'width:100%' })));
  const kept = 'serviceWorker' in navigator && navigator.serviceWorker.controller;
  return mount(el, h('p', { class: 'ok' }, t(kept ? (navigator.onLine ? 'offlineReady' : 'offlineNow') : 'onlineReady')));
}

function progressText(bag) {
  const p = bag.progress;
  if (bag.status === 'queued') return t('queued');
  if (!state.ready) return state.loader && state.loader.stage === 'starting' ? t('starting') : t('waiting');
  if (!p) return t('detecting');
  if (p.stage === 'recognising') return p.done >= p.total ? t('matching') : t('reading', { done: p.done, total: p.total });
  return t('detecting');
}
function updateProgress(bag) {
  const el = document.querySelector(`[data-progress="${bag.id}"]`);
  if (!el) return;
  el.querySelector('p').textContent = progressText(bag);
  const p = bag.progress;
  el.querySelector('i').style.width = p && p.stage === 'recognising' ? `${10 + (90 * p.done) / p.total}%` : '8%';
}

function renderIntro() {
  mount($('intro'), h('h1', {}, t('h1')), h('p', { class: 'lead' }, t('lead')), h('p', { class: 'gap' }, t('gap')));
  $('langswitch').textContent = t('langName');
  mount($('person'),
    h('h2', {}, t('person')),
    h('label', { class: 'cell' }, h('span', {}, t('age')), h('input', { type: 'number', min: '0', max: '115', inputmode: 'numeric', value: String(state.profile.age), 'data-key': 'age', onchange: (e) => { state.profile.age = e.target.value; state.profile.ageFromBag = false; recheck(); } }), h('em', {}, state.profile.ageFromBag ? t('ageFromBag') : t('years'))),
    ['pregnant', 'breastfeeding'].map((k) => h('label', { class: 'cell tick' }, h('input', { type: 'checkbox', checked: state.profile[k], onchange: (e) => { state.profile[k] = e.target.checked; recheck(); } }), h('span', {}, t(k)))));
}

function photoFigure(bag) {
  if (!bag.url) return h('div', { class: 'photo empty' });
  const [w, hgt] = bag.size;
  const pts = (q) => q.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');
  const quadOf = (m) => m.quad || [[m.box[0], m.box[1]], [m.box[2], m.box[1]], [m.box[2], m.box[3]], [m.box[0], m.box[3]]];
  return h('figure', { class: 'photo', style: `aspect-ratio:${w}/${hgt}` },
    h('img', { src: bag.url, alt: t('bag', { n: bag.n }), width: w, height: hgt }),
    h('svg', { viewBox: `0 0 ${w} ${hgt}`, 'aria-hidden': 'true' },
      bag.lines.map((l) => h('polygon', { class: 'line', points: pts(l.quad) })),
      bag.unread.map((u) => h('polygon', { class: 'line unread', points: pts(quadOf(u)) })),
      bag.meds.map((m) => h('polygon', { class: `line ${m.status === 'ask' ? 'ask' : 'med'}`, 'data-med': m.id, points: pts(quadOf(m)) }))));
}

function hover(med, on) {
  for (const el of document.querySelectorAll(`polygon[data-med="${med.id}"]`)) el.classList.toggle('on', on);
}

function medRow(med) {
  const p = med.product;
  const ingredient = ingredientLine(p);
  return h('li', { class: 'med', onmouseenter: () => hover(med, true), onmouseleave: () => hover(med, false) },
    h('div', { class: 'medtext' },
      med.strip && h('img', { class: 'strip', src: med.strip, alt: '' }), // the name stands right below it
      h('b', { class: 'name', lang: 'ko' }, p.short),
      ingredient && h('div', { class: 'ing' }, ingredient),
      med.strengthOther ? h('p', { class: 'fine warn' }, t('strengthOther', { s: med.strengthOther })) : !med.strengthRead && h('p', { class: 'fine' }, t('strengthUnread')),
      !p.checkable && h('p', { class: 'fine warn' }, t('uncheckable', { names: p.short }))),
    doseFields(med),
    h('button', { type: 'button', class: 'x', 'aria-label': `${t('remove')} ${p.short}`, title: t('remove'), onclick: () => drop(med) }, '×'),
    howRead(med));
}

function question(med) {
  const { match } = med;
  const options = [match.product, ...match.alternatives.map((a) => a.product)].slice(0, 4);
  if (med.typing) {
    return h('li', { class: 'ask' }, h('img', { class: 'strip', src: med.strip, alt: med.read }),
      searchBox({ label: t('typeIt'), key: `${med.id}-type`, onPick: (p) => settle(med, p), onCancel: () => drop(med) }));
  }
  return h('li', { class: 'ask', onmouseenter: () => hover(med, true), onmouseleave: () => hover(med, false) },
    h('h4', {}, t('askTitle')), h('img', { class: 'strip', src: med.strip, alt: med.read }),
    h('p', { class: 'fine' }, t(`reason_${match.reason}`), ' ', t('askHelp')),
    h('div', { class: 'options' }, options.map((p, i) => h('button', { type: 'button', class: 'option', onclick: () => settle(med, p, i === 0 ? med.codes : p.codes) }, h('b', { lang: 'ko' }, p.short), h('span', {}, ingredientLine(p) || p.maker))),
      h('button', { type: 'button', class: 'option other', onclick: () => { med.typing = true; renderBags(); } }, t('noneOfThese'))));
}

const unreadLine = (line) => h('li', { class: 'ask unreadline' }, h('h4', {}, t('unreadTitle')), h('img', { class: 'strip', src: line.strip, alt: line.read }), h('p', { class: 'fine' }, t('unreadHelp')),
  searchBox({ label: t('typeIt'), key: `${line.id}-type`, onPick: (p) => fromUnread(line, p), onCancel: () => drop(line) }));

/** Days for which a bag was dispensed, and how long ago they ended when the rest must be a leftover. */
function supply(bag) {
  const days = Math.max(0, ...bag.meds.map((m) => m.dosing.days || 0));
  const past = daysPastSupply(bag.header, days, state.today);
  return { days, past: past !== null && past > 3 ? past : 0 };
}

function bagSheet(bag) {
  const { header } = bag;
  const { days, past } = supply(bag);
  const busy = bag.status !== 'done' && bag.status !== 'error';
  return h('article', { class: 'sheet bag', id: bag.id },
    h('header', {},
      h('h3', {}, t('bag', { n: bag.n }), header.pharmacy && h('span', { lang: 'ko' }, header.pharmacy)),
      h('p', { class: 'meta' }, header.dispensed && t('dispensed', { date: formatDate(header.dispensed) }), header.dispensed && days ? ' ' : null, days ? t('forDays', { days }) : null),
      past > 0 && h('p', { class: 'stampnote' }, t('leftover', { n: past })),
      h('button', { type: 'button', class: 'quiet', onclick: () => removeBag(bag) }, t('removeBag'))),
    h('div', { class: 'bagbody' },
      photoFigure(bag),
      h('div', { class: 'list' },
        busy && h('div', { class: 'progress', 'data-progress': bag.id, role: 'status' }, h('p', {}, progressText(bag)), h('div', { class: 'bar' }, h('i', { style: 'width:4%' }))),
        bag.status === 'error' && h('p', { class: 'bad' }, t('error', { message: bag.message })),
        bag.status === 'done' && bag.quality.retake && (bag.meds.length || bag.unread.length) ? h('p', { class: 'notice' }, t('retake')) : null,
        bag.status === 'done' && !bag.meds.length && !bag.unread.length && h('p', { class: 'notice' }, t('nothingRead')),
        h('ul', { class: 'meds' }, bag.meds.map((m) => (m.status === 'ask' ? question(m) : medRow(m))), bag.unread.map(unreadLine)))));
}

function renderBags() {
  const add = h('div', { class: 'add' },
    h('label', { class: 'button primary camera' }, t('photo'), h('input', { type: 'file', accept: 'image/*', capture: 'environment', onchange: pick })),
    h('label', { class: 'button choose' }, t('choose'), h('input', { type: 'file', accept: 'image/*', multiple: true, onchange: pick })),
    !state.bags.length && h('button', { type: 'button', class: 'button', id: 'sample', onclick: loadSamples }, t('sample')),
    h('p', { class: 'fine' }, t('privacy')));
  const byName = h('div', { class: 'sheet manual' },
    state.manual.length ? h('ul', { class: 'meds' }, state.manual.map(medRow)) : null,
    searchBox({ label: t('byName'), key: 'byname', onPick: addByName, idea: state.sampled && !state.manual.length ? t(allMeds().some((m) => m.status === 'ask') ? 'ideaAsk' : 'idea') : null }));
  mount($('bags'), state.bags.map(bagSheet), add, byName);
}

async function pick(e) {
  const files = [...e.target.files];
  e.target.value = '';
  for (const f of files) addPhoto(f);
}

const SAMPLES = [1, 2, 3].map((n) => new URL(`../../samples/bag${n}.jpg`, import.meta.url));
async function loadSamples() {
  state.sampled = true;
  for (const url of SAMPLES) addPhoto(await (await fetch(url)).blob());
}

// ---------------------------------------------------------------- the check

/** Several findings about the same medicines become one card, worst first. */
function cards() {
  const out = new Map();
  const add = (f) => {
    const key = [...f.meds].sort().join('+') || f.type;
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(f);
  };
  for (const f of (state.check && state.check.findings) || []) add(f);
  for (const bag of state.bags) {
    const { days, past } = supply(bag);
    if (bag.status === 'done' && past) add({ type: 'leftover', severity: 'note', meds: [], bag, days, past, key: bag.id });
  }
  for (const m of allMeds()) if (settled(m) && m.product.ended) add({ type: 'ended', severity: 'caution', meds: [m.id], date: m.product.ended });
  const done = state.bags.filter((b) => b.status === 'done');
  for (let i = 0; i < done.length; i++) for (let j = i + 1; j < done.length; j++) if (differentPeople(done[i].header, done[j].header)) add({ type: 'people', severity: 'caution', meds: [], pair: [done[i], done[j]] });
  const rank = { stop: 0, caution: 1, note: 2 };
  return [...out.values()].map((list) => {
    // "two of a kind" adds nothing once the same pair is listed for the same ingredient or an exceeded limit
    const types = new Set(list.map((f) => f.type));
    const kept = list.filter((f) => !(types.has('dose_over') && ['same_ingredient', 'duplicate_class', 'dose_shared'].includes(f.type)) && !(types.has('same_ingredient') && f.type === 'duplicate_class') && !(types.has('dose_shared') && f.type === 'duplicate_class'));
    kept.sort((a, b) => rank[a.severity] - rank[b.severity]);
    return { severity: kept[0].severity, findings: kept, meds: [...new Set(kept.flatMap((f) => f.meds))].map((id) => allMeds().find((m) => m.id === id)).filter(Boolean) };
  }).sort((a, b) => rank[a.severity] - rank[b.severity]);
}

function describe(f, meds) {
  const [a, b] = f.meds.map((id) => meds.find((m) => m.id === id)).filter(Boolean);
  const names = { a: a ? longName(a) : '', b: b ? longName(b) : '' };
  const ing = f.ingredientKo ? (lang() === 'en' && f.ingredientEn ? f.ingredientEn : f.ingredientKo) : '';
  switch (f.type) {
    case 'dose_over': return [t('f_dose_over', { ing }), t('b_dose_over', { total: number(f.total), max: number(f.max), unit: f.unit })];
    case 'dose_shared': return [t('f_dose_shared'), f.total === null ? t('b_dose_shared_unknown', { ing, max: number(f.max), unit: f.unit }) : t('b_dose_shared', { ing, total: number(f.total), max: number(f.max), unit: f.unit })];
    case 'duplicate_class': return [t('f_duplicate_class'), t('b_duplicate_class', { class: lang() === 'en' ? f.classEn.toLowerCase() : f.classKo })];
    case 'age_contraindicated': {
      const n = `${f.limit.value} ${t(`unit_${f.limit.unit}`)}`.replace(' 세', '세').replace(' 개월', '개월').replace(' 주', '주');
      return [t('f_age_contraindicated'), t('b_age_contraindicated', { ...names, limit: t(f.limit.condition === '미만' ? 'under' : 'upto', { n }) })];
    }
    case 'pregnancy': return [t('f_pregnancy'), t(`b_pregnancy${f.grade === 1 ? 1 : 2}`, names)];
    case 'duration': return [t('f_duration'), t('b_duration', { ...names, days: f.days, max: f.maxDays })];
    case 'ended': return [t('f_ended'), t('b_ended', { ...names, date: formatDate(f.date) })];
    case 'leftover': return [t('f_leftover'), t('b_leftover', { n: f.bag.n, date: formatDate(f.bag.header.dispensed), days: f.days })];
    case 'people': return [t('f_people'), t('b_people', { a: f.pair[0].n, b: f.pair[1].n })];
    default: return [t(`f_${f.type}`), t(`b_${f.type}`, names)];
  }
}

function reasonBlock(f) {
  if (!f.reasonKo || /^-?$/.test(f.reasonKo)) return f.notice ? h('p', { class: 'source' }, t('source', { no: f.notice.number, date: formatDate(f.notice.date) })) : null;
  return h('div', { class: 'why' },
    h('h5', {}, t('why')),
    lang() === 'en' && f.reasonEn && h('p', {}, f.reasonEn),
    lang() === 'en' ? h('p', { class: 'orig' }, t('draftNote'), ' ', h('span', { lang: 'ko' }, f.reasonKo)) : h('p', {}, f.reasonKo),
    h('p', { class: 'source' }, f.notice ? t('source', { no: f.notice.number, date: formatDate(f.notice.date) }) : t('table')));
}

function evidence(med) {
  const bag = bagOf(med);
  return h('div', { class: 'exhibit' },
    h('div', { class: 'from' }, bag ? t('bag', { n: bag.n }) : t('addedByName'), bag && bag.header.pharmacy ? h('span', { lang: 'ko' }, bag.header.pharmacy) : null),
    med.strip ? h('img', { class: 'strip', src: med.strip, alt: med.product.short, lang: 'ko' }) : h('div', { class: 'typed', lang: 'ko' }, med.product.short),
    h('div', { class: 'what' }, lang() === 'en' ? med.product.ingredientEn || med.product.short : med.product.short));
}

function callButtons(meds) {
  const seen = new Map();
  for (const m of meds) { const bag = bagOf(m); if (bag && bag.header.phone && !seen.has(bag.header.phone)) seen.set(bag.header.phone, bag.header.pharmacy || t('bag', { n: bag.n })); }
  return [...seen].slice(0, 2).map(([phone, name]) => h('a', { class: 'button small', href: `tel:${phone.replace(/-/g, '')}` }, t('call', { name }), ' ', h('span', { class: 'tel' }, phone)));
}

function card({ severity, findings, meds }) {
  const [head, ...rest] = findings;
  const [title, body] = describe(head, meds);
  return h('article', { class: `card ${severity}` },
    h('h3', {}, title),
    meds.length ? h('div', { class: `exhibits n${meds.length}` }, meds.map(evidence)) : null,
    h('p', { class: 'body' }, body),
    reasonBlock(head),
    rest.length ? h('div', { class: 'also' }, h('h5', {}, t('also')), rest.map((f) => { const [x, y] = describe(f, meds); return h('div', { class: 'alsoitem' }, h('p', {}, h('b', {}, x), '. ', y), reasonBlock(f)); })) : null,
    severity !== 'note' && h('p', { class: 'act' }, t(severity === 'stop' ? 'actStop' : 'actCare')),
    severity !== 'note' && h('div', { class: 'calls' }, callButtons(meds)));
}

function renderCheck() {
  const el = $('check');
  const meds = allMeds();
  const ok = meds.filter(settled);
  const open = meds.filter((m) => m.status === 'ask').length + state.bags.reduce((s, b) => s + b.unread.length, 0);
  const busy = state.bags.some((b) => b.status !== 'done' && b.status !== 'error');
  if (!meds.length && !open) { renderJump(0, 0, 0); return mount(el, h('h2', {}, t('results')), h('p', { class: 'empty' }, busy ? t('waiting') : t('resultsEmpty'))); }
  const list = cards();
  const stops = list.filter((c) => c.severity === 'stop').length;
  const cares = list.filter((c) => c.severity === 'caution').length;
  const uncheckable = ok.filter((m) => !m.product.checkable);
  const checked = ok.length - uncheckable.length;
  renderJump(stops, cares, open, checked);
  return mount(el,
    h('div', { class: 'checkhead' }, h('h2', {}, t('results')), !busy && canSpeak() ? listenButton(list, checked) : null),
    h('div', { class: 'summary', role: 'status' },
      stops ? h('p', { class: 'stop' }, t('summaryStop', { n: stops })) : null,
      cares ? h('p', { class: 'caution' }, t('summaryCare', { n: cares })) : null,
      !stops && !cares && checked ? [h('p', { class: 'clear' }, clearText(checked)), h('p', { class: 'notclear' }, t('notAllClear'))] : null,
      open ? h('p', { class: 'open' }, t(open === 1 ? 'openQuestion' : 'openQuestions', { n: open })) : null,
      busy && h('p', { class: 'fine' }, t('waiting'))),
    list.map(card),
    h('p', { class: 'fine' }, checked === 1 ? t('checkedOne') : t('checkedCount', { n: checked }), ' ', uncheckable.length ? t('uncheckable', { names: uncheckable.map((m) => m.product.short).join(', ') }) : null),
    h('p', { class: 'fine' }, t('clearNote')));
}

/** "No warning" is not "safe": this line never stands without the next one. */
const clearText = (n) => (n === 1 ? t('summaryClearOne') : t('summaryClear', { n }));

/** The findings as sentences: what is wrong, about which medicines, what to do. */
function spokenCheck(list, checked) {
  if (!list.length) return [clearText(checked), t('notAllClear')];
  return list.flatMap(({ severity, findings, meds }) => findings.slice(0, 2).flatMap((f) => describe(f, meds)).concat(severity === 'stop' ? t('actStop') : severity === 'caution' ? t('actCare') : []));
}
function listenButton(list, checked) {
  return h('button', { type: 'button', class: 'quiet listen', 'aria-pressed': String(state.reading), onclick: () => {
    if (state.reading) { state.reading = false; hush(); return renderCheck(); }
    state.reading = true;
    speak(spokenCheck(list, checked), () => { state.reading = false; renderCheck(); });
    return renderCheck();
  } }, t(state.reading ? 'quiet' : 'listen'));
}

/** On a phone the check is far below the bags: a bar at the bottom keeps it in sight. */
function renderJump(stops, cares, open, checked = 0) {
  const bar = $('jump');
  bar.hidden = !(stops || cares || open || checked);
  bar.classList.toggle('stop', stops > 0);
  bar.textContent = stops ? t('summaryStop', { n: stops }) : cares ? t('summaryCare', { n: cares }) : open ? t(open === 1 ? 'jumpOpen' : 'jumpOpens', { n: open }) : clearText(checked);
}

// ---------------------------------------------------------------- day plan and the page for the pharmacist

function renderPlan() {
  const el = $('plan');
  const meds = allMeds().filter(settled);
  if (!meds.length) return mount(el);
  const { order, plan, asNeeded, notDaily, unknown } = buildSchedule(meds.map((m) => ({ ...m, med: m })));
  // a table that lists two medicines side by side must not contradict the warning that forbids it
  const stopped = new Set(((state.check && state.check.findings) || []).filter((f) => f.severity === 'stop').flatMap((f) => f.meds));
  const item = (m) => {
    const d = m.dosing;
    const amount = d.perDose !== undefined ? h('span', { class: 'amount' }, `× ${number(d.perDose)}${d.unit && lang() === 'ko' ? d.unit : ''}`) : null;
    const parts = d.meal ? [d.mealMinutes ? t('minutes', { n: d.mealMinutes }) : '', t(`meal_${d.meal}`)].filter(Boolean) : [];
    const meal = (lang() === 'ko' ? parts.reverse() : parts).join(' '); // "30 min after eating", "식후 30분"
    const bag = bagOf(m);
    return h('li', { class: stopped.has(m.id) ? 'askfirst' : null }, h('b', {}, spoken(m)), ' ', amount, ' ', stopped.has(m.id) ? h('em', {}, t('askFirst')) : null, h('span', {}, [d.notDaily ? everyText(d.notDaily) : '', bag ? t('bag', { n: bag.n }) : t('addedByName'), bag && supply(bag).past ? t('leftoverShort') : '', meal].filter(Boolean).join(', ')));
  };
  const column = (title, list) => h('div', { class: 'slot' }, h('h3', {}, title), h('ul', {}, list.map(item)));
  return mount(el, h('h2', {}, t('plan')), h('p', { class: 'fine' }, t('planHelp'), stopped.size ? [' ', t('planStopped')] : null),
    h('div', { class: 'slots' }, order.map((s) => column(t(s), plan[s]))),
    (asNeeded.length || unknown.length || notDaily.length) ? h('div', { class: 'slots rest' }, notDaily.length ? column(t('notDaily'), notDaily) : null, asNeeded.length ? column(t('asNeeded'), asNeeded) : null, unknown.length ? column(t('noTime'), unknown) : null) : null);
}

/** Always in Korean, whatever the language of the page: it is meant for a Korean pharmacist. */
function renderSheet() {
  const el = $('sheet');
  const meds = allMeds().filter(settled);
  if (!meds.length) return mount(el);
  const label = { contraindicated_pair: '병용금기', dose_over: '1일 최대용량 초과', dose_shared: '동일성분 중복', same_ingredient: '동일성분 중복', duplicate_class: '효능군 중복', age_contraindicated: '연령금기', elderly_caution: '노인주의', pregnancy: '임부금기', lactation: '수유부주의', duration: '투여기간주의' };
  const name = (id) => { const m = meds.find((x) => x.id === id); return m ? m.product.short : ''; };
  const p = state.profile;
  const facts = [p.age !== '' ? `만 ${p.age}세` : null, p.pregnant ? '임신 중' : null, p.breastfeeding ? '수유 중' : null].filter(Boolean).join(', ');
  const show = (v) => (v === undefined ? '-' : String(v));
  const findings = (state.check && state.check.findings) || [];
  const today = state.today;
  return mount(el, h('h2', {}, t('sheet')), h('p', { class: 'fine' }, t('sheetHelp')),
    h('div', { class: 'sheetbuttons' }, h('button', { type: 'button', class: 'button', 'aria-expanded': String(state.sheetOpen), onclick: () => { state.sheetOpen = !state.sheetOpen; renderSheet(); } }, state.sheetOpen ? t('hideSheet') : t('showSheet')), h('button', { type: 'button', class: 'button', onclick: () => { state.sheetOpen = true; renderSheet(); window.print(); } }, t('print'))),
    state.sheetOpen && h('div', { class: 'sheet page', lang: 'ko' },
      h('h3', {}, '복용 중인 약 확인 요청'),
      h('p', {}, `${today.getFullYear()}년 ${today.getMonth() + 1}월 ${today.getDate()}일`, facts ? ` / ${facts}` : ''),
      h('table', {}, h('thead', {}, h('tr', {}, ['봉투', '약품명', '주성분코드', '1회', '1일', '일수'].map((x) => h('th', {}, x)))),
        h('tbody', {}, meds.map((m) => { const bag = bagOf(m); return h('tr', {}, h('td', {}, bag ? [bag.header.pharmacy || `봉투 ${bag.n}`, bag.header.dispensed ? h('small', {}, bag.header.dispensed) : null] : '직접 추가'), h('td', {}, m.product.name, m.strengthOther ? ` (봉투 표기 ${m.strengthOther})` : m.strengthRead ? '' : ' (함량 표시 없음)', m.product.ended ? h('small', {}, `등록 종료 ${m.product.ended}`) : null), h('td', {}, m.codes.slice(0, 3).join(', ') || '-'), h('td', {}, show(m.dosing.perDose)), h('td', {}, m.dosing.notDaily ? { week: `주 ${m.dosing.notDaily.times}회`, month: `월 ${m.dosing.notDaily.times}회`, other_day: '격일' }[m.dosing.notDaily.every] : show(m.dosing.timesPerDay)), h('td', {}, show(m.dosing.days))); }))),
      h('h4', {}, '공개 DUR 자료와 대조한 결과'),
      findings.length ? h('ul', {}, findings.map((f) => h('li', {}, h('b', {}, label[f.type] || f.type), ` ${f.meds.map(name).join(' + ')}`, f.type === 'dose_over' ? `: ${f.ingredientKo} 하루 ${number(f.total)}${f.unit} (최대 ${number(f.max)}${f.unit})` : '', f.reasonKo && f.reasonKo !== '-' ? h('div', {}, f.reasonKo) : null, f.notice ? h('small', {}, `고시 제${f.notice.number}호 (${f.notice.date})`) : null))) : h('p', {}, '대조한 항목에서 해당 사항이 없었습니다.'),
      h('p', { class: 'fine' }, '환자가 약봉투를 촬영해 만든 목록이며 오독이 있을 수 있습니다. 심평원·식약처 공개자료(공공데이터포털)로 대조했습니다. 판단은 약사님께 부탁드립니다.')));
}

const SOURCE = 'https://github.com/Jeonsubb/yakson';
function renderAbout() {
  mount($('about'), h('h2', {}, t('about')), h('p', {}, t('about1')), h('p', {}, t('about2')),
    h('p', { class: 'fine' }, t('data', { products: state.ready ? number(state.ready.products) : '53,888' }), ' ', h('a', { href: SOURCE }, t('code'))));
}

function renderAll() { renderIntro(); renderBags(); renderCheck(); renderPlan(); renderSheet(); renderAbout(); renderStatus(); }

// ---------------------------------------------------------------- start

const saved = (() => { try { return localStorage.getItem('lang'); } catch { return null; } })();
setLang(new URLSearchParams(location.search).get('lang') || saved || 'en');
whenVoicesChange(renderCheck);
for (const change of ['online', 'offline']) window.addEventListener(change, renderStatus);
$('langswitch').addEventListener('click', () => { state.reading = false; hush(); const next = lang() === 'en' ? 'ko' : 'en'; setLang(next); try { localStorage.setItem('lang', next); } catch { /* private mode */ } renderAll(); });
renderAll();
// the bar at the bottom of a phone screen points to the check; once the check is on screen it has done its job
new IntersectionObserver(([entry]) => $('jump').classList.toggle('there', entry.isIntersecting), { rootMargin: '-20% 0px -20% 0px' }).observe($('check'));
started = start();
started.then(
  () => { for (const url of SAMPLES) fetch(url).catch(() => {}); }, // the service worker keeps them, so that the three bags can be tried without a connection too
  (error) => { state.error = error.message; renderStatus(); });
