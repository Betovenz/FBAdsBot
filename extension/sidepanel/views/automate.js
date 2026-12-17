/**
 * Main Automate View:
 * 1. Paste Shopee links, Code, and Date -> Fetch Product Details (image + title) & AI 5+5 Targeting.
 * 2. Product Cards with Selection checkboxes + Click card to open Criteria Popup (หลัก 5, สำรอง 5, อายุ, Layer 2).
 * 3. Run Selected (เริ่มที่เลือก) or Run All (เริ่มทั้งหมด) on the active Ads Manager tab.
 */

import { suggestTargetingWithAi } from "../../lib/ai-client.js";
import {
  buildCampaignTitle,
  buildJobsCsv,
  buildProductJobSpec,
  findAdsManagerTab,
  formatDateToDDMMYYYY,
  runAdsManagerJobOnTab,
} from "../../lib/adsmanager-automator.js";
import { DEFAULT_TARGETING_CRITERIA } from "../../lib/constants.js";
import {
  fetchShopeeProductInfo,
  splitProductLinks,
  summarizeProductForAi,
} from "../../lib/shopee.js";
import {
  appendLog,
  getAutomateState,
  getQuickPreset,
  saveAutomateState,
  saveQuickPreset,
} from "../../lib/storage.js";
import { copyText, debounce, downloadText, escapeHtml, showModal, showToast } from "../../lib/ui-utils.js";

function todayIsoDate() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

const automateState = {
  linksText: "",
  code: "1DEC26FBRAD",
  dateIso: todayIsoDate(),
  jobs: [],
  fetching: false,
  running: false,
  stopRequested: false,
  progressText: "",
  initialized: false,
};

function persistAutomateNow() {
  return saveAutomateState({
    linksText: automateState.linksText,
    code: automateState.code,
    dateIso: automateState.dateIso,
    jobs: automateState.jobs,
    progressText: automateState.progressText,
  });
}

const persistAutomateDebounced = debounce(() => {
  void persistAutomateNow();
}, 250);

export async function renderAutomateView(container, ctx) {
  if (!automateState.initialized) {
    const [preset, saved] = await Promise.all([getQuickPreset(), getAutomateState()]);
    automateState.linksText = saved.linksText || "";
    automateState.code = saved.code || preset.automationCode || "1DEC26FBRAD";
    automateState.dateIso = saved.dateIso || preset.automationDateIso || todayIsoDate();
    automateState.jobs = Array.isArray(saved.jobs) ? saved.jobs : [];
    automateState.progressText = saved.progressText || "";
    automateState.initialized = true;
  }
  paintAutomateView(container, ctx);
}

function getStatusBadge(job) {
  if (job.status === "running") return `<span class="badge badge--info">⏳ กำลังทำ</span>`;
  if (job.status === "done") return `<span class="badge badge--active">✅ เสร็จแล้ว</span>`;
  if (job.status === "error") return `<span class="badge badge--danger">❌ ผิดพลาด</span>`;
  return `<span class="badge badge--paused">รอรัน</span>`;
}

