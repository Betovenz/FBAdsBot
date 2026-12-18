/**
 * Persistent storage wrapper using chrome.storage.local with an in-memory fallback
 * for Node.js unit tests.
 */

import {
  AFFILIATE_BASELINE_DEFAULTS,
  DEFAULT_API_VERSION,
  DEFAULT_NARROW_TARGETING,
  DEFAULT_TARGETING_CRITERIA,
  RULE_PRESETS,
} from "./constants.js";

export const STORAGE_KEYS = {
  SETTINGS: "fbAdsBot_settings",
  TEMPLATES: "fbAdsBot_templates",
  RULES: "fbAdsBot_rules",
  SCHEDULES: "fbAdsBot_schedules",
  COOLDOWNS: "fbAdsBot_cooldowns",
  LOGS: "fbAdsBot_logs",
  MOCK_DB: "fbAdsBot_mockDb",
  UI_STATE: "fbAdsBot_uiState",
  QUICK_PRESET: "fbAdsBot_quickPreset",
  INTEREST_SETS: "fbAdsBot_interestSets",
  AUTOMATE_STATE: "fbAdsBot_automateState",
};

const MAX_LOGS = 300;
const memoryStore = new Map();

export function clearMemoryStorage() {
  memoryStore.clear();
}

function hasChromeStorage() {
  return typeof chrome !== "undefined" && Boolean(chrome?.storage?.local);
}

export async function storageGet(keys) {
  if (hasChromeStorage()) {
    return chrome.storage.local.get(keys);
  }
  const keyList = Array.isArray(keys) ? keys : [keys];
  const out = {};
  for (const k of keyList) {
    if (memoryStore.has(k)) {
      out[k] = structuredClone(memoryStore.get(k));
    }
  }
  return out;
}

export async function storageSet(items) {
  if (hasChromeStorage()) {
    await chrome.storage.local.set(items);
    return;
  }
  for (const [k, v] of Object.entries(items)) {
    memoryStore.set(k, structuredClone(v));
  }
}

export async function storageRemove(keys) {
  if (hasChromeStorage()) {
    await chrome.storage.local.remove(keys);
    return;
  }
  const keyList = Array.isArray(keys) ? keys : [keys];
  for (const k of keyList) {
    memoryStore.delete(k);
  }
}

export function getDefaultSettings() {
  return {
    mode: "demo", // "demo" | "live"
    accessToken: "",
    apiVersion: DEFAULT_API_VERSION,
    selectedAccountId: "",
    botEnabled: false,
    checkIntervalMinutes: 10,
    notifications: {
      chrome: true,
      telegramEnabled: false,
      telegramBotToken: "",
      telegramChatId: "",
      webhookEnabled: false,
      webhookUrl: "",
    },
    ai: {
      provider: "gemini", // "gemini" | "openrouter" | "openai"
      geminiApiKey: "",
      geminiModel: "gemini-3.5-flash-lite",
      openrouterApiKey: "",
      openrouterModel: "google/gemini-3.5-flash-lite",
      openaiApiKey: "",
      openaiModel: "gpt-4o-mini",
      customPrompt: "",
      criteria: structuredClone(DEFAULT_TARGETING_CRITERIA),
    },
  };
}

function mergeAiSettings(baseAi = {}, patchAi = {}) {
  const defaults = getDefaultSettings().ai;
  const merged = {
    ...defaults,
    ...baseAi,
    ...patchAi,
    criteria: {
      ...defaults.criteria,
      ...(baseAi?.criteria || {}),
      ...(patchAi?.criteria || {}),
    },
  };
  return merged;
}

