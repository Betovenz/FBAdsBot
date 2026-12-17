import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDayparting, evaluateRuleForEntity } from "../extension/lib/rules-engine.js";

test("Null metric guard: costPerMessage < 50 does NOT trigger when messages == 0", () => {
  const rule = {
    id: "r_cost",
    name: "เช็กต้นทุนทักถูก",
    enabled: true,
    level: "adset",
    logic: "ALL",
    conditions: [{ metric: "costPerMessage", operator: "<", value: 50 }],
    action: { type: "INCREASE_BUDGET_PCT", pct: 20, maxBudget: 2000 },
    cooldownMinutes: 60,
  };
  const entity = {
    id: "as_1",
    level: "adset",
    name: "Zero Msg AdSet",
    status: "ACTIVE",
    dailyBudget: 500,
    metrics: { spend: 400, messages: 0, costPerMessage: null },
  };
  const res = evaluateRuleForEntity(rule, entity, Date.now(), {});
  assert.equal(res.matched, false);
});

test("Zero-message kill rule matches and pauses ACTIVE adset, then enforces cooldown", () => {
  const rule = {
    id: "r_kill",
    name: "ปิดแอดไม่ทัก",
    enabled: true,
    level: "adset",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 300 },
      { metric: "messages", operator: "==", value: 0 },
    ],
    action: { type: "PAUSE" },
    cooldownMinutes: 120,
  };
  const entity = {
    id: "as_2",
    level: "adset",
    name: "Test AdSet",
    status: "ACTIVE",
    dailyBudget: 500,
    metrics: { spend: 390, messages: 0, costPerMessage: null },
  };

  const now = 1_700_000_000_000;
  const first = evaluateRuleForEntity(rule, entity, now, {});
  assert.equal(first.matched, true);
  assert.equal(first.skippedByCooldown, false);
  assert.deepEqual(first.mutation, { type: "STATUS", status: "PAUSED" });

  // Cooldown active 30 minutes later
  const cooldownMap = { "r_kill:as_2": now };
  const duringCooldown = evaluateRuleForEntity(rule, entity, now + 30 * 60_000, cooldownMap);
  assert.equal(duringCooldown.matched, true);
  assert.equal(duringCooldown.skippedByCooldown, true);
  assert.equal(duringCooldown.mutation, null);

  // Already paused entity should not re-trigger PAUSE
  const alreadyPaused = evaluateRuleForEntity(rule, { ...entity, status: "PAUSED" }, now + 180 * 60_000, cooldownMap);
  assert.equal(alreadyPaused.matched, false);
});

test("Budget increase and decrease clamp to maxBudget and minBudget", () => {
  const scaleUpRule = {
    id: "r_up",
    name: "เพิ่มงบ ROAS ดี",
    enabled: true,
    level: "adset",
    logic: "ALL",
    conditions: [{ metric: "roas", operator: ">=", value: 3 }],
    action: { type: "INCREASE_BUDGET_PCT", pct: 50, maxBudget: 1200 },
    cooldownMinutes: 0,
  };
  const entity = {
    id: "as_3",
    level: "adset",
    name: "Winner",
    status: "ACTIVE",
    dailyBudget: 1000,
    metrics: { spend: 1200, roas: 4.1 },
  };
  const resUp = evaluateRuleForEntity(scaleUpRule, entity, Date.now(), {});
  assert.equal(resUp.matched, true);
  assert.equal(resUp.mutation.newBudget, 1200); // Clamped from 1500 to 1200

  const scaleDownRule = {
    id: "r_down",
    name: "ลดงบ CPA แพง",
    enabled: true,
    level: "adset",
    logic: "ALL",
    conditions: [{ metric: "cpa", operator: ">", value: 300 }],
    action: { type: "DECREASE_BUDGET_PCT", pct: 50, minBudget: 350 },
    cooldownMinutes: 0,
  };
  const resDown = evaluateRuleForEntity(
    scaleDownRule,
    { ...entity, dailyBudget: 500, metrics: { cpa: 450 } },
    Date.now(),
    {}
  );
  assert.equal(resDown.matched, true);
  assert.equal(resDown.mutation.newBudget, 350); // Clamped from 250 to 350
});

