/**
 * Pure validation and Meta Marketing API payload builders
 * for Campaigns, Ad Sets, Targeting, Creatives, Ads, and Bulk Launch matrices.
 */

import { AFFILIATE_BASELINE_DEFAULTS, ODAX_OBJECTIVES } from "./constants.js";
import { toMinorUnits } from "./currency.js";

function mapTargetingNodes(items = []) {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item && item.id)
    .map((item) => ({
      id: String(item.id),
      ...(item.name ? { name: String(item.name) } : {}),
    }));
}

function buildFlexibleSpecBlocks({ interests = [], behaviors = [], narrow = null } = {}) {
  const blocks = [];

  const l0Interests = mapTargetingNodes(interests);
  const l0Behaviors = mapTargetingNodes(behaviors);
  if (l0Interests.length > 0 || l0Behaviors.length > 0) {
    blocks.push({
      ...(l0Interests.length > 0 ? { interests: l0Interests } : {}),
      ...(l0Behaviors.length > 0 ? { behaviors: l0Behaviors } : {}),
    });
  }

  if (narrow && narrow.enabled !== false) {
    const l1Interests = mapTargetingNodes(narrow.interests);
    const l1Behaviors = mapTargetingNodes(narrow.behaviors);
    if (l1Interests.length > 0 || l1Behaviors.length > 0) {
      blocks.push({
        ...(l1Interests.length > 0 ? { interests: l1Interests } : {}),
        ...(l1Behaviors.length > 0 ? { behaviors: l1Behaviors } : {}),
      });
    }
  }

  return blocks;
}

function normalizeUrlTags(raw) {
  return String(raw || "").trim().replace(/^\?+/, "");
}

export function normalizePostId(pageId, postId) {
  const cleanPost = String(postId || "").trim();
  if (!cleanPost) return "";
  if (cleanPost.includes("_")) return cleanPost;
  const cleanPage = String(pageId || "").trim();
  return cleanPage ? `${cleanPage}_${cleanPost}` : cleanPost;
}

