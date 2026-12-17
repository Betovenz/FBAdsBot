/**
 * Control Dashboard View:
 * Live KPIs, Campaign / Ad Set / Ad listing, Status toggle, Budget editor, Duplicate, Drill-down, and Bulk actions.
 */

import { DATE_PRESETS, ODAX_OBJECTIVES } from "../../lib/constants.js";
import { formatCurrency, stripActPrefix, toMinorUnits } from "../../lib/currency.js";
import { getAdsClient } from "../../lib/meta-api.js";
import { aggregateMetrics } from "../../lib/metrics.js";
import { appendLog } from "../../lib/storage.js";
import {
  escapeHtml,
  formatDecimal,
  formatInt,
  formatPercent,
  showModal,
  showToast,
} from "../../lib/ui-utils.js";

const dashState = {
  level: "campaign", // "campaign" | "adset" | "ad"
  datePreset: "today",
  search: "",
  statusFilter: "ALL", // "ALL" | "ACTIVE" | "PAUSED"
  sortBy: "default", // "default" | "cplc_asc" | "cplc_desc" | "spend_desc" | "link_clicks_desc"
  drill: null, // { campaignId?, campaignName?, adsetId?, adsetName? }
  entities: [],
  selectedIds: new Set(),
  loading: false,
  error: "",
};

function getAdsManagerUrl(accountId, level) {
  const act = stripActPrefix(accountId);
  const path = level === "campaign" ? "campaigns" : (level === "adset" ? "adsets" : "ads");
  return `https://adsmanager.facebook.com/adsmanager/manage/${path}?act=${encodeURIComponent(act)}`;
}

function getFilteredEntities() {
  const q = dashState.search.trim().toLowerCase();
  const list = dashState.entities.filter((item) => {
    if (dashState.statusFilter !== "ALL" && item.status !== dashState.statusFilter) {
      return false;
    }
    if (q && !String(item.name || "").toLowerCase().includes(q) && !String(item.id || "").includes(q)) {
      return false;
    }
    return true;
  });

  if (dashState.sortBy === "cplc_asc" || dashState.sortBy === "cplc_desc") {
    const asc = dashState.sortBy === "cplc_asc";
    return [...list].sort((a, b) => {
      const av = a.metrics?.costPerLinkClick;
      const bv = b.metrics?.costPerLinkClick;
      if (av === null || av === undefined) return (bv === null || bv === undefined) ? 0 : 1;
      if (bv === null || bv === undefined) return -1;
      return asc ? av - bv : bv - av;
    });
  }

  if (dashState.sortBy === "spend_desc") {
    return [...list].sort((a, b) => (b.metrics?.spend || 0) - (a.metrics?.spend || 0));
  }

  if (dashState.sortBy === "link_clicks_desc") {
    return [...list].sort((a, b) => (b.metrics?.linkClicks || 0) - (a.metrics?.linkClicks || 0));
  }

  return list;
}

function renderBudgetBadge(item) {
  if (item.dailyBudget !== null && item.dailyBudget !== undefined) {
    return `งบ/วัน: ${formatCurrency(item.dailyBudget, item.currency)}`;
  }
  if (item.lifetimeBudget !== null && item.lifetimeBudget !== undefined) {
    return `งบตลอดอายุ: ${formatCurrency(item.lifetimeBudget, item.currency)}`;
  }
  return item.level === "campaign" ? "ABO (งบระดับชุดโฆษณา)" : (item.level === "adset" ? "ใช้ CBO แคมเปญ" : "—");
}

function canEditBudget(item) {
  return (
    (item.level === "campaign" || item.level === "adset") &&
    ((item.dailyBudget !== null && item.dailyBudget !== undefined) ||
      (item.lifetimeBudget !== null && item.lifetimeBudget !== undefined))
  );
}

