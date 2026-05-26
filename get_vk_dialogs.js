require('dotenv').config();
const fs    = require('fs');
const https = require('https');

const TOKEN   = process.env.VK_TOKEN;
const VERSION = '5.199';
const DELAY   = 360; // ms между запросами (~2.7 req/s, лимит VK — 3/s)

if (!TOKEN) {
  console.error('❌ VK_TOKEN не найден в .env');
  process.exit(1);
}

// ─── VK API helper ────────────────────────────────────────────────────────────

function vkApi(method, params) {
  return new Promise((resolve, reject) => {
    const qs = new URLSearchParams({ ...params, access_token: TOKEN, v: VERSION });
    const url = `https://api.vk.com/method/${method}?${qs}`;

    https.get(url, (res) => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        try {
          const body = JSON.parse(raw);
          if (body.error) return reject(new Error(`[${body.error.error_code}] ${body.error.error_msg}`));
          resolve(body.response);
        } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('📥 Получаем список диалогов сообщества...');

  let conversations;
  try {
    conversations = await vkApi('messages.getConversations', { count: 100, offset: 0 });
  } catch (e) {
    console.error('❌ Ошибка messages.getConversations:', e.message);
    console.error('   Убедитесь, что токен — токен сообщества с правами messages.');
    process.exit(1);
  }

  const items = conversations.items || [];
  console.log(`✅ Найдено диалогов: ${conversations.count} (загружено: ${items.length})\n`);

  const dialogs = [];

  for (let i = 0; i < items.length; i++) {
    const conv   = items[i];
    const peerId = conv.conversation.peer.id;
    const peerType = conv.conversation.peer.type;

    // Берём только диалоги с пользователями (не беседы и не другие группы)
    if (peerType !== 'user') continue;

    console.log(`📨 [${i + 1}/${items.length}] peer_id=${peerId} — загружаем историю...`);

    try {
      await sleep(DELAY);
      const history  = await vkApi('messages.getHistory', { peer_id: peerId, count: 50 });
      const messages = (history.items || []).filter(m => m.text && m.text.trim());

      if (!messages.length) continue;

      // out=1 — исходящее (менеджер/сообщество), out=0 — входящее (клиент)
      const hasClient  = messages.some(m => m.out === 0);
      const hasManager = messages.some(m => m.out === 1);

      if (hasClient && hasManager) {
        dialogs.push(messages.sort((a, b) => a.date - b.date));
      }
    } catch (e) {
      console.warn(`   ⚠️ Пропускаем peer_id=${peerId}: ${e.message}`);
    }
  }

  console.log(`\n📊 Диалогов с обменом «клиент↔менеджер»: ${dialogs.length}`);

  if (dialogs.length === 0) {
    console.error('❌ Не нашли ни одного диалога. Проверьте права токена (messages) и наличие сообщений.');
    process.exit(1);
  }

  // ─── Формируем vk_dialogs.txt ───────────────────────────────────────────────

  let dialogsText = '';
  for (const msgs of dialogs) {
    let hasContent = false;
    for (const msg of msgs) {
      const role = msg.out === 1 ? 'Менеджер' : 'Клиент';
      const text = msg.text.replace(/\n+/g, ' ').trim();
      if (text) {
        dialogsText += `${role}: ${text}\n`;
        hasContent = true;
      }
    }
    if (hasContent) dialogsText += '---\n';
  }

  fs.writeFileSync('vk_dialogs.txt', dialogsText, 'utf8');
  console.log('✅ Сохранено в vk_dialogs.txt');

  // ─── Формируем bot_prompt.txt ────────────────────────────────────────────────

  // Берём не более 4000 символов реальных диалогов для промпта
  const dialogsSample = dialogsText.length > 4000
    ? dialogsText.slice(0, 4000) + '\n[...обрезано для краткости...]\n'
    : dialogsText;

  const promptText =
    `Ты консультант магазина РЕСТАРТ, Ярославль, ул. Кирова, 10.\n` +
    `Работаем ежедневно 10:00–20:00. Тел +7 910 976-55-33.\n` +
    `Продаём Apple и Samsung новые и б/у. Премиальный сервис Apple. Trade-in. Рассрочка.\n` +
    `Отвечай тепло и по-человечески. На приветствие — просто поздоровайся.\n` +
    `Номер телефона проси ТОЛЬКО если клиент сам хочет чтобы перезвонили.\n\n` +
    `Ниже — примеры реальных диалогов с клиентами нашего магазина.\n` +
    `Используй их стиль и типичные ответы как образец:\n\n` +
    dialogsSample;

  fs.writeFileSync('bot_prompt.txt', promptText, 'utf8');
  console.log('✅ Промпт сохранён в bot_prompt.txt');
  console.log('\n🎉 Готово! Теперь перезапусти бота — он подхватит новый промпт.');
}

main().catch(e => { console.error('❌', e.message); process.exit(1); });
