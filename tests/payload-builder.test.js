import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAdPayload,
  buildAdSetPayload,
  buildCampaignPayload,
  buildCreativePayload,
  buildPostRepublishFallbackCreative,
  buildQuickFreshSpec,
  buildTargeting,
  buildWelcomeMessageJson,
  expandBulkVariants,
  formatDuplicateCampaignName,
  mergeClonedTargeting,
  validateAdPlan,
  validateQuickCloneSpec,
} from "../extension/lib/payload-builder.js";
import { DEFAULT_NARROW_TARGETING } from "../extension/lib/constants.js";

function baseEngagementSpec() {
  return {
    campaign: {
      mode: "new",
      name: "Campaign Test",
      objective: "OUTCOME_ENGAGEMENT",
      budgetMode: "ABO",
      budgetType: "daily",
      budgetAmount: 500,
      bidStrategy: "LOWEST_COST_WITHOUT_CAP",
      specialAdCategories: ["NONE"],
      status: "PAUSED",
    },
    adSet: {
      name: "Ad Set Main",
      budgetType: "daily",
      budgetAmount: 500,
      bidStrategy: "LOWEST_COST_WITHOUT_CAP",
      destinationType: "MESSENGER",
      optimizationGoal: "CONVERSATIONS",
      placementMode: "automatic",
      targeting: {
        countries: ["TH"],
        ageMin: 25,
        ageMax: 45,
        gender: 2,
        advantageAudience: true,
        interests: [{ id: "6003139266461", name: "Fashion" }],
      },
    },
    creative: {
      adName: "Ad Test 01",
      pageId: "11002233",
      mode: "image",
      imageHash: "abc123hash",
      primaryText: "ทักแชทเลย!",
      headline: "โปรโมชั่นพิเศษ",
      description: "ส่งฟรี",
      ctaType: "MESSAGE_PAGE",
      urlTags: "?utm_source=fb",
      messengerGreeting: {
        greetingText: "สวัสดีครับ",
        iceBreakers: ["ขอราคา", "โปรโมชั่น"],
      },
    },
  };
}

test("validateAdPlan detects invalid Sales website without Pixel and accepts valid spec", () => {
  const validRes = validateAdPlan(baseEngagementSpec());
  assert.equal(validRes.valid, true);
  assert.equal(validRes.errors.length, 0);

  const salesSpec = baseEngagementSpec();
  salesSpec.campaign.objective = "OUTCOME_SALES";
  salesSpec.adSet.destinationType = "WEBSITE";
  salesSpec.adSet.pixelId = "";
  salesSpec.creative.linkUrl = "";
  const invalidRes = validateAdPlan(salesSpec);
  assert.equal(invalidRes.valid, false);
  assert.ok(invalidRes.errors.some((e) => e.includes("Pixel")));
  assert.ok(invalidRes.errors.some((e) => e.includes("ลิงก์")));
});

test("buildCampaignPayload handles ABO vs CBO budget placement", () => {
  const aboSpec = baseEngagementSpec();
  const aboPayload = buildCampaignPayload(aboSpec, "THB");
  assert.equal(aboPayload.objective, "OUTCOME_ENGAGEMENT");
  assert.equal(aboPayload.daily_budget, undefined);
  assert.equal(aboPayload.is_adset_budget_sharing_enabled, false);
  assert.deepEqual(aboPayload.special_ad_categories, []);

  const cboSpec = baseEngagementSpec();
  cboSpec.campaign.budgetMode = "CBO";
  cboSpec.campaign.budgetAmount = 1500;
  const cboPayload = buildCampaignPayload(cboSpec, "THB");
  assert.equal(cboPayload.daily_budget, 150000);
});

test("buildAdSetPayload includes advantage_audience and Messenger promoted_object", () => {
  const spec = baseEngagementSpec();
  const payload = buildAdSetPayload(spec, "120210001", "THB");
  assert.equal(payload.campaign_id, "120210001");
  assert.equal(payload.daily_budget, 50000);
  assert.equal(payload.destination_type, "MESSENGER");
  assert.deepEqual(payload.promoted_object, { page_id: "11002233" });
  assert.equal(payload.targeting.targeting_automation.advantage_audience, 1);
  assert.deepEqual(payload.targeting.genders, [2]);
  assert.equal(payload.targeting.flexible_spec[0].interests[0].id, "6003139266461");
});

