/**
 * Cookie-free Shopee product info fetcher & link utilities,
 * ported from VSO_ai/extension/lib/shopee.js (read-only reference).
 */

let fetchImpl = (url, opts = {}) => fetch(url, { credentials: "omit", ...opts });

export function setShopeeFetch(fn) {
  fetchImpl = fn;
}

/** Extract unique product/affiliate URLs from a multiline text block. */
export function splitProductLinks(text) {
  const out = [];
  for (const raw of String(text || "").match(/https?:\/\/[^\s"'<>]+/g) || []) {
    const clean = raw.replace(/[),.;]+$/, "");
    try {
      const parsed = new URL(clean);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      if (!out.includes(clean)) out.push(clean);
    } catch {
      // ignore invalid URLs
    }
  }
  return out;
}

export function extractShopeeUrlFromText(rawInput) {
  const text = String(rawInput || "").trim();
  const match = /(https?:\/\/[^\s"'<>]+)/.exec(text);
  if (!match) return ["", text];
  return [match[1].replace(/[),.;]+$/, "").trim(), text.slice(0, match.index).trim()];
}

export function parseShopAndItemId(url) {
  if (!url) return [null, null, null];
  let path = "";
  try {
    path = decodeURIComponent(new URL(url).pathname || "");
  } catch {
    return [null, null, null];
  }

  const m1 = /\/([^/]+)-i\.(\d+)\.(\d+)/.exec(path);
  if (m1) return [m1[2], m1[3], m1[1].replace(/-/g, " ").trim()];

  const m2 = /\/(?:product|opaanlp)\/(\d+)\/(\d+)/.exec(path);
  if (m2) return [m2[1], m2[2], null];

  const m3 = /\/(\d{5,})\/(\d{6,})/.exec(path);
  if (m3) return [m3[1], m3[2], null];

  return [null, null, null];
}

function htmlUnescape(text) {
  return String(text || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function reEscape(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractMeta(htmlText, prop) {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${reEscape(prop)}["'][^>]+content=["']([^"']+)["']`, "is"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${reEscape(prop)}["']`, "is"),
  ];
  for (const pattern of patterns) {
    const m = pattern.exec(htmlText);
    if (m) return htmlUnescape(m[1]).trim();
  }
  return "";
}

export function cleanShopeeTitle(rawTitle) {
  let t = String(rawTitle || "").trim();
  if (t.toLowerCase().startsWith("shopee thailand") || t.includes("ซื้อขายผ่านมือถือ")) return "";
  t = t.replace(/\s*\|\s*Shopee.*$/i, "");
  if (["shopee thailand", "shopee"].includes(t.toLowerCase())) return "";
  return t.trim();
}

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15";
const PREVIEW_UAS = ["WhatsApp/2.23.20.0", "Twitterbot/1.0", "TelegramBot (like TwitterBot)"];
const HIGHLIGHT_KEYS = ["ชื่อสินค้า", "วัสดุ", "สไตล์", "สี", "ขนาด", "รุ่น", "ความจุ", "กำลังไฟ", "บรรจุภัณฑ์", "เพศ"];

const PAGE_DATA_HEADERS = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "accept-language": "th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7",
  "x-api-source": "pc",
  "x-requested-with": "XMLHttpRequest",
  "x-shopee-language": "en",
  referer: "https://shopee.co.th/",
};
const PAGE_DATA_RE = /<script type="text\/mfe-initial-data"[^>]*>([\s\S]*?)<\/script>/;

export function parsePageData(html) {
  const match = PAGE_DATA_RE.exec(String(html || ""));
  if (!match) return null;
  let blob;
  try {
    blob = JSON.parse(match[1]);
  } catch {
    return null;
  }
  const cached = blob?.initialState?.DOMAIN_PDP?.data?.PDP_BFF_DATA?.cachedMap;
  const record = cached && typeof cached === "object" ? Object.values(cached)[0] : null;
  const item = record?.item;
  if (!item || typeof item !== "object") return null;

  const title = htmlUnescape(String(item.title || item.name || "")).trim();
  if (!title) return null;
  const paragraphs = (record.product_description?.paragraph_list || [])
    .filter((p) => p && p.type === 0 && p.text)
    .map((p) => p.text);
  const description = (paragraphs.join("\n") || String(item.description || "")).trim();
  const attributes = (item.attributes || [])
    .filter((a) => a && a.name && a.value)
    .map((a) => `${a.name}: ${a.value}`);
  const categories = (item.categories || item.fe_categories || [])
    .map((c) => (c && typeof c === "object" ? c.display_name : ""))
    .filter(Boolean);
  const imgKeys = Array.isArray(item.images) && item.images.length
    ? item.images
    : (record.product_images?.images || []);
  const images = [...new Set(imgKeys.filter(Boolean).map((key) =>
    String(key).startsWith("http") ? String(key) : `https://down-th.img.susercontent.com/file/${key}`))];
  return { title, description, attributes, categories, images, image: images[0] || "" };
}

async function fetchViaPageData(shopId, itemId, { signal } = {}) {
  if (!shopId || !itemId) return null;
  try {
    const resp = await fetchImpl(`https://shopee.co.th/product/${shopId}/${itemId}`, {
      headers: PAGE_DATA_HEADERS,
      redirect: "follow",
      signal,
    });
    if (resp.status !== 200 || /\/(verify|buyer\/login)\b/.test(resp.url || "")) {
      resp.body?.cancel?.();
      return null;
    }
    return parsePageData(await resp.text());
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

async function fetchViaShopeeGetPc(shopId, itemId, { signal } = {}) {
  if (!shopId || !itemId) return null;
  const headers = {
    "User-Agent": CHROME_UA,
    Accept: "application/json",
    "Accept-Language": "th-TH,th;q=0.9,en;q=0.8",
    Referer: `https://shopee.co.th/product/${shopId}/${itemId}`,
    "X-API-Source": "pc",
    "X-Shopee-Language": "th",
    "X-Requested-With": "XMLHttpRequest",
  };
  for (const endpoint of [
    "https://shopee.co.th/api/v4/pdp/get_pc",
    "https://shopee.co.th/api/v4/pdp/get_rw",
  ]) {
    try {
      const params = new URLSearchParams({ shop_id: shopId, item_id: itemId });
      const resp = await fetchImpl(`${endpoint}?${params}`, { headers, signal, redirect: "follow" });
      if (resp.status !== 200) {
        resp.body?.cancel?.();
        continue;
      }
      const payload = await resp.json();
      if (payload.error || !payload.data) continue;
      const data = payload.data;
      const item = data.item || data;
      const title = String(item.title || item.name || "").trim();
      if (!title) continue;

      const description = String(item.description || "").trim();
      const rawPrice = item.price || item.price_min || 0;
      const priceThb = rawPrice > 1000 ? Math.round((rawPrice / 100000) * 100) / 100 : rawPrice;
      const categories = (item.categories || data.categories || [])
        .filter((c) => c && typeof c === "object" && c.display_name)
        .map((c) => c.display_name);
      const attrs = [];
      for (const a of (data.product_attributes || {}).attrs || item.attributes || []) {
        if (a && typeof a === "object" && a.name && a.value) attrs.push(`${a.name}: ${a.value}`);
      }
      const imgKey = item.image || ((data.product_images || {}).images || [null])[0] || "";
      const image = imgKey.startsWith("http") ? imgKey : (imgKey ? `https://down-th.img.susercontent.com/file/${imgKey}` : "");
      return { title, description, price: priceThb, categories, attributes: attrs, image };
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return null;
}

/** Fetch product title, description, categories, and canonical URL without user cookies. */
export async function fetchShopeeProductInfo(rawInput, { signal } = {}) {
  const [url, sharePrefix] = extractShopeeUrlFromText(rawInput);
  if (!url) {
    throw new Error("ไม่พบลิงก์สินค้าที่ถูกต้อง");
  }

  let [shopId, itemId, slugTitle] = parseShopAndItemId(url);
  let title = "";
  let description = "";
  let image = "";
  let images = [];
  let price = 0;
  let categories = [];
  let attributes = [];
  let canonicalUrl = url;
  let extractionMethod = "fallback";

  if (!shopId || !itemId) {
    try {
      const rRedir = await fetchImpl(url, { headers: { "User-Agent": IPHONE_UA }, redirect: "follow", signal });
      const loc = rRedir.url && rRedir.url !== url ? rRedir.url : rRedir.headers?.get?.("location") || "";
      rRedir.body?.cancel?.();
      if (loc) {
        canonicalUrl = loc;
        const [sId, iId, sSlug] = parseShopAndItemId(loc);
        shopId = shopId || sId;
        itemId = itemId || iId;
        slugTitle = slugTitle || sSlug;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }

  if (shopId && itemId) {
    const page = await fetchViaPageData(shopId, itemId, { signal });
    if (page) {
      title = page.title;
      description = page.description;
      image = page.image || "";
      images = page.images || [];
      categories = page.categories;
      attributes = page.attributes;
      extractionMethod = "page_data";
    }
  }

  if (!title && shopId && itemId) {
    const pdp = await fetchViaShopeeGetPc(shopId, itemId, { signal });
    if (pdp && pdp.title) {
      title = pdp.title;
      description = pdp.description || "";
      image = pdp.image || image;
      price = pdp.price || 0;
      categories = pdp.categories || [];
      attributes = pdp.attributes || [];
      extractionMethod = "api/v4/pdp/get_pc";
    }
  }

  if (!title) {
    const targets = [url];
    if (shopId && itemId) {
      const bareUrl = `https://shopee.co.th/product/${shopId}/${itemId}`;
      if (!targets.includes(bareUrl)) targets.push(bareUrl);
    }
    outer: for (const probeUrl of targets) {
      for (const crawlerUa of PREVIEW_UAS) {
        try {
          const rOg = await fetchImpl(probeUrl, {
            headers: { "User-Agent": crawlerUa },
            redirect: "follow",
            signal,
          });
          const text = await rOg.text();
          if (rOg.status === 200 && (text.includes("og:title") || text.includes("<title>"))) {
            let ogTitle = extractMeta(text, "og:title") || extractMeta(text, "twitter:title");
            if (!ogTitle) {
              const mT = /<title>(.*?)<\/title>/is.exec(text);
              if (mT) ogTitle = htmlUnescape(mT[1]).trim();
            }
            ogTitle = cleanShopeeTitle(ogTitle);
            const ogDesc = extractMeta(text, "og:description") || extractMeta(text, "description");
            const ogImg = extractMeta(text, "og:image") || extractMeta(text, "og:square_image");
            const ogUrl = extractMeta(text, "og:url");
            if (ogUrl && ogUrl.includes("-i.")) {
              canonicalUrl = ogUrl;
              const [sId, iId, sSlug] = parseShopAndItemId(ogUrl);
              shopId = shopId || sId;
              itemId = itemId || iId;
              slugTitle = slugTitle || sSlug;
            }
            if (ogTitle) {
              title = ogTitle;
              description = ogDesc;
              image = image || ogImg;
              extractionMethod = "opengraph_ssr";
              break outer;
            }
          }
        } catch (error) {
          if (signal?.aborted) throw error;
        }
      }
    }
  }

  if (!title) {
    if (slugTitle) title = slugTitle;
    else if (sharePrefix) title = sharePrefix.replace(/^ลองดู\s*|\s*ในราคา.*$/g, "").trim();
  }

  const descHighlights = attributes.slice(0, 3);
  if (categories.length) descHighlights.unshift(`หมวดหมู่: ${categories.slice(-2).join(" > ")}`);
  if (description && descHighlights.length < 4) {
    for (const line of description.split(/\r?\n/)) {
      const cleanLine = line.trim().replace(/^[ \t☆✨🌼💕📣👉•-]+|[ \t☆✨🌼💕📣👉•-]+$/gu, "");
      if (cleanLine.length >= 4 && cleanLine.length <= 90 && HIGHLIGHT_KEYS.some((k) => cleanLine.includes(k))) {
        descHighlights.push(cleanLine);
        if (descHighlights.length >= 4) break;
      }
    }
  }

  return {
    input_url: url,
    canonical_url: canonicalUrl,
    extraction_method: extractionMethod,
    shop_id: shopId || "",
    item_id: itemId || "",
    price,
    title: title || "",
    description: description || "",
    description_highlights: descHighlights,
    categories,
    image: image || "",
    images: images.length ? images : (image ? [image] : []),
  };
}

/** Build a compact campaign-ready title & rich AI context from Shopee product info. */
export function summarizeProductForAi(product = {}, fallbackTitle = "") {
  const rawTitle = String(product?.title || fallbackTitle || "").trim();
  const cleaned = rawTitle
    .replace(/\[[^\]]*\]|【[^】]*】|\([^)]*\)/g, " ")
    .replace(/🔥[^🔥\s]*🔥|✅[^✅\s]*✅/g, " ")
    .replace(/^(?:ของแท้จากไทย!?|พร้อมส่ง!?|ส่งจากกทม!?|มาใหม่!?|ลดราคา!?)\s*/gi, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  let shortTitle = cleaned;
  if (shortTitle.length > 42) {
    const slice = shortTitle.slice(0, 42);
    const lastSpace = slice.lastIndexOf(" ");
    shortTitle = (lastSpace >= 18 ? slice.slice(0, lastSpace) : slice).trim();
  }

  const parts = [];
  if (rawTitle) parts.push(`ชื่อสินค้า: ${rawTitle}`);
  if (Number(product?.price) > 0) parts.push(`ราคา: ฿${product.price}`);
  if (Array.isArray(product?.description_highlights) && product.description_highlights.length > 0) {
    parts.push(product.description_highlights.join(" | "));
  } else if (product?.description) {
    parts.push(String(product.description).replace(/\s+/g, " ").slice(0, 350));
  }

  return {
    shortTitle: shortTitle || rawTitle.slice(0, 42).trim(),
    extraContext: parts.join("\n").slice(0, 500),
  };
}
