// Draws the three sample bags behind the "Try it" button. The patient, pharmacies and clinics are invented;
// the product names are real registered ones, because the point is to look them up.
//
//   node scripts/make-samples.mjs ../yakson-work/fonts [out-dir]

import fs from 'node:fs';
import path from 'node:path';
import { GlobalFonts, createCanvas } from '@napi-rs/canvas';
import { drawBag } from '../eval/lib/draw.mjs';
import { photograph } from '../eval/lib/photo.mjs';
import { rng } from '../eval/lib/rng.mjs';

const [fontDir, outDir = new URL('../samples/', import.meta.url).pathname] = process.argv.slice(2);
if (!fontDir) { console.error('usage: node scripts/make-samples.mjs <folder with NanumGothic-Regular.ttf and NanumGothic-Bold.ttf> [out]'); process.exit(1); }
GlobalFonts.registerFromPath(path.join(fontDir, 'NanumGothic-Regular.ttf'), 'SampleR');
GlobalFonts.registerFromPath(path.join(fontDir, 'NanumGothic-Bold.ttf'), 'SampleB');

const patient = { name: '김순희', sex: '여', age: 72 };
const med = (name, perDose, timesPerDay, days, guide, unit = '정') => ({ name, printed: name, perDose, timesPerDay, days, guide, unit });
const bags = [
  {
    template: 'modern', accent: '#1f6f54', table: [150, 118, 88], seed: 11,
    pharmacy: '다온약국', pharmacist: '박지현', phone: '051-555-0112', street: '부산광역시 금정구 장전로 12', clinic: '서울내과의원', serial: '03-01366', date: '2026-12-12', fee: 21400, trap: null,
    meds: [
      med('노바스크정5밀리그람(암로디핀베실산염)', 1, 1, 60, '[혈압강하제] 혈압을 낮추는 약입니다. 갑자기 일어나면 어지러울 수 있습니다.'),
      med('조코정20밀리그램(심바스타틴)', 1, 1, 60, '[고지혈증치료제] 콜레스테롤을 낮춥니다. 근육통이 있으면 알려주세요.'),
      med('다이아벡스정500밀리그램(메트포르민염산염)', 1, 2, 60, '[당뇨병용제] 혈당을 조절합니다. 식사를 거르지 마세요.'),
    ],
  },
  {
    template: 'cards', accent: '#1d4e89', table: [196, 186, 170], seed: 23,
    pharmacy: '새봄약국', pharmacist: '오정숙', phone: '051-555-0147', street: '부산광역시 부산진구 가야대로 480', clinic: '하나피부과의원', serial: '10-00412', date: '2026-10-12', fee: 15200, trap: null,
    meds: [
      med('스포라녹스캡슐(이트라코나졸)', 1, 2, 14, '[항진균제] 증상이 좋아져도 끝까지 복용하세요.', '캡슐'),
      med('지르텍정(세티리진염산염)', 1, 1, 14, '[항히스타민제] 알레르기 증상을 줄여줍니다. 졸릴 수 있습니다.'),
    ],
  },
  {
    template: 'table', accent: '#4b7a2b', table: [122, 128, 124], seed: 31, smudge: [138, 398, 34, 24],
    pharmacy: '한빛약국', pharmacist: '최은주', phone: '051-555-0189', street: '부산광역시 금정구 부산대학로 63', clinic: '튼튼정형외과의원', serial: '12-02281', date: '2026-12-24', fee: 9800, trap: null, instruction: '1일 3회 아침, 점심, 저녁 식후 30분',
    meds: [
      med('울트라셋정', 1, 3, 5, '[해열진통소염제] 통증을 줄여줍니다. 졸리거나 어지러울 수 있습니다.'),
      med('에페신정(에페리손염산염)', 1, 3, 5, '[근이완제] 근육의 긴장을 풀어줍니다. 졸릴 수 있습니다.'),
      med('가스모틴정5밀리그램(모사프리드시트르산염수화물)', 1, 3, 5, '[위장운동조절제] 더부룩함을 줄이고 소화를 돕습니다.'),
    ],
  },
];

/** Light and dark beside a fold in the paper. */
function fold(canvas, at, vertical, depth) {
  const ctx = canvas.getContext('2d');
  const size = vertical ? canvas.width : canvas.height;
  const p = at * size; const reach = size * 0.09;
  const g = vertical ? ctx.createLinearGradient(p - reach, 0, p + reach, 0) : ctx.createLinearGradient(0, p - reach, 0, p + reach);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.49, `rgba(0,0,0,${depth})`); g.addColorStop(0.5, `rgba(255,255,255,${depth * 1.6})`); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, canvas.height);
}

fs.mkdirSync(outDir, { recursive: true });
bags.forEach((bag, i) => {
  const style = { font: 'SampleR', bold: 'SampleB', ink: '#1c1c1c', paper: '#fdfdfb', soft: '#444444', faint: '#7d7d7d', rule: '#9a9a9a', band: '#e8efe9', accent: bag.accent };
  const drawn = drawBag(bag, patient, style, { note: true });
  fs.writeFileSync(path.join(outDir, `print${i + 1}.png`), drawn.toBuffer('image/png'));
  const canvas = createCanvas(drawn.width, drawn.height);
  canvas.getContext('2d').drawImage(drawn, 0, 0);
  if (bag.smudge) {
    // a wet thumb went over one letter of a name
    const ctx = canvas.getContext('2d');
    const [x, y, rx, ry] = bag.smudge;
    ctx.save(); ctx.beginPath(); ctx.ellipse(x, y, rx, ry, -0.12, 0, Math.PI * 2); ctx.clip();
    for (const [dx, a] of [[-4, 0.3], [4, 0.3], [-8, 0.2], [8, 0.2]]) { ctx.globalAlpha = a; ctx.drawImage(drawn, dx, dx * 0.35); }
    ctx.globalAlpha = 0.3; ctx.fillStyle = '#c9cec6'; ctx.fillRect(x - rx, y - ry, 2 * rx, 2 * ry); ctx.restore();
  }
  fold(canvas, 0.5, true, 0.07); fold(canvas, 0.62, false, 0.045);
  const photo = photograph(canvas, rng(bag.seed), 1, { zoom: 1.32, table: bag.table, lift: 26 });
  fs.writeFileSync(path.join(outDir, `bag${i + 1}.jpg`), photo.jpeg);
  console.log(`bag${i + 1}.jpg`, photo.width, photo.height, photo.jpeg.length);
});