test("evaluateDayparting handles Bangkok timezone normal and overnight windows", () => {
  // 2026-12-14 is Monday. 14:00+07:00 = 07:00Z
  const mon14Bkk = new Date("2026-12-14T07:00:00Z");
  const mon23Bkk = new Date("2026-12-14T16:00:00Z");

  const daySchedule = {
    enabled: true,
    level: "adset",
    timezone: "Asia/Bangkok",
    days: [1, 2, 3, 4, 5], // Mon-Fri
    startHour: 8,
    endHour: 22,
  };

  const pausedEntity = { id: "as_1", level: "adset", name: "Test", status: "PAUSED" };
  const activeEntity = { id: "as_1", level: "adset", name: "Test", status: "ACTIVE" };

  assert.equal(evaluateDayparting(daySchedule, pausedEntity, mon14Bkk).desiredStatus, "ACTIVE");
  assert.equal(evaluateDayparting(daySchedule, pausedEntity, mon14Bkk).shouldAct, true);
  assert.equal(evaluateDayparting(daySchedule, activeEntity, mon23Bkk).desiredStatus, "PAUSED");
  assert.equal(evaluateDayparting(daySchedule, activeEntity, mon23Bkk).shouldAct, true);

  // Overnight window 20:00 -> 04:59 on Tuesday 02:00 BKK (Mon night carryover) -> should be ACTIVE!
  const tue02Bkk = new Date("2026-12-14T19:00:00Z");
  const nightSchedule = {
    enabled: true,
    level: "adset",
    timezone: "Asia/Bangkok",
    days: [1], // Monday night
    startHour: 20,
    endHour: 4,
  };
  const resNight = evaluateDayparting(nightSchedule, pausedEntity, tue02Bkk);
  assert.equal(resNight.desiredStatus, "ACTIVE");
  assert.equal(resNight.shouldAct, true);
});

test("Traffic 5x winner-hunting rules cut >2.50 THB cost/link-click & zero-click campaigns safely", () => {
  const highCplcRule = {
    id: "r_cplc",
    name: "ปิดแคมเปญต้นทุนคลิกแพง",
    enabled: true,
    level: "campaign",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 8 },
      { metric: "costPerLinkClick", operator: ">", value: 2.5 },
    ],
    action: { type: "PAUSE" },
    cooldownMinutes: 60,
  };

  const fiveCampaigns = [
    { id: "c1", level: "campaign", name: "Camp 1", status: "ACTIVE", metrics: { spend: 51.16, linkClicks: 36, costPerLinkClick: 1.42 } },
    { id: "c2", level: "campaign", name: "Camp 2", status: "ACTIVE", metrics: { spend: 27.43, linkClicks: 13, costPerLinkClick: 2.11 } },
    { id: "c3", level: "campaign", name: "Camp 3", status: "ACTIVE", metrics: { spend: 8.99, linkClicks: 4, costPerLinkClick: 2.25 } },
    { id: "c4", level: "campaign", name: "Camp 4", status: "ACTIVE", metrics: { spend: 8.96, linkClicks: 3, costPerLinkClick: 2.99 } },
    { id: "c5", level: "campaign", name: "Camp 5", status: "ACTIVE", metrics: { spend: 9.73, linkClicks: 2, costPerLinkClick: 4.87 } },
  ];

  const matchedIds = fiveCampaigns
    .filter((c) => evaluateRuleForEntity(highCplcRule, c, Date.now(), {}).matched)
    .map((c) => c.id);
  assert.deepEqual(matchedIds, ["c4", "c5"]);

  // Zero-click null guard: costPerLinkClick < 2 must NOT match when linkClicks == 0
  const zeroClickCamp = {
    id: "c0",
    level: "campaign",
    name: "Zero Click",
    status: "ACTIVE",
    metrics: { spend: 12, linkClicks: 0, costPerLinkClick: null },
  };
  const cheapClickRule = {
    ...highCplcRule,
    conditions: [{ metric: "costPerLinkClick", operator: "<", value: 2 }],
    action: { type: "INCREASE_BUDGET_PCT", pct: 20 },
  };
  assert.equal(evaluateRuleForEntity(cheapClickRule, zeroClickCamp, Date.now(), {}).matched, false);

  // Zero-click kill rule MUST match
  const zeroClickKillRule = {
    ...highCplcRule,
    conditions: [
      { metric: "spend", operator: ">=", value: 10 },
      { metric: "linkClicks", operator: "==", value: 0 },
    ],
    action: { type: "PAUSE" },
  };
  const killRes = evaluateRuleForEntity(zeroClickKillRule, zeroClickCamp, Date.now(), {});
  assert.equal(killRes.matched, true);
  assert.deepEqual(killRes.mutation, { type: "STATUS", status: "PAUSED" });
});
