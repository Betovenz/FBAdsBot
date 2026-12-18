/**
 * Shared constants, ODAX objectives, presets, and Thai/EN metadata
 * for Meta Marketing API (v21.0 - v27.0).
 */

export const DEFAULT_API_VERSION = "v25.0";
export const API_VERSIONS = ["v27.0", "v26.0", "v25.0", "v24.0", "v23.0", "v22.0", "v21.0"];

export const ODAX_OBJECTIVES = {
  OUTCOME_ENGAGEMENT: {
    key: "OUTCOME_ENGAGEMENT",
    label: "ทักแชท / การมีส่วนร่วม (Engagement)",
    shortLabel: "ทักแชท / มีส่วนร่วม",
    description: "เน้นทักแชท Messenger, WhatsApp, IG Direct, ยอดไลก์/คอมเมนต์ หรือรับชมวิดีโอ",
    destinationTypes: [
      { value: "MESSENGER", label: "Messenger (ทักแชทเพจ)" },
      { value: "ON_POST", label: "บนโพสต์ / การมีส่วนร่วม (On Ad)" },
      { value: "WHATSAPP", label: "WhatsApp" },
      { value: "INSTAGRAM_DIRECT", label: "Instagram Direct" },
    ],
    optimizationGoals: [
      { value: "CONVERSATIONS", label: "จำนวนการสนทนา (Conversations)" },
      { value: "CONVERSIONS", label: "คอนเวอร์ชันในแชท (Conversions)" },
      { value: "POST_ENGAGEMENT", label: "การมีส่วนร่วมกับโพสต์ (Post Engagement)" },
      { value: "THRUPLAY", label: "รับชมวิดีโอจนจบ (ThruPlay)" },
    ],
    defaultDestination: "MESSENGER",
    defaultGoal: "CONVERSATIONS",
    defaultCta: "MESSAGE_PAGE",
    pixelMode: "none",
  },
  OUTCOME_SALES: {
    key: "OUTCOME_SALES",
    label: "ยอดขาย / Conversion (Sales)",
    shortLabel: "ยอดขาย / Conversion",
    description: "เน้นปิดการขายผ่านเว็บไซต์ (Pixel/CAPI) หรือปิดการขายในแชท",
    destinationTypes: [
      { value: "WEBSITE", label: "เว็บไซต์ (Website + Pixel)" },
      { value: "MESSENGER", label: "Messenger (ทักแชทปิดการขาย)" },
      { value: "APP", label: "แอปพลิเคชัน (App)" },
    ],
    optimizationGoals: [
      { value: "OFFSITE_CONVERSIONS", label: "ยอดซื้อ / Conversion บนเว็บ" },
      { value: "VALUE", label: "มูลค่าการสั่งซื้อสูงสุด (Value / ROAS)" },
      { value: "CONVERSATIONS", label: "การสนทนา (Conversations)" },
      { value: "LINK_CLICKS", label: "คลิกลิงก์ (Link Clicks)" },
    ],
    defaultDestination: "WEBSITE",
    defaultGoal: "OFFSITE_CONVERSIONS",
    defaultCta: "SHOP_NOW",
    pixelMode: "required_website",
  },
  OUTCOME_LEADS: {
    key: "OUTCOME_LEADS",
    label: "เก็บรายชื่อลูกค้า (Leads)",
    shortLabel: "เก็บรายชื่อ (Leads)",
    description: "เก็บฟอร์มลงทะเบียนบน Facebook (Instant Form), เว็บไซต์ หรือแชท",
    destinationTypes: [
      { value: "ON_AD", label: "ฟอร์มบนโฆษณา (Instant Form)" },
      { value: "WEBSITE", label: "เว็บไซต์ (Website + Pixel)" },
      { value: "MESSENGER", label: "Messenger (แชทเก็บข้อมูล)" },
    ],
    optimizationGoals: [
      { value: "LEAD_GENERATION", label: "รายชื่อลูกค้าจากฟอร์ม (Lead Gen)" },
      { value: "OFFSITE_CONVERSIONS", label: "Conversion บนเว็บไซต์" },
      { value: "CONVERSATIONS", label: "การสนทนา (Conversations)" },
    ],
    defaultDestination: "ON_AD",
    defaultGoal: "LEAD_GENERATION",
    defaultCta: "SIGN_UP",
    pixelMode: "optional_website",
  },
  OUTCOME_TRAFFIC: {
    key: "OUTCOME_TRAFFIC",
    label: "ทราฟฟิก / เข้าเว็บ (Traffic)",
    shortLabel: "ทราฟฟิก (Traffic)",
    description: "ส่งคนคลิกเข้าสู่เว็บไซต์, หน้าร้านออนไลน์ หรือแชท",
    destinationTypes: [
      { value: "WEBSITE", label: "เว็บไซต์ (Website)" },
      { value: "MESSENGER", label: "Messenger" },
      { value: "WHATSAPP", label: "WhatsApp" },
    ],
    optimizationGoals: [
      { value: "LANDING_PAGE_VIEWS", label: "ยอดเข้าชมหน้า Landing Page" },
      { value: "LINK_CLICKS", label: "คลิกลิงก์ (Link Clicks)" },
      { value: "IMPRESSIONS", label: "การแสดงผล (Impressions)" },
    ],
    defaultDestination: "WEBSITE",
    defaultGoal: "LANDING_PAGE_VIEWS",
    defaultCta: "LEARN_MORE",
    pixelMode: "none",
  },
  OUTCOME_AWARENESS: {
    key: "OUTCOME_AWARENESS",
    label: "การรับรู้แบรนด์ / เข้าถึง (Awareness)",
    shortLabel: "การรับรู้ (Awareness)",
    description: "เข้าถึงกลุ่มเป้าหมายจำนวนมากด้วย CPM ต่ำ หรือเน้นการจดจำแบรนด์",
    destinationTypes: [
      { value: "UNDEFINED", label: "ไม่ระบุปลายทาง (Reach / Awareness)" },
    ],
    optimizationGoals: [
      { value: "REACH", label: "การเข้าถึงคนไม่ซ้ำ (Reach)" },
      { value: "IMPRESSIONS", label: "การแสดงผลรวม (Impressions)" },
      { value: "AD_RECALL_LIFT", label: "การจดจำโฆษณา (Ad Recall Lift)" },
      { value: "THRUPLAY", label: "รับชมวิดีโอ (ThruPlay)" },
    ],
    defaultDestination: "UNDEFINED",
    defaultGoal: "REACH",
    defaultCta: "LEARN_MORE",
    pixelMode: "none",
  },
  OUTCOME_APP_PROMOTION: {
    key: "OUTCOME_APP_PROMOTION",
    label: "โปรโมตแอป (App Promotion)",
    shortLabel: "โปรโมตแอป (App)",
    description: "เน้นยอดติดตั้งแอปพลิเคชัน หรือกิจกรรมภายในแอป",
    destinationTypes: [
      { value: "APP", label: "แอปพลิเคชัน (App Store / Play Store)" },
    ],
    optimizationGoals: [
      { value: "APP_INSTALLS", label: "ยอดติดตั้งแอป (App Installs)" },
      { value: "OFFSITE_CONVERSIONS", label: "กิจกรรมในแอป (App Events)" },
    ],
    defaultDestination: "APP",
    defaultGoal: "APP_INSTALLS",
    defaultCta: "DOWNLOAD",
    pixelMode: "none",
  },
};

