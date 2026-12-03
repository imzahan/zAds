/**
 * zAds — Manifest V3 Service Worker
 * Handles 6-hour dynamic filter sync, per-site whitelist rules, and blocked stats.
 */

const ALARM_NAME = "zads_sync";
const SYNC_INTERVAL_MINUTES = 360; // 6 hours
const MAX_DYNAMIC_RULES = 25000;
const WHITELIST_RULE_ID_BASE = 900000;

const UPSTREAM_DELTA_URLS = [
  "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0",
  "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/quick-fixes.txt"
];

const UNSUPPORTED_OPTIONS = new Set([
  "removeparam", "csp", "redirect", "redirect-rule", "badfilter", "empty",
  "mp4", "inline-script", "inline-font", "popup", "popunder", "generichide",
  "genericblock", "elemhide", "specifichide", "webrtc", "denyallow",
  "replace", "uritransform", "header", "permissions", "cname", "ehide",
  "ghide", "shide", "all"
]);

const RESOURCE_TYPE_MAP = {
  script: "script",
  image: "image",
  stylesheet: "stylesheet",
  css: "stylesheet",
  xmlhttprequest: "xmlhttprequest",
  xhr: "xmlhttprequest",
  subdocument: "sub_frame",
  sub_frame: "sub_frame",
  frame: "sub_frame",
  object: "object",
  "object-subrequest": "object",
  font: "font",
  media: "media",
  ping: "ping",
  beacon: "ping",
  websocket: "websocket",
  other: "other",
  document: "main_frame",
  doc: "main_frame"
};

const COSMETIC_MARKERS = ["##", "#@#", "#?#", "#@$#", "#$#", "#@%#", "#%#", "$$", "$@$"];
const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

// Track last seen matched rule count per tab (persisted in storage.session across SW sleep)
const tabLastSeenCount = new Map();
let sessionLoaded = false;

async function getTabLastSeen(tabId) {
  if (!sessionLoaded && chrome.storage.session) {
    try {
      const s = await chrome.storage.session.get(["tabLastSeen"]);
      if (s && s.tabLastSeen) {
        for (const [k, v] of Object.entries(s.tabLastSeen)) {
          tabLastSeenCount.set(Number(k), v);
        }
      }
    } catch {
      // Ignore if session storage unavailable
    }
    sessionLoaded = true;
  }
  return tabLastSeenCount.get(tabId) || 0;
}

async function setTabLastSeen(tabId, count) {
  if (count === null) tabLastSeenCount.delete(tabId);
  else tabLastSeenCount.set(tabId, count);

  if (chrome.storage.session) {
    try {
      const obj = {};
      for (const [k, v] of tabLastSeenCount.entries()) {
        obj[String(k)] = v;
      }
      await chrome.storage.session.set({ tabLastSeen: obj });
    } catch {
      // Ignore
    }
  }
}

function isAsciiPrintable(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 33 || code > 126) return false;
  }
  return true;
}

function validateUrlFilter(urlFilter) {
  if (!urlFilter || urlFilter.length < 3 || urlFilter.length > 512) return false;
  if (!isAsciiPrintable(urlFilter)) return false;
  if (urlFilter.includes("(?!") || urlFilter.includes("(?=")) return false;
  if (urlFilter.startsWith("/") && urlFilter.endsWith("/") && urlFilter.length > 2) return false;
  const stripped = urlFilter.replace(/[*|^]/g, "");
  if (stripped.length < 3) return false;
  if (urlFilter.indexOf("||", 2) !== -1) return false;

  let inner = urlFilter.startsWith("||")
    ? urlFilter.slice(2)
    : urlFilter.startsWith("|")
      ? urlFilter.slice(1)
      : urlFilter;
  if (inner.endsWith("|")) inner = inner.slice(0, -1);
  if (inner.includes("|")) return false;
  return true;
}