export function validateAdPlan(spec) {
  const errors = [];
  if (!spec || typeof spec !== "object") {
    return { valid: false, errors: ["ข้อมูลแผนโฆษณาไม่ถูกต้อง"] };
  }

  const camp = spec.campaign || {};
  const adSet = spec.adSet || {};
  const targeting = adSet.targeting || {};
  const creative = spec.creative || {};

  // 1. Campaign validation
  if (camp.mode === "existing") {
    if (!String(camp.existingCampaignId || "").trim()) {
      errors.push("กรุณาเลือกแคมเปญที่มีอยู่แล้ว");
    }
  } else {
    if (!String(camp.name || "").trim()) {
      errors.push("กรุณากรอกชื่อแคมเปญ");
    }
    if (!ODAX_OBJECTIVES[camp.objective]) {
      errors.push("กรุณาเลือกเป้าหมายแคมเปญ (Objective) ที่รองรับ");
    }
    if (camp.budgetMode === "CBO") {
      if (!(Number(camp.budgetAmount) > 0)) {
        errors.push("กรุณากำหนดงบประมาณแคมเปญ (CBO) มากกว่า 0");
      }
      if (camp.budgetType === "lifetime" && !adSet.endTime) {
        errors.push("งบประมาณตลอดอายุ (Lifetime) ต้องระบุวัน-เวลาสิ้นสุดด้วย");
      }
    }
  }

  // 2. Ad Set validation
  if (!String(adSet.name || "").trim()) {
    errors.push("กรุณากรอกชื่อชุดโฆษณา (Ad Set)");
  }

  const isABO = camp.mode === "existing" || camp.budgetMode !== "CBO";
  if (isABO) {
    if (!(Number(adSet.budgetAmount) > 0)) {
      errors.push("กรุณากำหนดงบประมาณชุดโฆษณา (ABO) มากกว่า 0");
    }
    if (adSet.budgetType === "lifetime" && !adSet.endTime) {
      errors.push("งบประมาณตลอดอายุ (Lifetime) ต้องระบุวัน-เวลาสิ้นสุดด้วย");
    }
  }

  const bidStrategy = isABO ? adSet.bidStrategy : camp.bidStrategy;
  const bidAmount = isABO ? adSet.bidAmount : camp.bidAmount;
  if (
    (bidStrategy === "COST_CAP" || bidStrategy === "LOWEST_COST_WITH_BID_CAP") &&
    !(Number(bidAmount) > 0)
  ) {
    errors.push("เมื่อเลือก Bid Strategy แบบควบคุมราคา ต้องระบุจำนวนเงิน Bid Cap / Cost Goal มากกว่า 0");
  }

  if (adSet.startTime && adSet.endTime) {
    const startMs = Date.parse(adSet.startTime);
    const endMs = Date.parse(adSet.endTime);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) {
      errors.push("วัน-เวลาสิ้นสุดต้องอยู่หลังวัน-เวลาเริ่มต้น");
    }
  }

  const objective = camp.objective || "OUTCOME_ENGAGEMENT";
  if (objective === "OUTCOME_SALES" && adSet.destinationType === "WEBSITE" && !String(adSet.pixelId || "").trim()) {
    errors.push("แคมเปญยอดขายบนเว็บไซต์ (Sales + Website) ต้องเลือก Meta Pixel");
  }

  // 3. Targeting validation
  const countries = Array.isArray(targeting.countries) ? targeting.countries.filter(Boolean) : [];
  if (countries.length === 0) {
    errors.push("กรุณาเลือกประเทศกลุ่มเป้าหมายอย่างน้อย 1 ประเทศ");
  }
  const ageMin = Number(targeting.ageMin ?? 18);
  const ageMax = Number(targeting.ageMax ?? 65);
  if (!Number.isFinite(ageMin) || !Number.isFinite(ageMax) || ageMin < 18 || ageMax > 65 || ageMin > ageMax) {
    errors.push("ช่วงอายุต้องอยู่ระหว่าง 18 - 65 ปี และอายุต่ำสุดต้องไม่เกินอายุสูงสุด");
  }

  if (adSet.placementMode === "manual") {
    const placements = targeting.placements || {};
    const count =
      (placements.facebook?.length || 0) +
      (placements.instagram?.length || 0) +
      (placements.messenger?.length || 0) +
      (placements.audience_network?.length || 0);
    if (count === 0) {
      errors.push("เลือกตำแหน่งจัดวางแบบกำหนดเอง กรุณาเลือกอย่างน้อย 1 ตำแหน่ง");
    }
  }

  // 4. Creative validation
  const adName = String(creative.adName || "").trim();
  if (!adName) {
    errors.push("กรุณากรอกชื่อชิ้นงานโฆษณา (Ad Name)");
  }

  const cMode = creative.mode || "existing_post";
  if (cMode === "existing_post") {
    if (!String(creative.existingPostId || "").trim()) {
      errors.push("กรุณาเลือกหรือกรอก Post ID สำหรับการใช้โพสต์เดิม");
    }
    if (!String(creative.existingPostId || "").includes("_") && !String(creative.pageId || "").trim()) {
      errors.push("กรุณาเลือก Facebook Page หรือระบุ Post ID ในรูปแบบ pageId_postId");
    }
  } else {
    if (!String(creative.pageId || "").trim()) {
      errors.push("กรุณาเลือก Facebook Page สำหรับสร้างชิ้นงานโฆษณา");
    }
    if (cMode === "image" && !creative.imageHash && !creative.imageFile && !creative.hasPendingImageFile) {
      errors.push("กรุณาเลือกรูปภาพโฆษณาหรือระบุ Image Hash");
    }
    if (cMode === "video" && !creative.videoId && !creative.videoFile && !creative.hasPendingVideoFile) {
      errors.push("กรุณาเลือกไฟล์วิดีโอหรือระบุ Video ID");
    }
    if (adSet.destinationType === "WEBSITE" && !String(creative.linkUrl || "").trim()) {
      errors.push("กรุณากรอกลิงก์ปลายทาง (Destination URL)");
    }
  }

  return { valid: errors.length === 0, errors };
}

