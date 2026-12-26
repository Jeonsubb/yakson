// Turns the text boxes read from one photo into the medicines on that bag.
// Works on any list of {text, box:[x0,y0,x1,y1]} so it can be tested without a model.
//
// Korean pharmacies have no common layout. What the ones we looked at share is a list of names with, for each,
// the amounts on the same line, in columns, on the line below or once for the whole bag; around that list
// there may be guide texts, ingredient lines in small type, a receipt, a blank form to fill in by hand and
// an advertisement. The rules below say which of those a line belongs to.

import { parseDosing, hasDosing, complete, MOST_TIMES } from './dosing.js';
import { maskRow } from './matcher.js';
import { canonical, toJamo, likeness } from './hangul.js';
import { RowLattice, latticeFromText } from './lattice.js';

/** Width of a text in units of its type size. Box heights include a margin; the width per letter tells type sizes apart better. */
function typeWidth(text) {
  let units = 0;
  for (const ch of text.trim()) units += /[가-힣①-⑨※■□]/.test(ch) ? 1 : /[0-9a-z]/.test(ch) ? 0.56 : /[A-Z]/.test(ch) ? 0.68 : 0.33;
  return units;
}

/** The typical angle of the printed lines, as rise over run. */
function pageSlope(items) {
  const slopes = items.filter((it) => it.slope !== null).map((it) => it.slope).sort((a, b) => a - b);
  return slopes.length ? slopes[slopes.length >> 1] : 0;
}

/**
 * Group text boxes into printed rows, left to right inside a row.
 *
 * A photo is rarely square to the bag, so rows are not horizontal and, with perspective, not even
 * parallel. Each row is therefore a line through its widest box at that box's own angle; another
 * box belongs to the row when its centre lies close to that line.
 */
export function groupRows(boxes) {
  const items = boxes.filter((b) => b.text && b.text.trim()).map((b) => {
    const q = b.quad || [[b.box[0], b.box[1]], [b.box[2], b.box[1]], [b.box[2], b.box[3]], [b.box[0], b.box[3]]];
    const w = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);
    const h = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]);
    return {
      ...b, w, h, em: w / (typeWidth(b.text) + 0.4), cx: (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy: (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4,
      slope: w > h * 3 ? (q[1][1] - q[0][1]) / ((q[1][0] - q[0][0]) || 1) : null,
    };
  });
  // short boxes (a single digit) have no reliable angle of their own: they borrow the page's
  const tilt = pageSlope(items);
  const rows = [];
  for (const it of [...items].sort((a, b) => b.w - a.w)) {
    let best = null;
    let bestGap = Infinity;
    for (const row of rows) {
      const gap = Math.abs(it.cy - (row.anchor.cy + row.slope * (it.cx - row.anchor.cx)));
      if (gap < Math.max(Math.min(it.h, row.anchor.h * 1.5), row.anchor.h * 0.6) * 0.5 && gap < bestGap) {
        // two boxes of one row cannot sit on top of each other
        const overlaps = row.items.some((o) => Math.min(o.cx + o.w / 2, it.cx + it.w / 2) - Math.max(o.cx - o.w / 2, it.cx - it.w / 2) > Math.min(o.w, it.w) * 0.5);
        if (!overlaps) { best = row; bestGap = gap; }
      }
    }
    if (best) best.items.push(it);
    else rows.push({ anchor: it, slope: it.slope !== null ? it.slope : tilt, items: [it] });
  }
  // top to bottom, measured where each row crosses the middle of the page
  const midX = items.length ? (Math.min(...items.map((i) => i.cx)) + Math.max(...items.map((i) => i.cx))) / 2 : 0;
  for (const row of rows) {
    row.cy = row.anchor.cy + row.slope * (midX - row.anchor.cx);
    row.h = row.anchor.h;
    row.items.sort((a, b) => a.cx - b.cx);
    row.text = row.items.map((x) => x.text.trim()).join(' ');
    row.box = [Math.min(...row.items.map((x) => x.box[0])), Math.min(...row.items.map((x) => x.box[1])), Math.max(...row.items.map((x) => x.box[2])), Math.max(...row.items.map((x) => x.box[3]))];
    row.confidence = Math.min(...row.items.map((x) => (typeof x.confidence === 'number' ? x.confidence : 1)));
    delete row.anchor;
  }
  rows.sort((a, b) => a.cy - b.cy);
  return rows;
}

/**
 * Is this the same medicine printed a second time (on the label and again in the guide)?
 * Two products with the same ingredient, or two strengths of one product, are NOT the same medicine:
 * they are exactly what the check is for.
 */
function samePrint(a, b) {
  if (a.product.id === b.product.id) return true;
  // a receipt cuts long names short: "노바스크" beside "노바스크정5밀리그램" is no question of its own
  if (a.status === 'accepted' && b.status === 'ask') { const start = canonical(b.read); if (start.length >= 3 && a.product.canon.startsWith(start)) return true; }
  return a.product.family === b.product.family && (!a.strengthRead || !b.strengthRead);
}

const COLUMN = { perDose: /[투두부]\s?[약여]\s?[량광황랑]|1회량|용량/g, timesPerDay: /[횟윗휫찾최힛햇]\s?수|회수/g, days: /[일입]\s?수/g }; // with the recogniser's usual slips
const KEYS = Object.keys(COLUMN);

// A photo is rarely straight. Positions are measured in the page's own directions: along the lines and down the page.
const along = (it, slope) => (it.cx + it.cy * slope) / Math.sqrt(1 + slope * slope);
const down = (it, slope) => (it.cy - it.cx * slope) / Math.sqrt(1 + slope * slope);
const leftOf = (it, slope) => along(it, slope) - it.w / 2;
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

