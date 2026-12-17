/**
 * Pure Automation Rules & Dayparting Schedule evaluation engine.
 * Zero side effects: computes decisions and planned mutations for any entity + metrics.
 */

export function evaluateCondition(metrics, condition) {
  if (!metrics || !condition) return false;
  const rawVal = metrics[condition.metric];
  // Null-safety: e.g. costPerMessage / cpa / cpl are null when denominator is 0.
  if (rawVal === null || rawVal === undefined || Number.isNaN(Number(rawVal))) {
    return false;
  }
  const actual = Number(rawVal);
  const target = Number(condition.value);
  if (!Number.isFinite(actual) || !Number.isFinite(target)) return false;

  switch (condition.operator) {
    case ">":
      return actual > target;
    case ">=":
      return actual >= target;
    case "<":
      return actual < target;
    case "<=":
      return actual <= target;
    case "==":
      return Math.abs(actual - target) < 1e-6;
    default:
      return false;
  }
}

export function matchesNameFilter(entityName, nameFilter) {
  const filter = String(nameFilter || "").trim();
  if (!filter) return true;
  const name = String(entityName || "");
  if (filter.startsWith("/") && filter.endsWith("/") && filter.length > 2) {
    try {
      const regex = new RegExp(filter.slice(1, -1), "i");
      return regex.test(name);
    } catch {
      // Fallback to substring match if invalid regex syntax
    }
  }
  return name.toLowerCase().includes(filter.toLowerCase());
}

