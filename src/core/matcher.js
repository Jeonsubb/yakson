// Matching a photographed row to the official product registry.
//
// The recogniser's output is never trusted as a drug name. For each stretch of text we
//   1. look up registered names that share letters with it,
//   2. score how well the pixels support each of those names (src/core/lattice.js),
//   3. accept the best one without asking only when a small calibrated model, trained on a separate
//      development set, finds it likely enough AND no product with a different active ingredient
//      comes close.
// Everything else is put to the user as a question, or dropped.

import { canonical, bareName, toJamo, strengthTokens, lineKey, likeness } from './hangul.js';
import { RowLattice, latticeFromText } from './lattice.js';

export const DEFAULTS = {
  gram: 3,              // jamo n-gram size of the candidate index
  maxCandidates: 60,    // names compared as text, per stretch of a row
  rescore: 16,          // names scored against the pixels
  minNameJamo: 7,       // shorter names are too easy to hit by accident
  floor: 0.5,           // text similarity below which a name is not scored at all
  perLetter: 0.15,      // nats in favour of a name for every letter it explains; settles ties for the longer name
  margin: 2,            // nats the best name must lead any name with another active ingredient by
  minConfidence: 0.75,  // recogniser confidence over the name, below which nothing is accepted unasked
  minEvidence: -12,     // nats below which the pixels rather say something else, whatever the other signs are
  minPerLetter: -1,     // the same per letter, for short names
  noStrength: 1.5,      // nats charged for assuming that the strength was not printed
  goesOn: 5,            // nats charged for a name that ends where the printed strength goes on ("5mg" in "5mg/10")
};

/** 4-character ingredient group of an HIRA ingredient code ("107602ATB" -> "1076"). */
export const ingredientGroup = (code) => String(code).slice(0, 4);

export const FEATURES = ['evidencePerLetter', 'evidence', 'lead', 'letters', 'missing', 'confidence', 'similarity'];

/** What the calibration model sees of one match. All values lie in 0..1, higher is better except `missing`. */
export function featureVector(m) {
  return [
    1 + Math.max(-3, m.evidence / Math.max(1, m.letters)) / 3,
    1 + Math.max(-16, m.evidence) / 16,
    Math.min(Math.max(m.lead, 0), 8) / 8,
    Math.min(m.letters, 14) / 14,
    Math.min(m.cut, 6) / 6,
    m.confidence,
    m.similarity,
  ];
}

export function probability(model, features) {
  let z = model.bias;
  for (let i = 0; i < features.length; i++) z += model.weights[i] * features[i];
  return 1 / (1 + Math.exp(-z));
}

const UNIT_FORMS = ['밀리그램', '밀리그람', 'mg', ''];

/** "노바스크정5밀리그람" -> "노바스크정" */
export const withoutStrength = (name) => name.replace(/\d[\d./:,]*(밀리그[램람]|마이크로그[램람]|mcg|μg|mg|g|그램|%|밀리리터|ml)?$/i, '');

/**
 * The ways a pharmacy system may print a registered name: with or without the ingredient in brackets,
 * the unit written out, abbreviated or left off, "캡슐" or the older "캅셀", with no strength at all.
 */
export function printedForms(name) {
  const base = bareName(name);
  const out = new Map();
  const add = (text, strength) => { if ([...text].length >= 2 && !out.has(text)) out.set(text, strength); };
  const unit = /(\d)(밀리그[램람]|mg)/gi;
  const spellings = unit.test(base) ? UNIT_FORMS.map((u) => base.replace(/(\d)(밀리그[램람]|mg)/gi, `$1${u}`)) : [base];
  for (const s of spellings) {
    add(s, true);
    if (/캡슐|캅셀/.test(s)) add(s.replace(/캡슐|캅셀/g, (w) => (w === '캡슐' ? '캅셀' : '캡슐')), true);
  }
  const bare = withoutStrength(base);
  if (bare !== base && [...bare].length >= 3) add(bare, false);
  return [...out].map(([text, strength]) => ({ text, strength }));
}

