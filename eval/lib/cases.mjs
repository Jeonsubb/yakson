// Makes the evaluation cases: who the patient is, which bags are on the table, which medicines are in
// each bag and how each name is printed. Everything is drawn from the same registry the app ships,
// so the ground truth is exact. Patients, pharmacies and clinics are invented.

import { ingredientGroup } from '../../src/core/matcher.js';

const SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황'];
const GIVEN = ['영자', '순자', '정숙', '영수', '성호', '미경', '지훈', '서연', '민준', '하은', '동현', '수빈', '말순', '춘자', '병철', '상철', '은주', '현우', '옥순', '경희'];
const PHARMACIES = ['다온약국', '새봄약국', '한빛약국', '늘푸른약국', '미소약국', '햇살약국', '가람약국', '소망약국', '든든약국', '참좋은약국'];
const CLINICS = ['서울내과의원', '튼튼정형외과의원', '맑은이비인후과의원', '우리가정의학과의원', '연세신경과의원', '중앙병원', '밝은안과의원', '하나피부과의원'];
const STREETS = ['부산광역시 금정구 장전로 12', '부산광역시 부산진구 가야대로 480', '서울특별시 관악구 봉천로 210', '대구광역시 수성구 달구벌대로 2500', '광주광역시 북구 용봉로 55', '경기도 수원시 팔달구 인계로 120'];

// What the "guide" column says, by the first two digits of the official therapeutic class number.
const GUIDE = {
  11: ['[신경계용약] 졸릴 수 있으니 운전이나 기계 조작에 주의하세요.', '[해열진통소염제] 열을 내리고 통증을 줄여줍니다. 음주는 피하세요.', '[진통소염제] 위장장애가 있을 수 있으니 식후에 복용하세요.'],
  12: ['[근이완제] 근육의 긴장을 풀어줍니다. 졸릴 수 있습니다.', '[진경제] 복통을 줄여주는 약입니다.'],
  14: ['[항히스타민제] 알레르기 증상을 줄여줍니다. 졸릴 수 있습니다.'],
  21: ['[혈압강하제] 혈압을 낮추는 약입니다. 갑자기 일어나면 어지러울 수 있습니다.', '[고지혈증치료제] 콜레스테롤을 낮춥니다. 근육통이 있으면 알려주세요.', '[순환기계용약] 매일 같은 시간에 복용하세요.'],
  22: ['[진해거담제] 기침과 가래를 줄여줍니다.', '[기관지확장제] 숨쉬기 편하게 해 줍니다.'],
  23: ['[소화성궤양용제] 위산 분비를 줄여 속쓰림을 완화합니다.', '[위장운동조절제] 더부룩함을 줄이고 소화를 돕습니다.', '[정장제] 장 기능을 도와줍니다.'],
  24: ['[호르몬제] 정해진 시간에 복용하세요. 임의로 중단하지 마세요.'],
  25: ['[비뇨기계용약] 소변 보기 편하게 해 줍니다. 어지러울 수 있습니다.'],
  31: ['[비타민제] 영양 보충을 위한 약입니다.'],
  32: ['[칼슘제] 뼈를 튼튼하게 합니다. 물을 충분히 드세요.'],
  33: ['[항혈전제] 피가 굳는 것을 막아줍니다. 멍이나 출혈이 생기면 알려주세요.'],
  39: ['[당뇨병용제] 혈당을 조절합니다. 식사를 거르지 마세요.', '[통풍치료제] 물을 많이 드세요.', '[간장질환용제] 간 기능을 도와줍니다.'],
  61: ['[항생제] 세균 감염을 치료합니다. 정해진 날까지 모두 복용하세요.'],
  62: ['[항균제] 증상이 좋아져도 끝까지 복용하세요.', '[항바이러스제] 정해진 시간 간격을 지켜 복용하세요.'],
};
const GUIDE_OTHER = ['의사, 약사의 지시에 따라 복용하세요.', '복용 후 이상 증상이 있으면 약국으로 문의하세요.', '다른 약과 함께 복용할 때는 약사와 상의하세요.'];
// Lines that mention medicines without being one: they must not turn into a drug.
export const TRAPS = [
  '아세트아미노펜이 들어 있는 다른 감기약과 함께 복용하지 마세요.',
  '자몽주스와 함께 복용하지 마세요. 술은 피하세요.',
  '남은 약은 가까운 약국의 폐의약품 수거함에 버려 주세요.',
  '어린이의 손이 닿지 않는 곳에 실온 보관하세요.',
  '약은 충분한 물과 함께 복용하세요. 복용을 잊었다면 생각난 즉시 복용하세요.',
  '아스피린이나 소염진통제에 알레르기가 있으면 미리 알려주세요.',
  '졸음이 올 수 있으니 운전이나 위험한 기계 조작은 피하세요.',
  '처방전 없이 구입한 약이나 건강기능식품을 드시고 있다면 약사에게 알려주세요.',
];

