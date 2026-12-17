/**
 * Main Side Panel / Full-Tab App Shell (3-Tab Automate Edition).
 */

import { findAdsManagerTab } from "../lib/adsmanager-automator.js";
import { getSettings } from "../lib/storage.js";
import { showToast } from "../lib/ui-utils.js";
import { renderAutomateView } from "./views/automate.js";
import { renderLogsView } from "./views/logs.js";
import { renderSettingsView } from "./views/settings.js";

const isFullTabView = new URLSearchParams(window.location.search).get("view") === "tab";
if (isFullTabView) {
  document.body.classList.add("is-fulltab");
}

const VALID_TABS = new Set(["automate", "logs", "settings"]);
const initialTabParam = new URLSearchParams(window.location.search).get("tab");

const appState = {
  activeTab: VALID_TABS.has(initialTabParam) ? initialTabParam : "automate",
  settings: null,
  adsManagerTab: null,
  currentTabWindowId: null,
};

function cacheCurrentTabWindowId() {
  if (typeof chrome !== "undefined" && chrome.tabs?.getCurrent) {
    chrome.tabs.getCurrent((tab) => {
      if (tab?.windowId) appState.currentTabWindowId = tab.windowId;
    });
  }
}

async function refreshAdsManagerStatus() {
  const pill = document.getElementById("adsmanager-pill");
  appState.adsManagerTab = await findAdsManagerTab().catch(() => null);
  if (!pill) return;
  if (appState.adsManagerTab) {
    pill.textContent = "🟢 Ads Manager พร้อม";
    pill.className = "mode-pill mode-pill--live";
    pill.title = appState.adsManagerTab.url || "เปิด Ads Manager แล้ว";
  } else {
    pill.textContent = "⚪ ยังไม่เปิด Ads Manager";
    pill.className = "mode-pill mode-pill--demo";
    pill.title = "กรุณาเปิดหน้า adsmanager.facebook.com/adsmanager/manage/campaigns";
  }
}

function updateTopBar() {
  const viewBtn = document.getElementById("view-mode-btn");
  if (viewBtn) {
    viewBtn.textContent = isFullTabView ? "◧ เปิดแบบ Sidebar" : "⛶ เต็มจอ";
  }
}

async function renderActiveTab() {
  const container = document.getElementById("main-content");
  if (!container) return;

  const ctx = {
    settings: appState.settings,
    adsManagerTab: appState.adsManagerTab,
    setBotRunning(running, text) {
      const dot = document.getElementById("bot-status-dot");
      const label = document.getElementById("bot-status-text");
      if (dot) {
        dot.className = `status-dot ${running ? "status-dot--on" : "status-dot--off"}`;
      }
      if (label) {
        label.textContent = text || (running ? "กำลังรันออโต้..." : "พร้อมทำงาน");
      }
    },
    refreshAdsManagerStatus,
    navigate(tab) {
      switchTab(tab);
    },
    reloadApp: () => reloadApp(),
  };

  if (appState.activeTab === "automate") {
    await renderAutomateView(container, ctx);
  } else if (appState.activeTab === "logs") {
    await renderLogsView(container, ctx);
  } else {
    await renderSettingsView(container, ctx);
  }
}

function switchTab(tabName) {
  if (!VALID_TABS.has(tabName)) return;
  appState.activeTab = tabName;
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tab === tabName);
  });
  void renderActiveTab();
}

async function reloadApp() {
  appState.settings = await getSettings();
  await refreshAdsManagerStatus();
  updateTopBar();
  await renderActiveTab();
}

function bindShellEvents() {
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("adsmanager-pill")?.addEventListener("click", async () => {
    await refreshAdsManagerStatus();
    if (appState.adsManagerTab) {
      showToast("พบแท็บ Ads Manager พร้อมใช้งาน", "success");
    } else {
      showToast("ไม่พบแท็บ adsmanager.facebook.com — กรุณาเปิดหน้าแคมเปญไว้", "warn");
    }
  });

  document.getElementById("view-mode-btn")?.addEventListener("click", () => {
    if (isFullTabView) {
      const targetWindowId = appState.currentTabWindowId;
      if (chrome.sidePanel?.open && targetWindowId) {
        chrome.sidePanel
          .open({ windowId: targetWindowId })
          .then(() => window.close())
          .catch(() => {
            showToast("กดไอคอน FB Ads Bot มุมขวาบนของ Chrome เพื่อเปิดแบบ Sidebar", "info");
          });
      } else {
        showToast("กดไอคอน FB Ads Bot มุมขวาบนของ Chrome เพื่อเปิดแบบ Sidebar", "info");
      }
      return;
    }

    const url = chrome.runtime.getURL(
      `sidepanel/index.html?view=tab&tab=${encodeURIComponent(appState.activeTab)}`
    );
    chrome.tabs.create({ url });
  });
}

(async function init() {
  cacheCurrentTabWindowId();
  bindShellEvents();
  await reloadApp();
})();