export const CONVERSION_EVENTS = [
  { value: "PURCHASE", label: "Purchase (สั่งซื้อสินค้า)" },
  { value: "LEAD", label: "Lead (ลงทะเบียน/กรอกข้อมูล)" },
  { value: "ADD_TO_CART", label: "Add to Cart (หยิบใส่ตะกร้า)" },
  { value: "INITIATE_CHECKOUT", label: "Initiate Checkout (เริ่มชำระเงิน)" },
  { value: "COMPLETE_REGISTRATION", label: "Complete Registration (สมัครสมาชิก)" },
  { value: "VIEW_CONTENT", label: "View Content (ดูรายละเอียดสินค้า)" },
  { value: "CONTACT", label: "Contact (ติดต่อ)" },
];

export const CTA_TYPES = [
  { value: "MESSAGE_PAGE", label: "ส่งข้อความ (Send Message)" },
  { value: "SHOP_NOW", label: "เลือกซื้อเลย (Shop Now)" },
  { value: "LEARN_MORE", label: "เรียนรู้เพิ่มเติม (Learn More)" },
  { value: "SIGN_UP", label: "สมัครเลย (Sign Up)" },
  { value: "SEND_WHATSAPP_MESSAGE", label: "ส่งข้อความ WhatsApp" },
  { value: "CONTACT_US", label: "ติดต่อเรา (Contact Us)" },
  { value: "ORDER_NOW", label: "สั่งซื้อเลย (Order Now)" },
  { value: "GET_QUOTE", label: "ขอใบเสนอราคา (Get Quote)" },
  { value: "WATCH_MORE", label: "ดูเพิ่มเติม (Watch More)" },
  { value: "DOWNLOAD", label: "ดาวน์โหลด (Download)" },
];