function parseAbpLine(rawLine) {
  let line = rawLine.trim();
  if (!line || line.startsWith("!") || line.startsWith("[")) return null;
  for (const marker of COSMETIC_MARKERS) {
    if (line.includes(marker)) return null;
  }

  let isException = false;
  if (line.startsWith("@@")) {
    isException = true;
    line = line.slice(2);
  }

  let pattern = line;
  let optionsStr = "";
  const dollarIdx = line.lastIndexOf("$");
  if (dollarIdx !== -1) {
    pattern = line.slice(0, dollarIdx);
    optionsStr = line.slice(dollarIdx + 1);
  }

  if (!validateUrlFilter(pattern)) return null;

  const condition = { urlFilter: pattern };

  if (optionsStr) {
    const opts = optionsStr.split(",").map((s) => s.trim()).filter(Boolean);
    const posTypes = new Set();
    const incDomains = [];
    const excDomains = [];
    let domainType = null;

    for (const opt of opts) {
      const eqIdx = opt.indexOf("=");
      const keyPart = (eqIdx === -1 ? opt : opt.slice(0, eqIdx)).toLowerCase();
      const negated = keyPart.startsWith("~");
      const cleanKey = negated ? keyPart.slice(1) : keyPart;

      if (UNSUPPORTED_OPTIONS.has(cleanKey)) return null;

      if (cleanKey === "third-party" || cleanKey === "3p") {
        domainType = negated ? "firstParty" : "thirdParty";
        continue;
      }
      if (cleanKey === "first-party" || cleanKey === "1p") {
        domainType = negated ? "thirdParty" : "firstParty";
        continue;
      }
      if (cleanKey === "match-case" || cleanKey === "important") {
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(RESOURCE_TYPE_MAP, cleanKey)) {
        if (negated) return null;
        posTypes.add(RESOURCE_TYPE_MAP[cleanKey]);
        continue;
      }
      if ((cleanKey === "domain" || cleanKey === "from") && eqIdx !== -1) {
        const val = opt.slice(eqIdx + 1).trim();
        for (const dRaw of val.split("|")) {
          const d = dRaw.trim().toLowerCase();
          if (!d) continue;
          const isExc = d.startsWith("~");
          const dClean = isExc ? d.slice(1) : d;
          if (!isAsciiPrintable(dClean) || dClean.includes("*") || !DOMAIN_RE.test(dClean)) {
            return null;
          }
          if (isExc) excDomains.push(dClean);
          else incDomains.push(dClean);
        }
        continue;
      }
      return null;
    }

    if (posTypes.size > 0) condition.resourceTypes = Array.from(posTypes).sort();
    if (domainType) condition.domainType = domainType;
    if (incDomains.length > 0) condition.initiatorDomains = Array.from(new Set(incDomains)).sort();
    if (excDomains.length > 0) condition.excludedInitiatorDomains = Array.from(new Set(excDomains)).sort();
  }

  return {
    priority: isException ? 2 : 1,
    action: { type: isException ? "allow" : "block" },
    condition
  };
}

async function syncDynamicRules() {
  const allowRules = [];
  const blockRules = [];
  const seen = new Set();

  for (const url of UPSTREAM_DELTA_URLS) {
    try {
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) continue;
      const text = await resp.text();
      const lines = text.split(/\r?\n/);
      for (const line of lines) {
        const parsed = parseAbpLine(line);
        if (!parsed) continue;
        const key = JSON.stringify([parsed.action.type, parsed.condition]);
        if (seen.has(key)) continue;
        seen.add(key);
        if (parsed.action.type === "allow") allowRules.push(parsed);
        else blockRules.push(parsed);
      }
    } catch (err) {
      console.warn("[zAds] Failed fetching upstream list:", url, err);
    }
  }

  const combined = allowRules.slice(0, Math.floor(MAX_DYNAMIC_RULES / 4));
  const remaining = MAX_DYNAMIC_RULES - combined.length;
  combined.push(...blockRules.slice(0, remaining));

  const newRules = combined.map((r, idx) => ({
    id: idx + 1,
    priority: r.priority,
    action: r.action,
    condition: r.condition
  }));

  if (newRules.length === 0) {
    throw new Error("No upstream rules fetched (offline or upstream unavailable)");
  }

  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeIds = existing
    .filter((r) => r.id < WHITELIST_RULE_ID_BASE)
    .map((r) => r.id);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: removeIds,
    addRules: newRules
  });

  const nowIso = new Date().toISOString();
  await chrome.storage.local.set({
    lastSync: nowIso,
    dynamicRuleCount: newRules.length
  });

  return { dynamicRuleCount: newRules.length, lastSync: nowIso };
}

async function rebuildWhitelistRules(whitelistedDomains) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeIds = existing
    .filter((r) => r.id >= WHITELIST_RULE_ID_BASE)
    .map((r) => r.id);

  const addRules = whitelistedDomains
    .filter((d) => typeof d === "string" && d.length > 0)
    .slice(0, 5000)
    .map((domain, idx) => ({
      id: WHITELIST_RULE_ID_BASE + 1 + idx,
      priority: 100,
      action: { type: "allowAllRequests" },
      condition: {
        requestDomains: [domain],
        resourceTypes: ["main_frame", "sub_frame"]
      }
    }));

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: removeIds,
    addRules
  });
}

