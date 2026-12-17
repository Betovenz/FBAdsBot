/**
 * AI Targeting Advisor & Meta Reach Estimate Auto-Tuner.
 * Bridges AI keyword/age suggestions -> Meta Ad Interest Search -> Meta Delivery/Reach Estimate
 * and iteratively tunes Layer-0 interests (+ optional age range) to hit reach criteria.
 */

import { suggestTargetingWithAi } from "./ai-client.js";
import { DEFAULT_TARGETING_CRITERIA } from "./constants.js";
import { buildTargeting, mergeClonedTargeting } from "./payload-builder.js";

/** Normalize and clamp targeting criteria to safe bounds. */
export function normalizeCriteria(raw = {}) {
  const minReach = Math.max(100_000, Math.round(Number(raw?.minReach ?? DEFAULT_TARGETING_CRITERIA.minReach) || DEFAULT_TARGETING_CRITERIA.minReach));
  const maxReach = Math.max(minReach, Math.round(Number(raw?.maxReach ?? DEFAULT_TARGETING_CRITERIA.maxReach) || DEFAULT_TARGETING_CRITERIA.maxReach));
  const minInterests = Math.max(1, Math.min(10, Math.round(Number(raw?.minInterests ?? DEFAULT_TARGETING_CRITERIA.minInterests) || DEFAULT_TARGETING_CRITERIA.minInterests)));
  const maxInterests = Math.max(minInterests, Math.min(15, Math.round(Number(raw?.maxInterests ?? DEFAULT_TARGETING_CRITERIA.maxInterests) || DEFAULT_TARGETING_CRITERIA.maxInterests)));
  const targetInterests = Math.max(
    minInterests,
    Math.min(maxInterests, Math.round(Number(raw?.targetInterests ?? DEFAULT_TARGETING_CRITERIA.targetInterests) || DEFAULT_TARGETING_CRITERIA.targetInterests))
  );
  return {
    minReach,
    maxReach,
    targetInterests,
    minInterests,
    maxInterests,
    allowAgeAdjust: raw?.allowAgeAdjust !== false,
  };
}

/** Evaluate a Meta reach estimate against criteria. */
export function evaluateReachCriteria(estimate, criteria = DEFAULT_TARGETING_CRITERIA) {
  const c = normalizeCriteria(criteria);
  if (!estimate || !(Number(estimate.upperBound) > 0)) {
    return {
      status: "unknown",
      midpoint: null,
      distance: Infinity,
      label: "ไม่สามารถประเมินขนาดกลุ่มได้",
    };
  }
  const lower = Number(estimate.lowerBound) > 0 ? Number(estimate.lowerBound) : Number(estimate.upperBound);
  const upper = Number(estimate.upperBound);
  const midpoint = Number(estimate.midpoint) > 0 ? Number(estimate.midpoint) : Math.round((lower + upper) / 2);

  if (midpoint < c.minReach) {
    return {
      status: "too_narrow",
      midpoint,
      distance: c.minReach - midpoint,
      label: "แคบเกินเกณฑ์",
    };
  }
  if (midpoint > c.maxReach) {
    return {
      status: "too_broad",
      midpoint,
      distance: midpoint - c.maxReach,
      label: "กว้างเกินเกณฑ์",
    };
  }
  return {
    status: "pass",
    midpoint,
    distance: 0,
    label: "ผ่านเกณฑ์",
  };
}

