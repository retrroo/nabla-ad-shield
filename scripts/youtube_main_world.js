/**
 * Nabla Ad Shield — Layer 3A: YouTube Main-World Root Ad Blocker
 * Runs in MAIN world at document_start on *.youtube.com.
 *
 * Implements the proven 2025/2026 uBlock Origin (quick-fixes) & AdGuard (specific.txt)
 * root-level YouTube adblocking pipeline:
 *  1. Outbound /youtubei/v1/player request parameter signing (eAFgAQ / 8AUB / CHANNEL / pyv)
 *     so YouTube's server serves clean ad-free streams without triggering UNPLAYABLE.
 *  2. Inbound streaming generator (.next), jspbResponseCtor, Fetch, and XHR payload pruning
 *     (strips adPlacements, adSlots, playerAds before the player ever sees them).
 *  3. Node.prototype.appendChild proxy to prevent YouTube's about:blank iframe fetch bypass.
 *  4. Promise.prototype.then proxy to disarm onAbnormalityDetected anti-adblock checks.
 *  5. 17000ms native-code setTimeout delay defuser (nano-stb / adjust-setTimeout).
 *  6. Automatic ytd-watch-flexy[player-unavailable] attribute removal & loadVideoById recovery.
 *  7. Server-Side Ad Pod (ssap) instant timestamp jump & native movie_player.skipAd() fallback.
 */

