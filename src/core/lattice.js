// How well do the pixels support a given name?
//
// The recogniser (a CTC network) outputs, for every narrow slice of a text line, a probability for each
// of ~12,000 characters. Reading off the most likely character per slice gives one string, and on a
// soft photo that string is often slightly wrong. The probabilities still hold the answer: where the
// network printed "영" its second choice was "염".
//
// So instead of comparing strings we score names. For a registered name we find the best way to spell
// it along the line (a Viterbi alignment through the CTC lattice) and compare that with the network's
// own favourite reading of the same slices. The result is a log-likelihood ratio in nats:
//   0    the name is exactly what the network read
//  -2    the name is about 7 times less likely than the favourite reading
//  -16   the pixels say something else
// The gap between the best name and the best name with a different active ingredient is what decides
// whether a medicine may be accepted without asking.

const FLOOR = -8;          // most that one mismatching character can cost; the network is over-confident
const BLANK = 0;           // class id of the CTC blank

const isHangul = (ch) => ch >= '가' && ch <= '힣';
const isDigit = (ch) => ch >= '0' && ch <= '9';
const isLatin = (ch) => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');

/** Characters the network may print for the same ink. Keys are what a registered name contains. */
// "캡슐" (capsule) comes out as "캡슬" or "캡술" on every other photo; no registered name tells them apart.
const LOOKALIKE = { 0: 'OoㅇQ', 1: 'lI|', '·': 'ㆍ.', '/': '|', '.': ',·', 슐: '슬술' };

export class Alphabet {
  /** @param {string[]} dict  class id -> character, as returned by parseDict */
  constructor(dict) {
    this.dict = dict;
    this.ids = new Map();
    dict.forEach((ch, i) => { if (i && !this.ids.has(ch)) this.ids.set(ch, i); });
    this.space = dict.length - 1;
    this.cache = new Map();
  }

  /** Class ids that count as this character. */
  classes(ch) {
    let list = this.cache.get(ch);
    if (list) return list;
    const all = [ch];
    if (isLatin(ch)) all.push(ch.toLowerCase(), ch.toUpperCase());
    for (const alt of LOOKALIKE[ch] || '') all.push(alt);
    list = [...new Set(all.map((c) => this.ids.get(c)).filter((id) => id !== undefined))];
    this.cache.set(ch, list);
    return list;
  }
}

/** A stand-in lattice for typed text, so that text and photos go through the same code. */
export function latticeFromText(text, alphabet, confidence = 0.99) {
  const chars = [...text];
  const steps = chars.length * 2 + 1;
  const k = 2;
  const ids = new Uint16Array(steps * k);
  const logp = new Float32Array(steps * k);
  const rest = new Float32Array(steps).fill(-20);
  const spans = [];
  for (let t = 0; t < steps; t++) {
    const ch = t % 2 ? chars[(t - 1) / 2] : null;
    const id = ch === null ? BLANK : ch === ' ' ? alphabet.space : alphabet.ids.get(ch) || BLANK;
    ids[t * k] = id;
    logp[t * k] = Math.log(confidence);
    ids[t * k + 1] = id === BLANK ? alphabet.space : BLANK;
    logp[t * k + 1] = Math.log((1 - confidence) / 2);
    if (ch !== null) spans.push([t, t]);
  }
  return { steps, k, ids, logp, rest, chars: spans };
}

/**
 * One printed row: the lattices of its text boxes laid end to end, with the places where a medicine
 * name may begin or end worked out from the characters around them.
 */
export class RowLattice {
  /** @param {{text:string, lattice:object, confidence?:number, masked?:boolean}[]} items  boxes from left to right */
  constructor(items, alphabet) {
    this.alphabet = alphabet;
    this.items = items;
    this.chars = []; // {ch, first, last, conf, item, masked}
    let offset = 0;
    this.itemFrom = [];
    for (const [index, item] of items.entries()) {
      const L = item.lattice;
      this.itemFrom.push(offset);
      [...item.text].forEach((ch, i) => {
        const span = L.chars[i] || [L.steps - 1, L.steps - 1];
        this.chars.push({ ch, first: offset + span[0], last: offset + span[1], conf: Math.exp(L.logp[span[0] * L.k]), item: index, masked: false });
      });
      offset += L.steps;
    }
    this.steps = offset;
    this.itemFrom.push(offset);
    this._index();
    this.scores = new Map();
  }

  /** Inverted index: class id -> the steps where it is among the kept alternatives. */
  _index() {
    this.floor = new Float32Array(this.steps);
    this.entries = new Map();
    let offset = 0;
    for (const { lattice: L } of this.items) {
      for (let t = 0; t < L.steps; t++) {
        const top = L.logp[t * L.k];
        this.floor[offset + t] = Math.max(FLOOR, Math.min(L.rest[t], L.logp[t * L.k + L.k - 1]) - top);
        for (let i = 0; i < L.k; i++) {
          const id = L.ids[t * L.k + i];
          let list = this.entries.get(id);
          if (!list) this.entries.set(id, (list = []));
          list.push(offset + t, L.logp[t * L.k + i] - top);
        }
      }
      offset += L.steps;
    }
    this.blank = this._scoresFor([BLANK, this.alphabet.space]);
  }

  _scoresFor(ids) {
    const out = Float32Array.from(this.floor);
    for (const id of ids) {
      const list = this.entries.get(id);
      if (!list) continue;
      for (let i = 0; i < list.length; i += 2) if (list[i + 1] > out[list[i]]) out[list[i]] = list[i + 1];
    }
    return out;
  }

