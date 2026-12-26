// Turns the text boxes read from one photo into the medicines on that bag.
// Works on any list of {text, box:[x0,y0,x1,y1]} so it can be tested without a model.
//
// Korean pharmacies have no common layout. What the ones we looked at share is a list of names with, for each,
// the amounts on the same line, in columns, on the line below or once for the whole bag; around that list
// there may be guide texts, ingredient lines in small type, a receipt, a blank form to fill in by hand and
// an advertisement. The rules below say which of those a line belongs to.

import { parseDosing, hasDosing, complete } from './dosing.js';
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

const COLUMN = { perDose: /투약량|투여량|1회량|용량/g, timesPerDay: /횟수|회수/g, days: /일수/g };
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
    for (const it of row.items) {
      const heads = Object.entries(COLUMN).flatMap(([key, re]) => [...it.text.matchAll(re)].map((m) => [key, m.index + m[0].length / 2]));
      // one heading per box is centred over its column; several read as one box are placed by their letters
      for (const [key, centre] of heads) at[key] = along(it, slope) + (heads.length > 1 ? centre / it.text.length - 0.5 : 0) * it.w;
    }
    if (at.timesPerDay !== undefined && at.days !== undefined && at.days > at.timesPerDay) {
      if (at.perDose === undefined) at.perDose = 2 * at.timesPerDay - at.days;
      const columns = { at, gap: Math.min(at.days - at.timesPerDay, Math.abs(at.timesPerDay - at.perDose)), heading: index };
      return row.items.some((it) => Object.values(COLUMN).filter((re) => it.text.search(re) >= 0).length > 1) ? settle(columns, rows, slope) : columns;
    }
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

/** The bare numbers of a row to the right of a position, each with its place along the row. */
function numbersRightOf(row, from, slope) {
  const out = [];
  row.items.forEach((it) => {
    if (!/^[\d.,\s]+$/.test(it.text)) return;
    for (const m of it.text.matchAll(/\d+(?:[.,]\d+)?/g)) {
      const x = along(it, slope) + ((m.index + m[0].length / 2) / it.text.length - 0.5) * it.w;
      if (x > from) out.push({ x, text: m[0].replace(',', '.') });
    }
  });
  return out.sort((a, b) => a.x - b.x);
}

/**
 * The numbers of one row that stand in the amount columns; what is not legible stays out.
 * On a photo taken at an angle the columns drift sideways from row to row, so `columns` follows them down.
 */
