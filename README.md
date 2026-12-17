# FB Ads Bot — Chrome Extension สร้างและควบคุมโฆษณา Facebook

Chrome Extension (Manifest V3) สำหรับสร้างแอด, ควบคุมเปิด–ปิด/ปรับงบ/ทำซ้ำ และตั้งบอทกฎอัตโนมัติ (Auto-Rules & Dayparting) ผ่าน **Meta Marketing API** (ฟรี ไม่มีค่าเรียก API) บน **Chrome Side Panel** ใช้งานคู่กับหน้า Facebook Ads Manager ได้ทันที

---

## ความสามารถหลัก

1. **ควบคุมแอด (Control Dashboard)**
   - ดูสถิติแบบแยก **Campaign / Ad Set / Ad** พร้อมตัวเลือกช่วงเวลา (`วันนี้`, `7 วัน`, `30 วัน` ฯลฯ)
   - คำนวณ KPI อัตโนมัติ: **Spend, ข้อความทักแชท, ต้นทุน/ข้อความ, ยอดซื้อ (Purchase), CPA, ROAS, CTR, CPC**
   - เปิด–ปิดด่วน, ปรับงบประมาณ, ทำซ้ำ (Duplicate), เจาะดูลำดับชั้น (Drill-down) และสั่งงานแบบกลุ่ม (Bulk Actions)
   - ตรวจจับบัญชีจากแท็บ Ads Manager ที่เปิดอยู่ (`?act=...`) เพื่อสลับบัญชีใน 1 คลิก

2. **สร้างแอด 2 โหมด: ยิงด่วนจากต้นแบบ (Quick Affiliate) & สร้างเต็มรูปแบบ (3 ชั้น + Bulk)**
   - **โหมดยิงด่วนจากต้นแบบ (Quick Affiliate — แนะนำสำหรับสายยิงซ้ำสูตรเดิม):**
     - **คัดลอกจากแคมเปญต้นแบบ (Clone)** เพื่อคงค่าเดิมทั้งหมด (เช่น Traffic CBO ฿50, Manual Placements, Ad Transparency, IG=Page, Attribution) แล้วแก้ไขเฉพาะ **5 จุดที่เปลี่ยน** ได้แก่ ชื่อแคมเปญ/ชุด/แอด, โพสต์เดิมบนเพจ, ปุ่ม CTA + ลิงก์ปลายทาง, กลุ่มเป้าหมายแบบละเอียดชั้นที่ 1 (ผู้ที่ตรงกับ), และช่วงอายุ พร้อมล็อกตัวกรองชั้นที่ 2 (`ช้อปปิ้งออนไลน์` + `นักช้อปที่มีส่วนร่วม`)
     - รองรับ **สร้าง 1 ต้นฉบับ + ทำซ้ำ 4 ชุดอัตโนมัติ (รวม 5 แคมเปญ/สินค้า หรือปรับ 1–10 ชุดได้)**, เลือกรูปแบบชื่อชุดสำเนา, **คิวยิงหลายสินค้า**, และ **บันทึกชุดความสนใจ**
     - มีโหมด **สร้างใหม่จากสูตร Traffic CBO ฿50** และระบบสร้าง Creative สำรองอัตโนมัติกรณี Meta API ปฏิเสธการแทรกปุ่ม CTA บนโพสต์เดิม
   - **โหมดเต็มรูปแบบ (3 ชั้น + Bulk):**
     - **Campaign:** เป้าหมาย ODAX ครบ 6 แบบ (`OUTCOME_ENGAGEMENT`, `OUTCOME_SALES`, `OUTCOME_LEADS`, `OUTCOME_TRAFFIC`, `OUTCOME_AWARENESS`, `OUTCOME_APP_PROMOTION`), งบ CBO / ABO, Bid Strategy, Special Ad Categories
     - **Ad Set & Targeting:** ค้นหา Interests ผ่าน API, ตัวกรองชั้นที่ 2 (`และยังต้องตรงกับ`), Custom/Lookalike Audience, Exclude Audience, เลือกประเทศ/อายุ/เพศ, Advantage+ Audience, ตำแหน่งจัดวาง (Placement) อัตโนมัติหรือเลือกเอง, Pixel + Conversion Event
     - **Creative:** โพสต์เดิมบนเพจ (+ ปุ่ม CTA และลิงก์), อัปโหลดรูปภาพ/วิดีโอใหม่, ข้อความต้อนรับ Messenger, UTM tags, บันทึก/โหลด Template และ Bulk Matrix

