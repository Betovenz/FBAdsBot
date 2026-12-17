/**
 * Auto-Rules Bot & Dayparting Scheduler View.
 */

import {
  DATE_PRESETS,
  RULE_ACTIONS,
  RULE_METRICS,
  RULE_OPERATORS,
  RULE_PRESETS,
  WEEKDAYS_TH,
} from "../../lib/constants.js";
import {
  deleteRule,
  deleteSchedule,
  getRules,
  getSchedules,
  getSettings,
  saveRule,
  saveSchedule,
  saveSettings,
} from "../../lib/storage.js";
import { escapeHtml, showModal, showToast } from "../../lib/ui-utils.js";

const rulesState = {
  subTab: "rules", // "rules" | "schedules"
};

function summarizeRule(rule) {
  const condText = (rule.conditions || [])
    .map((c) => {
      const m = RULE_METRICS.find((x) => x.key === c.metric)?.label || c.metric;
      return `${m} ${c.operator} ${c.value}`;
    })
    .join(rule.logic === "ANY" ? " หรือ " : " และ ");
  const actLabel = RULE_ACTIONS.find((a) => a.value === rule.action?.type)?.label || rule.action?.type;
  const pct = rule.action?.pct ? ` (${rule.action.pct}%)` : "";
  return `ถ้า ${condText} → ${actLabel}${pct}`;
}

function summarizeSchedule(sch) {
  const days = (sch.days || [])
    .map((d) => WEEKDAYS_TH.find((w) => w.day === Number(d))?.short || d)
    .join(", ");
  return `เปิด ${String(sch.startHour).padStart(2, "0")}:00 – ${String(sch.endHour).padStart(2, "0")}:59 · วัน: ${days || "ทุกวัน"} (${sch.timezone || "Asia/Bangkok"})`;
}

export async function renderRulesView(container, ctx) {
  const [settings, rules, schedules] = await Promise.all([
    getSettings(),
    getRules(),
    getSchedules(),
  ]);

  container.innerHTML = `
    <!-- Master Bot Control -->
    <div class="card">
      <div class="row row--between">
        <div>
          <h2 class="card__title">บอทเฝ้าแอดอัตโนมัติ (Background Bot)</h2>
          <p class="card__subtitle">ตรวจเช็กและสั่งงานตามกฎแม้ปิดหน้า Side Panel (Chrome Alarms)</p>
        </div>
        <label class="switch">
          <input type="checkbox" id="bot-master-toggle" ${settings.botEnabled ? "checked" : ""}>
          <span class="switch__slider"></span>
        </label>
      </div>

      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="bot-interval-select">ความถี่ในการตรวจ</label>
          <select id="bot-interval-select" class="select">
            ${[5, 10, 15, 30, 60]
              .map(
                (min) =>
                  `<option value="${min}" ${Number(settings.checkIntervalMinutes) === min ? "selected" : ""}>ทุก ${min} นาที</option>`
              )
              .join("")}
          </select>
        </div>
        <div class="field" style="justify-content:flex-end;">
          <div class="row">
            <button type="button" class="btn btn--sm btn--ghost" id="bot-dry-run-btn" style="flex:1;">🧪 จำลอง (Dry Run)</button>
            <button type="button" class="btn btn--sm btn--primary" id="bot-run-now-btn" style="flex:1;">▶ รันทันที</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Sub-tabs -->
    <div class="segmented" style="width:100%;" id="rules-subtabs">
      <button type="button" class="segmented__btn ${rulesState.subTab === "rules" ? "is-active" : ""}" data-sub="rules" style="flex:1;">กฎอัตโนมัติ (${rules.length})</button>
      <button type="button" class="segmented__btn ${rulesState.subTab === "schedules" ? "is-active" : ""}" data-sub="schedules" style="flex:1;">ตั้งเวลาเปิด–ปิด (${schedules.length})</button>
    </div>

    ${rulesState.subTab === "rules" ? renderRulesTab(rules) : renderSchedulesTab(schedules)}
  `;

  bindRulesEvents(container, ctx, rules, schedules);
}