function columnNumbers(row, from, columns, slope) {
  const got = {};
  const drift = [];
  for (const n of numbersRightOf(row, from, slope)) {
    const key = KEYS.reduce((a, b) => (Math.abs(n.x - columns.at[b]) < Math.abs(n.x - columns.at[a]) ? b : a));
    if (Math.abs(n.x - columns.at[key]) < columns.gap * 0.45 && got[key] === undefined) { got[key] = n.text; drift.push(n.x - columns.at[key]); }
  }
  if (drift.length) { const d = median(drift); for (const key of KEYS) columns.at[key] += d; }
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
  if (Number.isInteger(times) && times >= 1 && times <= 8) out.timesPerDay = times;
  if (Number.isInteger(days) && days >= 1 && days <= 365) out.days = days;
  return out.perDose === undefined && out.timesPerDay === undefined && out.days === undefined ? null : out;
}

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
  for (const key of ['perDose', 'unit', 'timesPerDay', 'days', 'meal', 'mealMinutes', 'notDaily']) if (own[key] === undefined && more[key] !== undefined) own[key] = more[key];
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
    const meals = [...text.matchAll(/식후(?:30분|즉시)?|식전(?:30분)?|식사직[전후]|공복|식간/g)].map((m) => m[0]);
    if (!slots.length && !meals.length) continue;
    const rest = text.replace(/1일|일분|회|매|물약은|아침|점심|저녁|취침전?|식후(?:30분|즉시)?|식전(?:30분)?|식사직[전후]|공복|식간|[\d①-⑨□■☐☑▢○●vV√✓.,·:~_/(){}[\]-]/g, '');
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
const isIngredientLine = (spot, names) => (!spot.form || SALT.test(spot.line)) && names.some((n) => n.form && n.match !== spot.match && spot.v > n.v && spot.v - n.v < 4.5 * n.h && Math.abs(spot.left - n.left) < 1.5 * n.h
  && (spot.em < 0.85 * n.em || namesIngredientOf(spot.text, n.match.product)));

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
  names = names.filter((n) => !isIngredientLine(n, names));
  const sure = names.filter((n) => n.match.status === 'accepted');
  names = names.filter((n) => n.match.status === 'accepted' || n.match.probability >= 0.6 || setLikeAName(n, sure));
  for (const row of rows) row.real = names.filter((n) => n.row === row).map((n) => n.match);

  const form = blankForm(rows);
  const columns = findColumns(rows, slope);
  const decimals = rows.some((row) => row.items.some((it) => /^\d{1,2}\.\d0$/.test(it.text.trim())));
  const lanes = lanesOf(rows, names);
  rows.forEach((row, index) => {
    row.v = down(row.items.reduce((a, b) => (b.w > a.w ? b : a)), slope);
    row.texts = lanes.map((_, k) => row.items.filter((it) => !form.has(it) && laneAt(lanes, leftOf(it, slope)) === k).map((it) => it.text.trim()).join(' '));
    row.dosing = parseDosing(row.texts.join(' '));
    row.numbers = {};
    row.table = null;
    if (row.real.length > 1) return;
    const name = names.find((n) => n.row === row);
    const last = name ? row.items[Math.max(...name.match.items)] : null;
    const nameEnd = last ? along(last, slope) + last.w / 2 : -Infinity;
    if (columns && index > columns.heading) row.numbers = columnNumbers(row, Math.max(nameEnd, name ? -Infinity : columns.at.perDose - columns.gap * 0.6), columns, slope);
    else if (!columns && name) { const three = numbersRightOf(row, nameEnd, slope); if (three.length === 3) KEYS.forEach((key, i) => { row.numbers[key] = three[i].text; }); }
    row.table = amounts(row.numbers, decimals);
  });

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
      if (n.row.real.length === 1 && n.row.table) fill(earlier.dosing, n.row.table);
      else if (n.row.real.length === 1 && isDoseRow(n.row.dosing)) fill(earlier.dosing, n.row.dosing);
      continue;
    }
    // When a row names several medicines ("A정 / B정 / C정") it carries no dose of its own.
    const lane = laneAt(lanes, n.left);
    const alone = n.row.real.length === 1;
    const text = n.row.texts[lane];
    let dosing = parseDosing('');
    if (alone && n.row.table) dosing = fill(n.row.table, fromGuide(n.row.dosing, text));
    else if (alone || lanes.length > 1) dosing = lanes.length > 1 ? parseDosing(text) : { ...n.row.dosing, slots: [...n.row.dosing.slots] };
    meds.push({ row: rows.indexOf(n.row), ...place, text: m.read, match: m, dosing, lane, v: n.v, h: n.h, alone: alone || lanes.length > 1, below: false });
  }

  const unread = findUnread(rows, names, sure, slope);
  for (const u of unread) rows[u.row].named = true;
  const bagDosing = readLinesBetween(rows, meds, lanes, Boolean(columns), decimals);
  unread.push(...unnamedDoses(rows, meds, unread, slope));
  for (const med of meds) {
    med.dosing = complete(med.dosing, bagDosing, Boolean(columns));
    delete med.lane; delete med.v; delete med.h; delete med.alone; delete med.below;
  }
  const quality = photoQuality(boxes, meds);
  // nothing found, or more lines lost than read: the photo is the problem
  if (!meds.length || unread.length > meds.length) quality.retake = true;
  // On a photo that reads this badly nothing is taken on trust: every match becomes a question.
  if (quality.retake) for (const med of meds) if (med.match.status === 'accepted') { med.match.status = 'ask'; med.match.reason = 'photo_hard_to_read'; }
  return { meds, unread, bagDosing, rows, quality };
}

/**
 * Hand the lines without a medicine to the medicine they belong to. What stands above the list, or below it
 * when the medicines carry no lines of their own, is the instruction for the whole bag, which is returned.
 */
