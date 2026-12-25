// Matching what was read on a bag to the official product registry.
//
// The recogniser's output is never trusted as a drug name. A stretch of text only becomes a
// medicine when it matches a registered product, and it is accepted without asking only when
//   1. a small calibrated model, trained on a development set, gives the match a high enough
//      probability of being right, and
//   2. no product with a different active ingredient matches almost as well.
// Everything else is put to the user as a question, or dropped.

import { canonical, toJamo, strengthTokens, lineKey } from './hangul.js';

export const DEFAULTS = {
  gram: 3,              // jamo n-gram size of the candidate index
  maxCandidates: 60,    // candidates rescored per stretch of text
  minNameJamo: 7,       // shorter names are too easy to hit by accident
  floor: 0.6,           // below this similarity a candidate is not even scored
  margin: 0.05,         // lead required over the best candidate with another ingredient
  gluePenalty: 2,       // edits charged when the name stops in the middle of a word
  minConfidence: 0.82,  // the recogniser's own confidence in the line, below which nothing is accepted unasked
  // Used when no calibration model is supplied (see data/matcher-model.json and eval/train-calibrator.mjs).
  acceptAt: 0.9,
  askAt: 0.74,
};

/** 4-character ingredient group of an HIRA ingredient code ("107602ATB" -> "1076"). */
export const ingredientGroup = (code) => String(code).slice(0, 4);

export const FEATURES = ['similarity', 'lead', 'length', 'cut', 'confidence', 'coverage', 'edits'];

/** The numbers the calibration model sees for one match. All are in 0..1. */
export function featureVector(m) {
  return [
    m.similarity,
    Math.min(m.lead, 0.5) * 2,
    Math.min(m.product.key.length, 40) / 40,
    Math.min(m.cut || 0, 10) / 10,
    typeof m.confidence === 'number' ? m.confidence : 1,
    m.coverage,
    Math.min(m.edits, 6) / 6,
  ];
}

export function probability(model, features) {
  let z = model.bias;
  for (let i = 0; i < features.length; i++) z += model.weights[i] * features[i];
  return 1 / (1 + Math.exp(-z));
}

export class Registry {
  /**
   * @param {{makers:string[], codes:string[], products:any[]}} data  data/registry.json
   * @param {object} [options] overrides of DEFAULTS, and `model`: {weights, bias, acceptAt, askAt}
   */
  constructor(data, options = {}) {
    this.opt = { ...DEFAULTS, ...options };
    this.model = options.model || null;
    this.makers = data.makers;
    this.codes = data.codes;
    this.products = data.products.map((p, id) => {
      const canon = canonical(p[0]);
      return {
        id, name: p[0], maker: this.makers[p[1]] || '', kind: p[2],
        codes: p[3].map((i) => this.codes[i]), atc: p[4] || '',
        canon, key: toJamo(canon), strengths: strengthTokens(canon),
      };
    });
    this._buildIndex();
  }

  _buildIndex() {
    const n = this.opt.gram;
    const index = new Map();
    for (const p of this.products) {
      if (p.key.length < this.opt.minNameJamo) continue;
      const seen = new Set();
      for (let i = 0; i + n <= p.key.length; i++) {
        const g = p.key.slice(i, i + n);
        if (seen.has(g)) continue;
        seen.add(g);
        let list = index.get(g);
        if (!list) index.set(g, (list = []));
        list.push(p.id);
      }
      p.grams = seen.size;
    }
    this.index = index;
  }