export async function renderDashboardView(container, ctx) {
  if (!ctx.accountId) {
    container.innerHTML = `
      <div class="empty-state">
        <p><strong>ยังไม่มีบัญชีโฆษณาที่เชื่อมต่อ</strong></p>
        <p class="card__subtitle">สามารถทดลองใช้งานใน Demo Mode หรือใส่ Meta Access Token ที่หน้าตั้งค่า</p>
        <div class="row" style="justify-content:center;margin-top:12px;">
          <button type="button" class="btn btn--primary" id="dash-go-settings">ไปหน้าตั้งค่า</button>
        </div>
      </div>
    `;
    container.querySelector("#dash-go-settings")?.addEventListener("click", () => ctx.navigate("settings"));
    return;
  }

  // Fetch entities if needed
  await fetchDashboardData(ctx);
  paintDashboard(container, ctx);
}

async function fetchDashboardData(ctx) {
  dashState.loading = true;
  dashState.error = "";
  try {
    const client = getAdsClient(ctx.settings);
    const filter = {};
    if (dashState.drill?.campaignId) filter.campaignId = dashState.drill.campaignId;
    if (dashState.drill?.adsetId) filter.adsetId = dashState.drill.adsetId;
    dashState.entities = await client.listEntitiesWithInsights(
      ctx.accountId,
      dashState.level,
      dashState.datePreset,
      filter
    );
    // Keep only selected IDs still present
    const validIds = new Set(dashState.entities.map((e) => e.id));
    for (const id of [...dashState.selectedIds]) {
      if (!validIds.has(id)) dashState.selectedIds.delete(id);
    }
  } catch (err) {
    dashState.entities = [];
    dashState.error = err.message || "ดึงข้อมูลโฆษณาไม่สำเร็จ";
  } finally {
    dashState.loading = false;
  }
}

