// The fields every dispensed bag carries besides the medicines: which pharmacy, when, for whom.
// They answer three practical questions: whom to call, whether the bag is left over from an earlier
// illness, and whether all the bags on the table belong to the same person.

import { likeness } from './hangul.js';

const NOT_A_PHARMACY = /^(가까운|다니는|단골|구입한|인근|해당|아래|위|이|저희|본)$|처방|조제/;

const NOT_A_NAME = /^(성명|이름|환자|귀하|고객|본인|보호자|약사|의사|번호|명|님|발행|조제|처방|교부|질병|기호|복용|방법|안내|정보)$/;

/** The believable dates in a line. A date never starts or ends inside a longer number (receipt numbers do look like dates). */
function findDates(s, oldest) {
  const out = [];
  for (const m of s.matchAll(/(?<![\d-])(20\d{2})(?:\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})|[-./\s]*(\d{2})[-./\s]*(\d{2}))(?![\d])/g)) {
    const [y, mo, d] = [Number(m[1]), Number(m[2] || m[4]), Number(m[3] || m[5])];
    if (y < oldest || mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    // the recogniser tends to lose one of two equal digits: a lone "1" may be an "11"
    out.push({ day: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, shaky: m[2] === '1' || m[3] === '1', digits: m[0].replace(/\D/g, '') });
  }
  return out;
}

/** Could one be a misreading of the other? */
function alike(a, b) {
  if (a === b) return true;
  const p = a.replace(/-/g, ''); const q = b.replace(/-/g, '');
  let diff = 0;
  for (let i = 0; i < 8; i++) if (p[i] !== q[i]) diff++;
  return diff === 1;
}

/**
 * The day the bag was dispensed. The labelled date counts, but bags print the day two or three times (guide, receipt,
 * the start of the receipt number), so a misread digit is outvoted. When the readings disagree and none wins,
 * the day stays unknown: a wrong one would call a fresh bag a leftover.
 */
function dispensedOn(rows, today) {
  const seen = []; const serials = [];
  const oldest = (today || new Date()).getFullYear() - 10; // nobody keeps a pill bag longer; "2006" is a misread "2026"
  for (const row of rows) {
    const s = row.text.normalize('NFKC');
    const labelled = /조\s*제/.test(s);
    // the day the prescription was written, or of the next visit, is another day and has no vote
    if (!labelled && /교\s*부|처\s*방|내\s*원|진\s*료|예\s*약/.test(s)) continue;
    for (const d of findDates(s, oldest)) if (clear(row, d.digits, 0.7, 0.88)) seen.push({ ...d, labelled });
    for (const m of s.matchAll(/(?<!\d)(20\d{2})(\d{2})(\d{2})[-\s]\d{3,7}(?!\d)/g)) serials.push(`${m[1]}-${m[2]}-${m[3]}`);
  }
  const limit = today ? new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1) : null;
  const inFuture = (day) => limit && new Date(`${day}T00:00:00`) > limit;
  const first = seen.find((d) => d.labelled) || seen[0];
  if (!first) return undefined;
  const family = seen.filter((d) => alike(d.day, first.day));
  const votes = new Map();
  for (const d of family) votes.set(d.day, (votes.get(d.day) || 0) + 1);
  for (const day of serials) if (alike(day, first.day)) votes.set(day, (votes.get(day) || 0) + 1);
  const ranked = [...votes].filter(([day]) => !inFuture(day)).sort((x, y) => y[1] - x[1]);
  if (!ranked.length || (ranked.length > 1 && ranked[0][1] === ranked[1][1])) return undefined;
  const [day, count] = ranked[0];
  if (count === 1 && family.length === 1 && family[0].shaky) return undefined;
  return day;
}

/**
 * @param {{text:string}[]} rows  printed rows, top to bottom
 * @param {{today?:Date}} [options]  with today's date, days that have not come yet are taken for misreadings
 * @returns {{pharmacy?:string, phone?:string, clinic?:string, dispensed?:string, age?:number, ageFromYear?:boolean, sex?:'m'|'f', patient?:string}}
 */
