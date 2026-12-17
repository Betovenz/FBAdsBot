/**
 * Quick Affiliate Launcher View:
 * Clones the user's exact Affiliate baseline campaign (preserving Manual Placements,
 * Ad Transparency, IG=Page, Attribution) or builds fresh from Traffic CBO ฿50 preset,
 * updating only the 5-6 changing fields: Name, Page, Post ID, CTA + Link, Layer-0 Interests, Age.
 */

import {
  AFFILIATE_BASELINE_DEFAULTS,
  AI_PROVIDERS,
  CTA_TYPES,
  DEFAULT_NARROW_TARGETING,
  DEFAULT_TARGETING_CRITERIA,
} from "../../lib/constants.js";
import { formatCurrency, toMinorUnits } from "../../lib/currency.js";
import { getAdsClient } from "../../lib/meta-api.js";
import {
  buildAdPayload,
  buildAdSetPayload,
  buildCampaignPayload,
  buildCreativePayload,
  buildPostRepublishFallbackCreative,
  buildQuickFreshSpec,
  formatAutoCampaignName,
  formatDuplicateCampaignName,
  mergeClonedTargeting,
  validateQuickCloneSpec,
} from "../../lib/payload-builder.js";
import {
  fetchShopeeProductInfo,
  splitProductLinks,
  summarizeProductForAi,
} from "../../lib/shopee.js";
import {
  appendLog,
  deleteInterestSet,
  getInterestSets,
  getQuickPreset,
  saveInterestSet,
  saveQuickPreset,
} from "../../lib/storage.js";
import {
  buildTargetingForEstimate,
  evaluateReachCriteria,
  normalizeCriteria,
  runAiTargetingAdvisor,
} from "../../lib/targeting-advisor.js";
import {
  debounce,
  escapeHtml,
  formatInt,
  renderReachEstimateBox,
  showModal,
  showToast,
} from "../../lib/ui-utils.js";

const quickState = {
  form: {
    baseName: "",
    existingPostId: "",
    ctaType: AFFILIATE_BASELINE_DEFAULTS.ctaType,
    linkUrl: "",
    interests: [],
    ageMin: AFFILIATE_BASELINE_DEFAULTS.ageMin,
    ageMax: AFFILIATE_BASELINE_DEFAULTS.ageMax,
    dailyBudget: "",
    status: AFFILIATE_BASELINE_DEFAULTS.status,
    totalCampaigns: AFFILIATE_BASELINE_DEFAULTS.totalCampaigns,
    copyNamingMode: AFFILIATE_BASELINE_DEFAULTS.copyNamingMode,
    urlTags: "",
  },
  preset: null,
  interestSets: [],
  interestResults: [],
  queue: [],
  baselineBundle: null,
  launching: false,
  initializedForAccount: "",
  aiBusy: false,
  reachBusy: false,
  reachEstimate: null,
  reachEval: null,
  reachStale: false,
  aiResult: null,
  aiExtraContext: "",
  criteria: null,
  linksText: "",
  linksBusy: false,
  linksStatusHtml: "",
  linksStatusClass: "hidden",
};

function todaySlashDate() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

/**
 * Create an AdCreative with automatic fallback to object_story_spec when Meta rejects
 * attaching a CTA button directly onto an already-published object_story_id.
 */
export async function createCreativeWithOptionalCtaFallback(
  client,
  accountId,
  adSpec,
  uploadedMedia = {},
  { autoFallback = true } = {}
) {
  const crPayload = buildCreativePayload(adSpec, uploadedMedia);
  try {
    const res = await client.createCreative(accountId, crPayload);
    return { id: res.id, method: "direct", warning: "" };
  } catch (directErr) {
    const isExistingWithCta =
      adSpec?.creative?.mode === "existing_post" &&
      crPayload.call_to_action &&
      typeof client.getPostDetails === "function";

    if (!isExistingWithCta) {
      throw directErr;
    }

    if (autoFallback) {
      try {
        const postDetails = await client.getPostDetails(
          adSpec.creative.pageId,
          adSpec.creative.existingPostId
        );
        if (postDetails && (postDetails.videoId || postDetails.fullPicture || postDetails.message)) {
          const fallbackPayload = buildPostRepublishFallbackCreative(adSpec, postDetails);
          const fallbackRes = await client.createCreative(accountId, fallbackPayload);
          return {
            id: fallbackRes.id,
            method: "fallback_spec",
            warning: "ใช้โหมดสร้างปุ่ม CTA ผ่านข้อมูลโพสต์ (Fallback) เนื่องจาก Meta ไม่อนุญาตแก้ไขปุ่มบนโพสต์เดิมโดยตรง",
          };
        }
      } catch {
        // Fall through to pure object_story_id attempt below
      }
    }

    // Last resort: attach existing post without overriding CTA
    const purePayload = buildCreativePayload({
      ...adSpec,
      creative: { ...adSpec.creative, attachCtaOnExistingPost: false },
    }, uploadedMedia);
    const pureRes = await client.createCreative(accountId, purePayload);
    return {
      id: pureRes.id,
      method: "pure_post_no_cta",
      warning: `สร้างโฆษณาด้วยโพสต์เดิมสำเร็จ แต่ Meta ปฏิเสธการแทรกปุ่ม CTA (${directErr.message}) — กรุณาตรวจปุ่มใน Ads Manager`,
    };
  }
}

function getSelectedBaselineId(assets) {
  const accId = quickState.initializedForAccount;
  const saved = quickState.preset?.baselineByAccount?.[accId];
  if (saved && assets.campaigns.some((c) => c.id === saved)) return saved;
  const trafficCamp = assets.campaigns.find((c) => c.objective === "OUTCOME_TRAFFIC");
  return trafficCamp?.id || assets.campaigns[0]?.id || "";
}

function getSelectedPageId(assets) {
  const accId = quickState.initializedForAccount;
  const saved = quickState.preset?.pageByAccount?.[accId];
  if (saved && assets.pages.some((p) => p.id === saved)) return saved;
  return assets.pages[0]?.id || "";
}

async function ensureQuickDataLoaded(ctx, assets) {
  const [preset, interestSets] = await Promise.all([
    getQuickPreset(),
    getInterestSets(),
  ]);
  quickState.preset = preset;
  quickState.interestSets = interestSets;

  if (quickState.initializedForAccount !== ctx.accountId) {
    quickState.initializedForAccount = ctx.accountId;
    quickState.baselineBundle = null;
    quickState.criteria = normalizeCriteria(ctx.settings?.ai?.criteria || DEFAULT_TARGETING_CRITERIA);
    quickState.form.ctaType = preset.defaultCtaType || AFFILIATE_BASELINE_DEFAULTS.ctaType;
    quickState.form.totalCampaigns = preset.defaultTotalCampaigns || AFFILIATE_BASELINE_DEFAULTS.totalCampaigns;
    quickState.form.copyNamingMode = preset.copyNamingMode || AFFILIATE_BASELINE_DEFAULTS.copyNamingMode;

    const chosenPage = getSelectedPageId(assets);
    if (chosenPage) {
      const client = getAdsClient(ctx.settings);
      assets.pagePosts = await client.getPagePosts(chosenPage).catch(() => []);
    }
  }
}

function buildQuickSpecFromForm(assets) {
  const preset = quickState.preset || {};
  return {
    launchMethod: preset.launchMethod || "clone_baseline",
    baselineCampaignId: getSelectedBaselineId(assets),
    pageId: getSelectedPageId(assets),
    baseName: quickState.form.baseName.trim(),
    existingPostId: quickState.form.existingPostId.trim(),
    ctaType: quickState.form.ctaType,
    linkUrl: quickState.form.linkUrl.trim(),
    urlTags: quickState.form.urlTags.trim(),
    interests: structuredClone(quickState.form.interests),
    narrow: structuredClone(preset.narrow || DEFAULT_NARROW_TARGETING),
    ageMin: Number(quickState.form.ageMin),
    ageMax: Number(quickState.form.ageMax),
    dailyBudget: quickState.form.dailyBudget === "" ? "" : Number(quickState.form.dailyBudget),
    maxCampaignBudget: Number(preset.maxCampaignBudget || AFFILIATE_BASELINE_DEFAULTS.maxCampaignBudget || 50),
    status: quickState.form.status || "PAUSED",
    totalCampaigns: Math.max(1, Math.min(10, Number(quickState.form.totalCampaigns || 5))),
    copyNamingMode: quickState.form.copyNamingMode || "same",
    autoFallbackCtaCreative: preset.autoFallbackCtaCreative !== false,
  };
}

export async function renderQuickCreator(container, ctx, assets, hooks = {}) {
  await ensureQuickDataLoaded(ctx, assets);
  paintQuickCreator(container, ctx, assets, hooks);
}

