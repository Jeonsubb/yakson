// Text normalisation for Korean drug names.
//
// A product name is printed slightly differently by every pharmacy system
// ("노바스크정5밀리그램", "노바스크정 5mg", "노바스크정5㎎") and OCR adds its own
// noise. We compare names on a canonical form: units folded to one spelling,
// decoration removed, and Hangul syllables split into their letters (jamo), so
// that one misread letter costs a third of a syllable instead of a whole one.

const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const JUNG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ'];
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

/** Split Hangul syllables into jamo; everything else passes through. */
export function toJamo(text) {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) - 0xac00;
    if (code >= 0 && code < 11172) {
      out += CHO[Math.floor(code / 588)] + JUNG[Math.floor((code % 588) / 28)] + JONG[code % 28];
    } else out += ch;
  }
  return out;
}

// Longest spellings first so "밀리그램" is not half-eaten by "그램".
const UNIT_SPELLINGS = [
  [/마이크로\s*그[램람]|㎍|μg|µg|mcg/gi, 'mcg'],
  [/[밀일]리\s*그[램람]|미리\s*그[램람]|㎎|mg/gi, 'mg'], // "일리그램" is the usual misreading of "밀리그램"
  [/밀리\s*리터|미리\s*리터|㎖|ml/gi, 'ml'],
  [/킬로\s*그[램람]|㎏|kg/gi, 'kg'],
  [/그[램람]/g, 'g'],
  [/리터/g, 'l'],
  [/국제\s*단위|아이\s*유|i\.?u\.?/gi, 'iu'],
  [/퍼센트|％/g, '%'],
  [/(\d)\s*프로(?![가-힣])/g, '$1%'],
];
const SPELLING_VARIANTS = [
  [/캅셀/g, '캡슐'],
  // What the recogniser tends to make of "캡슐" on a soft photo. None of these is a word in any product name.
  [/캡[슬술숄슐]|컵[슐슬술]|캡승/g, '캡슐'],
  [/카[푸프]셀/g, '캡슐'],
  [/시[럽롭]/g, '시럽'],
  [/츄어블/g, '츄어블'],
  [/패[취치]/g, '패치'],
  [/크[림]/g, '크림'],
];

/**
 * Canonical comparison form of a drug name or of a line read from a bag.
 * Keeps Hangul, Latin letters, digits, the decimal point between digits, '%' and '/'.
 */
export function canonical(text, { dropParens = true } = {}) {
  let s = String(text || '').normalize('NFKC').toLowerCase();
  if (dropParens) {
    // "(암로디핀베실산염)" names the ingredient and "[수출명:...]" the export name; bags print them
    // inconsistently, so neither takes part in the comparison.
    let prev;
    do { prev = s; s = s.replace(/\([^()]*\)|\[[^\[\]]*\]/g, ' '); } while (s !== prev);
    s = s.replace(/[()]/g, ' ');
  }
  for (const [re, to] of UNIT_SPELLINGS) s = s.replace(re, to);
  for (const [re, to] of SPELLING_VARIANTS) s = s.replace(re, to);
  s = s.replace(/(\d)\s*[.,]\s*(\d)/g, '$1.$2'); // 2,5mg / 2. 5mg -> 2.5mg
  s = s.replace(/[^0-9a-z가-힣.%/]/g, '');
  s = s.replace(/\.(?!\d)/g, '').replace(/(^|[^\d])\./g, '$1'); // dots only survive between digits
  return s;
}

/**
 * A registered name without what stands in brackets behind it, the ingredient and the export name.
 * Some ninety entries of the register never close a bracket, or close one too many: those are cut where it goes wrong.
 */
export function bareName(name) {
  let s = String(name).normalize('NFKC');
  let prev;
  do { prev = s; s = s.replace(/\([^()]*\)|\[[^\[\]]*\]/g, ''); } while (s !== prev);
  const open = s.search(/[([]/);
  if (open >= 2) s = s.slice(0, open);
  return s.replace(/(?:수출)?명[:：].*$/, '').replace(/[\d.:→~∼-]*[)\]].*$/, '').replace(/\s+/g, '');
}

