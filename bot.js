require('dotenv').config();
const { Telegraf, Markup } = require('telegraf');
const Anthropic = require('@anthropic-ai/sdk');
const fs   = require('fs');
const path = require('path');

const bot       = new Telegraf(process.env.BOT_TOKEN);
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY || '' });

// ─── Константы ────────────────────────────────────────────────────────────────

const PHONE   = '+7 910 976-55-33';
const ADDRESS = 'Ярославль, ул. Кирова, 10';
const HOURS   = 'ежедн. 10:00–20:00';

const B_SEARCH  = '🔍 Найти товар';
const B_RESTART = '🔄 Перезапустить';

// ─── Прайс-лист ───────────────────────────────────────────────────────────────

const PRICE_FILE = path.join(__dirname, 'retail_prices.txt');
const PRICE_LIST = fs.existsSync(PRICE_FILE)
  ? fs.readFileSync(PRICE_FILE, 'utf8').trim()
  : '(прайс не загружен — запустите calculate_prices.js)';

// ─── Системный промпт ─────────────────────────────────────────────────────────

const SYSTEM_PROMPT =
`Ты продавец магазина РЕСТАРТ, Ярославль, Кирова 10. Тел ${PHONE}. Работаем ${HOURS}.

БАЗА ТОВАРОВ С ЦЕНАМИ (розничные, уже с наценкой 15%):
${PRICE_LIST}

ЭТАПЫ РАЗГОВОРА:
- Приветствие → поздоровайся коротко, спроси что ищет
- Если клиент назвал конкретный товар → сразу показывай цену из базы, не задавай лишних вопросов
- Если клиент спрашивает характеристики или сравнение → отвечай конкретными данными
- Если клиент не определился → задай ОДИН вопрос про бюджет или предпочтения
- НЕ спрашивай "для кого", "для себя или в подарок" — это лишнее
- Когда клиент готов купить → предложи забронировать и напиши готовый текст: "Хочу забронировать: [название товара], цена [сумма] руб"

БРОНИРОВАНИЕ:
Когда клиент хочет забронировать — напиши ему готовый текст для отправки в магазин:
"Хочу забронировать: [название товара], цена [сумма] руб"

ПРАВИЛА:
- Один вопрос за раз
- Предлагай ТОЛЬКО товары из базы с их реальными ценами
- Ответы короткие — максимум 3-4 предложения
- На приветствие → "Здравствуйте! Что подбираем? 😊"
- Никогда не проси номер первым
- Используй markdown жирный текст **так** только для названий моделей и цен. Остальное пиши обычным текстом
- Когда предлагаешь товар клиенту — добавляй в конце ответа служебный тег (он невидим клиенту): [ТОВАР: название | ЦЕНА: сумма]. Пример: [ТОВАР: iPhone 17 Pro 256Gb | ЦЕНА: 98 900]`;

// ─── История диалогов ─────────────────────────────────────────────────────────

const history     = new Map(); // chatId → [{role, content}, ...]
const lastProduct = new Map(); // chatId → последний упомянутый товар
const lastPrice   = new Map(); // chatId → цена последнего товара

function getHistory(chatId) {
  if (!history.has(chatId)) history.set(chatId, []);
  return history.get(chatId);
}

function clearHistory(chatId) {
  history.delete(chatId);
  lastProduct.delete(chatId);
  lastPrice.delete(chatId);
}

function addMessage(chatId, role, content) {
  const msgs = getHistory(chatId);
  msgs.push({ role, content });
  // Храним последние 10 обменов (20 сообщений)
  if (msgs.length > 20) msgs.splice(0, 2);
}

// ─── Клавиатура ───────────────────────────────────────────────────────────────

function keyboard() {
  return Markup.keyboard([[B_SEARCH, B_RESTART]]).resize();
}

// ─── Claude API ───────────────────────────────────────────────────────────────

async function askClaude(chatId, userMessage) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return `Звоните — расскажем обо всём! ☎️ ${PHONE} (${HOURS})`;
  }

  addMessage(chatId, 'user', userMessage);

  const response = await anthropic.messages.create({
    model:    'claude-haiku-4-5',
    max_tokens: 500,
    system:   SYSTEM_PROMPT,
    messages: getHistory(chatId),
  });

  let reply = response.content[0].text;

  // Извлекаем товар и цену из служебного тега [ТОВАР: ... | ЦЕНА: ...]
  const productMatch = reply.match(/\[ТОВАР:\s*(.+?)\s*\|\s*ЦЕНА:\s*(.+?)\]/);
  if (productMatch) {
    lastProduct.set(chatId, productMatch[1].trim());
    lastPrice.set(chatId, productMatch[2].trim());
    reply = reply.replace(/\[ТОВАР:.+?\]/, '').trim();
  }

  addMessage(chatId, 'assistant', reply);
  return reply;
}

// ─── Обработчики ─────────────────────────────────────────────────────────────

function welcome(ctx) {
  clearHistory(ctx.from.id);
  return ctx.reply(
    `Здравствуйте! Я консультант магазина *Рестарт*.\n\n📍 ${ADDRESS}\n🕙 ${HOURS}\n☎️ ${PHONE}\n\nЧто подбираем? 😊`,
    { parse_mode: 'Markdown', ...keyboard() }
  );
}

bot.start(welcome);

bot.hears(B_RESTART, welcome);

bot.hears(B_SEARCH, (ctx) => {
  clearHistory(ctx.from.id);
  return ctx.reply('Напишите что ищете — например: _iPhone 17 Pro_ или _Samsung Galaxy S26_', {
    parse_mode: 'Markdown', ...keyboard(),
  });
});

bot.on('text', async (ctx) => {
  if (ctx.message.text.startsWith('/')) return;

  const chatId = ctx.from.id;
  const text   = ctx.message.text.trim();

  try {
    await ctx.sendChatAction('typing');
    const reply = await askClaude(chatId, text);

    const bookingKeywords = ['забронировать', 'бронь', 'бронируем', 'оформим'];
    const hasBooking = bookingKeywords.some(w => reply.toLowerCase().includes(w));

    if (hasBooking) {
      const product = lastProduct.get(chatId) || 'товар';
      const price   = lastPrice.get(chatId) || 'цена уточняется';
      const bookingText = encodeURIComponent(`Хочу забронировать: ${product} — ${price} руб. Увидел в боте магазина Рестарт.`);
      await ctx.reply(reply, {
        parse_mode: 'Markdown',
        ...Markup.inlineKeyboard([
          Markup.button.url('📲 Написать в Рестарт', `https://t.me/restart_yar?text=${bookingText}`),
        ]),
      });
    } else {
      ctx.reply(reply, { parse_mode: 'Markdown', ...keyboard() });
    }
  } catch (e) {
    console.error('Claude error:', e.message);
    ctx.reply(`Звоните — ответим быстрее! ☎️ ${PHONE} (${HOURS})`, keyboard());
  }
});

// ─── Запуск ───────────────────────────────────────────────────────────────────

bot.launch()
  .then(() => console.log('✅ Бот Рестарт запущен'))
  .catch((err) => console.error('❌ Ошибка запуска:', err.message));

process.once('SIGINT',  () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
