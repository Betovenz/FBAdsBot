import test from "node:test";
import assert from "node:assert/strict";
import { mockApi, resetMockDb } from "../extension/lib/mock-api.js";
import {
  formatAutoCampaignName,
  matchPostByLink,
  validateQuickCloneSpec,
} from "../extension/lib/payload-builder.js";
import {
  fetchShopeeProductInfo,
  parsePageData,
  parseShopAndItemId,
  setShopeeFetch,
  splitProductLinks,
  summarizeProductForAi,
} from "../extension/lib/shopee.js";
import { clearMemoryStorage } from "../extension/lib/storage.js";

test("splitProductLinks extracts unique URLs and parseShopAndItemId parses Shopee paths", () => {
  const block = `
    https://s.shopee.co.th/6L6hzvCD24
    https://s.shopee.co.th/6L6hzvCD24
    https://shopee.co.th/กล่องทิชชู่ติดผนัง-i.123456.987654321?sp_atk=abc
  `;
  const links = splitProductLinks(block);
  assert.equal(links.length, 2);
  assert.equal(links[0], "https://s.shopee.co.th/6L6hzvCD24");

  const [shopId, itemId, slug] = parseShopAndItemId(links[1]);
  assert.equal(shopId, "123456");
  assert.equal(itemId, "987654321");
  assert.equal(slug, "กล่องทิชชู่ติดผนัง");
});

test("fetchShopeeProductInfo resolves short link redirect and extracts embedded page data without cookies", async () => {
  const html = `
    <html><head></head><body>
      <script type="text/mfe-initial-data">${JSON.stringify({
        initialState: {
          DOMAIN_PDP: {
            data: {
              PDP_BFF_DATA: {
                cachedMap: {
                  k1: {
                    item: {
                      title: "กล่องทิชชู่ติดผนัง กันน้ำ [พร้อมส่ง]",
                      description: "จัดระเบียบห้องน้ำ\nวัสดุ: พลาสติก ABS",
                      attributes: [{ name: "วัสดุ", value: "ABS" }],
                      categories: [{ display_name: "ห้องน้ำ" }],
                    },
                    product_description: { paragraph_list: [{ type: 0, text: "ติดผนังไม่ต้องเจาะ" }] },
                  },
                },
              },
            },
          },
        },
      })}</script>
    </body></html>
  `;

  assert.equal(parsePageData(html)?.title, "กล่องทิชชู่ติดผนัง กันน้ำ [พร้อมส่ง]");

  setShopeeFetch(async (url) => {
    if (String(url).includes("s.shopee.co.th")) {
      return {
        status: 200,
        url: "https://shopee.co.th/product/555111/999222333",
        headers: new Map(),
        body: { cancel() {} },
      };
    }
    return new Response(html, { status: 200 });
  });

  const info = await fetchShopeeProductInfo("https://s.shopee.co.th/6L6hzvCD24");
  assert.equal(info.shop_id, "555111");
  assert.equal(info.item_id, "999222333");
  assert.equal(info.extraction_method, "page_data");
  assert.ok(info.title.includes("กล่องทิชชู่ติดผนัง"));

  const summary = summarizeProductForAi(info);
  assert.equal(summary.shortTitle, "กล่องทิชชู่ติดผนัง กันน้ำ");
  assert.ok(summary.extraContext.includes("หมวดหมู่: ห้องน้ำ"));
});

test("matchPostByLink and mockApi.findPostByLink locate the exact Facebook post by Shopee link", async () => {
  clearMemoryStorage();
  await resetMockDb();

  const match1 = await mockApi.findPostByLink("110022334403", "https://s.shopee.co.th/6L6hzvCD24");
  assert.equal(match1?.post?.id, "110022334403_122118036015539512");

  const match2 = await mockApi.findPostByLink("110022334403", "https://s.shopee.co.th/demoShelf02");
  assert.equal(match2?.post?.id, "110022334403_122118036015539999");

  const noMatch = matchPostByLink(
    [{ id: "p1", message: "โพสต์ทั่วไปไม่มีลิงก์" }],
    "https://s.shopee.co.th/nonexistent99"
  );
  assert.equal(noMatch, null);
});

test("validateQuickCloneSpec enforces maxCampaignBudget 50 THB cap and formatAutoCampaignName formats suffixes", () => {
  const baseSpec = {
    launchMethod: "clone_baseline",
    baselineCampaignId: "120210005",
    pageId: "110022334403",
    baseName: "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/14-12-2026",
    existingPostId: "110022334403_122118036015539512",
    ctaType: "SHOP_NOW",
    linkUrl: "https://s.shopee.co.th/6L6hzvCD24",
    ageMin: 22,
    ageMax: 50,
    dailyBudget: 80,
    maxCampaignBudget: 50,
  };

  const tooHigh = validateQuickCloneSpec(baseSpec);
  assert.equal(tooHigh.valid, false);
  assert.ok(tooHigh.errors.some((e) => e.includes("50")));

  const okSpec = validateQuickCloneSpec({ ...baseSpec, dailyBudget: 50 });
  assert.equal(okSpec.valid, true);

  assert.equal(
    formatAutoCampaignName("กล่องทิชชู่ติดผนัง กันน้ำ", "/1DEC26FBRAD/{date}", "14-12-2026"),
    "กล่องทิชชู่ติดผนัง กันน้ำ/1DEC26FBRAD/14-12-2026"
  );
});
