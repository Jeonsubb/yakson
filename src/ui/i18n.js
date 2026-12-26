// All text on screen, in English and Korean. {name} marks a value filled in at run time.

const EN = {
  title: 'Yakson: every pill bag on one table',
  h1: 'Put every pill bag on the table.',
  lead: 'Korean pharmacies hand out medicine in printed paper bags. Photograph each one: Yakson reads them on this device and checks the medicines against each other with Korea’s official drug-safety tables.',
  gap: 'The national system checks a prescription when it is dispensed. It cannot see last month’s leftovers or the painkiller from the convenience store.',
  person: 'Who takes these?',
  age: 'Age', years: 'years', pregnant: 'Pregnant', breastfeeding: 'Breastfeeding', ageFromBag: 'read from the bag',
  photo: 'Photograph a bag', choose: 'Choose photos', sample: 'Try it with three sample bags', byName: 'Add a medicine by name',
  privacy: 'Photos never leave this device. There is no server behind this page.',
  loading: 'Getting the reader ready: {done} of {total} MB, first time only', starting: 'Starting the reader', queued: 'Waiting for the bag before it',
  detecting: 'Finding the printed lines', reading: 'Reading line {done} of {total}', matching: 'Looking the names up',
  bag: 'Bag {n}', addedByName: 'Added by name', dispensed: 'dispensed {date}', forDays: 'for {days} days', remove: 'Remove', removeBag: 'Remove this bag',
  leftover: 'Left over: this course ended {n} days ago', leftoverShort: 'left over',
  perDose: 'per dose', timesADay: 'times a day', days: 'days',
  sure: 'Read clearly', confirmed: 'Confirmed by you', manual: 'Added by you',
  strengthUnread: 'The strength is not on the label, so every strength of this medicine was checked.',
  strengthOther: 'The bag says {s}, a strength the current register does not list under this name. It was checked as a medicine, but left out of the daily totals.',
  every_week: 'Once a week, not every day', every_week_n: '{n} times a week, not every day', every_other_day: 'Every other day', every_other_day_n: 'Every other day', every_month: 'Once a month, not every day', every_month_n: '{n} times a month, not every day', notDaily: 'Not every day',
  askTitle: 'Which medicine is this?', askHelp: 'Yakson does not guess. Compare the strip of the photo with the names below.',
  reason_not_sure: 'The print is not clear enough to be certain.', reason_another_ingredient_is_close: 'Two different medicines look almost alike here.', reason_line_hard_to_read: 'This line is hard to read.', reason_photo_hard_to_read: 'This photo is hard to read.', reason_ingredient_name: 'This may be the name of an ingredient, not of a product.',
  noneOfThese: 'None of these', typeIt: 'Type the name on the bag', notMedicine: 'Not a medicine', searchPlaceholder: 'e.g. tylenol, amlodipine, 타이레놀', noHits: 'Nothing with that name is registered in Korea. Try the ingredient, for example ibuprofen.',
  unreadTitle: 'A line that looks like a medicine but matches no registered name', unreadHelp: 'Nothing is skipped silently. What does it say?',
  retake: 'This photo is hard to read, so every line became a question. A closer, sharper photo is quicker.', nothingRead: 'No medicine names found in this photo. Lay the bag flat, fill the frame and avoid shadows.',
  how: 'How this was read', howRead: 'The network read “{text}”.', howScale: 'How well the pixels support each registered name. 0 is a perfect fit; every step of 2.3 to the left is ten times less likely.',
  results: 'The check', listen: 'Read it to me', quiet: 'Stop reading', resultsEmpty: 'Add a bag to start.', waiting: 'Reading…',
  openQuestions: '{n} lines still need your answer. They are not part of this check yet.', openQuestion: '1 line still needs your answer. It is not part of this check yet.',
  summaryStop: '{n} to sort out before the next dose', summaryCare: '{n} to ask about', summaryClear: 'No official warning for these {n} medicines', summaryClearOne: 'No official warning for this medicine',
  notAllClear: 'This is not an all-clear. The official list holds forbidden pairs only. Others need care too, warfarin with aspirin for example. Ask a pharmacist.',
  clearNote: 'This covers Korea’s official tables: pairs that must not be combined, repeated ingredients, daily limits, age and pregnancy. It does not cover pairs that only need care, allergies, food, or your medical history.',
  checkedCount: '{n} medicines checked, every pair against the official tables.', checkedOne: '1 medicine checked against the official tables.', uncheckable: 'Not covered by the tables, so not checked: {names}.',
  f_contraindicated_pair: 'Do not take these two together', b_contraindicated_pair: '{a} and {b} are on Korea’s official list of combinations that must not be used together.',
  f_dose_over: 'Too much {ing} in one day', b_dose_over: 'Taken as printed, these labels add up to {total} {unit} a day. The official limit is {max} {unit}.',
  f_dose_shared: 'The same ingredient in more than one medicine', b_dose_shared: 'These all contain {ing}: {total} {unit} a day in total, official limit {max} {unit}.', b_dose_shared_unknown: 'These all contain {ing}. The official daily limit is {max} {unit} for all of them together.',
  f_same_ingredient: 'The same ingredient twice', b_same_ingredient: '{a} and {b} have the same active ingredient under different brand names.',
  f_duplicate_class: 'Two medicines of the same kind', b_duplicate_class: 'Both belong to the same group of {class}. The official tables flag taking two at once.',
  f_age_contraindicated: 'Not for this age', b_age_contraindicated: '{a} must not be given at age {limit}.',
  f_elderly_caution: 'Needs care from age 65', b_elderly_caution: '{a} is on the official list of medicines that need particular care in older adults.',
  f_pregnancy: 'Pregnancy', b_pregnancy1: '{a} must not be used during pregnancy (official grade 1).', b_pregnancy2: '{a} is only for pregnancy when there is a clear medical reason (official grade 2).',
  f_lactation: 'Breastfeeding', b_lactation: '{a} is on the official list of medicines that need care while breastfeeding.',
  f_duration: 'Longer than the official limit', b_duration: '{a} is printed for {days} days. The official limit is {max} days.',
  f_leftover: 'Probably left over', b_leftover: 'Bag {n} was dispensed on {date} for {days} days. The national check never sees leftovers being used again. Any pharmacy takes back old medicine.',
  f_ended: 'No longer on the register', b_ended: '{a} left Korea’s product register on {date}. Ask a pharmacist before using what is left.',
  f_people: 'These bags may belong to different people', b_people: 'Bag {a} and bag {b} show a different name or age. Check one person’s medicines at a time.',
  under: 'under {n}', upto: '{n} or younger', unit_세: 'years', unit_개월: 'months', unit_주: 'weeks',
  why: 'Official reason', draftNote: 'English is a machine draft of the official Korean text:', source: 'Notice {no}, {date}', table: 'Official DUR table',
  also: 'Also:', actStop: 'Ask before the next dose. Do not stop a prescribed medicine on your own.', actCare: 'Ask at the next visit, or call.', call: 'Call {name}', callNumber: '{phone}',
  plan: 'The day, on one page', planHelp: 'From the instructions printed on the bags. Your pharmacist’s word goes first.', askFirst: 'ask first', planStopped: 'Medicines marked “ask first” are part of a warning above.', morning: 'Morning', noon: 'Noon', evening: 'Evening', bedtime: 'Bedtime', asNeeded: 'Only when needed', noTime: 'No time printed',
  meal_before: 'before eating', meal_after: 'after eating', meal_between: 'between meals', meal_with: 'with food', minutes: '{n} min',
  sheet: 'For the pharmacist', sheetHelp: 'One page in Korean with the official names, doses and notice numbers. Hand over the phone, or print it.', print: 'Print', showSheet: 'Open the page', hideSheet: 'Close',
  about: 'What this can and cannot do',
  about1: 'Yakson is a reading and look-up aid made by students. It is not a medical device and does not replace a doctor or pharmacist.',
  about2: 'A name is accepted without a question only when the photo clearly supports one registered product and no medicine with another ingredient comes close. On 401 computer-made bag photos kept out of development (1,572 medicines) no wrong medicine was accepted; 123 of the photos were sent back as too blurred, and one medicine in ten became a question. On 33 real photos found online no wrong medicine was accepted either, but that is a small number: compare the names with your bag.',
  data: 'Data: Ministry of Food and Drug Safety, Korea Institute of Drug Safety and Risk Management, and Health Insurance Review and Assessment Service, via data.go.kr. {products} registered products, 512,464 forbidden product pairs.',
  offlineReady: 'Ready. From now on this works without a connection.', offlineNow: 'No connection right now. Everything still works.', onlineReady: 'Ready',
  ideaAsk: 'First answer the question on bag 3: the smudge hides 울트라셋정. Then add what the same person bought at a convenience store. Type “tylenol”, pick the 500 mg tablet and enter 2 per dose, 4 times a day.',
  idea: 'To see the point of it: the same person also bought Tylenol at a convenience store. Type “tylenol”, pick the 500 mg tablet and enter 2 per dose, 4 times a day.',
  jumpOpen: '1 line needs your answer', jumpOpens: '{n} lines need your answer', code: 'Source code and tests',
  error: 'Something went wrong: {message}', langName: '한국어',
};

