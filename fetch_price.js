const fs   = require('fs');
const path = require('path');

const URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQG8qXaa4wgV1ikq8qocceJMBDizHHKIxMZ2s_8L1skZxndCW4UdNjqufevnaCAcdhUNx_PYI0aVD6V/pub?gid=1995751249&output=csv';
const OUT  = path.join(__dirname, 'price.json');

function splitCSVLine(line) {
  const cols = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i+1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      cols.push(cur); cur = '';
    } else { cur += ch; }
  }
  cols.push(cur);
  return cols;
}

function parsePrice(str) {
  if (!str) return null;
  const n = parseInt(str.replace(/[^\d]/g, ''), 10);
  return isNaN(n) || n === 0 ? null : n;
}

function isCategory(name) {
  return !name || name.startsWith('—') || name === 'Наименование' || name.startsWith('Прайс') || name.startsWith('+7') || name.startsWith('Цены') || name.startsWith('Сформировано') || name.startsWith('ОПТОВЫЙ');
}

async function main() {
  console.log('📥 Скачиваем прайс-лист...');
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const csv = await res.text();

  const lines = csv.replace(/\r/g, '').split('\n');
  const items = [];

  // Структура: 3 группы по столбцам [0,1] [4,5] [8,9], данные с строки 6
  const GROUPS = [[0, 1], [4, 5], [8, 9]];

  for (let i = 6; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = splitCSVLine(line);

    for (const [ni, pi] of GROUPS) {
      const name  = (cols[ni] || '').trim();
      const price = parsePrice(cols[pi]);
      if (!name || isCategory(name) || !price) continue;
      items.push({ name, price });
    }
  }

  fs.writeFileSync(OUT, JSON.stringify(items, null, 2), 'utf8');
  console.log(`✅ Сохранено ${items.length} позиций → price.json`);
  console.log('\n📋 Первые 10 строк:\n');
  items.slice(0, 10).forEach(i => console.log(`  ${i.name} — ${i.price.toLocaleString('ru-RU')} ₽`));
}

main().catch(e => { console.error('❌', e.message); process.exit(1); });
