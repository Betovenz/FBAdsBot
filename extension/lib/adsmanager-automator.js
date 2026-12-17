/**
 * Pure helpers + Chrome Scripting DOM Automator for Meta Ads Manager.
 * Runs the user's exact 6-step Draft-only workflow on an open adsmanager.facebook.com tab
 * without needing a Meta API Token.
 */

/** Format YYYY-MM-DD (from <input type="date">) into DD-MM-YYYY. */
export function formatDateToDDMMYYYY(isoDate = "") {
  const clean = String(isoDate || "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

/** Build Campaign / Ad Set / Ad name in `<shortName>/<Code>/<DD-MM-YYYY>` format. */
export function buildCampaignTitle(shortName, code = "", dateIso = "") {
  const name = String(shortName || "").trim() || "สินค้าแนะนำ";
  const cleanCode = String(code || "").trim();
  const dateStr = formatDateToDDMMYYYY(dateIso);
  return [name, cleanCode, dateStr].filter(Boolean).join("/");
}

/** Parse Ads Manager audience estimate text like "23,900,000 - 28,200,000" or "18.7M - 21.9M". */
export function parseEstimatedAudienceText(text = "") {
  const s = String(text || "");
  const fullRange = /(\d{1,3}(?:,\d{3})+)\s*[-–]\s*(\d{1,3}(?:,\d{3})+)/.exec(s);
  if (fullRange) {
    const lower = Number(fullRange[1].replaceAll(",", ""));
    const upper = Number(fullRange[2].replaceAll(",", ""));
    if (lower > 0 && upper >= lower) {
      return { lower, upper, midpoint: Math.round((lower + upper) / 2) };
    }
  }
  const millionRange = /(\d+(?:\.\d+)?)\s*(?:M|ล้าน)\s*[-–]\s*(\d+(?:\.\d+)?)\s*(?:M|ล้าน)/i.exec(s);
  if (millionRange) {
    const lower = Math.round(Number(millionRange[1]) * 1_000_000);
    const upper = Math.round(Number(millionRange[2]) * 1_000_000);
    if (lower > 0 && upper >= lower) {
      return { lower, upper, midpoint: Math.round((lower + upper) / 2) };
    }
  }
  return null;
}

/** Build a normalized automation job spec from Shopee product + AI 5+5 result. */
export function buildProductJobSpec({ product, ai, code, dateIso, criteria = {} }) {
  const shortName = String(ai?.shortName || product?.title || "สินค้าแนะนำ").trim();
  const campaignName = buildCampaignTitle(shortName, code, dateIso);
  return {
    id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    selected: true,
    status: "pending", // "pending" | "running" | "done" | "error"
    statusNote: "พร้อมรัน",
    inputUrl: product.input_url,
    canonicalUrl: product.canonical_url || product.input_url,
    image: product.image || "",
    fullTitle: product.title || shortName,
    shortName,
    campaignName,
    ageMin: Number(ai?.ageMin ?? 22),
    ageMax: Number(ai?.ageMax ?? 50),
    gender: 0, // Always All genders
    useLuxuryGoods: Boolean(ai?.useLuxuryGoods),
    primaryKeywords: Array.isArray(ai?.primaryKeywords) ? ai.primaryKeywords.slice(0, 5) : [],
    backupKeywords: Array.isArray(ai?.backupKeywords) ? ai.backupKeywords.slice(0, 5) : [],
    rationale: String(ai?.rationale || "").trim(),
    aiSource: ai?.fallbackUsed ? "กฎสำรองในเครื่อง" : `${ai?.source || "ai"} · ${ai?.model || ""}`,
    minReach: Number(criteria?.minReach || 15_000_000),
    maxBudget: Number(criteria?.maxBudget || 50),
    audienceEstimate: null,
  };
}

/** Build a UTF-8 BOM CSV with columns: ชื่อสินค้าเดิม, ลิงค์, ชื่อไฟล์+โค้ด+วันที่ */
export function buildJobsCsv(jobs = []) {
  const esc = (val) => `"${String(val ?? "").replaceAll('"', '""')}"`;
  const rows = [
    ["ชื่อสินค้าเดิม", "ลิงค์", "ชื่อไฟล์+โค้ด+วันที่"].map(esc).join(","),
    ...(Array.isArray(jobs) ? jobs : []).map((j) =>
      [j.fullTitle || j.shortName || "", j.inputUrl || "", j.campaignName || ""].map(esc).join(",")
    ),
  ];
  return `\uFEFF${rows.join("\r\n")}`;
}

/** Find an open Ads Manager tab in Chrome. */
export async function findAdsManagerTab() {
  if (typeof chrome === "undefined" || !chrome?.tabs?.query) return null;
  const tabs = await chrome.tabs.query({
    url: ["https://adsmanager.facebook.com/*", "https://business.facebook.com/*"],
  });
  if (!tabs || tabs.length === 0) return null;
  return (
    tabs.find((t) => t.active && String(t.url || "").includes("adsmanager.facebook.com")) ||
    tabs.find((t) => String(t.url || "").includes("adsmanager.facebook.com/adsmanager")) ||
    tabs[0]
  );
}

/**
 * Execute the 6-step Ads Manager workflow inside the target tab via chrome.scripting.executeScript.
 * Keeps campaign as Draft (PAUSED) and returns to Campaigns list when done.
 */
export async function runAdsManagerJobOnTab(tabId, jobSpec, { onProgress = () => {}, shouldStop = () => false } = {}) {
  if (typeof chrome === "undefined" || !chrome?.scripting?.executeScript) {
    throw new Error("ฟีเจอร์นี้ต้องรันใน Chrome Extension เท่านั้น");
  }

  const execInTab = async (fn, args = []) => {
    if (shouldStop()) throw new Error("หยุดทำงานตามคำสั่งผู้ใช้");
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: fn,
      args,
    });
    const out = results?.[0]?.result;
    if (out && out.__error) {
      throw new Error(out.__error);
    }
    return out;
  };

  onProgress("1/6 กำลังติ๊กแคมเปญบนสุดและกดสร้างซ้ำ (ไม่เอาคำแนะนำ)...");
  await execInTab(domStepDuplicateTopCampaign, []);

  onProgress("2/6 กำลังตั้งชื่อแคมเปญ...");
  await execInTab(domStepRenameCampaign, [jobSpec.campaignName, jobSpec.maxBudget || 50]);

  onProgress("3/6 กำลังตั้งชื่อชุดโฆษณา, ลบเป้าหมายเดิม, ใส่ชั้น 1 (5 คำ) + ชั้น 2...");
  const adSetRes = await execInTab(domStepConfigureAdSet, [
    {
      campaignName: jobSpec.campaignName,
      ageMin: jobSpec.ageMin,
      ageMax: jobSpec.ageMax,
      primaryKeywords: jobSpec.primaryKeywords,
      backupKeywords: jobSpec.backupKeywords,
      useLuxuryGoods: jobSpec.useLuxuryGoods,
      minReach: jobSpec.minReach || 15_000_000,
    },
  ]);

  onProgress("4/6 กำลังเปลี่ยนชื่อโฆษณา + ค้นหาโพสต์จากลิงก์ (รอโพสต์โหลด)...");
  await execInTab(domStepConfigureAd, [
    {
      campaignName: jobSpec.campaignName,
      inputUrl: jobSpec.inputUrl,
    },
  ]);

  onProgress("5/6 กำลังบันทึกฉบับร่างและกลับหน้าแคมเปญ...");
  await execInTab(domStepSaveDraftAndReturn, []);

  onProgress("6/6 เสร็จสิ้นแคมเปญนี้ (เป็นฉบับร่างเรียบร้อย)");
  return adSetRes || {};
}

