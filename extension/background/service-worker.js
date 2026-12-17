/**
 * Background Service Worker (MV3) for FB Ads Bot (Automate Edition).
 */

import { findAdsManagerTab } from "../lib/adsmanager-automator.js";

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === "GET_ADSMANAGER_TAB") {
      const tab = await findAdsManagerTab();
      sendResponse({
        ok: true,
        tab: tab ? { id: tab.id, url: tab.url, title: tab.title } : null,
      });
      return;
    }

    if (message?.type === "NOTIFY") {
      if (chrome.notifications?.create) {
        chrome.notifications.create({
          type: "basic",
          iconUrl: chrome.runtime.getURL("icons/icon128.png"),
          title: String(message.title || "FB Ads Bot"),
          message: String(message.body || ""),
        });
      }
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: "Unknown message type" });
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || String(err) });
  });

  return true;
});