export function buildCampaignPayload(spec, currency = "THB") {
  const camp = spec.campaign || {};
  const specialCats = (camp.specialAdCategories || []).filter((c) => c && c !== "NONE");

  const payload = {
    name: String(camp.name || "").trim(),
    objective: camp.objective || "OUTCOME_ENGAGEMENT",
    status: camp.status || "PAUSED",
    special_ad_categories: specialCats,
  };

  if (camp.budgetMode === "CBO") {
    const minor = toMinorUnits(camp.budgetAmount, currency);
    if (camp.budgetType === "lifetime") {
      payload.lifetime_budget = minor;
    } else {
      payload.daily_budget = minor;
    }
    payload.bid_strategy = camp.bidStrategy || "LOWEST_COST_WITHOUT_CAP";
    if (
      (payload.bid_strategy === "COST_CAP" || payload.bid_strategy === "LOWEST_COST_WITH_BID_CAP") &&
      Number(camp.bidAmount) > 0
    ) {
      payload.bid_amount = toMinorUnits(camp.bidAmount, currency);
    }
  } else {
    payload.is_adset_budget_sharing_enabled = false;
  }

  return payload;
}

export function buildTargeting(targetingSpec = {}, placementMode = "automatic") {
  const countries = Array.isArray(targetingSpec.countries) && targetingSpec.countries.length > 0
    ? targetingSpec.countries
    : ["TH"];

  const targeting = {
    geo_locations: {
      countries,
      location_types: ["home", "recent"],
    },
    age_min: Math.max(18, Math.min(65, Number(targetingSpec.ageMin ?? 18))),
    age_max: Math.max(18, Math.min(65, Number(targetingSpec.ageMax ?? 65))),
    targeting_automation: {
      advantage_audience: targetingSpec.advantageAudience === false ? 0 : 1,
    },
  };

  const gender = Number(targetingSpec.gender || 0);
  if (gender === 1 || gender === 2) {
    targeting.genders = [gender];
  }

  const flexBlocks = buildFlexibleSpecBlocks({
    interests: targetingSpec.interests,
    behaviors: targetingSpec.behaviors,
    narrow: targetingSpec.narrow,
  });
  if (flexBlocks.length > 0) {
    targeting.flexible_spec = flexBlocks;
  }

  if (Array.isArray(targetingSpec.customAudiences) && targetingSpec.customAudiences.length > 0) {
    targeting.custom_audiences = targetingSpec.customAudiences.map((aud) => ({
      id: String(typeof aud === "object" ? aud.id : aud),
    }));
  }

  if (Array.isArray(targetingSpec.excludedAudiences) && targetingSpec.excludedAudiences.length > 0) {
    targeting.excluded_custom_audiences = targetingSpec.excludedAudiences.map((aud) => ({
      id: String(typeof aud === "object" ? aud.id : aud),
    }));
  }

  if (placementMode === "manual" && targetingSpec.placements) {
    const p = targetingSpec.placements;
    const platforms = [];
    if (Array.isArray(p.facebook) && p.facebook.length > 0) {
      platforms.push("facebook");
      targeting.facebook_positions = [...p.facebook];
    }
    if (Array.isArray(p.instagram) && p.instagram.length > 0) {
      platforms.push("instagram");
      targeting.instagram_positions = [...p.instagram];
    }
    if (Array.isArray(p.messenger) && p.messenger.length > 0) {
      platforms.push("messenger");
      targeting.messenger_positions = [...p.messenger];
    }
    if (Array.isArray(p.audience_network) && p.audience_network.length > 0) {
      platforms.push("audience_network");
      targeting.audience_network_positions = [...p.audience_network];
    }
    if (platforms.length > 0) {
      targeting.publisher_platforms = platforms;
    }
  }

  return targeting;
}

export function mergeClonedTargeting(baseTargeting = {}, overrides = {}) {
  const merged = structuredClone(baseTargeting && typeof baseTargeting === "object" ? baseTargeting : {});

  if (overrides.ageMin !== undefined && overrides.ageMin !== null && overrides.ageMin !== "") {
    merged.age_min = Math.max(18, Math.min(65, Number(overrides.ageMin)));
  }
  if (overrides.ageMax !== undefined && overrides.ageMax !== null && overrides.ageMax !== "") {
    merged.age_max = Math.max(18, Math.min(65, Number(overrides.ageMax)));
  }

  const layer0Blocks = buildFlexibleSpecBlocks({
    interests: overrides.interests,
    behaviors: overrides.behaviors,
    narrow: null,
  });

  let layer1Blocks = [];
  if (overrides.narrow !== undefined) {
    if (overrides.narrow && overrides.narrow.enabled !== false) {
      layer1Blocks = buildFlexibleSpecBlocks({ narrow: overrides.narrow });
    }
  } else if (Array.isArray(baseTargeting?.flexible_spec) && baseTargeting.flexible_spec.length >= 2) {
    layer1Blocks = structuredClone(baseTargeting.flexible_spec.slice(1));
  }

  const combined = [...layer0Blocks, ...layer1Blocks];
  if (combined.length > 0) {
    merged.flexible_spec = combined;
  } else {
    delete merged.flexible_spec;
  }

  if (!merged.targeting_automation) {
    merged.targeting_automation = { advantage_audience: 0 };
  }

  return merged;
}