  /** Products whose name shares the most n-grams with the text, as a share of the name. */
  candidates(key) {
    const n = this.opt.gram;
    const hits = new Map();
    const seen = new Set();
    for (let i = 0; i + n <= key.length; i++) {
      const g = key.slice(i, i + n);
      if (seen.has(g)) continue;
      seen.add(g);
      const list = this.index.get(g);
      if (!list) continue;
      for (const id of list) hits.set(id, (hits.get(id) || 0) + 1);
    }
    const scored = [];
    for (const [id, h] of hits) {
      const p = this.products[id];
      const share = h / p.grams;
      if (share >= 0.4) scored.push([share, id]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, this.opt.maxCandidates).map(([, id]) => this.products[id]);
  }

  /** Best product inside key[from..to), or null. */
  _matchSpan(line, from, to) {
    const key = line.key.slice(from, to);
    if (key.length < this.opt.minNameJamo) return null;
    const starts = line.starts.slice(from, to + 1);
    const ends = line.ends.slice(from, to + 1);
    const breaks = line.breaks ? line.breaks.slice(from, to + 1) : ends.slice();
    starts[0] = 1;
    ends[key.length] = 1;
    breaks[key.length] = 1;
    const scored = [];
    for (const p of this.candidates(key)) {
      const d = substringDistance(p.key, key, starts, ends, this.opt.gluePenalty, breaks);
      const similarity = 1 - d.distance / p.key.length;
      if (similarity >= this.opt.floor) scored.push({ product: p, similarity, ...d });
    }
    if (!scored.length) return null;
    // Best similarity first; among equals the longest name, so "타이레놀8시간이알서방정" beats "타이레놀정".
    scored.sort((a, b) => b.similarity - a.similarity || b.product.key.length - a.product.key.length);
    const best = scored[0];

    const groups = (p) => [...new Set(p.codes.map(ingredientGroup))].sort().join('+');
    const bestGroups = groups(best.product);
    const sameIngredient = (p) => (bestGroups && p.codes.length ? groups(p) === bestGroups : p.canon === best.product.canon);
    const rival = scored.find((s) => s !== best && !sameIngredient(s.product));
    const lead = rival ? best.similarity - rival.similarity : 1;

    // Was the strength actually on the bag? "노바스크정" alone matches "노바스크정5밀리그람" well enough,
    // but which strength it is was not read. Then every strength of that medicine is checked, and
    // the screen says so.
    const span = key.slice(best.start, best.end);
    const strengthRead = best.product.strengths.every((token) => span.includes(token));
    const tied = scored.filter((s) => sameIngredient(s.product) && (strengthRead ? best.similarity - s.similarity < 0.02 : s.similarity >= best.similarity - 0.25));
    const codes = [...new Set(tied.flatMap((s) => s.product.codes))];
    const alternatives = scored.slice(1).filter((s) => !tied.includes(s) && s.similarity >= Math.max(this.opt.floor, best.similarity - 0.25)).slice(0, 5)
      .map((s) => ({ product: s.product, similarity: s.similarity }));
    return {
      product: best.product, similarity: best.similarity, edits: best.distance, glued: best.glued, cut: best.cut, lead, codes, strengthRead, alternatives,
      start: from + best.start, end: from + best.end, coverage: Math.min(1, (best.end - best.start) / Math.max(1, line.key.length)),
    };
  }

  /** Decide what to do with one match: accept it, ask the user, or drop it. */
  decide(m) {
    if (this.model) {
      m.probability = probability(this.model, featureVector(m));
      if (m.probability >= this.model.acceptAt) {
        if (m.lead < this.opt.margin) return ['ask', 'another_ingredient_is_close'];
        if (m.glued) return ['ask', 'name_runs_into_other_text'];
        if (m.confidence < this.opt.minConfidence) return ['ask', 'line_hard_to_read'];
        return ['accepted', 'clear_match'];
      }
      if (m.probability >= this.model.askAt) return ['ask', 'not_sure'];
      // a strong reading that only loses to a look-alike is still worth a question
      if (m.similarity >= 0.9 && m.lead < this.opt.margin) return ['ask', 'another_ingredient_is_close'];
      return [null, 'unlikely'];
    }
    if (m.similarity >= this.opt.acceptAt && !m.glued) {
      return m.lead >= this.opt.margin ? ['accepted', 'clear_match'] : ['ask', 'another_ingredient_is_close'];
    }
    return m.similarity >= this.opt.askAt ? ['ask', 'not_sure'] : [null, 'unlikely'];
  }

  /**
   * Every medicine named in one printed row.
   * @param {string | {key:string, starts:Uint8Array, ends:Uint8Array, confidenceAt?:(from:number,to:number)=>number}} line
   * @param {{keepAll?:boolean}} [options] keepAll returns dropped candidates too (used to train the calibration model)
   * @returns {object[]} matches in reading order, each with status 'accepted' | 'ask' (or null with keepAll)
   */
  matchAll(line, { keepAll = false } = {}) {
    const text = typeof line === 'string' ? line : line.text;
    if (typeof line === 'string') line = lineKey(line);
    const out = [];
    const spans = [[0, line.key.length]];
    while (spans.length && out.length < 12) {
      const [from, to] = spans.pop();
      const m = this._matchSpan(line, from, to);
      if (!m) continue;
      m.confidence = line.confidenceAt ? line.confidenceAt(m.start, m.end) : 1;
      [m.status, m.reason] = this.decide(m);
      m.text = text;
      if (m.status || keepAll) out.push(m);
      // look for further names on either side of this one
      if (m.status || m.similarity >= 0.8) { spans.push([from, m.start]); spans.push([m.end, to]); }
    }
    return out.sort((a, b) => a.start - b.start);
  }

  /** The single best medicine in a line, or null. */
  matchLine(text) {
    const all = this.matchAll(text);
    if (!all.length) return null;
    return all.sort((a, b) => (b.status === 'accepted') - (a.status === 'accepted') || b.similarity - a.similarity)[0];
  }

  /** Free-text search for the manual "add a medicine" box. Works on Korean names and English ingredient names. */
  search(query, ingredients, limit = 12) {
    const canon = canonical(query, { dropParens: false });
    if (canon.length < 2) return [];
    const key = toJamo(canon);
    const out = [];
    const latin = /^[a-z0-9. %/+-]+$/.test(String(query).trim().toLowerCase());
    if (latin && ingredients) {
      const q = String(query).trim().toLowerCase();
      for (const p of this.products) {
        if (!p.codes.length) continue;
        const names = p.codes.map((c) => (ingredients[c] ? (ingredients[c][0] || ingredients[c][1] || '').toLowerCase() : ''));
        const hit = names.find((nm) => nm.startsWith(q) || nm.includes(' ' + q) || nm.includes('/' + q) || nm.includes(',' + q));
        if (hit) out.push({ product: p, score: (hit.startsWith(q) ? 2 : 1) - p.name.length / 1000 });
      }
    } else {
      for (const p of this.products) {
        const at = p.key.indexOf(key);
        if (at < 0) continue;
        out.push({ product: p, score: (at === 0 ? 2 : 1) + (p.codes.length ? 0.5 : 0) - p.key.length / 1000 });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit).map((o) => o.product);
  }
}

/**
 * Smallest edit distance between `needle` and a substring of `hay` (Sellers' algorithm), and where
 * that substring lies.
 *
 * A row on a bag holds more than the name ("노바스크정5mg 1정 3회 5일"), so the name may sit anywhere.
 * - It may begin only where `starts` marks the beginning of a word; characters between that point
 *   and the match are charged like any other edit.
 * - Ending in the middle of a word costs `gluePenalty`.
 * - A narrow column cuts long names short. When the printed word stops (`breaks`) with at least 60%
 *   of the name matched, the missing tail is charged at half price and reported as `cut`.
 * @returns {{distance:number, start:number, end:number, glued:boolean, cut:number}}
 */
export function substringDistance(needle, hay, starts, ends, gluePenalty = 0, breaks = null) {
  const m = needle.length;
  const n = hay.length;
  let prev = new Uint16Array(m + 1);
  let cur = new Uint16Array(m + 1);
  let prevStart = new Int32Array(m + 1);
  let curStart = new Int32Array(m + 1);
  for (let i = 0; i <= m; i++) prev[i] = i;
  let best = prev[m] + (ends && !ends[0] ? gluePenalty : 0);
  let bestEnd = 0;
  let bestStart = 0;
  let glued = false;
  let cut = 0;
  const least = Math.ceil(m * 0.6);
  for (let j = 1; j <= n; j++) {
    if (!starts || starts[j]) { cur[0] = 0; curStart[0] = j; } else { cur[0] = prev[0] + 1; curStart[0] = prevStart[0]; }
    const hc = hay.charCodeAt(j - 1);
    for (let i = 1; i <= m; i++) {
      const cost = needle.charCodeAt(i - 1) === hc ? 0 : substitutionCost(needle[i - 1], hay[j - 1]);
      let v = prev[i - 1] + cost;
      let from = prevStart[i - 1];
      if (prev[i] + 1 < v) { v = prev[i] + 1; from = prevStart[i]; }
      if (cur[i - 1] + 1 < v) { v = cur[i - 1] + 1; from = curStart[i - 1]; }
      cur[i] = v;
      curStart[i] = from;
    }
    const loose = ends && !ends[j];
    const total = cur[m] + (loose ? gluePenalty : 0);
    if (total < best) { best = total; bestEnd = j; bestStart = curStart[m]; glued = Boolean(loose); cut = 0; }
    if (breaks && breaks[j]) {
      for (let i = least; i < m; i++) {
        const t = cur[i] + Math.ceil((m - i) / 2);
        if (t < best) { best = t; bestEnd = j; bestStart = curStart[i]; glued = false; cut = m - i; }
      }
    }
    let t = prev; prev = cur; cur = t;
    t = prevStart; prevStart = curStart; curStart = t;
  }
  return { distance: best, start: bestStart, end: bestEnd, glued, cut };
}

// A digit read as another digit is a different strength, not a typo: make it expensive.
function substitutionCost(a, b) {
  const da = a >= '0' && a <= '9';
  const db = b >= '0' && b <= '9';
  if (da || db) return 3;
  return 1;
}
