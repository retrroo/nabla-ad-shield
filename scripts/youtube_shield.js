/**
 * Nabla Ad Shield — Layer 3B: Glitch-Free YouTube Shield & Grid Reflow
 *
 * Key Stability & Evasion Guarantees:
 *  - Visual Ad Cloaking: Sets opacity: 0 on the video & ad overlays ONLY while .ad-showing is active
 *    so zero ad frames ever flash while keeping Chromium's MSE decoder running.
 *  - MSE-Safe Seeking: Never forces high playbackRate while readyState === 0 / duration === NaN
 *    (which stalls Chromium's DASH buffer). Waits ~50ms for loadedmetadata/durationchange, then
 *    jumps cleanly to video.duration.
 *  - Visible-Only Skip Clicks: Ignores hidden pre-rendered .ytp-skip-ad-button nodes and throttles
 *    clicks to prevent event-loop spam.
 *  - Lifecycle Context Guard: Automatically disconnects observers & listeners when the extension
 *    is reloaded/updated in chrome://extensions so "Extension context invalidated" never occurs.
 */

(async function initYouTubeShield() {
  'use strict';

  const STYLE_ID = 'nabla-yt-shield-styles';

  const YT_SHIELD_CSS = `
    /* 1. Feed & Sidebar Ad Container Collapse (prevents empty black grid holes) */
    ytd-rich-item-renderer[data-nabla-hidden="true"],
    ytd-rich-section-renderer[data-nabla-hidden="true"],
    ytd-rich-item-renderer:has(ytd-ad-slot-renderer),
    ytd-rich-item-renderer:has(ytd-in-feed-ad-layout-renderer),
    ytd-rich-item-renderer:has(ytd-display-ad-renderer),
    ytd-rich-item-renderer:has([id="masthead-ad"]),
    ytd-rich-item-renderer:has(.ytd-ad-slot-renderer),
    ytd-rich-section-renderer:has(ytd-statement-banner-renderer),
    ytd-rich-section-renderer:has(ytd-banner-promo-renderer),
    ytd-rich-section-renderer:has(#masthead-ad),
    ytd-rich-section-renderer:has(ytd-video-masthead-ad-v3-renderer),
    ytd-rich-section-renderer:has(ytd-primetime-promo-renderer),
    ytd-rich-section-renderer:has(ytd-brand-video-shelf-renderer),
    ytd-ad-slot-renderer,
    ytd-in-feed-ad-layout-renderer,
    ytd-video-masthead-ad-v3-renderer,
    ytd-video-masthead-ad-primary-video-renderer,
    ytd-primetime-promo-renderer,
    ytd-brand-video-shelf-renderer,
    ytd-brand-video-singleton-renderer,
    ytd-promoted-sparkles-web-renderer,
    ytd-promoted-sparkles-text-search-renderer,
    ytd-promoted-video-renderer,
    ytd-compact-promoted-video-renderer,
    #masthead-ad,
    ytd-banner-promo-renderer,
    ytd-statement-banner-renderer,
    ytd-display-ad-renderer,
    ytd-in-player-ad-layout-renderer,
    #player-ads,
    ytd-action-companion-ad-renderer,
    .ytd-action-companion-ad-renderer,
    ytd-companion-slot-renderer,
    ytd-player-legacy-desktop-watch-ads-renderer,
    ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"],
    ytw-ad-avatar-lockup-view-model,
    feed-ad-metadata-view-model,
    ad-badge-view-model,
    ytd-merch-shelf-renderer,
    #shopping-timely-shelf,
    yt-overlay-product-sticker,
    .ytp-ad-progress-list {
      display: none !important;
      content-visibility: hidden !important;
      visibility: hidden !important;
      height: 0 !important;
      min-height: 0 !important;
      max-height: 0 !important;
      width: 0 !important;
      min-width: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      border: none !important;
      opacity: 0 !important;
      pointer-events: none !important;
    }

    /* Anti-Adblock Enforcement Modal & Player-Unavailable Grey Screen Neutralizer */
    tp-yt-iron-overlay-backdrop:has(ytd-enforcement-message-view-model),
    ytd-enforcement-message-view-model,
    tp-yt-paper-dialog:has(ytd-enforcement-message-view-model),
    .ytd-popup-container:has(ytd-enforcement-message-view-model),
    #page-manager:has(#player-error-message-container #subreason a.yt-simple-endpoint[href*="3037019"]) yt-playability-error-supported-renderers#error-screen,
    .ytdMiniplayerPlayerContainerHost .ytdMiniplayerPlayerContainerPlayabilityError {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
      pointer-events: none !important;
      height: 0 !important;
      width: 0 !important;
    }

    #page-manager:has(#player-error-message-container #subreason a.yt-simple-endpoint[href*="3037019"]) ytd-watch-flexy[player-unavailable] :is(#player-container-outer, #cinematics-container, #ytd-player > #container) {
      visibility: visible !important;
    }

    /* 2. Non-interactive In-Stream Ad Banner Cloak */
    .ytp-ad-action-interstitial,
    .ytp-ad-image-overlay,
    .ytp-ad-message-container {
      display: none !important;
      opacity: 0 !important;
      pointer-events: none !important;
    }

    /* 3. Visual Ad Stream Cloak: hides frozen ad posters (.ytp-cued-thumbnail-overlay),
       2026 end-cap interstitials (.ytp-video-interstitial-buttoned-centered-layout), and
       .ytp-ad-module via opacity: 0 (NOT display: none) so skip buttons stay measurable & clickable */
    .html5-video-player.ad-showing video.html5-main-video,
    .html5-video-player.ad-interrupting video.html5-main-video,
    .html5-video-player.ad-showing .ytp-ad-module,
    .html5-video-player.ad-interrupting .ytp-ad-module,
    .html5-video-player.ad-showing .ytp-cued-thumbnail-overlay,
    .html5-video-player.ad-interrupting .ytp-cued-thumbnail-overlay,
    .html5-video-player.ad-showing .ytp-video-interstitial-buttoned-centered-layout,
    .html5-video-player.ad-interrupting .ytp-video-interstitial-buttoned-centered-layout,
    .ytp-video-interstitial-buttoned-centered-layout,
    .html5-video-player.ad-showing .ytp-ad-action-interstitial-background-container,
    .html5-video-player.ad-interrupting .ytp-ad-action-interstitial-background-container,
    .html5-video-player.ad-showing .ytp-ad-overlay-container,
    .html5-video-player.ad-interrupting .ytp-ad-overlay-container,
    .html5-video-player.ad-showing .ytp-ad-persistent-progress-bar-container,
    .html5-video-player.ad-interrupting .ytp-ad-persistent-progress-bar-container,
    .html5-video-player.ad-showing .ytp-chrome-top,
    .html5-video-player.ad-interrupting .ytp-chrome-top,
    .html5-video-player.ad-showing .ytp-spinner,
    .html5-video-player.ad-interrupting .ytp-spinner,
    .html5-video-player.ad-showing .ytp-ad-player-overlay-layout,
    .html5-video-player.ad-interrupting .ytp-ad-player-overlay-layout,
    .html5-video-player.ad-showing .ytp-ad-player-overlay,
    .html5-video-player.ad-interrupting .ytp-ad-player-overlay {
      opacity: 0 !important;
    }
  `;

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const ytStyle = document.createElement('style');
    ytStyle.id = STYLE_ID;
    ytStyle.textContent = YT_SHIELD_CSS;
    const target = document.head || document.documentElement;
    if (target) target.appendChild(ytStyle);
  }

  function removeStyles() {
    const existing = document.getElementById(STYLE_ID);
    if (existing) existing.remove();
  }

  // 1. Optimistic 0ms CSS injection at document_start
  const optimisticallyOff =
    typeof window.__nablaIsOptimisticallyDisabled === 'function' &&
    window.__nablaIsOptimisticallyDisabled();

  if (!optimisticallyOff && document.documentElement) {
    injectStyles();
  }

  // 2. Resolve shared ~1ms state
  let state;
  try {
    state =
      typeof window.__nablaGetState === 'function'
        ? await window.__nablaGetState()
        : { enabled: false, isWhitelisted: false };
  } catch (e) {
    state = { enabled: false, isWhitelisted: false };
  }

  if (!state || !state.enabled || state.isWhitelisted) {
    removeStyles();
    if (document.documentElement) {
      document.documentElement.dataset.nablaYoutubeDisabled = 'true';
    }
    return;
  }

  if (document.documentElement) {
    injectStyles();
  } else {
    document.addEventListener('readystatechange', injectStyles, { once: true });
  }

  let shieldDisposed = false;

  function safeReport(category, level, message, details = {}, blockedIncrement = 0) {
    if (shieldDisposed) return;
    try {
      if (typeof window.__nablaReport === 'function') {
        window.__nablaReport(category, level, message, details, blockedIncrement);
      }
    } catch (e) {}
  }

  // Forward logs from the MAIN world player sanitizer script into batched queue
  function onMainWorldLog(event) {
    if (shieldDisposed || !event.detail) return;
    safeReport('YOUTUBE', 'BLOCKED', event.detail.message, event.detail.details || {}, 1);
  }
  window.addEventListener('nabla-yt-main-log', onMainWorldLog);

  safeReport('YOUTUBE', 'INFO', 'YouTube Shield active (Honeypot-Safe Sanitizer + MSE-Safe Skipper)', {}, 0);

  // 3. Deduplicated Dynamic Grid Reflow, Row Backfiller & Hidden Ad Media Silencer
  const AD_GRID_SELECTOR =
    'ytd-ad-slot-renderer:not([data-nabla-handled]),' +
    'ytd-in-feed-ad-layout-renderer:not([data-nabla-handled]),' +
    '#masthead-ad:not([data-nabla-handled]),' +
    'ytd-video-masthead-ad-v3-renderer:not([data-nabla-handled]),' +
    'ytd-video-masthead-ad-primary-video-renderer:not([data-nabla-handled]),' +
    'ytd-primetime-promo-renderer:not([data-nabla-handled]),' +
    'ytd-brand-video-shelf-renderer:not([data-nabla-handled]),' +
    'ytd-brand-video-singleton-renderer:not([data-nabla-handled]),' +
    'ytd-banner-promo-renderer:not([data-nabla-handled]),' +
    'ytd-statement-banner-renderer:not([data-nabla-handled]),' +
    'ytd-display-ad-renderer:not([data-nabla-handled])';

  const HIDDEN_AD_MEDIA_CONTAINERS =
    '#masthead-ad,' +
    'ytd-video-masthead-ad-v3-renderer,' +
    'ytd-video-masthead-ad-primary-video-renderer,' +
    'ytd-ad-slot-renderer,' +
    'ytd-in-feed-ad-layout-renderer,' +
    'ytd-display-ad-renderer,' +
    'ytd-statement-banner-renderer,' +
    'ytd-banner-promo-renderer,' +
    'ytd-primetime-promo-renderer,' +
    'ytd-brand-video-shelf-renderer,' +
    'ytd-brand-video-singleton-renderer,' +
    'ytd-promoted-sparkles-web-renderer,' +
    'ytd-promoted-video-renderer,' +
    '[data-nabla-hidden="true"]';

  function isActiveWatchPath() {
    const p = (window.location && window.location.pathname) || '';
    return (
      p === '/watch' ||
      p.startsWith('/shorts/') ||
      p.startsWith('/live/') ||
      p.startsWith('/embed/')
    );
  }

  /**
   * Hard-stops any HTML5 <video>/<audio>/<iframe> mounted inside CSS-hidden ad containers
   * (Chromium continues playing audio from display:none <video> elements!) and pauses
   * retained hidden ytd-watch-flexy[hidden] ghost playback when navigating back to homepage.
   * Strictly NEVER force-mutes media elements (preserves AGENTS.md Invariant #3 & yt-player-volume).
   */
  function silenceHiddenAdMedia() {
    if (shieldDisposed) return;

    try {
      const adContainers = document.querySelectorAll(HIDDEN_AD_MEDIA_CONTAINERS);
      for (let i = 0; i < adContainers.length; i++) {
        const container = adContainers[i];
        const mediaNodes = container.querySelectorAll('video, audio, iframe');
        for (let j = 0; j < mediaNodes.length; j++) {
          const el = mediaNodes[j];
          if (el.tagName === 'VIDEO' || el.tagName === 'AUDIO') {
            if (!el.paused && typeof el.pause === 'function') {
              try { el.pause(); } catch (e) {}
            } else if (typeof el.pause === 'function') {
              try { el.pause(); } catch (e) {}
            }
            const hasSrc = Boolean(
              (typeof el.getAttribute === 'function' && el.getAttribute('src')) ||
              el.src ||
              el.querySelector('source')
            );
            if (hasSrc) {
              const sources = el.querySelectorAll('source');
              for (let s = 0; s < sources.length; s++) {
                try { sources[s].removeAttribute('src'); } catch (e) {}
              }
              try { el.removeAttribute('src'); } catch (e) {}
              if (typeof el.load === 'function') {
                try { el.load(); } catch (e) {}
              }
            }
            if (el.dataset && !el.dataset.nablaAdSilenced) {
              el.dataset.nablaAdSilenced = 'true';
              el.addEventListener('play', () => {
                try { el.pause(); } catch (e) {}
              });
            }
          } else if (el.tagName === 'IFRAME') {
            const iframeSrc = (typeof el.getAttribute === 'function' && el.getAttribute('src')) || el.src || '';
            if (iframeSrc && iframeSrc !== 'about:blank') {
              try { el.setAttribute('src', 'about:blank'); } catch (e) {}
            }
          }
        }
      }
    } catch (e) {}

    // Guard SPA ghost audio on retained hidden ytd-watch-flexy[hidden] when on homepage/browse
    try {
      const p = (window.location && window.location.pathname) || '';
      const onWatchOrLive = p === '/watch' || p.startsWith('/live/') || p.startsWith('/embed/');
      if (!onWatchOrLive && !document.querySelector('ytd-miniplayer[active]')) {
        const hiddenWatchVideos = document.querySelectorAll('ytd-watch-flexy[hidden] #movie_player video');
        for (let i = 0; i < hiddenWatchVideos.length; i++) {
          const v = hiddenWatchVideos[i];
          if (v && !v.paused && typeof v.pause === 'function') {
            try { v.pause(); } catch (e) {}
          }
        }
      }
    } catch (e) {}
  }

  function cleanupAdGridSlots() {
    if (shieldDisposed) return;
    const adElements = document.querySelectorAll(AD_GRID_SELECTOR);
    for (let i = 0; i < adElements.length; i++) {
      const adEl = adElements[i];
      adEl.dataset.nablaHandled = 'true';

      const parentGridItem = adEl.closest('ytd-rich-item-renderer, ytd-rich-section-renderer');
      if (parentGridItem) {
        parentGridItem.setAttribute('data-nabla-hidden', 'true');
        parentGridItem.style.setProperty('display', 'none', 'important');

        let backfilled = false;
        const parentRow = parentGridItem.closest('ytd-rich-grid-row');
        if (parentRow) {
          const rowContents = parentRow.querySelector('#contents');
          const nextRow = parentRow.nextElementSibling;
          if (rowContents && nextRow && nextRow.tagName === 'YTD-RICH-GRID-ROW') {
            const candidateReplacement = nextRow.querySelector(
              'ytd-rich-item-renderer:not([data-nabla-hidden="true"]):not(:has(ytd-ad-slot-renderer))'
            );
            if (candidateReplacement) {
              rowContents.appendChild(candidateReplacement);
              backfilled = true;
            }
          }
        }

        safeReport(
          'YOUTUBE',
          'BLOCKED',
          'Collapsed YouTube feed ad container',
          {
            slotType: adEl.tagName,
            parentContainer: parentGridItem.tagName,
            insideGridRow: Boolean(parentRow),
            backfilledRow: backfilled
          },
          1
        );
      }
    }
    silenceHiddenAdMedia();
  }

  // 4. MSE-Safe Video Ad Fast-Forwarder & Visible-Only Skipper
  let wasAdActive = false;
  let userPlaybackRate = 1.0;
  let lastSkipClickTime = -1000;
  let observedPlayer = null;
  let observedAdModule = null;
  let classObserver = null;
  let adModuleObserver = null;
  let boundVideo = null;
  let boundMediaListener = null;

  const MEDIA_EVENTS = ['play', 'playing', 'timeupdate', 'loadedmetadata', 'durationchange', 'ended'];

  const SKIP_BUTTON_SELECTOR =
    '.ytp-video-interstitial-buttoned-centered-layout button.ytp-skip-ad-button,' +
    'button.ytp-ad-skip-button,' +
    'button.ytp-ad-skip-button-modern,' +
    'button.ytp-skip-ad-button,' +
    '.ytp-skip-ad-button-modern,' +
    '.ytp-ad-skip-button,' +
    '.ytp-ad-skip-button-modern,' +
    '.ytp-skip-ad-button,' +
    '.ytp-ad-skip-button-container button,' +
    '.ytp-ad-skip-button-slot button';

  function isSkipButtonReady(btn, player) {
    if (!btn || btn.disabled) return false;
    let el = btn;
    while (el && el !== player && el !== document.body) {
      if (el.hidden || (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true')) {
        return false;
      }
      if (el.style && el.style.display === 'none') return false;
      const cs = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(el) : el.style;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
      el = el.parentElement;
    }
    const rect = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
    return Boolean(rect && rect.width > 4 && rect.height > 4);
  }

  function tryClickVisibleSkip(player) {
    const now = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    if (now - lastSkipClickTime < 200) return;

    const root = player || document;
    const buttons = root.querySelectorAll(SKIP_BUTTON_SELECTOR);
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i];
      if (typeof btn.click === 'function' && isSkipButtonReady(btn, player)) {
        lastSkipClickTime = now;
        try { btn.click(); } catch (e) {}
        safeReport('YOUTUBE', 'BLOCKED', `Clicked unlocked skip button (${btn.className || btn.tagName})`, {}, 0);
        break;
      }
    }

    const overlayClose = root.querySelector('.ytp-ad-overlay-close-button');
    if (overlayClose && typeof overlayClose.click === 'function' && isSkipButtonReady(overlayClose, player)) {
      lastSkipClickTime = now;
      try { overlayClose.click(); } catch (e) {}
      safeReport('YOUTUBE', 'BLOCKED', 'Closed video overlay banner ad', {}, 0);
    }
  }

  function checkIsAdActive(player) {
    if (!player) return false;

    // In-stream video ads strictly add .ad-showing or .ad-interrupting to the player container.
    // Relying solely on these classes prevents false positives on stale DOM elements during normal playback.
    return (
      player.classList.contains('ad-showing') ||
      player.classList.contains('ad-interrupting')
    );
  }

  function handleVideoAds(player) {
    if (shieldDisposed || !player) return;

    const isAdShowing = checkIsAdActive(player);

    if (!isAdShowing && !wasAdActive) {
      return;
    }

    const video = player.querySelector('video.html5-main-video') || player.querySelector('video');

    if (isAdShowing) {
      if (!wasAdActive) {
        userPlaybackRate =
          video && video.playbackRate && video.playbackRate <= 2 ? video.playbackRate : 1.0;
        wasAdActive = true;

        safeReport(
          'YOUTUBE',
          'BLOCKED',
          'In-stream video ad intercepted (cloaked & accelerated)',
          {
            duration: video && isFinite(video.duration) ? Number(video.duration.toFixed(2)) : 'loading'
          },
          1
        );
      }

      // 1. Always click any unlocked skip button immediately (including Visual Mode B end-cap
      //    interstitials where video has no src / duration === NaN!)
      tryClickVisibleSkip(player);

      // 2. Trigger Main-World native player.skipAd() / player.finishAd() immediately
      try {
        window.dispatchEvent(new CustomEvent('nabla-terminate-yt-ad'));
      } catch (e) {}

      if (!video) return;

      // 3. Fix readyState === 1 SABR freeze: advance playback when paused at readyState >= 1
      //    so Chromium buffers to readyState >= 2 instead of deadlocking at HAVE_METADATA
      if (video.paused && video.readyState >= 1) {
        try {
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (e) {}
      }

      // 4. Only seek to end of ad once readyState >= 2 (HAVE_CURRENT_DATA) to avoid SABR stalls
      if (
        video.readyState >= 2 &&
        isFinite(video.duration) &&
        video.duration > 0.5 &&
        video.currentTime < video.duration - 0.1
      ) {
        try {
          video.currentTime = video.duration;
        } catch (e) {}
      }
    } else if (wasAdActive) {
      // Ad finished: restore normal playback speed immediately (never override mute state)
      wasAdActive = false;
      if (!video) return;

      try {
        video.playbackRate = userPlaybackRate > 0 && userPlaybackRate <= 2 ? userPlaybackRate : 1.0;
      } catch (e) {}

      // Ensure main video resumes smoothly
      if (video.paused) {
        try {
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (e) {}
      }

      safeReport('YOUTUBE', 'INFO', 'Ad bypassed cleanly. Main video playing.', {}, 0);
    }
  }

  function unbindCurrentVideo() {
    if (boundVideo && boundMediaListener) {
      for (let i = 0; i < MEDIA_EVENTS.length; i++) {
        boundVideo.removeEventListener(MEDIA_EVENTS[i], boundMediaListener);
      }
    }
    boundVideo = null;
    boundMediaListener = null;
  }

  function detachPlayerObservers() {
    if (classObserver) {
      classObserver.disconnect();
      classObserver = null;
    }
    if (adModuleObserver) {
      adModuleObserver.disconnect();
      adModuleObserver = null;
    }
    observedPlayer = null;
    observedAdModule = null;
    unbindCurrentVideo();
  }

  /**
   * Returns ONLY the active watch/shorts/live/embed/miniplayer video container.
   * Strictly ignores homepage Masthead ads, in-feed video ads, #inline-preview-player,
   * and retained hidden ytd-watch-flexy[hidden] containers so hidden videos are never hooked or unmuted.
   */
  function getActiveWatchPlayer() {
    const p = (window.location && window.location.pathname) || '';
    const isShorts = p.startsWith('/shorts/');
    const activeMiniplayer = document.querySelector('ytd-miniplayer[active]');

    if (!isActiveWatchPath() && !activeMiniplayer) {
      return null;
    }

    let player = null;
    if (isShorts) {
      player = document.getElementById('shorts-player') || document.getElementById('movie_player');
    } else if (!isActiveWatchPath() && activeMiniplayer) {
      player = activeMiniplayer.querySelector('#movie_player') || document.getElementById('movie_player');
    } else {
      player = document.getElementById('movie_player');
    }

    if (!player) return null;
    if (player.id === 'inline-preview-player') return null;
    if (player.closest('ytd-video-preview, #inline-preview-player')) return null;

    const insideActiveMiniplayer = Boolean(activeMiniplayer && player.closest('ytd-miniplayer[active]'));
    if (!insideActiveMiniplayer) {
      if (
        player.closest(
          'ytd-watch-flexy[hidden], [hidden], #masthead-ad, ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-video-masthead-ad-v3-renderer, ytd-video-masthead-ad-primary-video-renderer, ytd-display-ad-renderer, [data-nabla-hidden="true"]'
        )
      ) {
        return null;
      }
    }

    return player;
  }

  function attachPlayerHooks(player) {
    if (shieldDisposed || !player) return;

    if (observedPlayer !== player) {
      if (classObserver) classObserver.disconnect();
      observedPlayer = player;
      classObserver = new MutationObserver(() => {
        handleVideoAds(player);
      });
      classObserver.observe(player, {
        attributes: true,
        attributeFilter: ['class']
      });
    }

    const adModule = player.querySelector('.ytp-ad-module');
    if (adModule && observedAdModule !== adModule) {
      if (adModuleObserver) adModuleObserver.disconnect();
      observedAdModule = adModule;
      adModuleObserver = new MutationObserver(() => {
        if (checkIsAdActive(player)) {
          handleVideoAds(player);
        }
      });
      adModuleObserver.observe(adModule, { childList: true, subtree: true });
    }

    const video = player.querySelector('video.html5-main-video') || player.querySelector('video');
    if (video && boundVideo !== video) {
      unbindCurrentVideo();
      boundVideo = video;
      boundMediaListener = () => {
        if (wasAdActive || checkIsAdActive(player)) {
          handleVideoAds(player);
        }
      };
      for (let i = 0; i < MEDIA_EVENTS.length; i++) {
        video.addEventListener(MEDIA_EVENTS[i], boundMediaListener, { passive: true });
      }
    }

    handleVideoAds(player);
  }

  // 5. Anti-Adblock Enforcement Modal Neutralizer & Video Resumer
  function dismissEnforcementModal() {
    if (shieldDisposed) return;
    const modal = document.querySelector(
      'ytd-enforcement-message-view-model, ' +
      'tp-yt-paper-dialog:has(ytd-enforcement-message-view-model), ' +
      '.ytd-popup-container:has(ytd-enforcement-message-view-model)'
    );

    if (modal) {
      const dismissBtn = modal.querySelector('#dismiss-button, button[aria-label*="dismiss" i], yt-button-renderer button');
      if (dismissBtn) {
        try { dismissBtn.click(); } catch (e) {}
      }
      modal.remove();

      const backdrop = document.querySelector('tp-yt-iron-overlay-backdrop.opened, tp-yt-iron-overlay-backdrop');
      if (backdrop) {
        backdrop.removeAttribute('opened');
        backdrop.remove();
      }

      // Unlock body scroll
      if (document.body) {
        document.body.style.setProperty('overflow-y', 'auto', 'important');
      }
      if (document.documentElement) {
        document.documentElement.style.setProperty('overflow-y', 'auto', 'important');
      }

      // Resume HTML5 video playback ONLY on the active watch player (never hidden/homepage videos)
      const activePlayer = getActiveWatchPlayer();
      const video =
        activePlayer &&
        (activePlayer.querySelector('video.html5-main-video') || activePlayer.querySelector('video'));
      if (video && video.paused) {
        video.play().catch(() => {});
      }

      safeReport('YOUTUBE', 'BLOCKED', 'Neutralized YouTube anti-adblock enforcement modal and resumed video', {}, 1);
    }
  }

  function runSyncCheck() {
    if (shieldDisposed) return;
    dismissEnforcementModal();
    const player = getActiveWatchPlayer();
    if (player) {
      attachPlayerHooks(player);
    } else if (observedPlayer) {
      detachPlayerObservers();
    }
    cleanupAdGridSlots();
  }

  let feedRafScheduled = false;
  const feedObserver = new MutationObserver((mutations) => {
    if (shieldDisposed || feedRafScheduled) return;

    let relevantAddition = false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (observedPlayer && observedPlayer.contains(m.target)) continue;

      const added = m.addedNodes;
      for (let j = 0; j < added.length; j++) {
        if (added[j].nodeType === 1) {
          relevantAddition = true;
          break;
        }
      }
      if (relevantAddition) break;
    }

    if (!relevantAddition) return;

    feedRafScheduled = true;
    requestAnimationFrame(() => {
      feedRafScheduled = false;
      runSyncCheck();
    });
  });

  const enforcementTimer = setInterval(() => {
    if (shieldDisposed) {
      clearInterval(enforcementTimer);
      return;
    }
    runSyncCheck();
  }, 250);

  // Cleanly tear down orphaned observers if extension is reloaded in chrome://extensions
  function disposeOrphanedShield() {
    if (shieldDisposed) return;
    shieldDisposed = true;
    clearInterval(enforcementTimer);
    feedObserver.disconnect();
    if (classObserver) classObserver.disconnect();
    if (adModuleObserver) adModuleObserver.disconnect();
    unbindCurrentVideo();
    window.removeEventListener('nabla-yt-main-log', onMainWorldLog);
    window.removeEventListener('yt-navigate-finish', runSyncCheck);
    window.removeEventListener('yt-navigate-start', onNavigateStart);
  }

  function onNavigateStart() {
    if (shieldDisposed) return;
    wasAdActive = false;
    detachPlayerObservers();
    silenceHiddenAdMedia();
  }

  window.addEventListener('nabla-context-invalidated', disposeOrphanedShield, { once: true });
  window.addEventListener('yt-navigate-start', onNavigateStart, { passive: true });

  function startFeedObserver() {
    if (shieldDisposed) return;
    const root = document.body || document.documentElement;
    if (root) {
      feedObserver.observe(root, { childList: true, subtree: true });
    }
    runSyncCheck();
  }

  window.addEventListener('yt-navigate-finish', runSyncCheck, { passive: true });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startFeedObserver, { once: true });
  } else {
    startFeedObserver();
  }
})();
