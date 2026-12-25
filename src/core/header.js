// The fields every dispensed bag carries besides the medicines: which pharmacy, when, for whom.
// They answer three practical questions: whom to call, whether the bag is left over from an earlier
// illness, and whether all the bags on the table belong to the same person.

import { toJamo } from './hangul.js';

const NOT_A_PHARMACY = /^(가까운|다니는|단골|구입한|인근|해당|아래|위|이|저희|본)$/;

/** @param {{text:string}[]} rows  printed rows, top to bottom */
export function readHeader(rows) {
  const out = {};
  for (const { text } of rows) {
    const s = text.normalize('NFKC');
    let m;
    if (!out.pharmacy && (m = s.match(/([가-힣A-Za-z0-9]{2,12})약국/)) && !NOT_A_PHARMACY.test(m[1])) out.pharmacy = m[1].replace(/^약(?=[가-힣]{2})/, '') + '약국';
    if (!out.phone && (m = s.match(/(?<!\d)\d?(0\d{1,2})\s*[-).]?\s*(\d{3,4})\s*[-.]\s*(\d{4})(?!\d)/))) out.phone = `${m[1]}-${m[2]}-${m[3]}`;
    if (!out.clinic && (m = s.match(/([가-힣]{2,14}(?:의원|병원|의료원|보건소))/))) out.clinic = m[1].replace(/^(처방기관|발행기관|처방)/, '');
    if (!out.dispensed && (m = s.match(/(20\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/) || s.match(/(20\d{2})[-./\s]*(\d{2})[-./\s]*(\d{2})(?!\d)/))) {
      const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) out.dispensed = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    if (out.age === undefined && (m = s.match(/(?<!\d)(\d{1,3})\s*세(?![가-힣])/)) && Number(m[1]) <= 115) out.age = Number(m[1]);
    if (!out.sex && (m = s.match(/[(,/\s](남|여)\s*(?=[,/)]|\s*만?\s*\d{1,3}\s*세)/))) out.sex = m[1] === '여' ? 'f' : 'm';
    if (!out.patient && ((m = s.match(/[환한][자지](?:명|성명|이름)?\s*[:;.]?\s*([가-힣]{2,4})(?![가-힣])/)) || (m = s.match(/(?:^|\s)([가-힣]{2,4})\s*(?:귀하|님)(?![가-힣])/)))) out.patient = m[1].replace(/^(성명|명)/, '');
  }
  return out;
}

/** The course on this bag should be over: days since dispensing minus days supplied, or null when unknown. */
export function daysPastSupply(header, days, today = new Date()) {
  if (!header || !header.dispensed || !days) return null;
  const [y, m, d] = header.dispensed.split('-').map(Number);
  const start = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((now - start) / 86400000) - days;
}

/**
 * Do two bags look like they were dispensed to different people?
 * Names are compared letter by letter, because one misread letter must not raise a false alarm.
 */
export function differentPeople(a, b) {
  if (!a || !b) return false;
  if (a.age !== undefined && b.age !== undefined && Math.abs(a.age - b.age) > 1) return true;
  if (a.patient && b.patient) {
    const x = toJamo(a.patient);
    const y = toJamo(b.patient);
    let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
    for (let i = 1; i <= x.length; i++) {
      const cur = [i];
      for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[y.length] / Math.max(x.length, y.length) > 0.5;
  }
  return false;
}
