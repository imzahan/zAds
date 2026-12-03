/**
 * zAds — YouTube MAIN World Ad Interceptor
 * Runs at document_start in MAIN world before YouTube player scripts initialize.
 * Strips adPlacements, playerAds, adSlots, and adBreakHeartbeatParams without
 * touching video streams, comments, or playlists.
 */
(() => {
  "use strict";

  if (window.__zAdsMainInjected) return;
  window.__zAdsMainInjected = true;

  const AD_KEYS = new Set([
    "adPlacements",
    "playerAds",
    "adSlots",
    "adBreakHeartbeatParams"
  ]);

  // Skip large non-ad subtrees (comments, recommendations, engagement panels)
  const SKIP_SUBTREES = new Set([
    "engagementPanels",
    "frameworkUpdates",
    "topbar",
    "microformat",
    "contents",
    "continuationItems",
    "streamingData",
    "captions",
    "storyboards"
  ]);

  function stripAdKeys(value, seen = new WeakSet(), depth = 0) {
    if (!value || typeof value !== "object" || depth > 5) return value;
    if (seen.has(value)) return value;
    seen.add(value);

    if (Array.isArray(value)) {
      // Only inspect short top-level response arrays, not huge item lists
      const limit = Math.min(value.length, 25);
      for (let i = 0; i < limit; i++) {
        stripAdKeys(value[i], seen, depth + 1);
      }
      return value;
    }

    for (const key of AD_KEYS) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        delete value[key];
      }
    }

    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (SKIP_SUBTREES.has(k)) continue;
      const child = value[k];
      if (child && typeof child === "object") {
        stripAdKeys(child, seen, depth + 1);
      }
    }

    return value;
  }

  function hasAdKeyHint(rawText) {
    return (
      typeof rawText === "string" &&
      (rawText.includes("adPlacements") ||
        rawText.includes("playerAds") ||
        rawText.includes("adSlots") ||
        rawText.includes("adBreakHeartbeatParams"))
    );
  }

  // 1. Hook JSON.parse (only traverses when ad keys are actually present in text)
  const origJsonParse = JSON.parse;
  JSON.parse = function zAdsJsonParse(text, reviver) {
    const parsed = origJsonParse.call(this, text, reviver);
    if (parsed && typeof parsed === "object" && hasAdKeyHint(text)) {
      stripAdKeys(parsed);
    }
    return parsed;
  };

  // 2. Hook Response.prototype.json (only for YouTube API URLs)
  const origResponseJson = Response.prototype.json;
  Response.prototype.json = function zAdsResponseJson() {
    const url = this.url || "";
    const shouldInspect =
      !url ||
      url.includes("/youtubei/v1/player") ||
      url.includes("/get_watch") ||
      url.includes("/youtubei/v1/next");

    return origResponseJson.call(this).then((data) => {
      if (shouldInspect && data && typeof data === "object") {
        stripAdKeys(data);
      }
      return data;
    });
  };

  // 3. Hook window.fetch only for player endpoints
  const origFetch = window.fetch;
  window.fetch = function zAdsFetch(input, init) {
    const url = typeof input === "string" ? input : input?.url || "";
    const isPlayerCall =
      url.includes("/youtubei/v1/player") ||
      url.includes("/get_watch");

    if (!isPlayerCall) {
      return origFetch.call(this, input, init);
    }

    return origFetch.call(this, input, init).then(async (response) => {
      try {
        const contentType = response.headers.get("content-type") || "";
        if (!contentType.includes("application/json")) return response;

        const cloned = response.clone();
        const data = await cloned.json();
        stripAdKeys(data);

        const headers = new Headers(response.headers);
        headers.delete("content-length");
        return new Response(JSON.stringify(data), {
          status: response.status,
          statusText: response.statusText,
          headers
        });
      } catch {
        return response;
      }
    });
  };

  // 4. Hook ytInitialPlayerResponse global property
  let currentPlayerResponse = window.ytInitialPlayerResponse;
  if (currentPlayerResponse && typeof currentPlayerResponse === "object") {
    stripAdKeys(currentPlayerResponse);
  }

  try {
    Object.defineProperty(window, "ytInitialPlayerResponse", {
      configurable: true,
      enumerable: true,
      get() {
        return currentPlayerResponse;
      },
      set(val) {
        if (val && typeof val === "object") {
          stripAdKeys(val);
        }
        currentPlayerResponse = val;
      }
    });
  } catch {
    // Fallback if already non-configurable
  }
})();
