/**
 * 3-Layer Ad Creator View:
 * Campaign (ODAX, CBO/ABO, Existing/New) -> Ad Set (Targeting, Pixel, Placements)
 * -> Ad Creative (Existing Post, Image/Video upload, Messenger Greeting)
 * + Templates + Bulk Launch Matrix + JSON Payload Preview + Live Launch Execution.
 */

import {
  BID_STRATEGIES,
  CONVERSION_EVENTS,
  COUNTRIES,
  CTA_TYPES,
  DEFAULT_NARROW_TARGETING,
  DEFAULT_TARGETING_CRITERIA,
  ODAX_OBJECTIVES,
  PLACEMENTS,
  SPECIAL_AD_CATEGORIES,
} from "../../lib/constants.js";
import { getAdsClient } from "../../lib/meta-api.js";
import {
  buildAdPayload,
  buildAdSetPayload,
  buildCampaignPayload,
  buildCreativePayload,
  expandBulkVariants,
  validateAdPlan,
} from "../../lib/payload-builder.js";
import { appendLog, deleteTemplate, getTemplates, saveTemplate } from "../../lib/storage.js";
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
import { createCreativeWithOptionalCtaFallback, renderQuickCreator } from "./quick-creator.js";

function createDefaultDraft() {
  return {
    campaign: {
      mode: "new", // "new" | "existing"
      existingCampaignId: "",
      name: "แคมเปญทักแชทใหม่",
      objective: "OUTCOME_ENGAGEMENT",
      budgetMode: "ABO", // "ABO" | "CBO"
      budgetType: "daily",
      budgetAmount: 500,
      bidStrategy: "LOWEST_COST_WITHOUT_CAP",
      bidAmount: "",
      specialAdCategories: ["NONE"],
      status: "PAUSED",
    },
    adSet: {
      name: "ชุดโฆษณา กลุ่มหลัก 25-45",
      budgetType: "daily",
      budgetAmount: 500,
      bidStrategy: "LOWEST_COST_WITHOUT_CAP",
      bidAmount: "",
      destinationType: "MESSENGER",
      optimizationGoal: "CONVERSATIONS",
      pixelId: "",
      conversionEvent: "PURCHASE",
      startTime: "",
      endTime: "",
      placementMode: "automatic", // "automatic" | "manual"
      targeting: {
        countries: ["TH"],
        ageMin: 25,
        ageMax: 45,
        gender: 0,
        advantageAudience: true,
        interests: [],
        narrow: { enabled: false, interests: [], behaviors: [] },
        customAudiences: [],
        excludedAudiences: [],
        placements: {
          facebook: ["feed", "facebook_reels", "story"],
          instagram: ["stream", "reels"],
          messenger: ["messenger_inbox"],
          audience_network: [],
        },
      },
    },
    creative: {
      adName: "Ad 01 — โปรโมชั่นหลัก",
      pageId: "",
      mode: "existing_post", // "existing_post" | "image" | "video"
      existingPostId: "",
      imageHash: "",
      videoId: "",
      primaryText: "",
      headline: "",
      description: "",
      linkUrl: "",
      urlTags: "utm_source=facebook&utm_medium=paid",
      ctaType: "MESSAGE_PAGE",
      messengerGreeting: {
        greetingText: "สวัสดีครับ สนใจสินค้ารายการไหนสอบถามได้เลยครับ",
        iceBreakers: ["ขอทราบราคาและโปรโมชั่น", "มีบริการเก็บเงินปลายทางไหม", ""],
      },
    },
    bulk: {
      enabled: false,
      adSetVariants: [
        { suffix: "25-34", budgetAmount: 500, ageMin: 25, ageMax: 34 },
        { suffix: "35-49", budgetAmount: 500, ageMin: 35, ageMax: 49 },
      ],
      creativeVariants: [
        { suffix: "Copy A", headline: "โปรโมชั่นลดพิเศษวันนี้!" },
      ],
    },
  };
}

const creatorState = {
  creatorMode: "quick", // "quick" | "full"
  draft: createDefaultDraft(),
  imageFile: null,
  imagePreviewUrl: "",
  videoFile: null,
  loadedAccountId: "",
  aiBusy: false,
  reachBusy: false,
  reachEstimate: null,
  reachEval: null,
  reachStale: false,
  aiResult: null,
  assets: {
    pages: [],
    pagePosts: [],
    pixels: [],
    audiences: [],
    campaigns: [],
    templates: [],
  },
  interestResults: [],
  launching: false,
};

async function loadCreatorAssets(ctx) {
  const client = getAdsClient(ctx.settings);
  const templates = await getTemplates();
  creatorState.assets.templates = templates;

  if (!ctx.accountId) return;
  if (creatorState.loadedAccountId === ctx.accountId && creatorState.assets.pages.length > 0) {
    return;
  }

  try {
    const [pages, pixels, audiences, campaigns] = await Promise.all([
      client.getPages().catch(() => []),
      client.getPixels(ctx.accountId).catch(() => []),
      client.getCustomAudiences(ctx.accountId).catch(() => []),
      client.listEntitiesWithInsights(ctx.accountId, "campaign", "today").catch(() => []),
    ]);

    creatorState.assets = {
      ...creatorState.assets,
      pages,
      pixels,
      audiences,
      campaigns,
      templates,
    };
    creatorState.loadedAccountId = ctx.accountId;

    if (!creatorState.draft.creative.pageId && pages.length > 0) {
      creatorState.draft.creative.pageId = pages[0].id;
    }
    if (creatorState.draft.creative.pageId) {
      creatorState.assets.pagePosts = await client
        .getPagePosts(creatorState.draft.creative.pageId)
        .catch(() => []);
    }
    if (!creatorState.draft.adSet.pixelId && pixels.length > 0) {
      creatorState.draft.adSet.pixelId = pixels[0].id;
    }
    if (!creatorState.draft.campaign.existingCampaignId && campaigns.length > 0) {
      creatorState.draft.campaign.existingCampaignId = campaigns[0].id;
    }
  } catch (err) {
    showToast(err.message || "โหลดข้อมูลเพจ/Pixel ไม่สำเร็จ", "warn");
  }
}

export async function renderCreatorView(container, ctx) {
  if (!ctx.accountId) {
    container.innerHTML = `
      <div class="empty-state">
        <p><strong>กรุณาเชื่อมต่อบัญชีโฆษณาก่อนสร้างแอด</strong></p>
        <button type="button" class="btn btn--primary" id="cr-go-settings" style="margin-top:8px;">ไปหน้าตั้งค่า</button>
      </div>
    `;
    container.querySelector("#cr-go-settings")?.addEventListener("click", () => ctx.navigate("settings"));
    return;
  }

  await loadCreatorAssets(ctx);
  paintCreatorShell(container, ctx);
}

async function paintCreatorShell(container, ctx) {
  const mode = creatorState.creatorMode;
  container.innerHTML = `
    <div class="segmented" style="width:100%;" id="cr-top-mode-switch">
      <button type="button" class="segmented__btn ${mode === "quick" ? "is-active" : ""}" data-crmode="quick" style="flex:1;">
        ⚡ ยิงด่วนจากต้นแบบ (Quick Affiliate)
      </button>
      <button type="button" class="segmented__btn ${mode === "full" ? "is-active" : ""}" data-crmode="full" style="flex:1;">
        🛠️ สร้างเต็มรูปแบบ (3 ชั้น + Bulk)
      </button>
    </div>
    <div id="cr-mode-body" style="display:flex;flex-direction:column;gap:12px;"></div>
  `;

  container.querySelector("#cr-top-mode-switch")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-crmode]");
    if (!btn || btn.dataset.crmode === creatorState.creatorMode) return;
    creatorState.creatorMode = btn.dataset.crmode;
    paintCreatorShell(container, ctx);
  });

  const body = container.querySelector("#cr-mode-body");
  if (mode === "quick") {
    await renderQuickCreator(body, ctx, creatorState.assets, {
      onCreated: () => {
        creatorState.loadedAccountId = "";
      },
    });
  } else {
    paintCreator(body, ctx);
  }
}

