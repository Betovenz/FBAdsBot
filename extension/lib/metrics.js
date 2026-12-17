/**
 * Normalize and aggregate Meta Marketing API Insights responses.
 */

export const MESSAGE_ACTION_TYPES = [
  "onsite_conversion.messaging_conversation_started_7d",
  "onsite_conversion.total_messaging_connection",
  "messaging_conversation_started_7d",
];

export const PURCHASE_ACTION_TYPES = [
  "omni_purchase",
  "purchase",
  "offsite_conversion.fb_pixel_purchase",
];

export const LEAD_ACTION_TYPES = [
  "lead",
  "onsite_conversion.lead_grouped",
  "offsite_conversion.fb_pixel_lead",
];

export const LINK_CLICK_ACTION_TYPES = [
  "link_click",
  "outbound_click",
];

function toNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function extractActionCount(actions, types) {
  if (!Array.isArray(actions) || !actions.length) return 0;
  for (const type of types) {
    const found = actions.find((item) => item && item.action_type === type);
    if (found && found.value !== undefined) {
      return toNum(found.value, 0);
    }
  }
  return 0;
}

export function extractActionValue(actionValues, types) {
  if (!Array.isArray(actionValues) || !actionValues.length) return 0;
  for (const type of types) {
    const found = actionValues.find((item) => item && item.action_type === type);
    if (found && found.value !== undefined) {
      return toNum(found.value, 0);
    }
  }
  return 0;
}

export function parseInsights(rawInsight) {
  if (!rawInsight || typeof rawInsight !== "object") {
    return {
      spend: 0,
      impressions: 0,
      reach: 0,
      clicks: 0,
      linkClicks: 0,
      costPerLinkClick: null,
      ctr: 0,
      cpc: 0,
      cpm: 0,
      messages: 0,
      costPerMessage: null,
      purchases: 0,
      revenue: 0,
      cpa: null,
      leads: 0,
      cpl: null,
      roas: 0,
    };
  }

  const spend = toNum(rawInsight.spend, 0);
  const impressions = toNum(rawInsight.impressions, 0);
  const reach = toNum(rawInsight.reach, 0);
  const clicks = toNum(rawInsight.clicks, 0);
  const ctr = rawInsight.ctr !== undefined
    ? toNum(rawInsight.ctr, 0)
    : (impressions > 0 ? (clicks / impressions) * 100 : 0);
  const cpc = rawInsight.cpc !== undefined
    ? toNum(rawInsight.cpc, 0)
    : (clicks > 0 ? spend / clicks : 0);
  const cpm = rawInsight.cpm !== undefined
    ? toNum(rawInsight.cpm, 0)
    : (impressions > 0 ? (spend / impressions) * 1000 : 0);

  const actions = rawInsight.actions || [];
  const actionValues = rawInsight.action_values || [];

  const messages = rawInsight.messages !== undefined
    ? toNum(rawInsight.messages, 0)
    : extractActionCount(actions, MESSAGE_ACTION_TYPES);
  const purchases = rawInsight.purchases !== undefined
    ? toNum(rawInsight.purchases, 0)
    : extractActionCount(actions, PURCHASE_ACTION_TYPES);
  const leads = rawInsight.leads !== undefined
    ? toNum(rawInsight.leads, 0)
    : extractActionCount(actions, LEAD_ACTION_TYPES);
  const linkClicks = rawInsight.linkClicks !== undefined
    ? toNum(rawInsight.linkClicks, 0)
    : extractActionCount(actions, LINK_CLICK_ACTION_TYPES);

  const revenue = rawInsight.revenue !== undefined
    ? toNum(rawInsight.revenue, 0)
    : extractActionValue(actionValues, PURCHASE_ACTION_TYPES);

  const apiCplc = extractActionCount(rawInsight.cost_per_action_type, LINK_CLICK_ACTION_TYPES);
  const costPerLinkClick = linkClicks > 0
    ? (apiCplc > 0 ? apiCplc : spend / linkClicks)
    : null;
  const costPerMessage = messages > 0 ? spend / messages : null;
  const cpa = purchases > 0 ? spend / purchases : null;
  const cpl = leads > 0 ? spend / leads : null;

  let roas = 0;
  if (Array.isArray(rawInsight.purchase_roas) && rawInsight.purchase_roas.length > 0) {
    roas = toNum(rawInsight.purchase_roas[0].value, 0);
  } else if (rawInsight.roas !== undefined) {
    roas = toNum(rawInsight.roas, 0);
  } else if (spend > 0 && revenue > 0) {
    roas = revenue / spend;
  }

  return {
    spend,
    impressions,
    reach,
    clicks,
    linkClicks,
    costPerLinkClick,
    ctr,
    cpc,
    cpm,
    messages,
    costPerMessage,
    purchases,
    revenue,
    cpa,
    leads,
    cpl,
    roas,
  };
}

export function aggregateMetrics(rows) {
  const totals = {
    spend: 0,
    impressions: 0,
    reach: 0,
    clicks: 0,
    linkClicks: 0,
    messages: 0,
    purchases: 0,
    revenue: 0,
    leads: 0,
  };

  for (const row of rows || []) {
    const m = row?.metrics || row || {};
    totals.spend += toNum(m.spend, 0);
    totals.impressions += toNum(m.impressions, 0);
    totals.reach += toNum(m.reach, 0);
    totals.clicks += toNum(m.clicks, 0);
    totals.linkClicks += toNum(m.linkClicks, 0);
    totals.messages += toNum(m.messages, 0);
    totals.purchases += toNum(m.purchases, 0);
    totals.revenue += toNum(m.revenue, 0);
    totals.leads += toNum(m.leads, 0);
  }

  return {
    ...totals,
    ctr: totals.impressions > 0 ? (totals.clicks / totals.impressions) * 100 : 0,
    cpc: totals.clicks > 0 ? totals.spend / totals.clicks : 0,
    cpm: totals.impressions > 0 ? (totals.spend / totals.impressions) * 1000 : 0,
    costPerLinkClick: totals.linkClicks > 0 ? totals.spend / totals.linkClicks : null,
    costPerMessage: totals.messages > 0 ? totals.spend / totals.messages : null,
    cpa: totals.purchases > 0 ? totals.spend / totals.purchases : null,
    cpl: totals.leads > 0 ? totals.spend / totals.leads : null,
    roas: totals.spend > 0 && totals.revenue > 0 ? totals.revenue / totals.spend : 0,
  };
}
