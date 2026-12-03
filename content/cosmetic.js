/**
 * zAds — YouTube Cosmetic & Fallback Ad Skipper
 * Low-CPU throttled observer: uses O(1) class lookup and 500ms throttling
 * so it consumes near-zero CPU during normal video playback.
 */
(() => {
  "use strict";

  const SKIP_SELECTORS = [
    ".ytp-skip-ad-button",
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-skip-ad-button__text"
  ];

  // Live HTMLCollection (O(1) lookup, no full DOM scan)
  const adShowingPlayers = document.getElementsByClassName("ad-showing");
  let timerId = null;

  function handleAds() {
    timerId = null;
    if (adShowingPlayers.length === 0) return;

    const player = adShowingPlayers[0];
    for (let i = 0; i < SKIP_SELECTORS.length; i++) {
      const btn = player.querySelector(SKIP_SELECTORS[i]);
      if (btn && typeof btn.click === "function") {
        btn.click();
      }
    }

    const video = player.querySelector("video");
    if (video) {
      video.muted = true;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        video.currentTime = video.duration;
      }
    }
  }

  function scheduleCheck() {
    if (timerId !== null || adShowingPlayers.length === 0) return;
    timerId = setTimeout(handleAds, 250);
  }

  function startObserver() {
    const target = document.documentElement || document.body;
    if (!target) return;

    const observer = new MutationObserver(scheduleCheck);
    observer.observe(target, {
      childList: true,
      subtree: true
    });

    // Periodic lightweight fallback check only when tab is visible
    setInterval(() => {
      if (!document.hidden && adShowingPlayers.length > 0) {
        handleAds();
      }
    }, 1000);
  }

  if (document.documentElement) {
    startObserver();
  } else {
    document.addEventListener("DOMContentLoaded", startObserver, { once: true });
  }
})();