function paintCreator(container, ctx) {
  const d = creatorState.draft;
  const currency = ctx.account?.currency || "THB";
  const objMeta = ODAX_OBJECTIVES[d.campaign.objective] || ODAX_OBJECTIVES.OUTCOME_ENGAGEMENT;
  const isABO = d.campaign.mode === "existing" || d.campaign.budgetMode !== "CBO";
  const isMessaging = d.adSet.destinationType === "MESSENGER" || d.creative.ctaType === "MESSAGE_PAGE";
  const planPreview = expandBulkVariants(d);

  container.innerHTML = `
    <!-- Top Template & Bulk Toolbar -->
    <div class="card">
      <div class="row row--between">
        <div class="row" style="flex:1;min-width:190px;">
          <select id="cr-template-select" class="select" style="flex:1;">
            <option value="">— เลือก Template ที่บันทึกไว้ (${creatorState.assets.templates.length}) —</option>
            ${creatorState.assets.templates
              .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.templateName)}</option>`)
              .join("")}
          </select>
          <button type="button" class="btn btn--xs btn--ghost" id="cr-load-tpl-btn">โหลด</button>
          <button type="button" class="btn btn--xs btn--danger" id="cr-del-tpl-btn" title="ลบ Template ที่เลือก">🗑</button>
        </div>
        <div class="row">
          <button type="button" class="btn btn--xs btn--accent" id="cr-save-tpl-btn">💾 บันทึก Template</button>
          <button type="button" class="btn btn--xs btn--ghost" id="cr-reset-btn">ล้างฟอร์ม</button>
        </div>
      </div>

      <div class="row row--between">
        <label class="check-item">
          <input type="checkbox" id="cr-bulk-toggle" ${d.bulk.enabled ? "checked" : ""}>
          <span><strong>โหมดสร้างหลายชุดพร้อมกัน (Bulk Launch Matrix)</strong></span>
        </label>
        <span class="badge badge--info">
          สร้าง ${planPreview.counts.campaigns} แคมเปญ · ${planPreview.counts.adSets} ชุด · ${planPreview.counts.ads} แอด
        </span>
      </div>
    </div>

    <div class="creator-grid">
      <!-- SECTION 1: CAMPAIGN -->
      <section class="card">
        <div class="card__header">
          <h2 class="card__title">1. แคมเปญ (Campaign)</h2>
          <span class="badge badge--info">ODAX</span>
        </div>

        <div class="segmented" style="width:100%;" id="cr-camp-mode">
          <button type="button" class="segmented__btn ${d.campaign.mode === "new" ? "is-active" : ""}" data-val="new" style="flex:1;">สร้างแคมเปญใหม่</button>
          <button type="button" class="segmented__btn ${d.campaign.mode === "existing" ? "is-active" : ""}" data-val="existing" style="flex:1;">ใช้แคมเปญที่มีอยู่</button>
        </div>

        ${
          d.campaign.mode === "existing"
            ? `<div class="field">
                <label class="field__label" for="cr-existing-camp">เลือกแคมเปญปลายทาง</label>
                <select id="cr-existing-camp" class="select">
                  ${creatorState.assets.campaigns.length === 0
                    ? `<option value="">ไม่พบแคมเปญในบัญชีนี้</option>`
                    : creatorState.assets.campaigns
                        .map(
                          (c) =>
                            `<option value="${escapeHtml(c.id)}" ${c.id === d.campaign.existingCampaignId ? "selected" : ""}>${escapeHtml(c.name)} (${escapeHtml(c.status)})</option>`
                        )
                        .join("")}
                </select>
              </div>`
            : `<div class="field">
                <label class="field__label" for="cr-camp-name">ชื่อแคมเปญ</label>
                <input type="text" id="cr-camp-name" class="input" value="${escapeHtml(d.campaign.name)}">
              </div>

              <div class="field">
                <label class="field__label" for="cr-objective">เป้าหมาย (Objective)</label>
                <select id="cr-objective" class="select">
                  ${Object.values(ODAX_OBJECTIVES)
                    .map(
                      (o) =>
                        `<option value="${o.key}" ${o.key === d.campaign.objective ? "selected" : ""}>${escapeHtml(o.label)}</option>`
                    )
                    .join("")}
                </select>
                <span class="field__hint">${escapeHtml(objMeta.description)}</span>
              </div>

              <div class="grid-2">
                <div class="field">
                  <label class="field__label" for="cr-budget-mode">รูปแบบงบประมาณ</label>
                  <select id="cr-budget-mode" class="select">
                    <option value="ABO" ${d.campaign.budgetMode === "ABO" ? "selected" : ""}>ABO (งบระดับชุดโฆษณา)</option>
                    <option value="CBO" ${d.campaign.budgetMode === "CBO" ? "selected" : ""}>CBO (งบระดับแคมเปญ)</option>
                  </select>
                </div>
                <div class="field">
                  <label class="field__label" for="cr-camp-status">สถานะเมื่อสร้างเสร็จ</label>
                  <select id="cr-camp-status" class="select">
                    <option value="PAUSED" ${d.campaign.status === "PAUSED" ? "selected" : ""}>พักไว้ตรวจก่อน (PAUSED)</option>
                    <option value="ACTIVE" ${d.campaign.status === "ACTIVE" ? "selected" : ""}>ยิงทันที (ACTIVE)</option>
                  </select>
                </div>
              </div>

              ${
                d.campaign.budgetMode === "CBO"
                  ? `<div class="grid-2">
                      <div class="field">
                        <label class="field__label" for="cr-camp-budget-type">ประเภทงบ CBO</label>
                        <select id="cr-camp-budget-type" class="select">
                          <option value="daily" ${d.campaign.budgetType === "daily" ? "selected" : ""}>รายวัน (Daily)</option>
                          <option value="lifetime" ${d.campaign.budgetType === "lifetime" ? "selected" : ""}>ตลอดอายุ (Lifetime)</option>
                        </select>
                      </div>
                      <div class="field">
                        <label class="field__label" for="cr-camp-budget-amt">งบประมาณ (${escapeHtml(currency)})</label>
                        <input type="number" id="cr-camp-budget-amt" class="input" min="1" value="${escapeHtml(d.campaign.budgetAmount)}">
                      </div>
                    </div>
                    <div class="grid-2">
                      <div class="field">
                        <label class="field__label" for="cr-camp-bid-strategy">กลยุทธ์ประมูล (Bid Strategy)</label>
                        <select id="cr-camp-bid-strategy" class="select">
                          ${BID_STRATEGIES.map(
                            (b) => `<option value="${b.value}" ${b.value === d.campaign.bidStrategy ? "selected" : ""}>${escapeHtml(b.label)}</option>`
                          ).join("")}
                        </select>
                      </div>
                      ${
                        d.campaign.bidStrategy !== "LOWEST_COST_WITHOUT_CAP"
                          ? `<div class="field">
                              <label class="field__label" for="cr-camp-bid-amt">เพดานราคา Bid (${escapeHtml(currency)})</label>
                              <input type="number" id="cr-camp-bid-amt" class="input" min="1" value="${escapeHtml(d.campaign.bidAmount)}">
                            </div>`
                          : "<div></div>"
                      }
                    </div>`
                  : ""
              }

              <div class="field">
                <label class="field__label" for="cr-special-cat">หมวดหมู่โฆษณาพิเศษ (Special Ad Category)</label>
                <select id="cr-special-cat" class="select">
                  ${SPECIAL_AD_CATEGORIES.map(
                    (s) =>
                      `<option value="${s.value}" ${(d.campaign.specialAdCategories?.[0] || "NONE") === s.value ? "selected" : ""}>${escapeHtml(s.label)}</option>`
                  ).join("")}
                </select>
              </div>`
        }
      </section>

      <!-- SECTION 2: AD SET & TARGETING -->
      <section class="card">
        <div class="card__header">
          <h2 class="card__title">2. ชุดโฆษณา & กลุ่มเป้าหมาย (Ad Set)</h2>
        </div>

        <div class="field">
          <label class="field__label" for="cr-adset-name">ชื่อชุดโฆษณา</label>
          <input type="text" id="cr-adset-name" class="input" value="${escapeHtml(d.adSet.name)}">
        </div>

        <div class="grid-2">
          <div class="field">
            <label class="field__label" for="cr-dest-type">ปลายทางคอนเวอร์ชัน</label>
            <select id="cr-dest-type" class="select">
              ${objMeta.destinationTypes
                .map(
                  (dt) =>
                    `<option value="${dt.value}" ${dt.value === d.adSet.destinationType ? "selected" : ""}>${escapeHtml(dt.label)}</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="cr-opt-goal">เป้าหมายการปรับให้เหมาะสม</label>
            <select id="cr-opt-goal" class="select">
              ${objMeta.optimizationGoals
                .map(
                  (g) =>
                    `<option value="${g.value}" ${g.value === d.adSet.optimizationGoal ? "selected" : ""}>${escapeHtml(g.label)}</option>`
                )
                .join("")}
            </select>
          </div>
        </div>

        ${
          isABO
            ? `<div class="grid-2">
                <div class="field">
                  <label class="field__label" for="cr-adset-budget-type">ประเภทงบชุดโฆษณา</label>
                  <select id="cr-adset-budget-type" class="select">
                    <option value="daily" ${d.adSet.budgetType === "daily" ? "selected" : ""}>รายวัน (Daily)</option>
                    <option value="lifetime" ${d.adSet.budgetType === "lifetime" ? "selected" : ""}>ตลอดอายุ (Lifetime)</option>
                  </select>
                </div>
                <div class="field">
                  <label class="field__label" for="cr-adset-budget-amt">งบประมาณ (${escapeHtml(currency)})</label>
                  <input type="number" id="cr-adset-budget-amt" class="input" min="1" value="${escapeHtml(d.adSet.budgetAmount)}">
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label class="field__label" for="cr-adset-bid-strategy">กลยุทธ์ประมูล (Bid)</label>
                  <select id="cr-adset-bid-strategy" class="select">
                    ${BID_STRATEGIES.map(
                      (b) => `<option value="${b.value}" ${b.value === d.adSet.bidStrategy ? "selected" : ""}>${escapeHtml(b.label)}</option>`
                    ).join("")}
                  </select>
                </div>
                ${
                  d.adSet.bidStrategy !== "LOWEST_COST_WITHOUT_CAP"
                    ? `<div class="field">
                        <label class="field__label" for="cr-adset-bid-amt">เพดานราคา Bid (${escapeHtml(currency)})</label>
                        <input type="number" id="cr-adset-bid-amt" class="input" min="1" value="${escapeHtml(d.adSet.bidAmount)}">
                      </div>`
                    : "<div></div>"
                }
              </div>`
            : ""
        }

        ${
          d.adSet.destinationType === "WEBSITE"
            ? `<div class="grid-2">
                <div class="field">
                  <label class="field__label" for="cr-pixel">Meta Pixel</label>
                  <select id="cr-pixel" class="select">
                    <option value="">— เลือก Pixel —</option>
                    ${creatorState.assets.pixels
                      .map(
                        (px) =>
                          `<option value="${escapeHtml(px.id)}" ${px.id === d.adSet.pixelId ? "selected" : ""}>${escapeHtml(px.name)}</option>`
                      )
                      .join("")}
                  </select>
                </div>
                <div class="field">
                  <label class="field__label" for="cr-conv-event">Conversion Event</label>
                  <select id="cr-conv-event" class="select">
                    ${CONVERSION_EVENTS.map(
                      (ev) => `<option value="${ev.value}" ${ev.value === d.adSet.conversionEvent ? "selected" : ""}>${escapeHtml(ev.label)}</option>`
                    ).join("")}
                  </select>
                </div>
              </div>`
            : ""
        }

        <div class="grid-2">
          <div class="field">
            <label class="field__label" for="cr-start-time">เริ่มยิง (ไม่บังคับ)</label>
            <input type="datetime-local" id="cr-start-time" class="input" value="${escapeHtml(d.adSet.startTime)}">
          </div>
          <div class="field">
            <label class="field__label" for="cr-end-time">สิ้นสุด (ไม่บังคับ)</label>
            <input type="datetime-local" id="cr-end-time" class="input" value="${escapeHtml(d.adSet.endTime)}">
          </div>
        </div>

        <hr class="divider">

        <!-- Targeting -->
        <div class="field">
          <label class="field__label" for="cr-country-add">ประเทศเป้าหมาย</label>
          <div class="chip-list" id="cr-country-chips">
            ${d.adSet.targeting.countries
              .map(
                (code) =>
                  `<span class="chip">${escapeHtml(COUNTRIES.find((c) => c.code === code)?.label || code)} <button type="button" class="chip__remove" data-rm-country="${escapeHtml(code)}">×</button></span>`
              )
              .join("")}
          </div>
          <select id="cr-country-add" class="select" style="margin-top:4px;">
            <option value="">+ เพิ่มประเทศ...</option>
            ${COUNTRIES.filter((c) => !d.adSet.targeting.countries.includes(c.code))
              .map((c) => `<option value="${c.code}">${escapeHtml(c.label)}</option>`)
              .join("")}
          </select>
        </div>

        <div class="grid-3">
          <div class="field">
            <label class="field__label" for="cr-age-min">อายุต่ำสุด</label>
            <input type="number" id="cr-age-min" class="input" min="18" max="65" value="${escapeHtml(d.adSet.targeting.ageMin)}">
          </div>
          <div class="field">
            <label class="field__label" for="cr-age-max">อายุสูงสุด</label>
            <input type="number" id="cr-age-max" class="input" min="18" max="65" value="${escapeHtml(d.adSet.targeting.ageMax)}">
          </div>
          <div class="field">
            <label class="field__label" for="cr-gender">เพศ</label>
            <select id="cr-gender" class="select">
              <option value="0" ${Number(d.adSet.targeting.gender) === 0 ? "selected" : ""}>ทั้งหมด</option>
              <option value="2" ${Number(d.adSet.targeting.gender) === 2 ? "selected" : ""}>หญิง</option>
              <option value="1" ${Number(d.adSet.targeting.gender) === 1 ? "selected" : ""}>ชาย</option>
            </select>
          </div>
        </div>

        <label class="check-item">
          <input type="checkbox" id="cr-adv-audience" ${d.adSet.targeting.advantageAudience ? "checked" : ""}>
          <span>เปิดใช้ <strong>Advantage+ Audience</strong> (ให้ AI ของ Meta ช่วยขยายกลุ่มเป้าหมาย)</span>
        </label>

        <!-- Interest Search -->
        <div class="field">
          <div class="field__label">
            <label for="cr-interest-search">ความสนใจ (Detailed Targeting / Interests)</label>
            <div class="row" style="gap:4px;">
              <button type="button" class="btn btn--xs btn--accent" id="cr-ai-suggest-btn" ${creatorState.aiBusy ? "disabled" : ""}>
                ${creatorState.aiBusy ? "⏳ AI..." : "✨ AI จัดกลุ่มเป้าหมาย"}
              </button>
              <button type="button" class="btn btn--xs btn--ghost" id="cr-check-reach-btn" ${creatorState.reachBusy ? "disabled" : ""}>
                ${creatorState.reachBusy ? "⏳ เช็ก..." : "📊 เช็กขนาดกลุ่ม"}
              </button>
            </div>
          </div>
          <div class="chip-list" id="cr-interest-chips">
            ${d.adSet.targeting.interests
              .map(
                (i) =>
                  `<span class="chip">${escapeHtml(i.name)} <button type="button" class="chip__remove" data-rm-interest="${escapeHtml(i.id)}">×</button></span>`
              )
              .join("")}
          </div>
          <input type="search" id="cr-interest-search" class="input" placeholder="พิมพ์ค้นหาความสนใจ เช่น แฟชั่น, เครื่องสำอาง, แต่งบ้าน..." style="margin-top:4px;">
          <div id="cr-interest-results" class="dropdown-results ${creatorState.interestResults.length === 0 ? "hidden" : ""}">
            ${creatorState.interestResults
              .map(
                (item) =>
                  `<button type="button" class="dropdown-item" data-add-interest="${escapeHtml(item.id)}" data-interest-name="${escapeHtml(item.name)}">
                    <span>${escapeHtml(item.name)}</span>
                    <span class="field__hint">${item.audience_size_upper_bound ? formatInt(item.audience_size_upper_bound) : ""}</span>
                  </button>`
              )
              .join("")}
          </div>
          ${
            creatorState.reachEstimate || creatorState.aiResult
              ? `<div style="margin-top:6px;">
                  ${renderReachEstimateBox({
                    estimate: creatorState.reachEstimate,
                    evaluation: creatorState.reachEval,
                    criteria: normalizeCriteria(ctx.settings?.ai?.criteria || DEFAULT_TARGETING_CRITERIA),
                    aiResult: creatorState.aiResult,
                    stale: creatorState.reachStale,
                    idPrefix: "cr",
                  })}
                </div>`
              : ""
          }
        </div>

        <!-- Narrow Audience Layer 2 -->
        <details ${(d.adSet.targeting.narrow?.enabled) ? "open" : ""}>
          <summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--text-secondary);">
            🎯 จำกัดกลุ่มเป้าหมายให้แคบลง (และยังต้องตรงกับ — Narrow Audience)
          </summary>
          <div style="margin-top:6px;padding:8px;background:var(--bg-input);border-radius:7px;display:flex;flex-direction:column;gap:8px;">
            <div class="row row--between">
              <label class="check-item">
                <input type="checkbox" id="cr-narrow-toggle" ${d.adSet.targeting.narrow?.enabled ? "checked" : ""}>
                <span>เปิดใช้ชั้นที่ 2 (และยังต้องตรงกับ)</span>
              </label>
              <div class="row">
                <button type="button" class="btn btn--xs btn--accent" id="cr-apply-aff-narrow">ใส่สูตร Affiliate</button>
                <button type="button" class="btn btn--xs btn--ghost" id="cr-clear-narrow">ล้าง</button>
              </div>
            </div>
            <div class="chip-list">
              ${(d.adSet.targeting.narrow?.interests || [])
                .map((i) => `<span class="chip">ความสนใจ: ${escapeHtml(i.name)}</span>`)
                .join("")}
              ${(d.adSet.targeting.narrow?.behaviors || [])
                .map((b) => `<span class="chip">พฤติกรรม: ${escapeHtml(b.name)}</span>`)
                .join("")}
              ${
                !(d.adSet.targeting.narrow?.interests?.length || d.adSet.targeting.narrow?.behaviors?.length)
                  ? `<span class="field__hint">ยังไม่ได้เลือกเงื่อนไขชั้นที่ 2</span>`
                  : ""
              }
            </div>
          </div>
        </details>

        <!-- Custom Audiences -->
        <div class="grid-2">
          <div class="field">
            <label class="field__label" for="cr-ca-include">รวม Custom/Lookalike Audience</label>
            <select id="cr-ca-include" class="select">
              <option value="">+ เพิ่มกลุ่มเป้าหมาย...</option>
              ${creatorState.assets.audiences
                .filter((a) => !d.adSet.targeting.customAudiences.some((x) => x.id === a.id))
                .map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`)
                .join("")}
            </select>
            <div class="chip-list">
              ${d.adSet.targeting.customAudiences
                .map(
                  (a) =>
                    `<span class="chip">${escapeHtml(a.name)} <button type="button" class="chip__remove" data-rm-ca="${escapeHtml(a.id)}">×</button></span>`
                )
                .join("")}
            </div>
          </div>

          <div class="field">
            <label class="field__label" for="cr-ca-exclude">ไม่รวม (Exclude Audience)</label>
            <select id="cr-ca-exclude" class="select">
              <option value="">+ ยกเว้นกลุ่ม...</option>
              ${creatorState.assets.audiences
                .filter((a) => !d.adSet.targeting.excludedAudiences.some((x) => x.id === a.id))
                .map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`)
                .join("")}
            </select>
            <div class="chip-list">
              ${d.adSet.targeting.excludedAudiences
                .map(
                  (a) =>
                    `<span class="chip">${escapeHtml(a.name)} <button type="button" class="chip__remove" data-rm-exca="${escapeHtml(a.id)}">×</button></span>`
                )
                .join("")}
            </div>
          </div>
        </div>

        <!-- Placements -->
        <div class="field">
          <label class="field__label" for="cr-placement-mode">ตำแหน่งจัดวาง (Placements)</label>
          <select id="cr-placement-mode" class="select">
            <option value="automatic" ${d.adSet.placementMode === "automatic" ? "selected" : ""}>Advantage+ Placements (อัตโนมัติ — แนะนำ)</option>
            <option value="manual" ${d.adSet.placementMode === "manual" ? "selected" : ""}>เลือกตำแหน่งเอง (Manual Placements)</option>
          </select>
        </div>

        ${
          d.adSet.placementMode === "manual"
            ? `<div class="card" style="background:var(--bg-input);padding:8px;">
                ${Object.entries(PLACEMENTS)
                  .map(
                    ([plat, items]) => `
                      <div>
                        <div class="field__label" style="margin-bottom:4px;text-transform:uppercase;">${escapeHtml(plat)}</div>
                        <div class="check-grid">
                          ${items
                            .map((pos) => {
                              const checked = (d.adSet.targeting.placements[plat] || []).includes(pos.value);
                              return `<label class="check-item">
                                <input type="checkbox" class="cr-place-cb" data-plat="${plat}" value="${pos.value}" ${checked ? "checked" : ""}>
                                <span>${escapeHtml(pos.label)}</span>
                              </label>`;
                            })
                            .join("")}
                        </div>
                      </div>
                    `
                  )
                  .join("")}
              </div>`
            : ""
        }
      </section>

      <!-- SECTION 3: AD CREATIVE -->
      <section class="card creator-span-full">
        <div class="card__header">
          <h2 class="card__title">3. ชิ้นงานโฆษณา (Ad & Creative)</h2>
        </div>

        <div class="grid-2">
          <div class="field">
            <label class="field__label" for="cr-ad-name">ชื่อชิ้นงาน (Ad Name)</label>
            <input type="text" id="cr-ad-name" class="input" value="${escapeHtml(d.creative.adName)}">
          </div>
          <div class="field">
            <label class="field__label" for="cr-page">Facebook Page</label>
            <select id="cr-page" class="select">
              <option value="">— เลือกเพจ —</option>
              ${creatorState.assets.pages
                .map(
                  (p) =>
                    `<option value="${escapeHtml(p.id)}" ${p.id === d.creative.pageId ? "selected" : ""}>${escapeHtml(p.name)}</option>`
                )
                .join("")}
            </select>
          </div>
        </div>

        <div class="segmented" id="cr-creative-mode">
          <button type="button" class="segmented__btn ${d.creative.mode === "existing_post" ? "is-active" : ""}" data-cmode="existing_post">ใช้โพสต์เดิมบนเพจ</button>
          <button type="button" class="segmented__btn ${d.creative.mode === "image" ? "is-active" : ""}" data-cmode="image">อัปโหลดรูปภาพใหม่</button>
          <button type="button" class="segmented__btn ${d.creative.mode === "video" ? "is-active" : ""}" data-cmode="video">อัปโหลดวิดีโอใหม่</button>
        </div>

        ${
          d.creative.mode === "existing_post"
            ? `<div class="grid-2">
                <div class="field">
                  <label class="field__label" for="cr-post-select">เลือกโพสต์ล่าสุดจากเพจ</label>
                  <select id="cr-post-select" class="select">
                    <option value="">— เลือกโพสต์หรือพิมพ์ Post ID ด้านขวา —</option>
                    ${creatorState.assets.pagePosts
                      .map(
                        (post) =>
                          `<option value="${escapeHtml(post.id)}" ${post.id === d.creative.existingPostId ? "selected" : ""}>${escapeHtml((post.message || post.id).slice(0, 65))}</option>`
                      )
                      .join("")}
                  </select>
                </div>
                <div class="field">
                  <label class="field__label" for="cr-post-id">Post ID (pageId_postId หรือ postId)</label>
                  <input type="text" id="cr-post-id" class="input" placeholder="เช่น 110022334401_55001122" value="${escapeHtml(d.creative.existingPostId)}">
                </div>
                <div class="field">
                  <label class="field__label" for="cr-post-cta">ปุ่ม CTA บนโพสต์ (ไม่บังคับ)</label>
                  <select id="cr-post-cta" class="select">
                    <option value="" ${!d.creative.ctaType ? "selected" : ""}>ไม่แทรกปุ่ม CTA เพิ่ม</option>
                    ${CTA_TYPES.map(
                      (c) => `<option value="${c.value}" ${c.value === d.creative.ctaType ? "selected" : ""}>${escapeHtml(c.label)}</option>`
                    ).join("")}
                  </select>
                </div>
                <div class="field">
                  <label class="field__label" for="cr-post-link">ลิงก์ปลายทางสำหรับปุ่ม CTA</label>
                  <input type="url" id="cr-post-link" class="input" placeholder="https://s.shopee.co.th/..." value="${escapeHtml(d.creative.linkUrl)}">
                </div>
              </div>`
            : `
              ${
                d.creative.mode === "image"
                  ? `<div class="grid-2">
                      <div class="field">
                        <label class="field__label" for="cr-image-file">เลือกไฟล์รูปภาพโฆษณา</label>
                        <input type="file" id="cr-image-file" class="input" accept="image/*">
                        ${
                          creatorState.imagePreviewUrl
                            ? `<img class="media-preview" src="${escapeHtml(creatorState.imagePreviewUrl)}" alt="Preview">`
                            : ""
                        }
                      </div>
                      <div class="field">
                        <label class="field__label" for="cr-image-hash">หรือใส่ Image Hash ที่มีแล้ว</label>
                        <input type="text" id="cr-image-hash" class="input" placeholder="ไม่บังคับหากอัปโหลดไฟล์ใหม่" value="${escapeHtml(d.creative.imageHash)}">
                      </div>
                    </div>`
                  : `<div class="grid-2">
                      <div class="field">
                        <label class="field__label" for="cr-video-file">เลือกไฟล์วิดีโอ (MP4/MOV)</label>
                        <input type="file" id="cr-video-file" class="input" accept="video/*">
                        ${creatorState.videoFile ? `<span class="field__hint">เลือกไฟล์แล้ว: ${escapeHtml(creatorState.videoFile.name)}</span>` : ""}
                      </div>
                      <div class="field">
                        <label class="field__label" for="cr-video-id">หรือใส่ Video ID ที่มีแล้ว</label>
                        <input type="text" id="cr-video-id" class="input" placeholder="ไม่บังคับหากอัปโหลดไฟล์ใหม่" value="${escapeHtml(d.creative.videoId)}">
                      </div>
                    </div>`
              }

              <div class="field">
                <label class="field__label" for="cr-primary-text">แคปชันหลัก (Primary Text)</label>
                <textarea id="cr-primary-text" class="textarea" placeholder="พิมพ์ข้อความโฆษณาที่ต้องการแสดงเหนือรูป/วิดีโอ...">${escapeHtml(d.creative.primaryText)}</textarea>
              </div>

              <div class="grid-2">
                <div class="field">
                  <label class="field__label" for="cr-headline">พาดหัว (Headline)</label>
                  <input type="text" id="cr-headline" class="input" placeholder="เช่น โปรลด 40% ส่งฟรีทั่วไทย" value="${escapeHtml(d.creative.headline)}">
                </div>
                <div class="field">
                  <label class="field__label" for="cr-desc">คำอธิบายเพิ่มเติม (Description)</label>
                  <input type="text" id="cr-desc" class="input" placeholder="ไม่บังคับ" value="${escapeHtml(d.creative.description)}">
                </div>
              </div>

              <div class="grid-2">
                <div class="field">
                  <label class="field__label" for="cr-cta">ปุ่มกระตุ้นการตัดสินใจ (CTA)</label>
                  <select id="cr-cta" class="select">
                    ${CTA_TYPES.map(
                      (c) => `<option value="${c.value}" ${c.value === d.creative.ctaType ? "selected" : ""}>${escapeHtml(c.label)}</option>`
                    ).join("")}
                  </select>
                </div>
                <div class="field">
                  <label class="field__label" for="cr-link-url">ลิงก์ปลายทาง (URL)${isMessaging ? " — เว้นว่างได้สำหรับ Messenger" : ""}</label>
                  <input type="url" id="cr-link-url" class="input" placeholder="https://..." value="${escapeHtml(d.creative.linkUrl)}">
                </div>
              </div>
            `
        }

        <div class="field">
          <label class="field__label" for="cr-url-tags">UTM Parameters / URL Tags (ไม่บังคับ)</label>
          <input type="text" id="cr-url-tags" class="input" placeholder="utm_source=facebook&utm_medium=paid" value="${escapeHtml(d.creative.urlTags)}">
        </div>

        ${
          isMessaging && d.creative.mode !== "existing_post"
            ? `<div class="card" style="background:var(--bg-input);">
                <div class="card__title">💬 ข้อความต้อนรับเมื่อลูกค้ากดทักแชท (Messenger Greeting)</div>
                <div class="field">
                  <label class="field__label" for="cr-msg-greeting">ข้อความทักทายอัตโนมัติ</label>
                  <input type="text" id="cr-msg-greeting" class="input" value="${escapeHtml(d.creative.messengerGreeting.greetingText)}">
                </div>
                <div class="grid-3">
                  ${[0, 1, 2]
                    .map(
                      (idx) => `
                        <div class="field">
                          <label class="field__label" for="cr-ice-${idx}">คำถามด่วน #${idx + 1}</label>
                          <input type="text" id="cr-ice-${idx}" class="input cr-ice-input" data-ice-idx="${idx}" value="${escapeHtml(d.creative.messengerGreeting.iceBreakers[idx] || "")}">
                        </div>
                      `
                    )
                    .join("")}
                </div>
              </div>`
            : ""
        }
      </section>

      <!-- SECTION 4: BULK MATRIX -->
      ${
        d.bulk.enabled
          ? `<section class="card creator-span-full">
              <div class="card__header">
                <div>
                  <h2 class="card__title">4. ตารางสร้างหลายชุด (Bulk Launch Matrix)</h2>
                  <p class="card__subtitle">สร้างหลาย Ad Set × หลาย Creative ในครั้งเดียวเพื่อทดสอบ A/B Test</p>
                </div>
              </div>

              <div class="grid-2">
                <div class="card" style="background:var(--bg-input);">
                  <div class="row row--between">
                    <strong>ชุดโฆษณา (${d.bulk.adSetVariants.length} ชุด)</strong>
                    <button type="button" class="btn btn--xs btn--ghost" id="bulk-add-adset">+ เพิ่มชุด</button>
                  </div>
                  ${d.bulk.adSetVariants
                    .map(
                      (v, idx) => `
                        <div class="row" style="align-items:flex-end;">
                          <div class="field" style="flex:1;">
                            <label class="field__label">Suffix ชื่อ</label>
                            <input type="text" class="input bulk-as-suffix" data-idx="${idx}" value="${escapeHtml(v.suffix || "")}">
                          </div>
                          <div class="field" style="width:85px;">
                            <label class="field__label">งบ</label>
                            <input type="number" class="input bulk-as-budget" data-idx="${idx}" value="${escapeHtml(v.budgetAmount || d.adSet.budgetAmount)}">
                          </div>
                          <div class="field" style="width:55px;">
                            <label class="field__label">อายุ</label>
                            <input type="number" class="input bulk-as-agemin" data-idx="${idx}" value="${escapeHtml(v.ageMin ?? d.adSet.targeting.ageMin)}">
                          </div>
                          <div class="field" style="width:55px;">
                            <label class="field__label">ถึง</label>
                            <input type="number" class="input bulk-as-agemax" data-idx="${idx}" value="${escapeHtml(v.ageMax ?? d.adSet.targeting.ageMax)}">
                          </div>
                          ${
                            d.bulk.adSetVariants.length > 1
                              ? `<button type="button" class="btn btn--xs btn--danger bulk-rm-as" data-idx="${idx}">×</button>`
                              : ""
                          }
                        </div>
                      `
                    )
                    .join("")}
                </div>

                <div class="card" style="background:var(--bg-input);">
                  <div class="row row--between">
                    <strong>ชิ้นงานโฆษณา (${d.bulk.creativeVariants.length} ชิ้น)</strong>
                    <button type="button" class="btn btn--xs btn--ghost" id="bulk-add-creative">+ เพิ่มชิ้นงาน</button>
                  </div>
                  ${d.bulk.creativeVariants
                    .map(
                      (v, idx) => `
                        <div class="row" style="align-items:flex-end;">
                          <div class="field" style="width:105px;">
                            <label class="field__label">Suffix ชื่อ</label>
                            <input type="text" class="input bulk-cr-suffix" data-idx="${idx}" value="${escapeHtml(v.suffix || "")}">
                          </div>
                          <div class="field" style="flex:1;">
                            <label class="field__label">${d.creative.mode === "existing_post" ? "Post ID (ถ้าต่างกัน)" : "Headline (ถ้าต่างกัน)"}</label>
                            <input type="text" class="input bulk-cr-val" data-idx="${idx}" value="${escapeHtml(
                              d.creative.mode === "existing_post" ? v.existingPostId || "" : v.headline || ""
                            )}">
                          </div>
                          ${
                            d.bulk.creativeVariants.length > 1
                              ? `<button type="button" class="btn btn--xs btn--danger bulk-rm-cr" data-idx="${idx}">×</button>`
                              : ""
                          }
                        </div>
                      `
                    )
                    .join("")}
                </div>
              </div>
            </section>`
          : ""
      }
    </div>

    <!-- Bottom Launch Bar -->
    <div class="card">
      <div class="row">
        <button type="button" class="btn btn--ghost" id="cr-preview-json-btn">🔍 ตรวจ JSON Payload</button>
        <button type="button" class="btn btn--primary" style="flex:1;" id="cr-launch-btn" ${creatorState.launching ? "disabled" : ""}>
          🚀 สร้างโฆษณาเลย (${planPreview.counts.ads} แอด)
        </button>
      </div>
      <div id="cr-launch-progress" class="hidden"></div>
    </div>
  `;

  bindCreatorEvents(container, ctx);
}