/** Build a Meta targeting_spec object for reach/delivery estimation. */
export function buildTargetingForEstimate({
  baseTargeting = null,
  interests = [],
  narrow = null,
  ageMin = 22,
  ageMax = 50,
  gender = 0,
  countries = ["TH"],
  advantageAudience = false,
} = {}) {
  if (baseTargeting && typeof baseTargeting === "object" && Object.keys(baseTargeting).length > 0) {
    const merged = mergeClonedTargeting(baseTargeting, {
      interests,
      narrow,
      ageMin,
      ageMax,
    });
    const g = Number(gender || 0);
    if (g === 1 || g === 2) {
      merged.genders = [g];
    } else if (gender !== undefined) {
      delete merged.genders;
    }
    return merged;
  }

  return buildTargeting(
    {
      countries: Array.isArray(countries) && countries.length > 0 ? countries : ["TH"],
      ageMin,
      ageMax,
      gender: Number(gender || 0),
      advantageAudience: Boolean(advantageAudience),
      interests,
      narrow,
    },
    "automatic"
  );
}

/**
 * Search Meta Ad Interests for ranked AI keywords, deduplicate by ID, exclude Layer-1 IDs,
 * and enrich via getInterestSuggestions if the candidate pool is small.
 */
export async function resolveCandidateInterests(
  client,
  keywords = [],
  { excludeIds = [], maxQueries = 10, maxCandidates = 18 } = {}
) {
  const excluded = new Set((Array.isArray(excludeIds) ? excludeIds : []).map((id) => String(id)));
  const seen = new Set();
  const candidates = [];
  let queriesUsed = 0;

  const addMatch = (item, kwLabel) => {
    if (!item || !item.id) return false;
    const id = String(item.id);
    if (excluded.has(id) || seen.has(id)) return false;
    seen.add(id);
    candidates.push({
      id,
      name: String(item.name || id),
      audience_size_lower_bound: Number(item.audience_size_lower_bound || 0),
      audience_size_upper_bound: Number(item.audience_size_upper_bound || 0),
      rank: candidates.length,
      matchedKeyword: kwLabel,
    });
    return true;
  };

  for (const kw of Array.isArray(keywords) ? keywords : []) {
    if (queriesUsed >= maxQueries || candidates.length >= maxCandidates) break;
    const th = typeof kw === "string" ? kw.trim() : String(kw?.th || "").trim();
    const en = typeof kw === "string" ? kw.trim() : String(kw?.en || "").trim();
    const searchOrder = [th, ...(en && en.toLowerCase() !== th.toLowerCase() ? [en] : [])].filter(Boolean);

    let hitsForKeyword = [];
    for (const q of searchOrder) {
      if (queriesUsed >= maxQueries) break;
      queriesUsed++;
      const res = await client.searchInterests(q).catch(() => []);
      if (Array.isArray(res) && res.length > 0) {
        hitsForKeyword = res;
        break;
      }
    }

    let addedForKw = 0;
    for (const item of hitsForKeyword) {
      if (addedForKw >= 2 || candidates.length >= maxCandidates) break;
      if (addMatch(item, th || en)) {
        addedForKw++;
      }
    }
  }

  if (candidates.length > 0 && candidates.length < 6 && typeof client.getInterestSuggestions === "function") {
    const seedNames = candidates.slice(0, 3).map((c) => c.name);
    const suggestions = await client.getInterestSuggestions(seedNames).catch(() => []);
    for (const item of Array.isArray(suggestions) ? suggestions : []) {
      if (candidates.length >= maxCandidates) break;
      addMatch(item, "adinterestsuggestion");
    }
  }

  return candidates.slice(0, maxCandidates);
}

function getInterestSize(item) {
  const upper = Number(item?.audience_size_upper_bound || 0);
  const lower = Number(item?.audience_size_lower_bound || 0);
  return upper > 0 ? Math.round(((lower > 0 ? lower : upper) + upper) / 2) : 0;
}

/**
 * Iteratively adjust Layer-0 interests (+ optional age range) against Meta's reach estimate
 * until the midpoint falls inside [minReach, maxReach] or best effort is reached.
 */
