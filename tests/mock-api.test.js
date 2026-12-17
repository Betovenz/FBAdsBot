import test from "node:test";
import assert from "node:assert/strict";
import { mockApi, resetMockDb } from "../extension/lib/mock-api.js";
import { buildCreativePayload, mergeClonedTargeting } from "../extension/lib/payload-builder.js";
import { evaluateRuleForEntity } from "../extension/lib/rules-engine.js";
import { clearMemoryStorage } from "../extension/lib/storage.js";

test("Mock API supports full Demo Mode workflow (list, create, toggle, budget, duplicate, reset)", async () => {
  clearMemoryStorage();
  await resetMockDb();

  const conn = await mockApi.verifyConnection();
  assert.equal(conn.ok, true);
  assert.equal(conn.accountCount, 2);

  const accounts = await mockApi.getAdAccounts();
  const actId = accounts[0].id;

  const campaignsBefore = await mockApi.listEntitiesWithInsights(actId, "campaign", "today");
  assert.ok(campaignsBefore.length >= 4);

  // Create full 3-layer ad
  const camp = await mockApi.createCampaign(actId, {
    name: "Demo Test Campaign",
    objective: "OUTCOME_ENGAGEMENT",
    status: "PAUSED",
  });
  const adset = await mockApi.createAdSet(actId, {
    name: "Demo Test AdSet",
    campaign_id: camp.id,
    daily_budget: 50000,
    optimization_goal: "CONVERSATIONS",
    status: "PAUSED",
  });
  const creative = await mockApi.createCreative(actId, {
    name: "Demo Creative",
    object_story_id: "110022334401_55001122",
  });
  const ad = await mockApi.createAd(actId, {
    name: "Demo Ad 1",
    adset_id: adset.id,
    creative: { creative_id: creative.id },
    status: "PAUSED",
  });
  assert.ok(camp.id && adset.id && creative.id && ad.id);

  // Toggle status and update budget
  await mockApi.updateEntityStatus(adset.id, "ACTIVE");
  await mockApi.updateEntityBudget(adset.id, "daily_budget", 80000);

  const adsetsAfter = await mockApi.listEntitiesWithInsights(actId, "adset", "today", { campaignId: camp.id });
  assert.equal(adsetsAfter.length, 1);
  assert.equal(adsetsAfter[0].status, "ACTIVE");
  assert.equal(adsetsAfter[0].dailyBudget, 800);

  // Duplicate campaign (deep copy)
  const dup = await mockApi.duplicateEntity("campaign", camp.id, 1);
  assert.equal(dup.copied_ids.length, 1);

  const campaignsAfter = await mockApi.listEntitiesWithInsights(actId, "campaign", "today");
  assert.equal(campaignsAfter.length, campaignsBefore.length + 2);

  // Search interests
  const interests = await mockApi.searchInterests("แฟชั่น");
  assert.ok(interests.length >= 1);

  // Reset restores baseline
  await resetMockDb();
  const campaignsReset = await mockApi.listEntitiesWithInsights(actId, "campaign", "today");
  assert.equal(campaignsReset.length, campaignsBefore.length);
});

