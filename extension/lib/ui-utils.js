/**
 * Shared UI helpers: XSS escaping, formatting, debounce, toast notifications, and modals.
 * Strictly MV3 CSP compliant (no inline event handlers).
 */

export function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatInt(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return "0";
  return Math.round(n).toLocaleString("en-US");
}

export function formatDecimal(num, digits = 2) {
  const n = Number(num);
  if (num === null || num === undefined || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatPercent(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return "0.00%";
  return `${n.toFixed(2)}%`;
}

export function formatDateTime(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("th-TH", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function debounce(fn, ms = 300) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

export function showToast(message, type = "info", durationMs = 3400) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast toast--${type}`;
  el.textContent = String(message || "");
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add("is-visible"));
  setTimeout(() => {
    el.classList.remove("is-visible");
    setTimeout(() => el.remove(), 220);
  }, durationMs);
}

export function showModal({ title = "", bodyHtml = "", footerHtml = "", wide = false, onMount = null }) {
  const backdrop = document.getElementById("modal-backdrop");
  if (!backdrop) return () => {};

  backdrop.innerHTML = `
    <div class="modal ${wide ? "modal--wide" : ""}" role="dialog" aria-modal="true">
      <div class="modal__header">
        <h3 class="modal__title">${escapeHtml(title)}</h3>
        <button type="button" class="icon-btn" id="modal-close-btn" aria-label="ปิด">✕</button>
      </div>
      <div class="modal__body" id="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal__footer" id="modal-footer">${footerHtml}</div>` : ""}
    </div>
  `;
  backdrop.classList.remove("hidden");

  const close = () => {
    backdrop.classList.add("hidden");
    backdrop.innerHTML = "";
  };

  backdrop.querySelector("#modal-close-btn")?.addEventListener("click", close);
  backdrop.addEventListener(
    "click",
    (e) => {
      if (e.target === backdrop) close();
    },
    { once: true }
  );

  if (typeof onMount === "function") {
    onMount(backdrop.querySelector(".modal"), close);
  }
  return close;
}

export function downloadJson(filename, data) {
  downloadText(filename, JSON.stringify(data, null, 2), "application/json");
}

export function downloadText(filename, text, mimeType = "text/plain;charset=utf-8") {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text, label = "") {
  const val = String(text ?? "");
  if (!val) return false;
  try {
    await navigator.clipboard.writeText(val);
    showToast(label ? `คัดลอก ${label}: ${val}` : `คัดลอกแล้ว: ${val}`, "success", 2200);
    return true;
  } catch {
    showToast("ไม่สามารถคัดลอกลงคลิปบอร์ดได้", "error");
    return false;
  }
}

/**
 * Render the Estimated Audience Size + AI Targeting rationale box.
 * Shared between Quick Creator and Full Creator views.
 */
export function renderReachEstimateBox({
  estimate = null,
  evaluation = null,
  criteria = { minReach: 15_000_000, maxReach: 25_000_000 },
  aiResult = null,
  stale = false,
  idPrefix = "qc",
} = {}) {
  const minR = Number(criteria?.minReach || 15_000_000);
  const maxR = Number(criteria?.maxReach || 25_000_000);
  const scaleMax = Math.max(maxR * 1.6, Number(estimate?.upperBound || 0) * 1.15, 45_000_000);
  const zoneLeft = Math.max(0, Math.min(100, (minR / scaleMax) * 100));
  const zoneWidth = Math.max(4, Math.min(100 - zoneLeft, ((maxR - minR) / scaleMax) * 100));

  let badgeClass = "badge--paused";
  let badgeText = "ยังไม่เช็กขนาดกลุ่ม";
  if (stale && estimate) {
    badgeClass = "badge--warn";
    badgeText = "มีการแก้ไข — กดเช็กขนาดกลุ่มอีกครั้ง";
  } else if (evaluation?.status === "pass") {
    badgeClass = "badge--pass";
    badgeText = "✅ ผ่านเกณฑ์";
  } else if (evaluation?.status === "too_narrow" || evaluation?.status === "too_broad") {
    badgeClass = "badge--warn";
    badgeText = `⚠️ ${evaluation.label}`;
  } else if (evaluation?.status === "unknown") {
    badgeClass = "badge--paused";
    badgeText = evaluation.label || "ไม่สามารถประเมินได้";
  }

  const rangeText =
    estimate && Number(estimate.upperBound) > 0
      ? `${formatInt(estimate.lowerBound)} - ${formatInt(estimate.upperBound)}`
      : "—";

  const mid = evaluation?.midpoint || estimate?.midpoint || 0;
  const markerLeft = mid > 0 ? Math.max(2, Math.min(98, (mid / scaleMax) * 100)) : 0;
  const markerCls =
    evaluation?.status === "pass"
      ? "reach-bar__marker--pass"
      : evaluation?.status === "too_narrow" || evaluation?.status === "too_broad"
        ? "reach-bar__marker--warn"
        : "";

  const aiBadge = aiResult?.ai
    ? `<span class="badge badge--info">${escapeHtml(
        aiResult.ai.fallbackUsed
          ? "กฎวิเคราะห์ในเครื่อง (Offline)"
          : `${aiResult.ai.source} · ${aiResult.ai.model}`
      )}</span>`
    : "";

  const stepsHtml =
    Array.isArray(aiResult?.steps) && aiResult.steps.length > 0
      ? `<details class="ai-steps">
          <summary style="cursor:pointer;">ขั้นตอนการปรับจูนอัตโนมัติ (${aiResult.steps.length} รอบ)</summary>
          <ul>
            ${aiResult.steps
              .map(
                (s) =>
                  `<li>รอบ ${s.iteration}: ${s.interestCount} ความสนใจ · อายุ ${s.ageMin}-${s.ageMax} → ${
                    s.upperBound ? `${formatInt(s.lowerBound)} - ${formatInt(s.upperBound)}` : "—"
                  }${s.note ? ` (${escapeHtml(s.note)})` : ""}</li>`
              )
              .join("")}
          </ul>
        </details>`
      : "";

  return `
    <div class="reach-card" id="${escapeHtml(idPrefix)}-reach-card">
      <div class="reach-card__head">
        <span class="reach-card__title">ขนาดกลุ่มเป้าหมายโดยประมาณ (เกณฑ์ ${Math.round(minR / 1_000_000)}M–${Math.round(maxR / 1_000_000)}M)</span>
        <span class="badge ${badgeClass}">${escapeHtml(badgeText)}</span>
      </div>
      <div class="reach-card__value">${escapeHtml(rangeText)}</div>
      <div class="reach-bar" title="แถบสีเขียวคือช่วงเกณฑ์เป้าหมาย">
        <div class="reach-bar__zone" style="left:${zoneLeft.toFixed(1)}%;width:${zoneWidth.toFixed(1)}%;"></div>
        ${mid > 0 ? `<div class="reach-bar__marker ${markerCls}" style="left:${markerLeft.toFixed(1)}%;"></div>` : ""}
      </div>
      ${
        aiResult?.ai?.rationale
          ? `<div class="ai-rationale">
              <div class="row row--between" style="margin-bottom:3px;">
                <strong>เหตุผลจาก AI</strong>
                ${aiBadge}
              </div>
              <div>${escapeHtml(aiResult.ai.rationale)}</div>
            </div>`
          : ""
      }
      ${stepsHtml}
    </div>
  `;
}
