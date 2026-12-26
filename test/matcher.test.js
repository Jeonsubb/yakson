import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Registry } from '../src/core/matcher.js';
import { Alphabet } from '../src/core/lattice.js';
import { bareName } from '../src/core/hangul.js';
import { parseDict } from '../src/ocr/rec.js';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const registry = new Registry(JSON.parse(read('data/registry.json')), { alphabet: new Alphabet(parseDict(read('models/rec_korean_dict.txt'))), model: JSON.parse(read('data/matcher-model.json')) });

// --- each of these was a mistake on the second test set ---

test('names whose bracket the register never closes are found by the name alone', () => {
  assert.equal(bareName('플라메드정(클로피도그렐황산염)[수출명:플라독스정(FLADOXTablet)'), '플라메드정');
  assert.equal(bareName('크라부틴정375밀리그램(아목시실린·클라불란산칼륨((2:1))'), '크라부틴정375밀리그램');
  assert.equal(bareName('알페딘정120밀리그램(펙소페나딘염산염))'), '알페딘정120밀리그램');
  assert.equal(bareName('마이록신캡슐(은교산건조엑스8.16-)1)'), '마이록신캡슐');
  const [m] = registry.matchRow('플라메드정');
  assert.equal(m.status, 'accepted');
  assert.ok(m.product.name.startsWith('플라메드정'));
});

test('a strength that goes on behind the slash is not the single strength of another brand', () => {
  for (const m of registry.matchRow('로바토정5밀리그램/1')) if (m.status === 'accepted') assert.ok(m.product.name.startsWith('로바토정'), m.product.name);
});

test('a name registered with and without a strength can be either when the bag shows none', () => {
  const [m] = registry.matchRow('파마가바펜틴캡슐');
  assert.equal(m.strengthRead, false);
  assert.ok(m.codes.length >= 2);
});

test('a medicine whose name begins with the word for pharmacy is a medicine', () => {
  const [m] = registry.matchRow('2.약국용타이레놀정500mg');
  assert.equal(m.status, 'accepted');
  assert.deepEqual(registry.matchRow('참좋은약국'), []);
});

test('two ingredients in one line are still ingredients', () => {
  assert.equal(registry.isIngredient('칸데사르탄,에스암로디핀2.5mg'), true);
  assert.equal(registry.isIngredient('칸데산에스정8/2.5밀리그램'), false);
});