test("Quick Clone-from-Baseline preserves Manual Placements & Layer 1 while updating the 5 changing fields", async () => {
  clearMemoryStorage();
  await resetMockDb();

  const actId = "act_10012026001";
  const baselineId = "120210005"; // Affiliate Traffic baseline in Demo DB
  const bundleBefore = await mockApi.getCampaignBundle(baselineId);
  assert.equal(bundleBefore.campaign.objective, "OUTCOME_TRAFFIC");
  assert.equal(bundleBefore.adSets[0].targeting.flexible_spec.length, 2);

  // Clone campaign and inspect cloned children
  const cloned = await mockApi.cloneCampaignAndGetChildren(baselineId);
  assert.ok(cloned.campaignId !== baselineId);
  assert.equal(cloned.adSets.length, 1);
  assert.equal(cloned.ads.length, 1);

  const newName = "ชั้นวางของสแตนเลส/1DEC26FBRAD/14-12-2026";
  await mockApi.updateCampaign(cloned.campaignId, { name: newName, status: "PAUSED" });

  const mergedTargeting = mergeClonedTargeting(cloned.adSets[0].targeting, {
    ageMin: 25,
    ageMax: 48,
    interests: [{ id: "6003221100442", name: "ห้องน้ำ (สถาปัตยกรรม)" }],
  });

  await mockApi.updateAdSet(cloned.adSets[0].id, {
    name: newName,
    targeting: mergedTargeting,
    status: "ACTIVE",
  });

  const creativePayload = buildCreativePayload({
    creative: {
      adName: newName,
      creativeName: newName,
      pageId: "110022334403",
      mode: "existing_post",
      existingPostId: "122118036015539999",
      ctaType: "SHOP_NOW",
      linkUrl: "https://s.shopee.co.th/newproduct",
    },
  });
  const cr = await mockApi.createCreative(actId, creativePayload);
  await mockApi.updateAd(cloned.ads[0].id, {
    name: newName,
    creative: { creative_id: cr.id },
    status: "ACTIVE",
  });
  await mockApi.updateCampaign(cloned.campaignId, { status: "ACTIVE" });

  const finalBundle = await mockApi.getCampaignBundle(cloned.campaignId);
  assert.equal(finalBundle.campaign.name, newName);
  assert.equal(finalBundle.campaign.status, "ACTIVE");
  assert.equal(finalBundle.adSets[0].name, newName);
  assert.equal(finalBundle.adSets[0].targeting.age_min, 25);
  assert.equal(finalBundle.adSets[0].targeting.age_max, 48);
  assert.deepEqual(finalBundle.adSets[0].targeting.facebook_positions, ["feed", "facebook_reels"]);
  assert.equal(finalBundle.adSets[0].targeting.flexible_spec.length, 2);
  assert.equal(finalBundle.adSets[0].targeting.flexible_spec[0].interests[0].id, "6003221100442");
  assert.equal(finalBundle.adSets[0].targeting.flexible_spec[1].behaviors[0].id, "6071631541183");
  assert.equal(finalBundle.ads[0].name, newName);
  assert.equal(finalBundle.ads[0].creative.creative_id, cr.id);
});

