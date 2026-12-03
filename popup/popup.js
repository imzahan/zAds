/**
 * zAds — Popup Controller
 */
(() => {
  "use strict";

  const STATIC_RULE_COUNT = 113567;

  const sitePill = document.getElementById("site-pill");
  const shieldBtn = document.getElementById("shield-toggle");
  const statusLabel = document.getElementById("status-label");
  const statusHint = document.getElementById("status-hint");
  const tabBlockedEl = document.getElementById("tab-blocked");
  const totalBlockedEl = document.getElementById("total-blocked");
  const rulesBadgeEl = document.getElementById("rules-badge");
  const lastSyncEl = document.getElementById("last-sync");
  const syncBtn = document.getElementById("sync-btn");
  const syncSpinner = document.getElementById("sync-spinner");
  const syncBtnText = document.getElementById("sync-btn-text");
  const toastEl = document.getElementById("toast");

  let activeTabId = null;
  let activeDomain = "";

  function formatNumber(n) {
    return Number(n || 0).toLocaleString();
  }

  function formatSyncTime(iso) {
    if (!iso) return "Pending";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return "Unknown";
    return dt.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function renderProtectionState(whitelisted) {
    if (!activeDomain) {
      shieldBtn.disabled = true;
      shieldBtn.classList.remove("paused");
      statusLabel.textContent = "System Page";
      statusLabel.classList.remove("paused");
      statusHint.textContent = "Protection applies to web pages";
      return;
    }

    shieldBtn.disabled = false;
    if (whitelisted) {
      shieldBtn.classList.add("paused");
      statusLabel.textContent = "Paused on this site";
      statusLabel.classList.add("paused");
      statusHint.textContent = `Ads allowed on ${activeDomain}`;
    } else {
      shieldBtn.classList.remove("paused");
      statusLabel.textContent = "Protected";
      statusLabel.classList.remove("paused");
      statusHint.textContent = "Blocking ads & trackers on this site";
    }
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    setTimeout(() => {
      toastEl.hidden = true;
    }, 2400);
  }

  async function loadStatus() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (tab) {
      activeTabId = tab.id;
      try {
        const url = new URL(tab.url || "");
        if (url.protocol === "http:" || url.protocol === "https:") {
          activeDomain = url.hostname.toLowerCase();
        }
      } catch {
        activeDomain = "";
      }
    }

    sitePill.textContent = activeDomain || "Browser";
    sitePill.title = activeDomain || "Browser Page";

    const res = await chrome.runtime.sendMessage({
      type: "GET_STATUS",
      domain: activeDomain,
      tabId: activeTabId
    });

    if (res) {
      renderProtectionState(Boolean(res.whitelisted));
      tabBlockedEl.textContent = formatNumber(res.tabBlocked);
      totalBlockedEl.textContent = formatNumber(res.totalBlocked);
      const totalRules = STATIC_RULE_COUNT + (res.dynamicRuleCount || 0);
      rulesBadgeEl.textContent = `${formatNumber(totalRules)} Static + Dynamic`;
      lastSyncEl.textContent = formatSyncTime(res.lastSync);
    }
  }

  shieldBtn.addEventListener("click", async () => {
    if (!activeDomain) return;
    shieldBtn.disabled = true;
    const res = await chrome.runtime.sendMessage({
      type: "TOGGLE_SITE",
      domain: activeDomain
    });
    renderProtectionState(Boolean(res?.whitelisted));
    if (typeof activeTabId === "number") {
      chrome.tabs.reload(activeTabId);
    }
  });

  syncBtn.addEventListener("click", async () => {
    syncBtn.disabled = true;
    syncSpinner.hidden = false;
    syncBtnText.textContent = "Updating...";

    try {
      const res = await chrome.runtime.sendMessage({ type: "SYNC_NOW" });
      if (res?.status === "ok") {
        const totalRules = STATIC_RULE_COUNT + (res.dynamicRuleCount || 0);
        rulesBadgeEl.textContent = `${formatNumber(totalRules)} Static + Dynamic`;
        lastSyncEl.textContent = formatSyncTime(res.lastSync);
        showToast(`Synced ${formatNumber(res.dynamicRuleCount)} dynamic rules!`);
      } else {
        showToast("Sync failed. Try again.");
      }
    } finally {
      syncBtn.disabled = false;
      syncSpinner.hidden = true;
      syncBtnText.textContent = "Update Filters Now";
    }
  });

  document.addEventListener("DOMContentLoaded", () => {
    loadStatus().catch((err) => console.error("[zAds] Popup init error:", err));
  });
})();
