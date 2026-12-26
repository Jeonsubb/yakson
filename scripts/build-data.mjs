// Builds the compact indices the app ships with, from the official public files.
// Usage: node scripts/build-data.mjs <dir-with-raw-csv>   (see docs/DATA.md for the file list)
// Every step that could silently lose information is checked and written to data/BUILD_REPORT.json.
import fs from 'node:fs';
import path from 'node:path';
import { loadOfficialCSV } from './csv.mjs';

const RAW = process.argv[2];
if (!RAW) { console.error('usage: node scripts/build-data.mjs <raw-dir>'); process.exit(1); }
const OUT = new URL('../data/', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const report = { builtAt: new Date().toISOString(), sources: {}, checks: {}, counts: {} };
const raw = (name) => path.join(RAW, name + '.csv');
const pad9 = (code) => String(code || '').trim().padStart(9, '0');
const stripStrength = (name) => String(name || '').replace(/_\([^)]*\)\s*$/, '').trim();
const strengthOf = (name) => { const m = String(name || '').match(/_\(([^)]*)\)\s*$/); return m ? m[1] : ''; };

function intern(table) {
  const index = new Map();
  return { table, id(value) { let i = index.get(value); if (i === undefined) { i = table.length; table.push(value); index.set(value, i); } return i; } };
}

// ---------------------------------------------------------------- ingredient master (HIRA)
const ingMaster = loadOfficialCSV(raw('hira_ingredient'));
report.sources.hira_ingredient = { rows: ingMaster.rows.length };
const ingredient = new Map(); // code -> {name, classNo, route, amount, unit, form}
for (const r of ingMaster.rows) {
  const code = r[ingMaster.col['일반명코드']];
  if (!code) continue;
  ingredient.set(code, {
    name: r[ingMaster.col['일반명']], classNo: r[ingMaster.col['분류번호']], route: r[ingMaster.col['투여']],
    amount: r[ingMaster.col['함량']], unit: r[ingMaster.col['단위']], form: r[ingMaster.col['제형']],
  });
}

// ---------------------------------------------------------------- DUR tables (KIDS)
const englishName = new Map(); // ingredient code -> English ingredient name as printed in the DUR notices
const productFromDur = new Map(); // edi -> {name, strength, maker, code}
function noteProduct(edi, name, maker, code, eng) {
  edi = pad9(edi);
  if (!productFromDur.has(edi)) productFromDur.set(edi, { name: stripStrength(name), strength: strengthOf(name), maker, code });
  if (eng && code && !englishName.has(code)) englishName.set(code, eng.trim());
}

// 1) contraindicated combinations: product pairs -> ingredient-code pairs (checked to be lossless below)
const contra = loadOfficialCSV(raw('usjnt_taboo'));
report.sources.usjnt_taboo = { rows: contra.rows.length };
const reasons = intern([]);
const notices = intern([]);
const pairMap = new Map(); // "codeA|codeB" (sorted) -> {reason, notice, rows}
const productsByCode = new Map();
const addProd = (code, edi) => { let s = productsByCode.get(code); if (!s) productsByCode.set(code, (s = new Set())); s.add(edi); };
let conflictingReasons = 0;
for (const r of contra.rows) {
  const [nA, cA, pA, pnA, mA, , nB, cB, pB, pnB, mB, , no, dt, why, note] = r;
  noteProduct(pA, pnA, mA, cA, nA); noteProduct(pB, pnB, mB, cB, nB);
  addProd(cA, pad9(pA)); addProd(cB, pad9(pB));
  const key = cA < cB ? cA + '|' + cB : cB + '|' + cA;
  const reason = reasons.id(why.trim() + (note && note.trim() ? ' (' + note.trim() + ')' : ''));
  const notice = notices.id(no + '|' + dt);
  const prev = pairMap.get(key);
  if (!prev) pairMap.set(key, { reason, notice, rows: 1 });
  else { prev.rows++; if (prev.reason !== reason) conflictingReasons++; }
}
// lossless check: every ingredient-code pair must cover the full product x product grid
let gridMismatch = 0; let expanded = 0;
for (const [key, v] of pairMap) {
  const [a, b] = key.split('|');
  const expect = a === b ? 0 : productsByCode.get(a).size * productsByCode.get(b).size;
  expanded += expect;
  if (expect !== v.rows) gridMismatch++;
}
report.checks.contraindication = {
  officialRows: contra.rows.length, ingredientCodePairs: pairMap.size, rowsWhenExpandedAgain: expanded,
  pairsWhoseProductGridIsIncomplete: gridMismatch, pairsWithMoreThanOneReasonText: conflictingReasons,
};