export async function autoTuneTargeting({
  client,
  accountId,
  candidates = [],
  initialAgeMin = 22,
  initialAgeMax = 50,
  gender = 0,
  baseTargeting = null,
  narrow = null,
  countries = ["TH"],
  advantageAudience = false,
  optimizationGoal = "LINK_CLICKS",
  criteria = DEFAULT_TARGETING_CRITERIA,
  maxIterations = 6,
} = {}) {
  const c = normalizeCriteria(criteria);
  let selected = candidates.slice(0, Math.min(candidates.length, c.targetInterests));
  let ageMin = Math.max(18, Math.min(65, Number(initialAgeMin ?? 22)));
  let ageMax = Math.max(ageMin, Math.min(65, Number(initialAgeMax ?? 50)));

  const steps = [];
  let best = {
    selected: [...selected],
    ageMin,
    ageMax,
    estimate: null,
    evaluation: { status: "unknown", midpoint: null, distance: Infinity, label: "ยังไม่ประเมิน" },
  };

  for (let iter = 0; iter < maxIterations; iter++) {
    const targetingSpec = buildTargetingForEstimate({
      baseTargeting,
      interests: selected,
      narrow,
      ageMin,
      ageMax,
      gender,
      countries,
      advantageAudience,
    });

    const estimate = await client.getReachEstimate(accountId, targetingSpec, optimizationGoal);
    const evaluation = evaluateReachCriteria(estimate, c);

    steps.push({
      iteration: iter + 1,
      interestCount: selected.length,
      ageMin,
      ageMax,
      lowerBound: estimate?.lowerBound ?? null,
      upperBound: estimate?.upperBound ?? null,
      midpoint: evaluation.midpoint,
      status: evaluation.status,
      note: "",
    });

    if (
      best.estimate === null ||
      evaluation.distance < best.evaluation.distance
    ) {
      best = {
        selected: [...selected],
        ageMin,
        ageMax,
        estimate,
        evaluation,
      };
    }

    if (evaluation.status === "pass" || evaluation.status === "unknown") {
      steps[steps.length - 1].note = evaluation.status === "pass" ? "เข้าเกณฑ์แล้ว" : "ไม่มีข้อมูลประมาณการ";
      break;
    }

    const selectedIds = new Set(selected.map((s) => s.id));
    const unused = candidates.filter((cand) => !selectedIds.has(cand.id));

    if (evaluation.status === "too_narrow") {
      if (selected.length < c.maxInterests && unused.length > 0) {
        const sortedUnused = [...unused].sort(
          (a, b) => getInterestSize(b) - getInterestSize(a) || a.rank - b.rank
        );
        const pick = sortedUnused[0];
        selected.push(pick);
        steps[steps.length - 1].note = `แคบเกินเกณฑ์ → เพิ่ม "${pick.name}"`;
      } else if (unused.length > 0) {
        const smallestSel = [...selected].sort((a, b) => getInterestSize(a) - getInterestSize(b))[0];
        const largestUnused = [...unused].sort((a, b) => getInterestSize(b) - getInterestSize(a))[0];
        if (smallestSel && largestUnused && getInterestSize(largestUnused) > getInterestSize(smallestSel)) {
          selected = selected.map((item) => (item.id === smallestSel.id ? largestUnused : item));
          steps[steps.length - 1].note = `เปลี่ยน "${smallestSel.name}" เป็น "${largestUnused.name}"`;
        } else if (c.allowAgeAdjust && (ageMin > 18 || ageMax < 65)) {
          ageMin = Math.max(18, ageMin - 3);
          ageMax = Math.min(65, ageMax + 4);
          steps[steps.length - 1].note = `ขยายอายุเป็น ${ageMin}-${ageMax}`;
        } else {
          break;
        }
      } else if (c.allowAgeAdjust && (ageMin > 18 || ageMax < 65)) {
        ageMin = Math.max(18, ageMin - 3);
        ageMax = Math.min(65, ageMax + 4);
        steps[steps.length - 1].note = `ขยายอายุเป็น ${ageMin}-${ageMax}`;
      } else {
        break;
      }
    } else if (evaluation.status === "too_broad") {
      if (selected.length > c.minInterests) {
        const sortedDrop = [...selected].sort(
          (a, b) => getInterestSize(b) - getInterestSize(a) || b.rank - a.rank
        );
        const dropItem = sortedDrop[0];
        selected = selected.filter((item) => item.id !== dropItem.id);
        steps[steps.length - 1].note = `กว้างเกินเกณฑ์ → ตัด "${dropItem.name}"`;
      } else if (unused.length > 0) {
        const largestSel = [...selected].sort((a, b) => getInterestSize(b) - getInterestSize(a))[0];
        const smallestUnused = [...unused]
          .filter((u) => getInterestSize(u) > 0)
          .sort((a, b) => getInterestSize(a) - getInterestSize(b))[0];
        if (largestSel && smallestUnused && getInterestSize(smallestUnused) < getInterestSize(largestSel)) {
          selected = selected.map((item) => (item.id === largestSel.id ? smallestUnused : item));
          steps[steps.length - 1].note = `สลับ "${largestSel.name}" เป็น "${smallestUnused.name}"`;
        } else if (c.allowAgeAdjust && ageMax - ageMin > 12) {
          ageMin = Math.min(25, ageMin + 2);
          ageMax = Math.max(45, ageMax - 3);
          steps[steps.length - 1].note = `บีบช่วงอายุเป็น ${ageMin}-${ageMax}`;
        } else {
          break;
        }
      } else if (c.allowAgeAdjust && ageMax - ageMin > 12) {
        ageMin = Math.min(25, ageMin + 2);
        ageMax = Math.max(45, ageMax - 3);
        steps[steps.length - 1].note = `บีบช่วงอายุเป็น ${ageMin}-${ageMax}`;
      } else {
        break;
      }
    }
  }

  return {
    interests: best.selected.map(({ id, name, audience_size_lower_bound, audience_size_upper_bound }) => ({
      id,
      name,
      audience_size_lower_bound,
      audience_size_upper_bound,
    })),
    ageMin: best.ageMin,
    ageMax: best.ageMax,
    estimate: best.estimate,
    evaluation: best.evaluation,
    steps,
    candidatePool: candidates,
    tuned: steps.length > 1,
  };
}

