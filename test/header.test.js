import test from 'node:test';
import assert from 'node:assert/strict';
import { readHeader, daysPastSupply, differentPeople } from '../src/core/header.js';

test('header fields of a guide table', () => {
  const h = readHeader([
    { text: '다온약국 내복약' }, { text: '환자명:김영자(여/만 72세) 조제일자:2026-12-20' }, { text: '교부번호:03-01366 처방기관:서울내과의원' },
    { text: '노바스크정5밀리그램 1 1 30' }, { text: '다온약국 약사 박지현 ☎051-555-0100' },
  ]);
  assert.deepEqual(h, { pharmacy: '다온약국', phone: '051-555-0100', clinic: '서울내과의원', dispensed: '2026-12-20', age: 72, sex: 'f', patient: '김영자' });
});

test('header fields of an envelope', () => {
  const h = readHeader([{ text: '한춘자 귀하 조제일2026-11-04' }, { text: '1일3회 7일분' }, { text: '※남은 약은 가까운약국의 폐의약품 수거함에 버려 주세요' }, { text: '041-509-4761' }]);
  assert.equal(h.patient, '한춘자');
  assert.equal(h.dispensed, '2026-11-04');
  assert.equal(h.phone, '041-509-4761');
  assert.equal(h.pharmacy, undefined);
});

test('a finished course is recognised as left over', () => {
  const today = new Date(2026, 11, 26);
  assert.equal(daysPastSupply({ dispensed: '2026-10-12' }, 7, today), 68);
  assert.ok(daysPastSupply({ dispensed: '2026-12-14' }, 30, today) < 0);
  assert.equal(daysPastSupply({}, 7, today), null);
});

test('bags of two people are told apart, one misread letter is not a second person', () => {
  assert.equal(differentPeople({ patient: '김영자', age: 72 }, { patient: '김엉자', age: 72 }), false);
  assert.equal(differentPeople({ patient: '김영자' }, { patient: '박동현' }), true);
  assert.equal(differentPeople({ age: 72 }, { age: 35 }), true);
  assert.equal(differentPeople({ patient: '김영자' }, {}), false);
});