export function buildAdSetPayload(spec, campaignId, currency = "THB") {
  const camp = spec.campaign || {};
  const adSet = spec.adSet || {};
  const creative = spec.creative || {};
  const isABO = camp.mode === "existing" || camp.budgetMode !== "CBO";

  const payload = {
    name: String(adSet.name || "").trim(),
    campaign_id: String(campaignId),
    billing_event: "IMPRESSIONS",
    optimization_goal: adSet.optimizationGoal || "CONVERSATIONS",
    status: adSet.status || camp.status || "PAUSED",
    targeting: buildTargeting(adSet.targeting || {}, adSet.placementMode || "automatic"),
  };

  if (adSet.destinationType && adSet.destinationType !== "UNDEFINED") {
    payload.destination_type = adSet.destinationType;
  }

  if (isABO) {
    const minor = toMinorUnits(adSet.budgetAmount, currency);
    if (adSet.budgetType === "lifetime") {
      payload.lifetime_budget = minor;
    } else {
      payload.daily_budget = minor;
    }
    payload.bid_strategy = adSet.bidStrategy || "LOWEST_COST_WITHOUT_CAP";
    if (
      (payload.bid_strategy === "COST_CAP" || payload.bid_strategy === "LOWEST_COST_WITH_BID_CAP") &&
      Number(adSet.bidAmount) > 0
    ) {
      payload.bid_amount = toMinorUnits(adSet.bidAmount, currency);
    }
  }

  if (adSet.startTime) {
    const d = new Date(adSet.startTime);
    if (!Number.isNaN(d.getTime())) payload.start_time = d.toISOString();
  }
  if (adSet.endTime) {
    const d = new Date(adSet.endTime);
    if (!Number.isNaN(d.getTime())) payload.end_time = d.toISOString();
  }

  // Promoted Object alignment by destination/goal
  if (adSet.destinationType === "WEBSITE" && adSet.pixelId) {
    payload.promoted_object = {
      pixel_id: String(adSet.pixelId),
      custom_event_type: adSet.conversionEvent || "PURCHASE",
    };
  } else if (
    creative.pageId &&
    (adSet.destinationType === "MESSENGER" ||
      adSet.destinationType === "ON_AD" ||
      adSet.optimizationGoal === "CONVERSATIONS" ||
      adSet.optimizationGoal === "LEAD_GENERATION")
  ) {
    payload.promoted_object = {
      page_id: String(creative.pageId),
    };
  }

  return payload;
}

export function buildWelcomeMessageJson(greetingSpec = {}) {
  const greetingText = String(greetingSpec.greetingText || "").trim();
  const iceBreakers = Array.isArray(greetingSpec.iceBreakers)
    ? greetingSpec.iceBreakers.map((q) => String(q || "").trim()).filter(Boolean).slice(0, 4)
    : [];

  if (!greetingText && iceBreakers.length === 0) return null;

  const messageTemplate = {
    message: {
      text: greetingText || "สวัสดีครับ สนใจสอบถามรายละเอียดเพิ่มเติมด้านไหนดีครับ?",
    },
  };

  if (iceBreakers.length > 0) {
    messageTemplate.message.quick_replies = iceBreakers.map((title, idx) => ({
      content_type: "text",
      title: title.slice(0, 80),
      payload: `ICE_BREAKER_${idx + 1}`,
    }));
  }

  return JSON.stringify({
    type: "VISUAL_EDITOR",
    version: 2,
    landing_screen_type: "welcome_message",
    media_type: "text",
    text_format: messageTemplate,
  });
}

