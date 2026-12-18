# FBAdsBot — Facebook Ads Automation Side Panel

Chrome Extension (Manifest V3 Side Panel) for creating, monitoring, and automating Meta / Facebook Ads campaigns with built-in auto-rules, dayparting, and Demo Mode.

## Features

- **Full Campaign Builder & Bulk Matrix:** Supports all 6 ODAX objectives (`OUTCOME_ENGAGEMENT`, `OUTCOME_SALES`, `OUTCOME_LEADS`, `OUTCOME_TRAFFIC`, `OUTCOME_AWARENESS`, `OUTCOME_APP_PROMOTION`), CBO/ABO budgets, Interest/Custom/Lookalike targeting, placements, and Pixel conversion events.
- **Auto-Rules & Dayparting (`chrome.alarms`):** Background rule engine running every 5–60 minutes with 1-click presets for Traffic/Affiliate and Messaging/Sales campaigns, Dry Run testing, cooldowns, and hourly/daily schedules.
- **Alerts:** Supports Chrome notifications, Telegram Bot, and HTTPS Webhooks.
- **Built-in Demo Mode:** Test campaign creation, budget adjustments, and auto-rules without connecting a live ad account.

## Installation (Developer Mode)

1. Open `chrome://extensions/` in Chrome.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder.
4. Pin **FB Ads Bot** and click the icon to open the Side Panel.