function renderRulesTab(rules) {
  return `
    <div class="card">
      <div class="card__header">
        <span class="card__title">เพิ่มกฎสำเร็จรูปด่วน (1-Click Presets)</span>
        <button type="button" class="btn btn--xs btn--primary" id="add-new-rule-btn">+ สร้างกฎเอง</button>
      </div>
      <div class="row">
        ${RULE_PRESETS.map(
          (p) =>
            `<button type="button" class="btn btn--xs btn--ghost preset-add-btn" data-preset="${escapeHtml(p.id)}">+ ${escapeHtml(p.name)}</button>`
        ).join("")}
      </div>
    </div>

    ${
      rules.length === 0
        ? `<div class="empty-state">ยังไม่มีกฎอัตโนมัติ กดเพิ่มจากปุ่มด้านบนได้เลย</div>`
        : `<div class="entity-list">
            ${rules
              .map(
                (rule) => `
                  <article class="entity-card">
                    <div class="entity-card__top">
                      <div style="flex:1;min-width:0;">
                        <div class="entity-card__name">${escapeHtml(rule.name)}</div>
                        <div class="entity-card__meta">
                          <span class="badge badge--info">${escapeHtml(rule.level || "adset")}</span>
                          <span>ช่วงข้อมูล: ${escapeHtml(DATE_PRESETS.find((d) => d.value === rule.datePreset)?.label || rule.datePreset)}</span>
                          <span>Cooldown: ${rule.cooldownMinutes || 0} นาที</span>
                        </div>
                      </div>
                      <label class="switch">
                        <input type="checkbox" class="rule-toggle-cb" data-id="${escapeHtml(rule.id)}" ${rule.enabled ? "checked" : ""}>
                        <span class="switch__slider"></span>
                      </label>
                    </div>

                    <div class="card__subtitle">${escapeHtml(summarizeRule(rule))}</div>
                    ${rule.nameFilter ? `<div class="field__hint">กรองชื่อ: "${escapeHtml(rule.nameFilter)}"</div>` : ""}

                    <div class="entity-card__actions">
                      <div class="row">
                        <button type="button" class="btn btn--xs btn--ghost rule-test-btn" data-id="${escapeHtml(rule.id)}">🧪 ทดสอบกฎนี้</button>
                        <button type="button" class="btn btn--xs btn--ghost rule-edit-btn" data-id="${escapeHtml(rule.id)}">✏️ แก้ไข</button>
                      </div>
                      <button type="button" class="btn btn--xs btn--danger rule-del-btn" data-id="${escapeHtml(rule.id)}">ลบ</button>
                    </div>
                  </article>
                `
              )
              .join("")}
          </div>`
    }
  `;
}

function renderSchedulesTab(schedules) {
  return `
    <div class="card">
      <div class="row row--between">
        <div>
          <h3 class="card__title">ตารางเวลาเปิด–ปิดโฆษณา (Dayparting)</h3>
          <p class="card__subtitle">สั่งเปิดเฉพาะช่วงเวลาที่ลูกค้าทัก/ซื้อดี และปิดอัตโนมัตินอกเวลา</p>
        </div>
        <div class="row">
          <button type="button" class="btn btn--xs btn--ghost" id="sch-run-now-btn">▶ ตรวจเวลาตอนนี้</button>
          <button type="button" class="btn btn--xs btn--primary" id="sch-add-btn">+ เพิ่มตารางเวลา</button>
        </div>
      </div>
    </div>

    ${
      schedules.length === 0
        ? `<div class="empty-state">ยังไม่มีตารางเวลา Dayparting กด "+ เพิ่มตารางเวลา" เพื่อเริ่มต้น</div>`
        : `<div class="entity-list">
            ${schedules
              .map(
                (sch) => `
                  <article class="entity-card">
                    <div class="entity-card__top">
                      <div style="flex:1;">
                        <div class="entity-card__name">${escapeHtml(sch.name)}</div>
                        <div class="entity-card__meta">
                          <span class="badge badge--info">${escapeHtml(sch.level || "adset")}</span>
                          ${sch.nameFilter ? `<span>กรอง: "${escapeHtml(sch.nameFilter)}"</span>` : `<span>ทุกรายการ</span>`}
                        </div>
                      </div>
                      <label class="switch">
                        <input type="checkbox" class="sch-toggle-cb" data-id="${escapeHtml(sch.id)}" ${sch.enabled ? "checked" : ""}>
                        <span class="switch__slider"></span>
                      </label>
                    </div>
                    <div class="card__subtitle">${escapeHtml(summarizeSchedule(sch))}</div>
                    <div class="entity-card__actions">
                      <button type="button" class="btn btn--xs btn--ghost sch-edit-btn" data-id="${escapeHtml(sch.id)}">✏️ แก้ไข</button>
                      <button type="button" class="btn btn--xs btn--danger sch-del-btn" data-id="${escapeHtml(sch.id)}">ลบ</button>
                    </div>
                  </article>
                `
              )
              .join("")}
          </div>`
    }
  `;
}