export function buildCreativePayload(spec, uploadedMedia = {}) {
  const creative = spec.creative || {};
  const adSet = spec.adSet || {};
  const name = String(creative.creativeName || creative.adName || "FBAdsBot Creative").trim();
  const urlTags = normalizeUrlTags(creative.urlTags);

  if (creative.mode === "existing_post") {
    const payload = {
      name,
      object_story_id: normalizePostId(creative.pageId, creative.existingPostId),
    };
    const link = String(creative.linkUrl || "").trim();
    if (creative.ctaType && link && creative.attachCtaOnExistingPost !== false) {
      payload.call_to_action = {
        type: creative.ctaType,
        value: { link },
      };
    }
    if (urlTags) payload.url_tags = urlTags;
    return payload;
  }

  const pageId = String(creative.pageId || "").trim();
  const ctaType = creative.ctaType || "MESSAGE_PAGE";
  const isMessaging =
    adSet.destinationType === "MESSENGER" ||
    ctaType === "MESSAGE_PAGE";

  const link = isMessaging
    ? (String(creative.linkUrl || "").trim() || `https://fb.com/msg/${pageId}`)
    : String(creative.linkUrl || "").trim();

  const callToAction = isMessaging
    ? {
        type: "MESSAGE_PAGE",
        value: { app_destination: "MESSENGER" },
      }
    : {
        type: ctaType,
        ...(link ? { value: { link } } : {}),
      };

  const welcomeMsg = isMessaging ? buildWelcomeMessageJson(creative.messengerGreeting) : null;

  if (creative.mode === "video") {
    const videoData = {
      video_id: String(uploadedMedia.videoId || creative.videoId || ""),
      message: String(creative.primaryText || ""),
      title: String(creative.headline || ""),
      link_description: String(creative.description || ""),
      call_to_action: callToAction,
    };
    const thumbHash = uploadedMedia.imageHash || creative.imageHash;
    if (thumbHash) videoData.image_hash = String(thumbHash);
    if (welcomeMsg) videoData.page_welcome_message = welcomeMsg;

    const payload = {
      name,
      object_story_spec: {
        page_id: pageId,
        video_data: videoData,
      },
    };
    if (urlTags) payload.url_tags = urlTags;
    return payload;
  }

  // Default: image ad via link_data
  const linkData = {
    message: String(creative.primaryText || ""),
    link,
    name: String(creative.headline || ""),
    description: String(creative.description || ""),
    image_hash: String(uploadedMedia.imageHash || creative.imageHash || ""),
    call_to_action: callToAction,
  };
  if (welcomeMsg) linkData.page_welcome_message = welcomeMsg;

  const payload = {
    name,
    object_story_spec: {
      page_id: pageId,
      link_data: linkData,
    },
  };
  if (urlTags) payload.url_tags = urlTags;
  return payload;
}

export function buildAdPayload(spec, adSetId, creativeId) {
  const creative = spec.creative || {};
  const adSet = spec.adSet || {};
  const camp = spec.campaign || {};

  const payload = {
    name: String(creative.adName || "Ad").trim(),
    adset_id: String(adSetId),
    creative: {
      creative_id: String(creativeId),
    },
    status: creative.status || adSet.status || camp.status || "PAUSED",
  };

  if (adSet.pixelId && adSet.destinationType === "WEBSITE") {
    payload.tracking_specs = [
      {
        "action.type": ["offsite_conversion"],
        fb_pixel: [String(adSet.pixelId)],
      },
    ];
  }

  return payload;
}