async function ensureInitialized() {
  const data = await chrome.storage.local.get([
    "totalBlocked",
    "lastSync",
    "dynamicRuleCount",
    "whitelistedDomains"
  ]);

  const updates = {};
  if (typeof data.totalBlocked !== "number") updates.totalBlocked = 0;
  if (typeof data.dynamicRuleCount !== "number") updates.dynamicRuleCount = 0;
  if (!Array.isArray(data.whitelistedDomains)) updates.whitelistedDomains = [];
  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }

  const alarm = await chrome.alarms.get(ALARM_NAME);
  if (!alarm) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: SYNC_INTERVAL_MINUTES });
  }

  const whitelisted = Array.isArray(data.whitelistedDomains) ? data.whitelistedDomains : [];
  await rebuildWhitelistRules(whitelisted);

  const lastSyncMs = data.lastSync ? Date.parse(data.lastSync) : 0;
  const sixHoursMs = SYNC_INTERVAL_MINUTES * 60 * 1000;
  if (!lastSyncMs || Date.now() - lastSyncMs > sixHoursMs) {
    await syncDynamicRules();
  }
}

async function getTabBlockedCount(tabId) {
  if (typeof tabId !== "number" || tabId < 0) return 0;
  try {
    if (chrome.declarativeNetRequest.getMatchedRules) {
      const res = await chrome.declarativeNetRequest.getMatchedRules({ tabId });
      const count = Array.isArray(res?.rulesMatchedInfo) ? res.rulesMatchedInfo.length : 0;

      const prev = await getTabLastSeen(tabId);
      if (count > prev) {
        const delta = count - prev;
        await setTabLastSeen(tabId, count);
        const stored = await chrome.storage.local.get(["totalBlocked"]);
        const nextTotal = (stored.totalBlocked || 0) + delta;
        await chrome.storage.local.set({ totalBlocked: nextTotal });
      }
      return count;
    }
  } catch {
    // Restricted URLs (chrome://, edge://) throw here; ignore safely
  }
  return 0;
}

async function updateTabBadge(tabId) {
  const count = await getTabBlockedCount(tabId);
  try {
    await chrome.action.setBadgeBackgroundColor({ color: "#22c55e", tabId });
    await chrome.action.setBadgeText({
      text: count > 0 ? (count > 999 ? "999+" : String(count)) : "",
      tabId
    });
  } catch {
    // Tab may have closed
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureInitialized().catch((e) => console.error("[zAds] onInstalled error:", e));
});

chrome.runtime.onStartup.addListener(() => {
  ensureInitialized().catch((e) => console.error("[zAds] onStartup error:", e));
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    syncDynamicRules().catch((e) => console.error("[zAds] alarm sync error:", e));
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    setTabLastSeen(tabId, 0);
  } else if (changeInfo.status === "complete") {
    updateTabBadge(tabId);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  updateTabBadge(tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  setTabLastSeen(tabId, null);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (!message || typeof message.type !== "string") {
      sendResponse({ error: "Invalid message" });
      return;
    }

    if (message.type === "GET_STATUS") {
      const domain = (message.domain || "").toLowerCase();
      const tabId = message.tabId;
      const tabBlocked = await getTabBlockedCount(tabId);
      const data = await chrome.storage.local.get([
        "totalBlocked",
        "lastSync",
        "dynamicRuleCount",
        "whitelistedDomains"
      ]);
      const whitelistedDomains = Array.isArray(data.whitelistedDomains) ? data.whitelistedDomains : [];
      const whitelisted = domain ? whitelistedDomains.includes(domain) : false;

      sendResponse({
        whitelisted,
        totalBlocked: data.totalBlocked || 0,
        tabBlocked,
        lastSync: data.lastSync || null,
        dynamicRuleCount: data.dynamicRuleCount || 0
      });
      return;
    }

    if (message.type === "TOGGLE_SITE") {
      const domain = (message.domain || "").toLowerCase();
      if (!domain) {
        sendResponse({ whitelisted: false });
        return;
      }
      const data = await chrome.storage.local.get(["whitelistedDomains"]);
      const list = Array.isArray(data.whitelistedDomains) ? [...data.whitelistedDomains] : [];
      const idx = list.indexOf(domain);
      let whitelisted;
      if (idx >= 0) {
        list.splice(idx, 1);
        whitelisted = false;
      } else {
        list.push(domain);
        whitelisted = true;
      }
      await chrome.storage.local.set({ whitelistedDomains: list });
      await rebuildWhitelistRules(list);
      sendResponse({ whitelisted });
      return;
    }

    if (message.type === "SYNC_NOW") {
      const result = await syncDynamicRules();
      sendResponse({
        status: "ok",
        dynamicRuleCount: result.dynamicRuleCount,
        lastSync: result.lastSync
      });
      return;
    }

    sendResponse({ error: "Unknown message type" });
  })().catch((err) => {
    console.error("[zAds] Message error:", err);
    sendResponse({ status: "error", error: String(err) });
  });

  return true; // Keep async response channel open
});
