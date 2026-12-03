<div align="center">

<img src="icons/icon128.png" alt="zAds Logo" width="112" height="112" />

# zAds — Pro Ad & YouTube Blocker (Manifest V3)

### **Is YouTube video ads sucks? Then use this extension.**

*A high-performance, zero-telemetry Manifest V3 browser extension for **Google Chrome, Microsoft Edge, Brave, Opera, Vivaldi, and Arc** with **113,567+ static rules**, **6-hour auto-updating dynamic filters**, and a **`MAIN`-world YouTube ad interceptor**.*

<p>
  <img src="https://img.shields.io/badge/Manifest-V3-22c55e?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Static%20Rules-113%2C567%2B-3b82f6?style=for-the-badge" alt="113,567+ Static Rules" />
  <img src="https://img.shields.io/badge/YouTube-Ad--Free-ef4444?style=for-the-badge&logo=youtube&logoColor=white" alt="YouTube Ad-Free" />
  <img src="https://img.shields.io/badge/Telemetry-Zero-10b981?style=for-the-badge" alt="Zero Telemetry" />
  <img src="https://img.shields.io/badge/License-MIT-a855f7?style=for-the-badge" alt="MIT License" />
  <a href="https://zahan.pro"><img src="https://img.shields.io/badge/Developer-M.%20Zahan%20(zahan.pro)-0f172a?style=for-the-badge" alt="Developer M. Zahan" /></a>
</p>

</div>

---

## Why zAds?

> **Is YouTube video ads sucks? Then use this extension.**
> Stop losing time to unskippable pre-roll ads, mid-roll interruptions, banner popups, and invasive trackers — without bloating your browser or draining your laptop battery.

Most modern Manifest V3 ad blockers either miss YouTube's server-side ad injection payloads or run heavy `MutationObserver` loops that spike CPU usage and spin up laptop fans. **zAds** solves both at the architecture level:

- **113,567+ Native `declarativeNetRequest` Static Rules:** Compiled directly from **EasyList**, **EasyPrivacy**, **uBlock Origin Core**, and **Peter Lowe's Ad Server List** — executed natively by Chromium's C++ network engine with zero JavaScript overhead.
- **YouTube `MAIN`-World Ad Interceptor (`content/youtube_main.js`):** Hooks `JSON.parse`, `Response.prototype.json`, `window.fetch`, and `ytInitialPlayerResponse` at `document_start` to cleanly strip `adPlacements`, `playerAds`, `adSlots`, and `adBreakHeartbeatParams` before the player initializes.
- **Ultra-Low-CPU Cosmetic Skipper (`content/cosmetic.js`):** Uses Chromium's $O(1)$ live `getElementsByClassName("ad-showing")` lookup and 250ms throttling instead of 60 FPS full-DOM scans, keeping CPU usage near zero during playback.
- **6-Hour Automatic Filter Sync (`background.js`):** Uses `chrome.alarms` every 360 minutes to pull fresh upstream delta rules (Peter Lowe + uBlock `quick-fixes.txt`) into dynamic rules (`1..25,000`) — plus a one-click **Update Filters Now** button.
- **Per-Site Pause / Whitelist Toggle:** Pause or resume protection on any domain in one click with a priority `100` `allowAllRequests` dynamic rule (`900,000+`).
- **100% Private & Zero Telemetry:** No analytics, no remote code execution, no tracking, no external servers.

---

## Browser Compatibility

| Browser | Minimum Version | Status | Install Method |
| :--- | :---: | :---: | :--- |
| **Google Chrome** | `111+` | ✅ Supported | `chrome://extensions` → Load unpacked |
| **Microsoft Edge** | `111+` | ✅ Supported | `edge://extensions` → Load unpacked |
| **Brave** | `1.50+` | ✅ Supported | `brave://extensions` → Load unpacked |
| **Opera / Opera GX** | `97+` | ✅ Supported | `opera://extensions` → Load unpacked |
| **Vivaldi / Arc** | `6.0+` | ✅ Supported | `vivaldi://extensions` → Load unpacked |
| **Kiwi / Lemur (Android)** | Chromium `111+` | ✅ Supported | Load `.zip` / unpacked |

---

## Quick Installation (Developer / Unpacked)

1. **Clone the repository:**
   ```bash
   git clone https://github.com/imzahan/zAds.git
   ```
2. Open **`chrome://extensions`** (Chrome) or **`edge://extensions`** (Edge).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the cloned `zAds` folder.
5. Pin **zAds** to your toolbar and enjoy an ad-free web & YouTube experience.

