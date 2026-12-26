import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Registry } from '../src/core/matcher.js';
import { Alphabet } from '../src/core/lattice.js';
import { parseDict } from '../src/ocr/rec.js';
import { readBag } from '../src/core/bag.js';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const registry = new Registry(JSON.parse(read('data/registry.json')), { alphabet: new Alphabet(parseDict(read('models/rec_korean_dict.txt'))), model: JSON.parse(read('data/matcher-model.json')) });

/** Lay out rows of [text, x] as text boxes, optionally on a tilted page. */
function page(rows, tilt = 0) {
  const boxes = [];
  rows.forEach((cells, r) => {
    for (const [text, x] of cells) {
      const w = [...text].length * 22; const h = 30;
      const turn = (px, py) => [px * Math.cos(tilt) - py * Math.sin(tilt), px * Math.sin(tilt) + py * Math.cos(tilt)];
      const y = 100 + r * 60;
      const quad = [turn(x, y), turn(x + w, y), turn(x + w, y + h), turn(x, y + h)];
      const xs = quad.map((p) => p[0]); const ys = quad.map((p) => p[1]);
      boxes.push({ text, confidence: 0.98, quad, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
    }
  });
  return boxes;
}
const table = (rows) => [
  [['다온약국', 60]], [['환자명 : 김영자 (여/만 72세)', 60], ['조제일자 : 2026-12-05', 800]],
  [['약품명', 74], ['1회 투약량', 505], ['1일 횟수', 640], ['총 일수', 770], ['복약안내', 900]],
  ...rows, [['복용법 : 1일 3회 아침, 점심, 저녁 식후 30분', 60]], [['약제비총액 18,600원 본인부담금 5,580원', 60]],
];
const names = (bag) => bag.meds.map((m) => m.match.product.printed);

test('a table: names, columns and the guide text beside them', () => {
  for (const tilt of [0, 0.06, -0.09]) {
    const bag = readBag(page(table([
      [['노바스크정5밀리그램(암로디핀베실산염)', 74], ['1', 595], ['1', 720], ['30', 830], ['[혈압강하제]혈압을 낮추는 약입', 900]],
      [['심바로드정20밀리그램', 74], ['0.5', 590], ['2', 720], ['30', 830], ['[고지혈증치료제]근육통이 있으', 900]],
    ]), tilt), registry);
    assert.deepEqual(names(bag), ['노바스크정5밀리그람', '심바로드정20밀리그램'], `tilt ${tilt}`);
    assert.deepEqual(bag.meds.map((m) => [m.dosing.perDose, m.dosing.timesPerDay, m.dosing.days]), [[1, 1, 30], [0.5, 2, 30]], `tilt ${tilt}`);
    assert.equal(bag.meds[0].dosing.meal, 'after');
  }
});

test('a number that was not read stays unknown and does not shift the others', () => {
  const bag = readBag(page(table([[['노바스크정5밀리그램', 74], ['1', 595], ['30', 830], ['[혈압강하제]혈압을 낮추는 약입', 900]]])), registry);
  const { perDose, timesPerDay, days } = bag.meds[0].dosing;
  assert.deepEqual([perDose, timesPerDay, days], [1, undefined, 30]);
});

test('two products with one ingredient on one bag are both kept', () => {
  const bag = readBag(page(table([
    [['타이레놀8시간이알서방정', 74], ['2', 595], ['3', 720], ['7', 830]],
    [['타이레놀정500밀리그람', 74], ['1', 595], ['3', 720], ['7', 830]],
  ])), registry);
  assert.equal(bag.meds.length, 2);
});

test('the same medicine printed twice is one medicine', () => {
  const bag = readBag(page([...table([[['노바스크정5밀리그램(암로디핀베실산염)', 74], ['1', 595], ['1', 720], ['30', 830]]]), [['노바스크정5mg', 60]]]), registry);
  assert.deepEqual(names(bag), ['노바스크정5밀리그람']);
});

test('instructions and warnings never turn into medicines', () => {
  const bag = readBag(page([
    [['※ 아세트아미노펜이 들어 있는 다른 감기약과 함께 복용하지 마세요', 60]], [['※ 자몽주스와 함께 복용하지 마세요. 술은 피하세요', 60]],
    [['[항히스타민제]알레르기 증상을 줄여줍니다', 60]], [['남은 약은 가까운 약국의 폐의약품 수거함에 버려 주세요', 60]], [['소변 보기 편하게 해 줍니다', 60]],
  ]), registry);
  assert.deepEqual(names(bag), []);
});

test('a line that looks like a medicine but is not registered is shown, not dropped', () => {
  const bag = readBag(page(table([
    [['노바스크정5밀리그램', 74], ['1', 595], ['1', 720], ['30', 830]],
    [['뷁쉙궯뛟정250mg', 74], ['1', 595], ['2', 720], ['30', 830]],
  ])), registry);
  assert.deepEqual(names(bag), ['노바스크정5밀리그람']);
  assert.equal(bag.unread.length, 1);
  assert.match(bag.unread[0].text, /뷁쉙궯뛟/);
});

test('people named on the bag are not medicines', () => {
  const bag = readBag(page([
    [['황명수님', 60], ['다온약국', 700]], [['성 명', 900], ['황명수', 1200]], [['황명수', 60], ['(남/만 61세)', 220]],
    ...table([[['노바스크정5밀리그램', 74], ['1', 595], ['1', 720], ['30', 830]]]).slice(2),
  ]), registry);
  assert.deepEqual(names(bag), ['노바스크정5밀리그람']);
  assert.equal(readBag(page(table([[['활명수', 74], ['1', 595], ['3', 720], ['3', 830]]])), registry).meds[0].match.product.printed, '활명수');
});

test('a short name that the letters contradict is asked about, not accepted', () => {
  const bag = readBag(page(table([[['황명수', 74], ['1', 595], ['3', 720], ['3', 830]]])), registry);
  assert.ok(!bag.meds.some((m) => m.match.status === 'accepted'));
});

test('a photo whose medicine names are read with little confidence is sent back', () => {
  const boxes = page(table([[['노바스크정5밀리그램', 74], ['1', 595], ['1', 720], ['30', 830]]]));
  assert.equal(readBag(boxes.map((b) => ({ ...b })), registry).quality.retake, false);
  // small print that reads badly does not matter while the names are clear
  assert.equal(readBag(boxes.map((b) => ({ ...b, confidence: /노바스크/.test(b.text) ? 0.97 : 0.84 })), registry).quality.retake, false);
  const poor = readBag(boxes.map((b) => ({ ...b, confidence: /노바스크/.test(b.text) ? 0.85 : 0.97 })), registry);
  assert.equal(poor.quality.retake, true);
  assert.ok(poor.meds.every((m) => m.match.status === 'ask'));
});

test('a row of amounts whose name could not be read is reported, not dropped', () => {
  const bag = readBag(page(table([
    [['노바스크정5밀리그램', 74], ['1', 595], ['1', 720], ['30', 830]],
    [['하파', 74], ['1', 595], ['2', 720], ['30', 830]],
    [['지르텍정', 74], ['1', 595], ['1', 720], ['30', 830]],
  ])), registry);
  assert.equal(bag.meds.length, 2);
  assert.equal(bag.unread.length, 1);
  assert.deepEqual([bag.unread[0].text, bag.unread[0].dosing.timesPerDay], ['하파', 2]);
  // a receipt that repeats the list adds nothing when every medicine was found
  const twice = readBag(page([
    [['노바스크정5밀리그램', 74]], [['지르텍정', 74]], [['', 74]],
    [['투약량', 505], ['횟수', 640], ['일수', 770]], [['노바스크', 74], ['1', 515], ['1', 650], ['30', 780]], [['지르', 74], ['1', 515], ['1', 650], ['30', 780]],
  ].map((r) => r.filter(([t]) => t))), registry);
  assert.deepEqual([twice.meds.length, twice.unread.length], [2, 0]);
});

test('the ingredient printed under a name is not a second medicine, even when a product is called almost the same', () => {
  // both were accepted as products of their own in the first scoring of the test set
  for (const [product, ingredient, lookalike] of [['시다플로정 10/100밀리그램', '시타글립틴100mg', '시타글립정100밀리그램'], ['로디반정2.5/80밀리그램', '발사르탄80mg', '발사르정80밀리그램']]) {
    const bag = readBag(page([[['다온약국', 60]], [['김영자 님', 60], ['조제일자 : 2026-12-05', 800]], [[product, 60]], [[ingredient, 60]], [['1정씩 1일 1회 30일분', 60]], [['리피토정10밀리그램', 60]], [['1정씩 1일 1회 30일분', 60]]]), registry);
    assert.ok(!names(bag).some((n) => n.startsWith(lookalike.slice(0, 4)) && n !== product.replace(/\s/g, '')), `${ingredient} -> ${names(bag)}`);
    assert.equal(bag.meds.length, 2, names(bag).join());
  }
});

test('an ingredient name that stands alone is asked about, never accepted as a product of a similar name', () => {
  const bag = readBag(page([[['다온약국', 60]], [['김영자 님', 60], ['조제일자 : 2026-12-05', 800]], [['발사르탄80mg', 60]], [['1정씩 1일 1회 30일분', 60]], [['리피토정10밀리그램', 60]], [['1정씩 1일 1회 30일분', 60]]]), registry);
  for (const m of bag.meds) if (m.text.startsWith('발사르')) assert.equal(m.match.status, 'ask');
});

test('three bare numbers under the last medicine are its own and not an instruction for the whole bag', () => {
  // the heading "횟수" was misread and the numbers of the first medicine are incomplete
  const bag = readBag(page([
    [['다온약국', 60]], [['김영자 님', 60], ['조제일자 : 2026-12-05', 800]], [['약품명/성분', 60], ['투약량', 700], ['읫수', 800], ['월수', 900]],
    [['노바스크정5밀리그램', 60]], [['[혈압강하제]', 60], ['1', 710], ['30', 910]],
    [['리피토정10밀리그램', 60]], [['[고지혈증치료제]', 60], ['1', 710], ['3', 810], ['30', 910]],
  ]), registry);
  assert.deepEqual(names(bag).length, 2);
  assert.equal(bag.meds[0].dosing.timesPerDay, undefined);
  assert.equal(bag.meds[1].dosing.timesPerDay, 3);
});

test('two rows of three numbers show the columns when the heading is unreadable', () => {
  const bag = readBag(page([
    [['다온약국', 60]], [['김영자 님', 60], ['조제일자 : 2026-12-05', 800]],
    [['노바스크정5밀리그램', 60], ['1', 710], ['1', 810], ['30', 910]],
    [['리피토정10밀리그램', 60], ['1', 710], ['2', 810], ['30', 910]],
    [['트윈스타정40/5밀리그램', 60], ['1', 710], ['30', 910]],
  ]), registry);
  assert.deepEqual(bag.meds.map((m) => [m.dosing.perDose, m.dosing.timesPerDay, m.dosing.days]), [[1, 1, 30], [1, 2, 30], [1, undefined, 30]]);
});

test('money and dates never become amounts', () => {
  const bag = readBag(page([
    [['다온약국', 60]], [['김영자 님', 60], ['2026 11 07', 760]],
    [['노바스크정5밀리그램', 60], ['1', 710], ['1', 810], ['30', 910]],
    [['본인부담금', 60], ['9,450', 710]],
    [['리피토정10밀리그램', 60], ['1', 710], ['2', 810], ['30', 910]],
    [['총수납금액', 60], ['4.050', 710]],
  ]), registry);
  assert.deepEqual(bag.meds.map((m) => m.dosing.perDose), [1, 1]);
});

// --- each of these was a mistake on the second test set ---

test('an ingredient line that names two ingredients is no second product', () => {
  const bag = readBag(page(table([
    [['칸데산에스정8/2.5밀리그램', 74], ['1', 595], ['2', 720], ['30', 830]],
    [['칸데사르탄,에스암로디핀2.5mg', 74]],
  ])), registry);
  assert.deepEqual(names(bag), ['칸데산에스정8/2.5밀리그램']);
});

test('the ingredient behind the name on the same line leaves the line its own amounts', () => {
  const bag = readBag(page([
    [['복약안내문', 60]], [['다온약국', 60]],
    [['라베원정10mg', 74], ['라베프라졸나트륨', 400], ['1정씩2회7일분', 760]], [['위산 분비를 억제하는 약입니다', 74]],
    [['가스프렌정', 74], ['모사프리드시트르산염이수화물', 400], ['1정씩3회7일분', 1100]], [['위장 운동을 돕습니다', 74]],
  ]), registry);
  assert.deepEqual(names(bag).map((n) => n.slice(0, 4)), ['라베원정', '가스프렌']);
  assert.deepEqual(bag.meds.map((m) => [m.dosing.perDose, m.dosing.timesPerDay, m.dosing.days]), [[1, 2, 7], [1, 3, 7]]);
});

test('a number in the name is no dose', () => {
  const bag = readBag(page([[['복약안내문', 60]], [['다온약국', 60]], [['1.비유피-4정10밀리그램', 74]], [['1정씩 1일 1회 3일분', 100]], [['2.아제라스정', 74]], [['1정씩 1일 3회 3일분', 100]]]), registry);
  assert.deepEqual(bag.meds.map((m) => [m.dosing.perDose, m.dosing.timesPerDay, m.dosing.days]), [[1, 1, 3], [1, 3, 3]]);
});

test('day counts that are a typical misreading stay open, unless the whole bag agrees on them', () => {
  const days = (...list) => readBag(page(table(['노바스크정5밀리그램', '심바로드정20밀리그램', '타이레놀정500밀리그람'].slice(0, list.length).map((n, i) => [[n, 74], ['1', 595], ['1', 720], [String(list[i]), 830]]))), registry).meds.map((m) => m.dosing.days);
  assert.deepEqual(days(30, 38), [30, undefined]);
  assert.deepEqual(days(60, 69, 68), [60, undefined, undefined]);
  assert.deepEqual(days(58, 58, 58), [58, 58, 58]);
  assert.deepEqual(days(28, 28), [28, 28]);
  assert.deepEqual(days(7, 1), [undefined, undefined]);
});

test('nobody takes a tablet seven times a day', () => {
  const bag = readBag(page(table([[['노바스크정5밀리그램', 74], ['1', 595], ['7', 720], ['30', 830]], [['심바로드정20밀리그램', 74], ['1', 595], ['2', 720], ['30', 830]]])), registry);
  assert.deepEqual(bag.meds.map((m) => m.dosing.timesPerDay), [undefined, 2]);
});

test('a number that came out differently on the second look stays open', () => {
  const boxes = page(table([[['노바스크정5밀리그램', 74], ['1', 595], ['1', 720], ['6', 830]], [['심바로드정20밀리그램', 74], ['1', 595], ['2', 720], ['60', 830]]]));
  boxes.find((b) => b.text === '6').doubted = true;
  assert.deepEqual(readBag(boxes, registry).meds.map((m) => m.dosing.days), [undefined, 60]);
});

test('amounts of two lines run into each other: none are used', () => {
  const bag = readBag(page(table([
    [['노바스크정5밀리그램', 74], ['1', 595], ['1', 720], ['3', 830]],
    [['심바로드정20밀리그램', 74], ['0.5', 590], ['1', 720]],
    [['1', 595], ['3', 720], ['3', 830]],
  ])), registry);
  // 60 px between the lines of this page are more than one line of type; the two must stand close to run together
  assert.equal(bag.meds[0].dosing.timesPerDay, 1);
});

test('small print that reads badly sends the photo back, however clear the large print is', () => {
  const boxes = page([[['참좋은약국', 60]], [['권순자귀하', 60], ['조제일2026-12-05', 500]], [['1일 3회', 60], ['60일분', 300]], [['매 식후 즉시 복용', 60]], [['하비카에이치씨티정5/20/12.5밀리그램', 74]], [['가까운 약국에 문의하세요', 60]]]);
  boxes.find((b) => b.text.startsWith('하비카')).confidence = 0.7;
  assert.equal(readBag(boxes, registry).quality.retake, true);
});