function paintDashboard(container, ctx) {
  const currency = ctx.account?.currency || "THB";
  const filtered = getFilteredEntities();
  const kpi = aggregateMetrics(filtered);

  const levelLabels = { campaign: "แคมเปญ", adset: "ชุดโฆษณา", ad: "ชิ้นงาน" };

  container.innerHTML = `
    <div class="card">
      <div class="row row--between">
        <div class="segmented" id="dash-level-tabs">
          <button type="button" class="segmented__btn ${dashState.level === "campaign" ? "is-active" : ""}" data-level="campaign">แคมเปญ</button>
          <button type="button" class="segmented__btn ${dashState.level === "adset" ? "is-active" : ""}" data-level="adset">ชุดโฆษณา</button>
          <button type="button" class="segmented__btn ${dashState.level === "ad" ? "is-active" : ""}" data-level="ad">ชิ้นงาน</button>
        </div>

        <select id="dash-date-preset" class="select" style="width:auto;min-width:128px;">
          ${DATE_PRESETS.map(
            (p) => `<option value="${p.value}" ${p.value === dashState.datePreset ? "selected" : ""}>${escapeHtml(p.label)}</option>`
          ).join("")}
        </select>
      </div>

      <div class="grid-3">
        <input type="search" id="dash-search" class="input" placeholder="ค้นหาชื่อหรือ ID..." value="${escapeHtml(dashState.search)}">
        <select id="dash-status-filter" class="select">
          <option value="ALL" ${dashState.statusFilter === "ALL" ? "selected" : ""}>ทุกสถานะ (${dashState.entities.length})</option>
          <option value="ACTIVE" ${dashState.statusFilter === "ACTIVE" ? "selected" : ""}>ทำงาน (ACTIVE)</option>
          <option value="PAUSED" ${dashState.statusFilter === "PAUSED" ? "selected" : ""}>หยุดพัก (PAUSED)</option>
        </select>
        <select id="dash-sort" class="select" aria-label="เรียงลำดับ">
          <option value="default" ${dashState.sortBy === "default" ? "selected" : ""}>เรียงตามปกติ</option>
          <option value="cplc_asc" ${dashState.sortBy === "cplc_asc" ? "selected" : ""}>ต้นทุนคลิกถูกสุด → แพง</option>
          <option value="cplc_desc" ${dashState.sortBy === "cplc_desc" ? "selected" : ""}>ต้นทุนคลิกแพงสุด → ถูก</option>
          <option value="link_clicks_desc" ${dashState.sortBy === "link_clicks_desc" ? "selected" : ""}>คลิกลิงก์มากสุด</option>
          <option value="spend_desc" ${dashState.sortBy === "spend_desc" ? "selected" : ""}>ใช้จ่ายมากสุด</option>
        </select>
      </div>

      ${
        dashState.drill
          ? `<div class="breadcrumb-bar">
              <span>กำลังดูภายใน: <strong>${escapeHtml(dashState.drill.adsetName || dashState.drill.campaignName || "")}</strong></span>
              <button type="button" class="btn btn--xs btn--ghost" id="dash-clear-drill">แสดงทั้งหมด</button>
            </div>`
          : ""
      }
    </div>

    <!-- KPI Summary -->
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-card__label">ใช้จ่ายรวม (${escapeHtml(DATE_PRESETS.find((d) => d.value === dashState.datePreset)?.label || "")})</div>
        <div class="kpi-card__value">${escapeHtml(formatCurrency(kpi.spend, currency))}</div>
        <div class="kpi-card__sub">Impr ${formatInt(kpi.impressions)} · CTR ${formatPercent(kpi.ctr)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card__label">คลิกลิงก์ (Link Clicks)</div>
        <div class="kpi-card__value">${formatInt(kpi.linkClicks)}</div>
        <div class="kpi-card__sub">ต้นทุน/คลิกลิงก์: ${kpi.costPerLinkClick !== null ? escapeHtml(formatCurrency(kpi.costPerLinkClick, currency)) : "—"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card__label">ข้อความทักแชท</div>
        <div class="kpi-card__value">${formatInt(kpi.messages)}</div>
        <div class="kpi-card__sub">ต้นทุน/ข้อความ: ${kpi.costPerMessage !== null ? escapeHtml(formatCurrency(kpi.costPerMessage, currency)) : "—"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card__label">ยอดซื้อ / ROAS</div>
        <div class="kpi-card__value">${formatInt(kpi.purchases)} <span style="font-size:13px;color:var(--text-secondary);">(${formatDecimal(kpi.roas, 2)}x)</span></div>
        <div class="kpi-card__sub">ยอดขาย: ${escapeHtml(formatCurrency(kpi.revenue, currency))}</div>
      </div>
    </div>

    ${
      dashState.selectedIds.size > 0
        ? `<div class="bulk-bar">
            <span>เลือกแล้ว <strong>${dashState.selectedIds.size}</strong> ${levelLabels[dashState.level]}</span>
            <div class="row">
              <button type="button" class="btn btn--xs btn--success" id="bulk-activate-btn">เปิดทั้งหมด</button>
              <button type="button" class="btn btn--xs btn--danger" id="bulk-pause-btn">ปิดทั้งหมด</button>
              ${
                dashState.level !== "ad"
                  ? `<button type="button" class="btn btn--xs btn--accent" id="bulk-scale-up-btn">งบ +20%</button>
                     <button type="button" class="btn btn--xs btn--ghost" id="bulk-scale-down-btn">งบ -20%</button>`
                  : ""
              }
              <button type="button" class="btn btn--xs btn--ghost" id="bulk-clear-btn">ยกเลิก</button>
            </div>
          </div>`
        : ""
    }

    ${dashState.error ? `<div class="alert alert--danger">${escapeHtml(dashState.error)}</div>` : ""}

    <!-- Entity List -->
    ${
      filtered.length === 0
        ? `<div class="empty-state">
            <p>ไม่พบ${levelLabels[dashState.level]}ที่ตรงกับเงื่อนไข</p>
            <button type="button" class="btn btn--primary btn--sm" id="dash-create-new-btn" style="margin-top:8px;">⚡ สร้างแอดใหม่เลย</button>
          </div>`
        : `<div class="entity-list entity-list--grid" id="dash-entity-list">
            ${filtered.map((item) => renderEntityCard(item)).join("")}
          </div>`
    }
  `;

  bindDashboardEvents(container, ctx);
}