function paintAutomateView(container, ctx) {
  const linksCount = splitProductLinks(automateState.linksText).length;
  const selectedCount = automateState.jobs.filter((j) => j.selected).length;
  const totalJobs = automateState.jobs.length;
  const allSelected = totalJobs > 0 && selectedCount === totalJobs;
  const maxBudget = ctx.settings?.ai?.criteria?.maxBudget || 50;
  const minReachM = Math.round((ctx.settings?.ai?.criteria?.minReach || DEFAULT_TARGETING_CRITERIA.minReach) / 1_000_000);
  const sampleName = buildCampaignTitle("ชื่อสินค้า", automateState.code, automateState.dateIso);

  container.innerHTML = `
    <!-- Card 1: Link + Code + Date Input -->
    <section class="card">
      <div class="card__header">
        <div>
          <h2 class="card__title">⚡ 1. วางลิงก์สินค้า & กำหนดชื่อ</h2>
          <p class="card__subtitle">รูปแบบ: <code>${escapeHtml(sampleName)}</code> · งบไม่เกิน ฿${escapeHtml(maxBudget)} · เกณฑ์ &gt;${escapeHtml(minReachM)}M</p>
        </div>
      </div>

      <div class="field">
        <label class="field__label" for="au-links">
          <span>วางลิงก์สินค้า (บรรทัดละ 1 ลิงก์)</span>
          <span class="field__hint">${linksCount} ลิงก์</span>
        </label>
        <textarea id="au-links" class="textarea" rows="3" placeholder="https://s.shopee.co.th/gSOIJE2WZ&#10;https://s.shopee.co.th/..." ${automateState.fetching || automateState.running ? "disabled" : ""}>${escapeHtml(automateState.linksText)}</textarea>
      </div>

      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="au-code">โค้ด (Code)</label>
          <input type="text" id="au-code" class="input" placeholder="เช่น 1DEC26FBRAD" value="${escapeHtml(automateState.code)}" ${automateState.fetching || automateState.running ? "disabled" : ""}>
        </div>
        <div class="field">
          <label class="field__label" for="au-date">เลือกวันที่ (${escapeHtml(formatDateToDDMMYYYY(automateState.dateIso))})</label>
          <input type="date" id="au-date" class="input" value="${escapeHtml(automateState.dateIso)}" ${automateState.fetching || automateState.running ? "disabled" : ""}>
        </div>
      </div>

      <button type="button" class="btn btn--primary btn--block" id="au-fetch-btn" ${automateState.fetching || automateState.running ? "disabled" : ""}>
        ${automateState.fetching ? "⏳ กำลังดึงข้อมูลสินค้า & ให้ AI คิดเกณฑ์..." : "🔍 ดึงข้อมูลสินค้า"}
      </button>
    </section>

    <!-- Card 2: Product Cards + Selection + Run -->
    <section class="card">
      <div class="card__header">
        <div>
          <h2 class="card__title">📦 2. รายการสินค้า (${totalJobs})</h2>
          <p class="card__subtitle">กดที่การ์ดเพื่อดู Popup เกณฑ์ หลัก 5 / สำรอง 5 / ช่วงอายุ</p>
        </div>
        ${
          totalJobs > 0 && !automateState.running
            ? `<div class="row" style="gap:5px;">
                <button type="button" class="btn btn--xs btn--ghost" id="au-export-btn" title="ส่งออกไฟล์ CSV เปิดใน Excel ได้ทันที">⬇ Export CSV</button>
                <button type="button" class="btn btn--xs btn--danger" id="au-clear-btn">ล้างรายการ</button>
              </div>`
            : ""
        }
      </div>

      ${
        automateState.progressText
          ? `<div class="alert alert--info">${escapeHtml(automateState.progressText)}</div>`
          : ""
      }

      ${
        totalJobs === 0
          ? `<div class="empty-state">
              วางลิงก์สินค้าด้านบน แล้วกด <strong>🔍 ดึงข้อมูลสินค้า</strong><br>
              ระบบจะดึงภาพ + ชื่อสินค้า และให้ AI คิดเกณฑ์หลัก 5 / สำรอง 5 ให้อัตโนมัติ
            </div>`
          : `
            <div class="bulk-bar">
              <label class="check-item">
                <input type="checkbox" id="au-select-all" ${allSelected ? "checked" : ""} ${automateState.running ? "disabled" : ""}>
                <span>เลือก ${selectedCount}/${totalJobs}</span>
              </label>
              <div class="row" style="gap:6px;">
                <button type="button" class="btn btn--sm btn--ghost" id="au-run-selected-btn" ${automateState.running || selectedCount === 0 ? "disabled" : ""}>
                  ▶ เริ่มที่เลือก (${selectedCount})
                </button>
                <button type="button" class="btn btn--sm btn--accent" id="au-run-all-btn" ${automateState.running ? "disabled" : ""}>
                  🚀 เริ่มทั้งหมด (${totalJobs})
                </button>
                ${
                  automateState.running
                    ? `<button type="button" class="btn btn--sm btn--danger" id="au-stop-btn">⏹ หยุด</button>`
                    : ""
                }
              </div>
            </div>

            <div class="entity-list">
              ${automateState.jobs.map((job) => renderProductCard(job)).join("")}
            </div>
          `
      }
    </section>
  `;

  bindAutomateEvents(container, ctx);
}