export async function getSettings() {
  const res = await storageGet([STORAGE_KEYS.SETTINGS]);
  const defaults = getDefaultSettings();
  const saved = res[STORAGE_KEYS.SETTINGS] || {};
  return {
    ...defaults,
    ...saved,
    notifications: {
      ...defaults.notifications,
      ...(saved.notifications || {}),
    },
    ai: mergeAiSettings(defaults.ai, saved.ai),
  };
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = {
    ...current,
    ...partial,
    notifications: {
      ...current.notifications,
      ...(partial.notifications || {}),
    },
    ai: mergeAiSettings(current.ai, partial.ai),
  };
  await storageSet({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

export async function getTemplates() {
  const res = await storageGet([STORAGE_KEYS.TEMPLATES]);
  return Array.isArray(res[STORAGE_KEYS.TEMPLATES]) ? res[STORAGE_KEYS.TEMPLATES] : [];
}

export async function saveTemplate(template) {
  const list = await getTemplates();
  const now = Date.now();
  const id = template.id || `tpl_${now}_${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    ...template,
    id,
    updatedAt: now,
    createdAt: template.createdAt || now,
  };
  const idx = list.findIndex((item) => item.id === id);
  if (idx >= 0) list[idx] = entry;
  else list.unshift(entry);
  await storageSet({ [STORAGE_KEYS.TEMPLATES]: list });
  return entry;
}

export async function deleteTemplate(templateId) {
  const list = await getTemplates();
  const next = list.filter((item) => item.id !== templateId);
  await storageSet({ [STORAGE_KEYS.TEMPLATES]: next });
  return next;
}

export async function getRules() {
  const res = await storageGet([STORAGE_KEYS.RULES]);
  return Array.isArray(res[STORAGE_KEYS.RULES]) ? res[STORAGE_KEYS.RULES] : [];
}

export async function saveRule(rule) {
  const list = await getRules();
  const now = Date.now();
  const id = rule.id || `rule_${now}_${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    enabled: false,
    level: "adset",
    datePreset: "today",
    logic: "ALL",
    cooldownMinutes: 360,
    notify: true,
    ...rule,
    id,
    updatedAt: now,
    createdAt: rule.createdAt || now,
  };
  const idx = list.findIndex((item) => item.id === id);
  if (idx >= 0) list[idx] = entry;
  else list.unshift(entry);
  await storageSet({ [STORAGE_KEYS.RULES]: list });
  return entry;
}

export async function deleteRule(ruleId) {
  const list = await getRules();
  const next = list.filter((item) => item.id !== ruleId);
  await storageSet({ [STORAGE_KEYS.RULES]: next });
  return next;
}

export async function getSchedules() {
  const res = await storageGet([STORAGE_KEYS.SCHEDULES]);
  return Array.isArray(res[STORAGE_KEYS.SCHEDULES]) ? res[STORAGE_KEYS.SCHEDULES] : [];
}

export async function saveSchedule(schedule) {
  const list = await getSchedules();
  const now = Date.now();
  const id = schedule.id || `sch_${now}_${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    enabled: true,
    level: "adset",
    timezone: "Asia/Bangkok",
    days: [0, 1, 2, 3, 4, 5, 6],
    startHour: 8,
    endHour: 22,
    ...schedule,
    id,
    updatedAt: now,
    createdAt: schedule.createdAt || now,
  };
  const idx = list.findIndex((item) => item.id === id);
  if (idx >= 0) list[idx] = entry;
  else list.unshift(entry);
  await storageSet({ [STORAGE_KEYS.SCHEDULES]: list });
  return entry;
}

export async function deleteSchedule(scheduleId) {
  const list = await getSchedules();
  const next = list.filter((item) => item.id !== scheduleId);
  await storageSet({ [STORAGE_KEYS.SCHEDULES]: next });
  return next;
}

export async function getCooldowns() {
  const res = await storageGet([STORAGE_KEYS.COOLDOWNS]);
  const map = res[STORAGE_KEYS.COOLDOWNS];
  return map && typeof map === "object" ? map : {};
}

export async function setCooldown(ruleId, entityId, timestampMs = Date.now()) {
  const map = await getCooldowns();
  map[`${ruleId}:${entityId}`] = timestampMs;
  await storageSet({ [STORAGE_KEYS.COOLDOWNS]: map });
  return map;
}

export async function getLogs() {
  const res = await storageGet([STORAGE_KEYS.LOGS]);
  return Array.isArray(res[STORAGE_KEYS.LOGS]) ? res[STORAGE_KEYS.LOGS] : [];
}

export async function appendLog(entry) {
  const list = await getLogs();
  const item = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    category: "general", // "create" | "rule" | "schedule" | "control" | "error" | "general"
    status: "ok", // "ok" | "dry_run" | "warn" | "error"
    ...entry,
  };
  list.unshift(item);
  if (list.length > MAX_LOGS) {
    list.length = MAX_LOGS;
  }
  await storageSet({ [STORAGE_KEYS.LOGS]: list });
  return item;
}

export async function clearLogs() {
  await storageSet({ [STORAGE_KEYS.LOGS]: [] });
}

export async function seedDefaultsIfNeeded() {
  const res = await storageGet([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.RULES]);
  if (!res[STORAGE_KEYS.SETTINGS]) {
    await storageSet({ [STORAGE_KEYS.SETTINGS]: getDefaultSettings() });
  }
  if (!Array.isArray(res[STORAGE_KEYS.RULES])) {
    const initialRules = RULE_PRESETS.slice(0, 3).map((preset, idx) => ({
      ...structuredClone(preset),
      id: `${preset.id}_default`,
      enabled: false, // Safe by default until user activates
      createdAt: Date.now() - idx * 1000,
      updatedAt: Date.now(),
    }));
    await storageSet({ [STORAGE_KEYS.RULES]: initialRules });
  }
}

export function getDefaultQuickPreset() {
  return {
    launchMethod: "clone_baseline", // "clone_baseline" | "fresh_preset"
    baselineByAccount: {},
    pageByAccount: {},
    defaultCtaType: AFFILIATE_BASELINE_DEFAULTS.ctaType,
    defaultDailyBudget: AFFILIATE_BASELINE_DEFAULTS.budgetAmount,
    maxCampaignBudget: AFFILIATE_BASELINE_DEFAULTS.maxCampaignBudget,
    defaultTotalCampaigns: AFFILIATE_BASELINE_DEFAULTS.totalCampaigns,
    copyNamingMode: AFFILIATE_BASELINE_DEFAULTS.copyNamingMode,
    autoFallbackCtaCreative: true,
    nameSuffixTemplate: "",
    automationCode: "1DEC26FBRAD",
    automationDateIso: "",
    narrow: structuredClone(DEFAULT_NARROW_TARGETING),
  };
}

export async function getQuickPreset() {
  const res = await storageGet([STORAGE_KEYS.QUICK_PRESET]);
  const defaults = getDefaultQuickPreset();
  const saved = res[STORAGE_KEYS.QUICK_PRESET] || {};
  return {
    ...defaults,
    ...saved,
    baselineByAccount: {
      ...defaults.baselineByAccount,
      ...(saved.baselineByAccount || {}),
    },
    pageByAccount: {
      ...defaults.pageByAccount,
      ...(saved.pageByAccount || {}),
    },
    narrow: {
      ...defaults.narrow,
      ...(saved.narrow || {}),
    },
  };
}

export async function saveQuickPreset(partial) {
  const current = await getQuickPreset();
  const next = {
    ...current,
    ...partial,
    baselineByAccount: {
      ...current.baselineByAccount,
      ...(partial.baselineByAccount || {}),
    },
    pageByAccount: {
      ...current.pageByAccount,
      ...(partial.pageByAccount || {}),
    },
    narrow: {
      ...current.narrow,
      ...(partial.narrow || {}),
    },
  };
  await storageSet({ [STORAGE_KEYS.QUICK_PRESET]: next });
  return next;
}

export async function getInterestSets() {
  const res = await storageGet([STORAGE_KEYS.INTEREST_SETS]);
  return Array.isArray(res[STORAGE_KEYS.INTEREST_SETS]) ? res[STORAGE_KEYS.INTEREST_SETS] : [];
}

export async function saveInterestSet(setObj) {
  const list = await getInterestSets();
  const now = Date.now();
  const id = setObj.id || `iset_${now}_${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    id,
    name: String(setObj.name || "").trim(),
    interests: Array.isArray(setObj.interests) ? structuredClone(setObj.interests) : [],
    updatedAt: now,
    createdAt: setObj.createdAt || now,
  };
  const idx = list.findIndex((item) => item.id === id);
  if (idx >= 0) list[idx] = entry;
  else list.unshift(entry);
  await storageSet({ [STORAGE_KEYS.INTEREST_SETS]: list });
  return entry;
}

export async function deleteInterestSet(setId) {
  const list = await getInterestSets();
  const next = list.filter((item) => item.id !== setId);
  await storageSet({ [STORAGE_KEYS.INTEREST_SETS]: next });
  return next;
}

export async function exportBackupData() {
  const [settings, templates, rules, schedules, quickPreset, interestSets] = await Promise.all([
    getSettings(),
    getTemplates(),
    getRules(),
    getSchedules(),
    getQuickPreset(),
    getInterestSets(),
  ]);
  const safeSettings = {
    ...settings,
    accessToken: "", // Never export raw Meta Access Token by default
    notifications: {
      ...settings.notifications,
      telegramBotToken: "",
    },
    ai: {
      ...settings.ai,
      geminiApiKey: "",
      openrouterApiKey: "",
      openaiApiKey: "",
    },
  };
  return {
    exportedAt: new Date().toISOString(),
    app: "FBAdsBot",
    version: 2,
    settings: safeSettings,
    templates,
    rules,
    schedules,
    quickPreset,
    interestSets,
  };
}

export async function importBackupData(payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("รูปแบบไฟล์ Backup ไม่ถูกต้อง");
  }
  const updates = {};
  if (Array.isArray(payload.templates)) updates[STORAGE_KEYS.TEMPLATES] = payload.templates;
  if (Array.isArray(payload.rules)) updates[STORAGE_KEYS.RULES] = payload.rules;
  if (Array.isArray(payload.schedules)) updates[STORAGE_KEYS.SCHEDULES] = payload.schedules;
  if (payload.quickPreset && typeof payload.quickPreset === "object") {
    const currentQuick = await getQuickPreset();
    updates[STORAGE_KEYS.QUICK_PRESET] = {
      ...currentQuick,
      ...payload.quickPreset,
      baselineByAccount: {
        ...currentQuick.baselineByAccount,
        ...(payload.quickPreset.baselineByAccount || {}),
      },
      pageByAccount: {
        ...currentQuick.pageByAccount,
        ...(payload.quickPreset.pageByAccount || {}),
      },
      narrow: {
        ...currentQuick.narrow,
        ...(payload.quickPreset.narrow || {}),
      },
    };
  }
  if (Array.isArray(payload.interestSets)) {
    updates[STORAGE_KEYS.INTEREST_SETS] = payload.interestSets;
  }

  if (payload.settings && typeof payload.settings === "object") {
    const current = await getSettings();
    const importedAi = payload.settings.ai || {};
    const mergedAi = mergeAiSettings(current.ai, importedAi);
    mergedAi.geminiApiKey = importedAi.geminiApiKey || current.ai.geminiApiKey;
    mergedAi.openrouterApiKey = importedAi.openrouterApiKey || current.ai.openrouterApiKey;
    mergedAi.openaiApiKey = importedAi.openaiApiKey || current.ai.openaiApiKey;

    updates[STORAGE_KEYS.SETTINGS] = {
      ...current,
      ...payload.settings,
      accessToken: payload.settings.accessToken || current.accessToken,
      notifications: {
        ...current.notifications,
        ...(payload.settings.notifications || {}),
        telegramBotToken:
          payload.settings.notifications?.telegramBotToken ||
          current.notifications.telegramBotToken,
      },
      ai: mergedAi,
    };
  }
  await storageSet(updates);
}

export async function getAutomateState() {
  const res = await storageGet([STORAGE_KEYS.AUTOMATE_STATE]);
  const saved = res[STORAGE_KEYS.AUTOMATE_STATE];
  if (!saved || typeof saved !== "object") {
    return {
      linksText: "",
      code: "",
      dateIso: "",
      jobs: [],
      progressText: "",
    };
  }
  const jobs = Array.isArray(saved.jobs)
    ? saved.jobs.map((job) =>
        job?.status === "running"
          ? { ...job, status: "pending", statusNote: "หยุดชั่วคราว (เปิดหน้าต่างใหม่)" }
          : job
      )
    : [];
  return {
    linksText: String(saved.linksText || ""),
    code: String(saved.code || ""),
    dateIso: String(saved.dateIso || ""),
    jobs,
    progressText: String(saved.progressText || ""),
  };
}

export async function saveAutomateState(state = {}) {
  const payload = {
    linksText: String(state.linksText || ""),
    code: String(state.code || ""),
    dateIso: String(state.dateIso || ""),
    jobs: Array.isArray(state.jobs) ? structuredClone(state.jobs) : [],
    progressText: String(state.progressText || ""),
    updatedAt: Date.now(),
  };
  await storageSet({ [STORAGE_KEYS.AUTOMATE_STATE]: payload });
  return payload;
}