function renderEntityCard(item) {
  const isActive = item.status === "ACTIVE";
  const m = item.metrics || {};
  const objLabel = item.objective ? (ODAX_OBJECTIVES[item.objective]?.shortLabel || item.objective) : "";
  const checked = dashState.selectedIds.has(item.id);

  return `
    <article class="entity-card" data-entity-id="${escapeHtml(item.id)}">
      <div class="entity-card__top">
        <div class="entity-card__title-wrap">
          <input type="checkbox" class="entity-select-cb" data-id="${escapeHtml(item.id)}" ${checked ? "checked" : ""} aria-label="เลือก">
          <div style="min-width:0;flex:1;">
            <div class="entity-card__name">${escapeHtml(item.name)}</div>
            <div class="entity-card__meta">
              <span class="badge ${isActive ? "badge--active" : "badge--paused"}">${isActive ? "ACTIVE" : "PAUSED"}</span>
              ${objLabel ? `<span class="badge badge--info">${escapeHtml(objLabel)}</span>` : ""}
              <span>${escapeHtml(renderBudgetBadge(item))}</span>
            </div>
          </div>
        </div>

        <label class="switch" title="เปิด/ปิดโฆษณา">
          <input type="checkbox" class="entity-status-toggle" data-id="${escapeHtml(item.id)}" ${isActive ? "checked" : ""}>
          <span class="switch__slider"></span>
        </label>
      </div>

      <div class="metrics-strip">
        <div>
          <div class="metric-cell__label">ใช้จ่าย</div>
          <div class="metric-cell__val">${escapeHtml(formatCurrency(m.spend, item.currency))}</div>
        </div>
        <div>
          <div class="metric-cell__label">คลิกลิงก์ / ต้นทุน</div>
          <div class="metric-cell__val">${formatInt(m.linkClicks)} <span style="font-weight:400;color:var(--text-muted)">(${m.costPerLinkClick !== null ? escapeHtml(formatCurrency(m.costPerLinkClick, item.currency)) : "—"})</span></div>
        </div>
        <div>
          <div class="metric-cell__label">ทักแชท / ต้นทุน</div>
          <div class="metric-cell__val">${formatInt(m.messages)} <span style="font-weight:400;color:var(--text-muted)">(${m.costPerMessage !== null ? escapeHtml(formatCurrency(m.costPerMessage, item.currency)) : "—"})</span></div>
        </div>
        ${
          m.purchases > 0
            ? `<div>
                <div class="metric-cell__label">ซื้อ / ROAS</div>
                <div class="metric-cell__val">${formatInt(m.purchases)} <span style="font-weight:400;color:var(--text-muted)">(${formatDecimal(m.roas, 2)}x)</span></div>
              </div>`
            : `<div>
                <div class="metric-cell__label">อิมเพรสชัน / CTR</div>
                <div class="metric-cell__val">${formatInt(m.impressions)} <span style="font-weight:400;color:var(--text-muted)">(${formatPercent(m.ctr)})</span></div>
              </div>`
        }
      </div>

      <div class="entity-card__actions">
        <div class="row">
          ${
            canEditBudget(item)
              ? `<button type="button" class="btn btn--xs btn--ghost" data-act="edit-budget" data-id="${escapeHtml(item.id)}">✏️ ปรับงบ</button>`
              : ""
          }
          <button type="button" class="btn btn--xs btn--ghost" data-act="duplicate" data-id="${escapeHtml(item.id)}">⧉ ทำซ้ำ</button>
          ${
            item.level === "campaign" || item.level === "adset"
              ? `<button type="button" class="btn btn--xs btn--ghost" data-act="drill" data-id="${escapeHtml(item.id)}">↳ ดูข้างใน</button>`
              : ""
          }
        </div>
        <a class="btn btn--xs btn--ghost" href="${escapeHtml(getAdsManagerUrl(item.accountId, item.level))}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">
          เปิด Ads Manager ↗
        </a>
      </div>
    </article>
  `;
}