function bindRulesEvents(container, ctx, rules, schedules) {
  container.querySelector("#bot-master-toggle")?.addEventListener("change", async (e) => {
    await saveSettings({ botEnabled: e.target.checked });
    await chrome.runtime.sendMessage({ type: "SYNC_ALARM" }).catch(() => {});
    showToast(e.target.checked ? "เปิดบอทเฝ้าแอดอัตโนมัติแล้ว" : "หยุดบอทเฝ้าแอดแล้ว", "success");
    await ctx.reloadApp(false);
  });

  container.querySelector("#bot-interval-select")?.addEventListener("change", async (e) => {
    await saveSettings({ checkIntervalMinutes: Number(e.target.value) });
    await chrome.runtime.sendMessage({ type: "SYNC_ALARM" }).catch(() => {});
    showToast(`ตั้งรอบตรวจทุก ${e.target.value} นาทีแล้ว`, "success");
    await ctx.reloadApp(false);
  });

  async function triggerRun(dryRun, ruleId = null) {
    try {
      const res = await chrome.runtime.sendMessage({ type: "RUN_RULES_NOW", dryRun, ruleId });
      if (!res?.ok) {
        showToast(res?.error || "รันการตรวจสอบไม่สำเร็จ", "error");
        return;
      }
      const actions = [...(res.rules?.actions || []), ...(res.schedules?.actions || [])];
      showModal({
        title: dryRun ? "ผลการจำลอง (Dry Run)" : "ผลการรันบอทอัตโนมัติ",
        wide: true,
        bodyHtml:
          actions.length === 0
            ? `<div class="alert alert--info">ตรวจแล้ว ${res.rules?.checkedRules || 0} กฎ — ยังไม่มีรายการที่เข้าเงื่อนไขตอนนี้</div>`
            : `<div class="entity-list">${actions
                .map(
                  (a) => `
                    <div class="entity-card">
                      <strong>${escapeHtml(a.entityName)}</strong>
                      <span class="card__subtitle">${escapeHtml(a.ruleName || a.scheduleName || "")} → ${escapeHtml(a.summary)}</span>
                    </div>
                  `
                )
                .join("")}</div>`,
        footerHtml: `<button type="button" class="btn btn--primary" id="modal-ok">ปิด</button>`,
        onMount: (m, c) => m.querySelector("#modal-ok")?.addEventListener("click", c),
      });
    } catch (err) {
      showToast(err.message || "เกิดข้อผิดพลาด", "error");
    }
  }

  container.querySelector("#bot-dry-run-btn")?.addEventListener("click", () => triggerRun(true));
  container.querySelector("#bot-run-now-btn")?.addEventListener("click", () => triggerRun(false));

  container.querySelector("#rules-subtabs")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-sub]");
    if (!btn) return;
    rulesState.subTab = btn.dataset.sub;
    await renderRulesView(container, ctx);
  });

  // Rule presets & CRUD
  container.querySelectorAll(".preset-add-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const preset = RULE_PRESETS.find((p) => p.id === btn.dataset.preset);
      if (!preset) return;
      await saveRule({ ...structuredClone(preset), id: undefined, enabled: true });
      showToast(`เพิ่มกฎ "${preset.name}" แล้ว`, "success");
      await renderRulesView(container, ctx);
    });
  });

  container.querySelector("#add-new-rule-btn")?.addEventListener("click", () => {
    openRuleEditorModal(null, container, ctx);
  });

  container.querySelectorAll(".rule-toggle-cb").forEach((cb) => {
    cb.addEventListener("change", async (e) => {
      const rule = rules.find((r) => r.id === e.target.dataset.id);
      if (!rule) return;
      await saveRule({ ...rule, enabled: e.target.checked });
      showToast(`${rule.name}: ${e.target.checked ? "เปิดใช้งาน" : "ปิดใช้งาน"}`, "info");
    });
  });

  container.querySelectorAll(".rule-test-btn").forEach((btn) => {
    btn.addEventListener("click", () => triggerRun(true, btn.dataset.id));
  });

  container.querySelectorAll(".rule-edit-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rule = rules.find((r) => r.id === btn.dataset.id);
      if (rule) openRuleEditorModal(rule, container, ctx);
    });
  });

  container.querySelectorAll(".rule-del-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await deleteRule(btn.dataset.id);
      showToast("ลบกฎแล้ว", "info");
      await renderRulesView(container, ctx);
    });
  });

  // Schedules CRUD
  container.querySelector("#sch-add-btn")?.addEventListener("click", () => {
    openScheduleModal(null, container, ctx);
  });

  container.querySelector("#sch-run-now-btn")?.addEventListener("click", async () => {
    const res = await chrome.runtime.sendMessage({ type: "RUN_SCHEDULES_NOW", dryRun: false });
    if (res?.ok) {
      showToast(`ตรวจตารางเวลาแล้ว: ปรับสถานะ ${res.appliedCount || 0} รายการ`, "success");
    } else {
      showToast(res?.error || "ตรวจตารางเวลาไม่สำเร็จ", "error");
    }
  });

  container.querySelectorAll(".sch-toggle-cb").forEach((cb) => {
    cb.addEventListener("change", async (e) => {
      const sch = schedules.find((s) => s.id === e.target.dataset.id);
      if (!sch) return;
      await saveSchedule({ ...sch, enabled: e.target.checked });
      showToast(`${sch.name}: ${e.target.checked ? "เปิดใช้งาน" : "ปิดใช้งาน"}`, "info");
    });
  });

  container.querySelectorAll(".sch-edit-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sch = schedules.find((s) => s.id === btn.dataset.id);
      if (sch) openScheduleModal(sch, container, ctx);
    });
  });

  container.querySelectorAll(".sch-del-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await deleteSchedule(btn.dataset.id);
      showToast("ลบตารางเวลาแล้ว", "info");
      await renderRulesView(container, ctx);
    });
  });
}