test("buildCreativePayload supports image + Messenger welcome message and existing_post", () => {
  const spec = baseEngagementSpec();
  const imgCreative = buildCreativePayload(spec);
  assert.equal(imgCreative.url_tags, "utm_source=fb");
  assert.equal(imgCreative.object_story_spec.page_id, "11002233");
  assert.equal(imgCreative.object_story_spec.link_data.image_hash, "abc123hash");
  assert.equal(imgCreative.object_story_spec.link_data.call_to_action.type, "MESSAGE_PAGE");
  assert.ok(imgCreative.object_story_spec.link_data.page_welcome_message);

  const parsedWelcome = JSON.parse(buildWelcomeMessageJson(spec.creative.messengerGreeting));
  assert.equal(parsedWelcome.text_format.message.quick_replies.length, 2);

  const postSpec = baseEngagementSpec();
  postSpec.creative.mode = "existing_post";
  postSpec.creative.existingPostId = "55001122";
  const postCreative = buildCreativePayload(postSpec);
  assert.equal(postCreative.object_story_id, "11002233_55001122");

  const adPayload = buildAdPayload(spec, "as_1", "cr_1");
  assert.equal(adPayload.adset_id, "as_1");
  assert.equal(adPayload.creative.creative_id, "cr_1");
});

test("expandBulkVariants expands 2 Ad Sets x 3 Creatives into 6 Ads", () => {
  const spec = baseEngagementSpec();
  spec.bulk = {
    enabled: true,
    adSetVariants: [
      { suffix: "A", budgetAmount: 400, ageMin: 20, ageMax: 30 },
      { suffix: "B", budgetAmount: 600, ageMin: 31, ageMax: 45 },
    ],
    creativeVariants: [
      { suffix: "C1", headline: "H1" },
      { suffix: "C2", headline: "H2" },
      { suffix: "C3", headline: "H3" },
    ],
  };

  const plan = expandBulkVariants(spec);
  assert.equal(plan.counts.campaigns, 1);
  assert.equal(plan.counts.adSets, 2);
  assert.equal(plan.counts.ads, 6);
  assert.equal(plan.adSets[1].spec.adSet.budgetAmount, 600);
  assert.equal(plan.adSets[1].ads[2].creative.headline, "H3");
});

test("buildTargeting builds 2-layer flexible_spec with Narrow Online Shopping + Engaged Shoppers", () => {
  const targeting = buildTargeting(
    {
      countries: ["TH"],
      ageMin: 22,
      ageMax: 50,
      advantageAudience: false,
      interests: [{ id: "6003221100441", name: "Interior Design" }],
      narrow: DEFAULT_NARROW_TARGETING,
    },
    "automatic"
  );

  assert.equal(targeting.targeting_automation.advantage_audience, 0);
  assert.equal(targeting.flexible_spec.length, 2);
  assert.equal(targeting.flexible_spec[0].interests[0].id, "6003221100441");
  assert.equal(targeting.flexible_spec[1].interests[0].id, "6003052988068");
  assert.equal(targeting.flexible_spec[1].behaviors[0].id, "6071631541183");
});

test("mergeClonedTargeting preserves Manual Placements and Layer 1 while updating age and Layer 0 interests", () => {
  const baseTargeting = {
    geo_locations: { countries: ["TH"], location_types: ["home", "recent"] },
    age_min: 22,
    age_max: 50,
    targeting_automation: { advantage_audience: 0 },
    publisher_platforms: ["facebook"],
    facebook_positions: ["feed", "facebook_reels"],
    flexible_spec: [
      { interests: [{ id: "old1", name: "Old Interest" }] },
      {
        interests: [{ id: "6003052988068", name: "Online shopping" }],
        behaviors: [{ id: "6071631541183", name: "Engaged shoppers" }],
      },
    ],
  };

  const merged = mergeClonedTargeting(baseTargeting, {
    ageMin: 25,
    ageMax: 45,
    interests: [{ id: "new1", name: "Bathroom" }],
  });

  assert.equal(merged.age_min, 25);
  assert.equal(merged.age_max, 45);
  assert.deepEqual(merged.publisher_platforms, ["facebook"]);
  assert.deepEqual(merged.facebook_positions, ["feed", "facebook_reels"]);
  assert.equal(merged.targeting_automation.advantage_audience, 0);
  assert.equal(merged.flexible_spec.length, 2);
  assert.equal(merged.flexible_spec[0].interests[0].id, "new1");
  assert.equal(merged.flexible_spec[1].behaviors[0].id, "6071631541183");
});