export const BID_STRATEGIES = [
  { value: "LOWEST_COST_WITHOUT_CAP", label: "ปริมาณสูงสุด (Lowest Cost — แนะนำ)" },
  { value: "COST_CAP", label: "ควบคุมต้นทุนต่อผลลัพธ์ (Cost Per Result Goal)" },
  { value: "LOWEST_COST_WITH_BID_CAP", label: "กำหนดราคาประมูลสูงสุด (Bid Cap)" },
];

export const SPECIAL_AD_CATEGORIES = [
  { value: "NONE", label: "ไม่มี (โฆษณาทั่วไป)" },
  { value: "CREDIT", label: "สินเชื่อ / การเงิน (Credit)" },
  { value: "EMPLOYMENT", label: "การจ้างงาน (Employment)" },
  { value: "HOUSING", label: "อสังหาริมทรัพย์ / ที่อยู่อาศัย (Housing)" },
  { value: "ISSUES_ELECTIONS_POLITICS", label: "ประเด็นสังคม / การเมือง (Politics)" },
];

export const PLACEMENTS = {
  facebook: [
    { value: "feed", label: "Facebook Feed" },
    { value: "facebook_reels", label: "Facebook Reels" },
    { value: "story", label: "Facebook Stories" },
    { value: "marketplace", label: "Facebook Marketplace" },
    { value: "video_feeds", label: "Facebook Video Feeds" },
    { value: "search", label: "Facebook Search" },
  ],
  instagram: [
    { value: "stream", label: "Instagram Feed" },
    { value: "reels", label: "Instagram Reels" },
    { value: "story", label: "Instagram Stories" },
    { value: "explore", label: "Instagram Explore" },
  ],
  messenger: [
    { value: "messenger_inbox", label: "Messenger Inbox" },
    { value: "story", label: "Messenger Stories" },
  ],
  audience_network: [
    { value: "classic", label: "Audience Network Native/Banner" },
  ],
};

export const DATE_PRESETS = [
  { value: "today", label: "วันนี้ (Today)" },
  { value: "yesterday", label: "เมื่อวาน (Yesterday)" },
  { value: "last_3d", label: "3 วันล่าสุด" },
  { value: "last_7d", label: "7 วันล่าสุด" },
  { value: "last_14d", label: "14 วันล่าสุด" },
  { value: "last_30d", label: "30 วันล่าสุด" },
  { value: "this_month", label: "เดือนนี้" },
  { value: "maximum", label: "ทั้งหมด (Lifetime)" },
];

export const RULE_METRICS = [
  { key: "spend", label: "ค่าใช้จ่าย (Spend)", unit: "currency", nullableWhenZeroDenom: false },
  { key: "linkClicks", label: "จำนวนคลิกลิงก์ (Link Clicks)", unit: "count", nullableWhenZeroDenom: false },
  { key: "costPerLinkClick", label: "ต้นทุนต่อคลิกลิงก์ (Cost/Link Click)", unit: "currency", nullableWhenZeroDenom: true },
  { key: "impressions", label: "การแสดงผล (Impressions)", unit: "count", nullableWhenZeroDenom: false },
  { key: "clicks", label: "คลิก (Clicks)", unit: "count", nullableWhenZeroDenom: false },
  { key: "ctr", label: "CTR (%)", unit: "percent", nullableWhenZeroDenom: false },
  { key: "cpc", label: "ต้นทุนต่อคลิก (CPC)", unit: "currency", nullableWhenZeroDenom: false },
  { key: "cpm", label: "CPM (ต่อ 1,000 ครั้ง)", unit: "currency", nullableWhenZeroDenom: false },
  { key: "messages", label: "จำนวนข้อความทักแชท", unit: "count", nullableWhenZeroDenom: false },
  { key: "costPerMessage", label: "ต้นทุนต่อข้อความ", unit: "currency", nullableWhenZeroDenom: true },
  { key: "purchases", label: "จำนวนยอดซื้อ (Purchase)", unit: "count", nullableWhenZeroDenom: false },
  { key: "cpa", label: "ต้นทุนต่อยอดซื้อ (CPA)", unit: "currency", nullableWhenZeroDenom: true },
  { key: "leads", label: "จำนวนรายชื่อ (Leads)", unit: "count", nullableWhenZeroDenom: false },
  { key: "cpl", label: "ต้นทุนต่อรายชื่อ (CPL)", unit: "currency", nullableWhenZeroDenom: true },
  { key: "roas", label: "ผลตอบแทน ROAS (เท่า)", unit: "ratio", nullableWhenZeroDenom: false },
];

