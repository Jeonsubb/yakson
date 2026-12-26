// Reads the dosing instructions printed on a bag: how much, how often, for how
// long and when. Plain pattern matching on the recognised text; anything it
// cannot read stays unknown and is shown as unknown, it is never filled in.

// "10 매일" is not ten sheets and "5 알파..." not five pills: a unit that begins an everyday word or a name is none
const UNIT = '(정(?![도해기제장상확보])|캡슐|캅셀|포(?![함장도])|ml|mL|㎖|cc|방울|매(?![일우식주월끼번])|개(?![월선봉인])|스푼|알(?![가-힣]{2})|tab|cap|T|C)';
const NUM = '(\\d+(?:\\.\\d+)?|\\d+\\s*/\\s*\\d+)';

/** No medicine for home use is taken more often than this in a day; a "7" is a misread "1". */
export const MOST_TIMES = 6;

const toNumber = (s) => {
  if (s.includes('/')) { const [a, b] = s.split('/').map((x) => Number(x.trim())); return b ? a / b : NaN; }
  return Number(s);
};

/**
 * @param {string} text one line (or the row of a table) from a bag
 * @returns {{perDose?:number, unit?:string, timesPerDay?:number, days?:number, slots:string[],
 *            meal?:'before'|'after'|'between'|'with', mealMinutes?:number, asNeeded:boolean, perDay?:number,
 *            notDaily?:{times:number, every:'week'|'month'|'other_day'}}}
 *   `slots` holds only the times of day that are printed; complete() fills in the usual ones.
 *   `notDaily` marks medicines that are not taken every day ("주 1회"). Reading a weekly tablet as a daily
 *   one is among the most dangerous dosing mistakes there are, so such a line never yields a daily count.
 * @param {{bareNumbers?:boolean}} [options] whether "1 3 5" at the end of a line may be read as the three amounts;
 *   off when the caller knows where on the page the columns are
 */
