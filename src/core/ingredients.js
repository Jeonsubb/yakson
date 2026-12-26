// Short English names for active ingredients. The HIRA table writes them for pharmacists
// ("metformin hydrochloride+saxagliptin hydrate (as saxagliptin)"); on screen "metformin + saxagliptin" is enough.
// The full official Korean name and the code stay on the page for the pharmacist.

const SALT = /\s+(hydrochloride|dihydrochloride|hydrobromide|hcl|besylate|besilate|mesylate|mesilate|tosylate|ditosylate|camsylate|maleate|s-malate|sulfate|bisulfate|phosphate|nitrate|citrate|tartrate|bitartrate|l-tartrate|fumarate|hemifumarate|succinate|acetate|oxalate|calcium|sodium|disodium|potassium|magnesium|meglumine|tromethamine|lysinate|l-proline|propanediol|hydrate|monohydrate|dihydrate|trihydrate|tetrahydrate|pentahydrate|sesquihydrate|anhydrous|micronized|powder|granule|medoxomil|cilexetil|axetil|proxetil|marboxil)$/i;
const METAL = /^(calcium|magnesium|potassium|sodium|ferrous|ferric|iron|zinc|alumin(i)?um|lithium|bismuth|dried)\b/i;

/** The active ingredients of one HIRA entry, in short form. */
export function ingredientParts(en) {
  const parts = String(en || '').split(/[+,]/).map((raw) => {
    const as = raw.match(/\(as ([^)]+)\)/);
    let name = (as ? as[1] : raw).replace(/\([^()]*\)/g, ' ').replace(/\s+\d[\d.,]*\s*(mg|g|mcg|iu|ml).*$/i, '').replace(/\s+/g, ' ').trim();
    if (!METAL.test(name)) while (SALT.test(name)) name = name.replace(SALT, '');
    return /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
  }).filter((n) => /[a-z]{3}/i.test(n));
  return [...new Set(parts)];
}

/** "acetaminophen + tramadol"; a long list is cut after the first two. */
export const joinParts = (parts) => (parts.length > 3 ? `${parts[0]} + ${parts[1]} + ${parts.length - 2} more` : parts.join(' + '));