/** Jamo form used for fuzzy comparison. */
export function matchKey(text, options) {
  return toJamo(canonical(text, options));
}

/** The numbers in a name with their units, e.g. "크라노스정10mg" -> ["10mg"]. Used to tell strengths apart. */
export function strengthTokens(canon) {
  const out = [];
  const re = /(\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)*)(mcg|mg|ml|kg|g|iu|%|l)?/g;
  let m;
  while ((m = re.exec(canon))) out.push(m[1] + (m[2] || ''));
  return out;
}

export function isHangul(ch) {
  const c = ch.codePointAt(0);
  return (c >= 0xac00 && c <= 0xd7a3) || (c >= 0x3131 && c <= 0x318e);
}

const HANGUL_JAMO = /[ㄱ-ㅎㅏ-ㅣ]/;

/**
 * Jamo key of a line read from a bag, plus where a name may begin and end.
 * A product name may only start where a word begins: without this, "심바스타틴정" would contain a
 * perfect copy of the unrelated product "바스타틴정". It should also end where a word ends or where
 * digits follow: "알리주" is a product, "알리주세요" ("please let us know") is not.
 * @returns {{key:string, starts:Uint8Array, ends:Uint8Array, breaks:Uint8Array}}
 *   starts[i] === 1 when a name may begin at key[i]; ends[i] === 1 when a name may end just before key[i];
 *   breaks[i] === 1 when the printed word stops there (a name cut short by a narrow column ends at one)
 */
export function lineKey(text) {
  let s = String(text || '').normalize('NFKC');
  let prev;
  do { prev = s; s = s.replace(/\([^()]*\)/g, ' '); } while (s !== prev);
  // A long name wraps inside its table cell: "...정10밀리그램(아토르바스" / "타틴칼슘삼수화물)". The cut-off
  // ingredient is not a product name and must not be matched as one.
  s = s.replace(/\([^()]*$/, ' ');
  s = s.replace(/^([^()]{0,16})\)/, (all, head) => (/\d|정|캡슐|시럽/.test(head) ? all : ' '));
  const chunks = s.split(/[\s,;:|·•_()\[\]{}<>※]+/).filter(Boolean);
  let key = '';
  const marks = [];
  for (const chunk of chunks) {
    // A narrow column cuts the unit short ("피제트정4/10밀리그"): read the stump as the unit it was.
    const k = toJamo(canonical(chunk.replace(/(\d)(밀리그|밀리|밀|일리그|일리)$/, '$1mg')));
    if (!k) continue;
    marks.push(key.length);
    key += k;
  }
  const starts = new Uint8Array(key.length + 1);
  const ends = new Uint8Array(key.length + 1);
  const breaks = new Uint8Array(key.length + 1); // where the printed word itself stops
  for (const m of marks) { starts[m] = 1; ends[m] = 1; breaks[m] = 1; }
  ends[key.length] = 1; breaks[key.length] = 1;
  for (let i = 1; i < key.length; i++) {
    const here = HANGUL_JAMO.test(key[i]);
    const before = HANGUL_JAMO.test(key[i - 1]);
    // "1.노바스크정", "125/메스코정": a Hangul word glued to a number or a slash still starts a word.
    if (here && !before && /[0-9.%/]/.test(key[i - 1])) starts[i] = 1;
    // "메스코정/벤티포정": a name can end at a slash. It cannot end where digits follow directly:
    // in "이제트정4/10" the "4/10" belongs to the name, so this is not the product "이제트정".
    if (key[i] === '/' && before) ends[i] = 1;
  }
  return { key, starts, ends, breaks };
}

/** How alike two texts are, letter by letter: 1 when equal, 0 when nothing matches. */
export function likeness(a, b) {
  const x = toJamo(a); const y = toJamo(b);
  if (!x.length || !y.length) return 0;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[y.length] / Math.max(x.length, y.length);
}
