/**
 * Demo Mode (Mock Meta Marketing API) backed by chrome.storage.local
 * so users can test Ad Creation, Quick Controls, Bulk Launch, Duplicate, and Auto-Rules safely.
 */

import { ENGAGED_SHOPPERS_BEHAVIOR, ONLINE_SHOPPING_INTEREST } from "./constants.js";
import { fromMinorUnits, normalizeAccountId } from "./currency.js";
import { parseInsights } from "./metrics.js";
import { formatDuplicateCampaignName, matchPostByLink, normalizePostId } from "./payload-builder.js";
import { STORAGE_KEYS, storageGet, storageSet } from "./storage.js";

const DATE_MULTIPLIERS = {
  today: 1,
  yesterday: 0.9,
  last_3d: 2.8,
  last_7d: 6.4,
  last_14d: 12.1,
  last_30d: 24.5,
  this_month: 14.0,
  maximum: 45.0,
};

const DEMO_INTERESTS = [
  { id: "6003139266461", name: "แฟชั่นและเสื้อผ้า (Fashion & Clothing)", audience_size_lower_bound: 18000000, audience_size_upper_bound: 22000000, aliases: ["fashion", "clothing", "แฟชั่น", "เสื้อผ้า"] },
  { id: "6003349442621", name: "เครื่องสำอางและความงาม (Beauty & Cosmetics)", audience_size_lower_bound: 14000000, audience_size_upper_bound: 17500000, aliases: ["beauty", "cosmetic", "ความงาม", "เครื่องสำอาง"] },
  { id: "6003020834693", name: "การตกแต่งบ้านและเฟอร์นิเจอร์ (Home Decor)", audience_size_lower_bound: 8500000, audience_size_upper_bound: 11000000, aliases: ["home decor", "furniture", "แต่งบ้าน", "ตกแต่งบ้าน"] },
  { id: "6003107902433", name: "สุขภาพและความเป็นอยู่ที่ดี (Health & Wellness)", audience_size_lower_bound: 15000000, audience_size_upper_bound: 19000000, aliases: ["health", "wellness", "สุขภาพ"] },
  { id: "6003248105112", name: "กาแฟและคาเฟ่ (Coffee & Cafe)", audience_size_lower_bound: 9200000, audience_size_upper_bound: 11800000, aliases: ["coffee", "cafe", "กาแฟ", "คาเฟ่"] },
  { id: "6003489012334", name: "แม่และเด็ก (Parenting & Baby)", audience_size_lower_bound: 5400000, audience_size_upper_bound: 7000000, aliases: ["parenting", "baby", "แม่และเด็ก"] },
  { id: "6003599871122", name: "สัตว์เลี้ยงและสุนัขแมว (Pets & Pet Supplies)", audience_size_lower_bound: 7100000, audience_size_upper_bound: 9000000, aliases: ["pets", "dog", "cat", "สัตว์เลี้ยง"] },
  { id: "6003681234567", name: "ช้อปปิ้งออนไลน์ (Online Shopping)", audience_size_lower_bound: 24000000, audience_size_upper_bound: 29000000, aliases: ["online shopping", "ช้อปปิ้ง"] },
  { id: "6003776543210", name: "อาหารเสริมและวิตามิน (Dietary Supplements)", audience_size_lower_bound: 6200000, audience_size_upper_bound: 8100000, aliases: ["supplements", "vitamin", "อาหารเสริม", "วิตามิน"] },
  { id: "6003881122334", name: "อสังหาริมทรัพย์และการลงทุน (Real Estate)", audience_size_lower_bound: 4800000, audience_size_upper_bound: 6400000, aliases: ["real estate", "อสังหา"] },
  { id: "6003994455667", name: "รถยนต์และอุปกรณ์แต่งรถ (Automobiles)", audience_size_lower_bound: 9600000, audience_size_upper_bound: 12000000, aliases: ["automobiles", "car", "รถยนต์"] },
  { id: "6004012349876", name: "Skincare (ดูแลผิวพรรณ)", audience_size_lower_bound: 13200000, audience_size_upper_bound: 16400000, aliases: ["skin care", "skincare", "ดูแลผิว"] },
  { id: "6003052988068", name: "ช้อปปิ้งออนไลน์ (Online shopping)", audience_size_lower_bound: 24000000, audience_size_upper_bound: 29000000, aliases: ["online shopping", "ช้อปปิ้งออนไลน์"] },
  { id: "6003221100441", name: "การออกแบบภายใน (การออกแบบ)", audience_size_lower_bound: 5200000, audience_size_upper_bound: 6800000, aliases: ["interior design", "design", "ออกแบบภายใน"] },
  { id: "6003221100442", name: "ห้องน้ำ (สถาปัตยกรรม)", audience_size_lower_bound: 3900000, audience_size_upper_bound: 5100000, aliases: ["bathroom", "ห้องน้ำ"] },
  { id: "6003221100443", name: "การดูแลทำความสะอาดบ้าน (บ้านและสวน)", audience_size_lower_bound: 4500000, audience_size_upper_bound: 6200000, aliases: ["housekeeping", "home and garden", "ทำความสะอาดบ้าน", "บ้านและสวน"] },
  { id: "6003221100444", name: "คอนโดมิเนียม (อสังหาริมทรัพย์)", audience_size_lower_bound: 4100000, audience_size_upper_bound: 5500000, aliases: ["condominium", "condo", "คอนโด"] },
  { id: "6003221100445", name: "ห้องครัว (Kitchen & Cooking)", audience_size_lower_bound: 7800000, audience_size_upper_bound: 10200000, aliases: ["kitchen", "cooking", "ห้องครัว", "ทำอาหาร"] },
  { id: "6003221100446", name: "การจัดเก็บและจัดระเบียบบ้าน (Home Organization)", audience_size_lower_bound: 5600000, audience_size_upper_bound: 7400000, aliases: ["home organization", "storage", "จัดระเบียบ", "จัดเก็บ"] },
  { id: "6003221100447", name: "อุปกรณ์ปรับปรุงบ้าน (Home Improvement)", audience_size_lower_bound: 6900000, audience_size_upper_bound: 8800000, aliases: ["home improvement", "hardware", "ปรับปรุงบ้าน"] },
  { id: "6003221100448", name: "เครื่องใช้ในครัวเรือน (Household Goods)", audience_size_lower_bound: 10500000, audience_size_upper_bound: 13400000, aliases: ["household", "เครื่องใช้ในครัวเรือน", "ของใช้ในบ้าน"] },
  { id: "6003221100449", name: "อิเล็กทรอนิกส์และแก็ดเจ็ต (Consumer Electronics & Gadgets)", audience_size_lower_bound: 12000000, audience_size_upper_bound: 15200000, aliases: ["electronics", "gadgets", "แก็ดเจ็ต", "อิเล็กทรอนิกส์"] },
  { id: "6003221100450", name: "สมาร์ทโฟนและอุปกรณ์เสริม (Mobile Accessories)", audience_size_lower_bound: 13500000, audience_size_upper_bound: 16800000, aliases: ["mobile phone", "smartphone", "สมาร์ทโฟน", "มือถือ"] },
  { id: "6003221100451", name: "ออกกำลังกายและฟิตเนส (Fitness & Gym)", audience_size_lower_bound: 11200000, audience_size_upper_bound: 14500000, aliases: ["fitness", "physical fitness", "gym", "ออกกำลังกาย"] },
  { id: "6003221100452", name: "อาหารและเครื่องดื่ม (Food & Drink)", audience_size_lower_bound: 16000000, audience_size_upper_bound: 19800000, aliases: ["food", "drink", "อาหาร", "เครื่องดื่ม"] },
  { id: "6003221100453", name: "การท่องเที่ยว (Travel)", audience_size_lower_bound: 17500000, audience_size_upper_bound: 21500000, aliases: ["travel", "ท่องเที่ยว"] },
];