const KO = {
  title: '약손: 집에 있는 약봉투를 한자리에',
  h1: '집에 있는 약봉투를 모두 꺼내 놓으세요.',
  lead: '봉투를 한 장씩 찍으면 이 기기 안에서 약 이름을 읽고, 심평원·식약처의 공식 DUR 표로 함께 먹어도 되는지 확인합니다.',
  gap: '병원과 약국의 DUR은 조제하는 순간의 처방을 점검합니다. 지난달 먹다 남은 약이나 편의점에서 산 진통제는 볼 수 없습니다.',
  person: '누가 드시는 약인가요?',
  age: '나이', years: '세', pregnant: '임신 중', breastfeeding: '수유 중', ageFromBag: '봉투에서 읽음',
  photo: '약봉투 찍기', choose: '사진 고르기', sample: '예시 봉투 세 장으로 해 보기', byName: '이름으로 약 추가',
  privacy: '사진은 이 기기를 벗어나지 않습니다. 이 페이지에는 서버가 없습니다.',
  loading: '글자 인식기를 준비하는 중: {total}MB 중 {done}MB (처음 한 번만)', starting: '글자 인식기를 켜는 중', queued: '앞의 봉투를 먼저 읽는 중',
  detecting: '글자가 있는 줄을 찾는 중', reading: '{total}줄 중 {done}줄째 읽는 중', matching: '약 이름을 찾아보는 중',
  bag: '봉투 {n}', addedByName: '이름으로 추가', dispensed: '{date} 조제', forDays: '{days}일분', remove: '빼기', removeBag: '이 봉투 빼기',
  leftover: '남은 약: {n}일 전에 끝났어야 할 약입니다', leftoverShort: '남은 약',
  perDose: '1회 투약량', timesADay: '1일 횟수', days: '일수',
  sure: '또렷하게 읽음', confirmed: '직접 확인함', manual: '직접 추가함',
  strengthUnread: '봉투에 함량이 없어 이 약의 모든 함량으로 확인했습니다.',
  strengthOther: '봉투에는 {s}라고 적혀 있지만 지금 등록된 이 이름의 약에는 그 함량이 없습니다. 약으로는 확인했고 하루 총량 계산에서는 뺐습니다.',
  every_week: '일주일에 한 번, 매일 먹지 않는 약', every_week_n: '일주일에 {n}번, 매일 먹지 않는 약', every_other_day: '하루 걸러 한 번', every_other_day_n: '하루 걸러 한 번', every_month: '한 달에 한 번, 매일 먹지 않는 약', every_month_n: '한 달에 {n}번, 매일 먹지 않는 약', notDaily: '매일 먹지 않는 약',
  askTitle: '어떤 약인가요?', askHelp: '약손은 짐작으로 정하지 않습니다. 사진 조각과 아래 이름을 비교해 주세요.',
  reason_not_sure: '확신할 만큼 또렷하지 않습니다.', reason_another_ingredient_is_close: '성분이 다른 두 약의 이름이 거의 같습니다.', reason_line_hard_to_read: '이 줄은 읽기 어렵습니다.', reason_photo_hard_to_read: '사진이 읽기 어렵습니다.', reason_ingredient_name: '제품 이름이 아니라 성분 이름일 수 있습니다.',
  noneOfThese: '여기에 없음', typeIt: '봉투에 적힌 이름 입력', notMedicine: '약이 아님', searchPlaceholder: '예: 타이레놀, 아세트아미노펜', noHits: '등록된 약 중에 이 이름이 없습니다. 성분 이름으로도 찾아보세요.',
  unreadTitle: '약처럼 보이지만 등록된 이름과 맞지 않는 줄', unreadHelp: '읽지 못한 줄을 말없이 넘기지 않습니다. 뭐라고 적혀 있나요?',
  retake: '사진이 흐려 모든 줄을 여쭤봅니다. 더 가까이, 또렷하게 다시 찍는 편이 빠릅니다.', nothingRead: '사진에서 약 이름을 찾지 못했습니다. 봉투를 펴서 화면에 꽉 차게, 그림자 없이 찍어 주세요.',
  how: '어떻게 읽었나요', howRead: '인식기가 읽은 글자: “{text}”', howScale: '사진이 각 약 이름을 얼마나 뒷받침하는지 나타냅니다. 0이면 완전히 일치하고, 왼쪽으로 2.3씩 갈 때마다 가능성이 10분의 1로 줄어듭니다.',
  results: '확인 결과', listen: '소리 내어 읽기', quiet: '그만 읽기', resultsEmpty: '봉투를 추가하면 시작합니다.', waiting: '읽는 중…',
  openQuestions: '아직 답하지 않은 줄이 {n}개 있습니다. 이 줄들은 아직 확인에 포함되지 않았습니다.', openQuestion: '아직 답하지 않은 줄이 1개 있습니다. 이 줄은 아직 확인에 포함되지 않았습니다.',
  summaryStop: '다음 복용 전에 꼭 확인할 것 {n}건', summaryCare: '물어볼 것 {n}건', summaryClear: '약 {n}가지에 대한 공식 경고는 없습니다', summaryClearOne: '이 약에 대한 공식 경고는 없습니다',
  notAllClear: '안심해도 된다는 뜻은 아닙니다. 공식 표에는 금지된 조합만 있습니다. 와파린과 아스피린처럼 주의가 필요한 조합은 약사에게 물어보세요.',
  clearNote: '공식 DUR 표(병용금기, 성분 중복, 하루 최대량, 나이, 임신)로 확인한 결과입니다. 주의만 필요한 조합, 알레르기, 음식, 병력은 확인하지 않습니다.',
  checkedCount: '약 {n}가지를 두 개씩 모두 짝지어 공식 표와 대조했습니다.', checkedOne: '약 1가지를 공식 표와 대조했습니다.', uncheckable: '표에 없어 확인하지 못한 약: {names}',
  f_contraindicated_pair: '함께 드시면 안 됩니다', b_contraindicated_pair: '{a}와(과) {b}은(는) 식약처가 함께 쓰지 못하도록 고시한 병용금기 성분입니다.',
  f_dose_over: '하루 {ing} 양이 너무 많습니다', b_dose_over: '봉투에 적힌 대로 모두 드시면 하루 {total}{unit}입니다. 공식 최대량은 {max}{unit}입니다.',
  f_dose_shared: '같은 성분이 여러 약에 들어 있습니다', b_dose_shared: '모두 {ing}이(가) 들어 있습니다. 합하면 하루 {total}{unit}, 공식 최대량은 {max}{unit}입니다.', b_dose_shared_unknown: '모두 {ing}이(가) 들어 있습니다. 합해서 하루 {max}{unit}을 넘지 않아야 합니다.',
  f_same_ingredient: '같은 성분 약이 두 개입니다', b_same_ingredient: '{a}와(과) {b}은(는) 상품명만 다르고 유효성분이 같습니다.',
  f_duplicate_class: '같은 종류의 약이 두 개입니다', b_duplicate_class: '둘 다 같은 효능군({class})입니다. 공식 표에서 중복 주의로 분류합니다.',
  f_age_contraindicated: '이 나이에는 쓰지 않는 약입니다', b_age_contraindicated: '{a}은(는) {limit}에게 쓰지 않도록 고시된 약입니다.',
  f_elderly_caution: '65세 이상은 주의가 필요합니다', b_elderly_caution: '{a}은(는) 노인주의 의약품입니다.',
  f_pregnancy: '임신', b_pregnancy1: '{a}은(는) 임신 중에 쓰지 않아야 하는 약입니다(임부금기 1등급).', b_pregnancy2: '{a}은(는) 분명한 의학적 이유가 있을 때만 임신 중에 쓰는 약입니다(임부금기 2등급).',
  f_lactation: '수유', b_lactation: '{a}은(는) 수유부 주의 의약품입니다.',
  f_duration: '공식 투여기간보다 깁니다', b_duration: '{a}이(가) {days}일분입니다. 공식 최대 투여기간은 {max}일입니다.',
  f_leftover: '먹다 남은 약으로 보입니다', b_leftover: '봉투 {n}은(는) {date}에 {days}일분으로 조제됐습니다. 남은 약을 다시 드시는 것은 DUR이 알 수 없습니다. 오래된 약은 가까운 약국에 가져다주시면 됩니다.',
  f_ended: '등록이 끝난 약', b_ended: '{a}은(는) {date}에 의약품 등록이 끝났습니다. 남은 약을 쓰기 전에 약사에게 물어보세요.',
  f_people: '다른 사람의 봉투가 섞였을 수 있습니다', b_people: '봉투 {a}와(과) 봉투 {b}의 이름이나 나이가 다릅니다. 한 사람씩 확인해 주세요.',
  under: '{n} 미만', upto: '{n} 이하', unit_세: '세', unit_개월: '개월', unit_주: '주',
  why: '고시된 사유', draftNote: '', source: '고시 제{no}호, {date}', table: '공식 DUR 표',
  also: '함께 볼 점:', actStop: '다음 복용 전에 약국이나 병원에 먼저 물어보세요. 처방약을 마음대로 끊지는 마세요.', actCare: '다음 방문 때 묻거나 전화해 보세요.', call: '{name}에 전화', callNumber: '{phone}',
  plan: '하루 복용표', planHelp: '봉투에 적힌 용법으로 만들었습니다. 약사님 설명이 우선입니다.', askFirst: '먼저 물어보세요', planStopped: '“먼저 물어보세요”가 붙은 약은 위 경고에 걸린 약입니다.', morning: '아침', noon: '점심', evening: '저녁', bedtime: '취침 전', asNeeded: '필요할 때만', noTime: '시간이 적혀 있지 않음',
  meal_before: '식전', meal_after: '식후', meal_between: '식간', meal_with: '식사와 함께', minutes: '{n}분',
  sheet: '약사님께 보여드리기', sheetHelp: '공식 품목명, 용법, 고시번호를 한 장에 정리했습니다. 휴대폰을 보여 주거나 인쇄하세요.', print: '인쇄', showSheet: '펼치기', hideSheet: '접기',
  about: '할 수 있는 것과 없는 것',
  about1: '약손은 학생들이 만든 읽기·조회 도구입니다. 의료기기가 아니며 의사·약사를 대신하지 않습니다.',
  about2: '사진이 등록된 약 하나를 뚜렷이 뒷받침하고 성분이 다른 비슷한 이름이 없을 때만 묻지 않고 받아들입니다. 개발에 쓰지 않은 합성 약봉투 사진 401장(약 1,572개)으로 시험했을 때 틀린 약을 받아들인 적은 없었습니다. 그중 123장은 흐리다고 돌려보냈고, 약 열 개 중 하나는 되물었습니다. 인터넷에서 구한 실제 사진 33장에서도 틀린 약은 없었지만 아직 적은 수이니, 이름을 봉투와 한 번 비교해 주세요.',
  data: '자료: 식품의약품안전처·한국의약품안전관리원·건강보험심사평가원, 공공데이터포털. 등록 품목 {products}개, 병용금기 품목 조합 512,464건.',
  offlineReady: '준비됐습니다. 이제 인터넷이 끊겨도 됩니다.', offlineNow: '지금은 인터넷이 끊겨 있습니다. 그래도 모두 그대로 됩니다.', onlineReady: '준비됐습니다',
  ideaAsk: '먼저 봉투 3의 질문에 답해 주세요. 얼룩에 가려진 이름은 울트라셋정입니다. 그다음 같은 분이 편의점에서 산 약을 넣어 보세요. “타이레놀”을 입력해 500mg 정을 고르고 1회 2정, 하루 4번을 넣으면 됩니다.',
  idea: '이렇게도 해 보세요. 같은 분이 편의점에서 타이레놀도 샀다면? “타이레놀”을 입력해 500mg 정을 고르고 1회 2정, 하루 4번을 넣어 보세요.',
  jumpOpen: '확인할 줄이 1개 있습니다', jumpOpens: '확인할 줄이 {n}개 있습니다', code: '소스 코드와 시험 결과',
  error: '문제가 생겼습니다: {message}', langName: 'English',
};

