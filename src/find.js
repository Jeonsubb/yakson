// The typing box: from what people write to registered products.
//
// People type a shelf name ("tylenol"), an ingredient ("warfarin") or Korean, often with the strength behind it
// ("tylenol 500 mg"). Reading a photo does not pass through here.

const STRENGTH = /\s*(\d[\d.,]*)\s*(?:mg|g|mcg|ug|µg|μg|㎍|ml|밀리그램|밀리그람|그램|그람)?$/;

/** How likely someone has this at home: swallowed, then creams and drops, then injections (7th letter of the ingredient code). */
const formRank = (p) => (!p.codes.length || p.codes.some((c) => c[6] === 'A') ? 0 : p.codes.every((c) => c[6] === 'B') ? 2 : 1);

/**
 * @param {string} query
 * @param {{registry: import('./core/matcher.js').Registry, aliases: Record<string, string[]>, englishOf: (code:string) => string[], limit?: number}} options
 * @returns {object[]} registered products, best first
 */
export function findProducts(query, { registry, aliases, englishOf, limit = 12 }) {
  const typed = String(query).trim().toLowerCase().replace(/\s+/g, ' ');
  const found = new Map();
  const look = (text) => {
    const korean = text.length < 3 ? [] : Object.entries(aliases).filter(([name]) => name.startsWith(text)).flatMap(([, names]) => names);
    for (const name of [...korean, text]) for (const p of registry.search(name, englishOf, 40)) if (!found.has(p.id)) found.set(p.id, p);
  };
  look(typed);
  const strength = typed.match(STRENGTH);
  if (strength && strength.index >= 2) look(typed.slice(0, strength.index));

  const wanted = strength && new RegExp(`(?<![\\d.])${strength[1].replace(/[.,]+$/, '').replace(/\./g, '\\.')}(?![\\d])`);
  const rank = (p) => (wanted && !wanted.test(p.name) ? 10 : 0) + formRank(p);
  return [...found.values()].map((p, i) => ({ p, i, r: rank(p) })).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, limit).map(({ p }) => p);
}