// ============================================================================
// In-Page DOM Step Functions (serialized into adsmanager.facebook.com)
// ============================================================================

async function domStepDuplicateTopCampaign() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeoutMs = 15000, intervalMs = 250) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const val = fn();
      if (val) return val;
      await sleep(intervalMs);
    }
    return null;
  };

  try {
    // 1. Find leftmost selection checkboxes sorted top-to-bottom.
    // Index 0 is the "Select All" header checkbox next to "ปิด / เปิด" — NEVER select it for duplicating.
    const leftCheckboxes = [...document.querySelectorAll('input[type="checkbox"]')]
      .map((cb) => ({ cb, r: cb.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0 && r.left < 120 && r.top > 160)
      .sort((a, b) => a.r.top - b.r.top)
      .map(({ cb }) => cb);

    if (leftCheckboxes.length < 2) {
      return { __error: "ไม่พบแถวแคมเปญในหน้า Ads Manager (กรุณาเปิดแท็บแคมเปญ)" };
    }

    const selectAllCb = leftCheckboxes[0];
    if (selectAllCb.checked) {
      selectAllCb.click();
      await sleep(400);
    }

    // Also uncheck any extra rows that might already be selected so only row #1 is duplicated
    for (let i = 2; i < leftCheckboxes.length; i++) {
      if (leftCheckboxes[i].checked) {
        leftCheckboxes[i].click();
        await sleep(150);
      }
    }

    const firstRowCb = leftCheckboxes[1];
    if (!firstRowCb.checked) {
      firstRowCb.click();
      await sleep(500);
    }

    // 2. Click toolbar Duplicate icon button ("สร้างซ้ำ" / "Duplicate")
    const dupBtn = await waitFor(() => {
      const btns = [...document.querySelectorAll('button, [role="button"]')];
      return btns.find((b) => {
        const label = `${b.getAttribute("aria-label") || ""} ${b.textContent || ""}`.trim();
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.top > 80 && r.top < 260 && /สร้างซ้ำ|Duplicate/i.test(label);
      });
    }, 8000);
    if (!dupBtn) {
      return { __error: "ไม่พบปุ่มสร้างซ้ำบนแถบเครื่องมือ" };
    }
    dupBtn.click();

    // 3. Wait for the visible Duplicate modal ("สร้างแคมเปญของคุณซ้ำ" / "เลือกคำแนะนำทั้งหมด")
    const getVisibleDupDialog = () => {
      const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter((d) => {
        const r = d.getBoundingClientRect();
        return r.width > 200 && r.height > 150;
      });
      return (
        dialogs.find((d) => /สร้างแคมเปญของคุณซ้ำ|เลือกคำแนะนำทั้งหมด|Duplicate/i.test(d.innerText || "")) ||
        dialogs[dialogs.length - 1] ||
        null
      );
    };

    const dialog = await waitFor(getVisibleDupDialog, 10000);
    if (!dialog) {
      return { __error: "หน้าต่างสร้างซ้ำไม่เปิดขึ้น" };
    }
    await sleep(600);

    // Uncheck "เลือกคำแนะนำทั้งหมด" and any individual recommendation checkboxes (supports both input and role="checkbox")
    const isCheckedBox = (el) =>
      el.tagName === "INPUT" ? Boolean(el.checked) : el.getAttribute("aria-checked") === "true";

    const selectAllLabel = [...dialog.querySelectorAll("label, span, div")].find((el) =>
      /^เลือกคำแนะนำทั้งหมด$|^Select all recommendations$/i.test((el.textContent || "").trim())
    );
    if (selectAllLabel) {
      const nearBox =
        selectAllLabel.closest("label")?.querySelector('input[type="checkbox"], [role="checkbox"]') ||
        selectAllLabel.parentElement?.querySelector('input[type="checkbox"], [role="checkbox"]');
      if (!nearBox || isCheckedBox(nearBox)) {
        (nearBox || selectAllLabel).click();
        await sleep(350);
      }
    }

    for (let pass = 0; pass < 3; pass++) {
      const boxes = [...dialog.querySelectorAll('input[type="checkbox"], [role="checkbox"]')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && isCheckedBox(el);
      });
      if (boxes.length === 0) break;
      for (const box of boxes) {
        box.click();
        await sleep(200);
      }
      await sleep(250);
    }

    // Find the visible footer "ดำเนินการต่อ" / "สร้างซ้ำ" / "Continue" / "Duplicate" button inside the dialog
    const findModalConfirmBtn = (dlg, pattern) => {
      if (!dlg) return null;
      const btns = [...dlg.querySelectorAll('button, [role="button"]')].filter((b) => {
        const r = b.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        const txt = (b.innerText || b.textContent || "").replace(/\s+/g, " ").trim();
        return pattern.test(txt);
      });
      return btns[btns.length - 1] || null;
    };

    const confirmBtn = await waitFor(
      () => findModalConfirmBtn(getVisibleDupDialog(), /^(ดำเนินการต่อ|สร้างซ้ำ|Continue|Duplicate)$/i),
      5000
    );
    if (!confirmBtn) {
      return { __error: "ไม่พบปุ่มยืนยันสร้างซ้ำในหน้าต่าง" };
    }
    const firstBtnText = (confirmBtn.innerText || confirmBtn.textContent || "").trim();
    confirmBtn.click();

    // If page 1 was "ดำเนินการต่อ" ("Continue"), Meta opens page 2 ("จำนวนที่จะสร้างซ้ำ" + "สร้างซ้ำ")
    if (/^(ดำเนินการต่อ|Continue)$/i.test(firstBtnText)) {
      await sleep(700);
      const step2Btn = await waitFor(
        () => findModalConfirmBtn(getVisibleDupDialog(), /^(สร้างซ้ำ|Duplicate)$/i),
        6000
      );
      if (step2Btn) {
        step2Btn.click();
      }
    }

    // 4. Wait for editor dialog/panel to load
    const editorReady = await waitFor(
      () =>
        document.querySelector('input[placeholder*="ชื่อแคมเปญ"], input[aria-label*="ชื่อแคมเปญ"]') ||
        [...document.querySelectorAll("input[type='text']")].find((i) => i.getBoundingClientRect().width > 180 && i.value.includes("/")),
      20000
    );
    if (!editorReady) {
      return { __error: "หน้าแก้ไขแคมเปญโหลดไม่ทันหลังสร้างซ้ำ" };
    }
    await sleep(600);
    return { ok: true };
  } catch (err) {
    return { __error: err?.message || "สร้างซ้ำแคมเปญไม่สำเร็จ" };
  }
}