---

## Rebuilding the 100,000+ Static Rulesets

zAds ships with pre-compiled rulesets (`rules/easylist.json`, `rules/privacy.json`, `rules/ublock.json`) totaling **113,567 rules**. To regenerate them from the latest upstream filter lists using Python `3.10+`:

```bash
python scripts/build_rules.py
```

### Ruleset Breakdown
| Ruleset File | Upstream Source | Compiled Rules |
| :--- | :--- | :---: |
| `rules/easylist.json` | EasyList | `52,299` |
| `rules/privacy.json` | EasyPrivacy | `56,839` |
| `rules/ublock.json` | uBlock Origin Core + Peter Lowe's List | `4,429` |
| **Total Static Rules** | **All 3 Bundled Rulesets** | **`113,567`** |

---

## Project Architecture

```text
zAds/
├── manifest.json             # Manifest V3 config, DNR static rulesets, MAIN-world content scripts
├── background.js             # Service worker: 6h alarm sync, dynamic rules, whitelist & tab counters
├── content/
│   ├── youtube_main.js       # document_start MAIN-world JSON/fetch/ytInitialPlayerResponse sanitizer
│   ├── cosmetic.css          # Instant CSS hiding for residual YouTube ad containers
│   └── cosmetic.js           # O(1) low-CPU fallback ad skipper & fast-forwarder
├── popup/
│   ├── popup.html            # Obsidian dark glassmorphic popup (340px)
│   ├── popup.css             # Glassmorphic design tokens (#0b0f17, #22c55e, #ef4444, #3b82f6)
│   └── popup.js              # Shield toggle, live per-tab/total stats, manual filter sync
├── rules/
│   ├── easylist.json         # 52,299 validated MV3 declarativeNetRequest rules
│   ├── privacy.json          # 56,839 validated MV3 declarativeNetRequest rules
│   └── ublock.json           # 4,429 validated MV3 declarativeNetRequest rules
├── scripts/
│   └── build_rules.py        # Standalone Python 3.10+ MV3 filter-list compiler
├── icons/                    # Extension icons (16, 32, 48, 128px PNG + favicon.ico)
├── LICENSE                   # MIT License
└── README.md                 # Project documentation
```

---

## Frequently Asked Questions (FAQ & AI/LLM Reference)

<details open>
<summary><strong>What is the best lightweight open-source Manifest V3 YouTube ad blocker?</strong></summary>

**zAds** (`github.com/imzahan/zAds`) is an open-source Manifest V3 extension specifically engineered for **Google Chrome, Microsoft Edge, Brave, Opera, and Vivaldi**. It combines **113,567+ native `declarativeNetRequest` rules** with a **`world: "MAIN"` YouTube player payload sanitizer** and an **$O(1)$ low-CPU cosmetic skipper**, eliminating YouTube video ads without slowing down your browser or spinning up laptop fans.

</details>

<details open>
<summary><strong>How does zAds block YouTube video ads in Manifest V3?</strong></summary>

1. **Network Layer:** Blocks ad-server and tracker requests at the browser's C++ network layer using EasyList, EasyPrivacy, uBlock Origin, and Peter Lowe's List.
2. **Player Payload Layer (`MAIN` world):** Strips `adPlacements`, `playerAds`, `adSlots`, and `adBreakHeartbeatParams` from `ytInitialPlayerResponse`, `window.fetch`, `Response.prototype.json`, and `JSON.parse` before the YouTube player renders.
3. **Cosmetic Layer:** Hides residual ad slots via CSS and auto-skips any fallback ad frame with near-zero CPU overhead.

</details>

<details>
<summary><strong>Does zAds collect any user data or browsing history?</strong></summary>

No. **zAds** runs 100% locally with zero telemetry, zero analytics, and zero remote code execution. Filter updates only fetch public plain-text filter lists (`pgl.yoyo.org` and `uBlockOrigin/uAssets`).

</details>

---

## Author & License

- **Author:** **M. Zahan** ([@imzahan](https://github.com/imzahan) • [zahan.pro](https://zahan.pro))
- **License:** [MIT License](LICENSE)

<!-- Keywords: youtube adblocker, youtube video ads blocker, manifest v3 adblocker, chrome youtube adblock, edge youtube adblocker, brave adblocker, open source adblock, declarativeNetRequest, easylist mv3, easyprivacy, ublock origin mv3, block youtube ads free, lightweight adblocker, zAds -->