export function readHeader(rows, { today } = {}) {
  const out = {};
  const dispensed = dispensedOn(rows, today);
  if (dispensed) out.dispensed = dispensed;
  const pharmacies = [];
  for (const row of rows) {
    const { items } = row;
    const s = row.text.normalize('NFKC');
    let m;
    for (const x of s.matchAll(/([가-힣A-Za-z0-9]{2,12})약국(?!용)/g)) if (!NOT_A_PHARMACY.test(x[1])) {
      const holder = (items || []).find((i) => i.text.normalize('NFKC').includes(x[0]));
      pharmacies.push({ name: x[1].replace(/^약(?=[가-힣]{2})/, '') + '약국', confidence: holder && typeof holder.confidence === 'number' ? holder.confidence : 0.9 });
    }
    // area codes and mobile prefixes in use; the handset sign in front is often read as a digit
    if (!out.phone && (m = s.match(/(?<!\d)\d?(02|0[3-6][1-5]|070|010|050\d)\s*[-).]?\s*(\d{3,4})\s*[-.]\s*(\d{4})(?!\d)/)) && clear(row, m[1] + m[2] + m[3], 0.8)) out.phone = `${m[1]}-${m[2]}-${m[3]}`;
    if (!out.clinic && (m = s.match(/([가-힣]{2,18}(?:의원|병원|의료원|보건소))(?![가-힣])/))) out.clinic = m[1].replace(/^.*?(처방기관|발행기관|의료기관|기관명|처방)/, '');
    if (out.age === undefined && (m = s.match(/(?<!\d)(\d{1,3})\s*세(?![가-힣])/)) && Number(m[1]) <= 115 && clear(row, m[1])) out.age = Number(m[1]);
    if (out.birthYear === undefined && (m = s.match(/(?<!\d)((?:19|20)\d{2})\s*년\s*생/)) && clear(row, m[1])) out.birthYear = Number(m[1]);
    if (!out.sex && (m = s.match(/(?:[(,/\s]|년\s*생\s*\/?\s*)(남|여)\s*(?=[,/)]|\s*만?\s*\d{1,3}\s*세|\s*$)/))) out.sex = m[1] === '여' ? 'f' : 'm';
    if (!out.patient) out.patient = findPatient(s);
    if (!out.patient) delete out.patient;
  }
  // the name stands on the bag two or three times: the reading that recurs, then the clearest one
  const times = (p) => pharmacies.filter((q) => q.name === p.name).length;
  const best = pharmacies.sort((p, q) => times(q) - times(p) || q.confidence - p.confidence)[0];
  if (best) out.pharmacy = best.name;
  if (out.birthYear !== undefined) {
    // a bag that prints only the year of birth leaves the age open by one year
    if (out.age === undefined) {
      const at = out.dispensed ? Number(out.dispensed.slice(0, 4)) : new Date().getFullYear();
      if (at >= out.birthYear && at - out.birthYear <= 115) { out.age = at - out.birthYear; out.ageFromYear = true; }
    }
    delete out.birthYear;
  }
  return out;
}

/**
 * A number to dial, or an age to check against, is only taken when each of its digits was read with confidence.
 * Without the recogniser's own steps (in tests) the confidence of the box that holds it has to do.
 */
function clear(row, digits, atLeast = 0.9, boxAtLeast = 0.92) {
  if (row.lattice) {
    const read = row.lattice.chars.filter((c) => /\d/.test(c.ch));
    const text = read.map((c) => c.ch).join('');
    let best = 0;
    for (let at = text.indexOf(digits); at >= 0; at = text.indexOf(digits, at + 1)) best = Math.max(best, Math.min(...read.slice(at, at + digits.length).map((c) => c.conf)));
    return best >= atLeast;
  }
  const holders = (row.items || []).filter((i) => i.text.replace(/\D/g, '').includes(digits) && typeof i.confidence === 'number');
  return !holders.length || holders.some((i) => i.confidence >= boxAtLeast);
}

function findPatient(s) {
  const tries = [
    /[환한][자지]\s*(?:성\s*명|명|이\s*름)?\s*[:;.]?\s*(?:명\s+)?([가-힣]{2,4})(?![가-힣])/g,
    /(?:^|\s|\d)([가-힣]{2,4})\s*(?:귀하|님)(?![가-힣])/g,
  ];
  for (const re of tries) {
    for (const m of s.matchAll(re)) {
      const name = m[1].replace(/^(성명|명)(?=[가-힣]{2})/, '');
      if (name.length >= 2 && !NOT_A_NAME.test(name)) return name;
    }
  }
  return undefined;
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
 * Ages are compared through the year of birth, because an old bag shows a younger age. Names are compared
 * letter by letter, because one misread letter must not raise a false alarm.
 */
export function differentPeople(a, b) {
  if (!a || !b) return false;
  const born = (h) => (h.age !== undefined && h.dispensed ? Number(h.dispensed.slice(0, 4)) - h.age : undefined);
  if (born(a) !== undefined && born(b) !== undefined) { if (Math.abs(born(a) - born(b)) > 1) return true; }
  else if (a.age !== undefined && b.age !== undefined && Math.abs(a.age - b.age) > 2) return true;
  if (a.patient && b.patient) return likeness(a.patient, b.patient) < 0.5;
  return false;
}
