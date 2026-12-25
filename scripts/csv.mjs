// Minimal RFC 4180 CSV reader for the official files (CP949 encoded).
import fs from 'node:fs';

export function parseCSV(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

export function loadOfficialCSV(path) {
  const text = new TextDecoder('euc-kr').decode(fs.readFileSync(path));
  const rows = parseCSV(text);
  const head = rows.shift().map((h) => h.trim());
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  return { head, col, rows };
}