function bindCreatorEvents(container, ctx) {
  const d = creatorState.draft;
  const val = (id) => container.querySelector(`#${id}`)?.value ?? "";

  // Templates & Reset
  container.querySelector("#cr-save-tpl-btn")?.addEventListener("click", () => {
    showModal({
      title: "บันทึก Template โฆษณา",
      bodyHtml: `
        <div class="field">
          <label class="field__label" for="tpl-name-input">ชื่อ Template</label>
          <input type="text" id="tpl-name-input" class="input" placeholder="เช่น ทักแชทสินค้าใหม่ - กว้าง 25-45" value="${escapeHtml(d.campaign.name)}">
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn--ghost" id="modal-cancel">ยกเลิก</button>
        <button type="button" class="btn btn--primary" id="modal-save">บันทึก</button>
      `,
      onMount: (modal, close) => {
        modal.querySelector("#modal-cancel")?.addEventListener("click", close);
        modal.querySelector("#modal-save")?.addEventListener("click", async () => {
          const tplName = modal.querySelector("#tpl-name-input").value.trim();
          if (!tplName) {
            showToast("กรุณากรอกชื่อ Template", "warn");
            return;
          }
          await saveTemplate({
            templateName: tplName,
            draft: structuredClone(d),
          });
          creatorState.assets.templates = await getTemplates();
          showToast("บันทึก Template แล้ว", "success");
          close();
          paintCreator(container, ctx);
        });
      },
    });
  });

  container.querySelector("#cr-load-tpl-btn")?.addEventListener("click", () => {
    const id = val("cr-template-select");
    const tpl = creatorState.assets.templates.find((t) => t.id === id);
    if (!tpl?.draft) {
      showToast("กรุณาเลือก Template ที่ต้องการโหลด", "warn");
      return;
    }
    creatorState.draft = structuredClone(tpl.draft);
    showToast(`โหลด Template "${tpl.templateName}" แล้ว`, "success");
    paintCreator(container, ctx);
  });

  container.querySelector("#cr-del-tpl-btn")?.addEventListener("click", async () => {
    const id = val("cr-template-select");
    if (!id) return;
    creatorState.assets.templates = await deleteTemplate(id);
    showToast("ลบ Template แล้ว", "info");
    paintCreator(container, ctx);
  });

  container.querySelector("#cr-reset-btn")?.addEventListener("click", async () => {
    creatorState.draft = createDefaultDraft();
    creatorState.imageFile = null;
    creatorState.imagePreviewUrl = "";
    creatorState.videoFile = null;
    creatorState.loadedAccountId = "";
    await loadCreatorAssets(ctx);
    paintCreator(container, ctx);
  });

  container.querySelector("#cr-bulk-toggle")?.addEventListener("change", (e) => {
    d.bulk.enabled = e.target.checked;
    paintCreator(container, ctx);
  });

  // Campaign bindings
  container.querySelector("#cr-camp-mode")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-val]");
    if (!btn) return;
    d.campaign.mode = btn.dataset.val;
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-existing-camp")?.addEventListener("change", (e) => {
    d.campaign.existingCampaignId = e.target.value;
  });
  container.querySelector("#cr-camp-name")?.addEventListener("input", (e) => {
    d.campaign.name = e.target.value;
  });
  container.querySelector("#cr-objective")?.addEventListener("change", (e) => {
    d.campaign.objective = e.target.value;
    const meta = ODAX_OBJECTIVES[d.campaign.objective];
    if (meta) {
      d.adSet.destinationType = meta.defaultDestination;
      d.adSet.optimizationGoal = meta.defaultGoal;
      d.creative.ctaType = meta.defaultCta;
    }
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-budget-mode")?.addEventListener("change", (e) => {
    d.campaign.budgetMode = e.target.value;
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-camp-status")?.addEventListener("change", (e) => {
    d.campaign.status = e.target.value;
  });
  container.querySelector("#cr-camp-budget-type")?.addEventListener("change", (e) => {
    d.campaign.budgetType = e.target.value;
  });
  container.querySelector("#cr-camp-budget-amt")?.addEventListener("input", (e) => {
    d.campaign.budgetAmount = Number(e.target.value);
  });
  container.querySelector("#cr-camp-bid-strategy")?.addEventListener("change", (e) => {
    d.campaign.bidStrategy = e.target.value;
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-camp-bid-amt")?.addEventListener("input", (e) => {
    d.campaign.bidAmount = Number(e.target.value);
  });
  container.querySelector("#cr-special-cat")?.addEventListener("change", (e) => {
    d.campaign.specialAdCategories = [e.target.value];
  });

  // Ad Set bindings
  container.querySelector("#cr-adset-name")?.addEventListener("input", (e) => {
    d.adSet.name = e.target.value;
  });
  container.querySelector("#cr-dest-type")?.addEventListener("change", (e) => {
    d.adSet.destinationType = e.target.value;
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-opt-goal")?.addEventListener("change", (e) => {
    d.adSet.optimizationGoal = e.target.value;
  });
  container.querySelector("#cr-adset-budget-type")?.addEventListener("change", (e) => {
    d.adSet.budgetType = e.target.value;
  });
  container.querySelector("#cr-adset-budget-amt")?.addEventListener("input", (e) => {
    d.adSet.budgetAmount = Number(e.target.value);
  });
  container.querySelector("#cr-adset-bid-strategy")?.addEventListener("change", (e) => {
    d.adSet.bidStrategy = e.target.value;
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-adset-bid-amt")?.addEventListener("input", (e) => {
    d.adSet.bidAmount = Number(e.target.value);
  });
  container.querySelector("#cr-pixel")?.addEventListener("change", (e) => {
    d.adSet.pixelId = e.target.value;
  });
  container.querySelector("#cr-conv-event")?.addEventListener("change", (e) => {
    d.adSet.conversionEvent = e.target.value;
  });
  container.querySelector("#cr-start-time")?.addEventListener("change", (e) => {
    d.adSet.startTime = e.target.value;
  });
  container.querySelector("#cr-end-time")?.addEventListener("change", (e) => {
    d.adSet.endTime = e.target.value;
  });

  // Targeting bindings
  container.querySelector("#cr-country-add")?.addEventListener("change", (e) => {
    const code = e.target.value;
    if (code && !d.adSet.targeting.countries.includes(code)) {
      d.adSet.targeting.countries.push(code);
      paintCreator(container, ctx);
    }
  });
  container.querySelectorAll("[data-rm-country]").forEach((btn) => {
    btn.addEventListener("click", () => {
      d.adSet.targeting.countries = d.adSet.targeting.countries.filter((c) => c !== btn.dataset.rmCountry);
      paintCreator(container, ctx);
    });
  });
  container.querySelector("#cr-age-min")?.addEventListener("input", (e) => {
    d.adSet.targeting.ageMin = Number(e.target.value);
  });
  container.querySelector("#cr-age-max")?.addEventListener("input", (e) => {
    d.adSet.targeting.ageMax = Number(e.target.value);
  });
  container.querySelector("#cr-gender")?.addEventListener("change", (e) => {
    d.adSet.targeting.gender = Number(e.target.value);
  });
  container.querySelector("#cr-adv-audience")?.addEventListener("change", (e) => {
    d.adSet.targeting.advantageAudience = e.target.checked;
  });

  // Interest Search
  const runInterestSearch = debounce(async (query) => {
    if (!query.trim()) {
      creatorState.interestResults = [];
      container.querySelector("#cr-interest-results")?.classList.add("hidden");
      return;
    }
    try {
      const client = getAdsClient(ctx.settings);
      creatorState.interestResults = await client.searchInterests(query);
      const box = container.querySelector("#cr-interest-results");
      if (box) {
        box.classList.toggle("hidden", creatorState.interestResults.length === 0);
        box.innerHTML = creatorState.interestResults
          .map(
            (item) =>
              `<button type="button" class="dropdown-item" data-add-interest="${escapeHtml(item.id)}" data-interest-name="${escapeHtml(item.name)}">
                <span>${escapeHtml(item.name)}</span>
                <span class="field__hint">${item.audience_size_upper_bound ? formatInt(item.audience_size_upper_bound) : ""}</span>
              </button>`
          )
          .join("");
      }
    } catch {
      // ignore transient search errors
    }
  }, 320);

  container.querySelector("#cr-interest-search")?.addEventListener("input", (e) => {
    runInterestSearch(e.target.value);
  });

  container.querySelector("#cr-interest-results")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-add-interest]");
    if (!btn) return;
    const id = btn.dataset.addInterest;
    const name = btn.dataset.interestName;
    if (!d.adSet.targeting.interests.some((i) => i.id === id)) {
      d.adSet.targeting.interests.push({ id, name });
    }
    creatorState.interestResults = [];
    creatorState.reachStale = true;
    paintCreator(container, ctx);
  });

  container.querySelectorAll("[data-rm-interest]").forEach((btn) => {
    btn.addEventListener("click", () => {
      d.adSet.targeting.interests = d.adSet.targeting.interests.filter((i) => i.id !== btn.dataset.rmInterest);
      creatorState.reachStale = true;
      paintCreator(container, ctx);
    });
  });

  container.querySelector("#cr-check-reach-btn")?.addEventListener("click", async () => {
    if (!ctx.accountId) {
      showToast("กรุณาเลือกบัญชีโฆษณาก่อน", "warn");
      return;
    }
    const criteria = normalizeCriteria(ctx.settings?.ai?.criteria || DEFAULT_TARGETING_CRITERIA);
    creatorState.reachBusy = true;
    paintCreator(container, ctx);
    try {
      const client = getAdsClient(ctx.settings);
      const targetingSpec = buildTargetingForEstimate({
        interests: d.adSet.targeting.interests,
        narrow: d.adSet.targeting.narrow,
        ageMin: d.adSet.targeting.ageMin,
        ageMax: d.adSet.targeting.ageMax,
        gender: d.adSet.targeting.gender,
        countries: d.adSet.targeting.countries,
        advantageAudience: d.adSet.targeting.advantageAudience,
      });
      const estimate = await client.getReachEstimate(
        ctx.accountId,
        targetingSpec,
        d.adSet.optimizationGoal || "LINK_CLICKS"
      );
      creatorState.reachEstimate = estimate;
      creatorState.reachEval = evaluateReachCriteria(estimate, criteria);
      creatorState.reachStale = false;
      showToast(
        estimate.upperBound
          ? `ขนาดกลุ่มโดยประมาณ: ${formatInt(estimate.lowerBound)} - ${formatInt(estimate.upperBound)} (${creatorState.reachEval.label})`
          : "ไม่สามารถประเมินขนาดกลุ่มได้",
        creatorState.reachEval.status === "pass" ? "success" : "info"
      );
    } catch (err) {
      showToast(err.message || "เช็กขนาดกลุ่มเป้าหมายไม่สำเร็จ", "error");
    } finally {
      creatorState.reachBusy = false;
      paintCreator(container, ctx);
    }
  });

  container.querySelector("#cr-ai-suggest-btn")?.addEventListener("click", async () => {
    if (!ctx.accountId) {
      showToast("กรุณาเลือกบัญชีโฆษณาก่อน", "warn");
      return;
    }
    const criteria = normalizeCriteria(ctx.settings?.ai?.criteria || DEFAULT_TARGETING_CRITERIA);
    const productName = String(d.campaign.name || d.adSet.name || d.creative.adName || "").trim();
    const matchedPost = (creatorState.assets.pagePosts || []).find(
      (p) => p.id === d.creative.existingPostId || p.id.endsWith(`_${d.creative.existingPostId}`)
    );
    const postMessage = String(d.creative.primaryText || matchedPost?.message || "").trim();

    if (!productName && !postMessage) {
      showToast("กรุณากรอกชื่อแคมเปญ/ชื่อสินค้า หรือข้อความโพสต์ก่อนให้ AI วิเคราะห์", "warn");
      return;
    }

    creatorState.aiBusy = true;
    paintCreator(container, ctx);
    try {
      const client = getAdsClient(ctx.settings);
      const res = await runAiTargetingAdvisor({
        aiSettings: ctx.settings?.ai || {},
        client,
        accountId: ctx.accountId,
        productName,
        postMessage,
        linkUrl: d.creative.linkUrl || "",
        narrow: d.adSet.targeting.narrow,
        countries: d.adSet.targeting.countries,
        advantageAudience: d.adSet.targeting.advantageAudience,
        optimizationGoal: d.adSet.optimizationGoal || "LINK_CLICKS",
        criteria,
      });

      d.adSet.targeting.interests = res.interests;
      d.adSet.targeting.ageMin = res.ageMin;
      d.adSet.targeting.ageMax = res.ageMax;
      creatorState.reachEstimate = res.estimate;
      creatorState.reachEval = res.evaluation;
      creatorState.aiResult = res;
      creatorState.reachStale = false;
      showToast(
        `AI แนะนำ ${res.interests.length} ความสนใจ (อายุ ${res.ageMin}-${res.ageMax}) · ${res.evaluation?.label || ""}`,
        res.evaluation?.status === "pass" ? "success" : "info"
      );
    } catch (err) {
      showToast(err.message || "ให้ AI จัดกลุ่มเป้าหมายไม่สำเร็จ", "error");
    } finally {
      creatorState.aiBusy = false;
      paintCreator(container, ctx);
    }
  });

  // Narrow audience bindings
  container.querySelector("#cr-narrow-toggle")?.addEventListener("change", (e) => {
    d.adSet.targeting.narrow = {
      ...(d.adSet.targeting.narrow || { interests: [], behaviors: [] }),
      enabled: e.target.checked,
    };
  });
  container.querySelector("#cr-apply-aff-narrow")?.addEventListener("click", () => {
    d.adSet.targeting.narrow = structuredClone(DEFAULT_NARROW_TARGETING);
    showToast("ใส่สูตร Affiliate (ช้อปปิ้งออนไลน์ + นักช้อปที่มีส่วนร่วม) แล้ว", "success");
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-clear-narrow")?.addEventListener("click", () => {
    d.adSet.targeting.narrow = { enabled: false, interests: [], behaviors: [] };
    paintCreator(container, ctx);
  });

  // Custom audiences
  container.querySelector("#cr-ca-include")?.addEventListener("change", (e) => {
    const id = e.target.value;
    const aud = creatorState.assets.audiences.find((a) => a.id === id);
    if (aud) {
      d.adSet.targeting.customAudiences.push({ id: aud.id, name: aud.name });
      paintCreator(container, ctx);
    }
  });
  container.querySelectorAll("[data-rm-ca]").forEach((btn) => {
    btn.addEventListener("click", () => {
      d.adSet.targeting.customAudiences = d.adSet.targeting.customAudiences.filter((a) => a.id !== btn.dataset.rmCa);
      paintCreator(container, ctx);
    });
  });
  container.querySelector("#cr-ca-exclude")?.addEventListener("change", (e) => {
    const id = e.target.value;
    const aud = creatorState.assets.audiences.find((a) => a.id === id);
    if (aud) {
      d.adSet.targeting.excludedAudiences.push({ id: aud.id, name: aud.name });
      paintCreator(container, ctx);
    }
  });
  container.querySelectorAll("[data-rm-exca]").forEach((btn) => {
    btn.addEventListener("click", () => {
      d.adSet.targeting.excludedAudiences = d.adSet.targeting.excludedAudiences.filter((a) => a.id !== btn.dataset.rmExca);
      paintCreator(container, ctx);
    });
  });

  // Placements
  container.querySelector("#cr-placement-mode")?.addEventListener("change", (e) => {
    d.adSet.placementMode = e.target.value;
    paintCreator(container, ctx);
  });
  container.querySelectorAll(".cr-place-cb").forEach((cb) => {
    cb.addEventListener("change", (e) => {
      const plat = e.target.dataset.plat;
      const list = Array.isArray(d.adSet.targeting.placements[plat])
        ? [...d.adSet.targeting.placements[plat]]
        : [];
      if (e.target.checked) {
        if (!list.includes(e.target.value)) list.push(e.target.value);
      } else {
        const idx = list.indexOf(e.target.value);
        if (idx >= 0) list.splice(idx, 1);
      }
      d.adSet.targeting.placements[plat] = list;
    });
  });

  // Creative bindings
  container.querySelector("#cr-ad-name")?.addEventListener("input", (e) => {
    d.creative.adName = e.target.value;
  });
  container.querySelector("#cr-page")?.addEventListener("change", async (e) => {
    d.creative.pageId = e.target.value;
    if (d.creative.pageId) {
      const client = getAdsClient(ctx.settings);
      creatorState.assets.pagePosts = await client.getPagePosts(d.creative.pageId).catch(() => []);
      paintCreator(container, ctx);
    }
  });
  container.querySelector("#cr-creative-mode")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cmode]");
    if (!btn) return;
    d.creative.mode = btn.dataset.cmode;
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-post-select")?.addEventListener("change", (e) => {
    if (e.target.value) {
      d.creative.existingPostId = e.target.value;
      const inp = container.querySelector("#cr-post-id");
      if (inp) inp.value = e.target.value;
    }
  });
  container.querySelector("#cr-post-id")?.addEventListener("input", (e) => {
    d.creative.existingPostId = e.target.value;
  });
  container.querySelector("#cr-post-cta")?.addEventListener("change", (e) => {
    d.creative.ctaType = e.target.value;
  });
  container.querySelector("#cr-post-link")?.addEventListener("input", (e) => {
    d.creative.linkUrl = e.target.value;
  });
  container.querySelector("#cr-image-file")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    creatorState.imageFile = file;
    if (creatorState.imagePreviewUrl) URL.revokeObjectURL(creatorState.imagePreviewUrl);
    creatorState.imagePreviewUrl = URL.createObjectURL(file);
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-image-hash")?.addEventListener("input", (e) => {
    d.creative.imageHash = e.target.value;
  });
  container.querySelector("#cr-video-file")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    creatorState.videoFile = file;
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-video-id")?.addEventListener("input", (e) => {
    d.creative.videoId = e.target.value;
  });
  container.querySelector("#cr-primary-text")?.addEventListener("input", (e) => {
    d.creative.primaryText = e.target.value;
  });
  container.querySelector("#cr-headline")?.addEventListener("input", (e) => {
    d.creative.headline = e.target.value;
  });
  container.querySelector("#cr-desc")?.addEventListener("input", (e) => {
    d.creative.description = e.target.value;
  });
  container.querySelector("#cr-cta")?.addEventListener("change", (e) => {
    d.creative.ctaType = e.target.value;
    paintCreator(container, ctx);
  });
  container.querySelector("#cr-link-url")?.addEventListener("input", (e) => {
    d.creative.linkUrl = e.target.value;
  });
  container.querySelector("#cr-url-tags")?.addEventListener("input", (e) => {
    d.creative.urlTags = e.target.value;
  });
  container.querySelector("#cr-msg-greeting")?.addEventListener("input", (e) => {
    d.creative.messengerGreeting.greetingText = e.target.value;
  });
  container.querySelectorAll(".cr-ice-input").forEach((inp) => {
    inp.addEventListener("input", (e) => {
      const idx = Number(e.target.dataset.iceIdx);
      d.creative.messengerGreeting.iceBreakers[idx] = e.target.value;
    });
  });

  // Bulk matrix bindings
  container.querySelector("#bulk-add-adset")?.addEventListener("click", () => {
    d.bulk.adSetVariants.push({
      suffix: `ชุด ${d.bulk.adSetVariants.length + 1}`,
      budgetAmount: d.adSet.budgetAmount,
      ageMin: d.adSet.targeting.ageMin,
      ageMax: d.adSet.targeting.ageMax,
    });
    paintCreator(container, ctx);
  });
  container.querySelectorAll(".bulk-rm-as").forEach((btn) => {
    btn.addEventListener("click", () => {
      d.bulk.adSetVariants.splice(Number(btn.dataset.idx), 1);
      paintCreator(container, ctx);
    });
  });
  container.querySelectorAll(".bulk-as-suffix").forEach((inp) => {
    inp.addEventListener("input", (e) => {
      d.bulk.adSetVariants[Number(e.target.dataset.idx)].suffix = e.target.value;
    });
  });
  container.querySelectorAll(".bulk-as-budget").forEach((inp) => {
    inp.addEventListener("input", (e) => {
      d.bulk.adSetVariants[Number(e.target.dataset.idx)].budgetAmount = Number(e.target.value);
    });
  });
  container.querySelectorAll(".bulk-as-agemin").forEach((inp) => {
    inp.addEventListener("input", (e) => {
      d.bulk.adSetVariants[Number(e.target.dataset.idx)].ageMin = Number(e.target.value);
    });
  });
  container.querySelectorAll(".bulk-as-agemax").forEach((inp) => {
    inp.addEventListener("input", (e) => {
      d.bulk.adSetVariants[Number(e.target.dataset.idx)].ageMax = Number(e.target.value);
    });
  });

  container.querySelector("#bulk-add-creative")?.addEventListener("click", () => {
    d.bulk.creativeVariants.push({
      suffix: `Copy ${String.fromCharCode(65 + d.bulk.creativeVariants.length)}`,
      headline: d.creative.headline,
    });
    paintCreator(container, ctx);
  });
  container.querySelectorAll(".bulk-rm-cr").forEach((btn) => {
    btn.addEventListener("click", () => {
      d.bulk.creativeVariants.splice(Number(btn.dataset.idx), 1);
      paintCreator(container, ctx);
    });
  });
  container.querySelectorAll(".bulk-cr-suffix").forEach((inp) => {
    inp.addEventListener("input", (e) => {
      d.bulk.creativeVariants[Number(e.target.dataset.idx)].suffix = e.target.value;
    });
  });
  container.querySelectorAll(".bulk-cr-val").forEach((inp) => {
    inp.addEventListener("input", (e) => {
      const idx = Number(e.target.dataset.idx);
      if (d.creative.mode === "existing_post") {
        d.bulk.creativeVariants[idx].existingPostId = e.target.value;
      } else {
        d.bulk.creativeVariants[idx].headline = e.target.value;
      }
    });
  });

  // Preview JSON Payload
  container.querySelector("#cr-preview-json-btn")?.addEventListener("click", () => {
    const currency = ctx.account?.currency || "THB";
    const plan = expandBulkVariants(d);
    const firstAdSetSpec = plan.adSets[0]?.spec || d;
    const firstAdSpec = plan.adSets[0]?.ads[0] || d;

    const preview = {
      validation: validateAdPlan({
        ...d,
        creative: {
          ...d.creative,
          hasPendingImageFile: Boolean(creatorState.imageFile),
          hasPendingVideoFile: Boolean(creatorState.videoFile),
        },
      }),
      campaignPayload: d.campaign.mode === "existing"
        ? { usingExistingCampaignId: d.campaign.existingCampaignId }
        : buildCampaignPayload(d, currency),
      firstAdSetPayload: buildAdSetPayload(firstAdSetSpec, "<CAMPAIGN_ID>", currency),
      firstCreativePayload: buildCreativePayload(firstAdSpec, {
        imageHash: d.creative.imageHash || (creatorState.imageFile ? "<UPLOADED_IMAGE_HASH>" : ""),
        videoId: d.creative.videoId || (creatorState.videoFile ? "<UPLOADED_VIDEO_ID>" : ""),
      }),
      firstAdPayload: buildAdPayload(firstAdSpec, "<ADSET_ID>", "<CREATIVE_ID>"),
    };

    showModal({
      title: "ตัวอย่าง Meta Marketing API Payloads",
      wide: true,
      bodyHtml: `<pre class="code-box">${escapeHtml(JSON.stringify(preview, null, 2))}</pre>`,
      footerHtml: `<button type="button" class="btn btn--primary" id="modal-ok">ปิด</button>`,
      onMount: (modal, close) => {
        modal.querySelector("#modal-ok")?.addEventListener("click", close);
      },
    });
  });

  // Launch Ads!
  container.querySelector("#cr-launch-btn")?.addEventListener("click", () => launchAdsFlow(container, ctx));
}

