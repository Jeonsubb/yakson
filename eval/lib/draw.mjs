// Draws one bag from its description. Four layouts modelled on what Korean pharmacies print:
// a guide table, a numbered list, a narrow receipt and the front of an envelope.

import { createCanvas } from '@napi-rs/canvas';

const fmt = (n) => (Number.isInteger(n) ? String(n) : String(n));

function wrap(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const ch of [...text]) {
    if (ctx.measureText(line + ch).width > maxWidth && line) { lines.push(line); line = ch === ' ' ? '' : ch; }
    else line += ch;
  }
  if (line) lines.push(line);
  return lines;
}

function pen(ctx, style) {
  return (text, x, y, { size = 28, bold = false, color = style.ink, align = 'left' } = {}) => {
    ctx.font = `${size}px ${bold ? style.bold : style.font}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x, y);
  };
}

function line(ctx, x0, y0, x1, y1, color, width = 1.5) {
  ctx.strokeStyle = color; ctx.lineWidth = width;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
}

function footer(ctx, style, bag, W, y, note) {
  const t = pen(ctx, style);
  t(`${bag.pharmacy}   약사 ${bag.pharmacist}   ☎ ${bag.phone}`, 60, y, { size: 24 });
  t(bag.street, 60, y + 36, { size: 22 });
  if (note) t('시연용 가상 약봉투 · fictional sample', W - 60, y + 36, { size: 18, color: style.faint, align: 'right' });
}

function drawTable(bag, patient, style, note) {
  const W = 1240;
  const probe = createCanvas(10, 10).getContext('2d');
  const nameW = 430; const descW = 300;
  probe.font = `28px ${style.bold}`;
  const rows = bag.meds.map((m) => {
    probe.font = `28px ${style.bold}`;
    const nameLines = wrap(probe, m.printed, nameW - 16);
    probe.font = `21px ${style.font}`;
    const descLines = wrap(probe, m.guide, descW - 16).slice(0, 4);
    return { m, nameLines, descLines, h: Math.max(nameLines.length * 38, descLines.length * 28) + 30 };
  });
  const tableTop = 300;
  const H = tableTop + 56 + rows.reduce((s, r) => s + r.h, 0) + 360;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, W, H);
  const t = pen(ctx, style);
  t(bag.pharmacy, 60, 96, { size: 46, bold: true });
  ctx.strokeStyle = style.ink; ctx.lineWidth = 3; ctx.strokeRect(W - 250, 46, 190, 70);
  t('내 복 약', W - 155, 96, { size: 36, bold: true, align: 'center' });
  line(ctx, 60, 134, W - 60, 134, style.ink, 3);
  t(`환자명 : ${patient.name} (${patient.sex}/만 ${patient.age}세)`, 60, 186, { size: 28 });
  t(`조제일자 : ${bag.date}`, W - 60, 186, { size: 28, align: 'right' });
  t(`교부번호 : ${bag.serial}`, 60, 230, { size: 24 });
  t(`처방기관 : ${bag.clinic}`, W - 60, 230, { size: 24, align: 'right' });
  const x = [60, 60 + nameW, 60 + nameW + 130, 60 + nameW + 260, 60 + nameW + 390, W - 60];
  ctx.fillStyle = style.band; ctx.fillRect(60, tableTop, W - 120, 56);
  const head = ['약품명', '1회 투약량', '1일 횟수', '총 일수', '복약안내'];
  head.forEach((h, i) => t(h, i === 0 ? x[0] + 14 : (x[i] + x[i + 1]) / 2, tableTop + 38, { size: 23, bold: true, align: i === 0 ? 'left' : 'center' }));
  let y = tableTop + 56;
  for (const r of rows) {
    line(ctx, 60, y, W - 60, y, style.rule);
    r.nameLines.forEach((s, i) => t(s, x[0] + 14, y + 42 + i * 38, { size: 28, bold: true }));
    const mid = y + 44;
    t(fmt(r.m.perDose), (x[1] + x[2]) / 2, mid, { size: 28, align: 'center' });
    t(fmt(r.m.timesPerDay), (x[2] + x[3]) / 2, mid, { size: 28, align: 'center' });
    t(fmt(r.m.days), (x[3] + x[4]) / 2, mid, { size: 28, align: 'center' });
    r.descLines.forEach((s, i) => t(s, x[4] + 10, y + 36 + i * 28, { size: 21 }));
    y += r.h;
  }
  line(ctx, 60, y, W - 60, y, style.ink, 2);
  for (const xi of x) line(ctx, xi, tableTop, xi, y, style.rule);
  t(`복용법 : ${bag.instruction}`, 60, y + 70, { size: 32, bold: true });
  if (bag.trap) t(`※ ${bag.trap}`, 60, y + 122, { size: 22 });
  t(`약제비총액 ${bag.fee.toLocaleString('en-US')}원   본인부담금 ${Math.round(bag.fee * 0.3).toLocaleString('en-US')}원   보험자부담금 ${Math.round(bag.fee * 0.7).toLocaleString('en-US')}원`, 60, y + 180, { size: 23 });
  line(ctx, 60, y + 210, W - 60, y + 210, style.rule);
  footer(ctx, style, bag, W, y + 262, note);
  return canvas;
}

function drawList(bag, patient, style, note) {
  const W = 1100;
  const H = 330 + bag.meds.length * 168 + 330;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, W, H);
  const t = pen(ctx, style);
  t('복 약 안 내 문', W / 2, 100, { size: 50, bold: true, align: 'center' });
  t(bag.pharmacy, W / 2, 150, { size: 28, align: 'center' });
  line(ctx, 60, 178, W - 60, 178, style.ink, 3);
  t(`${patient.name} 님 (${patient.sex}, ${patient.age}세)`, 60, 232, { size: 30, bold: true });
  t(bag.date.replace(/-/g, '.'), W - 60, 232, { size: 28, align: 'right' });
  t(`처방 : ${bag.clinic}`, 60, 276, { size: 24 });
  let y = 330;
  bag.meds.forEach((m, i) => {
    t(`${i + 1}. ${m.printed}`, 60, y + 36, { size: 32, bold: true });
    const slots = m.timesPerDay === bag.bagTimes ? ` (${bag.slotWords} ${bag.meal})` : '';
    t(`${fmt(m.perDose)}${m.unit}씩 1일 ${m.timesPerDay}회 ${m.days}일분${slots}`, 96, y + 82, { size: 27 });
    t(m.guide, 96, y + 122, { size: 22, color: style.soft });
    line(ctx, 60, y + 146, W - 60, y + 146, style.rule);
    y += 168;
  });
  if (bag.trap) t(`※ ${bag.trap}`, 60, y + 46, { size: 22 });
  t(`약제비총액 ${bag.fee.toLocaleString('en-US')}원`, 60, y + 100, { size: 24 });
  footer(ctx, style, bag, W, y + 190, note);
  return canvas;
}

function drawReceipt(bag, patient, style, note) {
  const W = 900;
  const H = 420 + bag.meds.length * 54 + 430;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, W, H);
  const t = pen(ctx, style);
  t('약제비 계산서 · 영수증', W / 2, 90, { size: 40, bold: true, align: 'center' });
  t(`환자성명 ${patient.name}`, 50, 160, { size: 27 });
  t(`조제일 ${bag.date}`, W - 50, 160, { size: 27, align: 'right' });
  t(`발행기관 ${bag.clinic}`, 50, 204, { size: 24 });
  t(`교부번호 ${bag.serial}`, W - 50, 204, { size: 24, align: 'right' });
  ctx.setLineDash([8, 6]); line(ctx, 50, 240, W - 50, 240, style.ink, 2);
  t('[조제약 내역]', 50, 290, { size: 27, bold: true });
  t('약품명', 50, 340, { size: 24 }); t('투약량', 590, 340, { size: 24, align: 'center' }); t('횟수', 700, 340, { size: 24, align: 'center' }); t('일수', 800, 340, { size: 24, align: 'center' });
  line(ctx, 50, 360, W - 50, 360, style.ink, 2);
  let y = 410;
  for (const m of bag.meds) {
    t(m.printed, 50, y, { size: 28 });
    t(m.perDose.toFixed(2), 590, y, { size: 27, align: 'center' });
    t(String(m.timesPerDay), 700, y, { size: 27, align: 'center' });
    t(String(m.days), 800, y, { size: 27, align: 'center' });
    y += 54;
  }
  line(ctx, 50, y - 14, W - 50, y - 14, style.ink, 2);
  ctx.setLineDash([]);
  t(`복용법 : ${bag.instruction}`, 50, y + 46, { size: 28, bold: true });
  const fee = [['약제비총액', bag.fee], ['본인부담금', Math.round(bag.fee * 0.3)], ['보험자부담금', Math.round(bag.fee * 0.7)]];
  fee.forEach(([k, v], i) => { t(k, 50, y + 110 + i * 42, { size: 25 }); t(v.toLocaleString('en-US') + ' 원', W - 50, y + 110 + i * 42, { size: 25, align: 'right' }); });
  if (bag.trap) { const lines = wrap(ctx, `※ ${bag.trap}`, W - 100); lines.slice(0, 2).forEach((s, i) => t(s, 50, y + 256 + i * 30, { size: 21 })); }
  footer(ctx, style, bag, W, y + 340, note);
  return canvas;
}

function drawFront(bag, patient, style, note) {
  const W = 1000;
  const probe = createCanvas(10, 10).getContext('2d');
  probe.font = `27px ${style.font}`;
  const names = wrap(probe, bag.meds.map((m) => m.printed).join(' / '), W - 150);
  // never break inside a name: re-wrap on the separators
  const lines = [];
  let cur = '';
  for (const m of bag.meds) {
    const next = cur ? cur + ' / ' + m.printed : m.printed;
    if (probe.measureText(next).width > W - 150 && cur) { lines.push(cur); cur = m.printed; } else cur = next;
  }
  if (cur) lines.push(cur);
  void names;
  const H = 880 + lines.length * 46 + 250;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, W, H);
  const t = pen(ctx, style);
  ctx.strokeStyle = style.accent; ctx.lineWidth = 6; ctx.strokeRect(30, 30, W - 60, H - 60);
  t('약', 130, 190, { size: 130, bold: true, color: style.accent });
  t(bag.pharmacy, 300, 130, { size: 54, bold: true });
  t(`☎ ${bag.phone}`, 300, 186, { size: 28 });
  line(ctx, 70, 240, W - 70, 240, style.accent, 4);
  t(`${patient.name} 귀하`, 80, 330, { size: 54, bold: true });
  t(`조제일 ${bag.date}`, W - 80, 330, { size: 28, align: 'right' });
  ctx.lineWidth = 3; ctx.strokeStyle = style.ink;
  ctx.strokeRect(80, 380, 400, 120); ctx.strokeRect(520, 380, 400, 120);
  t(`1일 ${bag.bagTimes}회`, 280, 462, { size: 56, bold: true, align: 'center' });
  t(`${bag.days}일분`, 720, 462, { size: 56, bold: true, align: 'center' });
  const on = (w) => (bag.slotWords.includes(w) ? '■' : '□');
  t(`${on('아침')} 아침   ${on('점심')} 점심   ${on('저녁')} 저녁   ${on('취침')} 취침 전`, 80, 580, { size: 38 });
  t(`매 ${bag.meal} 복용`, 80, 650, { size: 44, bold: true });
  line(ctx, 70, 700, W - 70, 700, style.rule, 2);
  t('조제약', 80, 760, { size: 28, bold: true });
  lines.forEach((s, i) => t(s, 80, 812 + i * 46, { size: 27 }));
  const y = 812 + lines.length * 46;
  if (bag.trap) t(`※ ${bag.trap}`, 80, y + 30, { size: 21 });
  t(bag.street, 80, y + 110, { size: 23 });
  t(`약사 ${bag.pharmacist}`, 80, y + 148, { size: 23 });
  if (note) t('시연용 가상 약봉투 · fictional sample', W - 80, y + 148, { size: 18, color: style.faint, align: 'right' });
  return canvas;
}

export function drawBag(bag, patient, style, { note = false } = {}) {
  const fn = { table: drawTable, list: drawList, receipt: drawReceipt, front: drawFront }[bag.template];
  return fn(bag, patient, style, note);
}

export function makeStyle(r, fonts) {
  const f = r.pick(fonts);
  const ink = r.pick(['#111111', '#1c1c1c', '#222831', '#2b2b2b', '#1a2340']);
  const paper = r.pick(['#ffffff', '#fdfcf8', '#f8f6ef', '#f4f7fb', '#fbf7ee']);
  return { font: f.regular, bold: f.bold, ink, paper, soft: '#444444', faint: '#8a8a8a', rule: '#9a9a9a', band: r.pick(['#e9ecef', '#e6efe9', '#f0e9dc']), accent: r.pick(['#1f6f54', '#1d4e89', '#8a2c2c', '#333333']) };
}
