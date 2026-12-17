/**
 * Real Meta Graph / Marketing API Client + Demo Mode factory.
 */

import { DEFAULT_API_VERSION } from "./constants.js";
import { fromMinorUnits, normalizeAccountId } from "./currency.js";
import { parseInsights } from "./metrics.js";
import { mockApi } from "./mock-api.js";
import { formatDuplicateCampaignName, matchPostByLink, normalizePostId } from "./payload-builder.js";

const GRAPH_BASE = "https://graph.facebook.com";

export class MetaApiError extends Error {
  constructor(message, { code, subcode, status, userTitle, userMsg, raw } = {}) {
    super(message);
    this.name = "MetaApiError";
    this.code = code;
    this.subcode = subcode;
    this.status = status;
    this.userTitle = userTitle;
    this.userMsg = userMsg;
    this.raw = raw;
  }
}

export function formatMetaError(errObj = {}, httpStatus = 400) {
  const code = errObj.code;
  const subcode = errObj.error_subcode;
  const userTitle = errObj.error_user_title || "";
  const userMsg = errObj.error_user_msg || "";
  const rawMsg = errObj.message || "เกิดข้อผิดพลาดในการเชื่อมต่อ Meta API";

  let prefix = "";
  if (code === 190) {
    prefix = "Access Token หมดอายุหรือไม่ถูกต้อง กรุณาสร้าง Token ใหม่ในหน้าตั้งค่า";
  } else if (code === 200 || code === 10) {
    prefix = "สิทธิ์ของ Token ไม่เพียงพอ (ต้องมี ads_management, ads_read, pages_read_engagement)";
  } else if (code === 17 || code === 80004 || code === 613) {
    prefix = "เรียกใช้งาน API ถี่เกินโควตาชั่วคราว (Rate Limit) กรุณารอสักครู่แล้วลองใหม่";
  } else if (code === 100) {
    prefix = "พารามิเตอร์ที่ส่งไม่ถูกต้อง";
  } else if (code === 2446) {
    prefix = "ข้อมูลกลุ่มเป้าหมายหรือ Custom Audience ไม่รองรับ";
  }

  const detail = [userTitle, userMsg].filter(Boolean).join(": ") || rawMsg;
  const full = prefix ? `${prefix} — ${detail}` : detail;
  return new MetaApiError(`${full} (Code: ${code ?? httpStatus})`, {
    code,
    subcode,
    status: httpStatus,
    userTitle,
    userMsg,
    raw: errObj,
  });
}

