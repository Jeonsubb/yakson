// What does scoring names against the pixels add over the usual recipe, "take the recognised text and look up
// the most similar name"? Same photos, same networks, same page rules and the same check for blurred photos;
// only the decision about a name differs. The usual recipe needs a similarity threshold: it is set on the
// development set, where it accepts as many medicines correctly as Yakson does, and then applied to the test set.
//
//   node eval/compare.mjs --dev <set> --test <set> --models models [--report eval/results/compare.json]

import fs from 'node:fs';
import path from 'node:path';
import { Registry, ingredientGroup, substringDistance } from '../src/core/matcher.js';
import { lineKey } from '../src/core/hangul.js';
import { readBag } from '../src/core/bag.js';
import { readSet, loadAlphabet } from './lib/read-set.mjs';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((s) => { const [k, ...v] = s.trim().split(' '); return [k, v.join(' ')]; }));
const root = new URL('..', import.meta.url).pathname;
const load = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const alphabet = loadAlphabet(args.models || 'models');
const data = load('data/registry.json');

/** The usual recipe: the network's favourite reading, and the registered name nearest to it in edits. */
class NearestName extends Registry {
  _matchSegment(row, from, to) {
    let text = '';
    for (let i = from; i < to; i++) { const c = row.chars[i]; if (i > from && row.chars[i - 1].item !== c.item) text += ' '; text += c.masked ? ' ' : c.ch; }
    const line = lineKey(text);
    if (line.key.length < this.opt.minNameJamo - 1) return null;
    const near = this.candidates([line.key]).map((p) => ({ product: p, similarity: 1 - substringDistance(p.key, line.key, line.starts, line.ends, 2, line.breaks).distance / p.key.length }))
      .filter((c) => c.similarity >= this.opt.floor).sort((a, b) => b.similarity - a.similarity || b.product.key.length - a.product.key.length);
    for (const c of near.slice(0, 5)) {
      const s = this._spellProduct(row, c, row.frame(from, to)); // only to know which letters of the line the name covers
      if (!s) continue;
      const [start, end] = this._charRange(row, from, to, s);
      const used = row.chars.slice(start, end);
      const same = near.filter((x) => x.product.family === c.product.family && x.similarity === c.similarity);
      return { product: c.product, similarity: c.similarity, evidence: 0, lead: 12, letters: s.letters, cut: s.cut, codes: [...new Set(same.flatMap((x) => x.product.codes))], strengthRead: true, strengthOther: null, contradicted: false,
        alternatives: near.filter((x) => x.product !== c.product).slice(0, 5).map((x) => ({ product: x.product, evidence: 0, similarity: x.similarity })), confidence: used.reduce((a, x) => a + x.conf, 0) / used.length, start, end, items: [...new Set(used.map((x) => x.item))], read: used.map((x) => x.ch).join('') };
    }
    return null;
  }
  decide(m) { m.probability = m.similarity; return m.similarity >= this.opt.threshold ? ['accepted', 'clear_match'] : m.similarity >= 0.6 ? ['ask', 'not_sure'] : [null, 'unlikely']; }
}

const sig = (codes) => [...new Set(codes.map(ingredientGroup))].sort().join('+');
/** Accepted medicines, right and wrong, by the rules of run-eval.mjs. */
function score({ truth, photos }, registry) {
  const out = { medicines: 0, right: 0, wrong: 0, wrongCases: [] };
  for (const bag of truth.cases.flatMap((c) => c.bags)) {
    const left = bag.meds.map((m) => ({ ...m, sig: sig(m.codes), taken: false }));
    out.medicines += left.length;
    for (const { match: m } of readBag(photos[bag.file].boxes, registry).meds) {
      if (m.status !== 'accepted') continue;
      const hit = left.find((t) => !t.taken && t.productId === m.product.id) || left.find((t) => !t.taken && t.sig === sig(m.codes)) || left.find((t) => !t.taken && registry.products[t.productId].family === m.product.family && t.codes.every((x) => m.codes.includes(x)));
      if (hit) { hit.taken = true; out.right++; } else { out.wrong++; out.wrongCases.push({ file: bag.file, level: bag.levelName, read: m.read, accepted: m.product.name, printed: bag.meds.map((x) => x.printed) }); }
    }
  }
  return out;
}

const yakson = new Registry(data, { alphabet, model: load('data/matcher-model.json') });
const nearest = new NearestName(data, { alphabet, threshold: 1 });
const dev = await readSet(args.dev, { modelDir: args.models || 'models' });
const target = score(dev, yakson);
console.log('development set, Yakson:', target.right, 'right', target.wrong, 'wrong of', target.medicines);
const sweep = [];
for (let t = 1; t >= 0.6; t = +(t - 0.02).toFixed(2)) {
  nearest.opt.threshold = t;
  const s = score(dev, nearest); sweep.push({ threshold: t, right: s.right, wrong: s.wrong });
  console.log('development set, nearest name at', t, ':', s.right, 'right', s.wrong, 'wrong');
}
const chosen = sweep.find((s) => s.right >= target.right) || sweep.reduce((a, b) => (b.right > a.right ? b : a));
const report = { development: { set: path.basename(args.dev), medicines: target.medicines, yakson: { right: target.right, wrong: target.wrong }, nearestName: sweep, chosenThreshold: chosen.threshold }, tests: [] };
for (const dir of args.test.split(',')) {
  const set = await readSet(dir, { modelDir: args.models || 'models' });
  const ours = score(set, yakson);
  nearest.opt.threshold = chosen.threshold;
  const theirs = score(set, nearest);
  nearest.opt.threshold = 1;
  const strict = score(set, nearest);
  report.tests.push({ set: path.basename(dir), medicines: ours.medicines, yakson: { right: ours.right, wrong: ours.wrong }, nearestName: { threshold: chosen.threshold, right: theirs.right, wrong: theirs.wrong, wrongCases: theirs.wrongCases }, nearestNameExactOnly: { right: strict.right, wrong: strict.wrong, wrongCases: strict.wrongCases } });
  console.log(path.basename(dir), 'Yakson', ours.right, 'right', ours.wrong, 'wrong; nearest name', theirs.right, 'right', theirs.wrong, 'wrong; exact only', strict.right, 'right', strict.wrong, 'wrong; of', ours.medicines);
}
if (args.report) fs.writeFileSync(args.report, JSON.stringify(report, null, 1) + '\n');