// The words for the dosage form that end a Korean medicine name, with the recogniser's usual slips.
const FORM = /([정점징졍청]|캡[슐슬술습을]|캅셀|시럽|현탁액|과립|액|환|산|패[취치]|필름)(?=[\d.(\[]|\s|$|밀리|mg)/;
// How a tablet looks ("노란색의 타원형 필름코팅정"), or a dose without a name ("1정씩 3회 5일분").
const NOT_A_NAME = /[가-힣]색|원형|타원|방형|코[팅링딩]|제피|\d\s*회|일분|유리병|용기|보관|[가-힣](을|를)\s|으로써|시킴|의한|위한|^약제비/;
// Everyday words that end like a medicine: "설정", "감정", "총수납금액".
const NOT_A_FORM = /(설|감|일|규|결|과|측|조|인|지|교|가|예|개|판|확|특|한|선|추|긍|부|수|시|책|제|안)정(?=\s|$)|(금|총|차|잔|부담|세|가|전|합계)액(?=\s|$)|(계|예|정|환|추|생|재|유|자|위|요)산(?=\s|$)|(교|전|변|순)환(?=\s|$)/;
// The fields of a receipt end in "액" (amount), which is also the word for a liquid medicine. Compared by likeness, for misread ones.
const FIELDS = ['총수납금액', '약제비총액', '본인부담금', '보험자부담금', '비급여', '영수증번호', '사업자등록번호', '발행일', '조제일자'];
const isField = (text) => { const letters = text.replace(/[^가-힣]/g, ''); return FIELDS.some((f) => likeness(letters, f) >= 0.62); };
// "암로디핀베실산염 5mg": a salt directly followed by a strength is an ingredient, a product has its dosage form in between.
const SALT = /(산염|[산염영][산명염]|나트륨|칼슘|마그네슘|수화물|[가-힣]산)\s*\d[\d.,]*\s*(mg|g|밀리|일리|%)/i;
const endsLikeMedicine = (text) => FORM.test(text) && !NOT_A_FORM.test(text);

/** Where the columns "amount per dose | times a day | days" are, taken from the heading of the table. */
function findColumns(rows, slope) {
  for (const [index, row] of rows.entries()) {
    const at = {};
    for (const [i, it] of row.items.entries()) {
      const heads = Object.entries(COLUMN).flatMap(([key, re]) => [...it.text.matchAll(re)].map((m) => [key, m]));
      // one heading per box is centred over its column; several read as one box are placed by their letters
      for (const [key, m] of heads) { const lead = [...it.text.slice(0, m.index)].length; at[key] = along(it, slope) + (heads.length > 1 ? placeOf(row, i, lead, lead + m[0].length).at - 0.5 : 0) * it.w; }
    }
    if (at.timesPerDay !== undefined && at.days !== undefined && at.days > at.timesPerDay) {
      if (at.perDose === undefined) at.perDose = 2 * at.timesPerDay - at.days;
      const columns = { at, gap: Math.min(at.days - at.timesPerDay, Math.abs(at.timesPerDay - at.perDose)), heading: index };
      return row.items.some((it) => Object.values(COLUMN).filter((re) => it.text.search(re) >= 0).length > 1) ? settle(columns, rows, slope) : columns;
    }
  }
  return null;
}

const plausible = ([dose, times, days]) => Number(dose) > 0 && Number(dose) <= 50 && /^[1-8]$/.test(times) && /^[1-9]\d{0,2}$/.test(days) && Number(days) <= 365;

/**
 * Two rows with three plausible amounts at the same places give the columns away. That is firmer ground than the
 * heading, whose small words are often misread or run together, so the heading is only used when there are no such rows.
 */
function inferColumns(rows, slope) {
  const found = [];
  for (const row of rows) {
    // a number in front of the name is the line's own ("3. 노바스크정")
    const words = row.items.find((it) => (it.text.match(/[가-힣]/g) || []).length >= 2);
    const n = numbersRightOf(row, words ? along(words, slope) : -Infinity, slope);
    for (let i = 0; i + 3 <= n.length; i++) if (plausible(n.slice(i, i + 3).map((x) => x.text))) found.push({ row, x: n.slice(i, i + 3).map((x) => x.x) });
  }
  for (const f of found) {
    const gap = Math.min(f.x[1] - f.x[0], f.x[2] - f.x[1]);
    const same = found.filter((g) => g.x.every((x, k) => Math.abs(x - f.x[k]) < gap * 0.4));
    if (new Set(same.map((g) => g.row)).size < 2) continue;
    const at = {};
    KEYS.forEach((key, k) => { at[key] = f.x[k]; });
    return { at, gap, heading: -1 };
  }
  return null;
}

/** Headings read as one box ("투약량 횟수일수") say only roughly where the columns are; the first row with three numbers settles it. */
function settle(columns, rows, slope) {
  const { at, gap } = columns;
  for (const row of rows.slice(columns.heading + 1)) {
    const near = numbersRightOf(row, at.perDose - gap * 1.2, slope).filter((n) => n.x < at.days + gap * 1.2);
    if (near.length !== 3 || !KEYS.every((key, i) => Math.abs(near[i].x - at[key]) < gap * 0.9)) continue;
    KEYS.forEach((key, i) => { at[key] = near[i].x; });
    return { ...columns, gap: Math.min(at.days - at.timesPerDay, at.timesPerDay - at.perDose) };
  }
  return columns;
}

/** Where the letters [a, b) of one text box stand, as a share of its width: the recogniser knows at which step it saw them. */
function placeOf(row, index, a, b) {
  const L = row.lattice;
  const chars = L.chars.filter((c) => c.item === index);
  if (!chars[a] || !chars[b - 1]) return { at: (a + b) / 2 / Math.max(1, row.items[index].text.length), confidence: 1 };
  const steps = L.itemFrom[index + 1] - L.itemFrom[index];
  return { at: ((chars[a].first + chars[b - 1].last + 1) / 2 - L.itemFrom[index]) / steps, confidence: Math.min(...chars.slice(a, b).filter((c) => /\d/.test(c.ch)).map((c) => c.conf), 1) };
}

/** The bare numbers of a row to the right of a position, each with its place along the row. */
function numbersRightOf(row, from, slope) {
  const out = [];
  row.items.forEach((it, index) => {
    // amounts are bare small numbers: "9,450" is money and "2026 11 07" a date
    if (!/^[\d.,\s]+$/.test(it.text) || /\d[.,]\d{3}(?!\d)|20[23]\d/.test(it.text)) return;
    for (const m of it.text.matchAll(/\d+(?:[.,]\d+)?/g)) {
      const lead = [...it.text.slice(0, m.index)].length;
      const place = placeOf(row, index, lead, lead + m[0].length);
      const x = along(it, slope) + (place.at - 0.5) * it.w;
      if (x > from) out.push({ x, text: m[0].replace(',', '.'), confidence: it.doubted ? 0 : Math.min(place.confidence, /^\d+$/.test(it.text.trim()) && typeof it.confidence === 'number' ? it.confidence : 1) });
    }
  });
  return out.sort((a, b) => a.x - b.x);
}

/** A single digit has no context to be read by, and in many typefaces a soft 1 and 7 look the same. A doubtful one is left open. */
const legible = (n) => n.confidence >= (/[17]/.test(n.text) ? 0.97 : 0.9) && !/^0\d/.test(n.text); // "05" has lost its decimal point

/**
 * The numbers of one row that stand in the amount columns; what is not legible stays out.
 * On a photo taken at an angle the columns drift sideways from row to row, so `columns` follows them down.
 */
function columnNumbers(row, from, columns, slope, to = Infinity) {
  const got = {};
  const drift = [];
  for (const n of numbersRightOf(row, from, slope)) {
    if (n.x >= to) break;
    if (!(Number(n.text) <= 365)) continue; // a serial number is no amount
    const key = KEYS.reduce((a, b) => (Math.abs(n.x - columns.at[b]) < Math.abs(n.x - columns.at[a]) ? b : a));
    if (Math.abs(n.x - columns.at[key]) >= columns.gap * 0.45 || got[key] !== undefined) continue;
    drift.push(n.x - columns.at[key]);
    if (legible(n)) got[key] = n.text;
  }
  // one number alone moves the columns only a little: it may belong to something else
  if (drift.length > 1 || (drift.length && Math.abs(drift[0]) < columns.gap * 0.25)) { const d = median(drift); for (const key of KEYS) columns.at[key] += d; }
  return got;
}

/** Amounts from the numbers in the columns, or null when none is plausible. */
function amounts(got, decimals) {
  const out = { slots: [], asNeeded: false };
  let perDose = got.perDose;
  // in a column of "1.00, 0.50" a lost decimal point turns 1.00 into 100
  if (perDose && decimals && /^\d{1,2}[05]0$/.test(perDose)) perDose = perDose.slice(0, -2) + '.' + perDose.slice(-2);
  const dose = Number(perDose); const times = Number(got.timesPerDay); const days = Number(got.days);
  if (dose > 0 && dose <= 50) out.perDose = dose;
  if (Number.isInteger(times) && times >= 1 && times <= MOST_TIMES) out.timesPerDay = times;
  if (Number.isInteger(days) && days >= 1 && days <= 365) out.days = days;
  return out.perDose === undefined && out.timesPerDay === undefined && out.days === undefined ? null : out;
}

// What may hold for the whole bag is said in words ("1일 3회", "식후 30분"); three bare numbers belong to one medicine.
const inWords = (text) => /\d\s*(?:회|번|일)|아침|점심|저녁|취침|식후|식전|식간|공복|식사/.test(text);
const isDoseRow = (d) => d.perDose !== undefined || (d.timesPerDay !== undefined && d.days !== undefined);
const isSentence = (text) => /(세요|시오|니다|하며|하고|으며|경우|때문|있으)/.test(text) || (text.match(/[가-힣]/g) || []).length > 28;

/** What a guide text may add about its medicine: when to take it, never how much. */
function fromGuide(d, text) {
  const out = { slots: [], asNeeded: false };
  if (d.meal !== undefined) { out.meal = d.meal; if (d.mealMinutes !== undefined) out.mealMinutes = d.mealMinutes; }
  if (d.notDaily && /복용|부착|투여|사용|드세|드시|먹|씩|※/.test(text) && !/운동/.test(text)) out.notDaily = d.notDaily;
  if (/(?:1\s*일|하루|매일)\s*(?:에\s*)?(?:\d+|한|두|세|네)\s*(?:회|번)/.test(text) && d.timesPerDay !== undefined) out.timesPerDay = d.timesPerDay;
  return out;
}

/** Take over from `more` what `own` does not say. */
function fill(own, more) {
  if (own.perDose === undefined && more.perDose !== undefined) { own.perDose = more.perDose; if (more.unit) own.unit = more.unit; }
  for (const key of ['timesPerDay', 'days', 'meal', 'mealMinutes', 'notDaily']) if (own[key] === undefined && more[key] !== undefined) own[key] = more[key];
  if (!own.slots.length && more.slots.length) own.slots = [...more.slots];
  if (more.asNeeded) own.asNeeded = true;
  return own;
}

/**
 * Many bags carry a blank form for bags filled in by hand: "① 아침 ② 점심 ③ 저녁 ④ 취침 전", "□식후 30분 □공복".
 * It lists every possibility and says nothing about this medicine. Returns the text boxes that are part of it.
 */
function blankForm(rows) {
  const form = new Set();
  const options = [];
  let filledIn = false;
  for (const row of rows) for (const it of row.items) {
    const text = it.text.normalize('NFKC').replace(/\s+/g, '');
    if (/4(회|번)/.test(text)) filledIn = true;
    const slots = [...text.matchAll(/아침|점심|저녁|취침/g)].map((m) => m[0]);
    const meals = [...text.matchAll(/식후(?:30분|즉시)?|식[전건견선](?:30분)?|식사직[전후]|공복|식간/g)].map((m) => m[0]);
    if (!slots.length && !meals.length) continue;
    const rest = text.replace(/1일|일분|회|매|물약은|아침|점심|저녁|취침전?|식후(?:30분|즉시)?|식[전건견선](?:30분)?|식사직[전후]|공복?|식간|[\d①-⑨□■☐☑▢○●vV√✓.,·:~_/(){}[\]-]/g, '');
    if (!rest) options.push({ it, slots, meals });
  }
  const allSlots = new Set(options.flatMap((o) => o.slots));
  const allMeals = new Set(options.flatMap((o) => o.meals));
  for (const o of options) if (new Set(o.meals.map((m) => m.slice(0, 2))).size >= 2 || (o.slots.length && allSlots.size === 4 && !filledIn) || (o.meals.length && allMeals.size >= 3)) form.add(o.it);
  return form;
}

/** Bags that set the medicines side by side: the left edge of each column of medicines; one column for a plain list. */
function lanesOf(rows, names) {
  for (const row of rows) {
    const here = names.filter((n) => n.row === row);
    if (here.length < 2) continue;
    const apart = here.every((n, i) => n.offset === 0 && (i === 0 || (n.item !== here[i - 1].item && n.left - here[i - 1].left > 8 * n.h && !/[/,]\s*$/.test(row.items[n.item - 1].text))));
    if (apart) return [-Infinity, ...here.slice(1).map((n) => n.left - 2 * n.h)];
  }
  return [-Infinity];
}
const laneAt = (lanes, u) => { let k = 0; while (k + 1 < lanes.length && lanes[k + 1] <= u) k++; return k; };

/** Where a match stands on the page. */
function locate(row, m, slope) {
  const item = m.items[0];
  const chars = row.lattice.chars.filter((c) => c.item === item);
  const offset = Math.max(0, chars.indexOf(row.lattice.chars[m.start]));
  const it = row.items[item];
  return { row, match: m, item, offset, text: m.read, line: it.text, boxLeft: leftOf(it, slope), left: leftOf(it, slope) + (it.w * offset) / Math.max(1, chars.length), v: down(it, slope), h: it.h, em: it.em, form: endsLikeMedicine(m.read), midSentence: /[가-힣]{2}[\s,]*$/.test(chars.slice(0, offset).filter((c) => !c.masked).map((c) => c.ch).join('')) };
}

/** Does this text name the ingredient of that product (the words in brackets behind the registered name)? */
function namesIngredientOf(text, product) {
  const own = toJamo(canonical(text).replace(/[\d./%a-z]+/g, ''));
  if (own.length < 6) return false;
  for (const m of product.name.matchAll(/\(([^()]+)\)/g)) {
    const other = toJamo(canonical(m[1]).replace(/[\d./%a-z]+/g, ''));
    let common = 0;
    for (let i = 0; i + 3 <= other.length; i++) if (own.includes(other.slice(i, i + 3))) common++;
    if (common >= Math.max(3, (Math.min(own.length, other.length) - 2) * 0.55)) return true;
  }
  return false;
}

/**
 * Newer bags print the active ingredient in small type under each name ("넥시움정20mg", below it "에스오메프라졸...").
 * Many ingredients are also names of generic products, so such a line must not become a second medicine.
 */
const isIngredientLine = (spot, names, registry) => (!spot.form || SALT.test(spot.line)) && names.some((n) => {
  if (!n.form || n.match === spot.match) return false;
  // some print it behind the name instead: "라베원정10mg  라베프라졸나트륨"
  if (n.row === spot.row) return spot.left > n.left && (namesIngredientOf(spot.text, n.match.product) || registry.isIngredient(spot.text));
  if (!(spot.v > n.v && spot.v - n.v < 4.5 * n.h)) return false;
  // "칸데사르탄,에스암로디핀2.5mg": the whole line counts, also when only its second half looks like a product
  if (Math.abs(spot.boxLeft - n.left) < 1.5 * n.h && registry.isIngredient(spot.line)) return true;
  return Math.abs(spot.left - n.left) < 1.5 * n.h && (spot.em < 0.85 * n.em || namesIngredientOf(spot.text, n.match.product));
});

/** Is this line set like the medicines that were recognised (same column, similar type), or is it an advert, a receipt, a button? */
function setLikeAName(spot, sure) {
  if (sure.length < 2) return true; // too little to go by
  const h = median(sure.map((n) => n.h));
  const em = median(sure.map((n) => n.em));
  if (spot.midSentence || spot.em < 0.6 * em || spot.em > 1.6 * em) return false;
  return sure.some((n) => n.row === spot.row || Math.abs(n.left - spot.left) < 3 * h || Math.abs(n.boxLeft - spot.boxLeft) < 3 * h);
}

/**
 * @param {{text:string, lattice?:object, box:number[], quad?:number[][], confidence?:number}[]} boxes  recogniser output for one photo
 * @param {import('./matcher.js').Registry} registry
 * @param {{keepAll?:boolean}} [options]
 * @returns {{meds:object[], unread:object[], bagDosing:object|null, rows:object[], quality:object}}
 *   `unread` lists lines that look like a medicine but match nothing in the registry well enough.
 *   They are shown to the user: a medicine must never go missing without a word.
 */
export function readBag(boxes, registry, options = {}) {
  const rows = groupRows(boxes);
  const slope = pageSlope(rows.flatMap((row) => row.items));
  for (const row of rows) {
    row.lattice = maskRow(new RowLattice(row.items.map((it) => ({ text: it.text, lattice: it.lattice || latticeFromText(it.text, registry.alphabet, it.confidence || 0.99), confidence: it.confidence })), registry.alphabet));
    row.matches = registry.matchRow(row.lattice, options);
  }

  // which of the matches are medicines of this bag
  let names = rows.flatMap((row) => row.matches.filter((m) => m.status).map((m) => locate(row, m, slope)));
  names = names.filter((n) => !isIngredientLine(n, names, registry));
  // an ingredient whose product was not found above it: never taken for a product of a similar name without asking
  for (const n of names) if (n.match.status === 'accepted' && !n.form && (registry.isIngredient(n.line) || registry.isIngredient(n.text))) { n.match.status = 'ask'; n.match.reason = 'ingredient_name'; }
  // "총수답액" is the receipt's "총수납금액" and no liquid medicine
  names = names.filter((n) => n.match.status === 'accepted' || !isField(n.line));
  const sure = names.filter((n) => n.match.status === 'accepted');
  names = names.filter((n) => n.match.status === 'accepted' || n.match.probability >= 0.6 || setLikeAName(n, sure));
  for (const row of rows) row.real = names.filter((n) => n.row === row).map((n) => n.match);

  const form = blankForm(rows);
  const heading = findColumns(rows, slope);
  const columns = inferColumns(rows, slope) || heading;
  if (columns && heading) columns.heading = heading.heading;
  const columnsAtTop = columns && { ...columns, at: { ...columns.at } };
  const decimals = rows.some((row) => row.items.some((it) => /^\d{1,2}\.\d0$/.test(it.text.trim())));
  const lanes = lanesOf(rows, names);
  rows.forEach((row, index) => {
    row.v = down(row.items.reduce((a, b) => (b.w > a.w ? b : a)), slope);
    // A digit the recogniser was unsure of is struck out, so that no amount is made of it. Nor is one made of
    // the names themselves: "비유피-4정10mg" is not four tablets.
    const inName = new Set(row.real.flatMap((m) => row.lattice.chars.slice(m.start, m.end)));
    const said = row.items.map((it, i) => row.lattice.chars.filter((c) => c.item === i).map((c) => (inName.has(c) ? ' ' : /\d/.test(c.ch) && (it.doubted || c.conf < 0.7) ? '?' : c.ch)).join('').trim());
    row.texts = lanes.map((_, k) => row.items.map((it, i) => (!form.has(it) && laneAt(lanes, leftOf(it, slope)) === k ? said[i] : '')).filter(Boolean).join(' '));
    row.dosing = parseDosing(row.texts.join(' '), { bareNumbers: false });
    row.numbers = {};
    row.table = null;
    const here = names.filter((n) => n.row === row);
    const endOf = (n) => { const last = row.items[Math.max(...n.match.items)]; return along(last, slope) + last.w / 2; };
    if (here.length > 1) {
      // a receipt line and a guide card side by side: the amounts between two names belong to the first
      if (columns && index > columns.heading) here.slice(0, -1).forEach((n, i) => { if (here[i + 1].item !== n.item) { n.numbers = columnNumbers(row, endOf(n), columns, slope, here[i + 1].left); n.table = amounts(n.numbers, decimals); } });
      return;
    }
    const name = here[0];
    const nameEnd = name ? endOf(name) : -Infinity;
    if (columns && index > columns.heading) row.numbers = columnNumbers(row, Math.max(nameEnd, name ? -Infinity : columns.at.perDose - columns.gap * 0.6), columns, slope);
    else if (!columns && name) { const three = numbersRightOf(row, nameEnd, slope); if (three.length === 3) KEYS.forEach((key, i) => { if (legible(three[i])) row.numbers[key] = three[i].text; }); }
    else if (!columns) { const three = numbersRightOf(row, -Infinity, slope); if (three.length === 3 && plausible(three.map((n) => n.text)) && three.every(legible)) KEYS.forEach((key, i) => { row.numbers[key] = three[i].text; }); }
    row.table = amounts(row.numbers, decimals);
    if (name) { name.table = row.table; name.numbers = row.numbers; } else if (!columns && row.table) fill(row.dosing, row.table);
  });
  // "텔미칸큐정 0.5 1" and right below it, without a name, "1 3 3": on a curved page the first two belong to the
  // line above. Which are this medicine's cannot be told from here, so none of them are used.
  for (const n of names) {
    const held = Object.keys(n.numbers || {});
    if (!held.length || held.length === 3) continue;
    const at = rows.indexOf(n.row);
    for (const beside of [rows[at - 1], rows[at + 1]]) {
      if (!beside || beside.real.length || Math.abs(beside.v - n.row.v) > 1.6 * n.h || !held.some((key) => beside.numbers[key] !== undefined && beside.numbers[key] !== n.numbers[key])) continue;
      n.table = null; n.numbers = {}; if (n.row.numbers) n.row.numbers = {};
      beside.numbers = {}; beside.table = null; beside.claimed = true;
    }
  }

  const meds = [];
  for (const n of names) {
    const m = n.match;
    const parts = m.items.map((i) => n.row.items[i]);
    const place = { box: unionBox(parts), quad: parts.length === 1 ? parts[0].quad : undefined };
    const earlier = meds.find((x) => samePrint(x.match, m));
    if (earlier) {
      // The same medicine printed twice on one bag (label and guide): keep the better reading.
      if (earlier.match.status !== 'accepted' && m.status === 'accepted') Object.assign(earlier, place, { match: m });
      // often only one of the two places has the amounts: the receipt lists "name 1 3 5" beside the guide cards
      if (n.table) fill(earlier.dosing, n.table);
      else if (n.row.real.length === 1 && isDoseRow(n.row.dosing)) fill(earlier.dosing, n.row.dosing);
      continue;
    }
    // When a row names several medicines ("A정 / B정 / C정") it carries no dose of its own.
    const lane = laneAt(lanes, n.left);
    const alone = n.row.real.length === 1;
    const text = n.row.texts[lane];
    let dosing = parseDosing('');
    if (n.table) dosing = alone ? fill(n.table, fromGuide(n.row.dosing, text)) : n.table;
    else if (alone || lanes.length > 1) dosing = lanes.length > 1 ? parseDosing(text, { bareNumbers: false }) : { ...n.row.dosing, slots: [...n.row.dosing.slots] };
    meds.push({ row: rows.indexOf(n.row), ...place, text: m.read, match: m, dosing, lane, v: n.v, h: n.h, left: n.left, alone: alone || lanes.length > 1, below: false });
  }
  if (columns) fromReceipt(rows, meds, columnsAtTop, slope, decimals);

  const unread = findUnread(rows, names, sure, slope, registry);
  for (const u of unread) rows[u.row].named = true;
  const bagDosing = readLinesBetween(rows, meds, lanes, columns, decimals, slope);
  unread.push(...unnamedDoses(rows, meds, unread, slope));
  // Where most medicines carry their own times a day, one without was not read; the instruction for all is not about it.
  const counted = meds.filter((m) => m.dosing.timesPerDay !== undefined || m.dosing.notDaily).length;
  for (const med of meds) {
    med.dosing = complete(med.dosing, bagDosing, Boolean(columns) || (counted >= 2 && counted >= meds.length / 2));
    delete med.lane; delete med.v; delete med.h; delete med.left; delete med.alone; delete med.below;
  }
  doubtfulDays(meds);
  const quality = photoQuality(boxes, meds, unread, rows);
  // nothing found, or more lines lost than read: the photo is the problem
  if (!meds.length || unread.length > meds.length) quality.retake = true;
  // On a photo that reads this badly nothing is taken on trust: every match becomes a question.
  if (quality.retake) for (const med of meds) if (med.match.status === 'accepted') { med.match.status = 'ask'; med.match.reason = 'photo_hard_to_read'; }
  return { meds, unread, bagDosing, rows, quality };
}

/**
 * Bags with guide cards print the amounts on the receipt beside them, under a name that is often cut short:
 * "새로모아 1 2 90" belongs to the card "새로모아캡슐". A line goes to the card whose name it resembles, or to none.
 */
function fromReceipt(rows, meds, columns, slope, decimals) {
  const cards = meds.filter((m) => m.left > columns.at.days);
  if (!cards.length) return;
  const edge = columns.at.perDose - columns.gap * 0.6;
  for (const [index, row] of rows.entries()) {
    if (index <= columns.heading) continue;
    const to = columns.at.days + columns.gap * 0.6;
    // a line that shows only one or two of its three numbers may have swapped some with the line above
    const whole = numbersRightOf(row, edge, slope).filter((n) => n.x < to).length === 3;
    const more = amounts(columnNumbers(row, edge, columns, slope, to), decimals);
    const name = canonical(row.items.filter((it) => along(it, slope) < edge).map((it) => it.text).join(''));
    if (!more || !isDoseRow(more) || name.length < 3) continue;
    const alike = cards.map((med) => ({ med, score: Math.max(...[-1, 0, 1].map((d) => likeness(name, med.match.product.canon.slice(0, name.length + d)))) })).sort((a, b) => b.score - a.score);
    row.claimed = true;
    row.numbers = {};
    if (whole && alike[0].score >= 0.6 && (alike.length < 2 || alike[0].score - alike[1].score >= 0.12)) fill(alike[0].med.dosing, more);
  }
}

/**
 * Hand the lines without a medicine to the medicine they belong to. What stands above the list, or below it
 * when the medicines carry no lines of their own, is the instruction for the whole bag, which is returned.
 */
function readLinesBetween(rows, meds, lanes, columns, decimals, slope) {
  let bagDosing = null;
  lanes.forEach((_, lane) => {
    const mine = meds.filter((m) => m.lane === lane).sort((a, b) => a.v - b.v);
    const steps = mine.slice(1).map((m, i) => m.v - mine[i].v).filter((d, i) => d > 0.5 * mine[i].h);
    const reach = steps.length ? Math.max(...steps) * 1.1 : Infinity;
    const lines = rows.filter((row) => !row.real.length && !row.named && (row.texts[lane] || Object.keys(row.numbers).length));

    // Numbers centred in a tall cell stand a little above or below the line with the name.
    if (columns) mine.forEach((med, i) => {
      if (!med.alone || med.left > columns.at.perDose) return; // amounts stand to the right of their name
      const next = mine[i + 1];
      const below = (row) => row.items.some((it) => /[가-힣]{2}/.test(it.text) && Math.abs(leftOf(it, slope) - med.left) < 3 * med.h);
      for (const row of lines) {
        // a line of the cell's own text ("[항생제] 1 3 5") goes with the name above it; numbers on a line of their own may also stand a little above their name
        const from = below(row) ? med.v : med.v - 1.2 * med.h;
        const to = next ? next.v - (below(row) ? 0 : 1.2 * next.h) : med.v + Math.min(reach, 5 * med.h);
        if (row.v <= from || row.v >= to) continue;
        const more = amounts(row.numbers, decimals);
        if (!more) continue;
        if (med.dosing.perDose === undefined || med.dosing.timesPerDay === undefined) row.claimed = true;
        fill(med.dosing, more);
      }
    });

    const after = [];
    for (const row of lines) {
      const text = row.texts[lane];
      const d = lanes.length > 1 ? parseDosing(text, { bareNumbers: false }) : row.dosing;
      if (!hasDosing(d)) continue;
      const above = mine.filter((m) => m.v < row.v).pop();
      if (!above) { if (inWords(text) && (d.slots.length || d.meal || d.timesPerDay)) bagDosing = mergeBagDosing(bagDosing, d); continue; }
      if (above === mine[mine.length - 1]) { after.push({ row, d, text }); continue; }
      // amounts printed at the end of the name's own line stand a little above it on a curved page
      const next = mine[mine.indexOf(above) + 1];
      if (isDoseRow(d) && !isSentence(text) && next.alone && !isDoseRow(next.dosing) && isDoseRow(above.dosing) && above.dosing.timesPerDay !== undefined && next.v - row.v < 1.5 * next.h) { fill(next.dosing, d); continue; }
      if (!above.alone) continue;
      if (isDoseRow(d) && !isSentence(text)) { if (!isDoseRow(above.dosing)) above.below = true; fill(above.dosing, d); } else fill(above.dosing, fromGuide(d, text));
    }

    // Below the last medicine: its own line when the others have theirs, otherwise the instruction for all.
    const last = mine[mine.length - 1];
    if (!last) return;
    const others = mine.slice(0, -1);
    const own = last.alone && !isDoseRow(last.dosing) && (lanes.length > 1 || (others.length ? others.filter((m) => m.below || (m.dosing.perDose !== undefined && m.dosing.timesPerDay !== undefined)).length >= Math.max(1, others.length / 2) : true));
    for (const { row, d, text } of after) {
      const near = row.v - last.v < Math.min(reach, lanes.length > 1 ? Infinity : 6 * last.h);
      if ((own || !inWords(text)) && near && last.alone && isDoseRow(d) && !isSentence(text)) fill(last.dosing, d);
      else if (near && isSentence(text)) fill(last.dosing, fromGuide(d, text));
      else if (lanes.length > 1) { if (last.alone) fill(last.dosing, isSentence(text) ? fromGuide(d, text) : d); }
      else if (inWords(text) && (d.slots.length || d.meal || d.timesPerDay)) bagDosing = mergeBagDosing(bagDosing, d);
    }
  });
  return bagDosing;
}

/**
 * Medicines are given for up to two weeks, or by the week, or in fives. On a soft photo "30" reads as "38" or "36"
 * and "60" as "69": such a day count is left open. Medicines of one bag also usually last equally long, so a count
 * that differs from the others only by a stroke that is easily misread (1 or 7) or by a first digit is left open too.
 */
const oddDays = (n) => n > 15 && n % 5 !== 0 && n % 7 !== 0 && /[3689]$/.test(String(n));
function doubtfulDays(meds) {
  const read = meds.map((m) => m.dosing.days).filter((n) => n !== undefined);
  const agreed = (n) => read.filter((d) => d === n).length >= 2 && read.every((d) => d === n || Math.floor(d / 10) !== Math.floor(n / 10));
  for (const { dosing } of meds) if (oddDays(dosing.days) && !agreed(dosing.days)) delete dosing.days;
  // "7" days for one and "1" for another: one of the two is misread
  const strokes = (days) => String(days).replace(/7/g, '1');
  const now = meds.map((m) => m.dosing.days);
  meds.forEach(({ dosing }, i) => { if (now[i] !== undefined && now.some((n) => n !== undefined && n !== now[i] && strokes(n) === strokes(now[i]))) delete dosing.days; });
  const counts = new Map();
  for (const { dosing } of meds) if (dosing.days !== undefined) counts.set(dosing.days, (counts.get(dosing.days) || 0) + 1);
  const [usual, votes] = [...counts].sort((a, b) => b[1] - a[1])[0] || [];
  if (!(votes >= 2)) return;
  for (const { dosing } of meds) {
    if (dosing.days === undefined || dosing.days === usual || counts.get(dosing.days) > 1) continue;
    const a = strokes(dosing.days); const b = strokes(usual);
    if (a.endsWith(b) || b.endsWith(a)) delete dosing.days;
  }
}

/** Lines that are laid out like a medicine but were not matched to one. */
function findUnread(rows, names, sure, slope, registry) {
  const out = [];
  rows.forEach((row, index) => {
    // the stretches of the row that no match used
    const taken = row.real.map((m) => [m.start, m.end]);
    const pieces = [];
    let piece = null;
    row.lattice.chars.forEach((c, i) => {
      const used = taken.some(([s, e]) => i >= s && i < e);
      const separator = c.masked || (c.ch === '/' && !/\d/.test((row.lattice.chars[i + 1] || {}).ch || ''));
      if (used || separator || (piece && piece.item !== c.item)) { if (piece) pieces.push(piece); piece = null; }
      if (used || separator) return;
      if (!piece) piece = { item: c.item, text: '' };
      piece.text += c.ch;
    });
    if (piece) pieces.push(piece);
    const next = rows[index + 1];
    const doseBelow = Boolean(next && !next.real.length && isDoseRow(next.dosing));
    for (const p of pieces) {
      const text = p.text.replace(/^[\s\d.,·:;-]+/, '').trim();
      const letters = (text.match(/[가-힣]/g) || []).length;
      if (letters < 3) continue;
      const nameLike = endsLikeMedicine(text) && !/[.,]?\s*(니다|세요|시오|하며|하고)/.test(text);
      const firstInRow = p.item === 0;
      const ownDose = !row.real.length && firstInRow && (isDoseRow(row.dosing) || (row.table && isDoseRow(row.table)) || doseBelow) && !/\d\s*(정|캡슐|포|회|일)/.test(text) && !/(니다|세요|시오)/.test(text);
      const listed = row.real.length > 0 && row.lattice.items[p.item].text.includes('/') && letters >= 3;
      if (NOT_A_NAME.test(text) || (NOT_A_FORM.test(text) && !FORM.test(text.replace(NOT_A_FORM, '')))) continue;
      if (!((nameLike && (row.real.length > 0 || ownDose || letters <= 14)) || ownDose || listed)) continue;
      if (isField(text) || /^.?[밀필일]리그/.test(text)) continue; // a receipt's field, the tail of a strength
      const it = row.items[p.item];
      const spot = { row, text, line: it.text, match: null, form: nameLike, h: it.h, em: it.em, v: down(it, slope), left: leftOf(it, slope), boxLeft: leftOf(it, slope) };
      if (!listed && (isIngredientLine(spot, names, registry) || !setLikeAName(spot, sure))) continue;
      out.push({ row: index, text, box: it.box, quad: it.quad, dosing: row.real.length ? parseDosing('') : complete(row.table || row.dosing, null) });
    }
  });
  return out;
}

/**
 * Rows that carry the three amounts of a medicine ("1  3  5") while the name beside them could not be read at all.
 * They are counted against the medicines found: a receipt repeats the list of the guide, so a row is only
 * reported when there are more rows of amounts than medicines.
 */
function unnamedDoses(rows, meds, unread, slope) {
  const dosed = rows.map((row, index) => ({ row, index, numbers: numbersRightOf(row, -Infinity, slope) })).filter((r) => r.numbers.length === 3 && plausible(r.numbers.map((n) => n.text)));
  if (dosed.length <= meds.length + unread.length) return [];
  const out = [];
  for (const { row, index, numbers } of dosed) {
    if (row.real.length || row.named || row.claimed) continue;
    const from = numbers[0].x;
    const beside = row.items.filter((it) => along(it, slope) < from && /[가-힣A-Za-z/]/.test(it.text) && !NOT_A_NAME.test(it.text));
    const box = beside.length ? unionBox(beside) : [Math.min(...rows.flatMap((r) => r.items.map((it) => it.box[0]))), Math.min(...row.items.map((it) => it.box[1])), Math.min(...row.items.map((it) => it.box[0])), Math.max(...row.items.map((it) => it.box[3]))];
    if (box[2] - box[0] < 20) continue;
    const dosing = amounts({ perDose: numbers[0].text, timesPerDay: numbers[1].text, days: numbers[2].text }, false);
    out.push({ row: index, text: beside.map((it) => it.text).join(' '), box, quad: beside.length === 1 ? beside[0].quad : undefined, dosing: complete(dosing, null) });
  }
  return out;
}

/** Several rows can each hold a piece of the bag-wide instruction ("1일 3회", "30일분", "식후 30분"). */
function mergeBagDosing(a, b) {
  if (!a) return b;
  const out = { ...a, slots: a.slots.length ? a.slots : b.slots };
  for (const key of ['timesPerDay', 'days', 'meal', 'mealMinutes']) if (out[key] === undefined && b[key] !== undefined) out[key] = b[key];
  return out;
}

function unionBox(items) {
  return [Math.min(...items.map((x) => x.box[0])), Math.min(...items.map((x) => x.box[1])), Math.max(...items.map((x) => x.box[2])), Math.max(...items.map((x) => x.box[3]))];
}

/**
 * Is this photo good enough to rely on? The recogniser reports how sure it is of every line. The app asks for a
 * better photo, and takes nothing on trust from this one, when
 *   - the typical line reads badly,
 *   - the typical medicine name reads badly, even if the large print around it is fine,
 *   - a quarter of the lines came out as gibberish: then some of them were medicines.
 */
export function photoQuality(boxes, meds, unread = [], rows = [], { retakeBelow = 0.8, namesBelow = 0.9, gibberish = 0.6, gibberishShare = 0.25 } = {}) {
  const read = boxes.filter((b) => b.text && typeof b.confidence === 'number');
  const lines = read.filter((b) => b.text.trim().length >= 4);
  if (lines.length < 3) return { lines: lines.length, confidence: 0, retake: true };
  const confidence = median(lines.map((b) => b.confidence));
  const names = median(meds.filter((m) => m.match.status === 'accepted').map((m) => m.match.confidence));
  // An envelope says "three times a day" in large print and names the medicines in small: what counts is how the
  // lines with the medicines read, also those that only raised a question.
  const sureOf = (list) => { const known = list.map((it) => it.confidence).filter((c) => typeof c === 'number'); return known.length ? Math.min(...known) : 1; };
  const listed = median([...meds.map((m) => sureOf(m.match.items.map((i) => rows[m.row].items[i]))), ...unread.map((u) => sureOf(rows[u.row].items.filter((it) => /[가-힣]{2}/.test(it.text))))]);
  const words = read.filter((b) => !/^[\d.,\s]+$/.test(b.text));
  const lost = words.filter((b) => b.confidence < gibberish).length / Math.max(1, words.length);
  return { lines: lines.length, confidence, names, listed, lost, retake: confidence < retakeBelow || (names !== undefined && names < namesBelow) || listed < retakeBelow || lost > gibberishShare };
}