async function domStepRenameCampaign(campaignName, maxBudget) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const setReactInput = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    el.focus();
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  try {
    const nameInput =
      document.querySelector('input[placeholder*="ชื่อแคมเปญ"], input[aria-label*="ชื่อแคมเปญ"]') ||
      [...document.querySelectorAll('input[type="text"]')].find((i) => {
        const r = i.getBoundingClientRect();
        return r.width > 180 && r.height > 20 && r.top > 80 && r.top < 420;
      });
    if (!nameInput) {
      return { __error: "ไม่พบช่องกรอกชื่อแคมเปญ" };
    }
    setReactInput(nameInput, campaignName);
    await sleep(400);

    // Check CBO budget cap if visible
    const budgetInp = [...document.querySelectorAll("input")].find((i) => {
      const aria = `${i.getAttribute("aria-label") || ""} ${i.placeholder || ""}`;
      return /งบประมาณ|budget/i.test(aria) && /^\d/.test(String(i.value || ""));
    });
    if (budgetInp) {
      const val = Number(String(budgetInp.value).replace(/,/g, ""));
      if (Number.isFinite(val) && val > maxBudget) {
        setReactInput(budgetInp, String(maxBudget));
        await sleep(300);
      }
    }
    return { ok: true };
  } catch (err) {
    return { __error: err?.message || "เปลี่ยนชื่อแคมเปญไม่สำเร็จ" };
  }
}

