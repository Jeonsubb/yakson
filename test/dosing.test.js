import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDosing, complete, buildSchedule } from '../src/core/dosing.js';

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
  assert.deepEqual(parseDosing('취침 전 1정').slots, ['bedtime']);
  assert.deepEqual(parseDosing('1정씩 1일 3회').slots, [], 'nothing printed, nothing claimed');
  const usual = complete(parseDosing('1정씩 1일 3회'), null);
  assert.deepEqual(usual.slots, ['morning', 'noon', 'evening']);
  assert.equal(usual.slotsAssumed, true);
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
  const merged = complete(own, bag);
  assert.deepEqual(merged.slots, ['morning', 'evening']);
  assert.equal(merged.meal, 'after');
  assert.equal(merged.days, 7);
});

test('a bedtime medicine stays at bedtime when only the bag says so', () => {
  const bag = parseDosing('복용법 : 1일 1회 취침 전');
  assert.deepEqual(complete({ perDose: 1, timesPerDay: 1, days: 7, slots: [], asNeeded: false }, bag).slots, ['bedtime']);
  assert.deepEqual(complete({ perDose: 1, timesPerDay: 2, days: 7, slots: [], asNeeded: false }, bag).slots, ['morning', 'evening']);
});

test('a number missing from a table is not replaced by the bag-wide instruction', () => {
  const bag = parseDosing('복용법 : 1일 3회 아침, 점심, 저녁 식후 30분');
  const own = { perDose: 1, days: 7, slots: [], asNeeded: false };
  assert.equal(complete(own, bag, true).timesPerDay, undefined);
  assert.equal(complete(own, bag, true).meal, 'after');
  assert.equal(complete(own, bag, false).timesPerDay, 3);
});

test('schedule separates as-needed and unknown', () => {
  const s = buildSchedule([
    { name: 'a', dosing: complete(parseDosing('1정씩 1일 3회'), null) },
    { name: 'b', dosing: parseDosing('필요시 1정') },
    { name: 'c', dosing: parseDosing('') },
  ]);
  assert.equal(s.plan.morning.length, 1);
  assert.equal(s.asNeeded.length, 1);
  assert.equal(s.unknown.length, 1);
});

test('medicines that are not taken every day never get a daily count', () => {
  for (const [text, want] of [
    ['※주1회 부착 (총량12)', { times: 1, every: 'week' }], ['1회 1정 주 1회 4주분', { times: 1, every: 'week' }], ['매주 1회 같은 요일에 복용', { times: 1, every: 'week' }],
    ['1주일에 한 번 복용하세요', { times: 1, every: 'week' }], ['일주일에 두 번', { times: 2, every: 'week' }], ['격일로 복용', { times: 1, every: 'other_day' }], ['월 1회', { times: 1, every: 'month' }],
  ]) {
    const d = complete(parseDosing(text), parseDosing('1일 3회 아침, 점심, 저녁 식후 30분'));
    assert.deepEqual(d.notDaily, want, text);
    assert.equal(d.timesPerDay, undefined, text);
    assert.equal(d.perDay, undefined, text);
    assert.equal(buildSchedule([{ dosing: d }]).notDaily.length, 1, text);
  }
  assert.equal(parseDosing('1일 1회 7일간').notDaily, undefined);
  assert.equal(parseDosing('소주 1회').notDaily, undefined);
});

test('"1회" on its own means per dose, not once a day', () => {
  assert.equal(parseDosing('약품명 1회 투약량 1일 횟수 총일수 복약안내').timesPerDay, undefined);
  assert.equal(parseDosing('1회 투약량').timesPerDay, undefined);
  assert.equal(parseDosing('1회 복용량').timesPerDay, undefined);
  assert.deepEqual([parseDosing('1회 2정').perDose, parseDosing('1회 2정').timesPerDay], [2, undefined]);
  assert.equal(parseDosing('1회 2정 1일 3회').timesPerDay, 3);
  assert.equal(parseDosing('1회 30일분').timesPerDay, 1);
  assert.equal(parseDosing('3회 5일분').timesPerDay, 3);
  assert.equal(parseDosing('복용법: 1일3회아침,점심,저녁식후30분').timesPerDay, 3);
});

test('counts written as words, and "lowering" is not "noon"', () => {
  assert.equal(parseDosing('하루 세 번 식후 30분').timesPerDay, 3);
  assert.deepEqual(parseDosing('혈압을 낮추는 약입니다').slots, []);
  assert.deepEqual(parseDosing('낮에 1정').slots, ['noon']);
});

test('strengths, everyday words and cut-off units are not amounts', () => {
  assert.equal(parseDosing('설타몬건조시럽500mg/5mL').perDose, undefined);
  assert.equal(parseDosing('뉴펙스듀오정5mg/10 매일 같은 시간에 복용하세요').perDose, undefined);
  assert.equal(parseDosing('시알롱기정20mg 2 5 알파타시드에이치알정600').perDose, undefined);
  assert.equal(parseDosing('천우코프캡슐300일').days, undefined); // "300밀리그램", cut and misread
  assert.equal(parseDosing('1일3회7일').days, 7);
});

test('a lost decimal point or a lost word leaves the amount open', () => {
  assert.equal(parseDosing('05정씩 1일 3회').perDose, undefined);
  assert.equal(parseDosing('0 5정씩 1일 3회').perDose, undefined);
  assert.equal(parseDosing('0.5정씩 1일 3회').perDose, 0.5);
  assert.equal(parseDosing('1일13일분').days, undefined);
  assert.equal(parseDosing('1컵슬씩 1일 2회 3일분').perDose, 1);
  assert.equal(parseDosing('3일분 1일 2회').perDose, undefined);
  assert.equal(parseDosing('1일?회 5일분 (저녁)').timesPerDay, undefined);
});

test('"once a day for sixty days" is not six tablets, even with a digit lost', () => {
  for (const text of ['1정씩1일1회6e일분', '1정씩 1일 1회 6?일분(취침 전 식후)', '15mL씩 1일 1회 3?일분']) {
    const d = parseDosing(text, { bareNumbers: false });
    assert.equal(d.perDose, text.startsWith('15') ? 15 : 1, text);
    assert.equal(d.timesPerDay, 1, text);
    assert.equal(d.days, undefined, text);
  }
});
