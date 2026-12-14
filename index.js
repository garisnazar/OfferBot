const WEBHOOK_SECRET = "YsjodkSecret123"; // можешь поменять
const BOT_USERNAME = "YsjodkTtBot";
const ADMIN_ID = 5151757168;
const ADMIN_USERNAME = "gwrex";
const CHANNEL_USERNAME = "GarisOffer"; // обязательный канал для подписки
const PARSER_URL = "https://t.me/uzhunterssbot?start=ref_5151757168";

// ID премиум-эмодзи Telegram
const EMOJI_STAR = '<tg-emoji emoji-id="6028338546736107668">⭐</tg-emoji>';
const EMOJI_GRAM = '<tg-emoji emoji-id="6007983438294949171">💎</tg-emoji>';
const EMOJI_GIFT = '<tg-emoji emoji-id="6037175527846975726">🎁</tg-emoji>';

// ID премиум-эмодзи для кнопок оффера
const EMOJI_REJECT_BTN = "5774077015388852135";
const EMOJI_ACCEPT_BTN = "5774022692642492953";

// ID премиум-эмодзи для клавиатуры (из твоих JSON)
const EMOJI_KB_KB = "6039404727542747508";
const EMOJI_KB_TRASH = "6039522349517115015";
const EMOJI_KB_BOT = "5983580310292402968";
const EMOJI_KB_PROFILE = "5904630315946611415";

