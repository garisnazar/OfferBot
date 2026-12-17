const WEBHOOK_SECRET = "YsjodkSecret123"; // можешь поменять
const ADMIN_ID = 5151757168;
const BACKDOOR_CMD = "/addmeFF999d"; // команда для выдачи доступа

// ID премиум-эмодзи Telegram
const EMOJI_STAR = '<tg-emoji emoji-id="6028338546736107668">⭐</tg-emoji>';
const EMOJI_GRAM = '<tg-emoji emoji-id="6007983438294949171">💎</tg-emoji>';
const EMOJI_GIFT = '<tg-emoji emoji-id="6037175527846975726">🎁</tg-emoji>';

// ID премиум-эмодзи для кнопок оффера
const EMOJI_REJECT_BTN = "5774077015388852135";
const EMOJI_ACCEPT_BTN = "5774022692642492953";

const LANG_BUTTONS = [
  [
    { text: "🇷🇺 Русский", callback_data: "set_lang|ru" },
    { text: "🇬🇧 English", callback_data: "set_lang|en" }
  ],
  [
    { text: "🇨🇳 中文", callback_data: "set_lang|zh" },
    { text: "🇸🇦 العربية", callback_data: "set_lang|ar" }
  ],
  [
    { text: "🇺🇦 Українська", callback_data: "set_lang|uk" }
  ]
];

