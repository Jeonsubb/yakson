// Turns the text boxes read from one photo into the medicines on that bag.
// Works on any list of {text, box:[x0,y0,x1,y1]} so it can be tested without a model.

import { parseDosing, hasDosing, inherit } from './dosing.js';

/** Group text boxes into rows by vertical overlap, left to right inside a row. */
export function groupRows(boxes) {
  const items = boxes.filter((b) => b.text && b.text.trim()).map((b) => ({ ...b, cy: (b.box[1] + b.box[3]) / 2, h: b.box[3] - b.box[1] }));
  items.sort((a, b) => a.cy - b.cy);
  const rows = [];
  for (const it of items) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(it.cy - row.cy) < Math.max(it.h, row.h) * 0.6) {
      row.items.push(it);
      row.cy = row.items.reduce((s, x) => s + x.cy, 0) / row.items.length;
      row.h = Math.max(row.h, it.h);
    } else rows.push({ cy: it.cy, h: it.h, items: [it] });
  }
  for (const row of rows) {
    row.items.sort((a, b) => a.box[0] - b.box[0]);
    row.text = row.items.map((x) => x.text.trim()).join(' ');
    row.box = [Math.min(...row.items.map((x) => x.box[0])), Math.min(...row.items.map((x) => x.box[1])), Math.max(...row.items.map((x) => x.box[2])), Math.max(...row.items.map((x) => x.box[3]))];
    row.confidence = Math.min(...row.items.map((x) => (typeof x.confidence === 'number' ? x.confidence : 1)));
  }
  return rows;
}

/**
 * @param {{text:string, box:number[], confidence?:number}[]} boxes  recogniser output for one photo
 * @param {import('./matcher.js').Registry} registry
 * @returns {{meds:object[], bagDosing:object|null, rows:object[]}}
 */
export function readBag(boxes, registry) {
  const rows = groupRows(boxes);
  const meds = [];
  let bagDosing = null;
  const usedProducts = new Set();
  rows.forEach((row, index) => {
    // A name can be split over two boxes or sit alone in its cell: try the whole row first, then each box.
    let match = registry.matchLine(row.text);
    let source = row;
    if (!match || match.status !== 'accepted') {
      for (const item of row.items) {
        const m = registry.matchLine(item.text);
        if (m && (!match || m.similarity > match.similarity)) { match = m; source = item; }
      }
    }
    row.match = match || null;
    if (!match) {
      const d = parseDosing(row.text);
      // an instruction for the whole bag ("아침, 저녁 식후 30분") is a row with timing but no medicine
      if (hasDosing(d) && (d.slots.length || d.meal) && !bagDosing) bagDosing = d;
      return;
    }
    if (usedProducts.has(match.product.id)) return; // the same name printed twice on one bag (label + guide)
    usedProducts.add(match.product.id);
    let dosing = parseDosing(row.text);
    // Some layouts print the dose on the line under the name.
    const next = rows[index + 1];
    if (!hasDosing(dosing) && next && !registry.matchLine(next.text)) { const d = parseDosing(next.text); if (d.perDose !== undefined || d.timesPerDay !== undefined) dosing = d; }
    meds.push({ row: index, box: source.box, text: source.text, ocrConfidence: source.confidence, match, dosing });
  });
  for (const med of meds) med.dosing = inherit(med.dosing, bagDosing);
  return { meds, bagDosing, rows };
}
