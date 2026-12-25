// Turns the text boxes read from one photo into the medicines on that bag.
// Works on any list of {text, box:[x0,y0,x1,y1]} so it can be tested without a model.

import { parseDosing, hasDosing, inherit } from './dosing.js';
import { maskRow } from './matcher.js';
import { RowLattice, latticeFromText } from './lattice.js';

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
  const slopes = items.filter((it) => it.slope !== null).map((it) => it.slope).sort((a, b) => a - b);
  const pageSlope = slopes.length ? slopes[slopes.length >> 1] : 0;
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
    else rows.push({ anchor: it, slope: it.slope !== null ? it.slope : pageSlope, items: [it] });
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

const signature = (m) => m.product.group || 'p' + m.product.id;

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

  const meds = [];
  let bagDosing = null;
  const seen = new Map(); // ingredients -> medicine already listed from this bag
  rows.forEach((row, index) => {
    const { real } = row;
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
      const earlier = seen.get(signature(m));
      if (earlier) {
        // The same medicine printed twice on one bag (label and guide): keep the better reading.
        if (earlier.match.status !== 'accepted' && m.status === 'accepted') { earlier.match = m; earlier.box = box; }
        continue;
      }
      // When a row names several medicines ("A정 / B정 / C정") it carries no dose of its own.
      let dosing = real.length > 1 ? parseDosing('') : row.dosing;
      // Some layouts print the dose on the line under the name.
      const next = rows[index + 1];
      if (real.length === 1 && !isDoseRow(dosing) && next && !next.real.length && isDoseRow(next.dosing)) {
        dosing = { ...next.dosing, days: next.dosing.days !== undefined ? next.dosing.days : dosing.days };
        row.takesNextRow = true;
      }
      const med = { row: index, box, quad: parts.length === 1 ? parts[0].quad : undefined, text: m.read, match: m, dosing };
      seen.set(signature(m), med);
      meds.push(med);
    }
  });

  for (const med of meds) med.dosing = inherit(med.dosing, bagDosing);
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
      const ownDose = !row.real.length && firstInRow && (isDoseRow(row.dosing) || doseBelow) && !/\d\s*(정|캡슐|포|회|일)/.test(text) && !/(니다|세요|시오)/.test(text);
      const listed = row.real.length > 0 && row.lattice.items[p.item].text.includes('/') && letters >= 3;
      if ((nameLike && (row.real.length > 0 || ownDose || letters <= 14)) || ownDose || listed) out.push({ row: index, text, box: row.items[p.item].box, quad: row.items[p.item].quad, dosing: row.real.length ? parseDosing('') : row.dosing });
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
