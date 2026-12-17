import test from "node:test";
import assert from "node:assert/strict";
import { aggregateMetrics, extractActionCount, parseInsights } from "../extension/lib/metrics.js";

test("parseInsights returns zeroed safe object when input is null", () => {
  const m = parseInsights(null);
  assert.equal(m.spend, 0);
  assert.equal(m.messages, 0);
  assert.equal(m.costPerMessage, null);
  assert.equal(m.cpa, null);
  assert.equal(m.cpl, null);
  assert.equal(m.roas, 0);
});

test("parseInsights parses Meta actions, action_values, and purchase_roas", () => {
  const raw = {
    spend: "1000.00",
    impressions: "25000",
    reach: "19000",
    clicks: "500",
    actions: [
      { action_type: "onsite_conversion.messaging_conversation_started_7d", value: "20" },
      { action_type: "omni_purchase", value: "4" },
      { action_type: "lead", value: "10" },
    ],
    action_values: [
      { action_type: "omni_purchase", value: "4500" },
    ],
    purchase_roas: [{ action_type: "omni_purchase", value: "4.5" }],
  };

  const m = parseInsights(raw);
  assert.equal(m.spend, 1000);
  assert.equal(m.impressions, 25000);
  assert.equal(m.clicks, 500);
  assert.equal(m.ctr, 2);
  assert.equal(m.cpc, 2);
  assert.equal(m.cpm, 40);
  assert.equal(m.messages, 20);
  assert.equal(m.costPerMessage, 50);
  assert.equal(m.purchases, 4);
  assert.equal(m.cpa, 250);
  assert.equal(m.leads, 10);
  assert.equal(m.cpl, 100);
  assert.equal(m.revenue, 4500);
  assert.equal(m.roas, 4.5);
});

test("extractActionCount follows priority order", () => {
  const actions = [
    { action_type: "purchase", value: "3" },
    { action_type: "omni_purchase", value: "5" },
  ];
  assert.equal(extractActionCount(actions, ["omni_purchase", "purchase"]), 5);
});

test("aggregateMetrics computes weighted CTR/CPA/ROAS across rows", () => {
  const agg = aggregateMetrics([
    { metrics: { spend: 400, impressions: 10000, reach: 8000, clicks: 100, messages: 4, purchases: 0, revenue: 0, leads: 0 } },
    { metrics: { spend: 600, impressions: 10000, reach: 7000, clicks: 300, messages: 6, purchases: 2, revenue: 3000, leads: 0 } },
  ]);
  assert.equal(agg.spend, 1000);
  assert.equal(agg.messages, 10);
  assert.equal(agg.costPerMessage, 100);
  assert.equal(agg.purchases, 2);
  assert.equal(agg.cpa, 500);
  assert.equal(agg.ctr, 2);
  assert.equal(agg.roas, 3);
});

test("parseInsights extracts linkClicks and costPerLinkClick safely", () => {
  const withClicks = parseInsights({
    spend: "51.16",
    impressions: "1757",
    clicks: "40",
    actions: [{ action_type: "link_click", value: "36" }],
  });
  assert.equal(withClicks.linkClicks, 36);
  assert.ok(Math.abs(withClicks.costPerLinkClick - 51.16 / 36) < 0.001);

  const withApiCost = parseInsights({
    spend: "27.43",
    actions: [{ action_type: "link_click", value: "13" }],
    cost_per_action_type: [{ action_type: "link_click", value: "2.11" }],
  });
  assert.equal(withApiCost.linkClicks, 13);
  assert.equal(withApiCost.costPerLinkClick, 2.11);

  const zeroClicks = parseInsights({ spend: "15.00", impressions: "500", clicks: "2", actions: [] });
  assert.equal(zeroClicks.linkClicks, 0);
  assert.equal(zeroClicks.costPerLinkClick, null);
});

test("aggregateMetrics sums linkClicks and computes weighted costPerLinkClick", () => {
  const agg = aggregateMetrics([
    { metrics: { spend: 51.16, linkClicks: 36 } },
    { metrics: { spend: 27.43, linkClicks: 13 } },
    { metrics: { spend: 8.99, linkClicks: 4 } },
    { metrics: { spend: 8.96, linkClicks: 3 } },
    { metrics: { spend: 9.73, linkClicks: 2 } },
  ]);
  assert.equal(agg.linkClicks, 58);
  assert.ok(Math.abs(agg.spend - 106.27) < 0.001);
  assert.ok(Math.abs(agg.costPerLinkClick - 106.27 / 58) < 0.001);
});
