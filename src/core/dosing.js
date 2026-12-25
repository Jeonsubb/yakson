// Reads the dosing instructions printed on a bag: how much, how often, for how
// long and when. Plain pattern matching on the recognised text; anything it
// cannot read stays unknown and is shown as unknown, it is never filled in.

const UNIT = '(정|캡슐|캅셀|포|ml|mL|㎖|cc|방울|매|개|스푼|알|tab|cap|T|C)';
const NUM = '(\\d+(?:\\.\\d+)?|\\d+\\s*/\\s*\\d+)';

const toNumber = (s) => {
  if (s.includes('/')) { const [a, b] = s.split('/').map((x) => Number(x.trim())); return b ? a / b : NaN; }
  return Number(s);
};

/**
 * @param {string} text one line (or the row of a table) from a bag
 * @returns {{perDose?:number, unit?:string, timesPerDay?:number, days?:number, slots:string[],
 *            meal?:'before'|'after'|'between'|'with', mealMinutes?:number, asNeeded:boolean, perDay?:number}}
 *   `slots` holds only the times of day that are printed; complete() fills in the usual ones.
 */
export function parseDosing(text) {
  const s = String(text || '').normalize('NFKC').replace(/\s+/g, ' ').replace(/캡[슬술습을]/g, '캡슐'); // the recogniser's usual slip
  const out = { slots: [], asNeeded: false };

  let m = s.match(new RegExp('1\\s*회\\s*(?:에\\s*)?' + NUM + '(?![\\d.]|\\s*일)\\s*' + UNIT + '?'));
  if (m && toNumber(m[1]) <= 20) { out.perDose = toNumber(m[1]); if (m[2]) out.unit = m[2]; }
  if (out.perDose === undefined) {
    // "2정씩", "1포": the unit must follow the number directly, so "5mg" or "8시간" never count as a dose
    const re = new RegExp('(^|[^\\d.])' + NUM + '\\s*' + UNIT + '(?![a-zA-Z가-힣]*그[램람])\\s*(씩)?', 'g');
    let best = null;
    let x;
    while ((x = re.exec(s))) {
      const value = toNumber(x[2]);
      if (!(value > 0 && value <= 20)) continue;
      if (!best || (x[4] && !best[4])) best = x;
    }
    if (best) { out.perDose = toNumber(best[2]); out.unit = best[3]; }
  }

  m = s.match(/(?:1\s*일|하루|매일)\s*(?:에\s*)?(\d+)\s*(?:회|번)/) || s.match(/(?:^|[^\d])(\d+)\s*(?:회|번)\s*(?:복용|투여|씩|$|[,\s])/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 8) out.timesPerDay = Number(m[1]);

  // "5일분", "총 30일", "7일간". Not "1일 3회" or the column heading "1일 횟수": there "1일" means "a day".
  m = s.match(/(\d+)\s*일\s*[분본븐]/) || s.match(/(\d+)\s*일\s*(?:간|치|동안)/) || s.match(/(?:^|[^\d.])(\d+)\s*일(?![가-힣])(?!\s*\d+\s*(?:회|번))(?!\s*(?:횟수|투여|복용))/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 365) out.days = Number(m[1]);

  // Table layout: the three columns "amount per dose | times a day | days" arrive as bare numbers at the end of the row.
  if (out.perDose === undefined && out.timesPerDay === undefined) {
    const tokens = s.trim().split(' ');
    const tail = [];
    while (tokens.length && /^\d+(?:\.\d+)?$/.test(tokens[tokens.length - 1])) tail.unshift(Number(tokens.pop()));
    if (tail.length >= 3) {
      const [a, b, c] = tail.slice(-3);
      if (a > 0 && a <= 20 && b >= 1 && b <= 8 && c >= 1 && c <= 365 && Number.isInteger(b) && Number.isInteger(c)) { out.perDose = a; out.timesPerDay = b; if (out.days === undefined) out.days = c; }
    }
  }

  if (/아침/.test(s)) out.slots.push('morning');
  if (/점심|낮/.test(s)) out.slots.push('noon');
  if (/저녁/.test(s)) out.slots.push('evening');
  if (/취침|자기\s*전|잠자기|주무시기/.test(s)) out.slots.push('bedtime');

  m = s.match(/(식전|식후|식간|식사\s*직후|식사\s*중|식사와\s*함께|공복)\s*(?:(\d+)\s*(분|시간))?/);
  if (m) {
    out.meal = /식전|공복/.test(m[1]) ? 'before' : /식간/.test(m[1]) ? 'between' : /중|함께/.test(m[1]) ? 'with' : 'after';
    if (m[2]) out.mealMinutes = Number(m[2]) * (m[3] === '시간' ? 60 : 1);
    else if (/직후/.test(m[1])) out.mealMinutes = 0;
  }
  if (/필요\s*시|아플\s*때|증상\s*시|통증\s*시|열\s*날\s*때/.test(s)) out.asNeeded = true;

  if (out.timesPerDay === undefined && out.slots.length && !out.asNeeded) out.timesPerDay = out.slots.length;
  if (out.perDose !== undefined && out.timesPerDay !== undefined) out.perDay = Math.round(out.perDose * out.timesPerDay * 1000) / 1000;
  return out;
}

export function defaultSlots(timesPerDay) {
  if (timesPerDay === 1) return ['morning'];
  if (timesPerDay === 2) return ['morning', 'evening'];
  if (timesPerDay === 3) return ['morning', 'noon', 'evening'];
  if (timesPerDay === 4) return ['morning', 'noon', 'evening', 'bedtime'];
  return [];
}

export const hasDosing = (d) => d.perDose !== undefined || d.timesPerDay !== undefined || d.days !== undefined || d.slots.length > 0 || d.meal !== undefined || d.asNeeded;

/**
 * Fill what a medicine's own row does not say from the instruction that applies to the whole bag, then
 * put it at the usual times of day when none are printed.
 * @param {boolean} [ownColumns] the bag has columns for the amounts. A number missing there was not read;
 *   it is left unknown instead of being replaced by the bag-wide instruction.
 */
export function complete(own, bagWide, ownColumns = false) {
  const out = { ...own, slots: [...own.slots] };
  if (bagWide) {
    for (const key of ownColumns ? ['meal', 'mealMinutes'] : ['timesPerDay', 'days', 'meal', 'mealMinutes']) if (out[key] === undefined && bagWide[key] !== undefined) out[key] = bagWide[key];
    if (!out.slots.length && bagWide.slots.length && out.timesPerDay === bagWide.slots.length) out.slots = [...bagWide.slots];
  }
  if (!out.slots.length && out.timesPerDay && !out.asNeeded) { out.slots = defaultSlots(out.timesPerDay); out.slotsAssumed = true; }
  if (out.perDose !== undefined && out.timesPerDay !== undefined) out.perDay = Math.round(out.perDose * out.timesPerDay * 1000) / 1000;
  return out;
}

/** Day plan: slot -> medicines to take then. */
export function buildSchedule(meds) {
  const order = ['morning', 'noon', 'evening', 'bedtime'];
  const plan = Object.fromEntries(order.map((s) => [s, []]));
  const asNeeded = [];
  const unknown = [];
  for (const med of meds) {
    const d = med.dosing;
    if (!d) { unknown.push(med); continue; }
    if (d.asNeeded) { asNeeded.push(med); continue; }
    if (!d.slots.length) { unknown.push(med); continue; }
    for (const slot of d.slots) plan[slot].push(med);
  }
  return { order, plan, asNeeded, unknown };
}