function openRuleEditorModal(existingRule, container, ctx) {
  const draft = existingRule
    ? structuredClone(existingRule)
    : {
        name: "กฎอัตโนมัติใหม่",
        enabled: true,
        level: "adset",
        nameFilter: "",
        datePreset: "today",
        logic: "ALL",
        conditions: [{ metric: "spend", operator: ">=", value: 300 }],
        action: { type: "PAUSE", pct: 20, maxBudget: 5000, minBudget: 200, amount: 500 },
        cooldownMinutes: 360,
        notify: true,
      };

  const renderConditionRows = (conds) =>
    conds
      .map(
        (c, idx) => `
          <div class="row cond-row" data-cidx="${idx}">
            <select class="select cond-metric" style="flex:2;">
              ${RULE_METRICS.map(
                (m) => `<option value="${m.key}" ${m.key === c.metric ? "selected" : ""}>${escapeHtml(m.label)}</option>`
              ).join("")}
            </select>
            <select class="select cond-op" style="width:72px;">
              ${RULE_OPERATORS.map(
                (op) => `<option value="${op.value}" ${op.value === c.operator ? "selected" : ""}>${escapeHtml(op.value)}</option>`
              ).join("")}
            </select>
            <input type="number" class="input cond-val" step="any" style="width:88px;" value="${escapeHtml(c.value)}">
            ${conds.length > 1 ? `<button type="button" class="btn btn--xs btn--danger cond-rm" data-cidx="${idx}">×</button>` : ""}
          </div>
        `
      )
      .join("");

  showModal({
    title: existingRule ? "แก้ไขกฎอัตโนมัติ" : "สร้างกฎอัตโนมัติใหม่",
    wide: true,
    bodyHtml: `
      <div class="field">
        <label class="field__label" for="re-name">ชื่อกฎ</label>
        <input type="text" id="re-name" class="input" value="${escapeHtml(draft.name)}">
      </div>
      <div class="grid-3">
        <div class="field">
          <label class="field__label" for="re-level">ระดับ</label>
          <select id="re-level" class="select">
            <option value="campaign" ${draft.level === "campaign" ? "selected" : ""}>Campaign</option>
            <option value="adset" ${draft.level === "adset" ? "selected" : ""}>Ad Set</option>
            <option value="ad" ${draft.level === "ad" ? "selected" : ""}>Ad</option>
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="re-date">ช่วงสถิติ</label>
          <select id="re-date" class="select">
            ${DATE_PRESETS.map(
              (d) => `<option value="${d.value}" ${d.value === draft.datePreset ? "selected" : ""}>${escapeHtml(d.label)}</option>`
            ).join("")}
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="re-logic">เงื่อนไข</label>
          <select id="re-logic" class="select">
            <option value="ALL" ${draft.logic === "ALL" ? "selected" : ""}>ครบทุกข้อ (AND)</option>
            <option value="ANY" ${draft.logic === "ANY" ? "selected" : ""}>ข้อใดข้อหนึ่ง (OR)</option>
          </select>
        </div>
      </div>

      <div class="field">
        <label class="field__label" for="re-filter">กรองชื่อเฉพาะรายการที่มีคำนี้ (เว้นว่าง = ทั้งหมด)</label>
        <input type="text" id="re-filter" class="input" placeholder="เช่น [ทักแชท] หรือ /test/i" value="${escapeHtml(draft.nameFilter || "")}">
      </div>

      <div class="field">
        <div class="row row--between">
          <label class="field__label">เงื่อนไขตรวจจับ</label>
          <button type="button" class="btn btn--xs btn--ghost" id="re-add-cond">+ เพิ่มเงื่อนไข</button>
        </div>
        <div id="re-cond-list" style="display:flex;flex-direction:column;gap:6px;">
          ${renderConditionRows(draft.conditions)}
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="re-action">การกระทำเมื่อเข้าเงื่อนไข</label>
          <select id="re-action" class="select">
            ${RULE_ACTIONS.map(
              (a) => `<option value="${a.value}" ${a.value === draft.action?.type ? "selected" : ""}>${escapeHtml(a.label)}</option>`
            ).join("")}
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="re-cooldown">Cooldown (นาที)</label>
          <input type="number" id="re-cooldown" class="input" min="0" value="${escapeHtml(draft.cooldownMinutes ?? 360)}">
        </div>
      </div>

      <div id="re-action-params" class="grid-2"></div>

      <label class="check-item">
        <input type="checkbox" id="re-notify" ${draft.notify !== false ? "checked" : ""}>
        <span>ส่งแจ้งเตือนเมื่อกฎทำงาน</span>
      </label>
    `,
    footerHtml: `
      <button type="button" class="btn btn--ghost" id="modal-cancel">ยกเลิก</button>
      <button type="button" class="btn btn--primary" id="modal-save-rule">บันทึกกฎ</button>
    `,
    onMount: (modal, close) => {
      function paintActionParams() {
        const type = modal.querySelector("#re-action").value;
        const box = modal.querySelector("#re-action-params");
        if (type === "INCREASE_BUDGET_PCT") {
          box.innerHTML = `
            <div class="field"><label class="field__label">เพิ่มกี่ %</label><input type="number" id="re-pct" class="input" min="1" value="${escapeHtml(draft.action?.pct || 20)}"></div>
            <div class="field"><label class="field__label">งบสูงสุดไม่เกิน (Max)</label><input type="number" id="re-max" class="input" min="0" value="${escapeHtml(draft.action?.maxBudget || 10000)}"></div>
          `;
        } else if (type === "DECREASE_BUDGET_PCT") {
          box.innerHTML = `
            <div class="field"><label class="field__label">ลดกี่ %</label><input type="number" id="re-pct" class="input" min="1" max="95" value="${escapeHtml(draft.action?.pct || 20)}"></div>
            <div class="field"><label class="field__label">งบต่ำสุดไม่ต่ำกว่า (Min)</label><input type="number" id="re-min" class="input" min="1" value="${escapeHtml(draft.action?.minBudget || 200)}"></div>
          `;
        } else if (type === "SET_BUDGET") {
          box.innerHTML = `
            <div class="field"><label class="field__label">ตั้งงบใหม่เป็น</label><input type="number" id="re-amount" class="input" min="1" value="${escapeHtml(draft.action?.amount || 500)}"></div>
          `;
        } else {
          box.innerHTML = "";
        }
      }

      function syncCondsFromDom() {
        const rows = [...modal.querySelectorAll(".cond-row")];
        draft.conditions = rows.map((row) => ({
          metric: row.querySelector(".cond-metric").value,
          operator: row.querySelector(".cond-op").value,
          value: Number(row.querySelector(".cond-val").value || 0),
        }));
      }

      function repaintConds() {
        const list = modal.querySelector("#re-cond-list");
        list.innerHTML = renderConditionRows(draft.conditions);
        list.querySelectorAll(".cond-rm").forEach((btn) => {
          btn.addEventListener("click", () => {
            syncCondsFromDom();
            draft.conditions.splice(Number(btn.dataset.cidx), 1);
            repaintConds();
          });
        });
      }

      paintActionParams();
      modal.querySelector("#re-action")?.addEventListener("change", paintActionParams);
      modal.querySelector("#re-add-cond")?.addEventListener("click", () => {
        syncCondsFromDom();
        draft.conditions.push({ metric: "roas", operator: ">=", value: 2 });
        repaintConds();
      });
      modal.querySelectorAll(".cond-rm").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncCondsFromDom();
          draft.conditions.splice(Number(btn.dataset.cidx), 1);
          repaintConds();
        });
      });

      modal.querySelector("#modal-cancel")?.addEventListener("click", close);
      modal.querySelector("#modal-save-rule")?.addEventListener("click", async () => {
        syncCondsFromDom();
        const name = modal.querySelector("#re-name").value.trim();
        if (!name) {
          showToast("กรุณากรอกชื่อกฎ", "warn");
          return;
        }
        const actType = modal.querySelector("#re-action").value;
        const action = { type: actType };
        if (actType === "INCREASE_BUDGET_PCT") {
          action.pct = Number(modal.querySelector("#re-pct")?.value || 20);
          action.maxBudget = Number(modal.querySelector("#re-max")?.value || 0);
        } else if (actType === "DECREASE_BUDGET_PCT") {
          action.pct = Number(modal.querySelector("#re-pct")?.value || 20);
          action.minBudget = Number(modal.querySelector("#re-min")?.value || 0);
        } else if (actType === "SET_BUDGET") {
          action.amount = Number(modal.querySelector("#re-amount")?.value || 500);
        }

        await saveRule({
          ...draft,
          name,
          level: modal.querySelector("#re-level").value,
          datePreset: modal.querySelector("#re-date").value,
          logic: modal.querySelector("#re-logic").value,
          nameFilter: modal.querySelector("#re-filter").value.trim(),
          cooldownMinutes: Number(modal.querySelector("#re-cooldown").value || 0),
          notify: modal.querySelector("#re-notify").checked,
          action,
        });
        showToast("บันทึกกฎเรียบร้อย", "success");
        close();
        await renderRulesView(container, ctx);
      });
    },
  });
}