3. **บอทเฝ้าแอดอัตโนมัติ & ตั้งเวลา (Auto-Rules & Dayparting)**
   - รันเช็กเบื้องหลังอัตโนมัติด้วย `chrome.alarms` (ทุก 5–60 นาที) แม้ไม่ได้เปิด Side Panel ค้างไว้
   - กฎสำเร็จรูป 1-Click สำหรับทั้ง **สาย Traffic/Affiliate 5 ชุด** (ปิดแคมเปญกินเงินไม่มีคลิกลิงก์, ปิดแคมเปญต้นทุนคลิกลิงก์แพง >฿2.50 / >฿2.00) และสายทักแชท/ยอดขาย (ปิดแอดกินเงินไม่ทัก, ปิดแอดทักแพง, เพิ่มงบ ROAS ดี, ลดงบ CPA สูง)
   - รองรับ Cooldown, ทดสอบจำลองก่อนใช้งานจริง (**Dry Run**), และตั้งเวลาเปิด–ปิดรายวัน/รายชั่วโมง (**Dayparting**)
   - แจ้งเตือนผ่าน Chrome Notification, Telegram Bot และ Webhook (HTTPS)

4. **Demo Mode ในตัว**
   - ทดลองสร้างแอด, ปรับงบ, ทำซ้ำ และกดทดสอบกฎอัตโนมัติได้ทันทีโดยไม่ต้องต่อบัญชีจริง

---

## วิธีติดตั้งเข้า Google Chrome (Load Unpacked)

1. เปิด Google Chrome แล้วไปที่ `chrome://extensions/`
2. เปิดสวิตช์ **Developer mode (โหมดนักพัฒนาซอฟต์แวร์)** มุมขวาบน
3. กดปุ่ม **Load unpacked (โหลดส่วนขยายที่แตกไฟล์แล้ว)**
4. เลือกโฟลเดอร์ `C:\Users\Betovenz\Documents\Test\FBAdsBot\extension`
5. กดปักหมุดไอคอน **FB Ads Bot** บนแถบเครื่องมือ แล้วคลิกเพื่อเปิด **Side Panel**

---

## วิธีเชื่อมต่อ Meta Marketing API (ฟรี สำหรับบัญชีตัวเอง)

1. เข้า [Meta for Developers](https://developers.facebook.com/) → **My Apps → Create App** → เลือกประเภท Business/Other → เพิ่มผลิตภัณฑ์ **Marketing API**
2. เข้า [Meta Business Settings](https://business.facebook.com/settings) → **Users → System Users** → กดเพิ่ม System User (บทบาท Admin)
3. กด **Assign Assets** เพื่อผูก Ad Account (Full Control) และ Facebook Page ที่ต้องการใช้งาน
4. กด **Generate New Token** → เลือก App ที่สร้าง → ติ๊กสิทธิ์:
   - `ads_management`
   - `ads_read`
   - `pages_read_engagement`
   - `business_management`
5. นำ Token มาวางในแท็บ **ตั้งค่า (Settings)** ของ Extension, สลับโหมดเป็น **Live Mode** แล้วกด **ทดสอบการเชื่อมต่อ**

---

## การทดสอบโค้ด (Automated Tests)

รันคำสั่งทดสอบ Unit & Integration Tests ด้วย Node.js (v20+):

```bash
npm test
```