export function expandBulkVariants(spec) {
  const bulk = spec.bulk || {};
  const adSetVars = bulk.enabled && Array.isArray(bulk.adSetVariants) && bulk.adSetVariants.length > 0
    ? bulk.adSetVariants
    : [null];
  const creativeVars = bulk.enabled && Array.isArray(bulk.creativeVariants) && bulk.creativeVariants.length > 0
    ? bulk.creativeVariants
    : [null];

  const adSets = adSetVars.map((asVar, asIndex) => {
    const suffix = asVar?.suffix ? ` - ${asVar.suffix}` : (adSetVars.length > 1 ? ` #${asIndex + 1}` : "");
    const mergedAdSet = {
      ...spec.adSet,
      name: `${spec.adSet?.name || "Ad Set"}${suffix}`,
      ...(asVar?.budgetAmount ? { budgetAmount: Number(asVar.budgetAmount) } : {}),
      targeting: {
        ...(spec.adSet?.targeting || {}),
        ...(asVar?.ageMin !== undefined ? { ageMin: Number(asVar.ageMin) } : {}),
        ...(asVar?.ageMax !== undefined ? { ageMax: Number(asVar.ageMax) } : {}),
        ...(Array.isArray(asVar?.interests) ? { interests: asVar.interests } : {}),
      },
    };

    const ads = creativeVars.map((crVar, crIndex) => {
      const crSuffix = crVar?.suffix ? ` - ${crVar.suffix}` : (creativeVars.length > 1 ? ` #${crIndex + 1}` : "");
      const mergedCreative = {
        ...spec.creative,
        adName: `${spec.creative?.adName || "Ad"}${suffix}${crSuffix}`,
        creativeName: `${spec.creative?.adName || "Creative"}${suffix}${crSuffix}`,
        ...(crVar?.primaryText !== undefined ? { primaryText: crVar.primaryText } : {}),
        ...(crVar?.headline !== undefined ? { headline: crVar.headline } : {}),
        ...(crVar?.existingPostId !== undefined ? { existingPostId: crVar.existingPostId } : {}),
        ...(crVar?.imageHash !== undefined ? { imageHash: crVar.imageHash } : {}),
        ...(crVar?.imageFile !== undefined ? { imageFile: crVar.imageFile } : {}),
      };
      return {
        ...spec,
        adSet: mergedAdSet,
        creative: mergedCreative,
      };
    });

    return {
      spec: { ...spec, adSet: mergedAdSet },
      ads,
    };
  });

  return {
    campaign: spec.campaign,
    adSets,
    counts: {
      campaigns: spec.campaign?.mode === "existing" ? 0 : 1,
      adSets: adSets.length,
      ads: adSets.reduce((sum, item) => sum + item.ads.length, 0),
    },
  };
}

export function buildPostRepublishFallbackCreative(spec, postDetails = {}) {
  const creative = spec.creative || {};
  const pageId = String(creative.pageId || "").trim();
  const name = String(creative.creativeName || creative.adName || "FBAdsBot Creative").trim();
  const link = String(creative.linkUrl || "").trim();
  const ctaType = creative.ctaType || "SHOP_NOW";
  const urlTags = normalizeUrlTags(creative.urlTags);

  const callToAction = {
    type: ctaType,
    ...(link ? { value: { link } } : {}),
  };

  if (postDetails.videoId) {
    const videoData = {
      video_id: String(postDetails.videoId),
      message: String(postDetails.message || creative.primaryText || ""),
      call_to_action: callToAction,
    };
    if (postDetails.imageHash) {
      videoData.image_hash = String(postDetails.imageHash);
    } else if (postDetails.fullPicture) {
      videoData.image_url = String(postDetails.fullPicture);
    }
    const payload = {
      name,
      object_story_spec: {
        page_id: pageId,
        video_data: videoData,
      },
    };
    if (urlTags) payload.url_tags = urlTags;
    return payload;
  }

  const linkData = {
    link,
    message: String(postDetails.message || creative.primaryText || ""),
    name: String(creative.headline || postDetails.title || ""),
    call_to_action: callToAction,
  };
  if (postDetails.imageHash) {
    linkData.image_hash = String(postDetails.imageHash);
  } else if (postDetails.fullPicture) {
    linkData.picture = String(postDetails.fullPicture);
  }

  const payload = {
    name,
    object_story_spec: {
      page_id: pageId,
      link_data: linkData,
    },
  };
  if (urlTags) payload.url_tags = urlTags;
  return payload;
}

export function formatDuplicateCampaignName(baseName, indexOneBased, totalCampaigns = 1, namingMode = "same") {
  const base = String(baseName || "").trim();
  if (totalCampaigns <= 1 || namingMode === "same") {
    return base;
  }
  if (namingMode === "numbered") {
    return `${base} #${indexOneBased}`;
  }
  if (namingMode === "copy_suffix") {
    if (indexOneBased === 1) return base;
    return indexOneBased === 2 ? `${base} - สำเนา` : `${base} - สำเนา ${indexOneBased - 1}`;
  }
  return base;
}