function bindDashboardEvents(container, ctx) {
  container.querySelector("#dash-level-tabs")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-level]");
    if (!btn) return;
    dashState.level = btn.dataset.level;
    dashState.selectedIds.clear();
    if (dashState.level === "campaign") dashState.drill = null;
    await renderDashboardView(container, ctx);
  });

  container.querySelector("#dash-date-preset")?.addEventListener("change", async (e) => {
    dashState.datePreset = e.target.value;
    await renderDashboardView(container, ctx);
  });

  container.querySelector("#dash-search")?.addEventListener("input", (e) => {
    dashState.search = e.target.value;
    paintDashboard(container, ctx);
    // Keep focus on search input after re-render
    const inp = container.querySelector("#dash-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });

  container.querySelector("#dash-status-filter")?.addEventListener("change", (e) => {
    dashState.statusFilter = e.target.value;
    paintDashboard(container, ctx);
  });

  container.querySelector("#dash-sort")?.addEventListener("change", (e) => {
    dashState.sortBy = e.target.value;
    paintDashboard(container, ctx);
  });

  container.querySelector("#dash-clear-drill")?.addEventListener("click", async () => {
    dashState.drill = null;
    await renderDashboardView(container, ctx);
  });

  container.querySelector("#dash-create-new-btn")?.addEventListener("click", () => {
    ctx.navigate("creator");
  });

  // Bulk select checkboxes
  container.querySelectorAll(".entity-select-cb").forEach((cb) => {
    cb.addEventListener("change", (e) => {
      const id = e.target.dataset.id;
      if (e.target.checked) dashState.selectedIds.add(id);
      else dashState.selectedIds.delete(id);
      paintDashboard(container, ctx);
    });
  });

  // Status toggle switches
  container.querySelectorAll(".entity-status-toggle").forEach((sw) => {
    sw.addEventListener("change", async (e) => {
      const id = e.target.dataset.id;
      const entity = dashState.entities.find((x) => x.id === id);
      if (!entity) return;
      const nextStatus = e.target.checked ? "ACTIVE" : "PAUSED";
      const client = getAdsClient(ctx.settings);
      try {
        await client.updateEntityStatus(id, nextStatus);
        entity.status = nextStatus;
        await appendLog({
          category: "control",
          status: "ok",
          accountId: ctx.accountId,
          title: `เปลี่ยนสถานะ ${entity.level}`,
          detail: `${entity.name} → ${nextStatus}`,
        });
        showToast(`${entity.name} → ${nextStatus}`, "success");
        paintDashboard(container, ctx);
      } catch (err) {
        e.target.checked = !e.target.checked;
        showToast(err.message || "เปลี่ยนสถานะไม่สำเร็จ", "error");
      }
    });
  });

  // Card action buttons
  container.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.act;
      const id = btn.dataset.id;
      const entity = dashState.entities.find((x) => x.id === id);
      if (!entity) return;

      if (act === "drill") {
        if (entity.level === "campaign") {
          dashState.drill = { campaignId: entity.id, campaignName: entity.name };
          dashState.level = "adset";
        } else if (entity.level === "adset") {
          dashState.drill = {
            ...(dashState.drill || {}),
            adsetId: entity.id,
            adsetName: entity.name,
          };
          dashState.level = "ad";
        }
        dashState.selectedIds.clear();
        await renderDashboardView(container, ctx);
      } else if (act === "edit-budget") {
        openBudgetModal(entity, container, ctx);
      } else if (act === "duplicate") {
        openDuplicateModal(entity, container, ctx);
      }
    });
  });

  // Bulk actions
  container.querySelector("#bulk-clear-btn")?.addEventListener("click", () => {
    dashState.selectedIds.clear();
    paintDashboard(container, ctx);
  });

  container.querySelector("#bulk-activate-btn")?.addEventListener("click", () =>
    runBulkStatus("ACTIVE", container, ctx)
  );
  container.querySelector("#bulk-pause-btn")?.addEventListener("click", () =>
    runBulkStatus("PAUSED", container, ctx)
  );
  container.querySelector("#bulk-scale-up-btn")?.addEventListener("click", () =>
    runBulkBudgetScale(1.2, container, ctx)
  );
  container.querySelector("#bulk-scale-down-btn")?.addEventListener("click", () =>
    runBulkBudgetScale(0.8, container, ctx)
  );
}