async function launchAdsFlow(container, ctx) {
  const d = creatorState.draft;
  const currency = ctx.account?.currency || "THB";

  const validation = validateAdPlan({
    ...d,
    creative: {
      ...d.creative,
      hasPendingImageFile: Boolean(creatorState.imageFile),
      hasPendingVideoFile: Boolean(creatorState.videoFile),
    },
  });

  if (!validation.valid) {
    showModal({
      title: "ข้อมูลยังไม่ครบถ้วน",
      bodyHtml: `<ul style="margin:0;padding-left:18px;color:#fecaca;">${validation.errors
        .map((e) => `<li>${escapeHtml(e)}</li>`)
        .join("")}</ul>`,
      footerHtml: `<button type="button" class="btn btn--primary" id="modal-ok">ตกลง</button>`,
      onMount: (m, c) => m.querySelector("#modal-ok")?.addEventListener("click", c),
    });
    return;
  }

  const progressBox = container.querySelector("#cr-launch-progress");
  const launchBtn = container.querySelector("#cr-launch-btn");
  const setProgress = (html, cls = "alert alert--info") => {
    if (progressBox) {
      progressBox.className = cls;
      progressBox.innerHTML = html;
    }
  };

  creatorState.launching = true;
  if (launchBtn) launchBtn.disabled = true;

  const client = getAdsClient(ctx.settings);
  const created = { campaignId: null, adSetIds: [], creativeIds: [], adIds: [] };

  try {
    // 1. Upload Media if needed
    const uploadedMedia = {};
    if (d.creative.mode === "image" && creatorState.imageFile && !d.creative.imageHash) {
      setProgress("1/5 กำลังอัปโหลดรูปภาพไปยัง Meta...");
      const up = await client.uploadImage(ctx.accountId, creatorState.imageFile);
      uploadedMedia.imageHash = up.hash;
      d.creative.imageHash = up.hash;
    } else if (d.creative.mode === "video" && creatorState.videoFile && !d.creative.videoId) {
      setProgress("1/5 กำลังอัปโหลดวิดีโอไปยัง Meta...");
      const up = await client.uploadVideo(ctx.accountId, creatorState.videoFile, d.creative.adName);
      uploadedMedia.videoId = up.id;
      d.creative.videoId = up.id;
    }

    // 2. Campaign
    if (d.campaign.mode === "existing") {
      created.campaignId = d.campaign.existingCampaignId;
    } else {
      setProgress("2/5 กำลังสร้างแคมเปญ...");
      const campPayload = buildCampaignPayload(d, currency);
      const campRes = await client.createCampaign(ctx.accountId, campPayload);
      created.campaignId = campRes.id;
    }

    // 3. Ad Sets -> Creatives -> Ads
    const plan = expandBulkVariants(d);
    for (let i = 0; i < plan.adSets.length; i++) {
      const asGroup = plan.adSets[i];
      setProgress(`3/5 กำลังสร้างชุดโฆษณา ${i + 1}/${plan.adSets.length}...`);
      const asPayload = buildAdSetPayload(asGroup.spec, created.campaignId, currency);
      const asRes = await client.createAdSet(ctx.accountId, asPayload);
      created.adSetIds.push(asRes.id);

      for (let j = 0; j < asGroup.ads.length; j++) {
        const adSpec = asGroup.ads[j];
        setProgress(`4/5 กำลังสร้างชิ้นงานโฆษณา ${j + 1}/${asGroup.ads.length} ในชุดที่ ${i + 1}...`);
        const crRes = await createCreativeWithOptionalCtaFallback(client, ctx.accountId, adSpec, uploadedMedia, {
          autoFallback: true,
        });
        created.creativeIds.push(crRes.id);

        setProgress(`5/5 กำลังผูก Ad ${adSpec.creative.adName}...`);
        const adPayload = buildAdPayload(adSpec, asRes.id, crRes.id);
        const adRes = await client.createAd(ctx.accountId, adPayload);
        created.adIds.push(adRes.id);
      }
    }

    await appendLog({
      category: "create",
      status: "ok",
      accountId: ctx.accountId,
      title: `สร้างโฆษณาสำเร็จ (${created.adIds.length} แอด)`,
      detail: `Campaign: ${created.campaignId} | AdSets: ${created.adSetIds.join(", ")} | Ads: ${created.adIds.join(", ")}`,
    });

    setProgress(
      `<strong>สร้างโฆษณาสำเร็จ!</strong><br>
       Campaign ID: <code>${escapeHtml(created.campaignId)}</code><br>
       Ad Sets: ${created.adSetIds.length} ชุด · Ads: ${created.adIds.length} ตัว
       <div class="row" style="margin-top:8px;">
         <button type="button" class="btn btn--xs btn--primary" id="cr-view-dash-btn">ดูในหน้าควบคุมแอด</button>
       </div>`,
      "alert alert--info"
    );
    progressBox?.querySelector("#cr-view-dash-btn")?.addEventListener("click", () => ctx.navigate("dashboard"));
    showToast(`สร้างโฆษณาสำเร็จ ${created.adIds.length} แอด`, "success");
    creatorState.loadedAccountId = ""; // refresh campaigns next visit
  } catch (err) {
    await appendLog({
      category: "error",
      status: "error",
      accountId: ctx.accountId,
      title: "สร้างโฆษณาไม่สำเร็จ",
      detail: err.message,
    });
    setProgress(`<strong>เกิดข้อผิดพลาด:</strong> ${escapeHtml(err.message)}`, "alert alert--danger");
    showToast(err.message || "สร้างโฆษณาไม่สำเร็จ", "error");
  } finally {
    creatorState.launching = false;
    if (launchBtn) launchBtn.disabled = false;
  }
}