// 2) single-drug cautions
const elderly = loadOfficialCSV(raw('elderly_caution'));
const elderlySet = new Set();
for (const r of elderly.rows) { elderlySet.add(r[0]); noteProduct(r[2], r[3], r[4], r[0], r[1]); }

const age = loadOfficialCSV(raw('age_taboo'));
const ageRules = new Map();
const details = intern([]);
for (const r of age.rows) {
  const [eng, code, edi, name, maker, limit, unit, cond, , no, dt, detail] = r;
  noteProduct(edi, name, maker, code, eng);
  const rule = [Number(limit), unit.replace(/\s*\(\d+\)/, '').trim(), cond.replace(/\s*\(\d+\)/, '').trim(), details.id(detail.trim()), notices.id(no + '|' + dt)];
  const list = ageRules.get(code) || [];
  if (!list.some((x) => x.join('|') === rule.join('|'))) list.push(rule);
  ageRules.set(code, list);
}

const preg = loadOfficialCSV(raw('pregnancy_taboo'));
const pregRules = new Map();
for (const r of preg.rows) {
  const [eng, code, edi, name, maker, , dt, no, grade, detail] = r;
  noteProduct(edi, name, maker, code, eng);
  if (!pregRules.has(code)) pregRules.set(code, [Number(grade), details.id(detail.trim()), notices.id(no + '|' + dt)]);
}

const lact = loadOfficialCSV(raw('lactation_caution'));
const lactSet = new Set();
for (const r of lact.rows) { lactSet.add(r[0]); noteProduct(r[2], r[3], r[4], r[0], r[1]); }

// 3) therapeutic duplication. The published file has spreadsheet-mangled check codes
//    (e.g. "214E0001" stored as "2.14"), so groups are keyed on (class, group number) instead.
const dup = loadOfficialCSV(raw('dup_class'));
const dupGroups = intern([]);
const dupByCode = new Map();
let mangledCodes = 0;
for (const r of dup.rows) {
  const [cls, group, code, eng, checkCode, edi, name, maker, , dt, no] = r;
  noteProduct(edi, name, maker, code, eng);
  if (!/^\d{3}[A-Za-z]\d{4}$/.test(checkCode)) mangledCodes++;
  const groupNo = (group.match(/\d+/) || ['?'])[0];
  const g = dupGroups.id(cls.trim() + '|' + groupNo);
  const list = dupByCode.get(code) || [];
  if (!list.includes(g)) list.push(g);
  dupByCode.set(code, list);
}
report.checks.duplication = { rows: dup.rows.length, groups: dupGroups.table.length, rowsWithMangledCheckCode: mangledCodes };

// 4) daily dose ceilings and maximum duration
const dose = loadOfficialCSV(raw('dose_caution'));
// A combination product has one row per ingredient that has a ceiling. The row says which ingredient it
// means only through its number: "아세트아미노펜 2,600mg/트라마돌염산염 300mg" with ceiling 300 is the
// tramadol row. Rows where that cannot be told apart are kept out rather than guessed.
const doseRules = new Map(); // code -> [[ingredientName, maxPerDay, amountPerUnit, unit, noteIndex], ...]
const doseNotes = intern([]);
let doseRowsSkipped = 0;
for (const r of dose.rows) {
  const [edi, name, code, eng, maxText, maxBase, content, , , , note] = r;
  noteProduct(edi, name, '', code, eng);
  const max = Number(maxBase); const per = Number(content);
  const segments = [];
  for (const part of maxText.split('/')) {
    const m = part.trim().match(/^(?:\([^)]*\))?\s*([^\d(]+?)\s*([\d,]+(?:\.\d+)?)\s*(mg|g|㎍|μg|IU|mL)/);
    if (m) segments.push({ name: m[1].replace(/(으로써|으로)$/, '').trim(), value: Number(m[2].replace(/,/g, '')), unit: m[3] });
  }
  const hit = segments.filter((x) => x.value === max);
  if (hit.length !== 1 || !(max > 0) || !(per > 0) || /적응증|남성|여성|주 1회/.test(maxText)) { doseRowsSkipped++; continue; }
  const rule = [hit[0].name, max, per, hit[0].unit, doseNotes.id((note || '').trim())];
  const list = doseRules.get(code) || [];
  if (!list.some((x) => x[0] === rule[0])) list.push(rule);
  doseRules.set(code, list);
}
report.checks.doseCeiling = { rows: dose.rows.length, rowsLeftOutAsAmbiguous: doseRowsSkipped, codesWithRule: doseRules.size };
const period = loadOfficialCSV(raw('period_caution'));
const periodRules = new Map();
for (const r of period.rows) { const [edi, name, code, eng, , days] = r; noteProduct(edi, name, '', code, eng); if (!periodRules.has(code)) periodRules.set(code, Number(days)); }

