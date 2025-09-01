// Cloudflare Workers module script
// Bindings used:
// - env.TELEGRAM_TOKEN (secret)
// - env.USERS (KV Namespace)
// - env.OWNER_ID (optional, as string)

export default {
  async fetch(request, env, ctx) {
    if (request.method === "GET") {
      return new Response("Telegram Worker is running", { status: 200 });
    }

    // Expect Telegram webhook POST
    let body = await request.json().catch(() => null);
    if (!body) return new Response("no body", { status: 400 });

    // Helpers
    const sendTelegram = async (method, payload) => {
      const res = await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      return res.json().catch(() => ({}));
    };

    const luhn = (card) => {
      const nums = card.split("").map((c) => parseInt(c, 10));
      let sum = 0;
      let dbl = false;
      for (let i = nums.length - 1; i >= 0; i--) {
        let n = nums[i];
        if (dbl) {
          n = n * 2;
          if (n > 9) n -= 9;
        }
        sum += n;
        dbl = !dbl;
      }
      return sum % 10 === 0;
    };

    const generate_card = (bin_format) => {
      bin_format = bin_format.toLowerCase();
      if (bin_format.length < 16) {
        bin_format += "x".repeat(16 - bin_format.length);
      } else {
        bin_format = bin_format.slice(0, 16);
      }
      while (true) {
        let cc = "";
        for (let ch of bin_format) {
          if (ch === "x") cc += Math.floor(Math.random() * 10).toString();
          else cc += ch;
        }
        if (luhn(cc)) return cc;
      }
    };

    const generate_output = (bin_input, username) => {
      const parts = bin_input.split("|");
      const bin_format = parts[0] || "";
      const mm_input = parts[1] && parts[1] !== "xx" ? parts[1] : null;
      const yy_input = parts[2] && parts[2] !== "xxxx" ? parts[2] : null;
      const cvv_input = parts[3] && parts[3] !== "xxx" ? parts[3] : null;

      const bin_clean = (bin_format.replace(/[^\d]/g, "") || "").slice(0, 6);
      if (!/^\d{6}$/.test(bin_clean)) {
        return {
          ok: false,
          text:
            "❌ Invalid BIN provided.\n\nExample:\n<code>/gen 545231xxxxxxxxxx|03|27|xxx</code>",
          parse_mode: "HTML",
        };
      }

      const scheme = bin_clean.startsWith("5")
        ? "MASTERCARD"
        : bin_clean.startsWith("4")
        ? "VISA"
        : "UNKNOWN";
      const ctype = bin_clean.startsWith("5")
        ? "DEBIT"
        : bin_clean.startsWith("4")
        ? "CREDIT"
        : "UNKNOWN";

      const cards = [];
      const start = Date.now();
      for (let i = 0; i < 10; i++) {
        const cc = generate_card(bin_format);
        const mm = mm_input || String(Math.floor(Math.random() * 12) + 1).padStart(2, "0");
        const yy_full = yy_input || String(Math.floor(Math.random() * (2032 - 2026 + 1)) + 2026);
        const yy = yy_full.slice(-2);
        const cvv = cvv_input || String(Math.floor(Math.random() * 900) + 100);
        cards.push(`<code>${cc}|${mm}|${yy}|${cvv}</code>`);
      }
      const elapsed = ((Date.now() - start) / 1000).toFixed(3);
      const card_lines = cards.join("\n");

      const text = `<b>───────────────</b>
<b>Info</b> -  ${scheme} - ${ctype}
<b>───────────────</b>
<b>Bin</b> -  ${bin_clean} |<b>Time</b> - ↯ ${elapsed}s
<b>Input</b> -  <code>${escapeHtml(bin_input)}</code>
<b>───────────────</b>
${card_lines}
<b>───────────────</b>
<b>Requested By</b> - @${escapeHtml(username)} [❄️ꜱɴᴏᴡ ᴄᴄ ɢᴇɴ]
`;
      return { ok: true, text, parse_mode: "HTML" };
    };

    const escapeHtml = (s) =>
      String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    // Update routing: Telegram sends either message, edited_message, callback_query, etc.
    if (body.message) {
      const msg = body.message;
      const chatId = msg.chat.id;
      const from = msg.from || {};
      const text = msg.text || "";
      const username = from.username || "anonymous";
      // Save user to KV
      if (from.id) {
        try {
          await env.USERS.put(`user:${from.id}`, "1");
        } catch (e) {
          // ignore kv errors
        }
      }

      if (text.startsWith("/start")) {
        const startText =
          "🤖 Bσƚ Sƚαƚυʂ: Aƈƚιʋҽ ✅\n\n" +
          "ᴛᴏ ʀᴇᴄᴇɪᴠᴇ ᴜᴘᴅᴀᴛᴇꜱ, ᴘʟᴇᴀꜱᴇ ᴊᴏɪɴ ᴛʜᴇ ᴄʜᴀɴɴᴇʟ[HERE](https://t.me/snowshopz)\n\n" +
          "𝐂𝐨𝐦𝐦𝐚𝐧𝐝𝐬:\n" +
          "/gen - ɢᴇɴᴇʀᴀᴛᴇ 10 ᴄᴀʀᴅꜱ\n" +
          "/fake - ɢᴇɴᴇʀᴀᴛᴇ ꜰᴀᴋᴇ ᴀᴅᴅʀᴇꜱꜱ";
        await sendTelegram("sendMessage", {
          chat_id: chatId,
          text: startText,
          parse_mode: "Markdown",
        });
        return new Response("ok", { status: 200 });
      }

      if (text.startsWith("/gen")) {
        const parts = text.split(" ", 2);
        if (parts.length < 2) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: '⚠️ ᴇxᴀᴍᴘʟᴇ:\n<code>/gen 545231xxxxxxxxxx|03|27|xxx</code>',
            parse_mode: "HTML",
          });
          return new Response("ok", { status: 200 });
        }
        const bin_input = parts[1].trim();
        const out = generate_output(bin_input, username);
        if (!out.ok) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: out.text,
            parse_mode: out.parse_mode || "HTML",
          });
          return new Response("ok", { status: 200 });
        }
        const replyMarkup = {
          inline_keyboard: [
            [
              {
                text: "ʀᴇ-ɢᴇɴᴇʀᴀᴛᴇ ♻️",
                callback_data: `again|${bin_input}`,
              },
            ],
          ],
        };
        await sendTelegram("sendMessage", {
          chat_id: chatId,
          text: out.text,
          parse_mode: out.parse_mode,
          reply_markup: replyMarkup,
        });
        return new Response("ok", { status: 200 });
      }

      if (text.startsWith("/ask")) {
        const parts = text.split(" ", 2);
        if (parts.length < 2) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: "❓ Usage: `/ask your question`",
            parse_mode: "Markdown",
          });
          return new Response("ok", { status: 200 });
        }
        const prompt = parts[1];
        try {
          const res = await fetch(`https://gpt-3-5.apis-bj-devs.workers.dev/?prompt=${encodeURIComponent(prompt)}`);
          if (res.ok) {
            const data = await res.json().catch(() => ({}));
            if (data.status && data.reply) {
              await sendTelegram("sendMessage", {
                chat_id: chatId,
                text: `*${data.reply}*`,
                parse_mode: "Markdown",
              });
            } else {
              await sendTelegram("sendMessage", {
                chat_id: chatId,
                text: "❌ Couldn't parse reply from API.",
                parse_mode: "Markdown",
              });
            }
          } else {
            await sendTelegram("sendMessage", {
              chat_id: chatId,
              text: "❌ GPT API failed to respond.",
              parse_mode: "Markdown",
            });
          }
        } catch (e) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: `❌ Error: \`${String(e)}\``,
            parse_mode: "Markdown",
          });
        }
        return new Response("ok", { status: 200 });
      }

      if (text.startsWith("/fake")) {
        const parts = text.split(" ", 2);
        if (parts.length < 2) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: "⚠️ Example:\n`/fake us`",
            parse_mode: "Markdown",
          });
          return new Response("ok", { status: 200 });
        }
        const country_code = parts[1].trim().toLowerCase();
        const supported = [
          "dz","ar","au","bh","bd","be","br","kh","ca","co","dk","eg",
          "fi","fr","de","in","it","jp","kz","my","mx","ma","nz","pa",
          "pk","pe","pl","qa","sa","sg","es","se","ch","th","tr","uk",
          "us"
        ];
        if (!supported.includes(country_code)) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: "❌ ᴛʜɪꜱ ᴄᴏᴜɴᴛʀʏ ɪꜱ ɴᴏᴛ ꜱᴜᴘᴘᴏʀᴛᴇᴅ ᴏʀ ʏᴏᴜ ᴇɴᴛᴇʀᴇᴅ ᴀɴ ɪɴᴠᴀʟɪᴅ ᴄᴏᴅᴇ.",
            parse_mode: "Markdown",
          });
          return new Response("ok", { status: 200 });
        }
        try {
          const res = await fetch(`https://randomuser.me/api/?nat=${country_code}`);
          const json = await res.json();
          const user = json.results[0];
          const name = `${user.name.first} ${user.name.last}`;
          const addr = user.location;
          const full_address = `${addr.street.number} ${addr.street.name}`;
          const city = addr.city;
          const state = addr.state;
          const zip_code = addr.postcode;
          const country = addr.country || country_code.toUpperCase();
          const msg = `📦 *Fake Address Info*

👤 *Name:* \`${name}\`
🏠 *Address:* \`${full_address}\`
🏙️ *City:* \`${city}\`
🗺️ *State:* \`${state}\`
📮 *ZIP:* \`${zip_code}\`
🌐 *Country:* \`${country.toUpperCase()}\``;
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: msg,
            parse_mode: "Markdown",
          });
        } catch (e) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: "❌ Something went wrong. Please try again later.",
            parse_mode: "Markdown",
          });
        }
        return new Response("ok", { status: 200 });
      }

      if (text.startsWith("/country")) {
        const msg = `🌍 *Supported Countries:*

1. Algeria (DZ)
2. Argentina (AR)
3. Australia (AU)
4. Bahrain (BH)
5. Bangladesh (BD)
6. Belgium (BE)
7. Brazil (BR)
8. Cambodia (KH)
9. Canada (CA)
10. Colombia (CO)
11. Denmark (DK)
12. Egypt (EG)
13. Finland (FI)
14. France (FR)
15. Germany (DE)
16. India (IN)
17. Italy (IT)
18. Japan (JP)
19. Kazakhstan (KZ)
20. Malaysia (MY)
21. Mexico (MX)
22. Morocco (MA)
23. New Zealand (NZ)
24. Panama (PA)
25. Pakistan (PK)
26. Peru (PE)
27. Poland (PL)
28. Qatar (QA)
29. Saudi Arabia (SA)
30. Singapore (SG)
31. Spain (ES)
32. Sweden (SE)
33. Switzerland (CH)
34. Thailand (TH)
35. Turkiye (TR)
36. United Kingdom (UK)
37. United States (US)`;
        await sendTelegram("sendMessage", {
          chat_id: chatId,
          text: msg,
          parse_mode: "Markdown",
        });
        return new Response("ok", { status: 200 });
      }

      if (text.startsWith("/broadcast")) {
        // Only OWNER
        const ownerId = String(env.OWNER_ID || "");
        if (String(from.id) !== ownerId) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: "🚫 You are not authorized to use this command.",
          });
          return new Response("ok", { status: 200 });
        }
        const parts = text.split(" ", 2);
        if (parts.length < 2) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: "⚠️ Usage:\n`/broadcast Your message here`",
            parse_mode: "Markdown",
          });
          return new Response("ok", { status: 200 });
        }
        const broadcastText = parts[1];
        await sendTelegram("sendMessage", {
          chat_id: chatId,
          text: "📢 Sending broadcast to all users...",
        });

        // iterate over KV keys with prefix user:
        try {
          let cursor = undefined;
          let sent = 0;
          let failed = 0;
          do {
            const listRes = await env.USERS.list({ prefix: "user:", cursor });
            for (const key of listRes.keys) {
              const uid = key.name.split(":")[1];
              try {
                await sendTelegram("sendMessage", {
                  chat_id: uid,
                  text: `📢 *Broadcast Message:*\n\n${broadcastText}`,
                  parse_mode: "Markdown",
                });
                sent++;
              } catch (e) {
                failed++;
              }
            }
            cursor = listRes.cursor;
          } while (cursor);
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: `✅ Broadcast completed.\n\n🟢 Sent: \`${sent}\`\n🔴 Failed: \`${failed}\``,
            parse_mode: "Markdown",
          });
        } catch (e) {
          await sendTelegram("sendMessage", {
            chat_id: chatId,
            text: "❌ Failed to read users from KV.",
          });
        }
        return new Response("ok", { status: 200 });
      }

      // unrecognized message -> ignore
      return new Response("ok", { status: 200 });
    }

    // Handle callback_query (inline button presses)
    if (body.callback_query) {
      const cq = body.callback_query;
      const data = cq.data || "";
      const callbackId = cq.id;
      const from = cq.from || {};
      const message = cq.message;
      if (!message) {
        // still answer callback to remove loading
        await sendTelegram("answerCallbackQuery", {
          callback_query_id: callbackId,
          text: "",
        });
        return new Response("ok", { status: 200 });
      }

      if (data.startsWith("again|")) {
        const bin_input = data.split("|", 2)[1] || "";
        const username = from.username || "anonymous";
        const out = generate_output(bin_input, username);
        if (!out.ok) {
          // answer callback with error
          await sendTelegram("answerCallbackQuery", {
            callback_query_id: callbackId,
            text: "Invalid BIN input",
            show_alert: false,
          });
          return new Response("ok", { status: 200 });
        }
        const replyMarkup = {
          inline_keyboard: [
            [
              {
                text: "ʀᴇ-ɢᴇɴᴇʀᴀᴛᴇ ♻️",
                callback_data: `again|${bin_input}`,
              },
            ],
          ],
        };
        try {
          await sendTelegram("editMessageText", {
            chat_id: message.chat.id,
            message_id: message.message_id,
            text: out.text,
            parse_mode: out.parse_mode,
            reply_markup: replyMarkup,
          });
        } catch (e) {
          // fallback: send message instead
          await sendTelegram("sendMessage", {
            chat_id: message.chat.id,
            text: out.text,
            parse_mode: out.parse_mode,
            reply_markup: replyMarkup,
          });
        }
        await sendTelegram("answerCallbackQuery", {
          callback_query_id: callbackId,
        });
        return new Response("ok", { status: 200 });
      }

      // default answer to callback
      await sendTelegram("answerCallbackQuery", {
        callback_query_id: callbackId,
      });
      return new Response("ok", { status: 200 });
    }

    return new Response("no action", { status: 200 });
  },
};