test("buildCreativePayload attaches CTA+link for existing_post and buildPostRepublishFallbackCreative handles video & photo", () => {
  const spec = {
    creative: {
      adName: "Shopee Ad",
      pageId: "110022334403",
      mode: "existing_post",
      existingPostId: "122118036015539512",
      ctaType: "SHOP_NOW",
      linkUrl: "https://s.shopee.co.th/6L6hzvCD24",
    },
  };

  const direct = buildCreativePayload(spec);
  assert.equal(direct.object_story_id, "110022334403_122118036015539512");
  assert.deepEqual(direct.call_to_action, {
    type: "SHOP_NOW",
    value: { link: "https://s.shopee.co.th/6L6hzvCD24" },
  });

  const videoFallback = buildPostRepublishFallbackCreative(spec, {
    videoId: "vid_999",
    message: "Video caption",
    fullPicture: "https://example.com/thumb.jpg",
  });
  assert.equal(videoFallback.object_story_spec.video_data.video_id, "vid_999");
  assert.equal(videoFallback.object_story_spec.video_data.call_to_action.type, "SHOP_NOW");

  const photoFallback = buildPostRepublishFallbackCreative(spec, {
    message: "Photo caption",
    fullPicture: "https://example.com/photo.jpg",
  });
  assert.equal(photoFallback.object_story_spec.link_data.picture, "https://example.com/photo.jpg");
  assert.equal(photoFallback.object_story_spec.link_data.call_to_action.value.link, "https://s.shopee.co.th/6L6hzvCD24");
});

test("validateQuickCloneSpec and buildQuickFreshSpec validate and construct Traffic CBO 50 THB baseline", () => {
  const invalid = validateQuickCloneSpec({
    launchMethod: "clone_baseline",
    baseName: "",
    baselineCampaignId: "",
    pageId: "",
    existingPostId: "",
    ctaType: "SHOP_NOW",
    linkUrl: "bad-url",
    ageMin: 55,
    ageMax: 30,
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 5);

  const validQuick = {
    launchMethod: "fresh_preset",
    baseName: "ชั้นวางของ/1DEC26FBRAD/14-12-2026",
    pageId: "110022334403",
    existingPostId: "122118036015539512",
    ctaType: "SHOP_NOW",
    linkUrl: "https://s.shopee.co.th/6L6hzvCD24",
    interests: [{ id: "6003221100442", name: "ห้องน้ำ" }],
    ageMin: 22,
    ageMax: 50,
    dailyBudget: 50,
    status: "PAUSED",
  };
  assert.equal(validateQuickCloneSpec(validQuick).valid, true);

  const freshSpec = buildQuickFreshSpec(validQuick);
  assert.equal(freshSpec.campaign.objective, "OUTCOME_TRAFFIC");
  assert.equal(freshSpec.campaign.budgetMode, "CBO");
  assert.equal(freshSpec.campaign.budgetAmount, 50);
  assert.equal(freshSpec.adSet.optimizationGoal, "LINK_CLICKS");
  assert.equal(freshSpec.adSet.targeting.advantageAudience, false);
  assert.equal(freshSpec.adSet.targeting.narrow.behaviors[0].id, "6071631541183");
});

test("formatDuplicateCampaignName and validateQuickCloneSpec totalCampaigns bounds", () => {
  assert.equal(formatDuplicateCampaignName("สินค้า A/14-12-2026", 1, 5, "same"), "สินค้า A/14-12-2026");
  assert.equal(formatDuplicateCampaignName("สินค้า A/14-12-2026", 4, 5, "same"), "สินค้า A/14-12-2026");
  assert.equal(formatDuplicateCampaignName("สินค้า A", 1, 5, "numbered"), "สินค้า A #1");
  assert.equal(formatDuplicateCampaignName("สินค้า A", 5, 5, "numbered"), "สินค้า A #5");
  assert.equal(formatDuplicateCampaignName("สินค้า A", 1, 5, "copy_suffix"), "สินค้า A");
  assert.equal(formatDuplicateCampaignName("สินค้า A", 2, 5, "copy_suffix"), "สินค้า A - สำเนา");
  assert.equal(formatDuplicateCampaignName("สินค้า A", 3, 5, "copy_suffix"), "สินค้า A - สำเนา 2");

  const base = {
    launchMethod: "fresh_preset",
    baseName: "สินค้า A",
    pageId: "110022334403",
    existingPostId: "122118036015539512",
    ctaType: "SHOP_NOW",
    linkUrl: "https://s.shopee.co.th/6L6hzvCD24",
    ageMin: 22,
    ageMax: 50,
  };
  assert.equal(validateQuickCloneSpec({ ...base, totalCampaigns: 5 }).valid, true);
  assert.equal(validateQuickCloneSpec({ ...base, totalCampaigns: 0 }).valid, false);
  assert.equal(validateQuickCloneSpec({ ...base, totalCampaigns: 11 }).valid, false);
});