// ---------------------------------------------------------------- product registry (HIRA standard code master)
const std = loadOfficialCSV(raw('hira_stdcode'));
report.sources.hira_stdcode = { rows: std.rows.length };
const C = std.col;
const items = new Map();
for (const r of std.rows) {
  const seq = r[C['품목기준코드']];
  if (!seq) continue;
  let it = items.get(seq);
  if (!it) { it = { name: r[C['한글상품명']].trim(), maker: r[C['업체명']].trim(), kind: r[C['전문일반구분']], edi: new Set(), codes: new Set(), atc: '', live: false, ended: '' }; items.set(seq, it); }
  const ended = r[C['취소일자']];
  if (!ended) it.live = true; else if (ended > it.ended) it.ended = ended;
  const edi = r[C['제품코드(개정후)']]; if (edi) it.edi.add(pad9(edi));
  const code = r[C['일반명코드(성분명코드)']]; if (code) it.codes.add(code);
  if (!it.atc && r[C['국제표준코드(ATC코드)']]) it.atc = r[C['국제표준코드(ATC코드)']];
}
const makers = intern([]);
const codeTable = intern([]);
const registry = [];
let dropped = { cancelled: 0, herbalOrRaw: 0, exportOnly: 0 };
let codeFromDurOnly = 0; let codeDisagree = 0; const seenEdi = new Set();
for (const [seq, it] of items) {
  if (!it.live) { dropped.cancelled++; continue; }
  if (it.kind === '한약재' || it.kind === '원료의약품' || it.kind === '의약외품') { dropped.herbalOrRaw++; continue; }
  if (/수출용|수출명만/.test(it.name) && !it.edi.size) { dropped.exportOnly++; continue; }
  const codes = new Set(it.codes);
  for (const edi of it.edi) {
    seenEdi.add(edi);
    const d = productFromDur.get(edi);
    if (d && d.code) { if (!codes.size) codeFromDurOnly++; else if (!codes.has(d.code)) codeDisagree++; codes.add(d.code); }
  }
  const kind = /전문/.test(it.kind) ? 0 : it.kind === '일반의약품' ? 1 : 2;
  registry.push([it.name, makers.id(it.maker), kind, [...codes].map((c) => codeTable.id(c)), it.atc || '']);
}
// DUR-listed products missing from the master (older codes) are still worth recognising
let addedFromDur = 0;
for (const [edi, d] of productFromDur) {
  if (seenEdi.has(edi) || !d.name) continue;
  registry.push([d.name, makers.id(d.maker || ''), 2, d.code ? [codeTable.id(d.code)] : [], '']);
  addedFromDur++;
}
// Products with no ingredient code in the master (mostly non-reimbursed ones) would be "recognised but
// uncheckable". Where another product prints exactly the same ingredient, strength and dosage form and
// that combination maps to a single code, the code is carried over and the entry is marked as inferred.
const FORM_WORDS = ['구강붕해정', '츄어블정', '서방정', '장용정', '발포정', '설하정', '질정', '정', '연질캡슐', '서방캡슐', '장용캡슐', '캡슐', '건조시럽', '시럽', '현탁액', '점안액', '점이액', '내용액', '액', '과립', '세립', '산', '크림', '연고', '겔', '로션', '패치', '플라스타', '좌제', '주사', '주'];
const fold = (t) => t.normalize('NFKC').toLowerCase().replace(/캅셀/g, '캡슐').replace(/밀리그[램람]/g, 'mg').replace(/마이크로그[램람]/g, 'mcg').replace(/밀리리터/g, 'ml').replace(/그[램람]/g, 'g').replace(/\s+/g, '');
function ingredientSignature(name) {
  const m = name.match(/^([^()]*)\((.+)\)\s*$/);
  if (!m) return null;
  const head = fold(m[1]);
  const inner = fold(m[2]);
  if (/수출|단위|바이알|프리필드/.test(inner) && !/[가-힣]{3,}/.test(inner)) return null;
  const form = FORM_WORDS.find((w) => head.includes(w)) || '';
  const strength = (head.match(/\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)*(?:mcg|mg|ml|g|%)?/g) || []).join(',');
  if (!form) return null;
  return inner + '|' + strength + '|' + form;
}
const signatureCodes = new Map();
for (const p of registry) {
  if (!p[3].length) continue;
  const sig = ingredientSignature(p[0]);
  if (!sig) continue;
  let set = signatureCodes.get(sig);
  if (!set) signatureCodes.set(sig, (set = new Set()));
  for (const c of p[3]) set.add(c);
}
let inferred = 0;
for (const p of registry) {
  if (p[3].length) continue;
  const sig = ingredientSignature(p[0]);
  const set = sig && signatureCodes.get(sig);
  if (set && set.size === 1) { p[3] = [...set]; p[5] = 1; inferred++; }
}
// Second pass for names without a printed ingredient ("발사디핀정5/160밀리그램"): same WHO ATC code
// (5th level), same strength and same dosage form, again only when that points to a single code.
function atcSignature(p) {
  if (!p[4] || p[4].length < 7) return null;
  const head = fold(p[0].replace(/\(.*$/, ''));
  const form = FORM_WORDS.find((w) => head.includes(w)) || '';
  const strength = (head.match(/\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)*(?:mcg|mg|ml|g|%)?/g) || []).join(',');
  if (!form || !strength) return null;
  return p[4] + '|' + strength + '|' + form;
}
const atcCodes = new Map();
for (const p of registry) {
  if (!p[3].length || p[5]) continue;
  const sig = atcSignature(p);
  if (!sig) continue;
  let set = atcCodes.get(sig);
  if (!set) atcCodes.set(sig, (set = new Set()));
  for (const c of p[3]) set.add(c);
}
let inferredByAtc = 0;
for (const p of registry) {
  if (p[3].length) continue;
  const sig = atcSignature(p);
  const set = sig && atcCodes.get(sig);
  if (set && set.size === 1) { p[3] = [...set]; p[5] = 1; inferredByAtc++; }
}
// Crude herbal materials listed without a category have neither a code nor an ATC class; they are not bag medicines.
const before = registry.length;
for (let i = registry.length - 1; i >= 0; i--) if (registry[i][2] === 2 && !registry[i][3].length && !registry[i][4]) registry.splice(i, 1);
dropped.uncategorisedWithoutAnyCode = before - registry.length;
// The same name can appear more than once: a reformulation, another pack size, a licence that moved to
// another company, a maker spelled two ways, or a row that only exists in a DUR table. A bag prints the
// name and nothing else, so these cannot be told apart there. They become one entry that carries every
// ingredient code, and all of them are checked.
const byName = new Map();
let mergedDuplicates = 0;
for (const p of registry) {
  const first = byName.get(p[0]);
  if (!first) { byName.set(p[0], p); continue; }
  if (!first[3].length && p[3].length) first[1] = p[1]; // keep the maker of the row that has a code
  for (const c of p[3]) if (!first[3].includes(c)) first[3].push(c);
  if (!first[4] && p[4]) first[4] = p[4];
  if (first[5] && !p[5] && p[3].length) first[5] = 0;
  p.dead = true;
  mergedDuplicates++;
}
for (let i = registry.length - 1; i >= 0; i--) if (registry[i].dead) registry.splice(i, 1);