export function validateQuickCloneSpec(quickSpec) {
  const errors = [];
  if (!quickSpec || typeof quickSpec !== "object") {
    return { valid: false, errors: ["ข้อมูลแผนโฆษณาด่วนไม่ถูกต้อง"] };
  }

  const method = quickSpec.launchMethod || "clone_baseline";
  if (!String(quickSpec.baseName || "").trim()) {
    errors.push("กรุณากรอกชื่อแคมเปญ / ชุดโฆษณา / โฆษณา");
  }
  if (method === "clone_baseline" && !String(quickSpec.baselineCampaignId || "").trim()) {
    errors.push("กรุณาเลือกแคมเปญต้นแบบที่ต้องการคัดลอก");
  }
  if (!String(quickSpec.pageId || "").trim()) {
    errors.push("กรุณาเลือกเพจ Facebook");
  }
  if (!String(quickSpec.existingPostId || "").trim()) {
    errors.push("กรุณาเลือกโพสต์หรือกรอก Post ID");
  }

  const ctaType = String(quickSpec.ctaType || "").trim();
  const linkUrl = String(quickSpec.linkUrl || "").trim();
  if (ctaType && ctaType !== "NONE") {
    if (!linkUrl) {
      errors.push("กรุณากรอกลิงก์ปลายทางสำหรับปุ่ม CTA");
    } else if (!/^https?:\/\/\S+/i.test(linkUrl)) {
      errors.push("ลิงก์ปลายทางต้องขึ้นต้นด้วย http:// หรือ https://");
    }
  }

  const ageMin = Number(quickSpec.ageMin ?? AFFILIATE_BASELINE_DEFAULTS.ageMin);
  const ageMax = Number(quickSpec.ageMax ?? AFFILIATE_BASELINE_DEFAULTS.ageMax);
  if (!Number.isFinite(ageMin) || !Number.isFinite(ageMax) || ageMin < 18 || ageMax > 65 || ageMin > ageMax) {
    errors.push("ช่วงอายุต้องอยู่ระหว่าง 18 - 65 ปี และอายุต่ำสุดต้องไม่เกินอายุสูงสุด");
  }

  if (quickSpec.dailyBudget !== undefined && quickSpec.dailyBudget !== null && quickSpec.dailyBudget !== "") {
    if (!(Number(quickSpec.dailyBudget) > 0)) {
      errors.push("งบประมาณต่อวันต้องมากกว่า 0");
    }
  }

  const maxBudget = Number(quickSpec.maxCampaignBudget ?? 0);
  const effectiveBudget =
    quickSpec.dailyBudget !== undefined && quickSpec.dailyBudget !== null && quickSpec.dailyBudget !== ""
      ? Number(quickSpec.dailyBudget)
      : AFFILIATE_BASELINE_DEFAULTS.budgetAmount;
  if (maxBudget > 0 && Number.isFinite(effectiveBudget) && effectiveBudget > maxBudget) {
    errors.push(`งบประมาณต่อแคมเปญต้องไม่เกิน ฿${maxBudget}/วัน ตามเงื่อนไขที่ตั้งไว้`);
  }

  if (quickSpec.totalCampaigns !== undefined && quickSpec.totalCampaigns !== null && quickSpec.totalCampaigns !== "") {
    const total = Number(quickSpec.totalCampaigns);
    if (!Number.isInteger(total) || total < 1 || total > 10) {
      errors.push("จำนวนแคมเปญต่อสินค้าต้องเป็นจำนวนเต็มระหว่าง 1 - 10 ชุด");
    }
  }

  return { valid: errors.length === 0, errors };
}