export const RULE_OPERATORS = [
  { value: ">", label: "มากกว่า (>)" },
  { value: ">=", label: "มากกว่าหรือเท่ากับ (>=)" },
  { value: "<", label: "น้อยกว่า (<)" },
  { value: "<=", label: "น้อยกว่าหรือเท่ากับ (<=)" },
  { value: "==", label: "เท่ากับ (==)" },
];

export const RULE_ACTIONS = [
  { value: "PAUSE", label: "ปิดโฆษณา (Pause)" },
  { value: "ACTIVATE", label: "เปิดโฆษณา (Activate)" },
  { value: "INCREASE_BUDGET_PCT", label: "เพิ่มงบประมาณ (%)" },
  { value: "DECREASE_BUDGET_PCT", label: "ลดงบประมาณ (%)" },
  { value: "SET_BUDGET", label: "ตั้งงบประมาณคงที่" },
  { value: "NOTIFY_ONLY", label: "แจ้งเตือนอย่างเดียว (ไม่แก้ไข)" },
];

export const RULE_PRESETS = [
  {
    id: "preset_traffic_kill_no_click",
    name: "ปิดแคมเปญกินเงินไม่มีคลิกลิงก์",
    level: "campaign",
    datePreset: "today",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 10 },
      { metric: "linkClicks", operator: "==", value: 0 },
    ],
    action: { type: "PAUSE" },
    cooldownMinutes: 360,
    notify: true,
  },
  {
    id: "preset_traffic_kill_high_cplc",
    name: "ปิดแคมเปญต้นทุนคลิกลิงก์แพง (>฿2.50)",
    level: "campaign",
    datePreset: "today",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 8 },
      { metric: "costPerLinkClick", operator: ">", value: 2.5 },
    ],
    action: { type: "PAUSE" },
    cooldownMinutes: 360,
    notify: true,
  },
  {
    id: "preset_traffic_strict_cplc",
    name: "คัดรอบสอง: ปิดตัวที่ต้นทุนคลิกเกิน ฿2.00",
    level: "campaign",
    datePreset: "today",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 25 },
      { metric: "costPerLinkClick", operator: ">", value: 2.0 },
    ],
    action: { type: "PAUSE" },
    cooldownMinutes: 360,
    notify: true,
  },
  {
    id: "preset_kill_no_msg",
    name: "ปิดแอดกินเงินแต่ไม่มีคนทัก",
    level: "adset",
    datePreset: "today",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 300 },
      { metric: "messages", operator: "==", value: 0 },
    ],
    action: { type: "PAUSE" },
    cooldownMinutes: 360,
    notify: true,
  },
  {
    id: "preset_kill_high_cpm_msg",
    name: "ปิดแอดต้นทุนต่อข้อความแพง",
    level: "adset",
    datePreset: "today",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 500 },
      { metric: "costPerMessage", operator: ">", value: 120 },
    ],
    action: { type: "PAUSE" },
    cooldownMinutes: 360,
    notify: true,
  },
  {
    id: "preset_scale_good_roas",
    name: "เพิ่มงบแอดยอดขาย ROAS ดี",
    level: "adset",
    datePreset: "last_3d",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 1000 },
      { metric: "roas", operator: ">=", value: 3.0 },
    ],
    action: { type: "INCREASE_BUDGET_PCT", pct: 20, maxBudget: 10000 },
    cooldownMinutes: 720,
    notify: true,
  },
  {
    id: "preset_cut_high_cpa",
    name: "ลดงบแอด CPA สูงเกินเป้า",
    level: "adset",
    datePreset: "last_3d",
    logic: "ALL",
    conditions: [
      { metric: "spend", operator: ">=", value: 1000 },
      { metric: "cpa", operator: ">", value: 350 },
    ],
    action: { type: "DECREASE_BUDGET_PCT", pct: 20, minBudget: 200 },
    cooldownMinutes: 360,
    notify: true,
  },
];