function renderProductCard(job) {
  const thumbHtml = job.image
    ? `<img src="${escapeHtml(job.image)}" alt="${escapeHtml(job.shortName)}" class="product-thumb">`
    : `<div class="product-thumb product-thumb--placeholder">🛍️</div>`;

  return `
    <div class="product-card ${job.status === "running" ? "is-running" : ""}" data-job-id="${escapeHtml(job.id)}">
      <label class="product-card__check" title="เลือกยิงรายการนี้">
        <input type="checkbox" class="au-job-cb" data-job-id="${escapeHtml(job.id)}" ${job.selected ? "checked" : ""} ${automateState.running ? "disabled" : ""}>
      </label>
      <div class="product-card__body" data-au-inspect="${escapeHtml(job.id)}">
        ${thumbHtml}
        <div class="product-card__info">
          <div class="row row--between" style="gap:6px;flex-wrap:nowrap;">
            <div class="product-card__title">${escapeHtml(job.shortName)}</div>
            ${getStatusBadge(job)}
          </div>
          <div class="product-card__campaign">${escapeHtml(job.campaignName)}</div>
          <div class="product-card__meta">
            <span>อายุ ${escapeHtml(job.ageMin)}-${escapeHtml(job.ageMax)}</span>
            <span>·</span>
            <span>หลัก ${job.primaryKeywords.length} / สำรอง ${job.backupKeywords.length}</span>
            ${job.useLuxuryGoods ? `<span>· 💎 Luxury</span>` : ""}
            ${job.audienceEstimate ? `<span>· 📊 ${escapeHtml(job.audienceEstimate)}</span>` : ""}
          </div>
          ${job.statusNote && job.status !== "pending" ? `<div class="field__hint">${escapeHtml(job.statusNote)}</div>` : ""}
        </div>
      </div>
    </div>
  `;
}