async function runBulkStatus(targetStatus, container, ctx) {
  const ids = [...dashState.selectedIds];
  if (ids.length === 0) return;
  const client = getAdsClient(ctx.settings);
  let ok = 0;
  for (const id of ids) {
    try {
      await client.updateEntityStatus(id, targetStatus);
      ok++;
    } catch {
      // continue rest
    }
  }
  await appendLog({
    category: "control",
    status: "ok",
    accountId: ctx.accountId,
    title: `สั่งงานกลุ่ม → ${targetStatus}`,
    detail: `สำเร็จ ${ok}/${ids.length} รายการ`,
  });
  showToast(`อัปเดตสถานะสำเร็จ ${ok}/${ids.length} รายการ`, "success");
  dashState.selectedIds.clear();
  await renderDashboardView(container, ctx);
}

async function runBulkBudgetScale(multiplier, container, ctx) {
  const ids = [...dashState.selectedIds];
  const client = getAdsClient(ctx.settings);
  let ok = 0;
  for (const id of ids) {
    const entity = dashState.entities.find((x) => x.id === id);
    if (!entity || !canEditBudget(entity)) continue;
    const isDaily = entity.dailyBudget !== null && entity.dailyBudget !== undefined;
    const field = isDaily ? "daily_budget" : "lifetime_budget";
    const current = isDaily ? entity.dailyBudget : entity.lifetimeBudget;
    const next = Math.max(1, Math.round(current * multiplier));
    try {
      await client.updateEntityBudget(id, field, toMinorUnits(next, entity.currency));
      ok++;
    } catch {
      // continue
    }
  }
  await appendLog({
    category: "control",
    status: "ok",
    accountId: ctx.accountId,
    title: `ปรับงบกลุ่ม (${multiplier > 1 ? "+20%" : "-20%"})`,
    detail: `สำเร็จ ${ok} รายการ`,
  });
  showToast(`ปรับงบสำเร็จ ${ok} รายการ`, "success");
  dashState.selectedIds.clear();
  await renderDashboardView(container, ctx);
}

