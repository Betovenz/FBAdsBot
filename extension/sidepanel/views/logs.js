/**
 * Activity Logs View: Filterable execution history, export JSON, and clear.
 */

import { clearLogs, getLogs } from "../../lib/storage.js";
import { downloadJson, escapeHtml, formatDateTime, showToast } from "../../lib/ui-utils.js";

const logState = {
  filter: "ALL",
};

const CATEGORY_LABELS = {
  ALL: "ทั้งหมด",
  create: "สร้างแอด",
  rule: "กฎอัตโนมัติ",
  schedule: "ตั้งเวลา",
  control: "ควบคุมด่วน",
  error: "ข้อผิดพลาด",
};

function getStatusBadge(status) {
  if (status === "error") return `<span class="badge badge--danger">ERROR</span>`;
  if (status === "warn") return `<span class="badge badge--warn">WARN</span>`;
  if (status === "dry_run") return `<span class="badge badge--info">DRY RUN</span>`;
  return `<span class="badge badge--active">OK</span>`;
}

export async function renderLogsView(container) {
  const logs = await getLogs();
  const filtered = logState.filter === "ALL"
    ? logs
    : logs.filter((l) => l.category === logState.filter);

  container.innerHTML = `
    <div class="card">
      <div class="card__header">
        <div>
          <h2 class="card__title">ประวัติการทำงาน (Activity Logs)</h2>
          <p class="card__subtitle">บันทึกทุกการสร้างแอด การสั่งงานบอท และข้อผิดพลาด (เก็บล่าสุด 300 รายการ)</p>
        </div>
        <div class="row">
          <button type="button" class="btn btn--xs btn--ghost" id="logs-export-btn">Export</button>
          <button type="button" class="btn btn--xs btn--danger" id="logs-clear-btn">ล้างประวัติ</button>
        </div>
      </div>

      <div class="row" id="logs-filter-bar">
        ${Object.entries(CATEGORY_LABELS)
          .map(
            ([key, label]) =>
              `<button type="button" class="btn btn--xs ${logState.filter === key ? "btn--primary" : "btn--ghost"}" data-cat="${key}">${label}</button>`
          )
          .join("")}
      </div>
    </div>

    ${
      filtered.length === 0
        ? `<div class="empty-state">ยังไม่มีบันทึกในหมวดหมู่นี้</div>`
        : `<div class="entity-list">
            ${filtered
              .map(
                (entry) => `
                  <div class="entity-card">
                    <div class="row row--between">
                      <div class="row">
                        ${getStatusBadge(entry.status)}
                        <strong>${escapeHtml(entry.title || "กิจกรรม")}</strong>
                      </div>
                      <span class="field__hint">${escapeHtml(formatDateTime(entry.timestamp))}</span>
                    </div>
                    ${entry.detail ? `<div class="card__subtitle">${escapeHtml(entry.detail)}</div>` : ""}
                    ${entry.accountId ? `<div class="field__hint">Account: ${escapeHtml(entry.accountId)}</div>` : ""}
                  </div>
                `
              )
              .join("")}
          </div>`
    }
  `;

  container.querySelector("#logs-filter-bar")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-cat]");
    if (!btn) return;
    logState.filter = btn.dataset.cat;
    await renderLogsView(container);
  });

  container.querySelector("#logs-export-btn")?.addEventListener("click", () => {
    downloadJson(`fb-ads-bot-logs-${Date.now()}.json`, logs);
    showToast("ส่งออกประวัติเป็น JSON แล้ว", "success");
  });

  container.querySelector("#logs-clear-btn")?.addEventListener("click", async () => {
    await clearLogs();
    showToast("ล้างประวัติแล้ว", "info");
    await renderLogsView(container);
  });
}