  /** Per-step log-ratio of a character against the network's favourite at that step. */
  score(ch) {
    let s = this.scores.get(ch);
    if (!s) this.scores.set(ch, (s = this._scoresFor(this.alphabet.classes(ch))));
    return s;
  }

  /** The characters worth considering besides the printed one, most likely first. */
  alternatives(charIndex, minimum = -4) {
    const c = this.chars[charIndex];
    const { lattice: L } = this.items[c.item];
    const t = c.first - this.itemFrom[c.item];
    const out = [];
    for (let i = 1; i < L.k; i++) {
      const id = L.ids[t * L.k + i];
      const ch = id === BLANK ? '' : this.alphabet.dict[id];
      if (ch && ch !== ' ' && L.logp[t * L.k + i] - L.logp[t * L.k] >= minimum) out.push(ch);
    }
    return out;
  }

  /** Where a name may start and what it costs to stop, for the characters [from, to). */
  frame(from, to) {
    const { chars } = this;
    const startOk = new Uint8Array(this.steps);
    const endCost = new Float32Array(this.steps);
    const breakOk = new Uint8Array(this.steps);
    const firstStep = from === 0 ? 0 : chars[from - 1].last + 1;
    const lastStep = to >= chars.length ? this.steps - 1 : chars[to].first - 1;
    for (let i = from; i < to; i++) {
      const c = chars[i];
      const p = i > from ? chars[i - 1] : null;
      const fresh = !p || p.item !== c.item || !(isHangul(p.ch) || isLatin(p.ch)) || p.masked;
      if (fresh && !c.masked && c.ch !== ' ') {
        const begin = p ? (p.item === c.item ? p.last + 1 : this.itemFrom[c.item]) : firstStep;
        for (let t = begin; t <= c.last; t++) startOk[t] = 1;
      }
    }
    // what follows a name that stops between two characters
    let next = from;
    for (let t = firstStep; t <= lastStep; t++) {
      while (next < to && chars[next].first <= t) next++;
      const p = next > from ? chars[next - 1] : null;
      const n = next < to ? chars[next] : null;
      if (!n || !p || n.item !== p.item) { breakOk[t] = 1; continue; }
      const after = next + 1 < to ? chars[next + 1].ch : '';
      if (n.ch === ' ' || n.masked) { breakOk[t] = 1; continue; }
      if (isDigit(n.ch)) endCost[t] = isDigit(p.ch) || p.ch === '/' || p.ch === '.' ? -6 : -3;         // "...정|4/10", "80/5|0"
      else if (n.ch === '/' || n.ch === '.') endCost[t] = isDigit(p.ch) && isDigit(after) ? -6 : 0;      // "80/5|/12.5" but "정|/다른약"
      else if (isHangul(n.ch)) endCost[t] = isHangul(p.ch) ? -4 : isDigit(p.ch) ? -2 : 0;               // "알리주|세요"
      else if (isLatin(n.ch)) endCost[t] = isLatin(p.ch) ? -4 : -1;
    }
    return { startOk, endCost, breakOk, firstStep, lastStep };
  }

  /**
   * Best spelling of `name` inside a frame.
   * @returns {{score:number, startStep:number, endStep:number, cut:number}} score is <= 0
   */
  spell(name, frame, { cutPenalty = 0.8, minShare = 0.6, minLetters = 5 } = {}) {
    const letters = [...name];
    const m = letters.length;
    const rows = letters.map((ch) => this.score(ch));
    const same = letters.map((ch, i) => i > 0 && letters[i - 1] === ch);
    const C = new Float64Array(m).fill(-Infinity); // best path that ends on letter i at the current step
    const B = new Float64Array(m).fill(-Infinity); // ... on the blank after letter i
    const Cs = new Int32Array(m);                  // where that path began
    const Bs = new Int32Array(m);
    const { blank } = this;
    const { startOk, endCost, breakOk, firstStep, lastStep } = frame;
    const least = Math.max(minLetters, Math.ceil(m * minShare)) - 1; // a name cut to fewer letters is just a word
    // stopping inside a number ("...정1|0mg") would invent a strength that was not printed
    const cutCost = letters.map((ch, i) => cutPenalty * (m - 1 - i) + (/[\d./]/.test(ch) && /[\d./]/.test(letters[i + 1] || '') ? 4 : 0));
    let best = { score: -Infinity, startStep: firstStep, endStep: firstStep, cut: 0 };
    for (let t = firstStep; t <= lastStep; t++) {
      for (let i = m - 1; i >= 0; i--) {
        // blank after letter i
        let b = B[i];
        let bs = Bs[i];
        if (C[i] > b) { b = C[i]; bs = Cs[i]; }
        // letter i: stay on it, or arrive from the letter before
        let c = C[i];
        let cs = Cs[i];
        if (i === 0) { if (startOk[t] && 0 > c) { c = 0; cs = t; } } else {
          if (B[i - 1] > c) { c = B[i - 1]; cs = Bs[i - 1]; }
          if (!same[i] && C[i - 1] > c) { c = C[i - 1]; cs = Cs[i - 1]; }
        }
        B[i] = b + blank[t];
        Bs[i] = bs;
        C[i] = c + rows[i][t];
        Cs[i] = cs;
      }
      const full = C[m - 1] + endCost[t];
      if (full > best.score) best = { score: full, startStep: Cs[m - 1], endStep: t, cut: 0 };
      if (breakOk[t]) {
        for (let i = least; i < m - 1; i++) {
          const v = C[i] - cutCost[i];
          if (v > best.score) best = { score: v, startStep: Cs[i], endStep: t, cut: m - 1 - i };
        }
      }
    }
    return best;
  }
}
