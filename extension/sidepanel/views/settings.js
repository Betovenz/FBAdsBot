/**
 * Clean Settings View:
 * Google Gemini API, OpenRouter API, Automation Criteria Defaults, and Backup/Restore.
 */

import { testAiConnection } from "../../lib/ai-client.js";
import {
  AI_PROVIDERS,
  DEFAULT_TARGETING_CRITERIA,
  GEMINI_FALLBACK_MODELS,
  OPENROUTER_SUGGESTED_MODELS,
} from "../../lib/constants.js";
import {
  exportBackupData,
  getSettings,
  importBackupData,
  saveSettings,
} from "../../lib/storage.js";
import { downloadJson, escapeHtml, showToast } from "../../lib/ui-utils.js";

export async function renderSettingsView(container, ctx) {
  const settings = await getSettings();
  const ai = settings.ai || {};
  const activeProvider = ai.provider === "openrouter" ? "openrouter" : "gemini";
  const activeKey = activeProvider === "gemini" ? ai.geminiApiKey : ai.openrouterApiKey;
  const crit = ai.criteria || DEFAULT_TARGETING_CRITERIA;
  const minM = Math.max(1, Math.round((Number(crit.minReach) || DEFAULT_TARGETING_CRITERIA.minReach) / 1_000_000));
  const maxBudget = Number(crit.maxBudget || 50);

  container.innerHTML = `
    <div class="card">
      <div class="card__header">
        <div>
          <h2 class="card__title">✨ ตั้งค่า AI API (Google Gemini / OpenRouter)</h2>
          <p class="card__subtitle">ใช้วิเคราะห์ชื่อสินค้าและคิดเกณฑ์ความสนใจ หลัก 5 + สำรอง 5 + ช่วงอายุ</p>
        </div>
        <span class="badge ${activeKey ? "badge--active" : "badge--warn"}">
          ${activeKey ? `เชื่อม ${escapeHtml(AI_PROVIDERS[activeProvider].label)} แล้ว` : "ยังไม่ใส่ Key (ใช้กฎสำรองได้)"}
        </span>
      </div>

      <div class="segmented" style="width:100%;" id="ai-provider-seg">
        <button type="button" class="segmented__btn ${activeProvider === "gemini" ? "is-active" : ""}" data-ai-provider="gemini" style="flex:1;">
          Google Gemini
        </button>
        <button type="button" class="segmented__btn ${activeProvider === "openrouter" ? "is-active" : ""}" data-ai-provider="openrouter" style="flex:1;">
          OpenRouter
        </button>
      </div>

      <div data-ai-panel="gemini" class="${activeProvider === "gemini" ? "" : "hidden"}" style="display:flex;flex-direction:column;gap:8px;">
        <div class="field">
          <label class="field__label" for="ai-gemini-key">
            <span>Google Gemini API Key (aistudio.google.com)</span>
            <button type="button" class="btn btn--xs btn--ghost" data-toggle-vis="ai-gemini-key">แสดง/ซ่อน</button>
          </label>
          <input type="password" id="ai-gemini-key" class="input" placeholder="AIza..." value="${escapeHtml(ai.geminiApiKey || "")}">
        </div>
        <div class="field">
          <label class="field__label" for="ai-gemini-model">โมเดล Gemini</label>
          <select id="ai-gemini-model" class="select">
            ${GEMINI_FALLBACK_MODELS.map(
              (m) =>
                `<option value="${m}" ${(ai.geminiModel || "gemini-3.5-flash-lite") === m ? "selected" : ""}>${escapeHtml(m)}</option>`
            ).join("")}
          </select>
          <span class="field__hint">หากโมเดลที่เลือกติดโควตา ระบบจะสลับไปใช้โมเดล Gemini สำรองให้อัตโนมัติ</span>
        </div>
      </div>

      <div data-ai-panel="openrouter" class="${activeProvider === "openrouter" ? "" : "hidden"}" style="display:flex;flex-direction:column;gap:8px;">
        <div class="field">
          <label class="field__label" for="ai-openrouter-key">
            <span>OpenRouter API Key (openrouter.ai)</span>
            <button type="button" class="btn btn--xs btn--ghost" data-toggle-vis="ai-openrouter-key">แสดง/ซ่อน</button>
          </label>
          <input type="password" id="ai-openrouter-key" class="input" placeholder="sk-or-..." value="${escapeHtml(ai.openrouterApiKey || "")}">
        </div>
        <div class="field">
          <label class="field__label" for="ai-openrouter-model">โมเดล OpenRouter</label>
          <input type="text" id="ai-openrouter-model" class="input" list="ai-openrouter-datalist" placeholder="google/gemini-3.5-flash-lite" value="${escapeHtml(ai.openrouterModel || "google/gemini-3.5-flash-lite")}">
          <datalist id="ai-openrouter-datalist">
            ${OPENROUTER_SUGGESTED_MODELS.map((m) => `<option value="${escapeHtml(m)}"></option>`).join("")}
          </datalist>
        </div>
      </div>

      <hr class="divider">

      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="ai-crit-min-m">เกณฑ์ขนาดกลุ่มขั้นต่ำ (ล้านคน)</label>
          <input type="number" id="ai-crit-min-m" class="input" min="1" max="100" value="${escapeHtml(minM)}">
        </div>
        <div class="field">
          <label class="field__label" for="ai-max-budget">เพดานงบแคมเปญ (บาท/วัน)</label>
          <input type="number" id="ai-max-budget" class="input" min="1" value="${escapeHtml(maxBudget)}">
        </div>
      </div>

      <div class="field">
        <label class="field__label" for="ai-custom-prompt">คำสั่งเสริมสำหรับ AI (ไม่บังคับ)</label>
        <textarea id="ai-custom-prompt" class="textarea" rows="2" placeholder="เช่น เน้นกลุ่มคนมีกำลังซื้อ อยู่คอนโด...">${escapeHtml(ai.customPrompt || "")}</textarea>
      </div>

      <div class="row">
        <button type="button" class="btn btn--ghost" id="test-ai-btn">🧪 ทดสอบ AI API</button>
        <button type="button" class="btn btn--primary" style="flex:1;" id="save-ai-btn">💾 บันทึกการตั้งค่า</button>
      </div>
      <div id="ai-test-result" class="hidden"></div>
    </div>

    <div class="card">
      <div class="card__header">
        <div>
          <h2 class="card__title">สำรอง & นำเข้าข้อมูล (Backup / Restore)</h2>
          <p class="card__subtitle">ส่งออกและนำเข้าการตั้งค่า (ไม่รวม AI API Keys เพื่อความปลอดภัย)</p>
        </div>
      </div>
      <div class="grid-2">
        <button type="button" class="btn btn--ghost" id="backup-export-btn">⬇ ส่งออก Backup JSON</button>
        <label class="btn btn--ghost" style="cursor:pointer;">
          ⬆ นำเข้า Backup JSON
          <input type="file" id="backup-import-file" accept=".json,application/json" class="hidden">
        </label>
      </div>
    </div>
  `;

  bindSettingsEvents(container, ctx);
}