function openCriteriaModal(job, onSaved) {
  let copyLang = "th"; // "th" | "en"
  const renderKwList = (list, cls = "") =>
    list.length === 0
      ? `<span class="field__hint">— ไม่มี —</span>`
      : list
          .map(
            (kw, idx) =>
              `<button type="button" class="kw-pill kw-pill--clickable ${cls}" data-kw-th="${escapeHtml(kw.th)}" data-kw-en="${escapeHtml(kw.en || kw.th)}" title="คลิกเพื่อคัดลอก">
                <strong>${idx + 1}.</strong> ${escapeHtml(kw.th)}
                ${kw.en && kw.en !== kw.th ? `<small>(${escapeHtml(kw.en)})</small>` : ""}
              </button>`
          )
          .join("");

  showModal({
    title: "เกณฑ์โฆษณาที่ AI คิดไว้",
    wide: true,
    bodyHtml: `
      <div class="product-modal-head">
        ${
          job.image
            ? `<img src="${escapeHtml(job.image)}" alt="" class="product-thumb product-thumb--lg">`
            : `<div class="product-thumb product-thumb--lg product-thumb--placeholder">🛍️</div>`
        }
        <div style="min-width:0;flex:1;">
          <div style="font-weight:700;font-size:13.5px;">${escapeHtml(job.fullTitle)}</div>
          <div class="row" style="gap:6px;margin-top:3px;">
            <span class="field__hint" style="word-break:break-all;user-select:all;">${escapeHtml(job.inputUrl)}</span>
            <button type="button" class="btn btn--xs btn--ghost" id="m-copy-url">📋 ก็อปปี้ลิงก์</button>
          </div>
          <div style="margin-top:6px;">
            <span class="badge badge--info">${escapeHtml(job.aiSource)}</span>
            <span class="badge badge--paused">เพศ: ทุกเพศเสมอ</span>
            <span class="badge badge--paused">งบ ≤ ฿${escapeHtml(job.maxBudget)}</span>
          </div>
        </div>
      </div>

      <div class="field">
        <label class="field__label" for="m-short-name">ชื่อสินค้า (สำหรับตั้งชื่อแคมเปญ)</label>
        <input type="text" id="m-short-name" class="input" value="${escapeHtml(job.shortName)}">
        <div class="row row--between" style="margin-top:4px;gap:6px;">
          <span class="field__hint" style="user-select:all;flex:1;">ชื่อเต็ม: <strong id="m-full-name-preview">${escapeHtml(job.campaignName)}</strong></span>
          <button type="button" class="btn btn--xs btn--ghost" id="m-copy-fullname">📋 ก็อปปี้ชื่อเต็ม</button>
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="m-age-min">อายุต่ำสุด</label>
          <input type="number" id="m-age-min" class="input" min="18" max="65" value="${escapeHtml(job.ageMin)}">
        </div>
        <div class="field">
          <label class="field__label" for="m-age-max">อายุสูงสุด</label>
          <input type="number" id="m-age-max" class="input" min="18" max="65" value="${escapeHtml(job.ageMax)}">
        </div>
      </div>

      <div class="row row--between" style="background:var(--bg-input);padding:6px 10px;border-radius:7px;border:1px solid var(--border);">
        <span style="font-size:11.5px;font-weight:600;color:var(--text-secondary);">คลิกที่คำเพื่อคัดลอก — ภาษาที่จะคัดลอก:</span>
        <div class="segmented" id="m-copy-lang-seg">
          <button type="button" class="segmented__btn is-active" data-lang="th">🇹🇭 ไทย</button>
          <button type="button" class="segmented__btn" data-lang="en">🇺🇸 อังกฤษ</button>
        </div>
      </div>

      <div class="kw-section">
        <div class="kw-section__title">🎯 ชั้นที่ 1 — ความสนใจหลัก (${job.primaryKeywords.length} คำ)</div>
        <div class="kw-grid">${renderKwList(job.primaryKeywords, "kw-pill--primary")}</div>
      </div>

      <div class="kw-section">
        <div class="kw-section__title">🛟 ชั้นที่ 1 — ความสนใจสำรอง (${job.backupKeywords.length} คำ · ใช้เมื่อหาไม่เจอหรือยังไม่ถึง ${Math.round((job.minReach || 15000000) / 1000000)}M)</div>
        <div class="kw-grid">${renderKwList(job.backupKeywords, "kw-pill--backup")}</div>
      </div>

      <div class="kw-section">
        <div class="kw-section__title">🔒 ชั้นที่ 2 — จำกัดกลุ่มเป้าหมายให้แคบลง (และยังต้องตรงกับ)</div>
        <div class="kw-grid">
          <button type="button" class="kw-pill kw-pill--clickable" data-kw-th="นักช้อปที่มีส่วนร่วม" data-kw-en="Engaged shoppers">นักช้อปที่มีส่วนร่วม <small>(Engaged shoppers)</small></button>
          <button type="button" class="kw-pill kw-pill--clickable" data-kw-th="ช้อปปิ้งออนไลน์" data-kw-en="Online shopping">ช้อปปิ้งออนไลน์ <small>(Online shopping)</small></button>
          ${job.useLuxuryGoods ? `<button type="button" class="kw-pill kw-pill--clickable" data-kw-th="สินค้าฟุ่มเฟือย" data-kw-en="Luxury goods">สินค้าฟุ่มเฟือย <small>(Luxury goods)</small></button>` : ""}
        </div>
        <label class="check-item" style="margin-top:6px;">
          <input type="checkbox" id="m-luxury" ${job.useLuxuryGoods ? "checked" : ""}>
          <span>เพิ่ม <strong>Luxury goods (สินค้าฟุ่มเฟือย)</strong> ในชั้นที่ 2 สำหรับสินค้านี้</span>
        </label>
      </div>

      ${
        job.rationale
          ? `<div class="ai-rationale"><strong>เหตุผลจาก AI:</strong> ${escapeHtml(job.rationale)}</div>`
          : ""
      }
    `,
    footerHtml: `
      <button type="button" class="btn btn--ghost" id="modal-cancel">ปิด</button>
      <button type="button" class="btn btn--primary" id="modal-save">💾 บันทึกการแก้ไข</button>
    `,
    onMount: (modal, close) => {
      const shortInp = modal.querySelector("#m-short-name");
      const fullPreview = modal.querySelector("#m-full-name-preview");
      const currentFullName = () =>
        buildCampaignTitle(shortInp?.value.trim() || job.shortName, automateState.code, automateState.dateIso);

      shortInp?.addEventListener("input", () => {
        if (fullPreview) fullPreview.textContent = currentFullName();
      });

      modal.querySelector("#m-copy-url")?.addEventListener("click", () => {
        void copyText(job.inputUrl, "ลิงก์");
      });

      modal.querySelector("#m-copy-fullname")?.addEventListener("click", () => {
        void copyText(currentFullName(), "ชื่อเต็ม");
      });

      modal.querySelector("#m-copy-lang-seg")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-lang]");
        if (!btn) return;
        copyLang = btn.dataset.lang === "en" ? "en" : "th";
        modal.querySelectorAll("#m-copy-lang-seg [data-lang]").forEach((el) => {
          el.classList.toggle("is-active", el.dataset.lang === copyLang);
        });
      });

      modal.querySelectorAll(".kw-pill--clickable").forEach((pill) => {
        pill.addEventListener("click", () => {
          const text = copyLang === "en" ? pill.dataset.kwEn : pill.dataset.kwTh;
          void copyText(text, copyLang === "en" ? "EN" : "TH");
        });
      });

      modal.querySelector("#modal-cancel")?.addEventListener("click", close);
      modal.querySelector("#modal-save")?.addEventListener("click", () => {
        const nextShort = shortInp?.value.trim() || job.shortName;
        const aMin = Math.max(18, Math.min(65, Number(modal.querySelector("#m-age-min")?.value || job.ageMin)));
        const aMax = Math.max(aMin, Math.min(65, Number(modal.querySelector("#m-age-max")?.value || job.ageMax)));
        job.shortName = nextShort;
        job.campaignName = buildCampaignTitle(nextShort, automateState.code, automateState.dateIso);
        job.ageMin = aMin;
        job.ageMax = aMax;
        job.useLuxuryGoods = Boolean(modal.querySelector("#m-luxury")?.checked);
        close();
        onSaved();
      });
    },
  });
}

