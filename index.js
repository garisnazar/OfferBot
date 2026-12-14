const WEBHOOK_SECRET = "YsjodkSecret123"; // можешь поменять
const BOT_USERNAME = "YsjodkTtBot";

// ID премиум-эмодзи Telegram
const EMOJI_STAR = '<tg-emoji emoji-id="6028338546736107668">⭐</tg-emoji>';
const EMOJI_GRAM = '<tg-emoji emoji-id="6007983438294949171">💎</tg-emoji>';

export default {
  async fetch(request, env, ctx) {
    const BOT_TOKEN = env.BOT_TOKEN;
    const kv = env.OFFERS_KV; // Привяжи KV namespace с именем OFFERS_KV

    if (!BOT_TOKEN) return new Response("No BOT_TOKEN", { status: 500 });

    const url = new URL(request.url);

    // Вебхук Telegram
    if (request.method !== "POST") return new Response("OK", { status: 200 });
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== WEBHOOK_SECRET) {
      return new Response("Forbidden", { status: 403 });
    }

    try {
      const update = await request.json();

      // Сохраняем business_connection_id при подключении бизнес-бота
      if (update.business_connection && kv) {
        await kv.put(`bc:${update.business_connection.user.id}`, update.business_connection.id);
      }

      // ================= 1. СОЗДАНИЕ ОФФЕРА В БОТЕ (ЛС) =================
      if (update.message && !update.business_message) {
        const msg = update.message;
        const chatId = msg.chat.id;
        const userId = msg.from.id;
        const text = (msg.text || "").trim();

        if (text === "/start" || text === "/new" || text === "/offer") {
          if (kv) {
            await kv.put(`st:${userId}`, JSON.stringify({ step: "gift" }));
          }
          await sendMessage(BOT_TOKEN, chatId,
            `🎁 <b>Создание оффера</b>\n\nШаг 1/4: Отправьте ссылку на подарок или его название.\nПример: <code>https://t.me/nft/PlushPepe-2687</code> или просто <code>PlushPepe-2687</code>`,
            { parse_mode: "HTML" }
          );
          return new Response("OK");
        }

        // Пошаговый ввод
        if (kv) {
          const stRaw = await kv.get(`st:${userId}`);
          if (stRaw) {
            const st = JSON.parse(stRaw);

            // Шаг 1: ссылка на подарок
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

            // Шаг 2: цена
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
                      { text: "Stars", callback_data: "set_cur|stars" },
                      { text: "Gram", callback_data: "set_cur|gram" }
                    ]]
                  }
                }
              );
              return new Response("OK");
            }

            // Шаг 4: получатель (или пропуск)
            if (st.step === "recipient") {
              st.recipient = text === "-" ? "" : text.replace(/^@/, "").toLowerCase();
              const offerId = Math.random().toString(16).substring(2, 10); // 8 символов как на фото
              st.id = offerId;
              st.senderUsername = update.message.from.username || "User";

              await kv.put(`offer:${offerId}`, JSON.stringify(st), { expirationTtl: 86400 * 7 });
              await kv.delete(`st:${userId}`);

              await sendMessage(BOT_TOKEN, chatId,
                `✅ <b>Оффер готов!</b>\n\n` +
                `Код оффера: <code>${offerId}</code>\n` +
                `Подарок: ${st.giftName}\n` +
                `Цена: <b>${st.amount}</b> ${st.currency === "gram" ? "Gram" : "Stars"}\n\n` +
                `Чтобы отправить оффер в личном чате, напишите человеку:\n` +
                `<code>/of ${offerId}</code>`,
                { parse_mode: "HTML" }
              );
              return new Response("OK");
            }
          }
        }
      }

      // ================= 2. ВЫБОР ВАЛЮТЫ (CALLBACK В БОТЕ) =================
      if (update.callback_query?.data?.startsWith("set_cur|")) {
        const cq = update.callback_query;
        const cur = cq.data.split("|")[1];
        const userId = cq.from.id;

        if (kv) {
          const stRaw = await kv.get(`st:${userId}`);
          if (stRaw) {
            const st = JSON.parse(stRaw);
            st.currency = cur;
            st.step = "recipient";
            await kv.put(`st:${userId}`, JSON.stringify(st));

            await answerCallback(BOT_TOKEN, cq.id, `Выбрано: ${cur === "gram" ? "Gram" : "Stars"}`);
            await sendMessage(BOT_TOKEN, cq.message.chat.id,
              `👤 Шаг 4/4: Введите юзернейм получателя (без @) или отправьте <code>-</code>, если не важно.`,
              { parse_mode: "HTML" }
            );
          }
        }
        return new Response("OK");
      }

      // ================= 3. ПЕРЕХВАТ /of В ЛИЧНОМ ЧАТЕ (BUSINESS) =================
      const bMsg = update.business_message || update.message;
      if (bMsg && kv) {
        const text = (bMsg.text || "").trim();
        const match = text.match(/^\/of(?:@\w+)?\s+([a-f0-9]+)$/i);

        if (match) {
          const offerId = match[1].toLowerCase();
          const offerRaw = await kv.get(`offer:${offerId}`);
          if (!offerRaw) return new Response("OK");

          const offer = JSON.parse(offerRaw);
          const bcId = update.business_message?.business_connection_id || bMsg.business_connection_id;
          const chatId = bMsg.chat.id;
          const messageId = bMsg.message_id;

          // Сохраняем контекст для кнопок
          await kv.put(`active:${offerId}`, JSON.stringify({
            chatId,
            messageId,
            bcId,
            senderUsername: offer.senderUsername
          }));

          const curDisplay = offer.currency === "gram" ? `${EMOJI_GRAM} Gram` : `${EMOJI_STAR} Stars`;
          const offerText =
            `Пользователь <b>${offer.senderUsername}</b> предлагает\n` +
            `Вам <b>${offer.amount}</b> ${curDisplay} за подарок <a href="${offer.giftLink}">${offer.giftName}</a>.`;

          const kb = {
            inline_keyboard: [[
              {
                text: "Отклонить",
                callback_data: `dec|${offerId}`,
                icon_custom_emoji_id: "5447644880824181073"
              },
              {
                text: "Принять",
                callback_data: `acc|${offerId}`,
                icon_custom_emoji_id: "5368324170671202286"
              }
            ]]
          };

          // Если это Business-чат — редактируем сообщение /of
          if (bcId) {
            await callApi(BOT_TOKEN, "editMessageText", {
              business_connection_id: bcId,
              chat_id: chatId,
              message_id: messageId,
              text: offerText,
              parse_mode: "HTML",
              disable_web_page_preview: false,
              reply_markup: kb
            });
          } else {
            // Фолбэк: если написали в обычном чате/группе — удаляем /of и шлём оффер
            await callApi(BOT_TOKEN, "deleteMessage", { chat_id: chatId, message_id: messageId }).catch(()=>{});
            await sendMessage(BOT_TOKEN, chatId, offerText, {
              parse_mode: "HTML",
              disable_web_page_preview: false,
              reply_markup: kb
            });
          }
          return new Response("OK");
        }
      }

      // ================= 4. КНОПКИ ПРИНЯТЬ / ОТКЛОНИТЬ =================
      if (update.callback_query?.data?.startsWith("acc|") || update.callback_query?.data?.startsWith("dec|")) {
        const cq = update.callback_query;
        const [action, offerId] = cq.data.split("|");

        const offerRaw = await kv.get(`offer:${offerId}`);
        const ctxRaw = await kv.get(`active:${offerId}`);
        if (!offerRaw) {
          await answerCallback(BOT_TOKEN, cq.id, "Оффер устарел", true);
          return new Response("OK");
        }

        const offer = JSON.parse(offerRaw);
        const ctxData = ctxRaw ? JSON.parse(ctxRaw) : {};
        const bcId = cq.business_connection_id || cq.message?.business_connection_id || ctxData.bcId;
        const chatId = cq.message?.chat?.id || ctxData.chatId;
        const messageId = cq.message?.message_id || ctxData.messageId;

        const curDisplay = offer.currency === "gram" ? `${EMOJI_GRAM} Gram` : `${EMOJI_STAR} Stars`;

        if (action === "dec") {
          await answerCallback(BOT_TOKEN, cq.id, "❌ Отклонено", true);
          const editParams = {
            chat_id: chatId,
            message_id: messageId,
            text: `❌ <b>Оффер отклонён.</b>`,
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [] }
          };
          if (bcId) editParams.business_connection_id = bcId;
          await callApi(BOT_TOKEN, "editMessageText", editParams).catch(()=>{});
          return new Response("OK");
        }

        if (action === "acc") {
          // Первое всплывающее окно (как на скрине 3)
          await callApi(BOT_TOKEN, "answerCallbackQuery", {
            callback_query_id: cq.id,
            text: "Внимание!\n\nСледуйте инструкциям, чтобы не потерять подарок и получить оплату.\n\nНажмите OK, если вы прочитали предупреждение.",
            show_alert: true
          });

          // Меняем сообщение на "успешно продан" (скрин 4)
          const soldText =
            `🎁 Подарок: <a href="${offer.giftLink}">${offer.giftName}</a> успешно продан!\n\n` +
            `<b>Передайте подарок покупателю для зачисления ${offer.amount} ${curDisplay}.</b>`;

          const soldKb = {
            inline_keyboard: [[
              {
                text: "Передать NFT",
                url: offer.giftLink
              }
            ]]
          };

          const editParams = {
            chat_id: chatId,
            message_id: messageId,
            text: soldText,
            parse_mode: "HTML",
            disable_web_page_preview: false,
            reply_markup: soldKb
          };
          if (bcId) editParams.business_connection_id = bcId;
          await callApi(BOT_TOKEN, "editMessageText", editParams).catch(()=>{});

          // Вторая подсказка (можно показать через 1 сек отдельным алертом или сообщением в боте)
          // В Telegram нельзя два show_alert подряд на один клик, поэтому дублируем инструкцию текстом в ЛС бота / или оставляем в тексте.
          if (ctxData.senderUsername) {
            await sendMessage(BOT_TOKEN, chatId,
              `ℹ️ Нажмите «Передать NFT» под сообщением.\nВ открывшемся окне подтвердите передачу подарка.`,
              { parse_mode: "HTML" }
            ).catch(()=>{});
          }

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