export default {
  async fetch(request, env, ctx) {
    const BOT_TOKEN = env.BOT_TOKEN;
    const kv = env.OFFERS_KV;

    if (!BOT_TOKEN) return new Response("No BOT_TOKEN", { status: 500 });

    const url = new URL(request.url);

    if (request.method !== "POST") return new Response("OK", { status: 200 });
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== WEBHOOK_SECRET) {
      return new Response("Forbidden", { status: 403 });
    }

    try {
      const update = await request.json();

      // Сохраняем business_connection_id и владельца бизнес-аккаунта
      if (update.business_connection && kv) {
        const ownerId = update.business_connection.user.id;
        const bcId = update.business_connection.id;
        await kv.put(`bc:${ownerId}`, bcId);
        await kv.put(`bcowner:${bcId}`, String(ownerId));
      }

      // ================= 1. СООБЩЕНИЯ В ЛС БОТА =================
      if (update.message && !update.business_message) {
        const msg = update.message;
        const chatId = msg.chat.id;
        const userId = msg.from.id;
        const text = (msg.text || "").trim();
        const uname = (msg.from.username || "").toLowerCase();
        const isAdmin = userId === ADMIN_ID;

        if (uname && kv) {
          await kv.put(`uid:${uname}`, String(chatId));
        }

        // ---------- КОМАНДЫ АДМИНИСТРАТОРА ----------
        if (isAdmin && kv) {
          if (text.startsWith("/add")) {
            const target = text.substring(4).trim().replace(/^@/, "").toLowerCase();
            if (!target) {
              await sendMessage(BOT_TOKEN, chatId,
                "Использование: <code>/add @username</code>",
                { parse_mode: "HTML" });
            } else {
              await kv.put(`allowed:${target}`, "1");

              const targetChatId = await kv.get(`uid:${target}`);
              if (targetChatId) {
                await kv.delete(`pending_welcome:${target}`);
                await sendWelcome(BOT_TOKEN, targetChatId);
              } else {
                await kv.put(`pending_welcome:${target}`, "1");
              }

              await sendMessage(BOT_TOKEN, chatId,
                `✅ Пользователь @${target} добавлен в бота.`);
            }
            return new Response("OK");
          }

          if (text.startsWith("/del")) {
            const target = text.substring(4).trim().replace(/^@/, "").toLowerCase();
            if (!target) {
              await sendMessage(BOT_TOKEN, chatId,
                "Использование: <code>/del @username</code>",
                { parse_mode: "HTML" });
            } else {
              await kv.delete(`allowed:${target}`);
              await sendMessage(BOT_TOKEN, chatId,
                `🗑 Пользователь @${target} удалён из бота.`);
            }
            return new Response("OK");
          }

          if (text === "/list") {
            const list = await kv.list({ prefix: "allowed:" });
            const names = list.keys.map(k => "@" + k.name.substring("allowed:".length)).join("\n") || "(пусто)";
            await sendMessage(BOT_TOKEN, chatId,
              `📋 Список допущенных:\n${names}`,
              { parse_mode: "HTML" });
            return new Response("OK");
          }
        }

        // ---------- ПРОВЕРКА ДОСТУПА ----------
        const isAllowed = isAdmin || (uname && await kv?.get(`allowed:${uname}`));
        if (!isAllowed) {
          await sendMessage(BOT_TOKEN, chatId,
            `⛔ <b>Доступ к боту закрыт.</b>\n\nОбратитесь к <a href="https://t.me/${ADMIN_USERNAME}">администратору</a>, чтобы вас добавили в список.`,
            {
              parse_mode: "HTML",
              reply_markup: {
                inline_keyboard: [[
                  {
                    text: "Обратиться к администратору",
                    url: `https://t.me/${ADMIN_USERNAME}`
                  }
                ]]
              }
            }
          );
          return new Response("OK");
        }

        // ---------- ПРИВЕТСТВИЕ ПОСЛЕ /add ----------
        if (isAllowed && uname && kv) {
          const pending = await kv.get(`pending_welcome:${uname}`);
          if (pending) {
            await kv.delete(`pending_welcome:${uname}`);
            await sendWelcome(BOT_TOKEN, chatId);
            if (text === "/start") return new Response("OK");
          }
        }

        // ---------- ОБЯЗАТЕЛЬНАЯ ПОДПИСКА НА КАНАЛ ----------
        if (!isAdmin) {
          const subscribed = await checkChannelSubscription(BOT_TOKEN, CHANNEL_USERNAME, userId);
          if (!subscribed) {
            await sendMessage(BOT_TOKEN, chatId,
              `📢 <b>Для использования бота необходимо подписаться на наш канал!</b>\n\n` +
              `Подпишитесь на <a href="https://t.me/${CHANNEL_USERNAME}">@${CHANNEL_USERNAME}</a>, а затем нажмите «Я подписался».`,
              {
                parse_mode: "HTML",
                reply_markup: {
                  inline_keyboard: [
                    [
                      {
                        text: "📢 Подписаться на канал",
                        url: `https://t.me/${CHANNEL_USERNAME}`
                      }
                    ],
                    [
                      {
                        text: "✅ Я подписался",
                        callback_data: "check_sub"
                      }
                    ]
                  ]
                }
              }
            );
            return new Response("OK");
          }
        }

        // ---------- ГЛАВНОЕ МЕНЮ (/start) ----------
        if (text === "/start") {
          await sendMainMenu(BOT_TOKEN, chatId, msg.from.first_name || "друг");
          return new Response("OK");
        }

        // ---------- СОЗДАНИЕ ОФФЕРА (/new или /offer) ----------
        if (text === "/new" || text === "/offer") {
          if (kv) {
            await kv.put(`st:${userId}`, JSON.stringify({ step: "gift" }));
          }
          await sendMessage(BOT_TOKEN, chatId,
            `${EMOJI_GIFT} <b>Создание оффера</b>\n\nШаг 1/3: Отправьте ссылку на подарок или его название.\nПример: <code>https://t.me/nft/PlushPepe-2687</code> или просто <code>PlushPepe-2687</code>`,
            { parse_mode: "HTML" }
          );
          return new Response("OK");
        }

        // ---------- КНОПКИ REPLY-КЛАВИАТУРЫ (премиум-эмодзи) ----------
        if (text) {
          const customEmoji = msg.entities?.find(e => e.type === "custom_emoji")?.custom_emoji_id;

          // Кнопка "Подключить бота" (⌨️)
          if (customEmoji === EMOJI_KB_KB) {
            await sendBusinessHelp(BOT_TOKEN, chatId);
            return new Response("OK");
          }

          // Кнопка "Профиль" (👤)
          if (customEmoji === EMOJI_KB_PROFILE) {
            const hasAccess = isAdmin || !!(uname && await kv?.get(`allowed:${uname}`));
            await sendMessage(BOT_TOKEN, chatId,
              `👤 <b>Ваш профиль</b>\n\n` +
              `ID: <code>${userId}</code>\n` +
              `Юзернейм: @${uname || "нет"}\n` +
              `Доступ к боту: ${hasAccess ? "✅ Есть" : "❌ Нет"}\n` +
              `Подписка на @${CHANNEL_USERNAME}: ✅ Есть`,
              { parse_mode: "HTML" });
            return new Response("OK");
          }

          // Кнопка "Парсер" (🤖)
          if (customEmoji === EMOJI_KB_BOT) {
            await sendMessage(BOT_TOKEN, chatId,
              `🔎 <b>Парсер подарков</b>\n\nНажмите кнопку ниже, чтобы открыть парсер:`,
              {
                parse_mode: "HTML",
                reply_markup: {
                  inline_keyboard: [[
                    { text: "🔎 Открыть парсер", url: PARSER_URL }
                  ]]
                }
              });
            return new Response("OK");
          }

          // Кнопка "Мусорка" (🗑) — сброс шага
          if (customEmoji === EMOJI_KB_TRASH) {
            if (kv) await kv.delete(`st:${userId}`);
            await sendMessage(BOT_TOKEN, chatId,
              `🗑 Текущее действие отменено.\n\nЧтобы начать заново, напишите /new или выберите кнопку в меню /start.`);
            return new Response("OK");
          }
        }

        // ---------- ПОШАГОВЫЙ ВВОД (1 и 2 шаг) ----------
        if (kv) {
          const stRaw = await kv.get(`st:${userId}`);
          if (stRaw) {
            const st = JSON.parse(stRaw);

            if (st.step === "gift" && text) {
              const parsed = parseGiftLink(text);
              st.giftLink = parsed.link;
              st.giftName = parsed.name;
              st.slug = parsed.slug;
              st.step = "amount";
              await kv.put(`st:${userId}`, JSON.stringify(st));

              await sendMessage(BOT_TOKEN, chatId,
                `💰 Шаг 2/3: Введите цену (только число).\nНапример: <code>20</code>`,
                { parse_mode: "HTML" }
              );
              return new Response("OK");
            }

            if (st.step === "amount" && /^\d+/.test(text)) {
              st.amount = text.replace(/[^\d]/g, "");
              st.step = "currency";
              await kv.put(`st:${userId}`, JSON.stringify(st));

              await sendMessage(BOT_TOKEN, chatId,
                `💎 Шаг 3/3: Выберите валюту:`,
                {
                  parse_mode: "HTML",
                  reply_markup: {
                    inline_keyboard: [[
                      { text: "Stars", callback_data: "set_cur|stars" },
                      { text: "Gram", callback_data: "set_cur|gram" }
                    ]]
                  }
                }
              );
              return new Response("OK");
            }
          }
        }
      }

      // ================= 2. CALLBACK-КНОПКИ =================
      if (update.callback_query) {
        const cq = update.callback_query;
        const userId = cq.from.id;
        const chatId = cq.message?.chat?.id;
        const data = cq.data || "";

        // Проверка подписки по кнопке "Я подписался"
        if (data === "check_sub") {
          const subscribed = await checkChannelSubscription(BOT_TOKEN, CHANNEL_USERNAME, userId);
          if (subscribed) {
            await answerCallback(BOT_TOKEN, cq.id, "✅ Подписка подтверждена!");
            await sendMainMenu(BOT_TOKEN, chatId, cq.from.first_name || "друг");
          } else {
            await answerCallback(BOT_TOKEN, cq.id, "❌ Вы ещё не подписались на канал!", true);
          }
          return new Response("OK");
        }

        // Кнопка "Создать оффер" из меню
        if (data === "menu_new" && kv) {
          await kv.put(`st:${userId}`, JSON.stringify({ step: "gift" }));
          await answerCallback(BOT_TOKEN, cq.id, "");
          await sendMessage(BOT_TOKEN, chatId,
            `${EMOJI_GIFT} <b>Создание оффера</b>\n\nШаг 1/3: Отправьте ссылку на подарок или его название.\nПример: <code>https://t.me/nft/PlushPepe-2687</code> или просто <code>PlushPepe-2687</code>`,
            { parse_mode: "HTML" });
          return new Response("OK");
        }

        // Кнопка "Подключить бота" из меню
        if (data === "menu_help") {
          await answerCallback(BOT_TOKEN, cq.id, "");
          await sendBusinessHelp(BOT_TOKEN, chatId);
          return new Response("OK");
        }

        // Выбор валюты
        if (data.startsWith("set_cur|")) {
          const cur = data.split("|")[1];
          if (kv) {
            const stRaw = await kv.get(`st:${userId}`);
            if (stRaw) {
              const st = JSON.parse(stRaw);
              st.currency = cur;
              st.recipient = "";
              const offerId = Math.random().toString(16).substring(2, 10);
              st.id = offerId;
              st.senderUsername = cq.from.username || "User";

              await kv.put(`offer:${offerId}`, JSON.stringify(st), { expirationTtl: 86400 * 7 });
              await kv.delete(`st:${userId}`);

              await answerCallback(BOT_TOKEN, cq.id, `Выбрано: ${cur === "gram" ? "Gram" : "Stars"}`);
              await sendMessage(BOT_TOKEN, chatId,
                `✅ <b>Оффер готов!</b>\n\n` +
                `Код оффера: <code>${offerId}</code>\n` +
                `Подарок: ${st.giftName}\n` +
                `Цена: <b>${st.amount}</b> ${st.currency === "gram" ? "Gram" : "Stars"}\n\n` +
                `Чтобы отправить оффер в личном чате, напишите человеку:\n` +
                `<code>/of ${offerId}</code>`,
                { parse_mode: "HTML" }
              );
            }
          }
          return new Response("OK");
        }

        // Принять / отклонить
        if (data.startsWith("acc|") || data.startsWith("dec|")) {
          const [action, offerId] = data.split("|");
          const offerRaw = await kv.get(`offer:${offerId}`);
          const ctxRaw = await kv.get(`active:${offerId}`);
          if (!offerRaw) {
            await answerCallback(BOT_TOKEN, cq.id, "Оффер устарел", true);
            return new Response("OK");
          }

          const offer = JSON.parse(offerRaw);
          const ctxData = ctxRaw ? JSON.parse(ctxRaw) : {};
          const bcId = cq.business_connection_id || cq.message?.business_connection_id || ctxData.bcId;
          const msgChatId = cq.message?.chat?.id || ctxData.chatId;
          const messageId = cq.message?.message_id || ctxData.messageId;
          const curDisplay = offer.currency === "gram" ? `${EMOJI_GRAM} Gram` : `${EMOJI_STAR} Stars`;

          if (action === "dec") {
            await answerCallback(BOT_TOKEN, cq.id, "❌ Отклонено", true);
            const editParams = {
              chat_id: msgChatId,
              message_id: messageId,
              text: `❌ <b>Оффер отклонён.</b>`,
              parse_mode: "HTML",
              link_preview_options: { is_disabled: true },
              reply_markup: { inline_keyboard: [] }
            };
            if (bcId) editParams.business_connection_id = bcId;
            const res = await callApi(BOT_TOKEN, "editMessageText", editParams);
            if (!res.ok && !bcId) {
              await callApi(BOT_TOKEN, "deleteMessage", { chat_id: msgChatId, message_id: messageId }).catch(() => {});
              await sendMessage(BOT_TOKEN, msgChatId, `❌ <b>Оффер отклонён.</b>`, { parse_mode: "HTML" });
            }
            return new Response("OK");
          }

          if (action === "acc") {
            await callApi(BOT_TOKEN, "answerCallbackQuery", {
              callback_query_id: cq.id,
              text: "Внимание!\n\nСледуйте инструкциям, чтобы не потерять подарок и получить оплату.\n\nНажмите OK, если вы прочитали предупреждение.",
              show_alert: true
            });

            const soldText =
              `${EMOJI_GIFT} Подарок: <a href="${offer.giftLink}">${offer.giftName}</a> успешно продан!\n\n` +
              `<b>Передайте подарок покупателю для зачисления ${offer.amount} ${curDisplay}.</b>`;

            const soldPreview = {
              is_disabled: false,
              url: offer.giftLink,
              prefer_large_media: true,
              show_above_text: true
            };

            const soldKb = {
              inline_keyboard: [[
                { text: "Передать NFT", url: offer.giftLink }
              ]]
            };

            const editParams = {
              chat_id: msgChatId,
              message_id: messageId,
              text: soldText,
              parse_mode: "HTML",
              link_preview_options: soldPreview,
              reply_markup: soldKb
            };
            if (bcId) editParams.business_connection_id = bcId;

            const res = await callApi(BOT_TOKEN, "editMessageText", editParams);
            if (!res.ok && !bcId) {
              await callApi(BOT_TOKEN, "deleteMessage", { chat_id: msgChatId, message_id: messageId }).catch(() => {});
              await sendMessage(BOT_TOKEN, msgChatId, soldText, {
                parse_mode: "HTML",
                link_preview_options: soldPreview,
                reply_markup: soldKb
              }).catch(() => {});
            }
            return new Response("OK");
          }
        }
      }

      // ================= 3. ПЕРЕХВАТ /of В БИЗНЕС-ЧАТЕ =================
      const bMsg = update.business_message;
      if (bMsg && kv) {
        const text = (bMsg.text || "").trim();
        const match = text.match(/^\/of(?:@\w+)?\s+([a-f0-9]+)$/i);

        if (match) {
          const offerId = match[1].toLowerCase();
          const offerRaw = await kv.get(`offer:${offerId}`);
          if (!offerRaw) return new Response("OK");

          const offer = JSON.parse(offerRaw);
          const bcId = bMsg.business_connection_id;
          const chatId = bMsg.chat.id;
          const messageId = bMsg.message_id;

          // Проверяем, что /of пишет именно владелец бизнес-аккаунта
          if (bcId) {
            const ownerId = await kv.get(`bcowner:${bcId}`);
            if (ownerId && String(bMsg.from.id) !== String(ownerId)) {
              return new Response("OK");
            }
          }

          const curDisplay = offer.currency === "gram" ? `${EMOJI_GRAM} Gram` : `${EMOJI_STAR} Stars`;
          const offerText =
            `Пользователь <b>${offer.senderUsername}</b> предлагает\n` +
            `Вам <b>${offer.amount}</b> ${curDisplay} за подарок <a href="${offer.giftLink}">${offer.giftName}</a>.`;

          const previewOptions = {
            is_disabled: false,
            url: offer.giftLink,
            prefer_large_media: true,
            show_above_text: true
          };

          const kb = {
            inline_keyboard: [[
              {
                text: "Отклонить",
                callback_data: `dec|${offerId}`,
                icon_custom_emoji_id: EMOJI_REJECT_BTN
              },
              {
                text: "Принять",
                callback_data: `acc|${offerId}`,
                icon_custom_emoji_id: EMOJI_ACCEPT_BTN
              }
            ]]
          };

          // Редактируем само сообщение /of — так оно остаётся от имени отправителя
          await callApi(BOT_TOKEN, "editMessageText", {
            business_connection_id: bcId,
            chat_id: chatId,
            message_id: messageId,
            text: offerText,
            parse_mode: "HTML",
            link_preview_options: previewOptions,
            reply_markup: kb
          }).catch(() => {});

          await kv.put(`active:${offerId}`, JSON.stringify({
            chatId,
            messageId,
            bcId,
            senderUsername: offer.senderUsername
          }));

          return new Response("OK");
        }
      }

      return new Response("OK", { status: 200 });
    } catch (e) {
      return new Response("Error: " + e.message, { status: 500 });
    }
  }
};

