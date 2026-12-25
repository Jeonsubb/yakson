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
  [/밀리\s*그[램람]|미리\s*그[램람]|㎎|mg/gi, 'mg'],
  [/밀리\s*리터|미리\s*리터|㎖|ml/gi, 'ml'],
  [/킬로\s*그[램람]|㎏|kg/gi, 'kg'],
  [/그[램람]/g, 'g'],
  [/리터/g, 'l'],
  [/국제\s*단위|아이\s*유|i\.?u\.?/gi, 'iu'],
  [/퍼센트|프로|％/g, '%'],
];
const SPELLING_VARIANTS = [
  [/캅셀/g, '캡슐'],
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
    // "(암로디핀베실산염)" names the ingredient; bags print it inconsistently, so it is matched separately.
    let prev;
    do { prev = s; s = s.replace(/\([^()]*\)/g, ' '); } while (s !== prev);
    s = s.replace(/[()]/g, ' ');
  }
  for (const [re, to] of UNIT_SPELLINGS) s = s.replace(re, to);
  for (const [re, to] of SPELLING_VARIANTS) s = s.replace(re, to);
  s = s.replace(/(\d)\s*[.,]\s*(\d)/g, '$1.$2'); // 2,5mg / 2. 5mg -> 2.5mg
  s = s.replace(/[^0-9a-z가-힣.%/]/g, '');
  s = s.replace(/\.(?!\d)/g, '').replace(/(^|[^\d])\./g, '$1'); // dots only survive between digits
  return s;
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
 * Jamo key of a line read from a bag, plus the offsets where a word begins.
 * A product name may only start at one of those offsets: without this,
 * "심바스타틴정" would contain a perfect copy of the unrelated product "바스타틴정".
 * @returns {{key:string, starts:Uint8Array}} starts[i] === 1 when a name may begin at key[i]
 */
export function lineKey(text) {
  let s = String(text || '').normalize('NFKC');
  let prev;
  do { prev = s; s = s.replace(/\([^()]*\)/g, ' '); } while (s !== prev);
  const chunks = s.split(/[\s,;:|·•_()\[\]{}<>]+/).filter(Boolean);
  let key = '';
  const marks = [];
  for (const chunk of chunks) {
    const k = toJamo(canonical(chunk));
    if (!k) continue;
    marks.push(key.length);
    key += k;
  }
  const starts = new Uint8Array(key.length + 1);
  for (const m of marks) starts[m] = 1;
  // "1.노바스크정", "①노바스크정": a Hangul word glued to a leading number still starts a word.
  for (let i = 1; i < key.length; i++) {
    if (HANGUL_JAMO.test(key[i]) && !HANGUL_JAMO.test(key[i - 1]) && /[0-9.%/]/.test(key[i - 1])) starts[i] = 1;
  }
  return { key, starts };
}