export function createMetaApiClient(settings) {
  const token = String(settings?.accessToken || "").trim();
  const apiVersion = String(settings?.apiVersion || DEFAULT_API_VERSION).trim();

  async function request(path, { method = "GET", params = null, jsonBody = null, formData = null } = {}) {
    if (!token) {
      throw new MetaApiError("ยังไม่ได้ใส่ Meta Access Token กรุณาตั้งค่าหรือสลับไปใช้ Demo Mode");
    }

    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${GRAPH_BASE}/${apiVersion}${cleanPath}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== "") {
          url.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
        }
      }
    }

    const headers = {
      Authorization: `Bearer ${token}`,
    };
    const fetchOpts = { method, headers };

    if (formData) {
      fetchOpts.body = formData;
    } else if (jsonBody !== null) {
      headers["Content-Type"] = "application/json";
      fetchOpts.body = JSON.stringify(jsonBody);
    }

    const res = await fetch(url.toString(), fetchOpts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
      throw formatMetaError(data?.error || { message: `HTTP ${res.status}` }, res.status);
    }
    return data;
  }

  async function fetchAllPages(path, params = {}, maxPages = 5) {
    const items = [];
    let page = await request(path, { method: "GET", params });
    if (Array.isArray(page.data)) items.push(...page.data);

    let count = 1;
    let nextUrl = page?.paging?.next;
    while (nextUrl && count < maxPages) {
      const res = await fetch(nextUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) break;
      if (Array.isArray(data.data)) items.push(...data.data);
      nextUrl = data?.paging?.next;
      count++;
    }
    return items;
  }

  return {
    isDemo: false,

    async verifyConnection() {
      const me = await request("/me", { params: { fields: "id,name" } });
      const accounts = await this.getAdAccounts();
      return {
        ok: true,
        mode: "live",
        user: me,
        accountCount: accounts.length,
      };
    },

    async getAdAccounts() {
      return fetchAllPages("/me/adaccounts", {
        fields: "id,account_id,name,currency,account_status,amount_spent,timezone_name",
        limit: 100,
      });
    },

    async getPages() {
      return fetchAllPages("/me/accounts", {
        fields: "id,name,category",
        limit: 100,
      });
    },

    async getPagePosts(pageId, options = {}) {
      const limit = Number(options?.limit || 50);
      const maxPages = limit > 50 ? 2 : 1;
      return fetchAllPages(`/${pageId}/published_posts`, {
        fields: "id,message,created_time,permalink_url,attachments{url,unshimmed_url,target{url}}",
        limit: Math.min(100, limit),
      }, maxPages);
    },

    async findPostByLink(pageId, linkUrl, { canonicalUrl = "", existingPosts = null } = {}) {
      const posts = Array.isArray(existingPosts)
        ? existingPosts
        : await this.getPagePosts(pageId, { limit: 100 });
      return matchPostByLink(posts, linkUrl, canonicalUrl);
    },

    async getPixels(accountId) {
      const actId = normalizeAccountId(accountId);
      return fetchAllPages(`/${actId}/adspixels`, {
        fields: "id,name,last_fired_time",
        limit: 50,
      }, 2);
    },

    async getCustomAudiences(accountId) {
      const actId = normalizeAccountId(accountId);
      return fetchAllPages(`/${actId}/customaudiences`, {
        fields: "id,name,subtype,approximate_count_lower_bound",
        limit: 100,
      }, 3);
    },

    async searchInterests(query) {
      const q = String(query || "").trim();
      if (!q) return [];
      const res = await request("/search", {
        params: {
          type: "adinterest",
          q,
          limit: 20,
          locale: "th_TH",
        },
      });
      return res.data || [];
    },

    async searchBehaviors(query) {
      const q = String(query || "").trim().toLowerCase();
      const res = await request("/search", {
        params: {
          type: "adTargetingCategory",
          class: "behaviors",
          locale: "th_TH",
        },
      });
      const list = res.data || [];
      return q ? list.filter((b) => String(b.name || "").toLowerCase().includes(q)) : list.slice(0, 25);
    },

    async getPostDetails(pageId, postId) {
      const fullId = normalizePostId(pageId, postId);
      const data = await request(`/${fullId}`, {
        params: {
          fields: "id,message,full_picture,attachments{media_type,media,target{id}}",
        },
      });
      const firstAttachment = data?.attachments?.data?.[0];
      const mediaType = firstAttachment?.media_type || "photo";
      const videoId = mediaType === "video" ? (firstAttachment?.target?.id || "") : "";
      return {
        id: data.id || fullId,
        message: data.message || "",
        fullPicture: data.full_picture || firstAttachment?.media?.image?.src || "",
        mediaType,
        videoId,
      };
    },

    async searchLocations(query) {
      const q = String(query || "").trim();
      if (!q) return [];
      const res = await request("/search", {
        params: {
          type: "adgeolocation",
          q,
          location_types: JSON.stringify(["country", "region", "city"]),
          limit: 15,
        },
      });
      return res.data || [];
    },

    async getInterestSuggestions(interestNames = []) {
      const names = (Array.isArray(interestNames) ? interestNames : [])
        .map((s) => String(s || "").trim())
        .filter(Boolean)
        .slice(0, 5);
      if (names.length === 0) return [];
      const res = await request("/search", {
        params: {
          type: "adinterestsuggestion",
          interest_list: JSON.stringify(names),
          limit: 20,
          locale: "th_TH",
        },
      });
      return res.data || [];
    },

    async getReachEstimate(accountId, targetingSpec, optimizationGoal = "LINK_CLICKS") {
      const actId = normalizeAccountId(accountId);
      const specJson = JSON.stringify(targetingSpec || {});

      try {
        const res = await request(`/${actId}/delivery_estimate`, {
          params: {
            targeting_spec: specJson,
            optimization_goal: optimizationGoal || "LINK_CLICKS",
          },
        });
        const row = Array.isArray(res?.data) ? res.data[0] : res?.data;
        const upper = Number(row?.estimate_mau_upper_bound);
        const lowerRaw = Number(row?.estimate_mau_lower_bound);
        if (Number.isFinite(upper) && upper > 0) {
          const lower = Number.isFinite(lowerRaw) && lowerRaw > 0 ? Math.min(lowerRaw, upper) : upper;
          return {
            lowerBound: lower,
            upperBound: upper,
            midpoint: Math.round((lower + upper) / 2),
            ready: row?.estimate_ready !== false,
            source: "delivery_estimate",
          };
        }
      } catch {
        // Fallback to /reachestimate below
      }

      try {
        const res = await request(`/${actId}/reachestimate`, {
          params: { targeting_spec: specJson },
        });
        const d = res?.data || res || {};
        const users = Number(d.users);
        const upperRaw = Number(d.users_upper_bound);
        const lowerRaw = Number(d.users_lower_bound);
        const upper = Number.isFinite(upperRaw) && upperRaw > 0 ? upperRaw : users;
        const lower = Number.isFinite(lowerRaw) && lowerRaw > 0 ? lowerRaw : upper;
        if (Number.isFinite(upper) && upper > 0) {
          const safeLower = Math.min(lower, upper);
          return {
            lowerBound: safeLower,
            upperBound: upper,
            midpoint: Math.round((safeLower + upper) / 2),
            ready: true,
            source: "reachestimate",
          };
        }
      } catch {
        // Return unavailable sentinel
      }

      return {
        lowerBound: null,
        upperBound: null,
        midpoint: null,
        ready: false,
        source: "unavailable",
      };
    },

    async listEntitiesWithInsights(accountId, level = "campaign", datePreset = "today", filter = {}) {
      const actId = normalizeAccountId(accountId);
      const accounts = await this.getAdAccounts().catch(() => []);
      const acc = accounts.find((a) => a.id === actId);
      const currency = acc?.currency || "THB";

      const edge = level === "campaign" ? "campaigns" : (level === "adset" ? "adsets" : "ads");
      const fieldsByLevel = {
        campaign: "id,name,status,effective_status,objective,daily_budget,lifetime_budget,created_time",
        adset: "id,name,status,effective_status,campaign_id,optimization_goal,destination_type,daily_budget,lifetime_budget,start_time,end_time",
        ad: "id,name,status,effective_status,campaign_id,adset_id,created_time",
      };

      const filtering = [];
      if (filter.campaignId) {
        filtering.push({ field: "campaign.id", operator: "IN", value: [String(filter.campaignId)] });
      }
      if (filter.adsetId) {
        filtering.push({ field: "adset.id", operator: "IN", value: [String(filter.adsetId)] });
      }

      const entityParams = {
        fields: fieldsByLevel[level] || fieldsByLevel.campaign,
        limit: 150,
      };
      if (filtering.length > 0) {
        entityParams.filtering = JSON.stringify(filtering);
      }

      const insightParams = {
        level,
        date_preset: datePreset,
        fields: "campaign_id,adset_id,ad_id,spend,impressions,reach,clicks,ctr,cpc,cpm,actions,action_values,cost_per_action_type,purchase_roas",
        limit: 500,
      };
      if (filtering.length > 0) {
        insightParams.filtering = JSON.stringify(filtering);
      }

      const [entities, insights] = await Promise.all([
        fetchAllPages(`/${actId}/${edge}`, entityParams, 3),
        fetchAllPages(`/${actId}/insights`, insightParams, 3).catch(() => []),
      ]);

      const idKey = level === "campaign" ? "campaign_id" : (level === "adset" ? "adset_id" : "ad_id");
      const insightMap = new Map();
      for (const row of insights) {
        if (row && row[idKey]) {
          insightMap.set(String(row[idKey]), parseInsights(row));
        }
      }

      return entities.map((item) => ({
        id: item.id,
        level,
        accountId: actId,
        campaignId: item.campaign_id || undefined,
        adsetId: item.adset_id || undefined,
        currency,
        name: item.name,
        status: item.status,
        effectiveStatus: item.effective_status || item.status,
        objective: item.objective,
        optimizationGoal: item.optimization_goal,
        destinationType: item.destination_type,
        dailyBudget: fromMinorUnits(item.daily_budget, currency),
        lifetimeBudget: fromMinorUnits(item.lifetime_budget, currency),
        metrics: insightMap.get(String(item.id)) || parseInsights(null),
      }));
    },

    async uploadImage(accountId, file) {
      const actId = normalizeAccountId(accountId);
      const fd = new FormData();
      fd.append("source", file, file.name || "ad-image.png");
      const data = await request(`/${actId}/adimages`, { method: "POST", formData: fd });
      const imagesObj = data?.images || {};
      const firstKey = Object.keys(imagesObj)[0];
      if (!firstKey || !imagesObj[firstKey]?.hash) {
        throw new MetaApiError("อัปโหลดรูปภาพสำเร็จแต่ไม่ได้รับ Image Hash จาก Meta");
      }
      return {
        hash: imagesObj[firstKey].hash,
        url: imagesObj[firstKey].url || "",
      };
    },

    async uploadVideo(accountId, file, title = "FBAdsBot Video") {
      const actId = normalizeAccountId(accountId);
      const fd = new FormData();
      fd.append("source", file, file.name || "ad-video.mp4");
      fd.append("title", title);
      const data = await request(`/${actId}/advideos`, { method: "POST", formData: fd });
      if (!data?.id) {
        throw new MetaApiError("อัปโหลดวิดีโอไม่สำเร็จ ไม่พบ Video ID");
      }
      return { id: data.id };
    },

    async createCampaign(accountId, payload) {
      const actId = normalizeAccountId(accountId);
      return request(`/${actId}/campaigns`, { method: "POST", jsonBody: payload });
    },

    async createAdSet(accountId, payload) {
      const actId = normalizeAccountId(accountId);
      return request(`/${actId}/adsets`, { method: "POST", jsonBody: payload });
    },

    async createCreative(accountId, payload) {
      const actId = normalizeAccountId(accountId);
      return request(`/${actId}/adcreatives`, { method: "POST", jsonBody: payload });
    },

    async createAd(accountId, payload) {
      const actId = normalizeAccountId(accountId);
      return request(`/${actId}/ads`, { method: "POST", jsonBody: payload });
    },

    async updateEntityStatus(entityId, status) {
      return request(`/${entityId}`, {
        method: "POST",
        jsonBody: { status: String(status).toUpperCase() },
      });
    },

    async updateEntityBudget(entityId, budgetField, minorAmount) {
      return request(`/${entityId}`, {
        method: "POST",
        jsonBody: { [budgetField]: String(minorAmount) },
      });
    },

    async duplicateEntity(level, entityId, copies = 1, options = {}) {
      const count = Math.max(1, Math.min(10, Number(copies) || 1));
      const namingMode = options?.namingMode || "copy_suffix";
      const baseName = options?.baseName ? String(options.baseName).trim() : "";
      const createdIds = [];
      for (let i = 0; i < count; i++) {
        const renameOptions = (namingMode === "same" || namingMode === "numbered")
          ? { rename_strategy: "NO_RENAME" }
          : { rename_suffix: count === 1 ? " - สำเนา" : ` - สำเนา ${i + 1}` };
        const res = await request(`/${entityId}/copies`, {
          method: "POST",
          jsonBody: {
            deep_copy: true,
            status_option: "PAUSED",
            rename_options: renameOptions,
          },
        });
        const copiedId =
          res?.copied_campaign_id ||
          res?.copied_adset_id ||
          res?.copied_ad_id ||
          res?.id ||
          "";
        if (copiedId) {
          createdIds.push(copiedId);
          if (level === "campaign" && baseName && (namingMode === "numbered" || namingMode === "same")) {
            const targetName = formatDuplicateCampaignName(baseName, i + 2, count + 1, namingMode);
            await this.updateCampaign(copiedId, { name: targetName }).catch(() => {});
          }
        }
      }
      return { copied_ids: createdIds };
    },

    async getCampaignBundle(campaignId) {
      const [campaign, adSets, ads] = await Promise.all([
        request(`/${campaignId}`, {
          params: {
            fields: "id,name,objective,status,daily_budget,lifetime_budget,bid_strategy,special_ad_categories",
          },
        }),
        fetchAllPages(`/${campaignId}/adsets`, {
          fields: "id,name,status,targeting,optimization_goal,destination_type,billing_event,daily_budget,lifetime_budget",
          limit: 20,
        }, 1),
        fetchAllPages(`/${campaignId}/ads`, {
          fields: "id,name,status,adset_id,creative{id,name,object_story_id,effective_object_story_id,object_story_spec}",
          limit: 20,
        }, 1),
      ]);
      return { campaign, adSets, ads };
    },

    async cloneCampaignAndGetChildren(campaignId) {
      const dup = await this.duplicateEntity("campaign", String(campaignId), 1);
      const newCampId = dup.copied_ids?.[0];
      if (!newCampId) {
        throw new MetaApiError("คัดลอกแคมเปญต้นแบบไม่สำเร็จ (ไม่ได้รับ ID ใหม่จาก Meta)");
      }
      const bundle = await this.getCampaignBundle(newCampId);
      return {
        campaignId: newCampId,
        campaign: bundle.campaign,
        adSets: bundle.adSets,
        ads: bundle.ads,
      };
    },

    async updateCampaign(campaignId, fields) {
      return request(`/${campaignId}`, {
        method: "POST",
        jsonBody: fields,
      });
    },

    async updateAdSet(adSetId, fields) {
      return request(`/${adSetId}`, {
        method: "POST",
        jsonBody: fields,
      });
    },

    async updateAd(adId, fields) {
      return request(`/${adId}`, {
        method: "POST",
        jsonBody: fields,
      });
    },
  };
}

export function getAdsClient(settings) {
  if (!settings || settings.mode !== "live") {
    return mockApi;
  }
  return createMetaApiClient(settings);
}
