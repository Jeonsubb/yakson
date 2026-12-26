// The fields every dispensed bag carries besides the medicines: which pharmacy, when, for whom.
// They answer three practical questions: whom to call, whether the bag is left over from an earlier
// illness, and whether all the bags on the table belong to the same person.

import { toJamo } from './hangul.js';

const NOT_A_PHARMACY = /^(가까운|다니는|단골|구입한|인근|해당|아래|위|이|저희|본)$|처방|조제/;

const NOT_A_NAME = /^(성명|이름|환자|귀하|고객|본인|보호자|약사|의사|번호|명|님|발행|조제|처방|교부|질병|기호|복용|방법|안내|정보)$/;

/** The first believable date in a line. A date never starts or ends inside a longer number (receipt numbers do look like dates). */
function findDate(s) {
  for (const m of s.matchAll(/(?<![\d-])(20\d{2})(?:\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})|[-./\s]*(\d{2})[-./\s]*(\d{2}))(?![\d])/g)) {
    const [y, mo, d] = [Number(m[1]), Number(m[2] || m[4]), Number(m[3] || m[5])];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}

/**
 * @param {{text:string}[]} rows  printed rows, top to bottom
 * @returns {{pharmacy?:string, phone?:string, clinic?:string, dispensed?:string, age?:number, ageFromYear?:boolean, sex?:'m'|'f', patient?:string}}
 */
export function readHeader(rows) {
  const out = {};
  let anyDate = null;
  for (const { text } of rows) {
    const s = text.normalize('NFKC');
    let m;
    if (!out.pharmacy && (m = [...s.matchAll(/([가-힣A-Za-z0-9]{2,12})약국/g)].find((x) => !NOT_A_PHARMACY.test(x[1])))) out.pharmacy = m[1].replace(/^약(?=[가-힣]{2})/, '') + '약국';
    // area codes and mobile prefixes in use; the handset sign in front is often read as a digit
    if (!out.phone && (m = s.match(/(?<!\d)\d?(02|0[3-6][1-5]|070|010|050\d)\s*[-).]?\s*(\d{3,4})\s*[-.]\s*(\d{4})(?!\d)/))) out.phone = `${m[1]}-${m[2]}-${m[3]}`;
    if (!out.clinic && (m = s.match(/([가-힣]{2,18}(?:의원|병원|의료원|보건소))(?![가-힣])/))) out.clinic = m[1].replace(/^.*?(처방기관|발행기관|의료기관|기관명|처방)/, '');
    const date = findDate(s);
    // the day it was dispensed is labelled; a bag also carries the days it was prescribed, paid and last visited
    if (date && !out.dispensed && /조\s*제/.test(s)) out.dispensed = date;
    if (date && !anyDate) anyDate = date;
    if (out.age === undefined && (m = s.match(/(?<!\d)(\d{1,3})\s*세(?![가-힣])/)) && Number(m[1]) <= 115) out.age = Number(m[1]);
    if (out.birthYear === undefined && (m = s.match(/(?<!\d)((?:19|20)\d{2})\s*년\s*생/))) out.birthYear = Number(m[1]);
    if (!out.sex && (m = s.match(/(?:[(,/\s]|년\s*생\s*\/?\s*)(남|여)\s*(?=[,/)]|\s*만?\s*\d{1,3}\s*세|\s*$)/))) out.sex = m[1] === '여' ? 'f' : 'm';
    if (!out.patient) out.patient = findPatient(s);
    if (!out.patient) delete out.patient;
  }
  if (!out.dispensed && anyDate) out.dispensed = anyDate;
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
