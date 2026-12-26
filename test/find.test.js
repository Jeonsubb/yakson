import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Registry } from '../src/core/matcher.js';
import { allIngredients } from '../src/core/ingredients.js';
import { findProducts } from '../src/find.js';

const load = (name) => JSON.parse(fs.readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8'));
const ingredients = load('ingredients');
const aliases = load('aliases').names;
const registry = new Registry(load('registry'));
const cache = new Map();
const englishOf = (code) => { if (!cache.has(code)) cache.set(code, allIngredients(ingredients[code])); return cache.get(code); };
const find = (query) => findProducts(query, { registry, aliases, englishOf });

test('every shelf name leads to a product that is on the register and can be checked', () => {
  const live = registry.products.filter((p) => p.codes.length && !p.ended).map((p) => p.name).join('\n');
  const lost = Object.keys(aliases).filter((name) => !aliases[name].every((ko) => live.includes(ko)));
  assert.deepEqual(lost, []);
});

test('a strength behind the name sorts the list and does not empty it', () => {
  assert.match(find('tylenol 500 mg')[0].name, /^타이레놀정500/);
  assert.match(find('tylenol 160')[0].name, /^타이레놀정160/);
  assert.match(find('Lipitor 40mg')[0].name, /^리피토정40/);
  assert.match(find('타이레놀 500')[0].name, /^타이레놀(정|산)500/);
  assert.ok(find('ibuprofen 200').length > 0);
});

test('a digit that belongs to the name stays part of it', () => {
  assert.match(find('이지엔6')[0].name, /이지엔6/);
});

test('what is swallowed comes before injections', () => {
  for (const name of ['acetaminophen', 'levetiracetam', 'dexamethasone', 'tramadol']) assert.ok(find(name)[0].codes.every((c) => c[6] === 'A'), name);
  assert.match(find('ozempic')[0].name, /오젬픽/); // unless it only exists as one
});

test('a name nobody sells here finds nothing', () => {
  assert.deepEqual(find('adderall'), []);
  assert.deepEqual(find('x'), []);
});