function serializeInterest({ id, name, audience_size_lower_bound, audience_size_upper_bound }) {
  return { id, name, audience_size_lower_bound, audience_size_upper_bound };
}

const DEMO_BEHAVIORS = [
  { id: ENGAGED_SHOPPERS_BEHAVIOR.id, name: ENGAGED_SHOPPERS_BEHAVIOR.name, audience_size_lower_bound: 18000000, audience_size_upper_bound: 24000000 },
];

function buildInitialMockDb() {
  return {
    nextId: 9001,
    accounts: [
      {
        id: "act_10012026001",
        account_id: "10012026001",
        name: "ร้านบ้านสวย Thai Shop (Demo)",
        currency: "THB",
        account_status: 1,
        amount_spent: "14852000",
        timezone_name: "Asia/Bangkok",
      },
      {
        id: "act_10012026002",
        account_id: "10012026002",
        name: "Global Beauty Store (Demo USD)",
        currency: "USD",
        account_status: 1,
        amount_spent: "412500",
        timezone_name: "Asia/Bangkok",
      },
    ],
    pages: [
      { id: "110022334403", name: "ช้อปง่ายได้ของดี", category: "Shopping & Retail" },
      { id: "110022334401", name: "บ้านสวย Living & Decor", category: "Home Decor" },
      { id: "110022334402", name: "Aura Glow Skincare TH", category: "Beauty & Cosmetic" },
    ],
    pagePosts: {
      "110022334403": [
        {
          id: "110022334403_122118036015539512",
          message: "🏠✨ จัดระเบียบห้องน้ำและครัว กล่องทิชชู่ติดผนังกันน้ำ ไม่ต้องเจาะผนัง\n👉 สั่งเลย: https://s.shopee.co.th/6L6hzvCD24",
          created_time: "2026-12-12T10:15:00+0700",
          mediaType: "video",
          videoId: "demo_vid_122118036015539512",
        },
        {
          id: "110022334403_122118036015539999",
          message: "ชั้นวางของในห้องน้ำสแตนเลส ไม่เป็นสนิม รับน้ำหนักได้ 15 กก.\n👉 พิกัด: https://s.shopee.co.th/demoShelf02",
          created_time: "2026-12-13T16:40:00+0700",
          mediaType: "photo",
          fullPicture: "https://example.com/demo-shelf.jpg",
        },
      ],
      "110022334401": [
        {
          id: "110022334401_55001122",
          message: "โปรโมชั่นชุดเครื่องนอนผ้าฝ้าย 100% ลด 40% ส่งฟรีทั่วไทย ทักแชทรับโค้ดลดเพิ่มเลย!",
          created_time: "2026-12-10T09:30:00+0700",
        },
        {
          id: "110022334401_55001129",
          message: "โซฟามินิมอล 3 ที่นั่ง ปรับเอนได้ ผ้ากันน้ำ เช็ดง่าย มีครบ 5 สี ทักขอรูปจริงได้ครับ",
          created_time: "2026-12-12T14:15:00+0700",
        },
      ],
      "110022334402": [
        {
          id: "110022334402_66002211",
          message: "เซรั่มวิตามินซีเข้มข้น 7 วันผิวกระจ่างใส ซื้อ 1 แถม 1 เฉพาะเดือนนี้!",
          created_time: "2026-12-11T11:00:00+0700",
        },
      ],
    },
    pixels: {
      act_10012026001: [
        { id: "881122334455", name: "BaanSuay Shop Pixel" },
        { id: "881122334499", name: "Landing Page Backup Pixel" },
      ],
      act_10012026002: [
        { id: "991122334400", name: "Global Beauty Shopify Pixel" },
      ],
    },
    audiences: {
      act_10012026001: [
        { id: "23851000101", name: "คนทักแชทเพจย้อนหลัง 30 วัน", subtype: "ENGAGEMENT", approximate_count_lower_bound: 18500 },
        { id: "23851000102", name: "ผู้ซื้อสินค้าบนเว็บ 90 วัน", subtype: "WEBSITE", approximate_count_lower_bound: 4200 },
        { id: "23851000103", name: "Lookalike 1% - ผู้ซื้อสินค้า", subtype: "LOOKALIKE", approximate_count_lower_bound: 620000 },
      ],
      act_10012026002: [
        { id: "23852000201", name: "Global Purchasers 180D", subtype: "WEBSITE", approximate_count_lower_bound: 12000 },
      ],
    },
    campaigns: [
      {
        id: "120210001",
        accountId: "act_10012026001",
        name: "[ทักแชท] ชุดเครื่องนอนพรีเมียม Q4",
        objective: "OUTCOME_ENGAGEMENT",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        daily_budget: null,
        lifetime_budget: null,
        created_time: "2026-12-01T08:00:00+0700",
      },
      {
        id: "120210002",
        accountId: "act_10012026001",
        name: "[ยอดขาย] เซรั่มวิตซี Pro — Website CBO",
        objective: "OUTCOME_SALES",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        daily_budget: "150000", // 1,500 THB
        lifetime_budget: null,
        created_time: "2026-12-03T10:00:00+0700",
      },
      {
        id: "120210003",
        accountId: "act_10012026001",
        name: "[ทดสอบ] โซฟามินิมอล — กลุ่มกว้าง",
        objective: "OUTCOME_ENGAGEMENT",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        daily_budget: null,
        lifetime_budget: null,
        created_time: "2026-12-09T09:00:00+0700",
      },
      {
        id: "120210004",
        accountId: "act_10012026001",
        name: "[เก็บลีด] ตัวแทนจำหน่ายทั่วประเทศ",
        objective: "OUTCOME_LEADS",
        status: "PAUSED",
        effective_status: "PAUSED",
        daily_budget: "60000", // 600 THB
        lifetime_budget: null,
        created_time: "2026-11-28T15:00:00+0700",
      },
      {
        id: "120210005",
        accountId: "act_10012026001",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        objective: "OUTCOME_TRAFFIC",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        daily_budget: "5000", // 50 THB CBO
        lifetime_budget: null,
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        special_ad_categories: [],
        created_time: "2026-12-13T09:00:00+0700",
      },
      {
        id: "120210006",
        accountId: "act_10012026001",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        objective: "OUTCOME_TRAFFIC",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        daily_budget: "5000",
        lifetime_budget: null,
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        special_ad_categories: [],
        created_time: "2026-12-13T09:01:00+0700",
      },
      {
        id: "120210007",
        accountId: "act_10012026001",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        objective: "OUTCOME_TRAFFIC",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        daily_budget: "5000",
        lifetime_budget: null,
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        special_ad_categories: [],
        created_time: "2026-12-13T09:02:00+0700",
      },
      {
        id: "120210008",
        accountId: "act_10012026001",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        objective: "OUTCOME_TRAFFIC",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        daily_budget: "5000",
        lifetime_budget: null,
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        special_ad_categories: [],
        created_time: "2026-12-13T09:03:00+0700",
      },
      {
        id: "120210009",
        accountId: "act_10012026001",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        objective: "OUTCOME_TRAFFIC",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        daily_budget: "5000",
        lifetime_budget: null,
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        special_ad_categories: [],
        created_time: "2026-12-13T09:04:00+0700",
      },
      {
        id: "120220001",
        accountId: "act_10012026002",
        name: "[Sales USD] Retargeting Cart Abandoners",
        objective: "OUTCOME_SALES",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        daily_budget: "8000", // $80
        lifetime_budget: null,
        created_time: "2026-12-04T12:00:00+0700",
      },
    ],
    adsets: [
      {
        id: "120310001",
        accountId: "act_10012026001",
        campaign_id: "120210001",
        name: "Interest: แต่งบ้าน + หญิง 25-45",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "CONVERSATIONS",
        destination_type: "MESSENGER",
        daily_budget: "50000", // 500 THB
        lifetime_budget: null,
        baseInsight: { spend: 485, impressions: 18400, reach: 14100, clicks: 412, linkClicks: 350, messages: 14, purchases: 3, revenue: 3870, leads: 0 },
      },
      {
        id: "120310002",
        accountId: "act_10012026001",
        campaign_id: "120210001",
        name: "Lookalike 1% ลูกค้าเก่า (ทักแพง)",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "CONVERSATIONS",
        destination_type: "MESSENGER",
        daily_budget: "60000", // 600 THB
        lifetime_budget: null,
        // Spend 560, Cost/Msg = 140 (>120 preset threshold!)
        baseInsight: { spend: 560, impressions: 16200, reach: 12900, clicks: 215, linkClicks: 200, messages: 4, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120310003",
        accountId: "act_10012026001",
        campaign_id: "120210002",
        name: "Broad 22-40 — ทั่วไทย (ROAS เด่น)",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "OFFSITE_CONVERSIONS",
        destination_type: "WEBSITE",
        daily_budget: "150000", // 1,500 THB
        lifetime_budget: null,
        // High ROAS (~4.2x)
        baseInsight: { spend: 1320, impressions: 42500, reach: 33200, clicks: 1180, linkClicks: 880, messages: 0, purchases: 9, revenue: 5544, leads: 0 },
      },
      {
        id: "120310004",
        accountId: "act_10012026001",
        campaign_id: "120210003",
        name: "กลุ่มกว้าง 18-65 — กินเงินไม่ทัก",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "CONVERSATIONS",
        destination_type: "MESSENGER",
        daily_budget: "40000", // 400 THB
        lifetime_budget: null,
        // Spend 390, 0 messages -> matches kill_no_msg rule!
        baseInsight: { spend: 390, impressions: 13800, reach: 11400, clicks: 145, linkClicks: 195, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120310005",
        accountId: "act_10012026001",
        campaign_id: "120210004",
        name: "เจ้าของธุรกิจ 25-55 — Instant Form",
        status: "PAUSED",
        effective_status: "PAUSED",
        optimization_goal: "LEAD_GENERATION",
        destination_type: "ON_AD",
        daily_budget: null,
        lifetime_budget: null,
        baseInsight: { spend: 0, impressions: 0, reach: 0, clicks: 0, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120310006",
        accountId: "act_10012026001",
        campaign_id: "120210005",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "LINK_CLICKS",
        destination_type: "WEBSITE",
        billing_event: "IMPRESSIONS",
        daily_budget: null,
        lifetime_budget: null,
        targeting: {
          geo_locations: { countries: ["TH"], location_types: ["home", "recent"] },
          age_min: 22,
          age_max: 50,
          targeting_automation: { advantage_audience: 0 },
          publisher_platforms: ["facebook"],
          facebook_positions: ["feed", "facebook_reels"],
          flexible_spec: [
            {
              interests: [
                { id: "6003221100441", name: "การออกแบบภายใน (การออกแบบ)" },
                { id: "6003221100442", name: "ห้องน้ำ (สถาปัตยกรรม)" },
              ],
            },
            {
              interests: [ONLINE_SHOPPING_INTEREST],
              behaviors: [ENGAGED_SHOPPERS_BEHAVIOR],
            },
          ],
        },
        baseInsight: { spend: 51.16, impressions: 1757, reach: 1670, clicks: 40, linkClicks: 36, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120310007",
        accountId: "act_10012026001",
        campaign_id: "120210006",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "LINK_CLICKS",
        destination_type: "WEBSITE",
        billing_event: "IMPRESSIONS",
        daily_budget: null,
        lifetime_budget: null,
        baseInsight: { spend: 27.43, impressions: 910, reach: 864, clicks: 16, linkClicks: 13, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120310008",
        accountId: "act_10012026001",
        campaign_id: "120210007",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "LINK_CLICKS",
        destination_type: "WEBSITE",
        billing_event: "IMPRESSIONS",
        daily_budget: null,
        lifetime_budget: null,
        baseInsight: { spend: 8.99, impressions: 282, reach: 277, clicks: 5, linkClicks: 4, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120310009",
        accountId: "act_10012026001",
        campaign_id: "120210008",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "LINK_CLICKS",
        destination_type: "WEBSITE",
        billing_event: "IMPRESSIONS",
        daily_budget: null,
        lifetime_budget: null,
        baseInsight: { spend: 8.96, impressions: 276, reach: 276, clicks: 4, linkClicks: 3, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120310010",
        accountId: "act_10012026001",
        campaign_id: "120210009",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "LINK_CLICKS",
        destination_type: "WEBSITE",
        billing_event: "IMPRESSIONS",
        daily_budget: null,
        lifetime_budget: null,
        baseInsight: { spend: 9.73, impressions: 308, reach: 303, clicks: 3, linkClicks: 2, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120320001",
        accountId: "act_10012026002",
        campaign_id: "120220001",
        name: "ATC 14D — Dynamic Offer",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        optimization_goal: "OFFSITE_CONVERSIONS",
        destination_type: "WEBSITE",
        daily_budget: "8000", // $80
        lifetime_budget: null,
        baseInsight: { spend: 64.5, impressions: 9400, reach: 6100, clicks: 312, messages: 0, purchases: 5, revenue: 295, leads: 0 },
      },
    ],
    ads: [
      {
        id: "120410001",
        accountId: "act_10012026001",
        campaign_id: "120210001",
        adset_id: "120310001",
        name: "Ad 01 — ภาพห้องนอนโทนครีม + โปร 40%",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        baseInsight: { spend: 310, impressions: 12100, reach: 9500, clicks: 295, messages: 10, purchases: 2, revenue: 2580, leads: 0 },
      },
      {
        id: "120410002",
        accountId: "act_10012026001",
        campaign_id: "120210001",
        adset_id: "120310001",
        name: "Ad 02 — วิดีโอรีวิวผ้านุ่ม",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        baseInsight: { spend: 175, impressions: 6300, reach: 4900, clicks: 117, messages: 4, purchases: 1, revenue: 1290, leads: 0 },
      },
      {
        id: "120410003",
        accountId: "act_10012026001",
        campaign_id: "120210001",
        adset_id: "120310002",
        name: "Ad 03 — โพสต์เดิม 55001122",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        baseInsight: { spend: 560, impressions: 16200, reach: 12900, clicks: 215, messages: 4, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120410004",
        accountId: "act_10012026001",
        campaign_id: "120210002",
        adset_id: "120310003",
        name: "Ad 04 — เซรั่ม 1 แถม 1",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        baseInsight: { spend: 1320, impressions: 42500, reach: 33200, clicks: 1180, messages: 0, purchases: 9, revenue: 5544, leads: 0 },
      },
      {
        id: "120410005",
        accountId: "act_10012026001",
        campaign_id: "120210003",
        adset_id: "120310004",
        name: "Ad 05 — โซฟา Test Copy A",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        baseInsight: { spend: 390, impressions: 13800, reach: 11400, clicks: 145, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120410006",
        accountId: "act_10012026001",
        campaign_id: "120210004",
        adset_id: "120310005",
        name: "Ad 06 — สมัครตัวแทน",
        status: "PAUSED",
        effective_status: "PAUSED",
        baseInsight: { spend: 0, impressions: 0, reach: 0, clicks: 0, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120410007",
        accountId: "act_10012026001",
        campaign_id: "120210005",
        adset_id: "120310006",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        creative: {
          id: "238610007",
          object_story_id: "110022334403_122118036015539512",
          call_to_action: { type: "SHOP_NOW", value: { link: "https://s.shopee.co.th/6L6hzvCD24" } },
        },
        baseInsight: { spend: 51.16, impressions: 1757, reach: 1670, clicks: 40, linkClicks: 36, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120410008",
        accountId: "act_10012026001",
        campaign_id: "120210006",
        adset_id: "120310007",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        creative: {
          id: "238610007",
          object_story_id: "110022334403_122118036015539512",
          call_to_action: { type: "SHOP_NOW", value: { link: "https://s.shopee.co.th/6L6hzvCD24" } },
        },
        baseInsight: { spend: 27.43, impressions: 910, reach: 864, clicks: 16, linkClicks: 13, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120410009",
        accountId: "act_10012026001",
        campaign_id: "120210007",
        adset_id: "120310008",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        creative: {
          id: "238610007",
          object_story_id: "110022334403_122118036015539512",
          call_to_action: { type: "SHOP_NOW", value: { link: "https://s.shopee.co.th/6L6hzvCD24" } },
        },
        baseInsight: { spend: 8.99, impressions: 282, reach: 277, clicks: 5, linkClicks: 4, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120410010",
        accountId: "act_10012026001",
        campaign_id: "120210008",
        adset_id: "120310009",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        creative: {
          id: "238610007",
          object_story_id: "110022334403_122118036015539512",
          call_to_action: { type: "SHOP_NOW", value: { link: "https://s.shopee.co.th/6L6hzvCD24" } },
        },
        baseInsight: { spend: 8.96, impressions: 276, reach: 276, clicks: 4, linkClicks: 3, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120410011",
        accountId: "act_10012026001",
        campaign_id: "120210009",
        adset_id: "120310010",
        name: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/13-12-2026",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        creative: {
          id: "238610007",
          object_story_id: "110022334403_122118036015539512",
          call_to_action: { type: "SHOP_NOW", value: { link: "https://s.shopee.co.th/6L6hzvCD24" } },
        },
        baseInsight: { spend: 9.73, impressions: 308, reach: 303, clicks: 3, linkClicks: 2, messages: 0, purchases: 0, revenue: 0, leads: 0 },
      },
      {
        id: "120420001",
        accountId: "act_10012026002",
        campaign_id: "120220001",
        adset_id: "120320001",
        name: "Ad USD 01 — Free Shipping Banner",
        status: "ACTIVE",
        effective_status: "ACTIVE",
        baseInsight: { spend: 64.5, impressions: 9400, reach: 6100, clicks: 312, messages: 0, purchases: 5, revenue: 295, leads: 0 },
      },
    ],
    creatives: [],
  };
}

async function loadDb() {
  const res = await storageGet([STORAGE_KEYS.MOCK_DB]);
  if (res[STORAGE_KEYS.MOCK_DB]) {
    return res[STORAGE_KEYS.MOCK_DB];
  }
  const db = buildInitialMockDb();
  await storageSet({ [STORAGE_KEYS.MOCK_DB]: db });
  return db;
}

async function saveDb(db) {
  await storageSet({ [STORAGE_KEYS.MOCK_DB]: db });
}

export async function resetMockDb() {
  const fresh = buildInitialMockDb();
  await saveDb(fresh);
  return fresh;
}

function scaleInsight(base, datePreset) {
  const mul = DATE_MULTIPLIERS[datePreset] || 1;
  const b = base || {};
  const scaled = {
    spend: Number(((b.spend || 0) * mul).toFixed(2)),
    impressions: Math.round((b.impressions || 0) * mul),
    reach: Math.round((b.reach || 0) * Math.min(mul, mul * 0.85 + 0.15)),
    clicks: Math.round((b.clicks || 0) * mul),
    linkClicks: Math.round((b.linkClicks || 0) * mul),
    messages: Math.round((b.messages || 0) * mul),
    purchases: Math.round((b.purchases || 0) * mul),
    revenue: Number(((b.revenue || 0) * mul).toFixed(2)),
    leads: Math.round((b.leads || 0) * mul),
  };
  return parseInsights(scaled);
}

function sumScaledInsights(items, datePreset) {
  const sum = { spend: 0, impressions: 0, reach: 0, clicks: 0, linkClicks: 0, messages: 0, purchases: 0, revenue: 0, leads: 0 };
  for (const item of items) {
    const m = scaleInsight(item.baseInsight, datePreset);
    sum.spend += m.spend;
    sum.impressions += m.impressions;
    sum.reach += m.reach;
    sum.clicks += m.clicks;
    sum.linkClicks += m.linkClicks;
    sum.messages += m.messages;
    sum.purchases += m.purchases;
    sum.revenue += m.revenue;
    sum.leads += m.leads;
  }
  return parseInsights(sum);
}

function nextEntityId(db, prefix) {
  db.nextId = (db.nextId || 9001) + 1;
  return `${prefix}${db.nextId}`;
}

export const mockApi = {
  isDemo: true,

  async verifyConnection() {
    const db = await loadDb();
    return {
      ok: true,
      mode: "demo",
      user: { id: "demo_user_001", name: "โหมดทดลอง (Demo Workspace)" },
      accountCount: db.accounts.length,
    };
  },

  async getAdAccounts() {
    const db = await loadDb();
    return db.accounts;
  },

  async getPages() {
    const db = await loadDb();
    return db.pages;
  },

  async getPagePosts(pageId) {
    const db = await loadDb();
    return db.pagePosts[String(pageId)] || [];
  },

  async findPostByLink(pageId, linkUrl, { canonicalUrl = "", existingPosts = null } = {}) {
    const posts = Array.isArray(existingPosts)
      ? existingPosts
      : await this.getPagePosts(pageId);
    return matchPostByLink(posts, linkUrl, canonicalUrl);
  },

  async getPixels(accountId) {
    const db = await loadDb();
    return db.pixels[normalizeAccountId(accountId)] || [];
  },

  async getCustomAudiences(accountId) {
    const db = await loadDb();
    return db.audiences[normalizeAccountId(accountId)] || [];
  },

  async searchInterests(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return DEMO_INTERESTS.slice(0, 6).map(serializeInterest);
    return DEMO_INTERESTS.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.aliases || []).some((alias) => alias.toLowerCase().includes(q) || q.includes(alias.toLowerCase()))
    ).map(serializeInterest);
  },

  async getInterestSuggestions(interestNames = []) {
    const existing = new Set(
      (Array.isArray(interestNames) ? interestNames : [])
        .map((s) => String(s || "").trim().toLowerCase())
        .filter(Boolean)
    );
    return DEMO_INTERESTS.filter((item) => !existing.has(item.name.toLowerCase()))
      .slice(0, 10)
      .map(serializeInterest);
  },

  async getReachEstimate(accountId, targetingSpec = {}, optimizationGoal = "LINK_CLICKS") {
    const TH_BASE = 48_000_000;
    const ageMin = Math.max(18, Math.min(65, Number(targetingSpec?.age_min ?? 18)));
    const ageMax = Math.max(ageMin, Math.min(65, Number(targetingSpec?.age_max ?? 65)));
    const ageSpan = ageMax - ageMin + 1;
    const ageFactor = Math.max(0.22, Math.min(1.0, 0.45 + (ageSpan / 48) * 0.55));

    const genders = Array.isArray(targetingSpec?.genders) ? targetingSpec.genders : [];
    const genderFactor = genders.length === 1 ? 0.52 : 1.0;

    const flex = Array.isArray(targetingSpec?.flexible_spec) ? targetingSpec.flexible_spec : [];
    const layer0Interests = Array.isArray(flex[0]?.interests) ? flex[0].interests : [];
    const hasNarrow = flex.length >= 2;
    const narrowFactor = hasNarrow ? 0.82 : 1.0;

    let rawUnion = TH_BASE;
    if (layer0Interests.length > 0) {
      let complement = 1.0;
      for (const node of layer0Interests) {
        const found = DEMO_INTERESTS.find((d) => d.id === String(node?.id));
        const midNode = found
          ? (found.audience_size_lower_bound + found.audience_size_upper_bound) / 2
          : 5_500_000;
        const p = Math.min(0.75, (midNode / TH_BASE) * 2.25);
        complement *= 1 - p;
      }
      rawUnion = TH_BASE * (1 - complement);
    }

    const mid = Math.max(100_000, rawUnion * ageFactor * genderFactor * narrowFactor);
    const round100k = (n) => Math.max(100_000, Math.round(n / 100_000) * 100_000);
    const lowerBound = round100k(mid * 0.92);
    const upperBound = Math.max(lowerBound + 100_000, round100k(mid * 1.08));

    return {
      lowerBound,
      upperBound,
      midpoint: Math.round((lowerBound + upperBound) / 2),
      ready: true,
      source: "demo_estimate",
      optimizationGoal,
    };
  },

  async searchBehaviors(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return DEMO_BEHAVIORS;
    return DEMO_BEHAVIORS.filter((item) => item.name.toLowerCase().includes(q));
  },

  async getPostDetails(pageId, postId) {
    const db = await loadDb();
    const fullId = normalizePostId(pageId, postId);
    const allPosts = Object.values(db.pagePosts || {}).flat();
    const found = allPosts.find((p) => p.id === fullId || p.id.endsWith(`_${postId}`));
    if (!found) {
      return { id: fullId, message: "", fullPicture: "", mediaType: "photo", videoId: "" };
    }
    return {
      id: found.id,
      message: found.message || "",
      fullPicture: found.fullPicture || "",
      mediaType: found.mediaType || (found.videoId ? "video" : "photo"),
      videoId: found.videoId || "",
    };
  },

  async searchLocations(query) {
    const q = String(query || "").trim().toLowerCase();
    const locs = [
      { key: "TH", name: "Thailand", type: "country", country_code: "TH" },
      { key: "2421", name: "Bangkok, Thailand", type: "city", country_code: "TH" },
      { key: "2425", name: "Chiang Mai, Thailand", type: "city", country_code: "TH" },
      { key: "2449", name: "Phuket, Thailand", type: "city", country_code: "TH" },
    ];
    return q ? locs.filter((l) => l.name.toLowerCase().includes(q)) : locs;
  },

  async listEntitiesWithInsights(accountId, level = "campaign", datePreset = "today", filter = {}) {
    const db = await loadDb();
    const actId = normalizeAccountId(accountId);
    const acc = db.accounts.find((a) => a.id === actId);
    const currency = acc?.currency || "THB";

    if (level === "campaign") {
      return db.campaigns
        .filter((c) => c.accountId === actId)
        .map((c) => {
          const childAdSets = db.adsets.filter((a) => a.campaign_id === c.id);
          return {
            id: c.id,
            level: "campaign",
            accountId: actId,
            currency,
            name: c.name,
            status: c.status,
            effectiveStatus: c.effective_status || c.status,
            objective: c.objective,
            dailyBudget: fromMinorUnits(c.daily_budget, currency),
            lifetimeBudget: fromMinorUnits(c.lifetime_budget, currency),
            metrics: sumScaledInsights(childAdSets, datePreset),
          };
        });
    }

    if (level === "adset") {
      return db.adsets
        .filter((a) => a.accountId === actId && (!filter.campaignId || a.campaign_id === filter.campaignId))
        .map((a) => ({
          id: a.id,
          level: "adset",
          accountId: actId,
          campaignId: a.campaign_id,
          currency,
          name: a.name,
          status: a.status,
          effectiveStatus: a.effective_status || a.status,
          optimizationGoal: a.optimization_goal,
          destinationType: a.destination_type,
          dailyBudget: fromMinorUnits(a.daily_budget, currency),
          lifetimeBudget: fromMinorUnits(a.lifetime_budget, currency),
          metrics: scaleInsight(a.baseInsight, datePreset),
        }));
    }

    return db.ads
      .filter((ad) =>
        ad.accountId === actId &&
        (!filter.campaignId || ad.campaign_id === filter.campaignId) &&
        (!filter.adsetId || ad.adset_id === filter.adsetId)
      )
      .map((ad) => ({
        id: ad.id,
        level: "ad",
        accountId: actId,
        campaignId: ad.campaign_id,
        adsetId: ad.adset_id,
        currency,
        name: ad.name,
        status: ad.status,
        effectiveStatus: ad.effective_status || ad.status,
        dailyBudget: null,
        lifetimeBudget: null,
        metrics: scaleInsight(ad.baseInsight, datePreset),
      }));
  },

  async uploadImage(accountId, file) {
    const name = file?.name || "demo_image.png";
    return {
      hash: `demo_img_${Date.now().toString(36)}_${name.replace(/[^a-z0-9]/gi, "").slice(0, 8)}`,
      url: "",
    };
  },

  async uploadVideo(accountId, file) {
    return {
      id: `demo_vid_${Date.now().toString(36)}`,
    };
  },

  async createCampaign(accountId, payload) {
    const db = await loadDb();
    const actId = normalizeAccountId(accountId);
    const id = nextEntityId(db, "1202");
    db.campaigns.unshift({
      id,
      accountId: actId,
      name: payload.name,
      objective: payload.objective,
      status: payload.status || "PAUSED",
      effective_status: payload.status || "PAUSED",
      daily_budget: payload.daily_budget ? String(payload.daily_budget) : null,
      lifetime_budget: payload.lifetime_budget ? String(payload.lifetime_budget) : null,
      created_time: new Date().toISOString(),
    });
    await saveDb(db);
    return { id };
  },

  async createAdSet(accountId, payload) {
    const db = await loadDb();
    const actId = normalizeAccountId(accountId);
    const id = nextEntityId(db, "1203");
    db.adsets.unshift({
      id,
      accountId: actId,
      campaign_id: payload.campaign_id,
      name: payload.name,
      status: payload.status || "PAUSED",
      effective_status: payload.status || "PAUSED",
      optimization_goal: payload.optimization_goal,
      destination_type: payload.destination_type || "",
      daily_budget: payload.daily_budget ? String(payload.daily_budget) : null,
      lifetime_budget: payload.lifetime_budget ? String(payload.lifetime_budget) : null,
      targeting: payload.targeting ? structuredClone(payload.targeting) : undefined,
      baseInsight: { spend: 0, impressions: 0, reach: 0, clicks: 0, messages: 0, purchases: 0, revenue: 0, leads: 0 },
    });
    await saveDb(db);
    return { id };
  },

  async createCreative(accountId, payload) {
    const db = await loadDb();
    const id = nextEntityId(db, "2386");
    db.creatives.unshift({ id, accountId: normalizeAccountId(accountId), ...payload });
    await saveDb(db);
    return { id };
  },

  async createAd(accountId, payload) {
    const db = await loadDb();
    const actId = normalizeAccountId(accountId);
    const parentAdSet = db.adsets.find((a) => a.id === payload.adset_id);
    const id = nextEntityId(db, "1204");
    db.ads.unshift({
      id,
      accountId: actId,
      campaign_id: parentAdSet?.campaign_id || "",
      adset_id: payload.adset_id,
      name: payload.name,
      status: payload.status || "PAUSED",
      effective_status: payload.status || "PAUSED",
      baseInsight: { spend: 0, impressions: 0, reach: 0, clicks: 0, messages: 0, purchases: 0, revenue: 0, leads: 0 },
    });
    await saveDb(db);
    return { id };
  },

  async updateEntityStatus(entityId, status) {
    const db = await loadDb();
    const targetStatus = String(status).toUpperCase();
    for (const collection of [db.campaigns, db.adsets, db.ads]) {
      const found = collection.find((item) => item.id === String(entityId));
      if (found) {
        found.status = targetStatus;
        found.effective_status = targetStatus;
        await saveDb(db);
        return { success: true };
      }
    }
    throw new Error(`ไม่พบรายการ ${entityId} ในระบบจำลอง`);
  },

  async updateEntityBudget(entityId, budgetField, minorAmount) {
    const db = await loadDb();
    for (const collection of [db.campaigns, db.adsets]) {
      const found = collection.find((item) => item.id === String(entityId));
      if (found) {
        found[budgetField] = String(minorAmount);
        await saveDb(db);
        return { success: true };
      }
    }
    throw new Error(`ไม่พบแคมเปญหรือชุดโฆษณา ${entityId} ในระบบจำลอง`);
  },

  async duplicateEntity(level, entityId, copies = 1, options = {}) {
    const db = await loadDb();
    const count = Math.max(1, Math.min(10, Number(copies) || 1));
    const namingMode = options?.namingMode || "copy_suffix";
    const baseName = options?.baseName ? String(options.baseName).trim() : "";
    const createdIds = [];

    for (let i = 1; i <= count; i++) {
      if (level === "campaign") {
        const src = db.campaigns.find((c) => c.id === entityId);
        if (!src) throw new Error(`ไม่พบแคมเปญ ${entityId}`);
        const newCampId = nextEntityId(db, "1202");
        const nextName = formatDuplicateCampaignName(
          baseName || src.name,
          i + 1,
          count + 1,
          namingMode
        );
        db.campaigns.unshift({ ...structuredClone(src), id: newCampId, name: nextName, status: "PAUSED", effective_status: "PAUSED" });
        const childAdSets = db.adsets.filter((a) => a.campaign_id === src.id);
        for (const as of childAdSets) {
          const newAsId = nextEntityId(db, "1203");
          db.adsets.unshift({ ...structuredClone(as), id: newAsId, campaign_id: newCampId, status: "PAUSED", effective_status: "PAUSED", baseInsight: {} });
          const childAds = db.ads.filter((ad) => ad.adset_id === as.id);
          for (const ad of childAds) {
            const newAdId = nextEntityId(db, "1204");
            db.ads.unshift({ ...structuredClone(ad), id: newAdId, campaign_id: newCampId, adset_id: newAsId, status: "PAUSED", effective_status: "PAUSED", baseInsight: {} });
          }
        }
        createdIds.push(newCampId);
      } else if (level === "adset") {
        const src = db.adsets.find((a) => a.id === entityId);
        if (!src) throw new Error(`ไม่พบชุดโฆษณา ${entityId}`);
        const newAsId = nextEntityId(db, "1203");
        const nextName = namingMode === "same" ? src.name : `${src.name} (Copy ${i})`;
        db.adsets.unshift({ ...structuredClone(src), id: newAsId, name: nextName, status: "PAUSED", effective_status: "PAUSED", baseInsight: {} });
        const childAds = db.ads.filter((ad) => ad.adset_id === src.id);
        for (const ad of childAds) {
          const newAdId = nextEntityId(db, "1204");
          db.ads.unshift({ ...structuredClone(ad), id: newAdId, adset_id: newAsId, status: "PAUSED", effective_status: "PAUSED", baseInsight: {} });
        }
        createdIds.push(newAsId);
      } else {
        const src = db.ads.find((ad) => ad.id === entityId);
        if (!src) throw new Error(`ไม่พบชิ้นงาน ${entityId}`);
        const newAdId = nextEntityId(db, "1204");
        const nextName = namingMode === "same" ? src.name : `${src.name} (Copy ${i})`;
        db.ads.unshift({ ...structuredClone(src), id: newAdId, name: nextName, status: "PAUSED", effective_status: "PAUSED", baseInsight: {} });
        createdIds.push(newAdId);
      }
    }

    await saveDb(db);
    return { copied_ids: createdIds };
  },

  async getCampaignBundle(campaignId) {
    const db = await loadDb();
    const camp = db.campaigns.find((c) => c.id === String(campaignId));
    if (!camp) {
      throw new Error(`ไม่พบแคมเปญ ${campaignId} ในระบบจำลอง`);
    }
    const adSets = db.adsets.filter((a) => a.campaign_id === camp.id);
    const ads = db.ads.filter((ad) => ad.campaign_id === camp.id);
    return {
      campaign: structuredClone(camp),
      adSets: structuredClone(adSets),
      ads: structuredClone(ads),
    };
  },

  async cloneCampaignAndGetChildren(campaignId) {
    const dup = await this.duplicateEntity("campaign", String(campaignId), 1);
    const newCampId = dup.copied_ids?.[0];
    if (!newCampId) {
      throw new Error("คัดลอกแคมเปญต้นแบบไม่สำเร็จ");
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
    const db = await loadDb();
    const camp = db.campaigns.find((c) => c.id === String(campaignId));
    if (!camp) throw new Error(`ไม่พบแคมเปญ ${campaignId}`);
    Object.assign(camp, structuredClone(fields));
    if (fields.status) camp.effective_status = fields.status;
    await saveDb(db);
    return { success: true };
  },

  async updateAdSet(adSetId, fields) {
    const db = await loadDb();
    const as = db.adsets.find((a) => a.id === String(adSetId));
    if (!as) throw new Error(`ไม่พบชุดโฆษณา ${adSetId}`);
    Object.assign(as, structuredClone(fields));
    if (fields.status) as.effective_status = fields.status;
    await saveDb(db);
    return { success: true };
  },

  async updateAd(adId, fields) {
    const db = await loadDb();
    const ad = db.ads.find((a) => a.id === String(adId));
    if (!ad) throw new Error(`ไม่พบโฆษณา ${adId}`);
    Object.assign(ad, structuredClone(fields));
    if (fields.status) ad.effective_status = fields.status;
    await saveDb(db);
    return { success: true };
  },
};