// Injections are given in the clinic and are not in a pill bag, except the ones people inject at home.
const HOME_INJECTION = /펜|프리필드|솔로스타|플렉스|퀵|카트리지|오토인젝터|시린지|이노렛/;
const INJECTION_NAME = /(주사액|주사|주)(\d.*)?$/;
function isClinicInjection(p, codes) {
  if (HOME_INJECTION.test(p[0])) return false;
  if (codes.length) return codes.every((c) => c[6] === 'B');
  return INJECTION_NAME.test(p[0].replace(/[([].*$/, '').trim());
}

const SALT_WORD = /(?:이?염산염|브롬화수소산염|브롬화물|황산염|인산염|질산염|말레산염|(?:헤미)?푸마르산염|(?:타르)?타르산염|주석산염|시트르산염|구연산염|숙신산염|아세트산염|아세테이트|초산염|베실산염|베실레이트|메실산염|메실레이트|토실산염|캄실산염|락트산염|글루콘산염|옥살산염|에실산염|나트륨|칼륨|칼슘|마그네슘|[일이삼사오반]?수화물|무수물?|메독소밀|실렉세틸)$/;
/** "발사르탄80mg" -> "발사르탄", "시타글립틴인산염수화물" -> "시타글립틴" */
function ingredientStem(text) {
  let s = text.normalize('NFKC').replace(/^[^가-힣]+/, '').replace(/\d.*$/, '').replace(/[^가-힣]/g, '');
  for (let m = s.match(SALT_WORD); m && s.length - m[0].length >= 3; m = s.match(SALT_WORD)) s = s.slice(0, -m[0].length);
  return s;
}

export class Registry {
  /**
   * @param {{makers:string[], codes:string[], products:any[]}} data  data/registry.json
   * @param {object} options  `alphabet` (from src/core/lattice.js), `model` {weights, bias, acceptAt, askAt},
   *   and overrides of DEFAULTS
   */
  constructor(data, options = {}) {
    this.opt = { ...DEFAULTS, ...options };
    this.model = options.model || null;
    this.alphabet = options.alphabet || null;
    this.makers = data.makers;
    this.codes = data.codes;
    this.products = data.products.map((p, id) => {
      const canon = canonical(bareName(p[0]));
      const codes = p[3].map((i) => this.codes[i]);
      const printed = bareName(p[0]);
      return {
        id, name: p[0], maker: this.makers[p[1]] || '', kind: p[2],
        codes, group: [...new Set(codes.map(ingredientGroup))].sort().join('+'), atc: p[4] || '', ended: p[6] || null,
        canon, printed, family: withoutStrength(printed), key: toJamo(canon), strengths: strengthTokens(canon), clinicOnly: isClinicInjection(p, codes), grams: 0, forms: null,
      };
    });
    this._buildIndex();
    // the active ingredients, as they stand in brackets behind the registered names
    this.stems = new Map();
    for (const p of this.products) for (const m of p.name.matchAll(/\(([^()]+)\)/g)) for (const part of m[1].split(/[,+·/]/)) {
      const stem = ingredientStem(part);
      if (stem.length >= 3 && !/(?:정|캡슐|시럽|과립|그[램람]|조합|수출.*)$/.test(stem)) { const list = this.stems.get(stem[0]) || new Set(); list.add(stem); this.stems.set(stem[0], list); }
    }
  }

  /**
   * Is this text the name of active ingredients rather than of a product ("발사르탄80mg" next to the product
   * "발사르정80mg")? "칸데사르탄,에스암로디핀2.5mg" is when both parts are.
   */
  isIngredient(text) {
    const stems = text.split(/[,+·&]|\/(?!\d)/).map(ingredientStem).filter((stem) => stem.length >= 3);
    return stems.length > 0 && stems.every((stem) => {
      const list = this.stems.get(stem[0]);
      return Boolean(list) && (list.has(stem) || [...list].some((s) => Math.abs(s.length - stem.length) <= 1 && likeness(s, stem) >= 0.86));
    });
  }

  _buildIndex() {
    const n = this.opt.gram;
    const index = new Map();
    for (const p of this.products) {
      if (p.key.length < this.opt.minNameJamo || p.clinicOnly) continue;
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
  candidates(keys) {
    const n = this.opt.gram;
    const hits = new Map();
    const seen = new Set();
    for (const key of keys) {
      for (let i = 0; i + n <= key.length; i++) {
        const g = key.slice(i, i + n);
        if (seen.has(g)) continue;
        seen.add(g);
        const list = this.index.get(g);
        if (!list) continue;
        for (const id of list) hits.set(id, (hits.get(id) || 0) + 1);
      }
    }
    const scored = [];
    for (const [id, h] of hits) {
      const share = h / this.products[id].grams;
      if (share >= 0.35) scored.push([share, id]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, this.opt.maxCandidates).map(([, id]) => this.products[id]);
  }

  formsOf(p) {
    if (!p.forms) p.forms = printedForms(p.name);
    return p.forms;
  }

  /** The best way to spell one product inside a frame, over all the forms it may be printed in. */
  _spellProduct(row, { product, similarity }, frame) {
    let best = null;
    for (const form of this.formsOf(product)) {
      const s = row.spell(form.text, frame);
      if (s.score === -Infinity) continue;
      const evidence = s.score - (form.strength ? 0 : this.opt.noStrength) - (form.strength && product.strengths.length && !s.cut && this._goesOn(row, s.endStep) ? this.opt.goesOn : 0);
      const letters = [...form.text].length - s.cut;
      const rank = evidence + this.opt.perLetter * letters;
      if (!best || rank > best.rank) best = { product, similarity, ...s, evidence, letters, rank, form };
    }
    return best;
  }

  /** Does the strength continue behind this point, as in "5mg/10mg"? */
  _goesOn(row, endStep) {
    let i = row.chars.findIndex((c) => c.first > endStep);
    if (i < 1 || row.chars[i].item !== row.chars[i - 1].item) return false;
    if (row.chars[i].ch !== '/') return false;
    return Boolean(row.chars[i + 1]) && row.chars[i + 1].item === row.chars[i].item && /\d/.test(row.chars[i + 1].ch);
  }

  _charRange(row, from, to, { startStep, endStep }) {
    let start = from;
    while (start < to - 1 && row.chars[start].last < startStep) start++;
    let end = to;
    while (end > start + 1 && row.chars[end - 1].first > endStep) end--;
    return [start, end];
  }

  /** Best product among the characters [from, to) of a row, or null. */
  _matchSegment(row, from, to) {
    let text = '';
    for (let i = from; i < to; i++) {
      const c = row.chars[i];
      if (i > from && row.chars[i - 1].item !== c.item) text += ' ';
      text += c.masked ? ' ' : c.ch;
    }
    const line = lineKey(text);
    if (line.key.length < this.opt.minNameJamo - 1) return null;
    // letters the network was unsure about contribute their runner-up readings to the lookup
    const keys = [line.key];
    for (let i = from; i < to; i++) {
      const c = row.chars[i];
      if (c.masked || c.conf >= 0.9) continue;
      const near = (j) => (j >= from && j < to && !row.chars[j].masked && row.chars[j].item === c.item ? row.chars[j].ch : '');
      for (const alt of row.alternatives(i).slice(0, 3)) keys.push(toJamo(canonical(near(i - 1) + alt + near(i + 1))));
    }
    const near = [];
    for (const p of this.candidates(keys)) {
      const d = substringDistance(p.key, line.key, line.starts, line.ends, 2, line.breaks);
      const similarity = 1 - d.distance / p.key.length;
      if (similarity >= this.opt.floor) near.push({ product: p, similarity });
    }
    if (!near.length) return null;
    near.sort((a, b) => b.similarity - a.similarity);

    const byRank = (a, b) => b.rank - a.rank || a.product.key.length - b.product.key.length;
    const contenders = near.slice(0, this.opt.rescore);
    let scored = contenders.map((c) => this._spellProduct(row, c, row.frame(from, to))).filter(Boolean);
    // two or three letters are also ordinary words ("소변 보기" / 보기환): such a name must be there in full
    scored = scored.filter((s) => s.letters > 3 || s.evidence > -6);
    if (!scored.length) return null;
    scored.sort(byRank);
    const best = scored[0];
    // Another medicine printed elsewhere in the same row is not a rival for this stretch: score everyone
    // else on the stretch the best name occupies.
    if (scored.some((s) => s.endStep < best.startStep || s.startStep > best.endStep)) {
      const [a, b] = this._charRange(row, from, to, best);
      const here = row.frame(a, b);
      scored = [best, ...contenders.filter((c) => c.product !== best.product).map((c) => this._spellProduct(row, c, here)).filter(Boolean).sort(byRank)];
    }
    // One brand in several strengths is one candidate here, whatever its codes (combination products get a new
    // code for every strength). So are the handful of names registered with two compositions: nobody can tell
    // those apart on a bag, and the codes of both are checked.
    const sameIngredient = (p) => p.family === best.product.family || (best.product.group && p.group ? p.group === best.product.group : p.canon === best.product.canon);
    const rival = scored.find((s) => !sameIngredient(s.product));
    const lead = rival ? best.rank - rival.rank : 12;

    // Was the strength on the bag? If the name was cut before it or it was not printed, every strength of
    // this medicine is checked, and the screen says that the strength was not read.
    // A name may also be registered twice, with and without a strength ("가바펜틴캡슐", "가바펜틴캡슐100밀리그램"):
    // on a bag that shows none it can be either.
    const printed = [...best.form.text].slice(0, best.letters).join('');
    const eitherOf = !best.product.strengths.length && scored.some((s) => s.product.family === best.product.family && s.product.strengths.length);
    const strengthRead = (!best.product.strengths.length && !eitherOf) || (best.product.strengths.length > 0 && best.form.strength && best.product.strengths.every((s) => canonical(printed).includes(s.replace(/[a-z%]+$/, ''))));
    const tied = scored.filter((s) => sameIngredient(s.product) && best.rank - s.rank < (strengthRead ? 1 : 4));
    const codes = [...new Set(tied.flatMap((s) => s.product.codes))];
    const alternatives = scored.filter((s) => !tied.includes(s)).slice(0, 5).map((s) => ({ product: s.product, evidence: s.evidence, similarity: s.similarity }));

    const [start, end] = this._charRange(row, from, to, best);
    const used = row.chars.slice(start, end);
    // Letters and pixels must agree. "썰레타민정" was printed "쎌레타민정"; the network's second guesses
    // favoured "셀레타민정", another product, although the first is one stroke away and the second two.
    const printedHere = lineKey(used.map((c) => (c.masked ? ' ' : c.ch)).join(''));
    const edits = (p) => substringDistance(p.key, printedHere.key, printedHere.starts, printedHere.ends, 2, printedHere.breaks).distance;
    const own = edits(best.product);
    const contradicted = own > 0 && contenders.some((c) => !sameIngredient(c.product) && edits(c.product) < own);
    // "…정60mg" where the register only knows 30 mg: the medicine is right, the amount per tablet is not known.
    let strengthOther = null;
    if (!strengthRead) {
      let rest = '';
      for (let i = end; i < row.chars.length && row.chars[i].item === row.chars[end - 1].item && !row.chars[i].masked; i++) rest += row.chars[i].ch;
      const s = rest.match(/^\s*(\d+(?:[.,]\d+)?(?:\/\d+(?:[.,]\d+)?)*)\s*(mg|㎎|밀리그[램람]|mcg|μg|㎍|마이크로그[램람]|ml|㎖|밀리리터|g|그[램람]|%)/i);
      if (s && !tied.some((x) => x.product.strengths.some((have) => have.replace(/[a-z%]+$/, '') === canonical(s[1])))) strengthOther = s[0].trim();
    }
    const confidence = used.reduce((s, c) => s + c.conf, 0) / used.length;
    return {
      product: best.product, evidence: best.evidence, lead, letters: best.letters, cut: best.cut, similarity: best.similarity, confidence,
      codes, strengthRead, strengthOther, contradicted, alternatives, start, end, items: [...new Set(used.map((c) => c.item))], read: used.map((c) => c.ch).join(''),
    };
  }

  /** Decide what to do with one match: accept it, ask the user, or drop it. */
  decide(m) {
    const model = this.model || { weights: [6, 6, 1, 1, -2, 0, 4], bias: -13, acceptAt: 0.8, askAt: 0.3 };
    m.probability = probability(model, featureVector(m));
    if (m.probability >= model.acceptAt) {
      if (m.lead < this.opt.margin || m.contradicted) return ['ask', 'another_ingredient_is_close'];
      if (m.confidence < this.opt.minConfidence || m.evidence < this.opt.minEvidence || m.evidence / Math.max(1, m.letters) < this.opt.minPerLetter) return ['ask', 'line_hard_to_read'];
      return ['accepted', 'clear_match'];
    }
    if (m.probability >= model.askAt) return ['ask', 'not_sure'];
    return [null, 'unlikely'];
  }

  /**
   * Every medicine named in one printed row.
   * @param {RowLattice | string} row
   * @param {{keepAll?:boolean}} [options] keepAll returns dropped candidates too (used to train the calibration model)
   * @returns {object[]} matches in reading order, each with status 'accepted' | 'ask' (or null with keepAll)
   */
  matchRow(row, { keepAll = false } = {}) {
    if (typeof row === 'string') row = maskRow(new RowLattice([{ text: row, lattice: latticeFromText(row, this.alphabet) }], this.alphabet));
    const out = [];
    const segments = [[0, row.chars.length]];
    for (let guard = 0; segments.length && guard < 24; guard++) {
      const [from, to] = segments.pop();
      if (to - from < 2) continue;
      const m = this._matchSegment(row, from, to);
      if (!m) continue;
      [m.status, m.reason] = this.decide(m);
      if (m.status || keepAll) out.push(m);
      // look for further names on either side of this one
      if (m.status || m.probability >= 0.05) segments.push([from, m.start], [m.end, to]);
    }
    return out.sort((a, b) => a.start - b.start);
  }

  /**
   * Free-text search for the manual "add a medicine" box. Works on Korean names and English ingredient names.
   * @param {(code:string) => string[]} [englishOf]  the English ingredient names behind a code
   */
  search(query, englishOf, limit = 12) {
    const canon = canonical(query, { dropParens: false });
    if (canon.length < 2) return [];
    const key = toJamo(canon);
    const out = [];
    const latin = /^[a-z0-9. %/+-]+$/.test(String(query).trim().toLowerCase());
    if (latin && englishOf) {
      const q = String(query).trim().toLowerCase();
      for (const p of this.products) {
        if (!p.codes.length) continue;
        const names = p.codes.map((c) => englishOf(c).join(' + ').toLowerCase());
        const hit = names.find((nm) => nm.startsWith(q) || nm.includes(' ' + q));
        if (hit) out.push({ product: p, score: (hit.startsWith(q) ? 2 : 1) - (hit.includes(' + ') ? 0.3 : 0) - (p.clinicOnly ? 0.5 : 0) - p.name.length / 1000 });
      }
    } else {
      for (const p of this.products) {
        const at = p.key.indexOf(key);
        // "와파린" is an ingredient, not a brand: it stands in the brackets behind the name
        if (at < 0 && !(canon.length >= 3 && p.name.includes('(') && canonical(p.name.slice(p.name.indexOf('(')), { dropParens: false }).includes(canon))) continue;
        out.push({ product: p, score: (at < 0 ? 0 : at === 0 ? 2 : 1) + (p.canon.startsWith(canon) ? 1 : 0) + (p.codes.length ? 0.5 : 0) - (p.clinicOnly ? 0.4 : 0) - p.key.length / 1000 });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit).map((o) => o.product);
  }
}

// Fields that Korean law requires on every dispensed bag (patient, date, pharmacy, pharmacist, address),
// plus the money lines. A box holding one of these words is not a medicine line.
// ("약국용타이레놀정" is a medicine)
const FORM_FIELD = /환자|성명|귀하|조제일|조제약|교부번호|처방기관|처방전|발행기관|약국(?!용)|약사|의원|병원|총액|부담금|보험자|계산서|영수증|복약안내|복용법|주민|전화|주소|특별시|광역시|☎|\d{2,4}-\d{3,4}-\d{4}/;

// "...하지 마세요", "...줄여줍니다": the end of an instruction, never the start of a name ("아세요정" is one).
const SENTENCE_END = /[가-힣]{0,3}(?:세요|시오|니다)(?![가-힣])/g;

// People are named on every bag, and some names are one letter away from a medicine ("황명수", "활명수").
const NAME_LABEL = /(?:성명|환자|환자명|환자정보|이름|약사|대표|대표자)[:：]?$/;
const PERSON = /^[가-힣]{2,4}(?:님|귀하)?$/;
const PERSON_FACTS = /^[가-힣]{2,4}(?:님|귀하|\((?:남|여|만))/;

/**
 * Mark the characters that cannot be part of a medicine name: text in brackets (the ingredient, or a
 * class label such as "[혈압강하제]"), the ends of sentences, and boxes that hold one of the form's own fields.
 */
export function maskRow(row) {
  const bare = row.items.map((item) => item.text.replace(/\s+/g, ''));
  row.items.forEach((item, index) => {
    const chars = row.chars.filter((c) => c.item === index);
    const person = PERSON_FACTS.test(bare[index]) || (PERSON.test(bare[index]) && (NAME_LABEL.test(bare[index - 1] || '') || /^(?:님|귀하|\((?:남|여|만))/.test(bare[index + 1] || '')));
    if (person || FORM_FIELD.test(bare[index])) { for (const c of chars) c.masked = true; return; }
    for (const s of item.text.matchAll(SENTENCE_END)) for (let i = s.index; i < s.index + s[0].length; i++) if (chars[i]) chars[i].masked = true;
    let depth = 0;
    chars.forEach((c, i) => {
      if (c.ch === '(' || c.ch === '[') { depth++; c.masked = true; return; }
      if (c.ch === ')' || c.ch === ']') {
        c.masked = true;
        if (depth > 0) depth--;
        else {
          // the tail of a bracket that opened on the line above: "...스타틴칼슘삼수화물)", "...출명:이부돌시럽)"
          const head = chars.slice(0, i).map((x) => x.ch).join('');
          if (/출명/.test(head) || (i <= 16 && !/\d|정|캡슐|시럽/.test(head))) for (let j = 0; j < i; j++) chars[j].masked = true;
        }
        return;
      }
      if (depth > 0) c.masked = true;
    });
  });
  return row;
}

/**
 * Smallest edit distance between `needle` and a substring of `hay` (Sellers' algorithm).
 *
 * This is the cheap first pass that decides which names are worth scoring against the pixels.
 * A row on a bag holds more than the name, so the name may sit anywhere in it. It may begin only where
 * `starts` marks the beginning of a word, ending in the middle of a word costs `gluePenalty`, and when
 * the printed word stops (`breaks`) with at least 60% of the name matched, the missing tail is charged
 * at half price: narrow columns cut long names short.
 * @returns {{distance:number, end:number}}
 */
export function substringDistance(needle, hay, starts, ends, gluePenalty = 0, breaks = null) {
  const m = needle.length;
  const n = hay.length;
  let prev = new Uint16Array(m + 1);
  let cur = new Uint16Array(m + 1);
  for (let i = 0; i <= m; i++) prev[i] = i;
  let best = prev[m] + (ends && !ends[0] ? gluePenalty : 0);
  let bestEnd = 0;
  const least = Math.ceil(m * 0.6);
  for (let j = 1; j <= n; j++) {
    cur[0] = !starts || starts[j] ? 0 : prev[0] + 1;
    const hc = hay.charCodeAt(j - 1);
    for (let i = 1; i <= m; i++) {
      const cost = needle.charCodeAt(i - 1) === hc ? 0 : 1;
      let v = prev[i - 1] + cost;
      if (prev[i] + 1 < v) v = prev[i] + 1;
      if (cur[i - 1] + 1 < v) v = cur[i - 1] + 1;
      cur[i] = v;
    }
    const total = cur[m] + (ends && !ends[j] ? gluePenalty : 0);
    if (total < best) { best = total; bestEnd = j; }
    if (breaks && breaks[j]) {
      for (let i = least; i < m; i++) {
        const v = cur[i] + Math.ceil((m - i) / 2);
        if (v < best) { best = v; bestEnd = j; }
      }
    }
    const t = prev; prev = cur; cur = t;
  }
  return { distance: best, end: bestEnd };
}
