const ADMIN_ID = 5151757168;
const WEBHOOK_SECRET = "YsjodkSecret123"; // поменяй на свой
const BOT_USERNAME = "YsjodkTtBot";

// Твои премиум-эмодзи
const EMOJI = {
  star: "6028338546736107668",
  gift: "6037175527846975726",
  gram: "6007983438294949171",
  acc:  "5774022692642492953",
  dec:  "5774077015388852135"
};

export default {
  async fetch(request, env, ctx) {
    const BOT_TOKEN = env.BOT_TOKEN;
    const kv = env.USERS_KV;

    if (!BOT_TOKEN) return new Response("No BOT_TOKEN", { status: 500 });
    if (request.method !== "POST") return new Response("OK", { status: 200 });
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== WEBHOOK_SECRET) {
      return new Response("Forbidden", { status: 403 });
    }

    try {
      const update = await request.json();

      async function hasAccess(id) {
        if (id === ADMIN_ID) return true;
        if (!kv) return false;
        return Boolean(await kv.get(`access:${id}`));
      }

      async function send(chatId, text, extra = {}) {
        return callApi(BOT_TOKEN, "sendMessage", {
          chat_id: chatId, text, parse_mode: "HTML", ...extra
        });
      }

      async function showMenu(chatId, viaEdit = null) {
        const text =
          `<tg-emoji emoji-id="${EMOJI.star}">⭐</tg-emoji> <b>Главное меню</b>\n\n` +
          `Выберите действие:`;
        const kb = {
          inline_keyboard: [[
            { text: "Профиль", callback_data: "profile" },
            { text: "Помощь",  callback_data: "help" }
          ]]
        };
        if (viaEdit) {
          return callApi(BOT_TOKEN, "editMessageText", {
            chat_id: chatId, message_id: viaEdit, text, parse_mode: "HTML", reply_markup: kb
          }).catch(() => send(chatId, text, { reply_markup: kb }));
        }
        return send(chatId, text, { reply_markup: kb });
      }

      // ================= CALLBACK-КНОПКИ =================
      if (update.callback_query) {
        const cq = update.callback_query;
        if (!(await hasAccess(cq.from.id))) {
          await callApi(BOT_TOKEN, "answerCallbackQuery", {
            callback_query_id: cq.id, text: "Нет доступа", show_alert: true
          });
          return new Response("OK");
        }
        await callApi(BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cq.id });

        if (cq.data === "profile") {
          await callApi(BOT_TOKEN, "editMessageText", {
            chat_id: cq.message.chat.id,
            message_id: cq.message.message_id,
            text: `<tg-emoji emoji-id="${EMOJI.star}">⭐</tg-emoji> <b>Профиль</b>\n\n` +
                  `ID: <code>${cq.from.id}</code>\n` +
                  `Username: @${cq.from.username || "нет"}\n` +
                  `<tg-emoji emoji-id="${EMOJI.acc}">✅</tg-emoji> Доступ активен`,
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "⬅️ Назад", callback_data: "back" }]] }
          });
        } else if (cq.data === "help") {
          await callApi(BOT_TOKEN, "editMessageText", {
            chat_id: cq.message.chat.id,
            message_id: cq.message.message_id,
            text: `<tg-emoji emoji-id="${EMOJI.gift}">🎁</tg-emoji> <b>Помощь</b>\n\n` +
                  `Бот работает по кодам доступа.`,
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "⬅️ Назад", callback_data: "back" }]] }
          });
        } else if (cq.data === "back") {
          await showMenu(cq.message.chat.id, cq.message.message_id);
        }
        return new Response("OK");
      }

      // ================= СООБЩЕНИЯ =================
      const msg = update.message;
      if (!msg) return new Response("OK");
      if (msg.chat.type !== "private") return new Response("OK");

      const chatId = msg.chat.id;
      const userId = msg.from.id;
      const text = (msg.text || "").trim();
      const isAdmin = userId === ADMIN_ID;

      // /start
      if (text === "/start") {
        if (await hasAccess(userId)) {
          await showMenu(chatId);
        } else {
          await send(chatId,
            `<tg-emoji emoji-id="${EMOJI.gift}">🎁</tg-emoji> <b>Добро пожаловать!</b>\n\n` +
            `Это закрытый бот. Отправьте <b>код доступа</b> сообщением, чтобы продолжить.`
          );
        }
        return new Response("OK");
      }

      // /code — генерация кода (только админ)
      if (text === "/code" && isAdmin) {
        const code = genCode();
        await kv.put(`code:${code}`, "1", { expirationTtl: 86400 * 7 });
        await send(chatId,
          `<tg-emoji emoji-id="${EMOJI.acc}">✅</tg-emoji> <b>Код доступа создан</b>\n\n` +
          `Код: <code>${code}</code>\n\n` +
          `⏳ Действителен 7 дней. Одноразовый.`
        );
        return new Response("OK");
      }

      // /codes — список активных кодов (админ)
      if (text === "/codes" && isAdmin) {
        let cursor;
        const codes = [];
        do {
          const list = await kv.list({ cursor, prefix: "code:" });
          for (const k of list.keys) codes.push(k.name.replace("code:", ""));
          cursor = list.cursor;
        } while (cursor);
        await send(chatId,
          `<tg-emoji emoji-id="${EMOJI.gift}">🎁</tg-emoji> <b>Активные коды</b>\n\n` +
          (codes.length ? codes.map(c => `<code>${c}</code>`).join("\n") : "Нет активных кодов.")
        );
        return new Response("OK");
      }

      // /revoke <userId> — отозвать доступ (админ)
      if (text.startsWith("/revoke") && isAdmin) {
        const target = text.split(/\s+/)[1];
        if (!target) {
          await send(chatId, "Формат: <code>/revoke &lt;userId&gt;</code>");
          return new Response("OK");
        }
        await kv.delete(`access:${target}`);
        await send(chatId,
          `<tg-emoji emoji-id="${EMOJI.dec}">❌</tg-emoji> Доступ для <code>${target}</code> отозван.`
        );
        return new Response("OK");
      }

      // /stats — статистика (админ)
      if (text === "/stats" && isAdmin) {
        let cursor, count = 0;
        do {
          const list = await kv.list({ cursor, prefix: "access:" });
          count += list.keys.length;
          cursor = list.cursor;
        } while (cursor);
        await send(chatId,
          `<tg-emoji emoji-id="${EMOJI.star}">⭐</tg-emoji> <b>Статистика</b>\n\n` +
          `Пользователей с доступом: <b>${count}</b>`
        );
        return new Response("OK");
      }

      // Ввод кода (не админ, нет доступа, это не команда)
      if (!isAdmin && !(await hasAccess(userId)) && text && !text.startsWith("/")) {
        const exists = await kv.get(`code:${text}`);
        if (exists) {
          await kv.put(`access:${userId}`, "1");
          await kv.delete(`code:${text}`);
          await send(chatId,
            `<tg-emoji emoji-id="${EMOJI.acc}">✅</tg-emoji> <b>Доступ открыт!</b>`
          );
          await showMenu(chatId);
        } else {
          await send(chatId,
            `<tg-emoji emoji-id="${EMOJI.dec}">❌</tg-emoji> Неверный или уже использованный код.`
          );
        }
        return new Response("OK");
      }

      // Пользователь с доступом пишет что-то кроме команд — показываем меню
      if (await hasAccess(userId) && text && !text.startsWith("/")) {
        await showMenu(chatId);
      }

      return new Response("OK");
    } catch (e) {
      return new Response("Error: " + e.message, { status: 500 });
    }
  }
};

// ================= ХЕЛПЕРЫ =================
function genCode() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let code = "";
  for (let i = 0; i < 10; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

async function callApi(token, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return res.json();
}