(function initYouTubeMainWorld() {
  'use strict';

  function isShieldDisabled() {
    try {
      const rootData = document.documentElement?.dataset;
      if (rootData && (rootData.nablaDisabled === 'true' || rootData.nablaYoutubeDisabled === 'true')) {
        return true;
      }
      return sessionStorage.getItem('__nabla_off') === '1';
    } catch (e) {
      return false;
    }
  }

  if (isShieldDisabled()) return;

  // 0. Clean stale anti-adblock flags and repair muted state left by previous extension versions
  try {
    sessionStorage.removeItem('yt-player-ad-block');
    sessionStorage.removeItem('yt-remote-session-app');
  } catch (e) {}
  function clearPersistentMute() {
    const repairMuted = (raw) => {
      if (!raw || typeof raw !== 'string') return null;
      let next = raw;
      if (next.includes('"muted":true')) {
        next = next.replace(/"muted":true/g, '"muted":false');
      }
      if (next.includes('\\"muted\\":true')) {
        next = next.replace(/\\"muted\\":true/g, '\\"muted\\":false');
      }
      return next !== raw ? next : null;
    };
    try {
      const fixedLocal = repairMuted(localStorage.getItem('yt-player-volume'));
      if (fixedLocal !== null) {
        localStorage.setItem('yt-player-volume', fixedLocal);
      }
    } catch (e) {}
    try {
      const fixedSess = repairMuted(sessionStorage.getItem('yt-player-volume'));
      if (fixedSess !== null) {
        sessionStorage.setItem('yt-player-volume', fixedSess);
      }
    } catch (e) {}
  }
  clearPersistentMute();

  // Track SPA watch/live/embed navigation so muteOnStart stripping & outbound signing
  // NEVER apply to homepage (/), Masthead video ads, in-feed video ads, or inline hover previews.
  let pendingWatchNav = false;
  try {
    window.addEventListener(
      'yt-navigate-start',
      (e) => {
        const endpoint = e?.detail?.endpoint;
        const u =
          e?.detail?.url ||
          endpoint?.commandMetadata?.webCommandMetadata?.url ||
          '';
        pendingWatchNav =
          Boolean(endpoint?.watchEndpoint) ||
          /^\/(watch|live|shorts|embed)\b/.test(u) ||
          u.includes('/watch?');
      },
      { capture: true, passive: true }
    );
    const resetPendingWatchNav = () => {
      pendingWatchNav = false;
    };
    window.addEventListener('yt-navigate-finish', resetPendingWatchNav, { passive: true });
    window.addEventListener('yt-navigate-error', resetPendingWatchNav, { passive: true });
  } catch (e) {}

  function isWatchPlaybackContext() {
    try {
      const p = location.pathname || '';
      if (p === '/watch' || p.startsWith('/live/') || p.startsWith('/embed/')) {
        return true;
      }
    } catch (e) {}
    return pendingWatchNav;
  }

  const origJsonParse = window.JSON.parse;
  const origJsonStringify = window.JSON.stringify;
  const REAL_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
  const YT_PRUNABLE_URL_REGEX =
    /youtubei\/v1\/(player|get_watch|next|browse|search|resolve_url)|\/watch\?[tv]=|\/playlist\?list=/i;

  function isPrunableYouTubeUrl(url, allowEmpty = false) {
    if (!url || typeof url !== 'string') return allowEmpty;
    if (url.includes('get_drm_license')) return false;
    return YT_PRUNABLE_URL_REGEX.test(url);
  }

  function parseStartTimeSeconds() {
    try {
      const raw = new URLSearchParams(location.search).get('t');
      if (!raw) return 0;
      if (/^\d+$/.test(raw)) return parseInt(raw, 10) || 0;
      let total = 0;
      const h = raw.match(/(\d+)h/i);
      const m = raw.match(/(\d+)m/i);
      const s = raw.match(/(\d+)s/i);
      if (h) total += parseInt(h[1], 10) * 3600;
      if (m) total += parseInt(m[1], 10) * 60;
      if (s) total += parseInt(s[1], 10);
      if (total > 0) return total;
      const parsed = parseInt(raw, 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch (e) {
      return 0;
    }
  }

  let coldSabrReloadVid = null;
  const coldSabrReloadedVids = new Set();

  function inspectColdSabrPlayerResponse(val) {
    try {
      if (
        val &&
        typeof val === 'object' &&
        Boolean(val.streamingData?.serverAbrStreamingUrl) &&
        (Array.isArray(val.adPlacements) || Array.isArray(val.adSlots) || Array.isArray(val.playerAds))
      ) {
        const vid =
          (typeof val.videoDetails?.videoId === 'string' && REAL_VIDEO_ID_REGEX.test(val.videoDetails.videoId)
            ? val.videoDetails.videoId
            : null) || new URLSearchParams(location.search).get('v');
        if (vid && !coldSabrReloadedVids.has(vid)) {
          coldSabrReloadVid = vid;
        }
      }
    } catch (e) {}
  }

  function tryColdSabrReload() {
    try {
      if (!coldSabrReloadVid) return false;
      if (location.pathname !== '/watch') return false;

      const urlVid = new URLSearchParams(location.search).get('v');
      const targetVid = urlVid || coldSabrReloadVid;
      if (!targetVid || targetVid !== coldSabrReloadVid || coldSabrReloadedVids.has(targetVid)) {
        return false;
      }

      const player = document.getElementById('movie_player');
      if (!player || typeof player.loadVideoById !== 'function') return false;
      if (typeof player.closest === 'function' && player.closest('ytd-watch-flexy[hidden], [hidden]')) {
        return false;
      }

      const ageGate = document.querySelector?.(
        'yt-playability-error-supported-renderers#error-screen a[href^="//support.google.com/youtube/answer/2802245"]'
      );
      if (ageGate) return false;

      const status = player.getPlayerResponse?.()?.playabilityStatus?.status;
      if (status === 'LOGIN_REQUIRED' || status === 'CONTENT_CHECK_REQUIRED') return false;

      coldSabrReloadedVids.add(targetVid);
      coldSabrReloadVid = null;
      const startSec = parseStartTimeSeconds();
      player.loadVideoById(targetVid, startSec);
      emitMainLog('Reloaded cold SABR stream with clean signed parameters', {
        videoId: targetVid,
        startSec
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  let lastLogTime = 0;
  function emitMainLog(message, details = {}) {
    const now = performance.now();
    if (now - lastLogTime < 1000) return;
    lastLogTime = now;
    try {
      window.dispatchEvent(
        new CustomEvent('nabla-yt-main-log', {
          detail: { message, details }
        })
      );
    } catch (e) {}
  }

  // 1. Defuse YouTube's 17-second artificial anti-adblock delay timer (uBO nano-stb / AdGuard adjust-setTimeout)
  try {
    const setTimeoutHandler = {
      apply(target, thisArg, args) {
        const fn = args[0];
        const delay = args[1];
        if (
          typeof fn === 'function' &&
          (delay === 17000 || (delay >= 13000 && delay <= 20000)) &&
          Function.prototype.toString.call(fn).includes('[native code]')
        ) {
          args[1] = Math.max(1, Math.floor(delay * 0.001));
        }
        return Reflect.apply(target, thisArg, args);
      }
    };
    window.setTimeout = new Proxy(window.setTimeout, setTimeoutHandler);
  } catch (e) {}

  // 2. Prevent YouTube from bypassing window.fetch / window.Request via hidden about:blank iframes (AdGuard line 383 / uBO line 50)
  try {
    const appendChildHandler = {
      apply(target, thisArg, args) {
        const res = Reflect.apply(target, thisArg, args);
        try {
          if (res instanceof HTMLIFrameElement && res.src === 'about:blank' && res.contentWindow) {
            res.contentWindow.fetch = window.fetch;
            res.contentWindow.Request = window.Request;
          }
        } catch (e) {}
        return res;
      }
    };
    Node.prototype.appendChild = new Proxy(Node.prototype.appendChild, appendChildHandler);
  } catch (e) {}

  // 3. Disarm onAbnormalityDetected + Hook streaming .next() & jspbResponseCtor (AdGuard lines 378, 396, 397, 400)
  try {
    let initialDataCloned = false;

    let initialPlayerResponseCloned = false;

    const nextChunkProxyHandler = {
      apply(target, thisArg, args) {
        const chunk = args[0];
        if (typeof chunk?.value === 'string' && (chunk.value.includes('playerResponse') || chunk.value.includes('adPlacements') || chunk.value.includes('adSlots') || chunk.value.includes('playerAds') || chunk.value.includes('muteOnStart'))) {
          try {
            let str = chunk.value;
            if (isWatchPlaybackContext() && (str.includes('"muteOnStart":true') || str.includes('"muteOnStart": true'))) {
              str = str.replace(/"muteOnStart":\s*true/g, '"muteOnStart":false');
              if (str.includes('"youThereRenderer":')) {
                str = str.replace('"youThereRenderer":', '"no_youThereRenderer":');
              }
            }
            if (/"(adPlacements|adSlots|playerAds)"\s*:\s*\[/.test(str)) {
              str = str.replace(/"(adPlacements|adSlots|playerAds)"(\s*:\s*\[)/g, '"no_ads"$2');
              emitMainLog('Blocked YouTube ad payload in streaming response', { source: 'stream-next' });
            }
            chunk.value = str;
            args[0] = chunk;
          } catch (e) {}
        }
        return Reflect.apply(target, thisArg, args);
      }
    };

    const jspbProxyHandler = {
      apply(target, thisArg, args) {
        const res = Reflect.apply(target, thisArg, args);
        if (res?.responseContext) {
          try {
            let prunedJspb = false;
            if (Array.isArray(res.adPlacements)) { delete res.adPlacements; prunedJspb = true; }
            if (Array.isArray(res.adSlots)) { delete res.adSlots; prunedJspb = true; }
            if (Array.isArray(res.playerAds)) { delete res.playerAds; prunedJspb = true; }
            if (prunedJspb) {
              emitMainLog('Blocked YouTube ad payload in JSPB constructor', { source: 'jspbResponseCtor' });
            }
            if (isWatchPlaybackContext()) {
              if (res.playerConfig?.audioConfig?.muteOnStart) {
                delete res.playerConfig.audioConfig.muteOnStart;
                if (res.messages?.[0]?.youThereRenderer) {
                  delete res.messages[0].youThereRenderer;
                }
              }
              if (res.audioConfig?.muteOnStart) {
                delete res.audioConfig.muteOnStart;
              }
            }
            if (res.contents || res.header || res.continuationContents || res.onResponseReceivedActions || res.onResponseReceivedEndpoints) {
              pruneAdObject(res);
            }
          } catch (e) {}
        }
        return res;
      }
    };

    const promiseThenHandler = {
      apply(target, thisArg, args) {
        try {
          if (!initialDataCloned && window.ytInitialData) {
            window.ytInitialData = pruneAdObject(origJsonParse(origJsonStringify(window.ytInitialData)));
            initialDataCloned = true;
          }
          if (!initialPlayerResponseCloned && window.ytInitialPlayerResponse) {
            window.ytInitialPlayerResponse = pruneAdObject(window.ytInitialPlayerResponse);
            initialPlayerResponseCloned = true;
          }
        } catch (e) {}

        const fn = args[0];
        if (typeof fn === 'function') {
          try {
            const fnStr = Function.prototype.toString.call(fn);
            if (fnStr.includes('onAbnormalityDetected')) {
              args[0] = function () {};
            } else if (fnStr.includes('.next(')) {
              args[0] = new Proxy(fn, nextChunkProxyHandler);
            } else if (fnStr.includes('jspbResponseCtor')) {
              args[0] = new Proxy(fn, jspbProxyHandler);
            }
          } catch (e) {}
        }
        return Reflect.apply(target, thisArg, args);
      }
    };

    window.Promise.prototype.then = new Proxy(window.Promise.prototype.then, promiseThenHandler);
  } catch (e) {}

  // 4. Intercept Response.prototype.text & Response.prototype.json + ytInitialData
  //    to strip player ads AND homepage/browse Masthead & in-feed ad renderers at the JSON root.
  const BROWSE_AD_RENDERER_KEYS = new Set([
    'adSlotRenderer',
    'inFeedAdLayoutRenderer',
    'displayAdRenderer',
    'statementBannerRenderer',
    'bannerPromoRenderer',
    'brandVideoShelfRenderer',
    'brandVideoSingletonRenderer',
    'videoMastheadAdRenderer',
    'videoMastheadAdV3Renderer',
    'webMastheadAdRenderer',
    'mastheadAdRenderer',
    'pageTopAdLayoutRenderer',
    'carouselAdRenderer',
    'primetimePromoRenderer',
    'promotedSparklesWebRenderer',
    'promotedVideoRenderer',
    'compactPromotedVideoRenderer'
  ]);

  const BROWSE_CONTAINER_KEYS = [
    'header',
    'twoColumnBrowseResultsRenderer',
    'singleColumnBrowseResultsRenderer',
    'twoColumnSearchResultsRenderer',
    'twoColumnWatchNextResults',
    'secondaryResults',
    'tabRenderer',
    'richGridRenderer',
    'richGridRowRenderer',
    'sectionListRenderer',
    'itemSectionRenderer',
    'richSectionRenderer',
    'continuationContents',
    'richGridContinuation',
    'sectionListContinuation',
    'itemSectionContinuation',
    'appendContinuationItemsAction',
    'reloadContinuationItemsCommand',
    'content',
    'primaryResults'
  ];

  const BROWSE_ARRAY_KEYS = [
    'tabs',
    'onResponseReceivedActions',
    'onResponseReceivedEndpoints'
  ];

  const BROWSE_AD_TEXT_HINT_REGEX =
    /"(videoMastheadAdV3Renderer|videoMastheadAdRenderer|webMastheadAdRenderer|mastheadAdRenderer|adSlotRenderer|inFeedAdLayoutRenderer|displayAdRenderer|brandVideoShelfRenderer|brandVideoSingletonRenderer|primetimePromoRenderer|compactPromotedVideoRenderer)"/;

  const AD_ARRAY_KEY_TEXT_REGEX = /"(adPlacements|adSlots|playerAds)"(\s*:\s*\[)/g;

  function hasAnyBrowseAdKey(obj) {
    if (!obj || typeof obj !== 'object') return false;
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      if (BROWSE_AD_RENDERER_KEYS.has(keys[i])) return true;
    }
    return false;
  }

  function isBrowseAdItem(item) {
    if (!item || typeof item !== 'object') return false;
    if (hasAnyBrowseAdKey(item)) return true;
    if (item.richItemRenderer?.content && hasAnyBrowseAdKey(item.richItemRenderer.content)) return true;
    if (item.richSectionRenderer?.content && hasAnyBrowseAdKey(item.richSectionRenderer.content)) return true;
    if (Array.isArray(item.itemSectionRenderer?.contents) && item.itemSectionRenderer.contents.length > 0) {
      if (item.itemSectionRenderer.contents.every((c) => isBrowseAdItem(c))) return true;
    }
    return false;
  }

  function pruneBrowseAdTree(node, seen, depth) {
    if (!node || typeof node !== 'object' || depth > 14 || seen.has(node)) return false;
    seen.add(node);

    let removed = false;

    // Strip direct browse/header ad renderer keys
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      if (BROWSE_AD_RENDERER_KEYS.has(keys[i])) {
        delete node[keys[i]];
        removed = true;
      }
    }

    // Strip richGridRenderer.masthead / header masthead ad slots
    if (node.masthead && typeof node.masthead === 'object') {
      if (hasAnyBrowseAdKey(node.masthead)) {
        delete node.masthead;
        removed = true;
      } else if (pruneBrowseAdTree(node.masthead, seen, depth + 1)) {
        removed = true;
      }
    }

    // Filter feed / section / continuation item arrays cleanly without touching organic videos
    if (Array.isArray(node.contents)) {
      const beforeLen = node.contents.length;
      const filtered = [];
      for (let i = 0; i < beforeLen; i++) {
        const entry = node.contents[i];
        if (isBrowseAdItem(entry)) {
          removed = true;
          continue;
        }
        if (entry && typeof entry === 'object' && !entry.videoRenderer && !entry.richItemRenderer) {
          if (pruneBrowseAdTree(entry, seen, depth + 1)) removed = true;
        }
        filtered.push(entry);
      }
      if (filtered.length !== beforeLen) {
        node.contents = filtered;
      }
    } else if (node.contents && typeof node.contents === 'object') {
      if (pruneBrowseAdTree(node.contents, seen, depth + 1)) removed = true;
    }

    if (Array.isArray(node.continuationItems)) {
      const beforeLen = node.continuationItems.length;
      const filtered = [];
      for (let i = 0; i < beforeLen; i++) {
        const entry = node.continuationItems[i];
        if (isBrowseAdItem(entry)) {
          removed = true;
          continue;
        }
        if (entry && typeof entry === 'object' && !entry.videoRenderer && !entry.richItemRenderer && !entry.compactVideoRenderer && !entry.lockupViewModel) {
          if (pruneBrowseAdTree(entry, seen, depth + 1)) removed = true;
        }
        filtered.push(entry);
      }
      if (filtered.length !== beforeLen) {
        node.continuationItems = filtered;
      }
    }

    // Filter watch sidebar secondaryResults.results arrays (adSlotRenderer, compactPromotedVideoRenderer)
    // while keeping organic compactVideoRenderer / lockupViewModel items intact
    if (Array.isArray(node.results)) {
      const beforeLen = node.results.length;
      const filtered = [];
      for (let i = 0; i < beforeLen; i++) {
        const entry = node.results[i];
        if (isBrowseAdItem(entry)) {
          removed = true;
          continue;
        }
        if (entry && typeof entry === 'object' && !entry.compactVideoRenderer && !entry.videoRenderer && !entry.lockupViewModel) {
          if (pruneBrowseAdTree(entry, seen, depth + 1)) removed = true;
        }
        filtered.push(entry);
      }
      if (filtered.length !== beforeLen) {
        node.results = filtered;
      }
    } else if (node.results && typeof node.results === 'object') {
      if (pruneBrowseAdTree(node.results, seen, depth + 1)) removed = true;
    }

    for (let i = 0; i < BROWSE_CONTAINER_KEYS.length; i++) {
      const k = BROWSE_CONTAINER_KEYS[i];
      if (node[k] && typeof node[k] === 'object') {
        if (pruneBrowseAdTree(node[k], seen, depth + 1)) removed = true;
      }
    }

    for (let i = 0; i < BROWSE_ARRAY_KEYS.length; i++) {
      const arr = node[BROWSE_ARRAY_KEYS[i]];
      if (Array.isArray(arr)) {
        for (let j = 0; j < arr.length; j++) {
          if (arr[j] && typeof arr[j] === 'object') {
            if (pruneBrowseAdTree(arr[j], seen, depth + 1)) removed = true;
          }
        }
      }
    }

    return removed;
  }

  function stripAdKeysFromString(str) {
    if (typeof str !== 'string') return str;
    let modified = str;
    // Strictly replace ONLY array values (:[) so YouTube's 5.00s boolean honeypot canary
    // ({"adPlacements":true,"playerAds":true,...}) stays 100% unmodified with zero logs!
    AD_ARRAY_KEY_TEXT_REGEX.lastIndex = 0;
    if (AD_ARRAY_KEY_TEXT_REGEX.test(modified)) {
      AD_ARRAY_KEY_TEXT_REGEX.lastIndex = 0;
      emitMainLog('Blocked YouTube ad payload in network response', { source: 'fetch-text' });
      modified = modified.replace(AD_ARRAY_KEY_TEXT_REGEX, '"no_ads"$2');
    }
    if (
      isWatchPlaybackContext() &&
      (modified.includes('"muteOnStart":true') || modified.includes('"muteOnStart": true'))
    ) {
      modified = modified.replace(/"muteOnStart":\s*true/g, '"muteOnStart":false');
    }
    if (BROWSE_AD_TEXT_HINT_REGEX.test(modified) && modified.trimStart().startsWith('{')) {
      try {
        const parsed = origJsonParse(modified);
        if (parsed && typeof parsed === 'object') {
          pruneAdObject(parsed);
          modified = origJsonStringify(parsed);
        }
      } catch (e) {}
    }
    return modified;
  }

  function pruneAdObject(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    try {
      if (Array.isArray(obj)) {
        for (let i = 0; i < obj.length; i++) {
          const item = obj[i];
          if (item && typeof item === 'object') {
            if (item.playerResponse && typeof item.playerResponse === 'object') {
              pruneAdObject(item.playerResponse);
            }
            if (item.response && typeof item.response === 'object') {
              pruneAdObject(item.response);
            }
            if (
              Array.isArray(item.adPlacements) ||
              Array.isArray(item.adSlots) ||
              Array.isArray(item.playerAds)
            ) {
              pruneAdObject(item);
            }
          }
        }
        return obj;
      }

      let pruned = false;
      // Prune adPlacements/adSlots/playerAds unconditionally (including SABR serverAbrStreamingUrl
      // & /youtubei/v1/player/ad_break responses), STRICTLY requiring Array.isArray() so
      // YouTube's boolean honeypot canary (adPlacements: true, playerAds: true) is untouched!
      if (Array.isArray(obj.adPlacements)) { delete obj.adPlacements; pruned = true; }
      if (Array.isArray(obj.adSlots)) { delete obj.adSlots; pruned = true; }
      if (Array.isArray(obj.playerAds)) { delete obj.playerAds; pruned = true; }

      if (isWatchPlaybackContext()) {
        if (obj.playerConfig?.audioConfig?.muteOnStart) {
          delete obj.playerConfig.audioConfig.muteOnStart;
        }
        if (obj.audioConfig?.muteOnStart) {
          delete obj.audioConfig.muteOnStart;
        }
      }
      if (obj.playerResponse && typeof obj.playerResponse === 'object') {
        pruneAdObject(obj.playerResponse);
      }
      if (obj.endpoint?.watchEndpoint?.unserializedPrefetchData?.playerResponse) {
        pruneAdObject(obj.endpoint.watchEndpoint.unserializedPrefetchData.playerResponse);
      }
      if (obj.auxiliaryUi?.messageRenderers?.bkaEnforcementMessageViewModel) {
        delete obj.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel;
        pruned = true;
      }
      if (obj.auxiliaryUi?.messageRenderers?.enforcementMessageViewModel) {
        delete obj.auxiliaryUi.messageRenderers.enforcementMessageViewModel;
        pruned = true;
      }
      if (
        obj.contents ||
        obj.header ||
        obj.continuationContents ||
        obj.onResponseReceivedActions ||
        obj.onResponseReceivedEndpoints
      ) {
        if (pruneBrowseAdTree(obj, new Set(), 0)) {
          pruned = true;
        }
      }
      if (pruned) {
        emitMainLog('Pruned YouTube ad object before player init', { source: 'object-prune' });
      }
    } catch (e) {}
    return obj;
  }

  // Transparent ytInitialData trap: prunes homepage Masthead, sidebar & in-feed ad slots before Polymer mounts them
  try {
    let _ytInitialData = window.ytInitialData ? pruneAdObject(window.ytInitialData) : window.ytInitialData;
    const ytDataDesc = Object.getOwnPropertyDescriptor(window, 'ytInitialData');
    if (!ytDataDesc || ytDataDesc.configurable !== false) {
      Object.defineProperty(window, 'ytInitialData', {
        configurable: true,
        enumerable: true,
        get() {
          return _ytInitialData;
        },
        set(val) {
          _ytInitialData = pruneAdObject(val);
        }
      });
    }
  } catch (e) {}

  // Transparent ytInitialPlayerResponse trap: prunes inline cold /watch adPlacements/adSlots/playerAds
  // BEFORE #movie_player initializes and flags cold SABR reloads (VariantA) so playback starts in ~1.5s
  try {
    let _ytInitialPlayerResponse = window.ytInitialPlayerResponse;
    if (_ytInitialPlayerResponse) {
      inspectColdSabrPlayerResponse(_ytInitialPlayerResponse);
      _ytInitialPlayerResponse = pruneAdObject(_ytInitialPlayerResponse);
      tryColdSabrReload();
    }
    const ytPlayerDesc = Object.getOwnPropertyDescriptor(window, 'ytInitialPlayerResponse');
    if (!ytPlayerDesc || ytPlayerDesc.configurable !== false) {
      Object.defineProperty(window, 'ytInitialPlayerResponse', {
        configurable: true,
        enumerable: true,
        get() {
          return _ytInitialPlayerResponse;
        },
        set(val) {
          inspectColdSabrPlayerResponse(val);
          _ytInitialPlayerResponse = pruneAdObject(val);
          tryColdSabrReload();
        }
      });
    }
  } catch (e) {}

  // URL-scoped Response.prototype.text & Response.prototype.json pruning (skips get_drm_license & non-YT URLs)
  try {
    if (typeof window.Response !== 'undefined') {
      if (Response.prototype.text) {
        Response.prototype.text = new Proxy(Response.prototype.text, {
          apply(target, thisArg, args) {
            const url = thisArg?.url || '';
            const promise = Reflect.apply(target, thisArg, args);
            if (!isPrunableYouTubeUrl(url, true)) {
              return promise;
            }
            return promise.then((text) => stripAdKeysFromString(text));
          }
        });
      }
      if (Response.prototype.json) {
        Response.prototype.json = new Proxy(Response.prototype.json, {
          apply(target, thisArg, args) {
            const url = thisArg?.url || '';
            const promise = Reflect.apply(target, thisArg, args);
            if (!isPrunableYouTubeUrl(url, true)) {
              return promise;
            }
            return promise.then((data) => pruneAdObject(data));
          }
        });
      }
    }
  } catch (e) {}

  // URL-scoped inbound XMLHttpRequest response pruning (covers XHR /player, ad_break, /next, /browse, /resolve_url)
  try {
    if (typeof window.XMLHttpRequest !== 'undefined' && window.XMLHttpRequest.prototype) {
      const xhrUrls = new WeakMap();
      const xhrTextCache = new WeakMap();

      if (typeof window.XMLHttpRequest.prototype.open === 'function') {
        window.XMLHttpRequest.prototype.open = new Proxy(window.XMLHttpRequest.prototype.open, {
          apply(target, thisArg, args) {
            try {
              if (thisArg && typeof args[1] === 'string') {
                xhrUrls.set(thisArg, args[1]);
                xhrTextCache.delete(thisArg);
              }
            } catch (e) {}
            return Reflect.apply(target, thisArg, args);
          }
        });
      }

      const respTextDesc = Object.getOwnPropertyDescriptor(window.XMLHttpRequest.prototype, 'responseText');
      if (respTextDesc && typeof respTextDesc.get === 'function' && respTextDesc.configurable !== false) {
        Object.defineProperty(window.XMLHttpRequest.prototype, 'responseText', {
          configurable: true,
          enumerable: respTextDesc.enumerable !== false,
          get() {
            const raw = respTextDesc.get.call(this);
            const url = xhrUrls.get(this) || this.responseURL || '';
            if (typeof raw !== 'string' || !isPrunableYouTubeUrl(url, false)) {
              return raw;
            }
            const cached = xhrTextCache.get(this);
            if (cached && cached.raw === raw) {
              return cached.processed;
            }
            const processed = stripAdKeysFromString(raw);
            xhrTextCache.set(this, { raw, processed });
            return processed;
          }
        });
      }

      const respDesc = Object.getOwnPropertyDescriptor(window.XMLHttpRequest.prototype, 'response');
      if (respDesc && typeof respDesc.get === 'function' && respDesc.configurable !== false) {
        Object.defineProperty(window.XMLHttpRequest.prototype, 'response', {
          configurable: true,
          enumerable: respDesc.enumerable !== false,
          get() {
            const raw = respDesc.get.call(this);
            const url = xhrUrls.get(this) || this.responseURL || '';
            if (!isPrunableYouTubeUrl(url, false)) {
              return raw;
            }
            if (typeof raw === 'string') {
              const cached = xhrTextCache.get(this);
              if (cached && cached.raw === raw) {
                return cached.processed;
              }
              const processed = stripAdKeysFromString(raw);
              xhrTextCache.set(this, { raw, processed });
              return processed;
            }
            if (raw && typeof raw === 'object') {
              return pruneAdObject(raw);
            }
            return raw;
          }
        });
      }
    }
  } catch (e) {}

  // 5. Outbound /youtubei/v1/player Request Signing & Automatic UNPLAYABLE Recovery (AdGuard lines 390 & 391)
  try {
    const STRATEGIES = ['param_first', 'param_second', 'pyv', 'client_screen', 'ad_type'];
    const S_PYV = 'pyv';
    const S_PARAM1 = 'param_first';
    const S_PARAM2 = 'param_second';
    const S_CLIENT = 'client_screen';
    const S_ADTYPE = 'ad_type';
    const S_NONE = 'none';
    const P_EAFG = 'eAFgAQ';
    const P_8AUB = '8AUB';
    const P_YAHI = 'YAHI';
    const SCREEN_CHANNEL = 'CHANNEL';

    let currentStrategy = STRATEGIES[0];
    let currentVideoId = null;
    let forcedChannelScreen = false;
    const recoveredVideos = new Set();

    const isShortsOrTv = () => location.href.includes('/shorts/') || location.href.includes('youtube.com/tv');
    const isEmbed = () => location.pathname.startsWith('/embed/');
    const origVisDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');

    const forceVisibleState = () => {
      try {
        Object.defineProperty(document, 'visibilityState', {
          get: () => 'visible',
          configurable: true
        });
      } catch (e) {}
    };

    const restoreVisibleState = () => {
      try {
        if (origVisDesc) Object.defineProperty(document, 'visibilityState', origVisDesc);
      } catch (e) {}
    };

    const setStrategy = (s) => {
      currentStrategy = s;
    };

    const cleanAppInstallData = (reqObj) => {
      if (reqObj.playbackContext || reqObj.playerRequest) {
        delete reqObj.context?.client?.configInfo?.appInstallData;
      }
    };

    const applyChannelScreen = (reqObj) => {
      if (reqObj.context.client.clientScreen !== SCREEN_CHANNEL) {
        forcedChannelScreen = true;
        reqObj.context.client.clientScreen = SCREEN_CHANNEL;
      }
    };

    const makeRetryCounter = () => {
      let lastVid = null;
      let lastStrat = null;
      let count = 0;
      return (strat, vid) => {
        try {
          if (!strat || !vid) return false;
          if (lastVid === vid && lastStrat === strat) {
            count++;
          } else {
            lastVid = vid;
            lastStrat = strat;
            count = 1;
          }
          if (count >= 2) {
            count = 0;
            return true;
          }
          return false;
        } catch (e) {
          return false;
        }
      };
    };

    let shouldAdvanceStrategy = makeRetryCounter();

    const trackVideoChange = (reqObj) => {
      const vid = reqObj?.videoId || reqObj?.playerRequest?.videoId;
      if (vid) {
        if (currentVideoId && currentVideoId !== vid) {
          setStrategy(STRATEGIES[0]);
          forcedChannelScreen = false;
          shouldAdvanceStrategy = makeRetryCounter();
          recoveredVideos.clear();
        }
        currentVideoId = vid;
      }
    };

    const patchOutboundRequest = (reqObj, pbCtx, strat) => {
      try {
        if (!reqObj?.context?.client || !pbCtx || typeof pbCtx !== 'object' || !strat) return;
        if ('vis' in pbCtx || 'lactMilliseconds' in pbCtx) return;

        // Skip outbound signing & visibility spoofing for homepage inline previews / masthead players
        const graft =
          reqObj?.context?.client?.mainAppWebInfo?.graftUrl ||
          pbCtx?.contentPlaybackContext?.currentUrl ||
          '';
        const hasActiveMiniplayer = Boolean(document.querySelector?.('ytd-miniplayer[active]'));
        if (!isWatchPlaybackContext() && !/\/(watch|embed|live)\b/.test(graft) && !hasActiveMiniplayer) {
          return;
        }

        const playerStatus = document.getElementById('movie_player')?.getPlayerResponse?.()?.playabilityStatus?.status;
        if (playerStatus === 'CONTENT_CHECK_REQUIRED' || new URLSearchParams(location.search).get('rco') === '1') {
          reqObj.racyCheckOk = true;
          if (reqObj.playerRequest) reqObj.playerRequest.racyCheckOk = true;
        }

        trackVideoChange(reqObj);
        strat = currentStrategy;

        const targets = [reqObj, reqObj.playerRequest, pbCtx];
        if (reqObj.context.client.clientScreen === SCREEN_CHANNEL && targets.some((x) => x?.params === P_8AUB)) {
          forcedChannelScreen = true;
        }
        for (const t of targets) {
          if (t?.params === P_EAFG || t?.params === P_8AUB) {
            delete t.params;
          }
        }
        const adPb = pbCtx.adPlaybackContext;
        if (adPb?.pyv === true) delete adPb.pyv;
        if (adPb?.adType === 'AD_TYPE_INSTREAM') delete adPb.adType;
        if (adPb && Object.keys(adPb).length === 0) delete pbCtx.adPlaybackContext;

        const canPatchScreen = reqObj.context.client.clientScreen !== SCREEN_CHANNEL || forcedChannelScreen;
        if (playerStatus === 'LOGIN_REQUIRED' || (playerStatus === 'CONTENT_CHECK_REQUIRED' && !reqObj?.racyCheckOk)) {
          strat = S_NONE;
        }

        if (strat === S_PARAM1 && canPatchScreen && !reqObj.params?.startsWith(P_YAHI)) {
          reqObj.params = P_EAFG;
          pbCtx.params = P_EAFG;
          if (reqObj.playerRequest && reqObj.playerRequest.params !== P_EAFG) reqObj.playerRequest.params = P_EAFG;
          if (reqObj.playbackContext && reqObj.playbackContext.params !== P_EAFG) reqObj.playbackContext.params = P_EAFG;
          if (pbCtx.contentPlaybackContext && typeof pbCtx.contentPlaybackContext === 'object') {
            pbCtx.contentPlaybackContext.lactMilliseconds = String(Date.now());
          }
          forceVisibleState();
          cleanAppInstallData(reqObj);
          return;
        }

        if (strat === S_PARAM2 && canPatchScreen && !reqObj.params?.startsWith(P_YAHI)) {
          pbCtx.params = P_8AUB;
          if (reqObj.params !== P_8AUB) reqObj.params = P_8AUB;
          if (reqObj.playerRequest && reqObj.playerRequest.params !== P_8AUB) reqObj.playerRequest.params = P_8AUB;
          if (reqObj.playbackContext && reqObj.playbackContext.params !== P_8AUB) reqObj.playbackContext.params = P_8AUB;
          if (!reqObj.playlistId) applyChannelScreen(reqObj);
          if (pbCtx.contentPlaybackContext && typeof pbCtx.contentPlaybackContext === 'object') {
            pbCtx.contentPlaybackContext.lactMilliseconds = String(Date.now());
          }
          forceVisibleState();
          cleanAppInstallData(reqObj);
          return;
        }

        if (strat === S_PYV && canPatchScreen && !pbCtx.params?.startsWith(P_EAFG) && !pbCtx.params?.startsWith(P_8AUB)) {
          pbCtx.adPlaybackContext = { ...pbCtx.adPlaybackContext, pyv: true };
          if (pbCtx.contentPlaybackContext && typeof pbCtx.contentPlaybackContext === 'object') {
            pbCtx.contentPlaybackContext.lactMilliseconds = String(Date.now());
          }
          forceVisibleState();
          cleanAppInstallData(reqObj);
          return;
        }

        if (strat === S_CLIENT && reqObj.context?.client?.clientName === 'WEB') {
          applyChannelScreen(reqObj);
          if (pbCtx.contentPlaybackContext && typeof pbCtx.contentPlaybackContext === 'object') {
            pbCtx.contentPlaybackContext.lactMilliseconds = String(Date.now());
          }
          forceVisibleState();
          cleanAppInstallData(reqObj);
          return;
        }

        if (strat === S_ADTYPE) {
          pbCtx.adPlaybackContext = { ...pbCtx.adPlaybackContext, adType: 'AD_TYPE_INSTREAM' };
          if (pbCtx.contentPlaybackContext && typeof pbCtx.contentPlaybackContext === 'object') {
            pbCtx.contentPlaybackContext.lactMilliseconds = String(Date.now());
          }
          forceVisibleState();
          cleanAppInstallData(reqObj);
          return;
        }

        if (strat === S_NONE) {
          restoreVisibleState();
        }
      } catch (e) {}
    };

    const origStringify = window.JSON.stringify;
    const ERROR_MARKERS = ['playerErrorMessageRenderer', 'UNPLAYABLE'];

    // Anti-Canary JSON.parse Proxy:
    // NEVER calls pruneAdObject() here so YouTube's 5.00s _.JYo / _.zB$ synthetic canaries
    // (61,773B fuzzed Array canary + 328B/96B boolean canaries) pass byte-for-byte untouched!
    // Inspects both top-level playerResponse objects and /youtubei/v1/get_watch envelopes
    // ({ responseContext, playerResponse, ... } or arrays of items) strictly gated by 11-char videoId.
    const processParsedPlayerCandidate = (pr) => {
      if (!pr || typeof pr !== 'object') return false;
      const vidId = typeof pr.videoDetails?.videoId === 'string' ? pr.videoDetails.videoId : '';
      const hasRealVideoId = REAL_VIDEO_ID_REGEX.test(vidId);
      const isFuzzedCanary = Boolean(vidId) && !hasRealVideoId;

      if (!isFuzzedCanary && pr.playabilityStatus) {
        const pStatus = pr.playabilityStatus.status;
        if (
          pStatus !== 'CONTENT_CHECK_REQUIRED' &&
          (pStatus === 'UNPLAYABLE' ||
            Boolean(pr.playabilityStatus?.errorScreen?.playerErrorMessageRenderer) ||
            (hasRealVideoId &&
              ERROR_MARKERS.some((m) => origStringify(pr.playabilityStatus).includes(m))))
        ) {
          const idx = STRATEGIES.indexOf(currentStrategy);
          setStrategy(idx < 0 ? S_NONE : STRATEGIES[idx + 1] ?? S_NONE);
          return true;
        }
      }

      if (isWatchPlaybackContext() && hasRealVideoId) {
        if (pr.playerConfig?.audioConfig?.muteOnStart) {
          delete pr.playerConfig.audioConfig.muteOnStart;
          if (pr.messages?.[0]?.youThereRenderer) {
            delete pr.messages[0].youThereRenderer;
          }
        }
        if (pr.audioConfig?.muteOnStart) {
          delete pr.audioConfig.muteOnStart;
        }
      }
      if (currentStrategy === S_ADTYPE && hasRealVideoId && pr.playerConfig?.granularVariableSpeedConfig) {
        pr.playerConfig.granularVariableSpeedConfig.maximumPlaybackRate = 200;
        pr.playerConfig.granularVariableSpeedConfig.minimumPlaybackRate = 25;
      }
      return false;
    };

    window.JSON.parse = new Proxy(window.JSON.parse, {
      apply(target, thisArg, args) {
        let parsed = Reflect.apply(target, thisArg, args);
        if (!parsed || typeof parsed !== 'object') return parsed;

        try {
          if (location.pathname.startsWith('/shorts/') && Array.isArray(parsed.entries)) {
            parsed.entries = parsed.entries.filter((r) => !r?.command?.reelWatchEndpoint?.adClientParams?.isAd);
            return parsed;
          }

          if (!isShortsOrTv() && currentStrategy !== S_NONE) {
            if (Array.isArray(parsed)) {
              for (let i = 0; i < parsed.length; i++) {
                const item = parsed[i];
                if (!item || typeof item !== 'object') continue;
                const pr =
                  item.playerResponse && typeof item.playerResponse === 'object'
                    ? item.playerResponse
                    : item.videoDetails || item.playabilityStatus
                    ? item
                    : null;
                if (pr && processParsedPlayerCandidate(pr)) return parsed;
              }
            } else if (parsed.responseContext || parsed.playabilityStatus || parsed.playerResponse || parsed.videoDetails) {
              const pr = parsed.videoDetails
                ? parsed
                : parsed.playerResponse && typeof parsed.playerResponse === 'object'
                ? parsed.playerResponse
                : parsed;
              processParsedPlayerCandidate(pr);
            }
          }
        } catch (e) {}
        return parsed;
      }
    });

    // TextEncoder.prototype.encode Proxy
    if (window.TextEncoder?.prototype?.encode) {
      window.TextEncoder.prototype.encode = new Proxy(window.TextEncoder.prototype.encode, {
        apply(target, thisArg, args) {
          if (isShortsOrTv()) return Reflect.apply(target, thisArg, args);
          try {
            let str = args[0];
            if (typeof str === 'string' && (str.includes('"contentPlaybackContext"') || str.includes('"adSignalsInfo"'))) {
              const obj = origJsonParse(str);
              if (obj?.context?.client) {
                if (obj.playbackContext) patchOutboundRequest(obj, obj.playbackContext, currentStrategy);
                if (obj.playerRequest) patchOutboundRequest(obj, obj.playerRequest.playbackContext, currentStrategy);
                args[0] = origStringify(obj);
              }
            }
          } catch (e) {}
          return Reflect.apply(target, thisArg, args);
        }
      });
    }

    // JSON.stringify Proxy
    window.JSON.stringify = new Proxy(window.JSON.stringify, {
      apply(target, thisArg, args) {
        if (isShortsOrTv()) return Reflect.apply(target, thisArg, args);
        try {
          const obj = args[0];
          if (obj?.context?.client) {
            for (const pb of [obj.playbackContext, obj.playerRequest?.playbackContext]) {
              const adPb = pb?.adPlaybackContext;
              if (pb && (!adPb || adPb.pyv === true || adPb.adType === 'AD_TYPE_INSTREAM')) {
                patchOutboundRequest(obj, pb, currentStrategy);
              }
            }
            args[0] = obj;
          }
        } catch (e) {}
        return Reflect.apply(target, thisArg, args);
      }
    });

    // window.Request Proxy
    if (window.Request) {
      window.Request = new Proxy(window.Request, {
        construct(target, args, newTarget) {
          try {
            const url = args[0];
            let body = args[1]?.body;
            if (typeof url === 'string' && url.includes('youtubei') && !isShortsOrTv() && typeof body === 'string') {
              if (body.includes('"contentPlaybackContext"') || body.includes('"adSignalsInfo"')) {
                const obj = origJsonParse(body);
                if (obj?.context?.client) {
                  if (obj.playbackContext) patchOutboundRequest(obj, obj.playbackContext, currentStrategy);
                  if (obj.playerRequest) patchOutboundRequest(obj, obj.playerRequest.playbackContext, currentStrategy);
                  args[1].body = origStringify(obj);
                }
              }
            }
          } catch (e) {}
          return Reflect.construct(target, args, newTarget);
        }
      });
    }

    // XMLHttpRequest.prototype.send Proxy
    if (window.XMLHttpRequest?.prototype?.send) {
      window.XMLHttpRequest.prototype.send = new Proxy(window.XMLHttpRequest.prototype.send, {
        apply(target, thisArg, args) {
          try {
            const payload = args[0];
            if (payload && !location.href.includes('youtube.com/tv')) {
              const isArr = Array.isArray(payload);
              const str = isArr ? payload[0] : payload;
              if (typeof str === 'string' && (str.includes('"contentPlaybackContext"') || str.includes('"adSignalsInfo"'))) {
                const obj = origJsonParse(str);
                if (obj?.context?.client) {
                  if (obj.playbackContext) patchOutboundRequest(obj, obj.playbackContext, currentStrategy);
                  if (obj.playerRequest) patchOutboundRequest(obj, obj.playerRequest.playbackContext, currentStrategy);
                  const updated = origStringify(obj);
                  if (isArr) args[0][0] = updated;
                  else args[0] = updated;
                }
              }
            }
          } catch (e) {}
          return Reflect.apply(target, thisArg, args);
        }
      });
    }

    // DOM Observer for ytd-watch-flexy[player-unavailable] removal & stream reload recovery (AdGuard line 391)
    const SEL_FLEX_UNAVAILABLE = 'ytd-watch-flexy[player-unavailable]';
    const SEL_YTP_ERROR = '#movie_player > .ytp-error';
    const SEL_ERROR_SCREEN = 'yt-playability-error-supported-renderers#error-screen:has(>*)';
    const SEL_AGE_GATE = 'yt-playability-error-supported-renderers#error-screen a[href^="//support.google.com/youtube/answer/2802245"]';

    const clearInlineDisplayNone = (el) => {
      if (el?.style.getPropertyValue('display') === 'none' && el.style.getPropertyPriority('display') === 'important') {
        el.style.removeProperty('display');
        if (!el.style.length) el.removeAttribute('style');
      }
    };

    const reloadPlayerVideo = (player, { videoId, timeInSeconds }) => {
      if (player && typeof player.loadVideoById === 'function' && videoId) {
        try {
          player.loadVideoById(videoId, timeInSeconds);
          emitMainLog('Recovered YouTube stream with clean playback parameters', { videoId, strategy: currentStrategy });
        } catch (e) {}
      }
    };

    const handleUnavailableRecovery = (player, targetInfo) => {
      if (currentStrategy === S_NONE) {
        const { videoId } = targetInfo;
        if (!videoId || recoveredVideos.has(videoId)) return;
        recoveredVideos.add(videoId);
        reloadPlayerVideo(player, targetInfo);
        return;
      }
      const idx = STRATEGIES.indexOf(currentStrategy);
      const nextStrat = idx < 0 ? S_NONE : STRATEGIES[idx + 1] ?? S_NONE;
      if (shouldAdvanceStrategy(nextStrat, targetInfo.videoId)) {
        setStrategy(nextStrat);
      }
      reloadPlayerVideo(player, targetInfo);
    };

    const stalledRecoveredVids = new Set();
    let stallTimer = null;
    let stallTargetVid = null;

    const clearStallTimer = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
      stallTargetVid = null;
    };

    const isPlayerStalledAtZero = (player) => {
      try {
        const pState = typeof player.getPlayerState === 'function' ? player.getPlayerState() : null;
        if (pState !== 3 && pState !== -1) return false;
        const video = player.querySelector?.('video.html5-main-video') || player.querySelector?.('video');
        if (video && (video.currentTime > 0 || video.readyState > 0)) {
          return false;
        }
        const stats = typeof player.getStatsForNerds === 'function' ? player.getStatsForNerds() : null;
        if (stats && stats.buffer_health_seconds && stats.buffer_health_seconds !== '0.00 s') {
          return false;
        }
        return true;
      } catch (e) {
        return false;
      }
    };

    const scheduleStallFallback = (player, vidId) => {
      if (location.pathname !== '/watch') return;
      if (!vidId || stalledRecoveredVids.has(vidId) || coldSabrReloadedVids.has(vidId)) return;
      if (!isPlayerStalledAtZero(player)) {
        if (stallTargetVid === vidId) clearStallTimer();
        return;
      }
      if (stallTimer && stallTargetVid === vidId) return;
      clearStallTimer();
      stallTargetVid = vidId;
      stallTimer = setTimeout(() => {
        stallTimer = null;
        try {
          if (location.pathname !== '/watch') return;
          const activeVid = new URLSearchParams(location.search).get('v');
          if (!activeVid || activeVid !== vidId || stalledRecoveredVids.has(vidId)) return;
          const mp = document.getElementById('movie_player');
          if (!mp || typeof mp.loadVideoById !== 'function') return;
          if (typeof mp.closest === 'function' && mp.closest('ytd-watch-flexy[hidden], [hidden]')) return;
          if (document.querySelector?.(SEL_AGE_GATE)) return;
          const status = mp.getPlayerResponse?.()?.playabilityStatus?.status;
          if (status === 'LOGIN_REQUIRED' || status === 'CONTENT_CHECK_REQUIRED') return;
          if (!isPlayerStalledAtZero(mp)) return;

          stalledRecoveredVids.add(vidId);
          const startSec = parseStartTimeSeconds();
          mp.loadVideoById(vidId, startSec);
          emitMainLog('Recovered stalled 0:00 SABR stream via clean reload', { videoId: vidId, startSec });
        } catch (e) {}
      }, 3000);
    };

    const checkAndRecoverPlayer = () => {
      // Never trigger player recovery on homepage (/) or against a retained hidden watch container
      if (location.pathname !== '/watch' && !isEmbed()) {
        clearStallTimer();
        return;
      }

      const player = document.getElementById('movie_player');
      if (!player) return;
      if (typeof player.closest === 'function' && player.closest('ytd-watch-flexy[hidden], [hidden]')) {
        return;
      }

      const vidId =
        new URLSearchParams(location.search).get('v') ||
        (isEmbed() ? location.pathname.split('/')[2] : null);
      if (!vidId) return;

      trackVideoChange({ videoId: vidId });

      // Immediate 1-shot cold SABR reload (VariantA) before waiting for any stall
      if (tryColdSabrReload()) {
        return;
      }

      const playerResp = player?.getPlayerResponse?.();

      // Always unhide player container if YouTube added [player-unavailable] due to adblock check
      const errScreen = document.querySelector(SEL_ERROR_SCREEN);
      const miniErr = document.querySelector('yt-playability-error-supported-renderers.ytdMiniplayerPlayerContainerPlayabilityError:has(>*)');
      const flexUnavailable = document.querySelector(SEL_FLEX_UNAVAILABLE);
      const ageGate = document.querySelector(SEL_AGE_GATE);

      if (player && !ageGate) {
        const status = playerResp?.playabilityStatus?.status;
        if (status === 'LOGIN_REQUIRED' || status === 'CONTENT_CHECK_REQUIRED') {
          clearInlineDisplayNone(errScreen);
          clearInlineDisplayNone(miniErr);
        } else if (flexUnavailable || miniErr) {
          errScreen?.style.setProperty('display', 'none', 'important');
          miniErr?.style.setProperty('display', 'none', 'important');
          flexUnavailable?.removeAttribute('player-unavailable');
        }
      }

      // Check if stream needs reload via loadVideoById
      const ytpErr = document.querySelector(SEL_YTP_ERROR);
      if (!player || ageGate) return;
      const status = playerResp?.playabilityStatus?.status;
      if (status === 'LOGIN_REQUIRED' || status === 'CONTENT_CHECK_REQUIRED') return;
      const vData = player.getVideoData?.();
      if ((errScreen || flexUnavailable || ytpErr) && vData?.errorCode != null) {
        if ((isEmbed() && !playerResp) || (currentStrategy === S_NONE && recoveredVideos.has(vidId))) return;
        const tParam = parseStartTimeSeconds();
        const curVid = vData?.video_id;
        const rawTime = tParam || (curVid === vidId ? player?.getCurrentTime?.() : 0);
        handleUnavailableRecovery(player, {
          videoId: vidId,
          timeInSeconds: parseInt(rawTime, 10) || 0
        });
        return;
      }

      // Belt-and-suspenders 1-shot 3s 0:00 stall recovery on /watch
      scheduleStallFallback(player, vidId);
    };

    try {
      window.addEventListener('yt-player-updated', tryColdSabrReload, { passive: true });
      const scheduleColdReloadCheck = () => {
        if (!tryColdSabrReload() && coldSabrReloadVid) {
          setTimeout(tryColdSabrReload, 500);
        }
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', scheduleColdReloadCheck, { once: true });
      } else {
        scheduleColdReloadCheck();
      }
    } catch (e) {}

    new MutationObserver(checkAndRecoverPlayer).observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true
    });
  } catch (e) {}

  // 6. Server-Side Ad Insertion (SSAP) Instant Timestamp Jump (AdGuard line 385)
  try {
    let lastHref = document.location.href;
    const ssapSegments = [];
    const ssapIds = [];
    let handledIdsKey = '';
    let activeSsap = false;
    const origPush = Array.prototype.push;

    window.Array.prototype.push = new Proxy(window.Array.prototype.push, {
      apply(target, thisArg, args) {
        try {
          if (
            window.yt?.config_?.EXPERIMENT_FLAGS?.html5_enable_ssap_entity_id &&
            args[0] &&
            args[0] !== window &&
            typeof args[0].start === 'number' &&
            args[0].end &&
            args[0].namespace === 'ssap' &&
            args[0].id
          ) {
            if (!activeSsap && args[0]?.start === 0 && !ssapIds.includes(args[0].id)) {
              ssapSegments.length = 0;
              ssapIds.length = 0;
              activeSsap = true;
              origPush.call(ssapSegments, args[0]);
              origPush.call(ssapIds, args[0].id);
            }
            if (activeSsap && args[0]?.start !== 0 && !ssapIds.includes(args[0].id)) {
              origPush.call(ssapSegments, args[0]);
              origPush.call(ssapIds, args[0].id);
            }
          }
        } catch (e) {}
        return Reflect.apply(target, thisArg, args);
      }
    });

    document.addEventListener('DOMContentLoaded', () => {
      if (!window.yt?.config_?.EXPERIMENT_FLAGS?.html5_enable_ssap_entity_id) return;
      const skipSsapSegment = () => {
        if (!isWatchPlaybackContext()) return;
        const video = document.querySelector('ytd-watch-flexy:not([hidden]) #movie_player video.html5-main-video');
        if (video && ssapSegments.length) {
          const dur = Math.round(video.duration);
          const lastEnd = Math.round(ssapSegments.at(-1).end / 1000);
          const key = ssapIds.join(',');
          if (
            ((video.loop === false && handledIdsKey !== key) || video.loop === true) &&
            dur &&
            dur === lastEnd
          ) {
            const contentStart = ssapSegments.at(-1).start / 1000;
            if (video.currentTime < contentStart) {
              video.currentTime = contentStart;
              activeSsap = false;
              handledIdsKey = key;
              emitMainLog('Skipped server-side stitched ad segment (SSAP)', { contentStart });
            }
          }
        }
      };
      skipSsapSegment();
      new MutationObserver(() => {
        if (lastHref !== document.location.href) {
          lastHref = document.location.href;
          ssapSegments.length = 0;
          ssapIds.length = 0;
          activeSsap = false;
        }
        skipSsapSegment();
      }).observe(document, { childList: true, subtree: true });
    });
  } catch (e) {}

  // 7. Native Main-World Player Ad Terminators (instant 0ms skipAd if any ad ever enters .ad-showing)
  function terminateAnyActiveAdInMainWorld() {
    try {
      const player = document.getElementById('movie_player');
      if (!player) return;
      const inActiveMiniplayer =
        typeof player.closest === 'function' && Boolean(player.closest('ytd-miniplayer[active]'));
      if (
        !inActiveMiniplayer &&
        typeof player.closest === 'function' &&
        player.closest('ytd-watch-flexy[hidden], [hidden]')
      ) {
        return;
      }
      if (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')) {
        if (typeof player.skipAd === 'function') {
          player.skipAd();
        }
        if (typeof player.finishAd === 'function') {
          player.finishAd();
        }
      }
    } catch (e) {}
  }

  window.addEventListener('nabla-terminate-yt-ad', terminateAnyActiveAdInMainWorld, { passive: true });
})();
