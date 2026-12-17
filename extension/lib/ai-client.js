/**
 * Multi-provider AI client (Google Gemini, OpenRouter, OpenAI) for Facebook Ads
 * targeting & age suggestion, modeled on VSO_ai's provider + fallback pattern,
 * plus an offline Thai heuristic fallback when no API key is configured.
 */

import {
  AI_PROVIDERS,
  DEFAULT_TARGETING_CRITERIA,
  GEMINI_FALLBACK_MODELS,
} from "./constants.js";

/** Resolve active AI provider, key, and model from saved settings. */
export function resolveAiConfig(aiSettings = {}) {
  const provider = AI_PROVIDERS[aiSettings?.provider] ? aiSettings.provider : "gemini";
  const keyMap = {
    gemini: aiSettings?.geminiApiKey,
    openrouter: aiSettings?.openrouterApiKey,
    openai: aiSettings?.openaiApiKey,
  };
  const modelMap = {
    gemini: aiSettings?.geminiModel,
    openrouter: aiSettings?.openrouterModel,
    openai: aiSettings?.openaiModel,
  };
  const meta = AI_PROVIDERS[provider];
  return {
    provider,
    label: meta.label,
    apiKey: String(keyMap[provider] || "").trim(),
    model: String(modelMap[provider] || "").trim() || meta.defaultModel,
  };
}

/** Return true when HTTP status/message indicates a bad or unauthorized API key. */
export function isFatalKeyError(status, message) {
  return (
    (status === 400 || status === 401 || status === 403) &&
    /api.?key|permission|invalid.*key|unauthorized|forbidden/i.test(String(message || ""))
  );
}

async function readJsonResponse(resp, providerLabel) {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const message = data?.error?.message || data?.message || `${providerLabel} API HTTP ${resp.status}`;
    const err = new Error(`${providerLabel}: ${message}`);
    err.status = resp.status;
    err.fatal = isFatalKeyError(resp.status, message);
    throw err;
  }
  return data;
}

async function askGeminiOnce({ apiKey, model, prompt, signal, fetchImpl = globalThis.fetch }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 2048 },
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const message = data?.error?.message || data?.message || `Gemini API HTTP ${resp.status}`;
    const err = new Error(`Gemini (${model}): ${message}`);
    err.status = resp.status;
    err.fatal = isFatalKeyError(resp.status, message);
    throw err;
  }
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p?.text || "")
    .join("")
    .trim();
  if (!text) {
    throw new Error(`Gemini (${model}) ไม่ได้ส่งผลลัพธ์กลับมา`);
  }
  return text;
}

/** Call Google Gemini with automatic model fallback on transient/quota errors. */
export async function askGemini({ apiKey, model, prompt, signal, fetchImpl = globalThis.fetch }) {
  const initialModel = String(model || "").trim() || AI_PROVIDERS.gemini.defaultModel;
  const candidates = [
    initialModel,
    ...GEMINI_FALLBACK_MODELS.filter((m) => m !== initialModel),
  ];
  let lastError = null;
  for (const m of candidates) {
    try {
      const text = await askGeminiOnce({ apiKey, model: m, prompt, signal, fetchImpl });
      return { text, model: m };
    } catch (err) {
      if (signal?.aborted || err?.fatal) throw err;
      lastError = err;
    }
  }
  throw lastError || new Error("Gemini: ทุกโมเดลไม่พร้อมใช้งานในขณะนี้");
}