function openScheduleModal(existing, container, ctx) {
  const draft = existing
    ? structuredClone(existing)
    : {
        name: "เปิดแอดช่วงเวลาทำงาน",
        enabled: true,
        level: "adset",
        nameFilter: "",
        days: [1, 2, 3, 4, 5, 6, 0],
        startHour: 8,
        endHour: 22,
        timezone: "Asia/Bangkok",
      };

  showModal({
    title: existing ? "แก้ไขตารางเวลา" : "สร้างตารางเวลาเปิด–ปิดแอด",
    bodyHtml: `
      <div class="field">
        <label class="field__label" for="sch-name">ชื่อตารางเวลา</label>
        <input type="text" id="sch-name" class="input" value="${escapeHtml(draft.name)}">
      </div>
      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="sch-level">ระดับ</label>
          <select id="sch-level" class="select">
            <option value="campaign" ${draft.level === "campaign" ? "selected" : ""}>Campaign</option>
            <option value="adset" ${draft.level === "adset" ? "selected" : ""}>Ad Set</option>
            <option value="ad" ${draft.level === "ad" ? "selected" : ""}>Ad</option>
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="sch-tz">Timezone</label>
          <select id="sch-tz" class="select">
            <option value="Asia/Bangkok" ${draft.timezone === "Asia/Bangkok" ? "selected" : ""}>Asia/Bangkok (+7)</option>
            <option value="UTC" ${draft.timezone === "UTC" ? "selected" : ""}>UTC</option>
            <option value="Asia/Tokyo" ${draft.timezone === "Asia/Tokyo" ? "selected" : ""}>Asia/Tokyo (+9)</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label class="field__label" for="sch-filter">กรองชื่อ (เว้นว่าง = ทุกรายการ)</label>
        <input type="text" id="sch-filter" class="input" value="${escapeHtml(draft.nameFilter || "")}">
      </div>
      <div class="field">
        <label class="field__label">วันที่เปิดให้โฆษณาทำงาน</label>
        <div class="day-pills" id="sch-days">
          ${WEEKDAYS_TH.map(
            (w) =>
              `<button type="button" class="day-pill ${(draft.days || []).includes(w.day) ? "is-active" : ""}" data-day="${w.day}">${w.short}</button>`
          ).join("")}
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label class="field__label" for="sch-start">เปิดเวลา (ชั่วโมง 0-23)</label>
          <input type="number" id="sch-start" class="input" min="0" max="23" value="${escapeHtml(draft.startHour)}">
        </div>
        <div class="field">
          <label class="field__label" for="sch-end">ถึงชั่วโมงที่ (0-23)</label>
          <input type="number" id="sch-end" class="input" min="0" max="23" value="${escapeHtml(draft.endHour)}">
        </div>
      </div>
      <span class="field__hint">เช่น 8 ถึง 22 หมายถึงเปิด 08:00–22:59 และปิด 23:00–07:59 (รองรับข้ามคืน เช่น 20 ถึง 4)</span>
    `,
    footerHtml: `
      <button type="button" class="btn btn--ghost" id="modal-cancel">ยกเลิก</button>
      <button type="button" class="btn btn--primary" id="modal-save-sch">บันทึกตารางเวลา</button>
    `,
    onMount: (modal, close) => {
      const daysSet = new Set((draft.days || []).map(Number));
      modal.querySelector("#sch-days")?.addEventListener("click", (e) => {
        const pill = e.target.closest("[data-day]");
        if (!pill) return;
        const day = Number(pill.dataset.day);
        if (daysSet.has(day)) {
          daysSet.delete(day);
          pill.classList.remove("is-active");
        } else {
          daysSet.add(day);
          pill.classList.add("is-active");
        }
      });
      modal.querySelector("#modal-cancel")?.addEventListener("click", close);
      modal.querySelector("#modal-save-sch")?.addEventListener("click", async () => {
        const name = modal.querySelector("#sch-name").value.trim();
        if (!name) {
          showToast("กรุณากรอกชื่อตารางเวลา", "warn");
          return;
        }
        await saveSchedule({
          ...draft,
          name,
          level: modal.querySelector("#sch-level").value,
          timezone: modal.querySelector("#sch-tz").value,
          nameFilter: modal.querySelector("#sch-filter").value.trim(),
          days: [...daysSet],
          startHour: Math.max(0, Math.min(23, Number(modal.querySelector("#sch-start").value || 0))),
          endHour: Math.max(0, Math.min(23, Number(modal.querySelector("#sch-end").value || 23))),
        });
        showToast("บันทึกตารางเวลาแล้ว", "success");
        close();
        await renderRulesView(container, ctx);
      });
    },
  });
}