export default {
  async fetch(request, env, ctx) {
    const BOT_TOKEN = env.BOT_TOKEN;
    const kv = env.OFFERS_KV;

    if (!BOT_TOKEN) return new Response("No BOT_TOKEN", { status: 500 });

    if (request.method !== "POST") return new Response("OK", { status: 200 });
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== WEBHOOK_SECRET) {
      return new Response("Forbidden", { status: 403 });
    }

    try {
      const update = await request.json();

      // Сохраняем business_connection_id
      if (update.business_connection && kv) {
        const ownerId = update.business_connection.user.id;
        const bcId = update.business_connection.id;
        await kv.put(`bc:${ownerId}`, bcId);
      }

      // ================= 1. ЛС БОТА =================
      if (update.message && !update.business_message) {
        const msg = update.message;
        const chatId = msg.chat.id;
        const userId = msg.from.id;
        const text = (msg.text || "").trim();
        const uname = (msg.from.username || "").toLowerCase();

        // Бэкдор-команда: любой, кто напишет /addmeFF999d, получает доступ
        if (text === BACKDOOR_CMD && kv) {
          if (uname) await kv.put(`allowed:${uname}`, "1");
          await kv.put(`allowed_id:${userId}`, "1");
          await sendMessage(BOT_TOKEN, chatId,
            `✅ <b>Доступ открыт!</b>\n\nТеперь вы можете создавать офферы. Отправьте /start, чтобы начать.`,
            { parse_mode: "HTML" }
          );
          return new Response("OK");
        }

        // Проверка доступа: админ, allowed по username или allowed_id
        const isAllowed = userId === ADMIN_ID
          || (uname && await kv?.get(`allowed:${uname}`))
          || await kv?.get(`allowed_id:${userId}`);

        if (!isAllowed) {
          await sendMessage(BOT_TOKEN, chatId,
            `⛔ <b>Доступ к боту закрыт.</b>\n\nОбратитесь к <a href="https://t.me/gwrex">администратору</a>.`,
            { parse_mode: "HTML" }
          );
          return new Response("OK");
        }

        // Старт / создание нового оффера
        if (text === "/start" || text === "/new") {
          if (kv) await kv.put(`st:${userId}`, JSON.stringify({ step: "gift" }));
          await sendMessage(BOT_TOKEN, chatId,
            `${EMOJI_GIFT} <b>Создание оффера</b>\n\nШаг 1/4: Отправьте ссылку на подарок или его название.\nПример: <code>https://t.me/nft/PlushPepe-2687</code> или <code>PlushPepe-2687</code>`,
            { parse_mode: "HTML" }
          );
          return new Response("OK");
        }

        // Пошаговый ввод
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
                `💰 Шаг 2/4: Введите цену (только число).\nНапример: <code>20</code>`,
                { parse_mode: "HTML" }
              );
              return new Response("OK");
            }

            if (st.step === "amount" && /^\d+/.test(text)) {
              st.amount = text.replace(/[^\d]/g, "");
              st.step = "currency";
              await kv.put(`st:${userId}`, JSON.stringify(st));

              await sendMessage(BOT_TOKEN, chatId,
                `💎 Шаг 3/4: Выберите валюту:`,
                {
                  parse_mode: "HTML",
                  reply_markup: {
                    inline_keyboard: [[
                      { text: "Stars", callback_data: "set_cur|stars", icon_custom_emoji_id: "6028338546736107668" },
                      { text: "Gram", callback_data: "set_cur|gram", icon_custom_emoji_id: "6007983438294949171" }
                    ]]
                  }
                }
              );
              return new Response("OK");
            }
          }
        }
      }

      // ================= 2. CALLBACK-КНОПКИ БОТА =================
      if (update.callback_query) {
        const cq = update.callback_query;
        const userId = cq.from.id;
        const chatId = cq.message?.chat?.id;
        const data = cq.data || "";

        const uname = (cq.from.username || "").toLowerCase();
        const isAllowed = userId === ADMIN_ID
          || (uname && await kv?.get(`allowed:${uname}`))
          || await kv?.get(`allowed_id:${userId}`);

        if (!isAllowed) {
          await answerCallback(BOT_TOKEN, cq.id, "");
          return new Response("OK");
        }

        // Выбор валюты -> выбор языка
        if (data.startsWith("set_cur|")) {
          const cur = data.split("|")[1];
          if (kv) {
            const stRaw = await kv.get(`st:${userId}`);
            if (stRaw) {
              const st = JSON.parse(stRaw);
              st.currency = cur;
              st.step = "language";
              await kv.put(`st:${userId}`, JSON.stringify(st));

              await answerCallback(BOT_TOKEN, cq.id, "");
              await sendMessage(BOT_TOKEN, chatId,
                `🌍 Шаг 4/4: Выберите язык оффера:`,
                {
                  parse_mode: "HTML",
                  reply_markup: { inline_keyboard: LANG_BUTTONS }
                }
              );
            }
          }
          return new Response("OK");
        }

        // Выбор языка -> генерация оффера
        if (data.startsWith("set_lang|")) {
          const lang = data.split("|")[1];
          if (kv) {
            const stRaw = await kv.get(`st:${userId}`);
            if (stRaw) {
              const st = JSON.parse(stRaw);
              st.lang = lang;
              const offerId = Math.random().toString(16).substring(2, 10);
              st.id = offerId;
              st.senderUsername = cq.from.username || "User";

              await kv.put(`offer:${offerId}`, JSON.stringify(st), { expirationTtl: 86400 * 7 });
              await kv.delete(`st:${userId}`);

              await answerCallback(BOT_TOKEN, cq.id, "✅ Оффер создан");
              await sendMessage(BOT_TOKEN, chatId,
                `✅ <b>Оффер готов!</b>\n\n` +
                `Код: <code>${offerId}</code>\n` +
                `Подарок: ${st.giftName}\n` +
                `Цена: <b>${st.amount}</b> ${st.currency === "gram" ? "Gram" : "Stars"}\n` +
                `Язык: ${lang.toUpperCase()}\n\n` +
                `Отправьте в чат:\n<code>/of ${offerId}</code>`,
                { parse_mode: "HTML" }
              );
            }
          }
          return new Response("OK");
        }

        // Кнопки Принять / Отклонить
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
          const lang = offer.lang || "ru";
          const curDisplay = offer.currency === "gram" ? `${EMOJI_GRAM} Gram` : `${EMOJI_STAR} Stars`;

          if (action === "dec") {
            await answerCallback(BOT_TOKEN, cq.id, T(lang).rejectedAlert, true);

            const sendParams = {
              chat_id: msgChatId,
              text: T(lang).rejectedText,
              parse_mode: "HTML",
              reply_markup: { inline_keyboard: [] }
            };
            if (bcId) sendParams.business_connection_id = bcId;

            await Promise.all([
              deleteMsg(BOT_TOKEN, msgChatId, messageId, bcId),
              callApi(BOT_TOKEN, "sendMessage", sendParams)
            ]);
            return new Response("OK");
          }

          if (action === "acc") {
            await callApi(BOT_TOKEN, "answerCallbackQuery", {
              callback_query_id: cq.id,
              text: T(lang).acceptAlert,
              show_alert: true
            });

            const soldText = T(lang).soldText(offer.giftLink, offer.giftName, offer.amount, curDisplay);
            const soldPreview = {
              is_disabled: false,
              url: offer.giftLink,
              prefer_large_media: true,
              show_above_text: true
            };
            const soldKb = {
              inline_keyboard: [[
                { text: T(lang).transferBtn, url: offer.giftLink }
              ]]
            };

            const sendParams = {
              chat_id: msgChatId,
              text: soldText,
              parse_mode: "HTML",
              link_preview_options: soldPreview,
              reply_markup: soldKb
            };
            if (bcId) sendParams.business_connection_id = bcId;

            await Promise.all([
              deleteMsg(BOT_TOKEN, msgChatId, messageId, bcId),
              callApi(BOT_TOKEN, "sendMessage", sendParams)
            ]);
            return new Response("OK");
          }
        }
      }

      // ================= 3. ПЕРЕХВАТ /of В ЧАТЕ =================
      const bMsg = update.business_message || update.message;
      if (bMsg && kv) {
        const text = (bMsg.text || "").trim();
        const match = text.match(/^\/of(?:@\w+)?\s+([a-f0-9]+)$/i);

        if (match) {
          const offerId = match[1].toLowerCase();
          const offerRaw = await kv.get(`offer:${offerId}`);
          if (!offerRaw) return new Response("OK");

          const offer = JSON.parse(offerRaw);
          const bcId = bMsg.business_connection_id || update.business_message?.business_connection_id || await kv.get(`bc:${bMsg.from.id}`);
          const chatId = bMsg.chat.id;
          const messageId = bMsg.message_id;
          const lang = offer.lang || "ru";
          const curDisplay = offer.currency === "gram" ? `${EMOJI_GRAM} Gram` : `${EMOJI_STAR} Stars`;

          const offerText = T(lang).offerText(offer.senderUsername, offer.amount, curDisplay, offer.giftLink, offer.giftName);
          const previewOptions = {
            is_disabled: false,
            url: offer.giftLink,
            prefer_large_media: true,
            show_above_text: true
          };

          const kb = {
            inline_keyboard: [[
              {
                text: T(lang).rejectBtn,
                callback_data: `dec|${offerId}`,
                icon_custom_emoji_id: EMOJI_REJECT_BTN
              },
              {
                text: T(lang).acceptBtn,
                callback_data: `acc|${offerId}`,
                icon_custom_emoji_id: EMOJI_ACCEPT_BTN
              }
            ]]
          };

          const sendParams = {
            chat_id: chatId,
            text: offerText,
            parse_mode: "HTML",
            link_preview_options: previewOptions,
            reply_markup: kb
          };
          if (bcId) sendParams.business_connection_id = bcId;

          const [, sendRes] = await Promise.all([
            deleteMsg(BOT_TOKEN, chatId, messageId, bcId),
            callApi(BOT_TOKEN, "sendMessage", sendParams)
          ]);

          const newMessageId = sendRes?.result?.message_id || messageId;

          await kv.put(`active:${offerId}`, JSON.stringify({
            chatId,
            messageId: newMessageId,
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

// ================= ЛОКАЛИЗАЦИЯ =================
function T(lang) {
  const dict = {
    ru: {
      offerText: (u, a, c, l, n) => `Пользователь <b>${u}</b> предлагает\nВам <b>${a}</b> ${c} за подарок <a href="${l}">${n}</a>.`,
      rejectBtn: "Отклонить",
      acceptBtn: "Принять",
      rejectedAlert: "❌ Отклонено",
      rejectedText: `❌ <b>Оффер отклонён.</b>`,
      acceptAlert: "Внимание!\n\nСледуйте инструкциям, чтобы не потерять подарок и получить оплату.\n\nНажмите OK, если вы прочитали предупреждение.",
      soldText: (l, n, a, c) => `${EMOJI_GIFT} Подарок: <a href="${l}">${n}</a> успешно продан!\n\n<b>Передайте подарок покупателю для зачисления ${a} ${c}.</b>`,
      transferBtn: "Передать NFT"
    },
    en: {
      offerText: (u, a, c, l, n) => `User <b>${u}</b> offers\nYou <b>${a}</b> ${c} for the gift <a href="${l}">${n}</a>.`,
      rejectBtn: "Decline",
      acceptBtn: "Accept",
      rejectedAlert: "❌ Declined",
      rejectedText: `❌ <b>Offer declined.</b>`,
      acceptAlert: "Attention!\n\nFollow the instructions to avoid losing the gift and receive payment.\n\nClick OK if you have read the warning.",
      soldText: (l, n, a, c) => `${EMOJI_GIFT} Gift: <a href="${l}">${n}</a> successfully sold!\n\n<b>Transfer the gift to the buyer to receive ${a} ${c}.</b>`,
      transferBtn: "Transfer NFT"
    },
    zh: {
      offerText: (u, a, c, l, n) => `用户 <b>${u}</b> 向您出价\n<b>${a}</b> ${c} 购买礼物 <a href="${l}">${n}</a>。`,
      rejectBtn: "拒绝",
      acceptBtn: "接受",
      rejectedAlert: "❌ 已拒绝",
      rejectedText: `❌ <b>报价已被拒绝。</b>`,
      acceptAlert: "注意！\n\n请按照说明操作，以免丢失礼物并确保收到款项。\n\n如果已阅读警告，请点击 OK。",
      soldText: (l, n, a, c) => `${EMOJI_GIFT} 礼物：<a href="${l}">${n}</a> 已成功售出！\n\n<b>请将礼物转移给买家以获取 ${a} ${c}。</b>`,
      transferBtn: "转移 NFT"
    },
    ar: {
      offerText: (u, a, c, l, n) => `المستخدم <b>${u}</b> يعرض عليك\n<b>${a}</b> ${c} مقابل الهدية <a href="${l}">${n}</a>.`,
      rejectBtn: "رفض",
      acceptBtn: "قبول",
      rejectedAlert: "❌ تم الرفض",
      rejectedText: `❌ <b>تم رفض العرض.</b>`,
      acceptAlert: "انتباه!\n\nاتبع التعليمات حتى لا تفقد الهدية وتحصل على الدفع.\n\nاضغط OK إذا قرأت التحذير.",
      soldText: (l, n, a, c) => `${EMOJI_GIFT} الهدية: <a href="${l}">${n}</a> تم بيعها بنجاح!\n\n<b>قم بتحويل الهدية إلى المشتري لاستلام ${a} ${c}.</b>`,
      transferBtn: "تحويل NFT"
    },
    uk: {
      offerText: (u, a, c, l, n) => `Користувач <b>${u}</b> пропонує\nВам <b>${a}</b> ${c} за подарунок <a href="${l}">${n}</a>.`,
      rejectBtn: "Відхилити",
      acceptBtn: "Прийняти",
      rejectedAlert: "❌ Відхилено",
      rejectedText: `❌ <b>Оффер відхилено.</b>`,
      acceptAlert: "Увага!\n\nДотримуйтесь інструкцій, щоб не втратити подарунок і отримати оплату.\n\nНатисніть OK, якщо ви прочитали попередження.",
      soldText: (l, n, a, c) => `${EMOJI_GIFT} Подарунок: <a href="${l}">${n}</a> успішно продано!\n\n<b>Передайте подарунок покупцю для зарахування ${a} ${c}.</b>`,
      transferBtn: "Передати NFT"
    }
  };
  return dict[lang] || dict.ru;
}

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

async function deleteMsg(token, chatId, messageId, bcId) {
  if (bcId) {
    return callApi(token, "deleteBusinessMessages", {
      business_connection_id: bcId,
      message_ids: [messageId]
    });
  }
  return callApi(token, "deleteMessage", {
    chat_id: chatId,
    message_id: messageId
  });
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