export const COUNTRIES = [
  { code: "TH", label: "ไทย (TH)" },
  { code: "LA", label: "ลาว (LA)" },
  { code: "KH", label: "กัมพูชา (KH)" },
  { code: "MM", label: "เมียนมา (MM)" },
  { code: "VN", label: "เวียดนาม (VN)" },
  { code: "MY", label: "มาเลเซีย (MY)" },
  { code: "SG", label: "สิงคโปร์ (SG)" },
  { code: "ID", label: "อินโดนีเซีย (ID)" },
  { code: "PH", label: "ฟิลิปปินส์ (PH)" },
  { code: "US", label: "สหรัฐอเมริกา (US)" },
  { code: "GB", label: "สหราชอาณาจักร (GB)" },
  { code: "JP", label: "ญี่ปุ่น (JP)" },
  { code: "AU", label: "ออสเตรเลีย (AU)" },
];

export const WEEKDAYS_TH = [
  { day: 0, short: "อา", label: "อาทิตย์" },
  { day: 1, short: "จ", label: "จันทร์" },
  { day: 2, short: "อ", label: "อังคาร" },
  { day: 3, short: "พ", label: "พุธ" },
  { day: 4, short: "พฤ", label: "พฤหัสบดี" },
  { day: 5, short: "ศ", label: "ศุกร์" },
  { day: 6, short: "ส", label: "เสาร์" },
];

export const ENGAGED_SHOPPERS_BEHAVIOR = {
  id: "6071631541183",
  name: "นักช้อปที่มีส่วนร่วม (Engaged shoppers)",
};

export const ONLINE_SHOPPING_INTEREST = {
  id: "6003052988068",
  name: "ช้อปปิ้งออนไลน์ (Online shopping)",
};

export const DEFAULT_NARROW_TARGETING = {
  enabled: true,
  interests: [ONLINE_SHOPPING_INTEREST],
  behaviors: [ENGAGED_SHOPPERS_BEHAVIOR],
};

export const AFFILIATE_BASELINE_DEFAULTS = {
  objective: "OUTCOME_TRAFFIC",
  budgetMode: "CBO",
  budgetType: "daily",
  budgetAmount: 50,
  maxCampaignBudget: 50,
  bidStrategy: "LOWEST_COST_WITHOUT_CAP",
  destinationType: "WEBSITE",
  optimizationGoal: "LINK_CLICKS",
  advantageAudience: false,
  countries: ["TH"],
  gender: 0,
  ageMin: 22,
  ageMax: 50,
  ctaType: "SHOP_NOW",
  status: "PAUSED",
  totalCampaigns: 5,
  copyNamingMode: "same",
  narrow: DEFAULT_NARROW_TARGETING,
};

export const AI_PROVIDERS = {
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    hint: "aistudio.google.com",
    defaultModel: "gemini-3.5-flash-lite",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    hint: "openrouter.ai · รวมหลายโมเดล",
    defaultModel: "google/gemini-3.5-flash-lite",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    hint: "platform.openai.com",
    defaultModel: "gpt-4o-mini",
  },
};

export const GEMINI_FALLBACK_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
];

export const OPENROUTER_SUGGESTED_MODELS = [
  "google/gemini-3.5-flash-lite",
  "google/gemini-2.5-flash",
  "openai/gpt-4o-mini",
  "anthropic/claude-sonnet-4",
  "deepseek/deepseek-chat",
];

export const OPENAI_SUGGESTED_MODELS = [
  "gpt-4o-mini",
  "gpt-4o",
  "gpt-4.1-mini",
  "gpt-4.1",
];

export const DEFAULT_TARGETING_CRITERIA = {
  minReach: 15000000,
  maxReach: 30000000,
  targetInterests: 5,
  minInterests: 5,
  maxInterests: 10,
  allowAgeAdjust: true,
};
