import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCampaignTitle,
  buildJobsCsv,
  buildProductJobSpec,
  formatDateToDDMMYYYY,
  parseEstimatedAudienceText,
} from "../extension/lib/adsmanager-automator.js";
import {
  askChatCompletions,
  askGemini,
  cleanProductName,
  extractJsonObject,
  suggestTargetingWithAi,
} from "../extension/lib/ai-client.js";
import { DEFAULT_NARROW_TARGETING } from "../extension/lib/constants.js";
import {
  clearMemoryStorage,
  exportBackupData,
  getAutomateState,
  getSettings,
  importBackupData,
  saveAutomateState,
  saveSettings,
} from "../extension/lib/storage.js";
import {
  autoTuneTargeting,
  evaluateReachCriteria,
  resolveCandidateInterests,
} from "../extension/lib/targeting-advisor.js";

test("cleanProductName strips campaign date/copy suffixes", () => {
  assert.equal(
    cleanProductName("กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026 - สำเนา"),
    "กล่องทิชชู่ติดผนัง กันน้ำ"
  );
  assert.equal(
    cleanProductName("ชั้นวางของสแตนเลส/14-12-2026 #2"),
    "ชั้นวางของสแตนเลส"
  );
});

test("extractJsonObject handles plain JSON, markdown fences, prose wrappers, and invalid text", () => {
  const plain = extractJsonObject('{"ageMin":22,"ageMax":50,"keywords":[]}');
  assert.equal(plain.ageMin, 22);

  const fenced = extractJsonObject('```json\n{"ageMin":20,"ageMax":45,"keywords":[{"th":"แต่งบ้าน","en":"Home Decor"}]}\n```');
  assert.equal(fenced.keywords[0].en, "Home Decor");

  const prose = extractJsonObject('วิเคราะห์แล้วได้ดังนี้:\n{"ageMin":25,"ageMax":55,"rationale":"เหมาะกับ {บ้าน}"}\nขอบคุณครับ');
  assert.equal(prose.ageMax, 55);
  assert.equal(prose.rationale, "เหมาะกับ {บ้าน}");

  assert.throws(() => extractJsonObject("ไม่มี JSON เลย"));
});

test("askGemini falls back across models on transient error and stops immediately on fatal key error", async () => {
  const calls = [];
  const transientFetch = async (url) => {
    calls.push(url);
    if (url.includes("gemini-2.5-flash:")) {
      return new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), { status: 429 });
    }
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }),
      { status: 200 }
    );
  };

  const res = await askGemini({
    apiKey: "AIza-test",
    model: "gemini-2.5-flash",
    prompt: "hello",
    fetchImpl: transientFetch,
  });
  assert.equal(res.model, "gemini-2.5-flash-lite");
  assert.equal(calls.length, 2);

  let fatalCalls = 0;
  const fatalFetch = async () => {
    fatalCalls++;
    return new Response(JSON.stringify({ error: { message: "API key not valid" } }), { status: 400 });
  };

  await assert.rejects(
    () => askGemini({ apiKey: "bad", model: "gemini-2.5-flash", prompt: "hello", fetchImpl: fatalFetch }),
    /API key not valid/
  );
  assert.equal(fatalCalls, 1);
});

