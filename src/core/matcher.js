// Matching what was read on a bag to the official product registry.
//
// The recogniser's output is never trusted as a drug name. A line only becomes
// a drug when it matches a product in the registry closely enough, and it is
// accepted without asking only when nothing with a different active ingredient
// matches almost as well. Everything else is put to the user as a question.

import { canonical, toJamo, strengthTokens, lineKey } from './hangul.js';

export const DEFAULTS = {
  gram: 3,              // jamo n-gram size of the candidate index
  maxCandidates: 60,    // candidates rescored per line
  minNameJamo: 7,       // shorter names are too easy to hit by accident
  acceptAt: 0.90,       // similarity needed to accept without asking
  askAt: 0.74,          // similarity needed to offer as a suggestion
  margin: 0.05,         // lead required over the best candidate with another ingredient
};

/** 4-character ingredient group of an HIRA ingredient code ("107602ATB" -> "1076"). */
export const ingredientGroup = (code) => String(code).slice(0, 4);

export class Registry {
  /** @param {{makers:string[], codes:string[], products:any[]}} data  data/registry.json */
  constructor(data, options = {}) {
    this.opt = { ...DEFAULTS, ...options };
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

  /** Products whose name shares the most n-grams with the line, as a share of the name. */
  candidates(lineKey) {
    const n = this.opt.gram;
    const hits = new Map();
    const seen = new Set();
    for (let i = 0; i + n <= lineKey.length; i++) {
      const g = lineKey.slice(i, i + n);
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
      if (share >= 0.45) scored.push([share, id]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, this.opt.maxCandidates).map(([, id]) => this.products[id]);
  }

  /**
   * Match one line of text read from a bag.
   * Returns null when nothing in the registry is close enough to be worth asking about.
   * @returns {null | {status:'accepted'|'ask', reason:string, product:object, similarity:number,
   *   lead:number, codes:string[], strengthRead:boolean, alternatives:object[], text:string}}
   */
  matchLine(text) {
    const { key, starts } = lineKey(text);
    if (key.length < this.opt.minNameJamo) return null;
    const scored = [];
    for (const p of this.candidates(key)) {
      const { distance } = substringDistance(p.key, key, starts);
      scored.push({ product: p, similarity: 1 - distance / p.key.length });
    }
    if (!scored.length) return null;
    // Best similarity first; among equals the longest name, so "타이레놀8시간이알서방정" beats "타이레놀정".
    scored.sort((a, b) => b.similarity - a.similarity || b.product.key.length - a.product.key.length);
    const best = scored[0];
    if (best.similarity < this.opt.askAt) return null;

    const groups = (p) => [...new Set(p.codes.map(ingredientGroup))].sort().join('+');
    const bestGroups = groups(best.product);
    const sameIngredient = (p) => (bestGroups && p.codes.length ? groups(p) === bestGroups : p.canon === best.product.canon);

    const rival = scored.find((s) => s !== best && !sameIngredient(s.product));
    const lead = rival ? best.similarity - rival.similarity : 1;

    // The same medicine in another strength can tie when the bag does not print the strength.
    // Then every tied strength is checked, and the screen says the strength was not read.
    const tied = scored.filter((s) => sameIngredient(s.product) && best.similarity - s.similarity < 0.02);
    const strengthRead = new Set(tied.map((s) => s.product.strengths.join(','))).size <= 1;
    const codes = [...new Set(tied.flatMap((s) => s.product.codes))];

    let status = 'ask';
    let reason = 'low_similarity';
    if (best.similarity >= this.opt.acceptAt) {
      if (lead >= this.opt.margin) { status = 'accepted'; reason = 'clear_match'; }
      else reason = 'another_ingredient_is_close';
    }
    const alternatives = scored.slice(1).filter((s) => s.similarity >= this.opt.askAt && !tied.includes(s)).slice(0, 5);
    return { status, reason, product: best.product, similarity: best.similarity, lead, codes, strengthRead, alternatives, text };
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
        const names = p.codes.map((c) => (ingredients[c] ? ingredients[c][0].toLowerCase() : ''));
        const hit = names.find((nm) => nm.startsWith(q) || nm.includes(' ' + q) || nm.includes('+' + q));
        if (hit) out.push({ product: p, score: (hit.startsWith(q) ? 2 : 1) - p.name.length / 1000 });
      }
    } else {
      for (const p of this.products) {
        const at = p.key.indexOf(key);
        if (at < 0) continue;
        out.push({ product: p, score: (at === 0 ? 2 : 1) - p.key.length / 1000 });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit).map((o) => o.product);
  }
}

/**
 * Smallest edit distance between `needle` and a substring of `hay` (Sellers' algorithm).
 * A bag line usually holds more than the name ("노바스크정5mg 1정 3회 5일"), so the name may end
 * anywhere at no cost. It may begin only where `starts` marks the beginning of a word; characters
 * between that point and the match are charged like any other edit.
 */
export function substringDistance(needle, hay, starts) {
  const m = needle.length;
  const n = hay.length;
  let prev = new Uint16Array(m + 1);
  let cur = new Uint16Array(m + 1);
  for (let i = 0; i <= m; i++) prev[i] = i;
  let best = prev[m];
  let bestEnd = 0;
  for (let j = 1; j <= n; j++) {
    cur[0] = !starts || starts[j] ? 0 : prev[0] + 1;
    const hc = hay.charCodeAt(j - 1);
    for (let i = 1; i <= m; i++) {
      const cost = needle.charCodeAt(i - 1) === hc ? 0 : substitutionCost(needle[i - 1], hay[j - 1]);
      let v = prev[i - 1] + cost;
      const del = prev[i] + 1;
      const ins = cur[i - 1] + 1;
      if (del < v) v = del;
      if (ins < v) v = ins;
      cur[i] = v;
    }
    if (cur[m] < best) { best = cur[m]; bestEnd = j; }
    const t = prev; prev = cur; cur = t;
  }
  return { distance: best, end: bestEnd };
}

// A digit read as another digit is a different strength, not a typo: make it expensive.
function substitutionCost(a, b) {
  const da = a >= '0' && a <= '9';
  const db = b >= '0' && b <= '9';
  if (da || db) return 3;
  return 1;
}