// Leftovers can outlive their registration: ranitidine tablets, for one, were withdrawn in 2019 and still sit
// in drawers. Products whose code ended in 2018 or later are kept, marked with that date.
const bare = (name) => name.replace(/\([^()]*\)|\[[^\]]*\]/g, '').replace(/\s+/g, '');
const liveNames = new Set(registry.map((p) => bare(p[0])));
const endedByName = new Map();
let endedInferred = 0;
for (const it of items.values()) {
  if (it.live || !/^(전문|일반)의약품$/.test(it.kind) || !/^20(1[89]|2\d)-\d\d-\d\d$/.test(it.ended)) continue;
  if (/수출용|수출명만/.test(it.name) || /(주사액|주사|주)(\d.*)?$/.test(bare(it.name)) || liveNames.has(bare(it.name))) continue;
  const codes = new Set(it.codes);
  for (const edi of it.edi) { const d = productFromDur.get(edi); if (d && d.code) codes.add(d.code); }
  if (!codes.size) { const sig = ingredientSignature(it.name); const set = sig && signatureCodes.get(sig); if (set && set.size === 1) { codes.add([...set][0]); endedInferred++; } }
  const entry = [it.name, makers.id(it.maker), /전문/.test(it.kind) ? 0 : 1, [...codes].map((c) => (typeof c === 'number' ? c : codeTable.id(c))), it.atc || '', 0, it.ended];
  const first = endedByName.get(bare(it.name));
  if (!first) { endedByName.set(bare(it.name), entry); continue; }
  for (const c of entry[3]) if (!first[3].includes(c)) first[3].push(c);
  if (entry[6] > first[6]) first[6] = entry[6];
}
const current = registry.length;
registry.push(...endedByName.values());
report.counts.registry = { ingredientCodeInferredFromIdenticalLabel: inferred, ingredientCodeInferredFromAtcStrengthForm: inferredByAtc, sameNameMerged: mergedDuplicates, products: current, withIngredientCode: registry.slice(0, current).filter((p) => p[3].length).length, endedSince2018: registry.length - current, endedWithIngredientCode: registry.slice(current).filter((p) => p[3].length).length, endedCodeInferredFromIdenticalLabel: endedInferred, addedFromDurTablesOnly: addedFromDur, dropped, codeFilledFromDurTables: codeFromDurOnly, masterAndDurDisagree: codeDisagree };

