import test from 'node:test';
import assert from 'node:assert/strict';
import { ingredientParts, allIngredients, joinParts } from '../src/core/ingredients.js';

test('official ingredient entries become short names', () => {
  assert.deepEqual(ingredientParts('amlodipine besylate (as amlodipine)'), ['amlodipine']);
  assert.deepEqual(ingredientParts('metformin hydrochloride+saxagliptin hydrate (as saxagliptin)'), ['metformin', 'saxagliptin']);
  assert.deepEqual(ingredientParts('acetaminophen,tramadol hydrochloride'), ['acetaminophen', 'tramadol']);
  assert.deepEqual(ingredientParts('acetaminophen(encapsulated)'), ['acetaminophen']);
  assert.deepEqual(ingredientParts('Bimatoprost, Timolol'), ['bimatoprost', 'timolol']);
  assert.deepEqual(ingredientParts('atorvastatin calcium trihydrate'), ['atorvastatin']);
  assert.deepEqual(ingredientParts('empagliflozin+metformin hydrochloride 1000mg'), ['empagliflozin', 'metformin']);
});

test('a metal is the ingredient, not a salt to drop', () => {
  assert.deepEqual(ingredientParts('calcium carbonate'), ['calcium carbonate']);
  assert.deepEqual(ingredientParts('potassium chloride'), ['potassium chloride']);
  assert.deepEqual(ingredientParts('magnesium hydroxide'), ['magnesium hydroxide']);
});

test('a long list is cut', () => {
  assert.equal(joinParts(['a1', 'b1', 'c1']), 'a1 + b1 + c1');
  assert.equal(joinParts(['a1', 'b1', 'c1', 'd1', 'e1']), 'a1 + b1 + 3 more');
});

test('a combination shows every ingredient the tables know of', () => {
  assert.deepEqual(allIngredients(['aspirin', 'clopidogrel bisulfate (as clopidogrel)']), ['aspirin', 'clopidogrel']);
  // a cold syrup whose own row does not mention the acetaminophen that the daily-limit table lists for it
  assert.deepEqual(allIngredients(['Guaifenesin', 'pentoxyverine citrate'], ['acetaminophen']), ['acetaminophen', 'guaifenesin', 'pentoxyverine']);
  // the same substance written twice stays one
  assert.deepEqual(allIngredients(['acetaminophen(encapsulated)', 'acetaminophen(encapsulated)'], ['acetaminophen']), ['acetaminophen']);
  assert.deepEqual(allIngredients(['Diacerein', 'diacerhein']), ['diacerein']);
  assert.deepEqual(allIngredients(['s-amlodipine besylate(as s-amlodipine 5mg)', 'S-amlodipine besylate (as S-amlodipine)']), ['s-amlodipine']);
});