test("askChatCompletions sends OpenRouter X-Title and OpenAI max_completion_tokens", async () => {
  let seen = null;
  const mockFetch = async (url, init) => {
    seen = { url, headers: init.headers, body: JSON.parse(init.body) };
    return new Response(
      JSON.stringify({
        model: seen.body.model,
        choices: [{ message: { content: '{"ageMin":22,"ageMax":50}' } }],
      }),
      { status: 200 }
    );
  };

  await askChatCompletions({
    provider: "openrouter",
    apiKey: "sk-or-test",
    model: "google/gemini-2.5-flash",
    prompt: "test",
    fetchImpl: mockFetch,
  });
  assert.equal(seen.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(seen.headers["X-Title"], "FBAdsBot");
  assert.equal(seen.headers.Authorization, "Bearer sk-or-test");
  assert.equal(seen.body.temperature, 0.4);

  await askChatCompletions({
    provider: "openai",
    apiKey: "sk-openai-test",
    model: "gpt-4o-mini",
    prompt: "test",
    fetchImpl: mockFetch,
  });
  assert.equal(seen.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(seen.body.max_completion_tokens, 2000);
  assert.equal(seen.body.temperature, undefined);
});

test("suggestTargetingWithAi uses offline Thai heuristic fallback with 5 primary + 5 backup keywords", async () => {
  const res = await suggestTargetingWithAi({
    aiSettings: { provider: "gemini", geminiApiKey: "" },
    productName: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
    postMessage: "จัดระเบียบห้องน้ำ ไม่ต้องเจาะผนัง",
  });
  assert.equal(res.fallbackUsed, true);
  assert.equal(res.source, "heuristic");
  assert.equal(res.ageMin, 22);
  assert.equal(res.ageMax, 50);
  assert.equal(res.gender, 0);
  assert.equal(res.primaryKeywords.length, 5);
  assert.equal(res.backupKeywords.length, 5);
  assert.equal(res.keywords.length, 10);
});

test("adsmanager-automator pure helpers format dates, campaign titles, audience sizes, and job specs", () => {
  assert.equal(formatDateToDDMMYYYY("2026-12-15"), "15-12-2026");
  assert.equal(
    buildCampaignTitle("ไม้ถูพื้น ไม้ม๊อบพร้อมถังรีดน้ำ", "1DEC26FBRAD", "2026-12-15"),
    "ไม้ถูพื้น ไม้ม๊อบพร้อมถังรีดน้ำ/1DEC26FBRAD/15-12-2026"
  );
  const parsed = parseEstimatedAudienceText("ขนาดกลุ่มเป้าหมายโดยประมาณ 23,900,000 - 28,200,000");
  assert.deepEqual(parsed, { lower: 23900000, upper: 28200000, midpoint: 26050000 });

  const job = buildProductJobSpec({
    product: { input_url: "https://s.shopee.co.th/gSOIJE2WZ", title: "Deli ไม้ถูพื้น", image: "https://img/mop.jpg" },
    ai: {
      shortName: "ไม้ถูพื้น ไม้ม๊อบ",
      ageMin: 23,
      ageMax: 55,
      useLuxuryGoods: false,
      primaryKeywords: [{ th: "ทำความสะอาดบ้าน", en: "Housekeeping" }],
      backupKeywords: [{ th: "คอนโดมิเนียม", en: "Condominium" }],
      rationale: "เหมาะกับคนดูแลบ้าน",
      fallbackUsed: true,
    },
    code: "1DEC26FBRAD",
    dateIso: "2026-12-15",
    criteria: { minReach: 15_000_000, maxBudget: 50 },
  });
  assert.equal(job.campaignName, "ไม้ถูพื้น ไม้ม๊อบ/1DEC26FBRAD/15-12-2026");
  assert.equal(job.gender, 0);
  assert.equal(job.maxBudget, 50);
  assert.equal(job.image, "https://img/mop.jpg");

  const csv = buildJobsCsv([job]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"ชื่อสินค้าเดิม","ลิงค์","ชื่อไฟล์+โค้ด+วันที่"'));
  assert.ok(csv.includes('"Deli ไม้ถูพื้น","https://s.shopee.co.th/gSOIJE2WZ","ไม้ถูพื้น ไม้ม๊อบ/1DEC26FBRAD/15-12-2026"'));
});

test("resolveCandidateInterests deduplicates, excludes Layer-1 IDs, and enriches via getInterestSuggestions", async () => {
  const fakeClient = {
    async searchInterests(q) {
      if (q.includes("ห้องน้ำ")) {
        return [
          { id: "6003052988068", name: "ช้อปปิ้งออนไลน์ (Online shopping)", audience_size_upper_bound: 29000000 },
          { id: "101", name: "ห้องน้ำ", audience_size_lower_bound: 4000000, audience_size_upper_bound: 5000000 },
        ];
      }
      return [{ id: "101", name: "ห้องน้ำ", audience_size_lower_bound: 4000000, audience_size_upper_bound: 5000000 }];
    },
    async getInterestSuggestions() {
      return [
        { id: "102", name: "ตกแต่งบ้าน", audience_size_lower_bound: 6000000, audience_size_upper_bound: 8000000 },
      ];
    },
  };

  const candidates = await resolveCandidateInterests(
    fakeClient,
    [{ th: "ห้องน้ำ", en: "Bathroom" }, { th: "แต่งบ้าน", en: "Home Decor" }],
    { excludeIds: ["6003052988068"] }
  );
  assert.deepEqual(
    candidates.map((c) => c.id),
    ["101", "102"]
  );
});

test("autoTuneTargeting tunes UP when too narrow and tunes DOWN when too broad", async () => {
  const pool = [
    { id: "1", name: "A", audience_size_lower_bound: 2_000_000, audience_size_upper_bound: 3_000_000, rank: 0 },
    { id: "2", name: "B", audience_size_lower_bound: 3_000_000, audience_size_upper_bound: 4_000_000, rank: 1 },
    { id: "3", name: "C", audience_size_lower_bound: 4_000_000, audience_size_upper_bound: 5_000_000, rank: 2 },
    { id: "4", name: "D", audience_size_lower_bound: 5_000_000, audience_size_upper_bound: 6_000_000, rank: 3 },
    { id: "5", name: "E", audience_size_lower_bound: 8_000_000, audience_size_upper_bound: 9_000_000, rank: 4 },
    { id: "6", name: "F", audience_size_lower_bound: 14_000_000, audience_size_upper_bound: 16_000_000, rank: 5 },
  ];

  const sumClient = {
    async getReachEstimate(_acc, spec) {
      const ids = (spec.flexible_spec?.[0]?.interests || []).map((x) => x.id);
      const total = ids.reduce((s, id) => {
        const found = pool.find((p) => p.id === id);
        return s + (found ? found.audience_size_upper_bound : 0);
      }, 0);
      return {
        lowerBound: Math.round(total * 0.9),
        upperBound: Math.round(total * 1.1),
        midpoint: total,
        ready: true,
      };
    },
  };

  // Start with targetInterests = 2 -> sum 3M+4M = 7M (< 15M) -> tunes UP to hit 15M-25M
  const upRes = await autoTuneTargeting({
    client: sumClient,
    accountId: "act_1",
    candidates: pool,
    narrow: DEFAULT_NARROW_TARGETING,
    criteria: { minReach: 15_000_000, maxReach: 25_000_000, targetInterests: 2, minInterests: 2, maxInterests: 6 },
  });
  assert.equal(upRes.evaluation.status, "pass");
  assert.ok(upRes.interests.length > 2);

  // Start with targetInterests = 6 -> sum 43M (> 25M) -> tunes DOWN by dropping broadest interests
  const downRes = await autoTuneTargeting({
    client: sumClient,
    accountId: "act_1",
    candidates: pool,
    narrow: DEFAULT_NARROW_TARGETING,
    criteria: { minReach: 15_000_000, maxReach: 25_000_000, targetInterests: 6, minInterests: 2, maxInterests: 6 },
  });
  assert.equal(downRes.evaluation.status, "pass");
  assert.ok(downRes.interests.length < 6);
  assert.equal(evaluateReachCriteria(downRes.estimate, { minReach: 15_000_000, maxReach: 25_000_000 }).status, "pass");
});

test("exportBackupData strips AI API keys and importBackupData preserves existing keys when backup keys are empty", async () => {
  clearMemoryStorage();
  await saveSettings({
    ai: {
      provider: "openrouter",
      geminiApiKey: "AIza-secret",
      openrouterApiKey: "sk-or-secret",
      openaiApiKey: "sk-openai-secret",
      criteria: { minReach: 12_000_000, maxReach: 22_000_000 },
    },
  });

  const exported = await exportBackupData();
  assert.equal(exported.settings.ai.geminiApiKey, "");
  assert.equal(exported.settings.ai.openrouterApiKey, "");
  assert.equal(exported.settings.ai.openaiApiKey, "");
  assert.equal(exported.settings.ai.provider, "openrouter");
  assert.equal(exported.settings.ai.criteria.minReach, 12_000_000);

  await importBackupData(exported);
  const after = await getSettings();
  assert.equal(after.ai.geminiApiKey, "AIza-secret");
  assert.equal(after.ai.openrouterApiKey, "sk-or-secret");
  assert.equal(after.ai.openaiApiKey, "sk-openai-secret");
  assert.equal(after.ai.criteria.minReach, 12_000_000);
});

test("saveAutomateState and getAutomateState persist jobs/inputs and reconcile interrupted running jobs", async () => {
  clearMemoryStorage();
  await saveAutomateState({
    linksText: "https://s.shopee.co.th/W8y60EfrY",
    code: "1DEC26FBRAD",
    dateIso: "2026-12-15",
    progressText: "กำลังทำงาน",
    jobs: [
      { id: "j1", shortName: "ผ้าปูที่นอน", status: "done", selected: true },
      { id: "j2", shortName: "กล่องเก็บไข่", status: "running", selected: true },
    ],
  });

  const loaded = await getAutomateState();
  assert.equal(loaded.linksText, "https://s.shopee.co.th/W8y60EfrY");
  assert.equal(loaded.code, "1DEC26FBRAD");
  assert.equal(loaded.dateIso, "2026-12-15");
  assert.equal(loaded.jobs.length, 2);
  assert.equal(loaded.jobs[0].status, "done");
  assert.equal(loaded.jobs[1].status, "pending");
});