export function evaluateRuleForEntity(rule, entity, nowMs = Date.now(), cooldownMap = {}) {
  if (!rule || !rule.enabled || !entity) {
    return { matched: false, skippedByCooldown: false, reason: "กฎปิดอยู่หรือข้อมูลไม่ครบ", mutation: null };
  }

  if (rule.level && entity.level && rule.level !== entity.level) {
    return { matched: false, skippedByCooldown: false, reason: "ระดับไม่ตรงกัน", mutation: null };
  }

  if (rule.accountId && entity.accountId && rule.accountId !== entity.accountId) {
    return { matched: false, skippedByCooldown: false, reason: "บัญชีไม่ตรงกัน", mutation: null };
  }

  if (Array.isArray(rule.targetIds) && rule.targetIds.length > 0 && !rule.targetIds.includes(entity.id)) {
    return { matched: false, skippedByCooldown: false, reason: "ไม่อยู่ในรายการเป้าหมาย", mutation: null };
  }

  if (!matchesNameFilter(entity.name, rule.nameFilter)) {
    return { matched: false, skippedByCooldown: false, reason: "ชื่อไม่ตรงกับตัวกรอง", mutation: null };
  }

  const actionType = rule.action?.type || "NOTIFY_ONLY";
  const status = String(entity.status || "").toUpperCase();

  // Status applicability check before evaluating metrics
  if (actionType === "PAUSE" && status === "PAUSED") {
    return { matched: false, skippedByCooldown: false, reason: "หยุดพักอยู่แล้ว", mutation: null };
  }
  if (actionType === "ACTIVATE" && status === "ACTIVE") {
    return { matched: false, skippedByCooldown: false, reason: "กำลังทำงานอยู่แล้ว", mutation: null };
  }
  // Do not scale budget on paused entities unless specifically activating
  if (
    (actionType === "INCREASE_BUDGET_PCT" || actionType === "DECREASE_BUDGET_PCT" || actionType === "SET_BUDGET") &&
    status === "PAUSED"
  ) {
    return { matched: false, skippedByCooldown: false, reason: "ข้ามรายการที่ PAUSED อยู่", mutation: null };
  }

  const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
  if (conditions.length === 0) {
    return { matched: false, skippedByCooldown: false, reason: "ไม่มีเงื่อนไขในกฎ", mutation: null };
  }

  const metrics = entity.metrics || {};
  const isAny = rule.logic === "ANY";
  const condResults = conditions.map((c) => evaluateCondition(metrics, c));
  const passed = isAny ? condResults.some(Boolean) : condResults.every(Boolean);

  if (!passed) {
    return { matched: false, skippedByCooldown: false, reason: "ยังไม่เข้าเงื่อนไข", mutation: null };
  }

  // Cooldown check
  const cooldownMin = Math.max(0, Number(rule.cooldownMinutes ?? 0));
  const cooldownKey = `${rule.id}:${entity.id}`;
  const lastRunMs = Number(cooldownMap[cooldownKey] || 0);
  if (cooldownMin > 0 && lastRunMs > 0 && nowMs - lastRunMs < cooldownMin * 60_000) {
    const remainingMin = Math.ceil((cooldownMin * 60_000 - (nowMs - lastRunMs)) / 60_000);
    return {
      matched: true,
      skippedByCooldown: true,
      reason: `เข้าเงื่อนไขแต่อยู่ในช่วง Cooldown (อีก ${remainingMin} นาที)`,
      mutation: null,
    };
  }

  // Compute concrete mutation
  let mutation = null;
  if (actionType === "PAUSE") {
    mutation = { type: "STATUS", status: "PAUSED" };
  } else if (actionType === "ACTIVATE") {
    mutation = { type: "STATUS", status: "ACTIVE" };
  } else if (actionType === "NOTIFY_ONLY") {
    mutation = { type: "NOTIFY" };
  } else {
    const budgetField = entity.dailyBudget !== null && entity.dailyBudget !== undefined
      ? "daily_budget"
      : (entity.lifetimeBudget !== null && entity.lifetimeBudget !== undefined ? "lifetime_budget" : null);
    const currentBudget = budgetField === "daily_budget"
      ? Number(entity.dailyBudget)
      : (budgetField === "lifetime_budget" ? Number(entity.lifetimeBudget) : null);

    if (!budgetField || !Number.isFinite(currentBudget)) {
      return {
        matched: false,
        skippedByCooldown: false,
        reason: "รายการนี้ไม่มีงบประมาณในระดับที่เลือก (เช่น ใช้ CBO อยู่ระดับแคมเปญ)",
        mutation: null,
      };
    }

    let nextBudget = currentBudget;
    if (actionType === "INCREASE_BUDGET_PCT") {
      const pct = Math.max(1, Number(rule.action?.pct || 10));
      nextBudget = Math.round(currentBudget * (1 + pct / 100));
      const maxBudget = Number(rule.action?.maxBudget);
      if (Number.isFinite(maxBudget) && maxBudget > 0) {
        nextBudget = Math.min(nextBudget, maxBudget);
      }
      if (nextBudget <= currentBudget) {
        return {
          matched: false,
          skippedByCooldown: false,
          reason: `งบประมาณถึงเพดานสูงสุดแล้ว (${currentBudget})`,
          mutation: null,
        };
      }
    } else if (actionType === "DECREASE_BUDGET_PCT") {
      const pct = Math.max(1, Math.min(95, Number(rule.action?.pct || 10)));
      nextBudget = Math.round(currentBudget * (1 - pct / 100));
      const minBudget = Number(rule.action?.minBudget);
      if (Number.isFinite(minBudget) && minBudget > 0) {
        nextBudget = Math.max(nextBudget, minBudget);
      }
      nextBudget = Math.max(1, nextBudget);
      if (nextBudget >= currentBudget) {
        return {
          matched: false,
          skippedByCooldown: false,
          reason: `งบประมาณถึงขั้นต่ำแล้ว (${currentBudget})`,
          mutation: null,
        };
      }
    } else if (actionType === "SET_BUDGET") {
      const amount = Number(rule.action?.amount);
      if (!(amount > 0)) {
        return { matched: false, skippedByCooldown: false, reason: "ยอดงบเป้าหมายไม่ถูกต้อง", mutation: null };
      }
      nextBudget = Math.round(amount);
      if (nextBudget === currentBudget) {
        return { matched: false, skippedByCooldown: false, reason: "งบประมาณตรงตามเป้าอยู่แล้ว", mutation: null };
      }
    }

    mutation = {
      type: "BUDGET",
      budgetField,
      previousBudget: currentBudget,
      newBudget: nextBudget,
    };
  }

  return {
    matched: true,
    skippedByCooldown: false,
    reason: `ตรงตามเงื่อนไขกฎ "${rule.name}"`,
    mutation,
  };
}

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getZonedWeekdayAndHour(nowDate = new Date(), timeZone = "Asia/Bangkok") {
  const dateObj = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(dateObj);
  const weekdayStr = parts.find((p) => p.type === "weekday")?.value || "Mon";
  const hourStr = parts.find((p) => p.type === "hour")?.value || "0";
  const weekday = WEEKDAY_MAP[weekdayStr] ?? 0;
  const hour = Number(hourStr) % 24;
  return { weekday, hour };
}