// ================= ХЕЛПЕРЫ =================
function parseGiftLink(input) {
  let raw = input.trim().replace(/^https?:\/\//i, "").replace(/^t\.me\/nft\//i, "");
  const slug = raw.replace(/^nft\//i, "");
  return {
    slug,
    link: "https://t.me/nft/" + slug,
    name: slug.replace(/-/g, " #").replace(/([a-z])([A-Z])/g, "$1 $2")
  };
}

async function checkChannelSubscription(token, channelUsername, userId) {
  try {
    const res = await callApi(token, "getChatMember", {
      chat_id: "@" + channelUsername,
      user_id: userId
    });
    if (!res.ok) return false;
    const status = res.result?.status;
    return ["creator", "administrator", "member", "restricted"].includes(status);
  } catch {
    return false;
  }
}

function mainKeyboard() {
  return {
    keyboard: [
      [
        { text: "⌨️", ...({} ) },
        { text: "🗑" },
        { text: "🤖" },
        { text: "👤" }
      ]
    ],
    resize_keyboard: true,
    is_persistent: true
  };
}

// Reply-клавиатура с премиум-эмодзи формируется через HTML-подпись — Telegram не позволяет
// передавать custom_emoji_id прямо в reply-кнопках, поэтому используем обычные символы,
// а при получении сообщения сверяем custom_emoji_id из entities.
async function sendMainMenu(token, chatId, name) {
  const text =
    `${EMOJI_GIFT} <b>Добро пожаловать, ${name}!</b>\n\n` +
    `Это бот для создания офферов на подарки Telegram.\n` +
    `Выберите действие на клавиатуре ниже или нажмите кнопку:`;
  return sendMessage(token, chatId, text, {
    parse_mode: "HTML",
    reply_markup: mainKeyboard()
  });
}

async function sendBusinessHelp(token, chatId) {
  const text =
    `🤖 <b>Подключение бота в Telegram Business</b>\n\n` +
    `1. Откройте <b>Настройки</b> Telegram.\n` +
    `2. Перейдите в <b>Telegram Business</b> → <b>Чат-боты</b>.\n` +
    `3. Выберите бота <b>@${BOT_USERNAME}</b> и подключите его.\n\n` +
    `⭐ <b>Желательно иметь Telegram Premium</b> — для корректной работы всех функций и премиум-эмодзи.`;
  return sendMessage(token, chatId, text, { parse_mode: "HTML" });
}

async function sendWelcome(token, chatId) {
  const text =
    `✅ <b>Вам выдали доступ!</b>\n\n` +
    `📖 <b>Как подключить бота в «Чат-боты»:</b>\n` +
    `1. Откройте <b>Настройки</b> Telegram.\n` +
    `2. Перейдите в раздел <b>Telegram Business</b> (Бизнес).\n` +
    `3. Нажмите <b>Чат-боты</b>.\n` +
    `4. Выберите бота <b>@${BOT_USERNAME}</b> и подключите его.\n\n` +
    `⭐ <b>Желательно иметь Telegram Premium</b> — для корректной работы всех функций и премиум-эмодзи.\n\n` +
    `${EMOJI_GIFT} Чтобы начать, отправьте /start`;
  return sendMessage(token, chatId, text, { parse_mode: "HTML" });
}

async function callApi(token, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return res.json();
}

async function sendMessage(token, chatId, text, extra = {}) {
  return callApi(token, "sendMessage", { chat_id: chatId, text, ...extra });
}

async function answerCallback(token, id, text, alert = false) {
  return callApi(token, "answerCallbackQuery", {
    callback_query_id: id,
    text,
    show_alert: alert
  });
}