export function parseDosing(text, { bareNumbers = true } = {}) {
  const s = String(text || '').normalize('NFKC').replace(/\s+/g, ' ').replace(/캡[슬술습을]/g, '캡슐'); // the recogniser's usual slip
  const out = { slots: [], asNeeded: false };

  // "1일 1회 60일분" is once a day for 60 days: that "1회" is a count, not "per dose"
  let m = s.match(new RegExp('(?<!(?:일|하루|매일)\\s{0,2})1\\s*회\\s*(?:에\\s*)?' + NUM + '(?![\\d.]|\\s*일)\\s*' + UNIT + '?'));
  if (m && toNumber(m[1]) <= 20) { out.perDose = toNumber(m[1]); if (m[2]) out.unit = m[2]; }
  if (out.perDose === undefined) {
    // "2정씩", "1포": the unit must follow the number directly, so "5mg" or "8시간" never count as a dose;
    // nor does the "5mL" of a syrup's strength, "500mg/5mL"
    const re = new RegExp('(^|[^\\d./])' + NUM + '\\s*' + UNIT + '(?![a-zA-Z가-힣]*그[램람])\\s*(씩)?', 'g');
    let best = null;
    let x;
    while ((x = re.exec(s))) {
      const value = toNumber(x[2]);
      if (!(value > 0 && value <= 20) || /^0\d/.test(x[2]) || /0\s$/.test(s.slice(0, x.index) + x[1])) continue; // "05정", "0 5정": a lost decimal point
      if (!best || (x[4] && !best[4])) best = x;
    }
    if (best) { out.perDose = toNumber(best[2]); out.unit = best[3]; }
    else {
      // "1캡슐씩 1일 2회" with the unit misread: the number still stands where the amount stands
      m = s.match(/(?:^|(?<!0)\s)((?!0\d)\d+(?:\.\d+)?)\s?(?!일|회|번|시|분|주|개|년|월|차|층|호|동)[가-힣]{2,4}\s*(?:1\s*일|하루)\s*\d\s*(?:회|번)/);
      if (m && Number(m[1]) > 0 && Number(m[1]) <= 20) out.perDose = Number(m[1]);
    }
  }

  const notDaily = parseNotDaily(s);
  if (notDaily) out.notDaily = notDaily;
  else {
    // Without "a day" in front, "1회" means "per dose" ("1회 투약량", "1회 2정"), so only "1회 30일분" counts as once a day.
    m = s.match(/(?:1\s*일|하루|매일)\s*(?:에\s*)?(\d+|한|두|세|네)\s*(?:회|번|차례)/)
      || s.match(/(?:^|[^\d])([2-8])\s*(?:회|번)\s*(?:복용(?!량)|투여(?!량)|씩|$|[,\s]|\d+\s*일)/)
      || s.match(/(?:^|[^\d])(1)\s*회\s*\d+\s*일\s*[분본븐]/);
    const times = m ? COUNT[m[1]] || Number(m[1]) : 0;
    if (times >= 1 && times <= MOST_TIMES) out.timesPerDay = times;
  }

  // "5일분", "총 30일", "7일간". Not "1일 3회" or the column heading "1일 횟수": there "1일" means "a day".
  m = s.match(/(\d+)\s*일\s*[분본븐]/) || s.match(/(\d+)\s*일\s*(?:간|치|동안)/) || s.match(/(?:^|[\s,(:·]|총|회|번)(\d+)\s*일(?![가-힣])(?!\s*\d+\s*(?:회|번))(?!\s*(?:횟수|투여|복용))/); // not the cut-off "...정300일(리그램)"
  if (m && Number(m[1]) >= (/[분본븐간치]|동안/.test(m[0]) ? 1 : 2) && Number(m[1]) <= 365) out.days = Number(m[1]);

  // "1일13일분": the "회" in between was lost, and with it where one number ends and the next begins
  if (out.timesPerDay === undefined && /(?:^|[^\d])1\s*일\s*\d{2,}\s*일/.test(s)) delete out.days;

  // Table layout: the three columns "amount per dose | times a day | days" arrive as bare numbers at the end of the row.
  if (bareNumbers && out.perDose === undefined && out.timesPerDay === undefined && !notDaily) {
    const tokens = s.trim().split(' ');
    const tail = [];
    while (tokens.length && /^\d+(?:\.\d+)?$/.test(tokens[tokens.length - 1])) tail.unshift(Number(tokens.pop()));
    if (tail.length >= 3) {
      const [a, b, c] = tail.slice(-3);
      if (a > 0 && a <= 20 && b >= 1 && b <= MOST_TIMES && c >= 1 && c <= 365 && Number.isInteger(b) && Number.isInteger(c)) { out.perDose = a; out.timesPerDay = b; if (out.days === undefined) out.days = c; }
    }
  }

  if (/아침/.test(s)) out.slots.push('morning');
  if (/점심|(?<![가-힣])낮(?![가-힣])|(?<![가-힣])낮에/.test(s)) out.slots.push('noon'); // not "혈압을 낮추는"
  if (/저녁/.test(s)) out.slots.push('evening');
  if (/취침|자기\s*전|잠자기|주무시기/.test(s)) out.slots.push('bedtime');

  m = s.match(/(식전|식후|식간|식사\s*직후|식사\s*중|식사와\s*함께|공복)\s*(?:(\d+)\s*(분|시간))?/);
  if (m) {
    out.meal = /식전|공복/.test(m[1]) ? 'before' : /식간/.test(m[1]) ? 'between' : /중|함께/.test(m[1]) ? 'with' : 'after';
    if (m[2]) out.mealMinutes = Number(m[2]) * (m[3] === '시간' ? 60 : 1);
    else if (/직후/.test(m[1])) out.mealMinutes = 0;
  }
  if (/필요\s*시|아플\s*때|증상\s*시|통증\s*시|열\s*날\s*때/.test(s)) out.asNeeded = true;

  // "?회": the count is printed but was not read; then the times of day are not counted either
  if (out.timesPerDay === undefined && out.slots.length && !out.asNeeded && !notDaily && !/\?\s*(?:회|번)/.test(s)) out.timesPerDay = out.slots.length;
  if (out.perDose !== undefined && out.timesPerDay !== undefined) out.perDay = Math.round(out.perDose * out.timesPerDay * 1000) / 1000;
  return out;
}

const COUNT = { 한: 1, 두: 2, 세: 3, 네: 4 };

/** "주 1회", "1주일에 한 번", "격일", "월 1회". */
function parseNotDaily(s) {
  let m = s.match(/(?<![가-힣\d])(?:매\s*주|1\s*주일?(?:에)?|일\s*주일(?:에)?|주)\s*(\d+|한|두|세)\s*(?:회|번)/);
  if (m) return { times: COUNT[m[1]] || Number(m[1]), every: 'week' };
  if (/격일|이틀에\s*(?:한|1)\s*(?:번|회)|2\s*일에\s*(?:한|1)\s*(?:번|회)/.test(s)) return { times: 1, every: 'other_day' };
  m = s.match(/(?<![가-힣\d])(?:매\s*월|한\s*달에|1\s*개월에|월)\s*(\d+|한)\s*(?:회|번)/);
  if (m) return { times: COUNT[m[1]] || Number(m[1]), every: 'month' };
  return null;
}

export function defaultSlots(timesPerDay) {
  if (timesPerDay === 1) return ['morning'];
  if (timesPerDay === 2) return ['morning', 'evening'];
  if (timesPerDay === 3) return ['morning', 'noon', 'evening'];
  if (timesPerDay === 4) return ['morning', 'noon', 'evening', 'bedtime'];
  return [];
}

export const hasDosing = (d) => d.perDose !== undefined || d.timesPerDay !== undefined || d.days !== undefined || d.slots.length > 0 || d.meal !== undefined || d.asNeeded || Boolean(d.notDaily);

/**
 * Fill what a medicine's own row does not say from the instruction that applies to the whole bag, then
 * put it at the usual times of day when none are printed.
 * @param {boolean} [ownColumns] the bag has columns for the amounts. A number missing there was not read;
 *   it is left unknown instead of being replaced by the bag-wide instruction.
 */
export function complete(own, bagWide, ownColumns = false) {
  const out = { ...own, slots: [...own.slots] };
  if (out.notDaily) { delete out.timesPerDay; delete out.perDay; return out; }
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
  const notDaily = [];
  const unknown = [];
  for (const med of meds) {
    const d = med.dosing;
    if (!d) { unknown.push(med); continue; }
    if (d.notDaily) { notDaily.push(med); continue; }
    if (d.asNeeded) { asNeeded.push(med); continue; }
    if (!d.slots.length) { unknown.push(med); continue; }
    for (const slot of d.slots) plan[slot].push(med);
  }
  return { order, plan, asNeeded, notDaily, unknown };
}
