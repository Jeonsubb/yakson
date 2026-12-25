// Turns the text boxes read from one photo into the medicines on that bag.
// Works on any list of {text, box:[x0,y0,x1,y1]} so it can be tested without a model.

import { parseDosing, hasDosing, complete } from './dosing.js';
import { maskRow } from './matcher.js';
import { RowLattice, latticeFromText } from './lattice.js';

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
      ...b, w, h, cx: (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy: (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4,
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
  const bare = (m) => m.product.printed.replace(/\d[\d./:,]*(밀리그[램람]|마이크로그[램람]|mcg|μg|mg|g|그램|%|밀리리터|ml)?$/i, '');
  return bare(a) === bare(b) && (!a.strengthRead || !b.strengthRead);
}

const COLUMN = { perDose: /투약량|투여량|1회량|용량/g, timesPerDay: /횟수|회수/g, days: /일수/g };

/** Position along the row: rows of a tilted photo run along the page's own slope. */
const along = (it, slope) => (it.cx + it.cy * slope) / Math.sqrt(1 + slope * slope);

/** Where the columns "amount per dose | times a day | days" are, taken from the heading of the table. */
function findColumns(rows, slope) {
  for (const row of rows) {
    const at = {};
    for (const it of row.items) {
      const heads = Object.entries(COLUMN).flatMap(([key, re]) => [...it.text.matchAll(re)].map((m) => [key, m.index + m[0].length / 2]));
      // one heading per box is centred over its column; several read as one box are placed by their letters
      for (const [key, centre] of heads) at[key] = along(it, slope) + (heads.length > 1 ? centre / it.text.length - 0.5 : 0) * it.w;
    }
    if (at.timesPerDay !== undefined && at.days !== undefined && at.days > at.timesPerDay) {
      if (at.perDose === undefined) at.perDose = 2 * at.timesPerDay - at.days;
      return { at, gap: Math.min(at.days - at.timesPerDay, Math.abs(at.timesPerDay - at.perDose)) };
    }
  }
  return null;
}

/** The bare numbers printed to the right of the name, each with its place along the row. */
function numbersRightOf(row, item, slope) {
  const from = along(row.items[item], slope) + row.items[item].w / 2;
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
 * Read a medicine's amounts from the columns of the table; what is not legible stays unknown.
 * On a photo taken at an angle the columns drift sideways from row to row, so `columns` follows them down.
 */
function dosingFromColumns(row, item, columns, slope, decimals) {
  const numbers = numbersRightOf(row, item, slope);
  const got = {};
  if (columns) {
    const drift = [];
    for (const n of numbers) {
      const key = Object.keys(COLUMN).reduce((a, b) => (Math.abs(n.x - columns.at[b]) < Math.abs(n.x - columns.at[a]) ? b : a));
      if (Math.abs(n.x - columns.at[key]) < columns.gap * 0.45 && got[key] === undefined) { got[key] = n.text; drift.push(n.x - columns.at[key]); }
    }
    if (drift.length) { const d = drift.sort((a, b) => a - b)[drift.length >> 1]; for (const key of Object.keys(COLUMN)) columns.at[key] += d; }
  } else if (numbers.length === 3) [got.perDose, got.timesPerDay, got.days] = numbers.map((n) => n.text);
  else return null;
  const out = { slots: [], asNeeded: false };
  // in a column of "1.00, 0.50" a lost decimal point turns 1.00 into 100
  if (got.perDose && decimals && /^\d{1,2}[05]0$/.test(got.perDose)) got.perDose = got.perDose.slice(0, -2) + '.' + got.perDose.slice(-2);
  const dose = Number(got.perDose); const times = Number(got.timesPerDay); const days = Number(got.days);
  if (dose > 0 && dose <= 50) out.perDose = dose;
  if (Number.isInteger(times) && times >= 1 && times <= 8) out.timesPerDay = times;
  if (Number.isInteger(days) && days >= 1 && days <= 365) out.days = days;
  if (out.perDose !== undefined && out.timesPerDay !== undefined) out.perDay = Math.round(out.perDose * out.timesPerDay * 1000) / 1000;
  return out.perDose === undefined && out.timesPerDay === undefined && out.days === undefined ? null : out;
}

// Dosage-form words that end a Korean medicine name.
const FORM_WORD = /(정|캡슐|캅셀|시럽|과립|현탁액|산|액|환)(?=\d|\(|\s|$)/;
const isDoseRow = (d) => d.perDose !== undefined || (d.timesPerDay !== undefined && d.days !== undefined);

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
  for (const row of rows) {
    row.lattice = maskRow(new RowLattice(row.items.map((it) => ({ text: it.text, lattice: it.lattice || latticeFromText(it.text, registry.alphabet, it.confidence || 0.99), confidence: it.confidence })), registry.alphabet));
    row.matches = registry.matchRow(row.lattice, options);
    row.real = row.matches.filter((m) => m.status);
    row.dosing = parseDosing(row.text);
  }

  const slope = pageSlope(rows.flatMap((row) => row.items));
  const columns = findColumns(rows, slope);
  const decimals = rows.some((row) => row.items.some((it) => /^\d{1,2}\.\d0$/.test(it.text.trim())));

  const meds = [];
  let bagDosing = null;
  rows.forEach((row, index) => {
    const { real } = row;
    row.table = real.length <= 1 && row.items.length > 1 ? dosingFromColumns(row, real.length ? Math.max(...real[0].items) : 0, columns, slope, decimals) : null;
    if (!real.length) {
      // an instruction for the whole bag ("아침, 저녁 식후 30분") is a row with timing but no medicine
      const d = row.dosing;
      const previous = rows[index - 1];
      const belongsToNameAbove = previous && previous.takesNextRow;
      if (!belongsToNameAbove && hasDosing(d) && (d.slots.length || d.meal || d.timesPerDay)) bagDosing = mergeBagDosing(bagDosing, d);
      return;
    }
    for (const m of real) {
      const parts = m.items.map((i) => row.items[i]);
      const box = unionBox(parts);
      const earlier = meds.find((x) => samePrint(x.match, m));
      if (earlier) {
        // The same medicine printed twice on one bag (label and guide): keep the better reading.
        if (earlier.match.status !== 'accepted' && m.status === 'accepted') { earlier.match = m; earlier.box = box; }
        continue;
      }
      // When a row names several medicines ("A정 / B정 / C정") it carries no dose of its own.
      let dosing = row.table || (real.length > 1 ? parseDosing('') : row.dosing);
      // Some layouts print the dose on the line under the name.
      const next = rows[index + 1];
      if (real.length === 1 && !isDoseRow(dosing) && next && !next.real.length && isDoseRow(next.dosing)) {
        dosing = { ...next.dosing, days: next.dosing.days !== undefined ? next.dosing.days : dosing.days };
        row.takesNextRow = true;
      }
      meds.push({ row: index, box, quad: parts.length === 1 ? parts[0].quad : undefined, text: m.read, match: m, dosing });
    }
  });

  for (const med of meds) med.dosing = complete(med.dosing, bagDosing, Boolean(columns));
  const quality = photoQuality(boxes);
  // On a photo that reads this badly nothing is taken on trust: every match becomes a question.
  if (quality.retake) for (const med of meds) if (med.match.status === 'accepted') { med.match.status = 'ask'; med.match.reason = 'photo_hard_to_read'; }
  return { meds, unread: findUnread(rows), bagDosing, rows, quality };
}

/** Lines that are laid out like a medicine but were not matched to one. */
function findUnread(rows) {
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
      const nameLike = FORM_WORD.test(text) && !/[.,]?\s*(니다|세요|시오|하며|하고)/.test(text);
      const firstInRow = p.item === 0;
      const ownDose = !row.real.length && firstInRow && (isDoseRow(row.dosing) || (row.table && isDoseRow(row.table)) || doseBelow) && !/\d\s*(정|캡슐|포|회|일)/.test(text) && !/(니다|세요|시오)/.test(text);
      const listed = row.real.length > 0 && row.lattice.items[p.item].text.includes('/') && letters >= 3;
      if ((nameLike && (row.real.length > 0 || ownDose || letters <= 14)) || ownDose || listed) out.push({ row: index, text, box: row.items[p.item].box, quad: row.items[p.item].quad, dosing: row.real.length ? parseDosing('') : complete(row.table || row.dosing, null) });
    }
  });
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
 * Is this photo good enough to rely on? The recogniser reports how sure it is of every character;
 * when the typical line is read with little confidence the app asks for a better photo instead of
 * presenting a half-read bag as complete.
 */
export function photoQuality(boxes, { retakeBelow = 0.88 } = {}) {
  const lines = boxes.filter((b) => b.text && b.text.trim().length >= 4 && typeof b.confidence === 'number');
  if (lines.length < 3) return { lines: lines.length, confidence: 0, retake: true };
  const sorted = lines.map((b) => b.confidence).sort((a, b) => a - b);
  const confidence = sorted[sorted.length >> 1];
  return { lines: lines.length, confidence, retake: confidence < retakeBelow };
}