export function buildQuickFreshSpec(quickSpec) {
  const baseName = String(quickSpec?.baseName || "").trim();
  const dailyBudget = Number(quickSpec?.dailyBudget || AFFILIATE_BASELINE_DEFAULTS.budgetAmount);
  const status = quickSpec?.status || AFFILIATE_BASELINE_DEFAULTS.status;
  const ageMin = Number(quickSpec?.ageMin ?? AFFILIATE_BASELINE_DEFAULTS.ageMin);
  const ageMax = Number(quickSpec?.ageMax ?? AFFILIATE_BASELINE_DEFAULTS.ageMax);

  return {
    campaign: {
      mode: "new",
      name: baseName,
      objective: AFFILIATE_BASELINE_DEFAULTS.objective,
      budgetMode: AFFILIATE_BASELINE_DEFAULTS.budgetMode,
      budgetType: AFFILIATE_BASELINE_DEFAULTS.budgetType,
      budgetAmount: dailyBudget,
      bidStrategy: AFFILIATE_BASELINE_DEFAULTS.bidStrategy,
      specialAdCategories: ["NONE"],
      status,
    },
    adSet: {
      name: baseName,
      budgetType: "daily",
      budgetAmount: dailyBudget,
      bidStrategy: AFFILIATE_BASELINE_DEFAULTS.bidStrategy,
      destinationType: AFFILIATE_BASELINE_DEFAULTS.destinationType,
      optimizationGoal: AFFILIATE_BASELINE_DEFAULTS.optimizationGoal,
      placementMode: "automatic",
      status,
      targeting: {
        countries: [...AFFILIATE_BASELINE_DEFAULTS.countries],
        ageMin,
        ageMax,
        gender: AFFILIATE_BASELINE_DEFAULTS.gender,
        advantageAudience: AFFILIATE_BASELINE_DEFAULTS.advantageAudience,
        interests: Array.isArray(quickSpec?.interests) ? quickSpec.interests : [],
        narrow: quickSpec?.narrow !== undefined
          ? quickSpec.narrow
          : structuredClone(AFFILIATE_BASELINE_DEFAULTS.narrow),
        customAudiences: [],
        excludedAudiences: [],
      },
    },
    creative: {
      adName: baseName,
      creativeName: baseName,
      pageId: String(quickSpec?.pageId || "").trim(),
      mode: "existing_post",
      existingPostId: String(quickSpec?.existingPostId || "").trim(),
      ctaType: quickSpec?.ctaType || AFFILIATE_BASELINE_DEFAULTS.ctaType,
      linkUrl: String(quickSpec?.linkUrl || "").trim(),
      urlTags: String(quickSpec?.urlTags || "").trim(),
      status,
    },
  };
}

/** Build campaign name from product title + optional suffix template (supports `{date}`). */
export function formatAutoCampaignName(shortTitle, suffixTemplate = "", dateStr = "") {
  const base = String(shortTitle || "").trim();
  const rawSuffix = String(suffixTemplate || "").replaceAll("{date}", dateStr).trim();
  if (!rawSuffix) return base;
  if (!base) return rawSuffix.replace(/^\/+/, "");
  const sep = /^[/\s\-_|]/.test(rawSuffix) ? "" : "/";
  return `${base}${sep}${rawSuffix}`;
}

function collectLinkSearchTokens(urlStr) {
  const tokens = [];
  const raw = String(urlStr || "").trim().replace(/\/+$/, "");
  if (!raw) return tokens;

  tokens.push({ token: raw.toLowerCase(), score: 100, type: "exact_url" });
  try {
    const u = new URL(raw);
    const hostPath = `${u.hostname}${u.pathname}`.replace(/\/+$/, "").toLowerCase();
    if (hostPath) tokens.push({ token: hostPath, score: 85, type: "host_path" });

    const parts = u.pathname.split("/").filter(Boolean);
    if ((u.hostname.includes("s.shopee.") || u.hostname.includes("shp.ee")) && parts[0] && parts[0].length >= 5) {
      tokens.push({ token: parts[0].toLowerCase(), score: 70, type: "short_code" });
    }
    const prodMatch = /-i\.(\d+\.\d+)|\/(?:product|opaanlp)\/(\d+\/\d+)/.exec(u.pathname);
    if (prodMatch) {
      const pair = (prodMatch[1] || prodMatch[2] || "").replace("/", ".");
      if (pair) tokens.push({ token: pair, score: 50, type: "shop_item_id" });
    }
  } catch {
    // ignore malformed URL
  }
  return tokens;
}

/** Match a Facebook Page post whose message, permalink, or attachments contain the target link. */
export function matchPostByLink(posts = [], linkUrl = "", canonicalUrl = "") {
  const tokens = [
    ...collectLinkSearchTokens(linkUrl),
    ...(canonicalUrl && canonicalUrl !== linkUrl ? collectLinkSearchTokens(canonicalUrl) : []),
  ];
  if (tokens.length === 0) return null;

  let best = null;
  for (const post of Array.isArray(posts) ? posts : []) {
    if (!post) continue;
    const attUrls = (post.attachments?.data || [])
      .flatMap((a) => [a?.url, a?.unshimmed_url, a?.target?.url])
      .filter(Boolean);
    const haystack = [post.message, post.permalink_url, ...attUrls]
      .filter(Boolean)
      .join("\n")
      .toLowerCase();
    if (!haystack) continue;

    for (const t of tokens) {
      if (haystack.includes(t.token)) {
        if (!best || t.score > best.score) {
          best = { post, score: t.score, matchType: t.type, matchedToken: t.token };
        }
        break;
      }
    }
  }
  return best;
}