/** Call OpenRouter or OpenAI Chat Completions API. */
export async function askChatCompletions({
  provider,
  apiKey,
  model,
  prompt,
  signal,
  fetchImpl = globalThis.fetch,
}) {
  const isOpenAI = provider === "openai";
  const endpoint = isOpenAI
    ? "https://api.openai.com/v1/chat/completions"
    : "https://openrouter.ai/api/v1/chat/completions";
  const meta = AI_PROVIDERS[isOpenAI ? "openai" : "openrouter"];
  const useModel = String(model || "").trim() || meta.defaultModel;

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
  if (!isOpenAI) {
    headers["X-Title"] = "FBAdsBot";
  }

  const body = {
    model: useModel,
    messages: [{ role: "user", content: prompt }],
  };
  // OpenAI reasoning models reject `temperature` / `max_tokens`.
  if (isOpenAI) {
    body.max_completion_tokens = 2000;
  } else {
    body.temperature = 0.4;
    body.max_tokens = 2048;
  }

  const resp = await fetchImpl(endpoint, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify(body),
  });
  const data = await readJsonResponse(resp, meta.label);
  const content = data?.choices?.[0]?.message?.content;
  const text = (Array.isArray(content)
    ? content.map((c) => c?.text || "").join("")
    : String(content || "")
  ).trim();
  if (!text) {
    throw new Error(`${meta.label} ไม่ได้ส่งผลลัพธ์กลับมา`);
  }
  return { text, model: data?.model || useModel };
}

/** Extract the first valid JSON object from AI output (plain or markdown-fenced). */
export function extractJsonObject(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  if (!cleaned) {
    throw new Error("คำตอบจาก AI ว่างเปล่า");
  }

  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === "object" && !Array.isArray(direct)) {
      return direct;
    }
  } catch {
    // Fall through to balanced-brace extraction
  }

  const startIdx = cleaned.indexOf("{");
  if (startIdx >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = startIdx; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          const candidate = cleaned.slice(startIdx, i + 1);
          try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              return parsed;
            }
          } catch {
            break;
          }
        }
      }
    }
  }

  throw new Error("ไม่สามารถแปลงคำตอบของ AI เป็น JSON สำหรับกลุ่มเป้าหมายได้");
}

