// The rule engine. No model is involved here: every finding is a lookup in the
// official DUR tables (data/dur.json, built by scripts/build-data.mjs) and
// carries the notice it comes from, so it can be checked against the source.

import { ingredientGroup } from './matcher.js';

export const SEVERITY = { stop: 3, caution: 2, note: 1 };

const AGE_UNIT_IN_YEARS = { 세: 1, 개월: 1 / 12, 주: 1 / 52.1775 };

export class DurEngine {
  /**
   * @param {object} dur         data/dur.json
   * @param {object} ingredients data/ingredients.json  code -> [english, korean, classNo, route]
   */
  constructor(dur, ingredients = {}) {
    this.dur = dur;
    this.ingredients = ingredients;
    this.pairs = new Map();
    for (const [a, b, reason, notice] of dur.contra) this.pairs.set(a + '|' + b, [reason, notice]);
    this.elderly = new Set(dur.elderly);
    this.lactation = new Set(dur.lactation);
  }

  notice(index) {
    const [number, date] = this.dur.notices[index].split('|');
    return { number, date };
  }

  ingredientName(code) {
    const row = this.ingredients[code];
    if (!row) return { en: '', ko: '' };
    const english = row[0] || (/^[\x00-\x7f]+$/.test(row[1]) ? row[1] : '');
    return { en: english, ko: /[가-힣]/.test(row[1]) ? row[1] : '' };
  }

  pair(codeA, codeB) {
    const key = codeA < codeB ? codeA + '|' + codeB : codeB + '|' + codeA;
    return this.pairs.get(key) || null;
  }