function paintQuickCreator(container, ctx, assets, hooks) {
  const preset = quickState.preset;
  const f = quickState.form;
  const currency = ctx.account?.currency || "THB";
  const baselineId = getSelectedBaselineId(assets);
  const pageId = getSelectedPageId(assets);
  const method = preset.launchMethod || "clone_baseline";
  const narrow = preset.narrow || DEFAULT_NARROW_TARGETING;
  const activeCriteria = normalizeCriteria(
    quickState.criteria || ctx.settings?.ai?.criteria || DEFAULT_TARGETING_CRITERIA
  );
  const aiCfg = ctx.settings?.ai || {};
  const aiProvider = AI_PROVIDERS[aiCfg.provider] ? aiCfg.provider : "gemini";
  const hasAiKey = Boolean(
    aiProvider === "gemini"
      ? aiCfg.geminiApiKey
      : aiProvider === "openrouter"
        ? aiCfg.openrouterApiKey
        : aiCfg.openaiApiKey
  );
  const aiProviderTag = hasAiKey ? AI_PROVIDERS[aiProvider].label : "กฎสำรอง";
  const minCritM = Math.round(activeCriteria.minReach / 1_000_000);
  const maxCritM = Math.round(activeCriteria.maxReach / 1_000_000);
  const maxBudgetCap = Number(preset.maxCampaignBudget || AFFILIATE_BASELINE_DEFAULTS.maxCampaignBudget || 50);
  const formTotal = Math.max(1, Math.min(10, Number(f.totalCampaigns || 5)));
  const totalCampaignCount = quickState.queue.length > 0
    ? quickState.queue.reduce((sum, item) => sum + Number(item.totalCampaigns || 1), 0)
    : formTotal;
  const launchBtnText = quickState.queue.length > 0
    ? `🚀 สร้างโฆษณาเลย (${quickState.queue.length} สินค้า · รวม ${totalCampaignCount} แคมเปญ)`
    : `🚀 สร้างโฆษณาเลย (${formTotal} แคมเปญ${formTotal > 1 ? ` · 1+ทำซ้ำ ${formTotal - 1}` : ""})`;

  container.innerHTML = `
    <!-- Card 1: Baseline & Locked Affiliate Formula -->
    <section class="card">
      <div class="card__header">
        <div>
          <h2 class="card__title">1. แคมเปญต้นแบบ & สูตรพื้นฐาน (จำค่าอัตโนมัติ)</h2>
          <p class="card__subtitle">ตั้งครั้งเดียว ระบบเก็บค่าเดิมทั้งหมดไว้ให้ (Manual Placements, CBO, ไทย, Narrow Audience)</p>
        </div>
      </div>

      <div class="segmented" style="width:100%;" id="qc-method-seg">
        <button type="button" class="segmented__btn ${method === "clone_baseline" ? "is-active" : ""}" data-method="clone_baseline" style="flex:1;">
          🧬 คัดลอกจากแคมเปญต้นแบบ (Clone — แนะนำ)
        </button>
        <button type="button" class="segmented__btn ${method === "fresh_preset" ? "is-active" : ""}" data-method="fresh_preset" style="flex:1;">
          ✨ สร้างใหม่จากสูตร Traffic CBO ฿50
        </button>
      </div>

      ${
        method === "clone_baseline"
          ? `<div class="field">
              <div class="field__label">
                <label for="qc-baseline-camp">แคมเปญต้นแบบ (ใช้คัดลอกโครงสร้าง + ตำแหน่งโฆษณา)</label>
                <button type="button" class="btn btn--xs btn--ghost" id="qc-inspect-baseline">🔍 ตรวจสเปกต้นแบบ</button>
              </div>
              <select id="qc-baseline-camp" class="select">
                ${assets.campaigns.length === 0
                  ? `<option value="">ไม่พบแคมเปญในบัญชีนี้</option>`
                  : assets.campaigns
                      .map(
                        (c) =>
                          `<option value="${escapeHtml(c.id)}" ${c.id === baselineId ? "selected" : ""}>${escapeHtml(c.name)} (${escapeHtml(c.objective || "")})</option>`
                      )
                      .join("")}
              </select>
            </div>`
          : `<div class="alert alert--info">
              โหมดสร้างใหม่: <strong>OUTCOME_TRAFFIC</strong> · CBO รายวัน ฿${escapeHtml(preset.defaultDailyBudget || 50)} · คลิกที่ลิงก์ (LINK_CLICKS) · ไทย · Advantage+ Audience ปิด
            </div>`
      }

      <div class="field">
        <div class="field__label">
          <label for="qc-page">เพจ Facebook (IG ใช้เพจ Facebook อัตโนมัติ)</label>
          <button type="button" class="btn btn--xs btn--ghost" id="qc-refresh-posts">↻ โหลดโพสต์ใหม่</button>
        </div>
        <select id="qc-page" class="select">
          <option value="">— เลือกเพจ —</option>
          ${assets.pages
            .map(
              (p) =>
                `<option value="${escapeHtml(p.id)}" ${p.id === pageId ? "selected" : ""}>${escapeHtml(p.name)}</option>`
            )
            .join("")}
        </select>
      </div>

      <details>
        <summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--text-secondary);">
          🔒 ตัวกรองชั้นที่ 2 (และยังต้องตรงกับ): ${narrow.enabled ? "เปิดอยู่ (ช้อปปิ้งออนไลน์ + นักช้อปที่มีส่วนร่วม)" : "ปิดอยู่"}
        </summary>
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px;background:var(--bg-input);padding:8px;border-radius:7px;">
          <label class="check-item">
            <input type="checkbox" id="qc-narrow-enabled" ${narrow.enabled ? "checked" : ""}>
            <span>ล็อกเงื่อนไข Narrow Audience ชั้นที่ 2 (และยังต้องตรงกับ)</span>
          </label>
          <div class="chip-list">
            ${(narrow.interests || [])
              .map((i) => `<span class="chip">ความสนใจ: ${escapeHtml(i.name)}</span>`)
              .join("")}
            ${(narrow.behaviors || [])
              .map((b) => `<span class="chip">พฤติกรรม: ${escapeHtml(b.name)}</span>`)
              .join("")}
          </div>
          <label class="check-item">
            <input type="checkbox" id="qc-fallback-cta" ${preset.autoFallbackCtaCreative !== false ? "checked" : ""}>
            <span>สร้าง Creative สำรองอัตโนมัติ หาก Meta API ไม่อนุญาตแทรกปุ่ม CTA บนโพสต์เดิม</span>
          </label>
        </div>
      </details>
    </section>

    <!-- Card 2: Multi-Link Auto-Launcher -->
    <section class="card">
      <div class="card__header">
        <div>
          <h2 class="card__title">⚡ 2. ยิงอัตโนมัติจากลิงก์สินค้า (ตามจำนวนลิงก์)</h2>
          <p class="card__subtitle">วางลิงก์ → ดึงข้อมูลสินค้า → ค้นหาโพสต์จากลิงก์ → AI จัดกลุ่มตามเกณฑ์ → สร้างแอด (งบไม่เกิน ฿${escapeHtml(maxBudgetCap)}/แคมเปญ)</p>
        </div>
        <span class="badge badge--info">ไม่เกิน ฿${escapeHtml(maxBudgetCap)}/วัน</span>
      </div>

      <div class="field">
        <label class="field__label" for="qc-links-input">
          <span>วางลิงก์สินค้า (บรรทัดละ 1 ลิงก์)</span>
          <span class="field__hint">${splitProductLinks(quickState.linksText).length} ลิงก์</span>
        </label>
        <textarea id="qc-links-input" class="textarea" rows="3" placeholder="https://s.shopee.co.th/6L6hzvCD24&#10;https://s.shopee.co.th/...">${escapeHtml(quickState.linksText)}</textarea>
      </div>

      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="qc-max-budget">เพดานงบสูงสุด/แคมเปญ (${escapeHtml(currency)}/วัน)</label>
          <input type="number" id="qc-max-budget" class="input" min="1" value="${escapeHtml(maxBudgetCap)}">
        </div>
        <div class="field">
          <label class="field__label" for="qc-name-suffix">รูปแบบต่อท้ายชื่อแคมเปญ (ใช้ {date} ได้)</label>
          <input type="text" id="qc-name-suffix" class="input" placeholder="เช่น /1DEC26FBRAD/{date}" value="${escapeHtml(preset.nameSuffixTemplate || "")}">
        </div>
      </div>

      <div class="row">
        <button type="button" class="btn btn--ghost" style="flex:1;" id="qc-links-prepare-btn" ${quickState.linksBusy || quickState.launching ? "disabled" : ""}>
          ${quickState.linksBusy ? "⏳ กำลังดึงสินค้า + หาโพสต์ + AI..." : "🔍 1. ดึงข้อมูล + หาโพสต์ + AI เข้าคิว"}
        </button>
        <button type="button" class="btn btn--accent" style="flex:1;" id="qc-links-autorun-btn" ${quickState.linksBusy || quickState.launching ? "disabled" : ""}>
          ${quickState.linksBusy ? "⏳ กำลังประมวลผล..." : "⚡ 2. ทำทั้งหมด + สร้างแอดเลย"}
        </button>
      </div>

      <div id="qc-links-status" class="${escapeHtml(quickState.linksStatusClass)}">${quickState.linksStatusHtml}</div>
    </section>

    <!-- Card 3: The 5 Changing Fields -->
    <section class="card">
      <div class="card__header">
        <div>
          <h2 class="card__title">3. จุดที่เปลี่ยนต่อโฆษณา 1 ชุด (กรอกหรือปรับแก้เอง)</h2>
          <p class="card__subtitle">ชื่อเดียวกันทั้ง Campaign / Ad Set / Ad · โพสต์ · ลิงก์+ปุ่ม · ความสนใจ · อายุ</p>
        </div>
      </div>

      <!-- 1. Name -->
      <div class="field">
        <div class="field__label">
          <label for="qc-base-name">1. ชื่อแคมเปญ / ชุดโฆษณา / โฆษณา</label>
          <button type="button" class="btn btn--xs btn--ghost" id="qc-append-date">+ ใส่วันที่วันนี้</button>
        </div>
        <input type="text" id="qc-base-name" class="input" placeholder="เช่น กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/14-12-2026" value="${escapeHtml(f.baseName)}">
      </div>

      <!-- 2. Post -->
      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="qc-post-select">2. เลือกโพสต์ล่าสุดบนเพจ</label>
          <select id="qc-post-select" class="select">
            <option value="">— เลือกโพสต์หรือวาง ID ด้านขวา —</option>
            ${assets.pagePosts
              .map(
                (post) =>
                  `<option value="${escapeHtml(post.id)}" ${post.id === f.existingPostId ? "selected" : ""}>${escapeHtml((post.message || post.id).slice(0, 58))}</option>`
              )
              .join("")}
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="qc-post-id">หรือวาง Post ID</label>
          <input type="text" id="qc-post-id" class="input" placeholder="เช่น 122118036015539512" value="${escapeHtml(f.existingPostId)}">
        </div>
      </div>

      <!-- 3. CTA + Link -->
      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="qc-cta">3. ปุ่มกระตุ้นดำเนินการ (CTA)</label>
          <select id="qc-cta" class="select">
            ${CTA_TYPES.map(
              (c) => `<option value="${c.value}" ${c.value === f.ctaType ? "selected" : ""}>${escapeHtml(c.label)}</option>`
            ).join("")}
            <option value="NONE" ${f.ctaType === "NONE" ? "selected" : ""}>ไม่แทรกปุ่ม CTA เพิ่ม</option>
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="qc-link-url">ลิงก์ปลายทาง (Shopee / Affiliate URL)</label>
          <input type="url" id="qc-link-url" class="input" placeholder="https://s.shopee.co.th/..." value="${escapeHtml(f.linkUrl)}">
        </div>
      </div>

      <!-- 4. Detailed Targeting Layer 0 -->
      <div class="field">
        <div class="field__label">
          <label for="qc-interest-search">4. กลุ่มเป้าหมายแบบละเอียด (ผู้ที่ตรงกับ)</label>
          <button type="button" class="btn btn--xs btn--accent" id="qc-save-iset-btn">💾 บันทึกชุดความสนใจ</button>
        </div>

        <div class="row" style="margin-bottom:4px;">
          <button type="button" class="btn btn--sm btn--accent" style="flex:1;" id="qc-ai-suggest-btn" ${quickState.aiBusy ? "disabled" : ""}>
            ${quickState.aiBusy ? "⏳ กำลังให้ AI วิเคราะห์ + ปรับเกณฑ์..." : `✨ ให้ AI จัดกลุ่ม + ปรับเข้าเกณฑ์ (${escapeHtml(aiProviderTag)})`}
          </button>
          <button type="button" class="btn btn--sm btn--ghost" id="qc-check-reach-btn" ${quickState.reachBusy ? "disabled" : ""}>
            ${quickState.reachBusy ? "⏳ กำลังเช็ก..." : "📊 เช็กขนาดกลุ่ม"}
          </button>
        </div>

        <details style="margin-bottom:6px;">
          <summary style="cursor:pointer;font-size:11.5px;font-weight:600;color:var(--text-secondary);">
            ⚙ ตั้งเกณฑ์ขนาดกลุ่ม (${minCritM}M–${maxCritM}M · ${activeCriteria.targetInterests} คำ) & ข้อมูลสินค้าเสริม
          </summary>
          <div style="margin-top:6px;padding:8px;background:var(--bg-input);border-radius:7px;display:flex;flex-direction:column;gap:8px;">
            <div class="grid-3">
              <div class="field">
                <label class="field__hint" for="qc-crit-min-m">ขั้นต่ำ (ล้านคน)</label>
                <input type="number" id="qc-crit-min-m" class="input" min="1" max="100" value="${escapeHtml(minCritM)}">
              </div>
              <div class="field">
                <label class="field__hint" for="qc-crit-max-m">สูงสุด (ล้านคน)</label>
                <input type="number" id="qc-crit-max-m" class="input" min="1" max="100" value="${escapeHtml(maxCritM)}">
              </div>
              <div class="field">
                <label class="field__hint" for="qc-crit-target">จำนวนคำแนะนำ</label>
                <input type="number" id="qc-crit-target" class="input" min="1" max="10" value="${escapeHtml(activeCriteria.targetInterests)}">
              </div>
            </div>
            <label class="check-item">
              <input type="checkbox" id="qc-crit-age-adjust" ${activeCriteria.allowAgeAdjust ? "checked" : ""}>
              <span>ปรับช่วงอายุอัตโนมัติถ้าขนาดกลุ่มยังไม่เข้าเกณฑ์</span>
            </label>
            <div class="field">
              <label class="field__hint" for="qc-ai-extra">จุดเด่นสินค้า / กลุ่มเป้าหมายเพิ่มเติม (ช่วย AI วิเคราะห์แม่นขึ้น)</label>
              <input type="text" id="qc-ai-extra" class="input" placeholder="เช่น เน้นคนอยู่คอนโด แม่บ้าน ราคา 79 บาท" value="${escapeHtml(quickState.aiExtraContext)}">
            </div>
          </div>
        </details>

        <div class="row" style="margin-bottom:4px;">
          <select id="qc-iset-select" class="select" style="flex:1;">
            <option value="">— โหลดชุดความสนใจที่บันทึกไว้ (${quickState.interestSets.length}) —</option>
            ${quickState.interestSets
              .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${s.interests.length})</option>`)
              .join("")}
          </select>
          <button type="button" class="btn btn--xs btn--ghost" id="qc-load-iset-btn">ใส่</button>
          <button type="button" class="btn btn--xs btn--danger" id="qc-del-iset-btn" title="ลบชุดความสนใจ">🗑</button>
        </div>

        <div class="chip-list" id="qc-interest-chips">
          ${f.interests
            .map(
              (i) =>
                `<span class="chip">${escapeHtml(i.name)} <button type="button" class="chip__remove" data-qc-rm-interest="${escapeHtml(i.id)}">×</button></span>`
            )
            .join("")}
        </div>
        <input type="search" id="qc-interest-search" class="input" placeholder="ค้นหาความสนใจ เช่น ห้องน้ำ, แต่งบ้าน, เครื่องสำอาง..." style="margin-top:4px;">
        <div id="qc-interest-results" class="dropdown-results ${quickState.interestResults.length === 0 ? "hidden" : ""}">
          ${quickState.interestResults
            .map(
              (item) =>
                `<button type="button" class="dropdown-item" data-qc-add-interest="${escapeHtml(item.id)}" data-interest-name="${escapeHtml(item.name)}">
                  <span>${escapeHtml(item.name)}</span>
                  <span class="field__hint">${item.audience_size_upper_bound ? formatInt(item.audience_size_upper_bound) : ""}</span>
                </button>`
            )
            .join("")}
        </div>

        <div style="margin-top:6px;">
          ${renderReachEstimateBox({
            estimate: quickState.reachEstimate,
            evaluation: quickState.reachEval,
            criteria: activeCriteria,
            aiResult: quickState.aiResult,
            stale: quickState.reachStale,
            idPrefix: "qc",
          })}
        </div>
      </div>

      <!-- 5. Age + Optional Budget / Status -->
      <div class="grid-3">
        <div class="field">
          <label class="field__label" for="qc-age-min">5. อายุต่ำสุด</label>
          <input type="number" id="qc-age-min" class="input" min="18" max="65" value="${escapeHtml(f.ageMin)}">
        </div>
        <div class="field">
          <label class="field__label" for="qc-age-max">อายุสูงสุด</label>
          <input type="number" id="qc-age-max" class="input" min="18" max="65" value="${escapeHtml(f.ageMax)}">
        </div>
        <div class="field">
          <label class="field__label" for="qc-budget">งบ/วัน (${escapeHtml(currency)})</label>
          <input type="number" id="qc-budget" class="input" min="1" max="${escapeHtml(maxBudgetCap)}" placeholder="ตามต้นแบบ (≤ ฿${escapeHtml(maxBudgetCap)})" value="${escapeHtml(f.dailyBudget)}">
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <div class="field__label">
            <label for="qc-total-campaigns">จำนวนแคมเปญต่อสินค้า (1–10)</label>
            <div class="row" style="gap:3px;">
              <button type="button" class="btn btn--xs btn--ghost qc-total-pill" data-qc-total="1">1</button>
              <button type="button" class="btn btn--xs btn--ghost qc-total-pill" data-qc-total="3">3</button>
              <button type="button" class="btn btn--xs btn--accent qc-total-pill" data-qc-total="5">5 (1+4)</button>
              <button type="button" class="btn btn--xs btn--ghost qc-total-pill" data-qc-total="10">10</button>
            </div>
          </div>
          <input type="number" id="qc-total-campaigns" class="input" min="1" max="10" value="${escapeHtml(formTotal)}">
        </div>
        <div class="field">
          <label class="field__label" for="qc-copy-naming">รูปแบบชื่อชุดที่ทำซ้ำ</label>
          <select id="qc-copy-naming" class="select">
            <option value="same" ${f.copyNamingMode === "same" ? "selected" : ""}>ใช้ชื่อเดียวกันทั้งหมด (แบบ Ads Manager)</option>
            <option value="numbered" ${f.copyNamingMode === "numbered" ? "selected" : ""}>ต่อท้าย #1 ถึง #${formTotal} (แยกดูง่าย)</option>
            <option value="copy_suffix" ${f.copyNamingMode === "copy_suffix" ? "selected" : ""}>ต่อท้าย - สำเนา</option>
          </select>
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="qc-status">สถานะเมื่อสร้างเสร็จ</label>
          <select id="qc-status" class="select">
            <option value="PAUSED" ${f.status === "PAUSED" ? "selected" : ""}>พักไว้ตรวจก่อน (PAUSED — แนะนำ)</option>
            <option value="ACTIVE" ${f.status === "ACTIVE" ? "selected" : ""}>เปิดยิงทันที (ACTIVE)</option>
          </select>
        </div>
        <div class="field" style="justify-content:flex-end;">
          <button type="button" class="btn btn--ghost" id="qc-add-queue-btn">➕ เพิ่มเข้าคิวยิงหลายสินค้า</button>
        </div>
      </div>
    </section>

    <!-- Batch Queue (if non-empty) -->
    ${
      quickState.queue.length > 0
        ? `<section class="card">
            <div class="card__header">
              <h2 class="card__title">📦 คิวรอสร้างพร้อมกัน (${quickState.queue.length} ชุด)</h2>
              <button type="button" class="btn btn--xs btn--danger" id="qc-clear-queue-btn">ล้างคิว</button>
            </div>
            <div class="entity-list">
              ${quickState.queue
                .map(
                  (item, idx) => `
                    <div class="entity-card">
                      <div class="row row--between">
                        <strong>#${idx + 1} ${escapeHtml(item.baseName)} <span class="badge badge--info">×${item.totalCampaigns || 1} แคมเปญ</span></strong>
                        <button type="button" class="btn btn--xs btn--danger qc-rm-queue" data-qidx="${idx}">ลบ</button>
                      </div>
                      <div class="field__hint">
                        งบ ฿${escapeHtml(item.dailyBudget || maxBudgetCap)}/วัน · Post: ${escapeHtml(item.existingPostId)} · CTA: ${escapeHtml(item.ctaType)} · อายุ ${item.ageMin}-${item.ageMax} · ความสนใจ ${item.interests.length} รายการ
                        ${item._reachEstimate?.upperBound ? ` · กลุ่ม ~${escapeHtml(formatInt(item._reachEstimate.lowerBound))}-${escapeHtml(formatInt(item._reachEstimate.upperBound))}` : ""}
                      </div>
                    </div>
                  `
                )
                .join("")}
            </div>
          </section>`
        : ""
    }

    <!-- Launch Footer -->
    <section class="card">
      <div class="row">
        <button type="button" class="btn btn--ghost" id="qc-preview-btn">🔍 ตรวจ Payload</button>
        <button type="button" class="btn btn--primary" style="flex:1;" id="qc-launch-btn" ${quickState.launching ? "disabled" : ""}>
          ${escapeHtml(launchBtnText)}
        </button>
      </div>
      <div id="qc-progress" class="hidden"></div>
    </section>
  `;

  bindQuickCreatorEvents(container, ctx, assets, hooks);
}

function bindQuickCreatorEvents(container, ctx, assets, hooks) {
  const f = quickState.form;
  const preset = quickState.preset;
  const accId = ctx.accountId;

  container.querySelector("#qc-method-seg")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-method]");
    if (!btn) return;
    quickState.preset = await saveQuickPreset({ launchMethod: btn.dataset.method });
    paintQuickCreator(container, ctx, assets, hooks);
  });

  container.querySelector("#qc-baseline-camp")?.addEventListener("change", async (e) => {
    quickState.baselineBundle = null;
    quickState.preset = await saveQuickPreset({
      baselineByAccount: { [accId]: e.target.value },
    });
  });

  container.querySelector("#qc-inspect-baseline")?.addEventListener("click", async () => {
    const baselineId = getSelectedBaselineId(assets);
    if (!baselineId) {
      showToast("กรุณาเลือกแคมเปญต้นแบบก่อน", "warn");
      return;
    }
    try {
      const client = getAdsClient(ctx.settings);
      const bundle = await client.getCampaignBundle(baselineId);
      quickState.baselineBundle = bundle;
      const currency = ctx.account?.currency || "THB";
      const as0 = bundle.adSets?.[0];
      const t = as0?.targeting || {};
      const l0 = (t.flexible_spec?.[0]?.interests || []).map((x) => x.name || x.id).join(", ") || "—";
      const l1 = [
        ...(t.flexible_spec?.[1]?.interests || []).map((x) => x.name || x.id),
        ...(t.flexible_spec?.[1]?.behaviors || []).map((x) => x.name || x.id),
      ].join(", ") || "—";

      showModal({
        title: "สเปกแคมเปญต้นแบบที่ตรวจพบ",
        wide: true,
        bodyHtml: `
          <div class="entity-card">
            <div><strong>แคมเปญ:</strong> ${escapeHtml(bundle.campaign?.name)} (${escapeHtml(bundle.campaign?.objective)})</div>
            <div><strong>งบประมาณ CBO:</strong> ${bundle.campaign?.daily_budget ? escapeHtml(formatCurrency(Number(bundle.campaign.daily_budget) / 100, currency)) : "ตาม Ad Set"}</div>
            <div><strong>เป้าหมาย Ad Set:</strong> ${escapeHtml(as0?.optimization_goal || "—")} · ปลายทาง ${escapeHtml(as0?.destination_type || "—")}</div>
            <div><strong>กลุ่มเป้าหมาย:</strong> ประเทศ ${escapeHtml((t.geo_locations?.countries || []).join(","))} · อายุ ${escapeHtml(t.age_min)}-${escapeHtml(t.age_max)} · Advantage+ Audience: ${t.targeting_automation?.advantage_audience ? "เปิด" : "ปิด"}</div>
            <div><strong>ชั้นที่ 1 (ผู้ที่ตรงกับ):</strong> ${escapeHtml(l0)}</div>
            <div><strong>ชั้นที่ 2 (และยังต้องตรงกับ):</strong> ${escapeHtml(l1)}</div>
            <div><strong>Placements:</strong> ${escapeHtml((t.publisher_platforms || ["อัตโนมัติ"]).join(", "))} ${t.facebook_positions ? `(${escapeHtml(t.facebook_positions.join(", "))})` : ""}</div>
          </div>
          <pre class="code-box">${escapeHtml(JSON.stringify(bundle, null, 2))}</pre>
        `,
        footerHtml: `<button type="button" class="btn btn--primary" id="modal-ok">ปิด</button>`,
        onMount: (m, c) => m.querySelector("#modal-ok")?.addEventListener("click", c),
      });
    } catch (err) {
      showToast(err.message || "อ่านข้อมูลแคมเปญต้นแบบไม่สำเร็จ", "error");
    }
  });

  container.querySelector("#qc-page")?.addEventListener("change", async (e) => {
    const pageId = e.target.value;
    quickState.preset = await saveQuickPreset({
      pageByAccount: { [accId]: pageId },
    });
    if (pageId) {
      const client = getAdsClient(ctx.settings);
      assets.pagePosts = await client.getPagePosts(pageId).catch(() => []);
    } else {
      assets.pagePosts = [];
    }
    paintQuickCreator(container, ctx, assets, hooks);
  });

  container.querySelector("#qc-refresh-posts")?.addEventListener("click", async () => {
    const pageId = getSelectedPageId(assets);
    if (!pageId) return;
    const client = getAdsClient(ctx.settings);
    assets.pagePosts = await client.getPagePosts(pageId).catch(() => []);
    showToast(`โหลดโพสต์ล่าสุดแล้ว (${assets.pagePosts.length} โพสต์)`, "success");
    paintQuickCreator(container, ctx, assets, hooks);
  });

  container.querySelector("#qc-narrow-enabled")?.addEventListener("change", async (e) => {
    quickState.preset = await saveQuickPreset({
      narrow: { ...(preset.narrow || DEFAULT_NARROW_TARGETING), enabled: e.target.checked },
    });
    quickState.reachStale = true;
    paintQuickCreator(container, ctx, assets, hooks);
  });

  container.querySelector("#qc-fallback-cta")?.addEventListener("change", async (e) => {
    quickState.preset = await saveQuickPreset({
      autoFallbackCtaCreative: e.target.checked,
    });
  });

  // 5 Changing Fields bindings
  container.querySelector("#qc-base-name")?.addEventListener("input", (e) => {
    f.baseName = e.target.value;
  });

  container.querySelector("#qc-append-date")?.addEventListener("click", () => {
    const dateStr = todaySlashDate();
    const clean = f.baseName.trim();
    f.baseName = clean ? (clean.endsWith("/") ? `${clean}${dateStr}` : `${clean}/${dateStr}`) : dateStr;
    const inp = container.querySelector("#qc-base-name");
    if (inp) inp.value = f.baseName;
  });

  container.querySelector("#qc-post-select")?.addEventListener("change", (e) => {
    if (e.target.value) {
      f.existingPostId = e.target.value;
      const inp = container.querySelector("#qc-post-id");
      if (inp) inp.value = e.target.value;
    }
  });
  container.querySelector("#qc-post-id")?.addEventListener("input", (e) => {
    f.existingPostId = e.target.value;
  });

  container.querySelector("#qc-cta")?.addEventListener("change", async (e) => {
    f.ctaType = e.target.value;
    quickState.preset = await saveQuickPreset({ defaultCtaType: f.ctaType });
  });
  container.querySelector("#qc-link-url")?.addEventListener("input", (e) => {
    f.linkUrl = e.target.value;
  });

  // Interest Search & Saved Interest Sets
  const runInterestSearch = debounce(async (query) => {
    if (!query.trim()) {
      quickState.interestResults = [];
      container.querySelector("#qc-interest-results")?.classList.add("hidden");
      return;
    }
    try {
      const client = getAdsClient(ctx.settings);
      quickState.interestResults = await client.searchInterests(query);
      const box = container.querySelector("#qc-interest-results");
      if (box) {
        box.classList.toggle("hidden", quickState.interestResults.length === 0);
        box.innerHTML = quickState.interestResults
          .map(
            (item) =>
              `<button type="button" class="dropdown-item" data-qc-add-interest="${escapeHtml(item.id)}" data-interest-name="${escapeHtml(item.name)}">
                <span>${escapeHtml(item.name)}</span>
                <span class="field__hint">${item.audience_size_upper_bound ? formatInt(item.audience_size_upper_bound) : ""}</span>
              </button>`
          )
          .join("");
      }
    } catch {
      // ignore transient error
    }
  }, 300);

  container.querySelector("#qc-interest-search")?.addEventListener("input", (e) => {
    runInterestSearch(e.target.value);
  });

  container.querySelector("#qc-interest-results")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-qc-add-interest]");
    if (!btn) return;
    const id = btn.dataset.qcAddInterest;
    const name = btn.dataset.interestName;
    if (!f.interests.some((i) => i.id === id)) {
      f.interests.push({ id, name });
    }
    quickState.interestResults = [];
    quickState.reachStale = true;
    paintQuickCreator(container, ctx, assets, hooks);
  });

  container.querySelectorAll("[data-qc-rm-interest]").forEach((btn) => {
    btn.addEventListener("click", () => {
      f.interests = f.interests.filter((i) => i.id !== btn.dataset.qcRmInterest);
      quickState.reachStale = true;
      paintQuickCreator(container, ctx, assets, hooks);
    });
  });

  container.querySelector("#qc-save-iset-btn")?.addEventListener("click", () => {
    if (f.interests.length === 0) {
      showToast("กรุณาเลือกความสนใจอย่างน้อย 1 รายการก่อนบันทึก", "warn");
      return;
    }
    showModal({
      title: "บันทึกชุดความสนใจ (Interest Set)",
      bodyHtml: `
        <div class="field">
          <label class="field__label" for="iset-name-input">ชื่อชุดความสนใจ</label>
          <input type="text" id="iset-name-input" class="input" placeholder="เช่น ของใช้ในห้องน้ำ/แต่งบ้าน">
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn--ghost" id="modal-cancel">ยกเลิก</button>
        <button type="button" class="btn btn--primary" id="modal-save">บันทึก</button>
      `,
      onMount: (m, c) => {
        m.querySelector("#modal-cancel")?.addEventListener("click", c);
        m.querySelector("#modal-save")?.addEventListener("click", async () => {
          const name = m.querySelector("#iset-name-input").value.trim();
          if (!name) {
            showToast("กรุณากรอกชื่อชุดความสนใจ", "warn");
            return;
          }
          await saveInterestSet({ name, interests: f.interests });
          quickState.interestSets = await getInterestSets();
          showToast("บันทึกชุดความสนใจแล้ว", "success");
          c();
          paintQuickCreator(container, ctx, assets, hooks);
        });
      },
    });
  });

  container.querySelector("#qc-load-iset-btn")?.addEventListener("click", () => {
    const id = container.querySelector("#qc-iset-select")?.value;
    const setObj = quickState.interestSets.find((s) => s.id === id);
    if (!setObj) {
      showToast("กรุณาเลือกชุดความสนใจ", "warn");
      return;
    }
    f.interests = structuredClone(setObj.interests);
    quickState.reachStale = true;
    showToast(`โหลดชุดความสนใจ "${setObj.name}" แล้ว`, "success");
    paintQuickCreator(container, ctx, assets, hooks);
  });

  container.querySelector("#qc-del-iset-btn")?.addEventListener("click", async () => {
    const id = container.querySelector("#qc-iset-select")?.value;
    if (!id) return;
    quickState.interestSets = await deleteInterestSet(id);
    showToast("ลบชุดความสนใจแล้ว", "info");
    paintQuickCreator(container, ctx, assets, hooks);
  });

  // AI Targeting Criteria & Actions
  const syncCriteriaFromDom = () => {
    const base = normalizeCriteria(quickState.criteria || ctx.settings?.ai?.criteria || DEFAULT_TARGETING_CRITERIA);
    const minM = Math.max(1, Number(container.querySelector("#qc-crit-min-m")?.value || base.minReach / 1_000_000));
    const maxM = Math.max(minM, Number(container.querySelector("#qc-crit-max-m")?.value || base.maxReach / 1_000_000));
    const targetInterests = Number(container.querySelector("#qc-crit-target")?.value || base.targetInterests);
    const allowAgeAdjust = container.querySelector("#qc-crit-age-adjust")?.checked !== false;
    quickState.criteria = normalizeCriteria({
      ...base,
      minReach: minM * 1_000_000,
      maxReach: maxM * 1_000_000,
      targetInterests,
      allowAgeAdjust,
    });
    return quickState.criteria;
  };

  container.querySelector("#qc-crit-min-m")?.addEventListener("change", syncCriteriaFromDom);
  container.querySelector("#qc-crit-max-m")?.addEventListener("change", syncCriteriaFromDom);
  container.querySelector("#qc-crit-target")?.addEventListener("change", syncCriteriaFromDom);
  container.querySelector("#qc-crit-age-adjust")?.addEventListener("change", syncCriteriaFromDom);
  container.querySelector("#qc-ai-extra")?.addEventListener("input", (e) => {
    quickState.aiExtraContext = e.target.value;
  });

  async function resolveQuickBaseTargeting(client) {
    const method = quickState.preset?.launchMethod || "clone_baseline";
    if (method !== "clone_baseline") return null;
    const baselineId = getSelectedBaselineId(assets);
    if (!baselineId) return null;
    if (!quickState.baselineBundle || quickState.baselineBundle.campaign?.id !== baselineId) {
      quickState.baselineBundle = await client.getCampaignBundle(baselineId).catch(() => null);
    }
    return quickState.baselineBundle?.adSets?.[0]?.targeting || null;
  }

  container.querySelector("#qc-check-reach-btn")?.addEventListener("click", async () => {
    if (!ctx.accountId) {
      showToast("กรุณาเลือกบัญชีโฆษณาก่อน", "warn");
      return;
    }
    const criteria = syncCriteriaFromDom();
    quickState.reachBusy = true;
    paintQuickCreator(container, ctx, assets, hooks);
    try {
      const client = getAdsClient(ctx.settings);
      const baseTargeting = await resolveQuickBaseTargeting(client);
      const targetingSpec = buildTargetingForEstimate({
        baseTargeting,
        interests: f.interests,
        narrow: preset.narrow || DEFAULT_NARROW_TARGETING,
        ageMin: Number(f.ageMin || 22),
        ageMax: Number(f.ageMax || 50),
        gender: 0,
        countries: ["TH"],
        advantageAudience: false,
      });
      const estimate = await client.getReachEstimate(ctx.accountId, targetingSpec, "LINK_CLICKS");
      quickState.reachEstimate = estimate;
      quickState.reachEval = evaluateReachCriteria(estimate, criteria);
      quickState.reachStale = false;
      showToast(
        estimate.upperBound
          ? `ขนาดกลุ่มโดยประมาณ: ${formatInt(estimate.lowerBound)} - ${formatInt(estimate.upperBound)} (${quickState.reachEval.label})`
          : "ไม่สามารถประเมินขนาดกลุ่มได้",
        quickState.reachEval.status === "pass" ? "success" : "info"
      );
    } catch (err) {
      showToast(err.message || "เช็กขนาดกลุ่มเป้าหมายไม่สำเร็จ", "error");
    } finally {
      quickState.reachBusy = false;
      paintQuickCreator(container, ctx, assets, hooks);
    }
  });

  container.querySelector("#qc-ai-suggest-btn")?.addEventListener("click", async () => {
    if (!ctx.accountId) {
      showToast("กรุณาเลือกบัญชีโฆษณาก่อน", "warn");
      return;
    }
    const criteria = syncCriteriaFromDom();
    const productName = f.baseName.trim();
    const pageId = getSelectedPageId(assets);
    const postId = f.existingPostId.trim();
    const matchedPost = (assets.pagePosts || []).find(
      (p) => p.id === postId || p.id.endsWith(`_${postId}`)
    );
    let postMessage = matchedPost?.message || "";
    const extraContext = quickState.aiExtraContext.trim();

    if (!productName && !postMessage && !extraContext && !postId) {
      showToast("กรุณากรอกชื่อสินค้า เลือกโพสต์ หรือใส่ข้อมูลสินค้าเสริมก่อนให้ AI วิเคราะห์", "warn");
      return;
    }

    quickState.aiBusy = true;
    paintQuickCreator(container, ctx, assets, hooks);
    try {
      const client = getAdsClient(ctx.settings);
      if (!postMessage && postId && pageId && typeof client.getPostDetails === "function") {
        const details = await client.getPostDetails(pageId, postId).catch(() => null);
        postMessage = details?.message || "";
      }
      const baseTargeting = await resolveQuickBaseTargeting(client);
      const res = await runAiTargetingAdvisor({
        aiSettings: ctx.settings?.ai || {},
        client,
        accountId: ctx.accountId,
        productName,
        postMessage,
        linkUrl: f.linkUrl.trim(),
        extraContext,
        baseTargeting,
        narrow: preset.narrow || DEFAULT_NARROW_TARGETING,
        countries: ["TH"],
        advantageAudience: false,
        optimizationGoal: "LINK_CLICKS",
        criteria,
      });

      f.interests = res.interests;
      f.ageMin = res.ageMin;
      f.ageMax = res.ageMax;
      quickState.reachEstimate = res.estimate;
      quickState.reachEval = res.evaluation;
      quickState.aiResult = res;
      quickState.reachStale = false;

      await appendLog({
        category: "general",
        status: res.evaluation?.status === "pass" ? "ok" : "warn",
        accountId: ctx.accountId,
        title: `AI จัดกลุ่มเป้าหมาย (${res.ai.fallbackUsed ? "Offline" : res.ai.source})`,
        detail: `${res.interests.length} ความสนใจ · อายุ ${res.ageMin}-${res.ageMax} · ประมาณ ${
          res.estimate?.upperBound ? `${formatInt(res.estimate.lowerBound)}-${formatInt(res.estimate.upperBound)}` : "—"
        } (${res.evaluation?.label || ""})`,
      });

      showToast(
        `AI แนะนำ ${res.interests.length} ความสนใจ (อายุ ${res.ageMin}-${res.ageMax}) · ${res.evaluation?.label || ""}`,
        res.evaluation?.status === "pass" ? "success" : "info"
      );
    } catch (err) {
      showToast(err.message || "ให้ AI จัดกลุ่มเป้าหมายไม่สำเร็จ", "error");
    } finally {
      quickState.aiBusy = false;
      paintQuickCreator(container, ctx, assets, hooks);
    }
  });

  container.querySelector("#qc-age-min")?.addEventListener("input", (e) => {
    f.ageMin = Number(e.target.value);
    quickState.reachStale = true;
  });
  container.querySelector("#qc-age-max")?.addEventListener("input", (e) => {
    f.ageMax = Number(e.target.value);
    quickState.reachStale = true;
  });
  container.querySelector("#qc-budget")?.addEventListener("input", (e) => {
    f.dailyBudget = e.target.value;
  });
  container.querySelector("#qc-total-campaigns")?.addEventListener("input", async (e) => {
    const num = Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1)));
    f.totalCampaigns = num;
    quickState.preset = await saveQuickPreset({ defaultTotalCampaigns: num });
    const btn = container.querySelector("#qc-launch-btn");
    if (btn && quickState.queue.length === 0) {
      btn.textContent = `🚀 สร้างโฆษณาเลย (${num} แคมเปญ${num > 1 ? ` · 1+ทำซ้ำ ${num - 1}` : ""})`;
    }
  });
  container.querySelectorAll(".qc-total-pill").forEach((pill) => {
    pill.addEventListener("click", async () => {
      const num = Number(pill.dataset.qcTotal || 5);
      f.totalCampaigns = num;
      quickState.preset = await saveQuickPreset({ defaultTotalCampaigns: num });
      paintQuickCreator(container, ctx, assets, hooks);
    });
  });
  container.querySelector("#qc-copy-naming")?.addEventListener("change", async (e) => {
    f.copyNamingMode = e.target.value;
    quickState.preset = await saveQuickPreset({ copyNamingMode: f.copyNamingMode });
  });
  container.querySelector("#qc-status")?.addEventListener("change", (e) => {
    f.status = e.target.value;
  });

  // Multi-Link Auto-Launcher bindings
  container.querySelector("#qc-links-input")?.addEventListener("input", (e) => {
    quickState.linksText = e.target.value;
  });
  container.querySelector("#qc-max-budget")?.addEventListener("change", async (e) => {
    const cap = Math.max(1, Math.round(Number(e.target.value) || 50));
    e.target.value = String(cap);
    quickState.preset = await saveQuickPreset({ maxCampaignBudget: cap });
    paintQuickCreator(container, ctx, assets, hooks);
  });
  container.querySelector("#qc-name-suffix")?.addEventListener("change", async (e) => {
    quickState.preset = await saveQuickPreset({ nameSuffixTemplate: e.target.value.trim() });
  });

  async function prepareQueueFromLinks({ autoLaunch = false } = {}) {
    const links = splitProductLinks(quickState.linksText);
    if (links.length === 0) {
      showToast("กรุณาวางลิงก์สินค้าอย่างน้อย 1 ลิงก์", "warn");
      return;
    }
    const pageId = getSelectedPageId(assets);
    if (!pageId) {
      showToast("กรุณาเลือกเพจ Facebook ก่อนค้นหาโพสต์", "warn");
      return;
    }
    const method = quickState.preset?.launchMethod || "clone_baseline";
    const baselineId = getSelectedBaselineId(assets);
    if (method === "clone_baseline" && !baselineId) {
      showToast("กรุณาเลือกแคมเปญต้นแบบก่อน", "warn");
      return;
    }

    const criteria = syncCriteriaFromDom();
    const maxBudget = Math.max(
      1,
      Number(quickState.preset?.maxCampaignBudget || AFFILIATE_BASELINE_DEFAULTS.maxCampaignBudget || 50)
    );
    const rawBudget =
      f.dailyBudget !== "" && Number(f.dailyBudget) > 0
        ? Number(f.dailyBudget)
        : Number(quickState.preset?.defaultDailyBudget || AFFILIATE_BASELINE_DEFAULTS.budgetAmount || 50);
    const cappedBudget = Math.min(rawBudget, maxBudget);
    const totalCampaigns = Math.max(1, Math.min(10, Number(f.totalCampaigns || 5)));
    const namingMode = f.copyNamingMode || "same";
    const suffixTpl = quickState.preset?.nameSuffixTemplate || "";
    const dateStr = todaySlashDate();

    quickState.linksBusy = true;
    quickState.linksStatusClass = "alert alert--info";
    quickState.linksStatusHtml = `กำลังโหลดโพสต์จากเพจและวิเคราะห์ ${links.length} ลิงก์...`;
    paintQuickCreator(container, ctx, assets, hooks);

    const addedSpecs = [];
    const skipped = [];

    try {
      const client = getAdsClient(ctx.settings);
      const pagePosts = await client.getPagePosts(pageId, { limit: 100 }).catch(() => assets.pagePosts || []);
      assets.pagePosts = pagePosts;
      const baseTargeting = await resolveQuickBaseTargeting(client);

      for (let i = 0; i < links.length; i++) {
        const link = links[i];
        const statusEl = container.querySelector("#qc-links-status");
        if (statusEl) {
          statusEl.className = "alert alert--info";
          statusEl.innerHTML = `[${i + 1}/${links.length}] กำลังดึงสินค้า + ค้นหาโพสต์ + ให้ AI จัดกลุ่มสำหรับ <code>${escapeHtml(link)}</code>...`;
        }

        const prod = await fetchShopeeProductInfo(link).catch(() => null);
        const match = await client.findPostByLink(pageId, link, {
          canonicalUrl: prod?.canonical_url || "",
          existingPosts: pagePosts,
        });

        if (!match?.post?.id) {
          skipped.push({ link, reason: "ไม่พบโพสต์ที่มีลิงก์นี้บนเพจที่เลือก" });
          continue;
        }

        const postMessage = String(match.post.message || "").trim();
        const fallbackTitle = postMessage.split(/\r?\n/)[0]?.slice(0, 45) || `สินค้า-${i + 1}`;
        const { shortTitle, extraContext } = summarizeProductForAi(prod || {}, fallbackTitle);

        const aiRes = await runAiTargetingAdvisor({
          aiSettings: ctx.settings?.ai || {},
          client,
          accountId: ctx.accountId,
          productName: shortTitle,
          postMessage,
          linkUrl: link,
          extraContext,
          baseTargeting,
          narrow: quickState.preset?.narrow || DEFAULT_NARROW_TARGETING,
          countries: ["TH"],
          advantageAudience: false,
          optimizationGoal: "LINK_CLICKS",
          criteria,
        });

        const baseName = formatAutoCampaignName(shortTitle, suffixTpl, dateStr);
        const spec = {
          launchMethod: method,
          baselineCampaignId: baselineId,
          pageId,
          baseName,
          existingPostId: match.post.id,
          ctaType: f.ctaType,
          linkUrl: link,
          urlTags: f.urlTags.trim(),
          interests: aiRes.interests,
          narrow: structuredClone(quickState.preset?.narrow || DEFAULT_NARROW_TARGETING),
          ageMin: aiRes.ageMin,
          ageMax: aiRes.ageMax,
          dailyBudget: cappedBudget,
          maxCampaignBudget: maxBudget,
          status: f.status || "PAUSED",
          totalCampaigns,
          copyNamingMode: namingMode,
          autoFallbackCtaCreative: quickState.preset?.autoFallbackCtaCreative !== false,
          _reachEstimate: aiRes.estimate,
          _reachEval: aiRes.evaluation,
        };
        addedSpecs.push(spec);
        quickState.queue.push(spec);
      }

      if (addedSpecs.length > 0) {
        const last = addedSpecs[addedSpecs.length - 1];
        f.baseName = last.baseName;
        f.existingPostId = last.existingPostId;
        f.linkUrl = last.linkUrl;
        f.interests = structuredClone(last.interests);
        f.ageMin = last.ageMin;
        f.ageMax = last.ageMax;
        quickState.reachEstimate = last._reachEstimate;
        quickState.reachEval = last._reachEval;
        quickState.reachStale = false;
      }

      const summaryParts = [];
      if (addedSpecs.length > 0) {
        summaryParts.push(
          `<strong>เตรียมคิวสำเร็จ ${addedSpecs.length}/${links.length} ลิงก์</strong> (งบ ฿${cappedBudget}/แคมเปญ · รวม ${addedSpecs.length * totalCampaigns} แคมเปญ)`
        );
      }
      if (skipped.length > 0) {
        summaryParts.push(
          `<div style="margin-top:4px;color:#fde68a;">ข้าม ${skipped.length} ลิงก์:<br>${skipped
            .map((s) => `• ${escapeHtml(s.link)} — ${escapeHtml(s.reason)}`)
            .join("<br>")}</div>`
        );
      }
      quickState.linksStatusClass = addedSpecs.length > 0 ? "alert alert--info" : "alert alert--warn";
      quickState.linksStatusHtml = summaryParts.join("") || "ไม่พบข้อมูลลิงก์ที่สร้างได้";

      await appendLog({
        category: "general",
        status: skipped.length > 0 ? "warn" : "ok",
        accountId: ctx.accountId,
        title: `เตรียมคิวจากลิงก์ ${addedSpecs.length}/${links.length} รายการ`,
        detail: addedSpecs.map((s) => `${s.baseName} (฿${s.dailyBudget} · Post ${s.existingPostId})`).join(" | "),
      });
    } catch (err) {
      quickState.linksStatusClass = "alert alert--danger";
      quickState.linksStatusHtml = `<strong>เกิดข้อผิดพลาด:</strong> ${escapeHtml(err.message)}`;
      showToast(err.message || "เตรียมคิวจากลิงก์ไม่สำเร็จ", "error");
    } finally {
      quickState.linksBusy = false;
      paintQuickCreator(container, ctx, assets, hooks);
    }

    if (autoLaunch && addedSpecs.length > 0) {
      await launchQuickFlow(container, ctx, assets, hooks);
    }
  }

  container.querySelector("#qc-links-prepare-btn")?.addEventListener("click", () =>
    prepareQueueFromLinks({ autoLaunch: false })
  );
  container.querySelector("#qc-links-autorun-btn")?.addEventListener("click", () =>
    prepareQueueFromLinks({ autoLaunch: true })
  );

  // Queue
  container.querySelector("#qc-add-queue-btn")?.addEventListener("click", () => {
    const spec = buildQuickSpecFromForm(assets);
    const valRes = validateQuickCloneSpec(spec);
    if (!valRes.valid) {
      showToast(valRes.errors[0], "warn");
      return;
    }
    quickState.queue.push(spec);
    f.baseName = "";
    f.existingPostId = "";
    f.linkUrl = "";
    f.interests = [];
    quickState.reachEstimate = null;
    quickState.reachEval = null;
    quickState.aiResult = null;
    quickState.reachStale = false;
    showToast(`เพิ่มเข้าคิวแล้ว (รวม ${quickState.queue.length} ชุด)`, "success");
    paintQuickCreator(container, ctx, assets, hooks);
  });

  container.querySelector("#qc-clear-queue-btn")?.addEventListener("click", () => {
    quickState.queue = [];
    paintQuickCreator(container, ctx, assets, hooks);
  });

  container.querySelectorAll(".qc-rm-queue").forEach((btn) => {
    btn.addEventListener("click", () => {
      quickState.queue.splice(Number(btn.dataset.qidx), 1);
      paintQuickCreator(container, ctx, assets, hooks);
    });
  });

  // Preview Payload
  container.querySelector("#qc-preview-btn")?.addEventListener("click", () => {
    const spec = quickState.queue[0] || buildQuickSpecFromForm(assets);
    const currency = ctx.account?.currency || "THB";
    const validation = validateQuickCloneSpec(spec);
    let preview;

    const plannedCampaignNames = Array.from(
      { length: spec.totalCampaigns || 1 },
      (_, idx) => formatDuplicateCampaignName(spec.baseName, idx + 1, spec.totalCampaigns || 1, spec.copyNamingMode || "same")
    );

    if (spec.launchMethod === "fresh_preset") {
      const fresh = buildQuickFreshSpec(spec);
      preview = {
        mode: "fresh_preset",
        totalCampaigns: spec.totalCampaigns,
        plannedCampaignNames,
        validation,
        campaignPayload: buildCampaignPayload(fresh, currency),
        adSetPayload: buildAdSetPayload(fresh, "<CAMPAIGN_ID>", currency),
        creativePayload: buildCreativePayload(fresh),
        adPayload: buildAdPayload(fresh, "<ADSET_ID>", "<CREATIVE_ID>"),
      };
    } else {
      preview = {
        mode: "clone_baseline",
        totalCampaigns: spec.totalCampaigns,
        plannedCampaignNames,
        validation,
        baselineCampaignId: spec.baselineCampaignId,
        campaignPatch: {
          name: plannedCampaignNames[0],
          ...(spec.dailyBudget ? { daily_budget: toMinorUnits(spec.dailyBudget, currency) } : {}),
          finalStatus: spec.status,
        },
        adSetTargetingOverride: mergeClonedTargeting(
          quickState.baselineBundle?.adSets?.[0]?.targeting || {},
          { ageMin: spec.ageMin, ageMax: spec.ageMax, interests: spec.interests, narrow: spec.narrow }
        ),
        creativePayload: buildCreativePayload({
          creative: {
            adName: spec.baseName,
            creativeName: spec.baseName,
            pageId: spec.pageId,
            mode: "existing_post",
            existingPostId: spec.existingPostId,
            ctaType: spec.ctaType === "NONE" ? "" : spec.ctaType,
            linkUrl: spec.linkUrl,
          },
        }),
      };
    }

    showModal({
      title: "ตรวจสอบ Payload โหมดยิงด่วน",
      wide: true,
      bodyHtml: `<pre class="code-box">${escapeHtml(JSON.stringify(preview, null, 2))}</pre>`,
      footerHtml: `<button type="button" class="btn btn--primary" id="modal-ok">ปิด</button>`,
      onMount: (m, c) => m.querySelector("#modal-ok")?.addEventListener("click", c),
    });
  });

  // Launch!
  container.querySelector("#qc-launch-btn")?.addEventListener("click", () =>
    launchQuickFlow(container, ctx, assets, hooks)
  );
}

async function activateCampaignTree(client, campaignId) {
  if (typeof client.getCampaignBundle === "function") {
    const bundle = await client.getCampaignBundle(campaignId).catch(() => null);
    if (bundle) {
      for (const as of bundle.adSets || []) {
        await client.updateAdSet(as.id, { status: "ACTIVE" }).catch(() => {});
      }
      for (const ad of bundle.ads || []) {
        await client.updateAd(ad.id, { status: "ACTIVE" }).catch(() => {});
      }
    }
  }
  await client.updateCampaign(campaignId, { status: "ACTIVE" });
}

async function launchSingleQuickItem(client, accountId, currency, spec, setProgress) {
  const total = Math.max(1, Math.min(10, Number(spec.totalCampaigns || 1)));
  const namingMode = spec.copyNamingMode || "same";
  const camp1Name = formatDuplicateCampaignName(spec.baseName, 1, total, namingMode);

  if (spec.launchMethod === "fresh_preset") {
    const fresh = buildQuickFreshSpec(spec);
    fresh.campaign.name = camp1Name;
    fresh.campaign.status = "PAUSED";
    fresh.adSet.status = total > 1 ? "PAUSED" : spec.status;
    fresh.creative.status = total > 1 ? "PAUSED" : spec.status;
    if (fresh.creative.ctaType === "NONE") fresh.creative.ctaType = "";

    setProgress(`กำลังสร้างแคมเปญใหม่ #1/${total}: ${escapeHtml(camp1Name)}...`);
    const campRes = await client.createCampaign(accountId, buildCampaignPayload(fresh, currency));
    const asRes = await client.createAdSet(accountId, buildAdSetPayload(fresh, campRes.id, currency));
    const crRes = await createCreativeWithOptionalCtaFallback(client, accountId, fresh, {}, {
      autoFallback: spec.autoFallbackCtaCreative,
    });
    const adRes = await client.createAd(accountId, buildAdPayload(fresh, asRes.id, crRes.id));

    const allCampaignIds = [campRes.id];
    if (total > 1) {
      setProgress(`กำลังทำซ้ำอีก ${total - 1} แคมเปญ (รวมเป็น ${total} ชุด)...`);
      const dupRes = await client.duplicateEntity("campaign", campRes.id, total - 1, {
        namingMode,
        baseName: spec.baseName,
      });
      allCampaignIds.push(...(dupRes.copied_ids || []));
    }

    if (spec.status === "ACTIVE") {
      setProgress(`กำลังเปิดใช้งานทั้ง ${allCampaignIds.length} แคมเปญพร้อมกัน...`);
      for (const cid of allCampaignIds) {
        await activateCampaignTree(client, cid);
      }
    }

    return {
      campaignId: campRes.id,
      campaignIds: allCampaignIds,
      adSetId: asRes.id,
      adId: adRes.id,
      creativeId: crRes.id,
      warning: crRes.warning,
    };
  }

  // Clone from Baseline safely: keep PAUSED until Ad Set targeting & new Post/CTA Creative are attached!
  setProgress(`1/6 กำลังคัดลอกแคมเปญต้นแบบสำหรับ "${escapeHtml(camp1Name)}"...`);
  const cloned = await client.cloneCampaignAndGetChildren(spec.baselineCampaignId);
  const newCampId = cloned.campaignId;
  const clonedAdSet = cloned.adSets?.[0];
  const clonedAd = cloned.ads?.[0];
  if (!clonedAdSet || !clonedAd) {
    throw new Error("แคมเปญต้นแบบที่เลือกต้องมีอย่างน้อย 1 ชุดโฆษณา และ 1 โฆษณา");
  }

  setProgress(`2/6 กำลังอัปเดตชื่อและงบแคมเปญ #1...`);
  const campPatch = { name: camp1Name, status: "PAUSED" };
  if (spec.dailyBudget && Number(spec.dailyBudget) > 0) {
    campPatch.daily_budget = toMinorUnits(spec.dailyBudget, currency);
  }
  await client.updateCampaign(newCampId, campPatch);

  setProgress(`3/6 กำลังอัปเดตอายุและกลุ่มเป้าหมายชั้นที่ 1...`);
  const mergedTargeting = mergeClonedTargeting(clonedAdSet.targeting || {}, {
    ageMin: spec.ageMin,
    ageMax: spec.ageMax,
    interests: spec.interests,
    narrow: spec.narrow,
  });
  await client.updateAdSet(clonedAdSet.id, {
    name: spec.baseName,
    targeting: mergedTargeting,
    status: "PAUSED",
  });

  setProgress(`4/6 กำลังผูกโพสต์ใหม่ ปุ่ม CTA และลิงก์...`);
  const adSpec = {
    creative: {
      adName: spec.baseName,
      creativeName: spec.baseName,
      pageId: spec.pageId,
      mode: "existing_post",
      existingPostId: spec.existingPostId,
      ctaType: spec.ctaType === "NONE" ? "" : spec.ctaType,
      linkUrl: spec.linkUrl,
      urlTags: spec.urlTags,
    },
  };
  const crRes = await createCreativeWithOptionalCtaFallback(client, accountId, adSpec, {}, {
    autoFallback: spec.autoFallbackCtaCreative,
  });

  await client.updateAd(clonedAd.id, {
    name: spec.baseName,
    creative: { creative_id: crRes.id },
    status: "PAUSED",
  });

  const allCampaignIds = [newCampId];
  if (total > 1) {
    setProgress(`5/6 กำลังทำซ้ำอีก ${total - 1} แคมเปญ (รวมเป็น ${total} ชุด)...`);
    const dupRes = await client.duplicateEntity("campaign", newCampId, total - 1, {
      namingMode,
      baseName: spec.baseName,
    });
    allCampaignIds.push(...(dupRes.copied_ids || []));
  }

  if (spec.status === "ACTIVE") {
    setProgress(`6/6 กำลังเปิดใช้งานทั้ง ${allCampaignIds.length} แคมเปญ...`);
    for (const cid of allCampaignIds) {
      await activateCampaignTree(client, cid);
    }
  }

  return {
    campaignId: newCampId,
    campaignIds: allCampaignIds,
    adSetId: clonedAdSet.id,
    adId: clonedAd.id,
    creativeId: crRes.id,
    warning: crRes.warning,
  };
}