/** Strip campaign tracking/date/copy suffixes to isolate the product title. */
export function cleanProductName(rawName) {
  let clean = String(rawName || "").trim();
  if (!clean) return "";
  clean = clean
    .replace(/(?:\s*-\s*สำเนา(?:\s+\d+)?)+$/i, "")
    .replace(/\s+#\d+$/i, "")
    .trim();
  if (clean.includes("/")) {
    const parts = clean.split("/").map((p) => p.trim()).filter(Boolean);
    const keep = [];
    for (const part of parts) {
      if (
        /^\d{1,2}[A-Z]{3}\d{2}[A-Z0-9]*$/i.test(part) ||
        /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(part)
      ) {
        break;
      }
      keep.push(part);
    }
    if (keep.length > 0) {
      clean = keep.join(" / ");
    }
  }
  return clean.trim();
}

function clampAge(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(18, Math.min(65, Math.round(num)));
}

function normalizeKeywords(rawKeywords) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(rawKeywords) ? rawKeywords : []) {
    let th = "";
    let en = "";
    if (typeof item === "string") {
      th = item.trim();
      en = item.trim();
    } else if (item && typeof item === "object") {
      th = String(item.th || item.thai || item.keyword || item.name || "").trim();
      en = String(item.en || item.english || th).trim();
      if (!th && en) th = en;
    }
    if (!th && !en) continue;
    const key = `${th.toLowerCase()}|${en.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ th: th || en, en: en || th });
  }
  return out;
}

export function buildTargetingPrompt({
  productName = "",
  postMessage = "",
  linkUrl = "",
  extraContext = "",
  criteria = DEFAULT_TARGETING_CRITERIA,
  customPrompt = "",
  narrowEnabled = true,
} = {}) {
  const minM = Math.round((Number(criteria?.minReach) || DEFAULT_TARGETING_CRITERIA.minReach) / 1_000_000);
  const maxM = Math.round((Number(criteria?.maxReach) || DEFAULT_TARGETING_CRITERIA.maxReach) / 1_000_000);
  const targetCnt = Number(criteria?.targetInterests) || DEFAULT_TARGETING_CRITERIA.targetInterests;
  const cleanTitle = cleanProductName(productName);

  const lines = [
    "คุณคือผู้เชี่ยวชาญการยิงแอด Facebook (Meta Ads) ในประเทศไทย เน้นสินค้า Affiliate / E-commerce",
    "วิเคราะห์ข้อมูลสินค้าด้านล่าง แล้วแนะนำชื่อสินค้าแบบสั้น ช่วงอายุ และคำค้น 'ความสนใจ (Detailed Targeting Interests)' สำหรับชั้นที่ 1",
    "",
    "กฎสำคัญ:",
    "- ตอบกลับเป็น JSON Object เดียวเท่านั้น (ห้ามใส่คำอธิบายนอก JSON)",
    "- shortName: ชื่อสินค้าภาษาไทยแบบสั้นกระชับสำหรับตั้งชื่อแคมเปญ (ไม่เกิน 40 ตัวอักษร เช่น 'ไม้ถูพื้น ไม้ม๊อบพร้อมถังรีดน้ำ')",
    "- primaryKeywords: คำค้นหลัก **5 คำ** ที่ตรงกับผู้ซื้อสินค้านี้มากที่สุด",
    "- backupKeywords: คำค้นสำรอง **5 คำ** ที่ใกล้เคียง/กว้างขึ้น สำหรับใช้เติมถ้าคำหลักหาไม่เจอใน Facebook หรือขนาดกลุ่มยังไม่ถึง 15 ล้านคน",
    "- แต่ละคำต้องมีทั้งภาษาไทย (th) และภาษาอังกฤษสั้นๆ ที่มีอยู่จริงใน Meta Interest Search (en)",
    narrowEnabled
      ? "- ห้ามใส่ 'ช้อปปิ้งออนไลน์ / Online shopping' หรือ 'นักช้อปที่มีส่วนร่วม / Engaged shoppers' ในชั้นที่ 1 เพราะระบบล็อกไว้ในชั้นที่ 2 แล้ว"
      : "- สามารถใส่ความสนใจผู้ซื้อออนไลน์ที่เกี่ยวข้องได้",
    "- useLuxuryGoods: true เฉพาะสินค้าแบรนด์เนม/แฟชั่นหรู/เครื่องประดับ/น้ำหอม/ของแต่งบ้านหรู นอกนั้นให้เป็น false",
    "- ageMin และ ageMax ต้องอยู่ระหว่าง 18-65 และ ageMin <= ageMax",
    "- gender: ใช้ 0 เสมอ (ทุกเพศ)",
    "",
    "รูปแบบ JSON ที่ต้องการ:",
    JSON.stringify(
      {
        shortName: "ชื่อสินค้าแบบสั้น",
        ageMin: 23,
        ageMax: 55,
        gender: 0,
        useLuxuryGoods: false,
        primaryKeywords: [{ th: "การดูแลทำความสะอาดบ้าน", en: "Housekeeping" }],
        backupKeywords: [{ th: "การปรับปรุงบ้าน", en: "Home improvement" }],
        rationale: "เหตุผลภาษาไทยกระชับ 1-2 ประโยค",
      },
      null,
      2
    ),
  ];

  if (String(customPrompt || "").trim()) {
    lines.push("", `คำสั่งเพิ่มเติมจากผู้ใช้:\n${String(customPrompt).trim()}`);
  }

  lines.push(
    "",
    "ข้อมูลสินค้าสำหรับวิเคราะห์:",
    JSON.stringify(
      {
        productName: cleanTitle || productName,
        postMessage: String(postMessage || "").slice(0, 1200),
        linkUrl: String(linkUrl || "").slice(0, 300),
        extraContext: String(extraContext || "").slice(0, 500),
      },
      null,
      2
    )
  );

  return lines.join("\n");
}

const HEURISTIC_NICHES = [
  {
    re: /แม่และเด็ก|ผ้าอ้อม|นมผง|ของเล่น|เด็ก\s*\d|ขวบ|baby|kid|toddler|parent/i,
    ageMin: 23,
    ageMax: 45,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดแม่และเด็ก โฟกัสผู้ปกครองและครอบครัวรุ่นใหม่วัย 23-45 ปี",
    keywords: [
      { th: "การเลี้ยงลูก", en: "Parenting" },
      { th: "เสื้อผ้าเด็ก", en: "Children's clothing" },
      { th: "แม่และเด็ก", en: "Motherhood" },
      { th: "ครอบครัว", en: "Family" },
      { th: "สินค้าสำหรับเด็ก", en: "Baby products" },
      { th: "สินค้าในครัวเรือน", en: "Household goods" },
      { th: "การดูแลทำความสะอาดบ้าน", en: "Housekeeping" },
      { th: "ของแต่งบ้าน", en: "Home decor" },
    ],
  },
  {
    re: /ผ้าปูที่นอน|ผ้านวม|ผ้าห่ม|หมอน|ผ้าเช็ดตัว|ห้องนอน|bedding|mattress|pillow|blanket|towel/i,
    ageMin: 22,
    ageMax: 52,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดเครื่องนอนและห้องนอน เน้นคนแต่งบ้าน อยู่คอนโด และดูแลบ้านวัย 22-52 ปี",
    keywords: [
      { th: "ห้องนอน", en: "Bedroom" },
      { th: "เครื่องนอน", en: "Bedding" },
      { th: "ของแต่งบ้าน", en: "Home decor" },
      { th: "สินค้าในครัวเรือน", en: "Household goods" },
      { th: "คอนโดมิเนียม", en: "Condominium" },
      { th: "การออกแบบภายใน", en: "Interior design" },
      { th: "เฟอร์นิเจอร์", en: "Furniture" },
      { th: "การดูแลทำความสะอาดบ้าน", en: "Housekeeping" },
    ],
  },
  {
    re: /รองเท้า|sneakers|shoes|mary jane|ผ้าใบ/i,
    ageMin: 18,
    ageMax: 44,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดรองเท้าและแฟชั่น เน้นกลุ่มวัยรุ่นและวัยทำงานที่ชอบแต่งตัว",
    keywords: [
      { th: "รองเท้า", en: "Shoes" },
      { th: "รองเท้าผ้าใบ", en: "Sneakers" },
      { th: "แฟชั่นผู้หญิง", en: "Women's fashion" },
      { th: "เสื้อผ้าและเครื่องแต่งกาย", en: "Clothing" },
      { th: "แฟชั่นและเสื้อผ้า", en: "Fashion" },
      { th: "เครื่องสำอางและความงาม", en: "Beauty" },
      { th: "การท่องเที่ยว", en: "Travel" },
    ],
  },
  {
    re: /ปลั๊กไฟ|ปลั๊กพ่วง|หลอดไฟ|เทปซีล|เทปนาโน|สเปรย์กันรั่ว|กันซึม|ทำสวน|เก้าอี้มีล้อ|เลื่อย|ปั๊ม|hardware|led|tool|seal/i,
    ageMin: 24,
    ageMax: 55,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดอุปกรณ์ปรับปรุงบ้านและช่าง เน้นเจ้าของบ้าน คอนโด และสาย DIY",
    keywords: [
      { th: "การปรับปรุงบ้าน", en: "Home improvement" },
      { th: "สินค้าในครัวเรือน", en: "Household goods" },
      { th: "บ้านและสวน", en: "Home and garden" },
      { th: "ของแต่งบ้าน", en: "Home decor" },
      { th: "คอนโดมิเนียม", en: "Condominium" },
      { th: "อุปกรณ์อิเล็กทรอนิกส์", en: "Consumer electronics" },
      { th: "ฮาร์ดแวร์", en: "Hardware" },
    ],
  },
  {
    re: /ห้องน้ำ|ทิชชู่|ฝักบัว|ชักโครก|อ่างล้าง|ติดผนัง|แต่งบ้าน|เฟอร์นิเจอร์|คอนโด|จัดระเบียบ|ชั้นวาง|ตะกร้า|น้ำยาซักผ้า|ปรับผ้านุ่ม|ไม้กวาด|กำจัดไรฝุ่น|จุลินทรีย์|พรมเช็ดเท้า|ถุงหอม|ของใช้ในบ้าน|bathroom|decor|home|storage|shelf|laundry/i,
    ageMin: 22,
    ageMax: 50,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดของใช้ในบ้าน/ห้องน้ำ เน้นกลุ่มคนแต่งบ้าน อยู่คอนโด และดูแลบ้านในวัยทำงาน 22-50 ปี",
    keywords: [
      { th: "การออกแบบภายใน", en: "Interior design" },
      { th: "ห้องน้ำ", en: "Bathroom" },
      { th: "การดูแลทำความสะอาดบ้าน", en: "Housekeeping" },
      { th: "คอนโดมิเนียม", en: "Condominium" },
      { th: "การตกแต่งบ้านและเฟอร์นิเจอร์", en: "Home Decor" },
      { th: "การจัดเก็บและจัดระเบียบบ้าน", en: "Home Organization" },
      { th: "อุปกรณ์ปรับปรุงบ้าน", en: "Home Improvement" },
      { th: "เครื่องใช้ในครัวเรือน", en: "Household Goods" },
    ],
  },
  {
    re: /ครัว|หม้อ|กระทะ|ทำอาหาร|เครื่องปั่น|แก้ว|จาน|ชาม|กาแฟ|คาเฟ่|kitchen|cook|coffee|cafe/i,
    ageMin: 22,
    ageMax: 52,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดครัวเรือน/เครื่องดื่ม เน้นผู้ชอบทำอาหาร แม่บ้าน และสายคาเฟ่วัย 22-52 ปี",
    keywords: [
      { th: "ห้องครัว", en: "Kitchen" },
      { th: "การตกแต่งบ้านและเฟอร์นิเจอร์", en: "Home Decor" },
      { th: "กาแฟและคาเฟ่", en: "Coffee" },
      { th: "อาหารและเครื่องดื่ม", en: "Food & Drink" },
      { th: "เครื่องใช้ในครัวเรือน", en: "Household Goods" },
      { th: "การจัดเก็บและจัดระเบียบบ้าน", en: "Home Organization" },
      { th: "การดูแลทำความสะอาดบ้าน", en: "Housekeeping" },
      { th: "อุปกรณ์ปรับปรุงบ้าน", en: "Home Improvement" },
    ],
  },
  {
    re: /เซรั่ม|ครีม|กันแดด|ลิป|แป้ง|เมคอัพ|แต่งหน้า|ผิว|สกินแคร์|ความงาม|beauty|skincare|cosmetic|serum|lipstick/i,
    ageMin: 20,
    ageMax: 45,
    gender: 2,
    rationale: "วิเคราะห์จากสินค้าหมวดความงาม/สกินแคร์ โฟกัสผู้ดูแลผิวพรรณและเครื่องสำอางช่วงวัย 20-45 ปี",
    keywords: [
      { th: "Skincare", en: "Skin care" },
      { th: "เครื่องสำอางและความงาม", en: "Beauty & Cosmetics" },
      { th: "สุขภาพและความเป็นอยู่ที่ดี", en: "Health & Wellness" },
      { th: "แฟชั่นและเสื้อผ้า", en: "Fashion" },
      { th: "อาหารเสริมและวิตามิน", en: "Dietary Supplements" },
      { th: "กาแฟและคาเฟ่", en: "Coffee" },
    ],
  },
  {
    re: /เสื้อ|กางเกง|กระโปรง|เดรส|รองเท้า|กระเป๋า|แฟชั่น|นาฬิกา|แว่น|dress|shirt|shoes|bag|fashion/i,
    ageMin: 20,
    ageMax: 45,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดแฟชั่น/เครื่องแต่งกาย เน้นกลุ่มชอบแต่งตัวและไลฟ์สไตล์วัย 20-45 ปี",
    keywords: [
      { th: "แฟชั่นและเสื้อผ้า", en: "Fashion & Clothing" },
      { th: "เครื่องสำอางและความงาม", en: "Beauty & Cosmetics" },
      { th: "กาแฟและคาเฟ่", en: "Coffee" },
      { th: "การท่องเที่ยว", en: "Travel" },
      { th: "สุขภาพและความเป็นอยู่ที่ดี", en: "Health & Wellness" },
    ],
  },
  {
    re: /แมว|หมา|สุนัข|สัตว์เลี้ยง|อาหารเม็ด|ทรายแมว|pet|cat|dog/i,
    ageMin: 22,
    ageMax: 50,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดสัตว์เลี้ยง โฟกัสเจ้าของสุนัข/แมวและคนรักสัตว์ในบ้านหรือคอนโด",
    keywords: [
      { th: "สัตว์เลี้ยงและสุนัขแมว", en: "Pets" },
      { th: "คอนโดมิเนียม", en: "Condominium" },
      { th: "การดูแลทำความสะอาดบ้าน", en: "Housekeeping" },
      { th: "การตกแต่งบ้านและเฟอร์นิเจอร์", en: "Home Decor" },
      { th: "เครื่องใช้ในครัวเรือน", en: "Household Goods" },
    ],
  },
  {
    re: /แม่และเด็ก|ผ้าอ้อม|นมผง|ของเล่น|เด็ก|baby|kid|parent/i,
    ageMin: 23,
    ageMax: 44,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดแม่และเด็ก โฟกัสครอบครัวรุ่นใหม่และผู้ปกครองวัย 23-44 ปี",
    keywords: [
      { th: "แม่และเด็ก", en: "Parenting" },
      { th: "เครื่องใช้ในครัวเรือน", en: "Household Goods" },
      { th: "สุขภาพและความเป็นอยู่ที่ดี", en: "Health & Wellness" },
      { th: "การดูแลทำความสะอาดบ้าน", en: "Housekeeping" },
      { th: "การตกแต่งบ้านและเฟอร์นิเจอร์", en: "Home Decor" },
    ],
  },
  {
    re: /รถ|ยนต์|มอเตอร์ไซค์|หมวกกันน็อค|ล้างรถ|กล้องติดรถ|car|auto|motor/i,
    ageMin: 22,
    ageMax: 54,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดยานยนต์และอุปกรณ์เสริม เน้นเจ้าของรถวัย 22-54 ปี",
    keywords: [
      { th: "รถยนต์และอุปกรณ์แต่งรถ", en: "Automobiles" },
      { th: "อิเล็กทรอนิกส์และแก็ดเจ็ต", en: "Consumer Electronics" },
      { th: "อุปกรณ์ปรับปรุงบ้าน", en: "Home Improvement" },
      { th: "การท่องเที่ยว", en: "Travel" },
    ],
  },
  {
    re: /วิตามิน|อาหารเสริม|คอลลาเจน|โปรตีน|ลดน้ำหนัก|สุขภาพ|ฟิตเนส|ออกกำลัง|supplement|vitamin|fitness|health/i,
    ageMin: 24,
    ageMax: 52,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดสุขภาพและอาหารเสริม เน้นกลุ่มใส่ใจสุขภาพและการออกกำลังกายวัย 24-52 ปี",
    keywords: [
      { th: "สุขภาพและความเป็นอยู่ที่ดี", en: "Health & Wellness" },
      { th: "อาหารเสริมและวิตามิน", en: "Dietary Supplements" },
      { th: "ออกกำลังกายและฟิตเนส", en: "Physical fitness" },
      { th: "Skincare", en: "Skin care" },
      { th: "อาหารและเครื่องดื่ม", en: "Food & Drink" },
    ],
  },
  {
    re: /พัดลม|สายชาร์จ|หูฟัง|ลำโพง|มือถือ|พาวเวอร์แบงค์|ไฟฉาย|โคมไฟ|gadget|phone|charger|usb|led/i,
    ageMin: 20,
    ageMax: 48,
    gender: 0,
    rationale: "วิเคราะห์จากสินค้าหมวดแก็ดเจ็ตและอิเล็กทรอนิกส์ เน้นกลุ่มผู้ใช้สมาร์ทโฟนและของใช้สะดวกสบาย",
    keywords: [
      { th: "สมาร์ทโฟนและอุปกรณ์เสริม", en: "Mobile phone" },
      { th: "อิเล็กทรอนิกส์และแก็ดเจ็ต", en: "Consumer Electronics" },
      { th: "เครื่องใช้ในครัวเรือน", en: "Household Goods" },
      { th: "การตกแต่งบ้านและเฟอร์นิเจอร์", en: "Home Decor" },
      { th: "การท่องเที่ยว", en: "Travel" },
    ],
  },
];

/** Deterministic offline/no-API-key heuristic targeting suggestion (5 primary + 5 backup). */
export function buildHeuristicTargetingSuggestion({
  productName = "",
  postMessage = "",
  extraContext = "",
} = {}) {
  const cleanTitle = cleanProductName(productName).slice(0, 42).trim() || "สินค้าแนะนำ";
  const combinedText = `${cleanProductName(productName)} ${postMessage} ${extraContext}`.trim();
  const matched = HEURISTIC_NICHES.find((rule) => rule.re.test(combinedText));

  const fallbackPool = [
    { th: "เครื่องใช้ในครัวเรือน", en: "Household goods" },
    { th: "การตกแต่งบ้าน", en: "Home decor" },
    { th: "บ้านและสวน", en: "Home and garden" },
    { th: "การปรับปรุงบ้าน", en: "Home improvement" },
    { th: "คอนโดมิเนียม", en: "Condominium" },
    { th: "การออกแบบภายใน", en: "Interior design" },
    { th: "ห้องครัว", en: "Kitchen" },
    { th: "สุขภาพและความเป็นอยู่ที่ดี", en: "Health & wellness" },
    { th: "แฟชั่นและเสื้อผ้า", en: "Fashion & clothing" },
    { th: "อาหารและเครื่องดื่ม", en: "Food & drink" },
  ];

  const baseList = matched ? matched.keywords.map((k) => ({ ...k })) : [];
  const merged = [...baseList];
  for (const fb of fallbackPool) {
    if (merged.length >= 10) break;
    if (!merged.some((m) => m.en.toLowerCase() === fb.en.toLowerCase())) {
      merged.push(fb);
    }
  }

  const primaryKeywords = merged.slice(0, 5);
  const backupKeywords = merged.slice(5, 10);
  const useLuxuryGoods = /หรู|แบรนด์เนม|นาฬิกา|น้ำหอม|จิวเวลรี่|เครื่องประดับ|luxury|perfume|jewelry/i.test(combinedText);

  return {
    shortName: cleanTitle,
    ageMin: matched ? matched.ageMin : 22,
    ageMax: matched ? matched.ageMax : 50,
    gender: 0,
    useLuxuryGoods,
    primaryKeywords,
    backupKeywords,
    keywords: [...primaryKeywords, ...backupKeywords],
    rationale: matched
      ? matched.rationale
      : "ใช้กลุ่มความสนใจยอดนิยมสำหรับสินค้าทั่วไปในไทยช่วงอายุ 22-50 ปี (ตั้งค่า Gemini หรือ OpenRouter API Key เพื่อวิเคราะห์เชิงลึกได้)",
    source: "heuristic",
    model: "local-rules",
    fallbackUsed: true,
  };
}

/** Suggest shortName, age, 5 primary + 5 backup interests using Gemini, OpenRouter, or OpenAI. */
export async function suggestTargetingWithAi({
  aiSettings = {},
  productName = "",
  postMessage = "",
  linkUrl = "",
  extraContext = "",
  criteria = DEFAULT_TARGETING_CRITERIA,
  narrowEnabled = true,
  signal,
  fetchImpl = globalThis.fetch,
} = {}) {
  const cfg = resolveAiConfig(aiSettings);
  if (!cfg.apiKey) {
    return buildHeuristicTargetingSuggestion({ productName, postMessage, extraContext, criteria });
  }

  const prompt = buildTargetingPrompt({
    productName,
    postMessage,
    linkUrl,
    extraContext,
    criteria,
    customPrompt: aiSettings?.customPrompt,
    narrowEnabled,
  });

  const result =
    cfg.provider === "gemini"
      ? await askGemini({ apiKey: cfg.apiKey, model: cfg.model, prompt, signal, fetchImpl })
      : await askChatCompletions({
          provider: cfg.provider,
          apiKey: cfg.apiKey,
          model: cfg.model,
          prompt,
          signal,
          fetchImpl,
        });

  const parsed = extractJsonObject(result.text);
  const ageMin = clampAge(parsed.ageMin ?? parsed.age_min, 22);
  const rawAgeMax = clampAge(parsed.ageMax ?? parsed.age_max, 50);
  const ageMax = Math.max(ageMin, rawAgeMax);

  const primaryRaw = normalizeKeywords(parsed.primaryKeywords || parsed.primary || []);
  const backupRaw = normalizeKeywords(parsed.backupKeywords || parsed.backup || []);
  const allRaw = normalizeKeywords([
    ...primaryRaw,
    ...backupRaw,
    ...(Array.isArray(parsed.keywords) ? parsed.keywords : []),
    ...(Array.isArray(parsed.interests) ? parsed.interests : []),
  ]);

  if (allRaw.length === 0) {
    throw new Error(`${cfg.label} ไม่ได้ส่งคำค้นความสนใจ (keywords) กลับมา`);
  }

  const primaryKeywords = (primaryRaw.length > 0 ? primaryRaw : allRaw).slice(0, 5);
  const primarySet = new Set(primaryKeywords.map((k) => k.en.toLowerCase()));
  const backupKeywords = (
    backupRaw.length > 0
      ? backupRaw
      : allRaw.filter((k) => !primarySet.has(k.en.toLowerCase()))
  ).slice(0, 5);
  const keywords = [...primaryKeywords, ...backupKeywords];

  const shortName =
    cleanProductName(parsed.shortName || parsed.productName || productName).slice(0, 45).trim() ||
    cleanProductName(productName);

  return {
    shortName,
    ageMin,
    ageMax,
    gender: 0,
    useLuxuryGoods: Boolean(parsed.useLuxuryGoods),
    primaryKeywords,
    backupKeywords,
    keywords,
    rationale: String(parsed.rationale || parsed.reason || "").trim(),
    source: cfg.provider,
    model: result.model,
    fallbackUsed: false,
  };
}

/** Verify the configured AI provider & key by running a tiny sample product analysis. */
export async function testAiConnection(aiSettings = {}, { signal, fetchImpl = globalThis.fetch } = {}) {
  const cfg = resolveAiConfig(aiSettings);
  if (!cfg.apiKey) {
    throw new Error(`กรุณาใส่ API Key ของ ${cfg.label} ก่อนทดสอบ`);
  }
  const sample = await suggestTargetingWithAi({
    aiSettings,
    productName: "กล่องทิชชู่ติดผนัง กันน้ำ",
    postMessage: "จัดระเบียบห้องน้ำและครัว ไม่ต้องเจาะผนัง",
    criteria: aiSettings?.criteria || DEFAULT_TARGETING_CRITERIA,
    narrowEnabled: true,
    signal,
    fetchImpl,
  });
  return {
    ok: true,
    provider: cfg.provider,
    label: cfg.label,
    model: sample.model,
    sample,
  };
}
