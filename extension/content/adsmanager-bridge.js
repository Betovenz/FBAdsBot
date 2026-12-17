/**
 * Lightweight read-only bridge on adsmanager.facebook.com & business.facebook.com.
 * Detects the active Ad Account ID (`?act=...`) from the URL and notifies the Side Panel.
 */

(() => {
  let lastReported = "";
  let lastUrl = "";

  function extractAccountId(href) {
    try {
      const url = new URL(href);
      const act = url.searchParams.get("act");
      if (!act) return "";
      const digits = act.replace(/^act_+/i, "");
      return digits ? `act_${digits}` : "";
    } catch {
      return "";
    }
  }

  function reportContext(force = false) {
    const href = window.location.href;
    if (!force && href === lastUrl) return;
    lastUrl = href;

    const accountId = extractAccountId(href);
    if (!accountId || (accountId === lastReported && !force)) return;
    lastReported = accountId;

    try {
      chrome.runtime.sendMessage(
        {
          type: "ADS_MANAGER_CONTEXT",
          accountId,
          url: href,
        },
        () => {
          // Consume lastError silently if service worker is waking up
          void chrome.runtime.lastError;
        }
      );
    } catch {
      // Ignore extension context invalidated on reload
    }
  }

  reportContext(true);
  window.addEventListener("popstate", () => reportContext(true));
  window.addEventListener("hashchange", () => reportContext(true));
  // Ads Manager uses SPA pushState without triggering popstate
  setInterval(() => reportContext(false), 2000);
})();