/** End-to-end 3-stage AI targeting advisor: AI keywords -> Meta search -> Reach auto-tune. */
export async function runAiTargetingAdvisor({
  aiSettings = {},
  client,
  accountId,
  productName = "",
  postMessage = "",
  linkUrl = "",
  extraContext = "",
  baseTargeting = null,
  narrow = null,
  countries = ["TH"],
  advantageAudience = false,
  optimizationGoal = "LINK_CLICKS",
  criteria = DEFAULT_TARGETING_CRITERIA,
  signal,
  fetchImpl = globalThis.fetch,
} = {}) {
  const narrowEnabled = Boolean(narrow && narrow.enabled !== false);
  const excludeIds = narrowEnabled
    ? (narrow?.interests || []).map((i) => String(i.id))
    : [];

  const aiSuggestion = await suggestTargetingWithAi({
    aiSettings,
    productName,
    postMessage,
    linkUrl,
    extraContext,
    criteria,
    narrowEnabled,
    signal,
    fetchImpl,
  });

  const candidates = await resolveCandidateInterests(client, aiSuggestion.keywords, {
    excludeIds,
    maxQueries: 10,
    maxCandidates: 18,
  });

  const tuneResult = await autoTuneTargeting({
    client,
    accountId,
    candidates,
    initialAgeMin: aiSuggestion.ageMin,
    initialAgeMax: aiSuggestion.ageMax,
    gender: aiSuggestion.gender,
    baseTargeting,
    narrow,
    countries,
    advantageAudience,
    optimizationGoal,
    criteria,
  });

  return {
    ai: aiSuggestion,
    ...tuneResult,
  };
}
