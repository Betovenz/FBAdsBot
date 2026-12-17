/**
 * Multi-channel notification dispatcher: Chrome Notifications, Telegram Bot, and Custom Webhook.
 */

export async function notifyEvent(settings, { title, message, level = "info" }) {
  const notif = settings?.notifications || {};
  const results = { chrome: null, telegram: null, webhook: null };

  // 1. Chrome Desktop Notification
  if (notif.chrome && typeof chrome !== "undefined" && chrome.notifications?.create) {
    try {
      const iconUrl = chrome.runtime?.getURL
        ? chrome.runtime.getURL("icons/icon128.png")
        : "icons/icon128.png";
      await chrome.notifications.create({
        type: "basic",
        iconUrl,
        title: String(title || "FB Ads Bot"),
        message: String(message || ""),
      });
      results.chrome = { ok: true };
    } catch (err) {
      results.chrome = { ok: false, error: err.message };
    }
  }

  // 2. Telegram Bot Notification
  if (notif.telegramEnabled && notif.telegramBotToken && notif.telegramChatId) {
    try {
      const text = `🤖 *${escapeTelegramMd(title)}*\n${escapeTelegramMd(message)}`;
      const res = await fetch(
        `https://api.telegram.org/bot${encodeURIComponent(notif.telegramBotToken.trim())}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: notif.telegramChatId.trim(),
            text,
            parse_mode: "MarkdownV2",
          }),
        }
      );
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Telegram HTTP ${res.status}: ${body}`);
      }
      results.telegram = { ok: true };
    } catch (err) {
      results.telegram = { ok: false, error: err.message };
    }
  }

  // 3. Custom Webhook
  if (notif.webhookEnabled && notif.webhookUrl) {
    try {
      const res = await fetch(notif.webhookUrl.trim(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "FBAdsBot",
          title,
          message,
          level,
          timestamp: new Date().toISOString(),
        }),
      });
      if (!res.ok) {
        throw new Error(`Webhook HTTP ${res.status}`);
      }
      results.webhook = { ok: true };
    } catch (err) {
      results.webhook = { ok: false, error: err.message };
    }
  }

  return results;
}

function escapeTelegramMd(text) {
  return String(text || "").replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, "\\$1");
}