export function isWithinDaypartWindow(schedule, nowDate = new Date()) {
  const tz = schedule?.timezone || "Asia/Bangkok";
  const { weekday, hour } = getZonedWeekdayAndHour(nowDate, tz);
  const activeDays = Array.isArray(schedule?.days) ? schedule.days.map(Number) : [0, 1, 2, 3, 4, 5, 6];
  const startHour = Number(schedule?.startHour ?? 0);
  const endHour = Number(schedule?.endHour ?? 23);

  if (startHour <= endHour) {
    return activeDays.includes(weekday) && hour >= startHour && hour <= endHour;
  }

  // Overnight window (e.g., 20:00 -> 04:59):
  // If hour >= startHour, today must be in activeDays; if hour <= endHour, yesterday must be in activeDays.
  if (hour >= startHour) {
    return activeDays.includes(weekday);
  }
  if (hour <= endHour) {
    const yesterday = (weekday + 6) % 7;
    return activeDays.includes(yesterday);
  }
  return false;
}

export function evaluateDayparting(schedule, entity, nowDate = new Date()) {
  if (!schedule || !schedule.enabled || !entity) {
    return { shouldAct: false, desiredStatus: null, reason: "ตารางเวลาปิดอยู่" };
  }
  if (schedule.level && entity.level && schedule.level !== entity.level) {
    return { shouldAct: false, desiredStatus: null, reason: "ระดับไม่ตรงกัน" };
  }
  if (schedule.accountId && entity.accountId && schedule.accountId !== entity.accountId) {
    return { shouldAct: false, desiredStatus: null, reason: "บัญชีไม่ตรงกัน" };
  }
  if (Array.isArray(schedule.targetIds) && schedule.targetIds.length > 0 && !schedule.targetIds.includes(entity.id)) {
    return { shouldAct: false, desiredStatus: null, reason: "ไม่อยู่ในรายการเป้าหมาย" };
  }
  if (!matchesNameFilter(entity.name, schedule.nameFilter)) {
    return { shouldAct: false, desiredStatus: null, reason: "ชื่อไม่ตรงกับตัวกรอง" };
  }

  const inWindow = isWithinDaypartWindow(schedule, nowDate);
  const desiredStatus = inWindow ? "ACTIVE" : "PAUSED";
  const currentStatus = String(entity.status || "").toUpperCase();

  if (currentStatus === desiredStatus) {
    return { shouldAct: false, desiredStatus, reason: `สถานะเป็น ${desiredStatus} ตรงตามเวลาแล้ว` };
  }

  return {
    shouldAct: true,
    desiredStatus,
    reason: inWindow
      ? `อยู่ในช่วงเวลาทำงาน (${schedule.startHour}:00–${schedule.endHour}:59)`
      : `อยู่นอกช่วงเวลาทำงาน (${schedule.startHour}:00–${schedule.endHour}:59)`,
  };
}
