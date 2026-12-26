// Generates an evaluation set: photos of invented pill bags plus the exact truth for each one.
//
//   node eval/make-set.mjs --split test --cases 200 --seed 20261226 --fonts ../yakson-work/fonts --out eval/out/test
//
// "dev" and "test" never share a product (the registry is halved by a hash of the name) or a typeface.

import fs from 'node:fs';
import path from 'node:path';
import { GlobalFonts } from '@napi-rs/canvas';
import { Registry } from '../src/core/matcher.js';
import { rng } from './lib/rng.mjs';
import { buildPools, splitPool, makeCase, LAYOUTS, ALL_LAYOUTS } from './lib/cases.mjs';
import { drawBag, makeStyle } from './lib/draw.mjs';
import { photograph, LEVELS } from './lib/photo.mjs';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((s) => { const [k, ...v] = s.trim().split(' '); return [k, v.join(' ') || true]; }));
const split = args.split || 'test';
const count = Number(args.cases || 100);
const seed = Number(args.seed || (split === 'dev' ? 1226 : 20261226));
const fontDir = args.fonts || 'eval/fonts';
const outDir = args.out || `eval/out/${split}`;
const note = Boolean(args.note);

export const FONTS = {
  dev: [['NanumGothic-Regular.ttf', 'NanumGothic-Bold.ttf'], ['NotoSansKR.ttf', 'NotoSansKR.ttf']],
  test: [['NanumMyeongjo-Regular.ttf'], ['GowunDodum-Regular.ttf'], ['IBMPlexSansKR-Regular.ttf'], ['NanumGothicCoding-Regular.ttf'], ['GothicA1-Regular.ttf'], ['GowunBatang-Regular.ttf']],
};
const fonts = FONTS[split].map(([regular, bold], i) => {
  GlobalFonts.registerFromPath(path.join(fontDir, regular), `${split}R${i}`);
  if (bold && bold !== regular) GlobalFonts.registerFromPath(path.join(fontDir, bold), `${split}B${i}`);
  return { file: regular, regular: `${split}R${i}`, bold: bold && bold !== regular ? `${split}B${i}` : `${split}R${i}` };
});

const root = new URL('..', import.meta.url).pathname;
const registry = new Registry(JSON.parse(fs.readFileSync(path.join(root, 'data/registry.json'), 'utf8')));
const ingredients = JSON.parse(fs.readFileSync(path.join(root, 'data/ingredients.json'), 'utf8'));
const dur = JSON.parse(fs.readFileSync(path.join(root, 'data/dur.json'), 'utf8'));
const pools = splitPool(buildPools(registry, ingredients, dur), split);
pools.layouts = args.layouts === 'all' ? ALL_LAYOUTS : args.layouts ? String(args.layouts).split(',') : LAYOUTS;

fs.mkdirSync(outDir, { recursive: true });
const r = rng(seed);
const cases = [];
const started = Date.now();
for (let i = 0; i < count; i++) {
  const c = makeCase(r, pools, `${split}-${String(i).padStart(4, '0')}`);
  c.bags.forEach((bag, b) => {
    const style = makeStyle(r, fonts);
    const level = r.pick([0, 1, 1, 2, 2, 2, 3, 3]);
    const canvas = drawBag(bag, c.patient, style, { note });
    const photo = photograph(canvas, r, level, { zoom: ['modern', 'cards'].includes(bag.template) ? canvas.width / 1240 : 1 });
    bag.file = `${c.id}-${b}.jpg`;
    bag.level = level; bag.levelName = LEVELS[level].name; bag.font = fonts.find((f) => f.regular === style.font).file;
    bag.size = [photo.width, photo.height];
    fs.writeFileSync(path.join(outDir, bag.file), photo.jpeg);
  });
  cases.push(c);
  if ((i + 1) % 20 === 0) console.log(`${i + 1}/${count} cases, ${((Date.now() - started) / 1000).toFixed(0)}s`);
}
fs.writeFileSync(path.join(outDir, 'truth.json'), JSON.stringify({ split, seed, layouts: [...new Set(pools.layouts)], pool: pools.oral.length, cases }, null, 1));
const bags = cases.flatMap((c) => c.bags);
console.log(`${cases.length} cases, ${bags.length} bags, ${bags.reduce((s, b) => s + b.meds.length, 0)} medicines -> ${outDir}`);