function bindSettingsEvents(container, ctx) {
  let pendingAiProvider = null;

  container.querySelector("#ai-provider-seg")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ai-provider]");
    if (!btn) return;
    pendingAiProvider = btn.dataset.aiProvider;
    container.querySelectorAll("#ai-provider-seg [data-ai-provider]").forEach((el) => {
      el.classList.toggle("is-active", el.dataset.aiProvider === pendingAiProvider);
    });
    container.querySelectorAll("[data-ai-panel]").forEach((panel) => {
      panel.classList.toggle("hidden", panel.dataset.aiPanel !== pendingAiProvider);
    });
  });

  container.querySelectorAll("[data-toggle-vis]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = container.querySelector(`#${btn.dataset.toggleVis}`);
      if (inp) inp.type = inp.type === "password" ? "text" : "password";
    });
  });

  async function collectAndSave() {
    const current = await getSettings();
    const activeSeg = container.querySelector("#ai-provider-seg .segmented__btn.is-active");
    const provider = pendingAiProvider || activeSeg?.dataset?.aiProvider || current.ai?.provider || "gemini";
    const minM = Math.max(1, Number(container.querySelector("#ai-crit-min-m")?.value || 15));
    const maxBudget = Math.max(1, Number(container.querySelector("#ai-max-budget")?.value || 50));

    return saveSettings({
      ai: {
        provider,
        geminiApiKey: container.querySelector("#ai-gemini-key")?.value.trim() || "",
        geminiModel: container.querySelector("#ai-gemini-model")?.value.trim() || "gemini-3.5-flash-lite",
        openrouterApiKey: container.querySelector("#ai-openrouter-key")?.value.trim() || "",
        openrouterModel: container.querySelector("#ai-openrouter-model")?.value.trim() || "google/gemini-3.5-flash-lite",
        customPrompt: container.querySelector("#ai-custom-prompt")?.value.trim() || "",
        criteria: {
          ...(current.ai?.criteria || DEFAULT_TARGETING_CRITERIA),
          minReach: minM * 1_000_000,
          maxBudget,
        },
      },
    });
  }

  container.querySelector("#save-ai-btn")?.addEventListener("click", async () => {
    try {
      await collectAndSave();
      showToast("บันทึกการตั้งค่าเรียบร้อย", "success");
      await ctx.reloadApp();
    } catch (err) {
      showToast(err.message || "บันทึกไม่สำเร็จ", "error");
    }
  });

  container.querySelector("#test-ai-btn")?.addEventListener("click", async () => {
    const box = container.querySelector("#ai-test-result");
    const btn = container.querySelector("#test-ai-btn");
    try {
      const saved = await collectAndSave();
      if (btn) btn.disabled = true;
      box.className = "alert alert--info";
      box.textContent = `กำลังทดสอบ ${AI_PROVIDERS[saved.ai.provider]?.label || "AI"}...`;
      const res = await testAiConnection(saved.ai);
      const kwPreview = (res.sample.primaryKeywords || res.sample.keywords || [])
        .slice(0, 5)
        .map((k) => k.th || k.en)
        .join(", ");
      box.className = "alert alert--info";
      box.innerHTML = `เชื่อมต่อ <strong>${escapeHtml(res.label)}</strong> (${escapeHtml(res.model)}) สำเร็จ!<br>หลัก 5 คำ: ${escapeHtml(kwPreview)} (อายุ ${escapeHtml(res.sample.ageMin)}-${escapeHtml(res.sample.ageMax)})`;
    } catch (err) {
      box.className = "alert alert--danger";
      box.textContent = err.message || "ทดสอบ AI API ไม่สำเร็จ";
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  container.querySelector("#backup-export-btn")?.addEventListener("click", async () => {
    const data = await exportBackupData();
    downloadJson(`fb-ads-bot-backup-${new Date().toISOString().slice(0, 10)}.json`, data);
    showToast("ส่งออก Backup เรียบร้อย", "success");
  });

  container.querySelector("#backup-import-file")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      await importBackupData(json);
      showToast("นำเข้าข้อมูล Backup เรียบร้อย", "success");
      await ctx.reloadApp();
    } catch (err) {
      showToast(err.message || "ไฟล์ Backup ไม่ถูกต้อง", "error");
    }
  });
}