const TABLES = { en: EN, ko: KO };
let current = 'en';

export function setLang(lang) {
  current = TABLES[lang] ? lang : 'en';
  document.documentElement.lang = current;
  document.title = t('title');
}
export const lang = () => current;

export function t(key, vars = {}) {
  let s = TABLES[current][key];
  if (s === undefined) s = EN[key] !== undefined ? EN[key] : key;
  s = s.replace(/\{(\w+)\}/g, (all, name) => (vars[name] !== undefined ? vars[name] : all));
  return current === 'ko' ? fixParticles(s) : s;
}

/** "조코정와(과)" -> "조코정과": pick the particle that fits the last syllable. */
function fixParticles(s) {
  const pairs = { '와(과)': ['과', '와'], '은(는)': ['은', '는'], '이(가)': ['이', '가'], '을(를)': ['을', '를'] };
  return s.replace(/(.)(와\(과\)|은\(는\)|이\(가\)|을\(를\))/g, (all, before, p) => {
    const code = before.codePointAt(0) - 0xac00;
    const closed = code >= 0 && code < 11172 ? code % 28 !== 0 : /[0-9lmnrLMNR]/.test(before) ? !/[2459]/.test(before) : false;
    return before + pairs[p][closed ? 0 : 1];
  });
}

export function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  if (current === 'ko') return `${y}년 ${m}월 ${d}일`;
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
}

export const number = (n) => (Math.round(n * 100) / 100).toLocaleString('en-US');