async function domStepConfigureAdSet(cfg) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeoutMs = 8000, intervalMs = 250) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const val = fn();
      if (val) return val;
      await sleep(intervalMs);
    }
    return null;
  };
  const setReactInput = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    el.focus();
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  try {
    // 1. Switch to Ad Set node in left navigation tree
    const treeItems = [...document.querySelectorAll('[role="treeitem"], [role="button"], a, div')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.left < 360 && r.width > 60 && r.height > 20 && r.top > 60;
    });
    const adSetNode =
      treeItems.find((el) => /ชุดโฆษณา|Ad set/i.test(el.getAttribute("aria-label") || "")) ||
      treeItems.find((el) => el.querySelector('[aria-label*="ชุดโฆษณา"], [aria-label*="Ad Set"]'));
    if (adSetNode) {
      adSetNode.click();
      await sleep(900);
    }

    // 2. Rename Ad Set
    const adSetNameInp = await waitFor(
      () =>
        document.querySelector('input[placeholder*="ชื่อชุดโฆษณา"], input[aria-label*="ชื่อชุดโฆษณา"]') ||
        [...document.querySelectorAll('input[type="text"]')].find((i) => {
          const r = i.getBoundingClientRect();
          return r.width > 180 && r.top > 80 && r.top < 420;
        }),
      8000
    );
    if (adSetNameInp) {
      setReactInput(adSetNameInp, cfg.campaignName);
      await sleep(400);
    }

    // 2.5 Set Age min & max if comboboxes are visible under "อายุ"
    const ageSection = [...document.querySelectorAll("span, div, h4")].find((el) =>
      /^อายุ$|^Age$/i.test((el.textContent || "").trim())
    );
    if (ageSection) {
      const container = ageSection.closest("div")?.parentElement?.parentElement || ageSection.parentElement;
      const combos = [...(container?.querySelectorAll('[role="combobox"], select') || [])].filter(
        (c) => c.getBoundingClientRect().width > 0
      );
      const pickAgeCombo = async (combo, targetVal) => {
        if (!combo) return;
        const cur = Number(String(combo.textContent || combo.value || "").replace(/\D/g, ""));
        if (cur === Number(targetVal)) return;
        combo.click();
        await sleep(300);
        const opt = await waitFor(
          () =>
            [...document.querySelectorAll('[role="option"], option')].find(
              (o) => (o.textContent || "").trim() === String(targetVal)
            ),
          2500
        );
        if (opt) {
          opt.click();
          await sleep(250);
        }
      };
      if (combos.length >= 2) {
        await pickAgeCombo(combos[0], cfg.ageMin);
        await pickAgeCombo(combos[1], cfg.ageMax);
      }
    }

    // 3. Scroll down to Detailed Targeting & click Edit
    const detailedHeader = [...document.querySelectorAll("span, div, h3, h4")].find((el) =>
      /การกำหนดเป้าหมายแบบละเอียด|Detailed targeting/i.test((el.textContent || "").trim())
    );
    if (detailedHeader) {
      detailedHeader.scrollIntoView({ block: "center" });
      await sleep(500);
    }

    // Click edit pencil near Detailed Targeting
    const editTargetingBtn = [...document.querySelectorAll('button, [role="button"]')].find((b) => {
      const aria = `${b.getAttribute("aria-label") || ""} ${b.textContent || ""}`;
      return /แก้ไข.*กำหนดเป้าหมายแบบละเอียด|Edit.*Detailed targeting/i.test(aria);
    });
    if (editTargetingBtn) {
      editTargetingBtn.click();
      await sleep(600);
    }

    // 4. Clear ALL existing Detailed Targeting chips
    for (let guard = 0; guard < 30; guard++) {
      const removeBtns = [...document.querySelectorAll('button[aria-label*="ลบ"], button[aria-label*="Remove"]')].filter(
        (b) => {
          const r = b.getBoundingClientRect();
          const containerText = b.closest("div")?.parentElement?.textContent || "";
          return r.width > 0 && /ความสนใจ|พฤติกรรม|Interests|Behaviors|ผู้ที่ตรงกับ/i.test(containerText);
        }
      );
      if (removeBtns.length === 0) break;
      removeBtns[0].click();
      await sleep(220);
    }

    const addInterestTerm = async (searchInput, term) => {
      if (!searchInput || !term) return false;
      setReactInput(searchInput, "");
      await sleep(150);
      setReactInput(searchInput, term);
      const option = await waitFor(() => {
        const opts = [...document.querySelectorAll('[role="option"], [role="menuitem"], li')].filter((o) => {
          const r = o.getBoundingClientRect();
          return r.width > 0 && r.height > 15;
        });
        return opts[0] || null;
      }, 2800);
      if (!option) return false;
      option.click();
      await sleep(350);
      return true;
    };

    const findTargetingInput = () =>
      [...document.querySelectorAll('input[type="text"], input[type="search"]')].find((i) => {
        const ph = `${i.placeholder || ""} ${i.getAttribute("aria-label") || ""}`;
        return /เพิ่มข้อมูลประชากร|ความสนใจ|พฤติกรรม|Add demographics|interests|behaviors/i.test(ph);
      });

    // 5. Layer 1: Try primary 5 + backup 5 until 5 added
    const allPool = [...(cfg.primaryKeywords || []), ...(cfg.backupKeywords || [])];
    const addedTerms = [];
    let poolIndex = 0;
    while (addedTerms.length < 5 && poolIndex < allPool.length) {
      const kw = allPool[poolIndex++];
      const inp = findTargetingInput();
      if (!inp) break;
      let ok = await addInterestTerm(inp, kw.th);
      if (!ok && kw.en && kw.en !== kw.th) {
        ok = await addInterestTerm(inp, kw.en);
      }
      if (ok) addedTerms.push(kw.th || kw.en);
    }

    // 6. Layer 2: Click Narrow ("จำกัดกลุ่มเป้าหมายให้แคบลง" / "Define further")
    const narrowBtn = [...document.querySelectorAll('button, [role="button"], a')].find((b) =>
      /จำกัดกลุ่มเป้าหมายให้แคบลง|Define further/i.test((b.textContent || "").trim())
    );
    if (narrowBtn) {
      narrowBtn.click();
      await sleep(450);
      const allInputs = [...document.querySelectorAll('input[type="text"], input[type="search"]')].filter((i) => {
        const ph = `${i.placeholder || ""} ${i.getAttribute("aria-label") || ""}`;
        return /เพิ่มข้อมูลประชากร|ความสนใจ|พฤติกรรม|Add demographics|interests|behaviors/i.test(ph);
      });
      const layer2Inp = allInputs[allInputs.length - 1];
      if (layer2Inp) {
        await addInterestTerm(layer2Inp, "Online shopping");
        await addInterestTerm(layer2Inp, "นักช้อปที่มีส่วนร่วม");
        if (cfg.useLuxuryGoods) {
          await addInterestTerm(layer2Inp, "Luxury goods");
        }
      }
    }

    // 7. Check Estimated Audience Size > 15,000,000; if lower, add remaining backup keywords to Layer 1
    const readReachMidpoint = () => {
      const bodyTxt = document.body.innerText || "";
      const idx = bodyTxt.search(/ขนาดกลุ่มเป้าหมายโดยประมาณ|Estimated audience size/i);
      if (idx < 0) return null;
      const slice = bodyTxt.slice(idx, idx + 180);
      const m = /(\d{1,3}(?:,\d{3})+)\s*[-–]\s*(\d{1,3}(?:,\d{3})+)/.exec(slice);
      if (!m) return null;
      const lo = Number(m[1].replaceAll(",", ""));
      const hi = Number(m[2].replaceAll(",", ""));
      return { lo, hi, mid: Math.round((lo + hi) / 2), text: `${m[1]} - ${m[2]}` };
    };

    let reach = readReachMidpoint();
    while (reach && reach.mid < (cfg.minReach || 15_000_000) && poolIndex < allPool.length) {
      const kw = allPool[poolIndex++];
      const layer1Inp = findTargetingInput();
      if (!layer1Inp) break;
      let ok = await addInterestTerm(layer1Inp, kw.th);
      if (!ok && kw.en && kw.en !== kw.th) {
        ok = await addInterestTerm(layer1Inp, kw.en);
      }
      if (ok) {
        addedTerms.push(kw.th || kw.en);
        await sleep(600);
        reach = readReachMidpoint();
      }
    }

    return {
      ok: true,
      addedCount: addedTerms.length,
      audienceText: reach?.text || "",
      audienceMid: reach?.mid || null,
    };
  } catch (err) {
    return { __error: err?.message || "ตั้งค่าชุดโฆษณาไม่สำเร็จ" };
  }
}