function readLinesBetween(rows, meds, lanes, hasColumns, decimals) {
  let bagDosing = null;
  lanes.forEach((_, lane) => {
    const mine = meds.filter((m) => m.lane === lane).sort((a, b) => a.v - b.v);
    const steps = mine.slice(1).map((m, i) => m.v - mine[i].v).filter((d, i) => d > 0.5 * mine[i].h);
    const reach = steps.length ? Math.max(...steps) * 1.1 : Infinity;
    const lines = rows.filter((row) => !row.real.length && !row.named && (row.texts[lane] || Object.keys(row.numbers).length));

    // Numbers centred in a tall cell stand a little above or below the line with the name.
    if (hasColumns) mine.forEach((med, i) => {
      if (!med.alone) return;
      const from = med.v - 1.2 * med.h;
      const to = i + 1 < mine.length ? mine[i + 1].v - 1.2 * mine[i + 1].h : med.v + Math.min(reach, 5 * med.h);
      for (const row of lines) {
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
      const d = lanes.length > 1 ? parseDosing(text) : row.dosing;
      if (!hasDosing(d)) continue;
      const above = mine.filter((m) => m.v < row.v).pop();
      if (!above) { if (d.slots.length || d.meal || d.timesPerDay) bagDosing = mergeBagDosing(bagDosing, d); continue; }
      if (above === mine[mine.length - 1]) { after.push({ row, d, text }); continue; }
      if (!above.alone) continue;
      if (isDoseRow(d) && !isSentence(text)) { if (!isDoseRow(above.dosing)) above.below = true; fill(above.dosing, d); } else fill(above.dosing, fromGuide(d, text));
    }

    // Below the last medicine: its own line when the others have theirs, otherwise the instruction for all.
    const last = mine[mine.length - 1];
    if (!last) return;
    const others = mine.slice(0, -1);
    const own = last.alone && !isDoseRow(last.dosing) && (lanes.length > 1 || (others.length ? others.filter((m) => m.below).length >= Math.max(1, others.length / 2) : true));
    for (const { row, d, text } of after) {
      const near = row.v - last.v < Math.min(reach, lanes.length > 1 ? Infinity : 6 * last.h);
      if (own && near && isDoseRow(d) && !isSentence(text)) fill(last.dosing, d);
      else if (near && isSentence(text)) fill(last.dosing, fromGuide(d, text));
      else if (lanes.length > 1) { if (last.alone) fill(last.dosing, isSentence(text) ? fromGuide(d, text) : d); }
      else if (d.slots.length || d.meal || d.timesPerDay) bagDosing = mergeBagDosing(bagDosing, d);
    }
  });
  return bagDosing;
}

/** Lines that are laid out like a medicine but were not matched to one. */
function findUnread(rows, names, sure, slope) {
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
      if (!listed && (isIngredientLine(spot, names) || !setLikeAName(spot, sure))) continue;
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
  const plausible = (numbers) => {
    const three = numbers.length === 3 ? numbers.map((n) => n.text) : null;
    return three && Number(three[0]) > 0 && Number(three[0]) <= 50 && /^[1-8]$/.test(three[1]) && /^[1-9]\d{0,2}$/.test(three[2]) && Number(three[2]) <= 365;
  };
  const dosed = rows.map((row, index) => ({ row, index, numbers: numbersRightOf(row, -Infinity, slope) })).filter((r) => plausible(r.numbers));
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
 *   - the typical medicine name reads badly, even if the large print around it is fine, or
 *   - a quarter of the lines came out as gibberish: then some of them were medicines.
 */
export function photoQuality(boxes, meds, { retakeBelow = 0.8, namesBelow = 0.9, gibberish = 0.6, gibberishShare = 0.25 } = {}) {
  const read = boxes.filter((b) => b.text && typeof b.confidence === 'number');
  const lines = read.filter((b) => b.text.trim().length >= 4);
  if (lines.length < 3) return { lines: lines.length, confidence: 0, retake: true };
  const confidence = median(lines.map((b) => b.confidence));
  const names = median(meds.filter((m) => m.match.status === 'accepted').map((m) => m.match.confidence));
  const words = read.filter((b) => !/^[\d.,\s]+$/.test(b.text));
  const lost = words.filter((b) => b.confidence < gibberish).length / Math.max(1, words.length);
  return { lines: lines.length, confidence, names, lost, retake: confidence < retakeBelow || (names !== undefined && names < namesBelow) || lost > gibberishShare };
}
