import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDosing, inherit, buildSchedule } from '../src/core/dosing.js';

const cases = [
  ['1회 1정 1일 3회 5일분', { perDose: 1, timesPerDay: 3, days: 5, perDay: 3 }],
  ['1정씩 하루 3번 식후 30분', { perDose: 1, timesPerDay: 3, meal: 'after', mealMinutes: 30 }],
  ['타이레놀8시간이알서방정 2정씩 3회 7일분', { perDose: 2, timesPerDay: 3, days: 7, perDay: 6 }],
  ['노바스크정5mg 1 1 30', { perDose: 1, timesPerDay: 1, days: 30 }],
  ['리피토정10밀리그램 1.00 1 30', { perDose: 1, timesPerDay: 1, days: 30 }],
  ['1일 2회 아침, 저녁 식후', { timesPerDay: 2, meal: 'after' }],
  ['취침 전 1정', { perDose: 1, timesPerDay: 1 }],
  ['0.5정씩 1일 2회 14일분', { perDose: 0.5, timesPerDay: 2, days: 14, perDay: 1 }],
  ['1/2정 1일 1회', { perDose: 0.5, timesPerDay: 1 }],
  ['1포씩 1일 3회 식전 30분', { perDose: 1, unit: '포', timesPerDay: 3, meal: 'before', mealMinutes: 30 }],
  ['필요시 1정 복용', { perDose: 1, asNeeded: true }],
  ['아스피린프로텍트정100밀리그람', {}],
  ['크라노스정10mg', {}],
];
for (const [text, want] of cases) {
  test('dosing: ' + text, () => {
    const got = parseDosing(text);
    for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k], v, `${k} of "${text}" -> ${JSON.stringify(got)}`);
    if (!Object.keys(want).length) { assert.equal(got.perDose, undefined); assert.equal(got.timesPerDay, undefined); assert.equal(got.days, undefined); }
  });
}

test('slots follow the printed words, otherwise the number of doses', () => {
  assert.deepEqual(parseDosing('1일 2회 아침, 저녁 식후').slots, ['morning', 'evening']);
  assert.deepEqual(parseDosing('1정씩 1일 3회').slots, ['morning', 'noon', 'evening']);
  assert.deepEqual(parseDosing('취침 전 1정').slots, ['bedtime']);
});

test('"1일" in "1일 3회" is not a number of days', () => {
  assert.equal(parseDosing('1일 3회 아침, 점심, 저녁 식후 30분').days, undefined);
  assert.equal(parseDosing('1일 횟수').days, undefined);
  assert.equal(parseDosing('1일 2회 30일분').days, 30);
  assert.equal(parseDosing('총 14일').days, 14);
});

test('a strength is never read as a dose', () => {
  assert.equal(parseDosing('글루코파지엑스알서방정500mg').perDose, undefined);
  assert.equal(parseDosing('타이레놀8시간이알서방정').perDose, undefined);
});

test('a bag-wide instruction fills only what the row leaves open', () => {
  const bag = parseDosing('아침, 저녁 식후 30분에 복용하세요');
  const own = parseDosing('1정씩 2회 7일분');
  const merged = inherit(own, bag);
  assert.deepEqual(merged.slots, ['morning', 'evening']);
  assert.equal(merged.meal, 'after');
  assert.equal(merged.days, 7);
});

test('schedule separates as-needed and unknown', () => {
  const s = buildSchedule([
    { name: 'a', dosing: parseDosing('1정씩 1일 3회') },
    { name: 'b', dosing: parseDosing('필요시 1정') },
    { name: 'c', dosing: parseDosing('') },
  ]);
  assert.equal(s.plan.morning.length, 1);
  assert.equal(s.asNeeded.length, 1);
  assert.equal(s.unknown.length, 1);
});