// ---------------------------------------------------------------- write
const ingredientOut = {};
const allCodes = new Set([...codeTable.table, ...elderlySet, ...lactSet, ...ageRules.keys(), ...pregRules.keys(), ...dupByCode.keys(), ...doseRules.keys(), ...periodRules.keys()]);
for (const k of pairMap.keys()) for (const c of k.split('|')) allCodes.add(c);
for (const code of allCodes) {
  const m = ingredient.get(code);
  ingredientOut[code] = [englishName.get(code) || '', m ? m.name : '', m ? m.classNo : '', m ? m.route : ''];
}
const durOut = {
  notices: notices.table, reasons: reasons.table, details: details.table, dupGroups: dupGroups.table,
  contra: [...pairMap].map(([k, v]) => { const [a, b] = k.split('|'); return [a, b, v.reason, v.notice]; }),
  elderly: [...elderlySet], lactation: [...lactSet],
  age: Object.fromEntries(ageRules), pregnancy: Object.fromEntries(pregRules), dup: Object.fromEntries(dupByCode),
  dose: Object.fromEntries(doseRules), doseNotes: doseNotes.table, period: Object.fromEntries(periodRules),
};
report.counts.dur = {
  contraPairs: durOut.contra.length, reasons: reasons.table.length, elderlyCodes: elderlySet.size, ageCodes: ageRules.size,
  pregnancyCodes: pregRules.size, lactationCodes: lactSet.size, dupCodes: dupByCode.size, doseCodes: doseRules.size, periodCodes: periodRules.size, ingredientCodes: allCodes.size,
};
const write = (name, obj) => { const s = JSON.stringify(obj); fs.writeFileSync(OUT + name, s); return s.length; };
report.counts.bytes = {
  'registry.json': write('registry.json', { makers: makers.table, codes: codeTable.table, products: registry }),
  'dur.json': write('dur.json', durOut),
  'ingredients.json': write('ingredients.json', ingredientOut),
};
fs.writeFileSync(OUT + 'BUILD_REPORT.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