const ORAL_FORM = /(서방정|장용정|구강붕해정|츄어블정|이알정|씨알정|정|연질캡슐|서방캡슐|캡슐|캅셀|시럽|현탁액|과립|산|액)(?=[\d.(]|$|밀리|mg|그램|g)/;

/** Products that can plausibly be on a pill bag: taken by mouth, with a known ingredient code. */
export function buildPools(registry, ingredients, dur) {
  const oral = registry.products.filter((p) => {
    if (!p.codes.length || p.ended) return false;
    if (!p.codes.every((c) => ingredients[c] && ingredients[c][3] === '내복')) return false;
    const head = p.name.replace(/\(.*$/, '');
    return ORAL_FORM.test(head) && head.length >= 4 && head.length <= 28;
  });
  return { oral, dur, ingredients };
}

/** Restrict the pool to one half of the registry so the tuning and the reported test never share a product. */
export function splitPool(pools, split) {
  const want = split === 'dev' ? 0 : 1;
  const oral = pools.oral.filter((p) => hash(p.name) % 2 === want);
  const byCode = new Map();
  for (const p of oral) for (const c of p.codes) { const l = byCode.get(c) || []; l.push(p); byCode.set(c, l); }
  const contra = pools.dur.contra.filter(([a, b]) => byCode.has(a) && byCode.has(b));
  const byGroup = new Map();
  for (const p of oral) { if (p.codes.length !== 1) continue; const g = ingredientGroup(p.codes[0]); const l = byGroup.get(g) || []; l.push(p); byGroup.set(g, l); }
  const sameGroups = [...byGroup.values()].filter((l) => new Set(l.map((p) => p.maker)).size >= 2);
  const dupByGroup = new Map();
  for (const [code, groups] of Object.entries(pools.dur.dup)) { if (!byCode.has(code)) continue; for (const g of groups) { const l = dupByGroup.get(g) || []; l.push(code); dupByGroup.set(g, l); } }
  const dupGroups = [...dupByGroup.values()].filter((l) => new Set(l.map(ingredientGroup)).size >= 2);
  const doseCodes = Object.keys(pools.dur.dose).filter((c) => byCode.has(c) && pools.dur.dose[c].some((r) => r[0].startsWith('아세트아미노펜')));
  const elderly = pools.dur.elderly.filter((c) => byCode.has(c));
  const period = Object.keys(pools.dur.period).filter((c) => byCode.has(c));
  return { ...pools, oral, byCode, contra, sameGroups, dupGroups, doseCodes, elderly, period };
}

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/** How a pharmacy system might print the registered name. */
export function printedName(r, product, { allowCut = false } = {}) {
  let name = product.name;
  const style = r();
  if (style < 0.45) name = name.replace(/\([^()]*\)\s*$/, '');           // without the ingredient in brackets
  if (r.chance(0.35)) name = name.replace(/밀리그[램람]/g, r.pick(['mg', 'mg', '밀리그람', '㎎'])).replace(/마이크로그[램람]/g, 'mcg');
  else if (r.chance(0.2)) name = name.replace(/(\d)mg/gi, '$1밀리그램');
  if (r.chance(0.12)) name = name.replace(/(정|캡슐)(\d)/, '$1 $2');       // "노바스크정 5mg"
  if (allowCut) {
    const limit = r.int(11, 16);
    if ([...name].length > limit) name = [...name].slice(0, limit).join('');
  }
  return name;
}

const unitOf = (name) => (/시럽|현탁액|액/.test(name) ? 'mL' : /캡슐|캅셀/.test(name) ? '캡슐' : /과립|산\d|산$/.test(name) ? '포' : '정');

function guideFor(r, pools, product) {
  const cls = (pools.ingredients[product.codes[0]] || [])[2] || '';
  const list = GUIDE[cls.slice(0, 2)];
  return list ? r.pick(list) : r.pick(GUIDE_OTHER);
}

const SLOT_WORDS = { 1: ['아침', '저녁', '취침 전'], 2: ['아침, 저녁'], 3: ['아침, 점심, 저녁'] };

export const LAYOUTS = ['table', 'table', 'table', 'list', 'list', 'receipt', 'front'];
export const ALL_LAYOUTS = ['table', 'table', 'modern', 'modern', 'cards', 'list', 'list', 'receipt', 'front'];

function makeBag(r, pools, products, forced = {}) {
  const template = forced.template || r.pick(pools.layouts || LAYOUTS);
  const days = forced.days || r.pick([3, 3, 5, 7, 7, 14, 28, 30, 30, 60]);
  const bagTimes = r.pick([1, 2, 2, 3, 3]);
  const meal = r.pick(['식후 30분', '식후 30분', '식후 즉시', '식전 30분', '식후']);
  const meds = products.map((p) => {
    const unit = unitOf(p.name);
    const timesPerDay = template === 'front' ? bagTimes : r.pick([bagTimes, bagTimes, 1, 2, 3]);
    const perDose = unit === 'mL' ? r.pick([5, 10, 15]) : r.pick([1, 1, 1, 1, 2, 0.5]);
    const f = (forced.dosing && forced.dosing.get(p.id)) || {};
    return {
      productId: p.id, name: p.name, codes: p.codes, printed: printedName(r, p, { allowCut: template === 'receipt' }),
      unit, perDose: f.perDose || perDose, timesPerDay: (template !== 'front' && f.timesPerDay) || timesPerDay, days: f.days || days, guide: guideFor(r, pools, p),
    };
  });
  const allSame = meds.every((m) => m.timesPerDay === bagTimes);
  const slots = r.pick(SLOT_WORDS[bagTimes]);
  return {
    template, days, bagTimes, meal, slotWords: slots, meds,
    instruction: `1일 ${bagTimes}회 ${slots} ${meal}`,
    instructionApplies: allSame,
    pharmacy: r.pick(PHARMACIES), street: r.pick(STREETS), phone: `0${r.int(2, 6)}${r.int(1, 4)}-${r.int(200, 999)}-${r.int(1000, 9999)}`,
    pharmacist: r.pick(SURNAMES) + r.pick(GIVEN), clinic: r.pick(CLINICS),
    serial: `${r.int(1, 12).toString().padStart(2, '0')}-${r.int(1, 99999).toString().padStart(5, '0')}`,
    fee: r.int(21, 320) * 100, trap: r.chance(0.6) ? r.pick(TRAPS) : null,
  };
}

/** One case: a patient and one to three bags, sometimes with a problem planted across the bags. */
export function makeCase(r, pools, id) {
  const elderly = r.chance(0.55);
  const patient = { name: r.pick(SURNAMES) + r.pick(GIVEN), sex: r.pick(['남', '여']), age: elderly ? r.int(65, 91) : r.int(8, 64) };
  const bagCount = r.pick([1, 2, 2, 2, 3]);
  const plant = r.pick(['contra', 'contra', 'same', 'same', 'dupclass', 'dose', 'period', 'elderly', 'none', 'none']);
  const lists = Array.from({ length: bagCount }, () => []);
  const used = new Set();
  const forcedDosing = new Map();
  const forcedDays = {};
  const put = (bag, p) => { if (!p || used.has(p.id)) return false; used.add(p.id); lists[bag].push(p); return true; };
  const other = () => (bagCount > 1 ? 1 : 0);
  const pickProduct = (code) => r.pick(pools.byCode.get(code));

  if (plant === 'contra' && pools.contra.length) {
    const [a, b] = r.pick(pools.contra);
    put(0, pickProduct(a)); put(other(), pickProduct(b));
  } else if (plant === 'same' && pools.sameGroups.length) {
    const group = r.pick(pools.sameGroups);
    const first = r.pick(group);
    const second = r.pick(group.filter((p) => p.maker !== first.maker));
    put(0, first); put(other(), second);
  } else if (plant === 'dupclass' && pools.dupGroups.length) {
    const codes = r.pick(pools.dupGroups);
    const a = r.pick(codes);
    const b = r.pick(codes.filter((c) => ingredientGroup(c) !== ingredientGroup(a)));
    put(0, pickProduct(a)); put(other(), pickProduct(b));
  } else if (plant === 'dose' && pools.doseCodes.length >= 2) {
    const a = pickProduct(r.pick(pools.doseCodes));
    const b = pickProduct(r.pick(pools.doseCodes));
    for (const p of [a, b]) forcedDosing.set(p.id, { perDose: 2, timesPerDay: 3 });
    put(0, a); put(other(), b);
  } else if (plant === 'period' && pools.period.length) {
    const code = r.pick(pools.period);
    put(0, pickProduct(code));
    forcedDays[0] = Math.min(90, pools.dur.period[code] + r.pick([2, 7, 30]));
  } else if (plant === 'elderly' && pools.elderly.length) {
    put(0, pickProduct(r.pick(pools.elderly)));
    patient.age = r.int(66, 90);
  }
  for (let b = 0; b < bagCount; b++) {
    const target = r.int(2, 6);
    let guard = 0;
    while (lists[b].length < target && guard++ < 50) put(b, r.pick(pools.oral));
  }
  const bags = lists.map((products, b) => makeBag(r, pools, r.shuffle(products), { dosing: forcedDosing, days: forcedDays[b] }));
  const today = new Date(Date.UTC(2026, 10, 1) + r.int(0, 54) * 86400000);
  bags.forEach((bag, i) => { bag.date = new Date(today.getTime() - i * r.int(0, 20) * 86400000).toISOString().slice(0, 10); });
  return { id, patient, plant, bags };
}