async function domStepConfigureAd(cfg) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeoutMs = 10000, intervalMs = 300) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const val = fn();
      if (val) return val;
      await sleep(intervalMs);
    }
    return null;
  };
  const setReactInput = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    el.focus();
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  try {
    // 1. Switch to Ad node in left navigation tree
    const treeItems = [...document.querySelectorAll('[role="treeitem"], [role="button"], a, div')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.left < 360 && r.width > 60 && r.height > 20 && r.top > 60;
    });
    const adNode =
      treeItems.find((el) => /^(?:โฆษณา|Ad)\b/i.test((el.getAttribute("aria-label") || "").trim())) ||
      treeItems[treeItems.length - 1];
    if (adNode) {
      adNode.click();
      await sleep(900);
    }

    // 2. Rename Ad
    const adNameInp = await waitFor(
      () =>
        document.querySelector('input[placeholder*="ชื่อโฆษณา"], input[aria-label*="ชื่อโฆษณา"]') ||
        [...document.querySelectorAll('input[type="text"]')].find((i) => {
          const r = i.getBoundingClientRect();
          return r.width > 180 && r.top > 80 && r.top < 420;
        }),
      8000
    );
    if (adNameInp) {
      setReactInput(adNameInp, cfg.campaignName);
      await sleep(400);
    }

    // 3. Click เปลี่ยนโพสต์ (Change Post)
    const changePostBtn = await waitFor(
      () =>
        [...document.querySelectorAll('button, [role="button"]')].find((b) =>
          /เปลี่ยนโพสต์|Change post/i.test((b.textContent || "").trim())
        ),
      8000
    );
    if (!changePostBtn) {
      return { __error: "ไม่พบปุ่มเปลี่ยนโพสต์ในหน้าโฆษณา" };
    }
    changePostBtn.scrollIntoView({ block: "center" });
    await sleep(300);
    changePostBtn.click();

    const postDialog = await waitFor(() => document.querySelector('[role="dialog"]'), 10000);
    if (!postDialog) {
      return { __error: "หน้าต่างเลือกโพสต์ไม่เปิดขึ้น" };
    }

    const searchBox = await waitFor(
      () =>
        postDialog.querySelector('input[type="search"], input[type="text"], input[placeholder*="ค้นหา"]'),
      6000
    );
    if (!searchBox) {
      return { __error: "ไม่พบช่องค้นหาโพสต์" };
    }
    setReactInput(searchBox, cfg.inputUrl);

    // Wait patiently up to 30 seconds for slow post search
    const postRow = await waitFor(() => {
      const rows = [...postDialog.querySelectorAll('[role="row"], tr, [role="radio"]')].filter((r) => {
        const txt = r.textContent || "";
        return /\d{10,}/.test(txt) && r.getBoundingClientRect().height > 24;
      });
      return rows[0] || null;
    }, 30000, 500);

    if (!postRow) {
      const cancelPostBtn = [...postDialog.querySelectorAll('button, [role="button"]')].find((b) =>
        /^(ยกเลิก|Cancel|ปิด|Close)$/i.test((b.innerText || b.textContent || "").trim())
      );
      if (cancelPostBtn) cancelPostBtn.click();
      return { __error: `ไม่พบโพสต์ที่มีลิงก์ ${cfg.inputUrl} ภายใน 30 วินาที` };
    }
    postRow.click();
    await sleep(500);

    const continueBtn = [...postDialog.querySelectorAll('button, [role="button"]')].find((b) =>
      /ดำเนินการต่อ|Continue/i.test((b.textContent || "").trim())
    );
    if (!continueBtn) {
      return { __error: "ไม่พบปุ่มดำเนินการต่อในหน้าต่างเลือกโพสต์" };
    }
    continueBtn.click();
    await sleep(1200);

    // 4. Scroll to Call To Action -> click เปลี่ยน (Change)
    const ctaSection = [...document.querySelectorAll("span, div, h3, h4")].find((el) =>
      /การกระตุ้นให้ดำเนินการ|Call to action/i.test((el.textContent || "").trim())
    );
    if (ctaSection) {
      ctaSection.scrollIntoView({ block: "center" });
      await sleep(400);
    }

    const changeCtaBtn = [...document.querySelectorAll('button, [role="button"]')].find((b) => {
      const r = b.getBoundingClientRect();
      const near = b.closest("div")?.parentElement?.textContent || "";
      return r.width > 0 && /^เปลี่ยน$|^Change$/i.test((b.textContent || "").trim()) && /http|การกระตุ้น|ดูรายละเอียด|เลือกซื้อเลย/i.test(near);
    });
    if (changeCtaBtn) {
      changeCtaBtn.click();
      const ctaDialog = await waitFor(() => document.querySelector('[role="dialog"]'), 8000);
      if (ctaDialog) {
        // Select "เลือกซื้อเลย" in top dropdown if not already selected
        const dropdownBtn = ctaDialog.querySelector('[role="combobox"], button[aria-haspopup="listbox"]');
        if (dropdownBtn && !/เลือกซื้อเลย|Shop Now/i.test(dropdownBtn.textContent || "")) {
          dropdownBtn.click();
          await sleep(400);
          const shopNowOpt = await waitFor(
            () =>
              [...document.querySelectorAll('[role="option"], [role="menuitem"]')].find((o) =>
                /เลือกซื้อเลย|Shop Now/i.test((o.textContent || "").trim())
              ),
            4000
          );
          if (shopNowOpt) {
            shopNowOpt.click();
            await sleep(350);
          }
        }
        const urlInp = ctaDialog.querySelector('input[type="url"], input[type="text"]');
        if (urlInp) {
          setReactInput(urlInp, cfg.inputUrl);
          await sleep(350);
        }
        const updateBtn = [...ctaDialog.querySelectorAll('button, [role="button"]')].find((b) =>
          /อัพเดตโพสต์|Update post/i.test((b.textContent || "").trim())
        );
        if (updateBtn) {
          updateBtn.click();
          await sleep(1000);
        }
      }
    }

    return { ok: true };
  } catch (err) {
    return { __error: err?.message || "ตั้งค่าโฆษณาไม่สำเร็จ" };
  }
}

async function domStepSaveDraftAndReturn() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeoutMs = 8000, intervalMs = 300) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const val = fn();
      if (val) return val;
      await sleep(intervalMs);
    }
    return null;
  };

  try {
    await waitFor(
      () => /บันทึกการแก้ไขทั้งหมดแล้ว|All edits saved/i.test(document.body.innerText || ""),
      8000
    );

    const closeBtn = [...document.querySelectorAll('button, [role="button"]')].find((b) =>
      /^ปิด$|^Close$/i.test((b.textContent || "").trim())
    );
    if (closeBtn) {
      closeBtn.click();
    } else {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }
    await sleep(900);

    // Click Campaigns tab to return to campaign list
    const campTab = [...document.querySelectorAll('[role="tab"], button, a')].find((el) =>
      /^แคมเปญ$|^Campaigns$/i.test((el.textContent || "").trim())
    );
    if (campTab) {
      campTab.click();
      await sleep(800);
    }
    return { ok: true };
  } catch (err) {
    return { __error: err?.message || "บันทึกฉบับร่างไม่สำเร็จ" };
  }
}