test("1 product -> 5 campaigns flow (1 patched + 4 duplicates) and Traffic cutoff evaluation on Demo 5x set", async () => {
  clearMemoryStorage();
  await resetMockDb();

  const actId = "act_10012026001";
  const baselineId = "120210005";

  // Verify the 5 screenshot-matched Demo campaigns trigger Traffic cost/link-click cutoff on >฿2.50
  const campaignsBefore = await mockApi.listEntitiesWithInsights(actId, "campaign", "today");
  const rule = {
    id: "rule_cplc",
    name: "ปิดแคมเปญต้นทุนคลิกลิงก์แพง",
    enabled: true,
    level: "campaign",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 8 },
      { metric: "costPerLinkClick", operator: ">", value: 2.5 },
    ],
    action: { type: "PAUSE" },
    cooldownMinutes: 0,
  };
  const demoAffiliateCutoffs = campaignsBefore
    .filter((c) => ["120210005", "120210006", "120210007", "120210008", "120210009"].includes(c.id))
    .filter((c) => evaluateRuleForEntity(rule, c, Date.now(), {}).matched)
    .map((c) => c.id);
  assert.deepEqual(demoAffiliateCutoffs, ["120210008", "120210009"]);

  // Launch 1 product -> 5 campaigns (clone #1, patch, then duplicate 4 times)
  const cloned = await mockApi.cloneCampaignAndGetChildren(baselineId);
  const camp1Id = cloned.campaignId;
  const newName = "พัดลมพกพา/1DEC26FBRAD/14-12-2026";
  await mockApi.updateCampaign(camp1Id, { name: `${newName} #1`, status: "PAUSED" });
  const mergedTargeting = mergeClonedTargeting(cloned.adSets[0].targeting, {
    ageMin: 20,
    ageMax: 40,
    interests: [{ id: "6003681234567", name: "ช้อปปิ้งออนไลน์ (Online Shopping)" }],
  });
  await mockApi.updateAdSet(cloned.adSets[0].id, {
    name: newName,
    targeting: mergedTargeting,
    status: "PAUSED",
  });
  const cr = await mockApi.createCreative(actId, buildCreativePayload({
    creative: {
      adName: newName,
      pageId: "110022334403",
      mode: "existing_post",
      existingPostId: "122118036015539999",
      ctaType: "SHOP_NOW",
      linkUrl: "https://s.shopee.co.th/fan",
    },
  }));
  await mockApi.updateAd(cloned.ads[0].id, { name: newName, creative: { creative_id: cr.id }, status: "PAUSED" });

  // Duplicate 4 more copies (total 5)
  const dup4 = await mockApi.duplicateEntity("campaign", camp1Id, 4, {
    namingMode: "numbered",
    baseName: newName,
  });
  assert.equal(dup4.copied_ids.length, 4);

  const all5Ids = [camp1Id, ...dup4.copied_ids];
  for (const cid of all5Ids) {
    await mockApi.updateCampaign(cid, { status: "ACTIVE" });
    const b = await mockApi.getCampaignBundle(cid);
    assert.equal(b.campaign.status, "ACTIVE");
    assert.equal(b.adSets[0].targeting.age_min, 20);
    assert.equal(b.adSets[0].targeting.age_max, 40);
    assert.deepEqual(b.adSets[0].targeting.facebook_positions, ["feed", "facebook_reels"]);
  }

  const copy5Bundle = await mockApi.getCampaignBundle(all5Ids[4]);
  assert.equal(copy5Bundle.campaign.name, `${newName} #5`);
});

test("Mock API getReachEstimate and getInterestSuggestions reflect interests, narrow layer, and age window", async () => {
  clearMemoryStorage();
  await resetMockDb();

  const actId = "act_10012026001";
  const fourBathroomInterests = [
    { id: "6003221100441", name: "การออกแบบภายใน (การออกแบบ)" },
    { id: "6003221100442", name: "ห้องน้ำ (สถาปัตยกรรม)" },
    { id: "6003221100443", name: "การดูแลทำความสะอาดบ้าน (บ้านและสวน)" },
    { id: "6003221100444", name: "คอนโดมิเนียม (อสังหาริมทรัพย์)" },
  ];

  const narrowed = await mockApi.getReachEstimate(actId, {
    age_min: 22,
    age_max: 50,
    flexible_spec: [
      { interests: fourBathroomInterests },
      { interests: [{ id: "6003052988068" }], behaviors: [{ id: "6071631541183" }] },
    ],
  });
  assert.equal(narrowed.ready, true);
  assert.ok(narrowed.lowerBound >= 15_000_000 && narrowed.upperBound <= 25_000_000);

  const withoutNarrow = await mockApi.getReachEstimate(actId, {
    age_min: 22,
    age_max: 50,
    flexible_spec: [{ interests: fourBathroomInterests }],
  });
  assert.ok(withoutNarrow.midpoint > narrowed.midpoint);

  const narrowerAge = await mockApi.getReachEstimate(actId, {
    age_min: 25,
    age_max: 34,
    flexible_spec: [
      { interests: fourBathroomInterests },
      { interests: [{ id: "6003052988068" }], behaviors: [{ id: "6071631541183" }] },
    ],
  });
  assert.ok(narrowerAge.midpoint < narrowed.midpoint);

  const suggestions = await mockApi.getInterestSuggestions(["ห้องน้ำ (สถาปัตยกรรม)"]);
  assert.ok(suggestions.length >= 3);
  assert.ok(suggestions.every((s) => s.name !== "ห้องน้ำ (สถาปัตยกรรม)"));
});