  /**
   * @param {{id:string|number, name:string, codes:string[], perDay?:number, days?:number}[]} meds
   * @param {{ageYears?:number, pregnant?:boolean, breastfeeding?:boolean}} profile
   */
  check(meds, profile = {}) {
    const findings = [];
    const checkable = meds.filter((m) => m.codes && m.codes.length);
    const unchecked = meds.filter((m) => !m.codes || !m.codes.length);

    // ---- pairs: contraindicated combinations, the same ingredient twice, the same therapeutic group twice
    for (let i = 0; i < checkable.length; i++) {
      for (let j = i + 1; j < checkable.length; j++) {
        const a = checkable[i];
        const b = checkable[j];
        let contra = null;
        for (const ca of a.codes) {
          for (const cb of b.codes) {
            const hit = this.pair(ca, cb);
            if (hit) { contra = { ca, cb, hit }; break; }
          }
          if (contra) break;
        }
        if (contra) {
          findings.push({
            type: 'contraindicated_pair', severity: 'stop', meds: [a.id, b.id],
            ingredients: [this.ingredientName(contra.ca), this.ingredientName(contra.cb)],
            reasonKo: this.dur.reasons[contra.hit[0]], reasonIndex: contra.hit[0],
            notice: this.notice(contra.hit[1]), source: 'usjnt_taboo',
          });
        }
        const groupsA = new Set(a.codes.map(ingredientGroup));
        const shared = b.codes.map(ingredientGroup).find((g) => groupsA.has(g));
        if (shared) {
          const code = a.codes.find((c) => ingredientGroup(c) === shared);
          findings.push({ type: 'same_ingredient', severity: 'caution', meds: [a.id, b.id], ingredients: [this.ingredientName(code)], source: 'ingredient_code' });
        } else if (!contra) {
          const dupA = new Set(a.codes.flatMap((c) => this.dur.dup[c] || []));
          const dup = b.codes.flatMap((c) => this.dur.dup[c] || []).find((g) => dupA.has(g));
          if (dup !== undefined) {
            const [className, groupNo] = this.dur.dupGroups[dup].split('|');
            findings.push({ type: 'duplicate_class', severity: 'caution', meds: [a.id, b.id], classKo: className, group: groupNo, source: 'dup_class' });
          }
        }
      }
    }

    // ---- single medicines against the person
    const age = typeof profile.ageYears === 'number' ? profile.ageYears : null;
    for (const m of checkable) {
      if (age !== null) {
        let hit = null;
        for (const code of m.codes) {
          for (const [limit, unit, cond, detail, notice] of this.dur.age[code] || []) {
            const limitYears = limit * (AGE_UNIT_IN_YEARS[unit] || 1);
            const applies = cond === '미만' ? age < limitYears : cond === '이하' ? age <= limitYears : cond === '이상' ? age >= limitYears : cond === '초과' ? age > limitYears : false;
            if (applies) { hit = { limit, unit, cond, detail, notice, code }; break; }
          }
          if (hit) break;
        }
        if (hit) {
          findings.push({
            type: 'age_contraindicated', severity: 'stop', meds: [m.id], ingredients: [this.ingredientName(hit.code)],
            limit: { value: hit.limit, unit: hit.unit, condition: hit.cond }, reasonKo: this.dur.details[hit.detail],
            notice: this.notice(hit.notice), source: 'age_taboo',
          });
        }
        if (age >= 65) {
          const code = m.codes.find((c) => this.elderly.has(c));
          if (code) findings.push({ type: 'elderly_caution', severity: 'caution', meds: [m.id], ingredients: [this.ingredientName(code)], source: 'elderly_caution' });
        }
      }
      if (profile.pregnant) {
        const code = m.codes.find((c) => this.dur.pregnancy[c]);
        if (code) {
          const [grade, detail, notice] = this.dur.pregnancy[code];
          findings.push({
            type: 'pregnancy', severity: grade === 1 ? 'stop' : 'caution', grade, meds: [m.id], ingredients: [this.ingredientName(code)],
            reasonKo: this.dur.details[detail], notice: this.notice(notice), source: 'pregnancy_taboo',
          });
        }
      }
      if (profile.breastfeeding) {
        const code = m.codes.find((c) => this.lactation.has(c));
        if (code) findings.push({ type: 'lactation', severity: 'caution', meds: [m.id], ingredients: [this.ingredientName(code)], source: 'lactation_caution' });
      }
      if (typeof m.days === 'number') {
        const code = m.codes.find((c) => this.dur.period[c] !== undefined && m.days > this.dur.period[c]);
        if (code) findings.push({ type: 'duration', severity: 'caution', meds: [m.id], ingredients: [this.ingredientName(code)], maxDays: this.dur.period[code], days: m.days, source: 'period_caution' });
      }
    }

    // ---- daily ceilings, added up across every bag on the table
    const totals = new Map();
    for (const m of checkable) {
      // A strength that was not read leaves several codes; the ceiling is only computed when they agree.
      const rulesPerCode = m.codes.map((c) => this.dur.dose[c]).filter(Boolean);
      if (!rulesPerCode.length) continue;
      const byName = new Map();
      for (const rules of rulesPerCode) for (const r of rules) { const list = byName.get(r[0]) || []; list.push(r); byName.set(r[0], list); }
      for (const [name, rules] of byName) {
        const consistent = rules.every((r) => r[1] === rules[0][1] && r[2] === rules[0][2]) && rules.length === m.codes.filter((c) => this.dur.dose[c]).length;
        let t = totals.get(name);
        if (!t) totals.set(name, (t = { name, max: rules[0][1], unit: rules[0][3], note: rules[0][4], amount: 0, meds: [], unknown: [] }));
        // Only tablets and capsules are added up: the table gives the amount per tablet. For syrups and
        // powders the amount is per bottle, per mL or per sachet depending on the row, so no total is claimed.
        if (typeof m.perDay === 'number' && consistent && m.codes.every(isCountable)) { t.amount += m.perDay * rules[0][2]; t.meds.push(m.id); }
        else t.unknown.push(m.id);
        if (rules[0][1] < t.max) t.max = rules[0][1];
      }
    }
    for (const t of totals.values()) {
      const noteKo = this.dur.doseNotes ? this.dur.doseNotes[t.note] : '';
      if (t.amount > t.max + 1e-9) {
        findings.push({ type: 'dose_over', severity: 'stop', meds: [...t.meds, ...t.unknown], ingredientKo: t.name, total: round(t.amount), max: t.max, unit: t.unit, reasonKo: noteKo, counted: t.meds.length, notCounted: t.unknown.length, source: 'dose_caution' });
      } else if (t.meds.length + t.unknown.length >= 2) {
        findings.push({ type: 'dose_shared', severity: 'caution', meds: [...t.meds, ...t.unknown], ingredientKo: t.name, total: t.unknown.length ? null : round(t.amount), max: t.max, unit: t.unit, reasonKo: noteKo, source: 'dose_caution' });
      }
    }

    findings.sort((a, b) => SEVERITY[b.severity] - SEVERITY[a.severity]);
    return { findings, checked: checkable.map((m) => m.id), unchecked: unchecked.map((m) => m.id) };
  }
}

const round = (x) => Math.round(x * 100) / 100;

// HIRA ingredient codes end in route + form: A = by mouth, TB/TR/TE/TD/TC/TL/TO tablets, CH/CS/CR/CE capsules.
const isCountable = (code) => /^.{6}A(T[BREDCLO]|C[HSRE])$/.test(code);