function bindAutomateEvents(container, ctx) {
  container.querySelector("#au-links")?.addEventListener("input", (e) => {
    automateState.linksText = e.target.value;
    const countHint = container.querySelector('label[for="au-links"] .field__hint');
    if (countHint) countHint.textContent = `${splitProductLinks(automateState.linksText).length} ลิงก์`;
    persistAutomateDebounced();
  });

  container.querySelector("#au-code")?.addEventListener("input", async (e) => {
    automateState.code = e.target.value.trim();
    for (const j of automateState.jobs) {
      j.campaignName = buildCampaignTitle(j.shortName, automateState.code, automateState.dateIso);
    }
    await saveQuickPreset({ automationCode: automateState.code });
    persistAutomateDebounced();
  });

  container.querySelector("#au-date")?.addEventListener("change", async (e) => {
    automateState.dateIso = e.target.value || todayIsoDate();
    for (const j of automateState.jobs) {
      j.campaignName = buildCampaignTitle(j.shortName, automateState.code, automateState.dateIso);
    }
    await saveQuickPreset({ automationDateIso: automateState.dateIso });
    await persistAutomateNow();
    paintAutomateView(container, ctx);
  });

  container.querySelector("#au-fetch-btn")?.addEventListener("click", async () => {
    const links = splitProductLinks(automateState.linksText);
    if (links.length === 0) {
      showToast("กรุณาวางลิงก์สินค้าอย่างน้อย 1 ลิงก์", "warn");
      return;
    }

    automateState.fetching = true;
    automateState.progressText = `กำลังดึงข้อมูล ${links.length} สินค้า และให้ AI วิเคราะห์เกณฑ์...`;
    paintAutomateView(container, ctx);

    const newJobs = [];
    const criteria = {
      minReach: ctx.settings?.ai?.criteria?.minReach || DEFAULT_TARGETING_CRITERIA.minReach,
      maxBudget: ctx.settings?.ai?.criteria?.maxBudget || 50,
    };

    try {
      for (let i = 0; i < links.length; i++) {
        const link = links[i];
        automateState.progressText = `[${i + 1}/${links.length}] กำลังดึงสินค้า & ให้ AI คิดเกณฑ์สำหรับ ${link}...`;
        const progressBanner = container.querySelector(".alert--info");
        if (progressBanner) progressBanner.textContent = automateState.progressText;

        const product = await fetchShopeeProductInfo(link).catch(() => ({
          input_url: link,
          canonical_url: link,
          title: "",
          description: "",
          description_highlights: [],
          image: "",
        }));

        const { shortTitle, extraContext } = summarizeProductForAi(product, `สินค้า ${i + 1}`);
        const ai = await suggestTargetingWithAi({
          aiSettings: ctx.settings?.ai || {},
          productName: shortTitle,
          postMessage: extraContext,
          linkUrl: link,
          extraContext,
          narrowEnabled: true,
        });

        newJobs.push(
          buildProductJobSpec({
            product,
            ai,
            code: automateState.code,
            dateIso: automateState.dateIso,
            criteria,
          })
        );
      }

      automateState.jobs = newJobs;
      automateState.progressText = `ดึงข้อมูลสำเร็จ ${newJobs.length} รายการ — กดที่การ์ดเพื่อดูเกณฑ์ 5+5 หรือกดเริ่มทำงานได้เลย`;
      await persistAutomateNow();
      await appendLog({
        category: "general",
        status: "ok",
        title: `ดึงข้อมูลสินค้า ${newJobs.length} รายการ`,
        detail: newJobs.map((j) => j.campaignName).join(" | "),
      });
      showToast(`ดึงข้อมูลสินค้าสำเร็จ ${newJobs.length} รายการ`, "success");
    } catch (err) {
      automateState.progressText = `เกิดข้อผิดพลาด: ${err.message}`;
      showToast(err.message || "ดึงข้อมูลสินค้าไม่สำเร็จ", "error");
    } finally {
      automateState.fetching = false;
      paintAutomateView(container, ctx);
    }
  });

  container.querySelector("#au-export-btn")?.addEventListener("click", () => {
    if (automateState.jobs.length === 0) {
      showToast("ยังไม่มีรายการสินค้าสำหรับ Export", "warn");
      return;
    }
    const csv = buildJobsCsv(automateState.jobs);
    const dateTag = formatDateToDDMMYYYY(automateState.dateIso);
    downloadText(`fb-ads-products-${dateTag}.csv`, csv, "text/csv;charset=utf-8");
    showToast(`Export CSV สำเร็จ (${automateState.jobs.length} รายการ)`, "success");
  });

  container.querySelector("#au-clear-btn")?.addEventListener("click", async () => {
    automateState.jobs = [];
    automateState.progressText = "";
    await persistAutomateNow();
    paintAutomateView(container, ctx);
  });

  container.querySelector("#au-select-all")?.addEventListener("change", async (e) => {
    const checked = e.target.checked;
    for (const j of automateState.jobs) j.selected = checked;
    await persistAutomateNow();
    paintAutomateView(container, ctx);
  });

  container.querySelectorAll(".au-job-cb").forEach((cb) => {
    cb.addEventListener("change", async (e) => {
      const job = automateState.jobs.find((j) => j.id === e.target.dataset.jobId);
      if (job) {
        job.selected = e.target.checked;
        await persistAutomateNow();
        paintAutomateView(container, ctx);
      }
    });
  });

  container.querySelectorAll("[data-au-inspect]").forEach((el) => {
    el.addEventListener("click", () => {
      const job = automateState.jobs.find((j) => j.id === el.dataset.auInspect);
      if (job) {
        openCriteriaModal(job, async () => {
          await persistAutomateNow();
          paintAutomateView(container, ctx);
        });
      }
    });
  });

  async function runQueue(targetJobs) {
    if (targetJobs.length === 0) {
      showToast("ไม่มีรายการที่เลือกสำหรับรัน", "warn");
      return;
    }
    const tab = await findAdsManagerTab();
    if (!tab?.id) {
      showToast("ไม่พบแท็บ adsmanager.facebook.com — กรุณาเปิดหน้าแคมเปญไว้ก่อน", "error");
      return;
    }

    automateState.running = true;
    automateState.stopRequested = false;
    ctx.setBotRunning(true, "กำลังรันออโต้...");
    paintAutomateView(container, ctx);

    let doneCount = 0;
    for (let i = 0; i < targetJobs.length; i++) {
      if (automateState.stopRequested) break;
      const job = targetJobs[i];
      job.status = "running";
      job.statusNote = "กำลังเปิดหน้า Ads Manager...";
      automateState.progressText = `[${i + 1}/${targetJobs.length}] ${job.shortName}...`;
      paintAutomateView(container, ctx);

      try {
        const res = await runAdsManagerJobOnTab(tab.id, job, {
          shouldStop: () => automateState.stopRequested,
          onProgress: (msg) => {
            job.statusNote = msg;
            automateState.progressText = `[${i + 1}/${targetJobs.length}] ${msg}`;
            const banner = container.querySelector(".alert--info");
            if (banner) banner.textContent = automateState.progressText;
          },
        });
        job.status = "done";
        job.audienceEstimate = res?.audienceText || "";
        job.statusNote = `สร้างฉบับร่างสำเร็จ (${res?.addedCount || 5} คำ${res?.audienceText ? ` · ${res.audienceText}` : ""})`;
        doneCount++;
        await appendLog({
          category: "create",
          status: "ok",
          title: `สร้างฉบับร่าง: ${job.campaignName}`,
          detail: job.statusNote,
        });
      } catch (err) {
        job.status = "error";
        job.statusNote = err.message || "เกิดข้อผิดพลาด";
        await appendLog({
          category: "error",
          status: "error",
          title: `สร้างไม่สำเร็จ: ${job.campaignName}`,
          detail: job.statusNote,
        });
      }
      await persistAutomateNow();
      paintAutomateView(container, ctx);
    }

    automateState.running = false;
    ctx.setBotRunning(false, "พร้อมทำงาน");
    automateState.progressText = automateState.stopRequested
      ? `หยุดการทำงานแล้ว (ทำเสร็จ ${doneCount}/${targetJobs.length} รายการ)`
      : `เสร็จสิ้นทั้งหมด ${doneCount}/${targetJobs.length} รายการ (บันทึกเป็นฉบับร่างใน Ads Manager แล้ว)`;
    await persistAutomateNow();
    paintAutomateView(container, ctx);
    showToast(`รันออโต้เสร็จ ${doneCount}/${targetJobs.length} รายการ`, doneCount > 0 ? "success" : "warn");
  }

  container.querySelector("#au-run-selected-btn")?.addEventListener("click", () => {
    runQueue(automateState.jobs.filter((j) => j.selected));
  });

  container.querySelector("#au-run-all-btn")?.addEventListener("click", () => {
    runQueue([...automateState.jobs]);
  });

  container.querySelector("#au-stop-btn")?.addEventListener("click", () => {
    automateState.stopRequested = true;
    showToast("กำลังส่งคำสั่งหยุด...", "warn");
  });
}