async function launchQuickFlow(container, ctx, assets, hooks) {
  const items = quickState.queue.length > 0
    ? [...quickState.queue]
    : [buildQuickSpecFromForm(assets)];

  for (let i = 0; i < items.length; i++) {
    const valRes = validateQuickCloneSpec(items[i]);
    if (!valRes.valid) {
      showModal({
        title: `ข้อมูลชุดที่ ${i + 1} ยังไม่ครบ`,
        bodyHtml: `<ul style="margin:0;padding-left:18px;color:#fecaca;">${valRes.errors
          .map((e) => `<li>${escapeHtml(e)}</li>`)
          .join("")}</ul>`,
        footerHtml: `<button type="button" class="btn btn--primary" id="modal-ok">ตกลง</button>`,
        onMount: (m, c) => m.querySelector("#modal-ok")?.addEventListener("click", c),
      });
      return;
    }
  }

  const progressBox = container.querySelector("#qc-progress");
  const launchBtn = container.querySelector("#qc-launch-btn");
  const setProgress = (html, cls = "alert alert--info") => {
    if (progressBox) {
      progressBox.className = cls;
      progressBox.innerHTML = html;
    }
  };

  quickState.launching = true;
  if (launchBtn) launchBtn.disabled = true;

  const client = getAdsClient(ctx.settings);
  const currency = ctx.account?.currency || "THB";
  const results = [];
  const warnings = [];

  try {
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const prefix = items.length > 1 ? `[${idx + 1}/${items.length}] ` : "";
      const res = await launchSingleQuickItem(
        client,
        ctx.accountId,
        currency,
        item,
        (msg) => setProgress(`${prefix}${msg}`)
      );
      results.push({ name: item.baseName, ...res });
      if (res.warning) warnings.push(`${item.baseName}: ${res.warning}`);
    }

    const totalCreated = results.reduce((sum, r) => sum + (r.campaignIds?.length || 1), 0);

    await appendLog({
      category: "create",
      status: warnings.length > 0 ? "warn" : "ok",
      accountId: ctx.accountId,
      title: `ยิงด่วน Affiliate สำเร็จ ${totalCreated} แคมเปญ`,
      detail: results
        .map((r) => `${r.name} (${(r.campaignIds || [r.campaignId]).length} ชุด: ${(r.campaignIds || [r.campaignId]).join(", ")})`)
        .join(" • "),
    });

    if (quickState.queue.length > 0) {
      quickState.queue = [];
    }

    setProgress(
      `<strong>สร้างสำเร็จ ${totalCreated} แคมเปญ!</strong><br>
       ${results
         .map((r) => {
           const ids = r.campaignIds || [r.campaignId];
           return `• ${escapeHtml(r.name)} (${ids.length} ชุด: ${ids.map((id) => `<code>${escapeHtml(id)}</code>`).join(", ")})`;
         })
         .join("<br>")}
       ${warnings.length > 0 ? `<div style="margin-top:6px;color:#fde68a;">หมายเหตุ: ${warnings.map(escapeHtml).join("<br>")}</div>` : ""}
       <div class="row" style="margin-top:8px;">
         <button type="button" class="btn btn--xs btn--primary" id="qc-go-dash">ดูในหน้าควบคุมแอด</button>
         <button type="button" class="btn btn--xs btn--ghost" id="qc-clear-next">ล้าง 5 ช่องเพื่อยิงสินค้าถัดไป</button>
       </div>`,
      warnings.length > 0 ? "alert alert--warn" : "alert alert--info"
    );

    progressBox?.querySelector("#qc-go-dash")?.addEventListener("click", () => ctx.navigate("dashboard"));
    progressBox?.querySelector("#qc-clear-next")?.addEventListener("click", () => {
      quickState.form.baseName = "";
      quickState.form.existingPostId = "";
      quickState.form.linkUrl = "";
      quickState.form.interests = [];
      quickState.reachEstimate = null;
      quickState.reachEval = null;
      quickState.aiResult = null;
      quickState.reachStale = false;
      paintQuickCreator(container, ctx, assets, hooks);
    });

    hooks.onCreated?.();
    showToast(`สร้างโฆษณาสำเร็จ ${totalCreated} แคมเปญ`, "success");
  } catch (err) {
    await appendLog({
      category: "error",
      status: "error",
      accountId: ctx.accountId,
      title: "ยิงด่วน Affiliate ไม่สำเร็จ",
      detail: err.message,
    });
    setProgress(`<strong>เกิดข้อผิดพลาด:</strong> ${escapeHtml(err.message)}`, "alert alert--danger");
    showToast(err.message || "สร้างโฆษณาไม่สำเร็จ", "error");
  } finally {
    quickState.launching = false;
    if (launchBtn) launchBtn.disabled = false;
  }
}
