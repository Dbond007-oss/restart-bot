const fs   = require('fs');
const path = require('path');

const CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQG8qXaa4wgV1ikq8qocceJMBDizHHKIxMZ2s_8L1skZxndCW4UdNjqufevnaCAcdhUNx_PYI0aVD6V/pub?gid=1995751249&output=csv';
const MARKUP  = 1.15;

// "152 000 ₽" → 152000
function parsePrice(str) {
  if (!str) return null;
  const n = parseInt(str.replace(/[^\d]/g, ''), 10);
  return isNaN(n) || n === 0 ? null : n;
}

// round 152000 * 1.15 = 174800 → nearest 100
function roundTo100(n) {
  return Math.round(n / 100) * 100;
}

function isCategory(name) {
  return !name || name.startsWith('—') || name === 'Наименование' || name.startsWith('Прайс');
}

function splitCSVLine(line) {
  const cols = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      cols.push(cur); cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

async function main() {
  console.log('📥 Скачиваем CSV...');
  const res = await fetch(CSV_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const csv = await res.text();

  const lines = csv.replace(/\r/g, '').split('\n');
  const products = [];

  // Данные начинаются со строки 6 (после шапки и заголовков колонок)
  // Структура: 3 группы по столбцам [0,1], [4,5], [8,9]
  const GROUPS = [[0, 1], [4, 5], [8, 9]];

  for (let i = 6; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = splitCSVLine(line);

    for (const [ni, pi] of GROUPS) {
      const name = (cols[ni] || '').trim();
      if (isCategory(name)) continue;
      const wholesale = parsePrice(cols[pi]);
      if (!wholesale) continue;
      const retail = roundTo100(wholesale * MARKUP);
      products.push({ name, wholesale, retail });
    }
  }

  console.log(`✅ Обработано ${products.length} позиций`);

  // ── retail_prices.json ──
  fs.writeFileSync(
    path.join(__dirname, 'retail_prices.json'),
    JSON.stringify(products, null, 2),
    'utf8'
  );
  console.log('✅ Сохранено → retail_prices.json');

  // ── retail_prices.txt — каждая группа колонок отдельно ──
  const updated = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
  let txt = `Розничный прайс РЕСТАРТ (оптовая цена × 1.15, округление до 100 ₽)\nОбновлено: ${updated}\n`;

  const dataLines = csv.replace(/\r/g, '').split('\n').slice(6);

  for (const [ni, pi] of GROUPS) {
    let category = '';
    for (const line of dataLines) {
      const cols = splitCSVLine(line.trim());
      const name  = (cols[ni] || '').trim();
      const price = (cols[pi] || '').trim();
      if (!name) continue;
      if (name.startsWith('—')) { category = name; txt += `\n${category}\n`; continue; }
      if (isCategory(name)) continue;
      const wholesale = parsePrice(price);
      if (!wholesale) continue;
      const retail = roundTo100(wholesale * MARKUP);
      txt += `  ${name} — ${retail.toLocaleString('ru-RU')} ₽\n`;
    }
  }

  fs.writeFileSync(path.join(__dirname, 'retail_prices.txt'), txt, 'utf8');
  console.log('✅ Сохранено → retail_prices.txt\n');

  console.log('📋 Первые 20 строк retail_prices.txt:\n');
  console.log(txt.split('\n').slice(0, 22).join('\n'));
}

main().catch(e => { console.error('❌', e.message); process.exit(1); });