function openBudgetModal(entity, container, ctx) {
  const isDaily = entity.dailyBudget !== null && entity.dailyBudget !== undefined;
  const field = isDaily ? "daily_budget" : "lifetime_budget";
  const current = isDaily ? entity.dailyBudget : entity.lifetimeBudget;

  showModal({
    title: `ปรับงบประมาณ (${isDaily ? "รายวัน" : "ตลอดอายุ"})`,
    bodyHtml: `
      <p class="card__subtitle">${escapeHtml(entity.name)}</p>
      <div class="field">
        <label class="field__label" for="modal-budget-input">งบใหม่ (${escapeHtml(entity.currency)})</label>
        <input type="number" id="modal-budget-input" class="input" min="1" step="1" value="${escapeHtml(current)}">
      </div>
      <div class="row">
        <button type="button" class="btn btn--xs btn--ghost" data-pct="-20">-20%</button>
        <button type="button" class="btn btn--xs btn--ghost" data-pct="20">+20%</button>
        <button type="button" class="btn btn--xs btn--ghost" data-pct="50">+50%</button>
        <button type="button" class="btn btn--xs btn--ghost" data-pct="100">x2</button>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn--ghost" id="modal-cancel">ยกเลิก</button>
      <button type="button" class="btn btn--primary" id="modal-save-budget">บันทึกงบใหม่</button>
    `,
    onMount: (modal, close) => {
      const inp = modal.querySelector("#modal-budget-input");
      modal.querySelectorAll("[data-pct]").forEach((b) => {
        b.addEventListener("click", () => {
          const pct = Number(b.dataset.pct);
          inp.value = Math.max(1, Math.round(Number(current) * (1 + pct / 100)));
        });
      });
      modal.querySelector("#modal-cancel")?.addEventListener("click", close);
      modal.querySelector("#modal-save-budget")?.addEventListener("click", async () => {
        const nextVal = Number(inp.value);
        if (!(nextVal > 0)) {
          showToast("กรุณากรอกงบประมาณมากกว่า 0", "warn");
          return;
        }
        try {
          const client = getAdsClient(ctx.settings);
          await client.updateEntityBudget(entity.id, field, toMinorUnits(nextVal, entity.currency));
          await appendLog({
            category: "control",
            status: "ok",
            accountId: ctx.accountId,
            title: "ปรับงบประมาณ",
            detail: `${entity.name}: ${formatCurrency(current, entity.currency)} → ${formatCurrency(nextVal, entity.currency)}`,
          });
          showToast("บันทึกงบประมาณใหม่แล้ว", "success");
          close();
          await renderDashboardView(container, ctx);
        } catch (err) {
          showToast(err.message || "ปรับงบไม่สำเร็จ", "error");
        }
      });
    },
  });
}

function openDuplicateModal(entity, container, ctx) {
  showModal({
    title: "ทำซ้ำ (Duplicate)",
    bodyHtml: `
      <p class="card__subtitle">สร้างสำเนาของ: <strong>${escapeHtml(entity.name)}</strong> (สถานะเริ่มต้นจะเป็น PAUSED เพื่อให้ตรวจก่อนยิง)</p>
      <div class="field">
        <label class="field__label" for="modal-dup-copies">จำนวนชุดที่ต้องการทำซ้ำ (1 - 10)</label>
        <input type="number" id="modal-dup-copies" class="input" min="1" max="10" value="4">
      </div>
      <div class="row">
        <button type="button" class="btn btn--xs btn--ghost dup-preset" data-copies="1">+1 ชุด</button>
        <button type="button" class="btn btn--xs btn--accent dup-preset" data-copies="4">+4 (รวมเป็น 5 ชุด)</button>
        <button type="button" class="btn btn--xs btn--ghost dup-preset" data-copies="5">+5 ชุด</button>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn--ghost" id="modal-cancel">ยกเลิก</button>
      <button type="button" class="btn btn--primary" id="modal-run-dup">สร้างสำเนา</button>
    `,
    onMount: (modal, close) => {
      const inp = modal.querySelector("#modal-dup-copies");
      modal.querySelectorAll(".dup-preset").forEach((b) => {
        b.addEventListener("click", () => {
          if (inp) inp.value = b.dataset.copies;
        });
      });
      modal.querySelector("#modal-cancel")?.addEventListener("click", close);
      modal.querySelector("#modal-run-dup")?.addEventListener("click", async () => {
        const copies = Math.max(1, Math.min(10, Number(inp?.value || 1)));
        try {
          const client = getAdsClient(ctx.settings);
          const res = await client.duplicateEntity(entity.level, entity.id, copies, {
            namingMode: "same",
            baseName: entity.name,
          });
          await appendLog({
            category: "create",
            status: "ok",
            accountId: ctx.accountId,
            title: `ทำซ้ำ ${entity.level} (${copies} ชุด)`,
            detail: `${entity.name} → IDs: ${(res.copied_ids || []).join(", ")}`,
          });
          showToast(`ทำซ้ำสำเร็จ ${copies} ชุด`, "success");
          close();
          await renderDashboardView(container, ctx);
        } catch (err) {
          showToast(err.message || "ทำซ้ำไม่สำเร็จ", "error");
        }
      });
    },
  });
}
