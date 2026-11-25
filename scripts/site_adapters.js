/**
 * Nabla Ad Shield — Layer 2B: Modular Site-Adapter Registry
 *
 * Provides clean, isolated per-site ad & promo mitigation for major web apps
 * (X.com, Reddit, Twitch, News portals) without coupling site-specific logic
 * into cosmetic.js or risking SPA layout breakage.
 *
 * Safety Guarantees:
 *  - Runs only on matching hostnames (zero overhead on unrelated sites).
 *  - Never touches page root containers, modals/dialogs, login/checkout forms, or YouTube.
 *  - Never calls .remove() on third-party SPA DOM nodes (CSS hiding only).
 */

(async function initSiteAdapters() {
  'use strict';

  const href = window.location.href || '';
  const host = (window.location.hostname || '').toLowerCase();
  if (!host || href === 'about:blank' || href.startsWith('about:')) {
    return;
  }

  // YouTube is exclusively handled by youtube_main_world.js + youtube_shield.js
  if (host.includes('youtube.com') || host.includes('youtu.be') || host.includes('googlevideo.com')) {
    return;
  }

  const ADAPTER_STYLE_PREFIX = 'nabla-adapter-style-';

  const SITE_ADAPTERS = [
    {
      id: 'x-twitter',
      matches: (h) => h === 'x.com' || h.endsWith('.x.com') || h === 'twitter.com' || h.endsWith('.twitter.com'),
      // Surgical promoted-tweet, trend, and suggested account hiding; never touches root layout wrappers or modals
      css: `
        [data-testid="cellInnerDiv"]:has([data-testid="placementTracking"]),
        [data-testid="cellInnerDiv"]:has(article[data-testid="tweet"] [data-testid="promotedIndicator"]),
        [data-testid="trend"]:has([data-testid="promotedIndicator"]),
        [data-testid="trend"]:has([data-testid="placementTracking"]),
        [data-testid="sidebarColumn"] [data-testid="placementTracking"],
        div[data-testid="cellInnerDiv"]:has([data-testid="UserCell"] [data-testid="promotedIndicator"]) {
          display: none !important;
          height: 0 !important;
          overflow: hidden !important;
          pointer-events: none !important;
        }
      `,
      onInit: (report, registerCleanup) => {
        const AD_BADGE_LABELS = new Set([
          'Ad',
          'Promoted',
          'Gesponsord',
          'Anzeige',
          'Sponsorisé',
          'Promocionado',
          'Sponsorizzato',
          'Patrocinado',
          'Promovido',
          'Promowane',
          'Sponsorlu',
          'Advertentie',
          'Publicidad'
        ]);
        const hiddenCells = new WeakSet();

        function scanPromotedTweets() {
          const articles = document.querySelectorAll('article[data-testid="tweet"]');
          for (let i = 0; i < articles.length; i++) {
            const article = articles[i];
            const cell = article.closest('[data-testid="cellInnerDiv"]');
            if (!cell || hiddenCells.has(cell)) continue;

            // Only inspect short standalone badge spans inside the tweet header/footer
            const spans = article.querySelectorAll('span');
            let isPromoted = false;
            for (let j = 0; j < spans.length; j++) {
              const s = spans[j];
              if (s.children.length > 0) continue;
              const txt = (s.textContent || '').trim();
              if (AD_BADGE_LABELS.has(txt)) {
                // Verify it's not inside tweet body text ([data-testid="tweetText"])
                if (!s.closest('[data-testid="tweetText"]') && !s.closest('[data-testid="User-Name"]')) {
                  isPromoted = true;
                  break;
                }
              }
            }

            if (isPromoted) {
              hiddenCells.add(cell);
              cell.style.setProperty('display', 'none', 'important');
              report('COSMETIC', 'BLOCKED', 'Collapsed promoted post on X.com', { adapter: 'x-twitter' }, 1);
            }
          }
        }

        let rafScheduled = false;
        const observer = new MutationObserver(() => {
          if (rafScheduled) return;
          rafScheduled = true;
          requestAnimationFrame(() => {
            rafScheduled = false;
            scanPromotedTweets();
          });
        });

        const attach = () => {
          scanPromotedTweets();
          const root = document.body || document.documentElement;
          if (root) observer.observe(root, { childList: true, subtree: true });
        };

        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', attach, { once: true });
        } else {
          attach();
        }

        registerCleanup(() => observer.disconnect());
      }
    },
    {
      id: 'reddit',
      matches: (h) => h === 'reddit.com' || h.endsWith('.reddit.com'),
      // Shreddit and legacy promoted web-components; preserves comment trees and user submissions
      css: `
        shreddit-ad-post,
        shreddit-comments-page-ad,
        shreddit-async-loader[bundlename="feed_ad"],
        shreddit-async-loader[bundlename="sidebar_ad"],
        shreddit-async-loader[bundlename="comment_ad"],
        shreddit-async-loader[bundlename="frontpage_ad"],
        shreddit-dynamic-ad-link,
        div[data-testid="shreddit-ad-post"],
        .promotedlink,
        [data-testid="ad-frame"] {
          display: none !important;
          height: 0 !important;
          min-height: 0 !important;
          overflow: hidden !important;
          pointer-events: none !important;
        }
      `
    },
    {
      id: 'twitch',
      matches: (h) => h === 'twitch.tv' || h.endsWith('.twitch.tv'),
      // Display banners and side-nav slots only — strictly avoids live stream player and chat
      css: `
        .stream-display-ad__container,
        [data-a-target="video-ad-banner"],
        [data-a-target="video-ad-label"],
        div[data-test-selector="ad-banner-default-merchant"],
        div[data-a-target="side-nav-ad"],
        .channel-leaderboard-header-rotating__users--ad,
        .side-nav-ad-slot,
        .top-nav__ad-container {
          display: none !important;
          height: 0 !important;
          overflow: hidden !important;
          pointer-events: none !important;
        }
      `
    },
    {
      id: 'amazon',
      matches: (h) => /^(?:www\.)?amazon\.(?:com|co\.uk|de|nl|fr|es|it|ca|com\.be)$/.test(h) || h.endsWith('.amazon.com'),
      // Surgical sponsored product search cards and promo banners
      // Strictly preserves checkout, product detail (#dp), buy box, cart, and modals (.a-modal, .a-popover)
      css: `
        [data-component-type="sp-sponsored-result"],
        div[data-component-type="s-sponsored-carousel"],
        div[data-component-type="s-sponsored-heading"],
        div[data-component-type="sp-sponsored-brands"],
        .s-result-item:has(.puis-sponsored-label-text),
        .s-result-item:has([aria-label="View Sponsored information or leave ad feedback"]),
        #ad-creative-details,
        #nav-ad,
        div[id^="ad-desktop-"],
        div[id^="ad-mobile-"] {
          display: none !important;
          height: 0 !important;
          min-height: 0 !important;
          overflow: hidden !important;
          pointer-events: none !important;
        }
      `
    },
    {
      id: 'bol-com',
      matches: (h) => h === 'bol.com' || h.endsWith('.bol.com'),
      // Sponsored products and promo rails; never touches basket, checkout, or login modals
      css: `
        [data-test="sponsored-product"],
        [data-test="sponsored-products"],
        [data-test="sponsored-slot"],
        li.product-item--sponsored,
        div.product-item--sponsored,
        div[data-component="advertisement"],
        div[data-test="ad-banner"],
        .sponsored-products-slot,
        .hit-item--sponsored {
          display: none !important;
          height: 0 !important;
          min-height: 0 !important;
          overflow: hidden !important;
          pointer-events: none !important;
        }
      `
    },
    {
      id: 'eu-news',
      matches: (h) => /^(?:www\.)?(?:nu\.nl|ad\.nl|telegraaf\.nl|tweakers\.net|volkskrant\.nl|trouw\.nl|parool\.nl|nos\.nl|rtl\.nl|buienradar\.nl|euronews\.com|independent\.co\.uk|bbc\.(?:com|co\.uk)|theguardian\.com)$/.test(h),
      // High-traffic Dutch & European news ad slots
      // Strictly excludes article content, video player containers, and CMP cookie dialogs
      css: `
        .sanoma-ad,
        [data-slot="billboard"],
        [data-slot="leaderboard"],
        [data-slot="halfpage"],
        [data-advert-orig-id],
        [data-advert-slot-state],
        .banner__slot[data-advert-orig-id],
        .sponsored-actions,
        #sterad-container,
        .br-ad-slot,
        div[id^="ad-position-"],
        div[id^="ad-container-"],
        div[id^="dpg-ad-"],
        .fjs-advertisement,
        div[id^="banner-header-"],
        div[id^="banner-content-"],
        div[id^="banner-rectangle-"],
        #banner_top,
        #banner_right,
        .adHolder,
        [data-testid="ad-unit"],
        .dotcom-ad,
        #bbccom_adsense_frame,
        div[id^="ad-slot-"],
        .ad-slot-container,
        .top-banner-ad-container,
        [data-name="top-above-nav"],
        .article--sponsored,
        .article--partnercontent,
        li:has(.label--sponsored),
        aside.commercial-box,
        [data-component="ad"],
        [data-element="advertisement"],
        [data-module="advertisement"],
        .promotedContent,
        .trackerBanner,
        #adBanner,
        .advert__wrapper {
          display: none !important;
          height: 0 !important;
          min-height: 0 !important;
          overflow: hidden !important;
          pointer-events: none !important;
        }
      `
    }
  ];

  const matchedAdapters = SITE_ADAPTERS.filter((a) => a.matches(host));
  if (matchedAdapters.length === 0) {
    return;
  }

  function injectAdapterCss(adapter) {
    if (!adapter.css) return;
    const styleId = ADAPTER_STYLE_PREFIX + adapter.id;
    if (document.getElementById(styleId)) return;
    const el = document.createElement('style');
    el.id = styleId;
    el.textContent = adapter.css;
    const target = document.head || document.documentElement;
    if (target) target.appendChild(el);
  }

  function removeAllAdapterCss() {
    for (let i = 0; i < matchedAdapters.length; i++) {
      const existing = document.getElementById(ADAPTER_STYLE_PREFIX + matchedAdapters[i].id);
      if (existing) existing.remove();
    }
  }

  // 1. Optimistic 0ms CSS injection
  const optimisticallyOff =
    typeof window.__nablaIsOptimisticallyDisabled === 'function' &&
    window.__nablaIsOptimisticallyDisabled();

  if (!optimisticallyOff && document.documentElement) {
    for (let i = 0; i < matchedAdapters.length; i++) {
      injectAdapterCss(matchedAdapters[i]);
    }
  }

  // 2. Resolve shared state (~1ms)
  const state =
    typeof window.__nablaGetState === 'function'
      ? await window.__nablaGetState()
      : { enabled: false, isWhitelisted: false };

  if (!state.enabled || state.isWhitelisted) {
    removeAllAdapterCss();
    return;
  }

  const cleanups = [];
  function registerCleanup(fn) {
    if (typeof fn === 'function') cleanups.push(fn);
  }

  function report(category, level, message, details = {}, blockedIncrement = 0) {
    try {
      if (typeof window.__nablaReport === 'function') {
        window.__nablaReport(category, level, message, details, blockedIncrement);
      }
    } catch (e) {}
  }

  for (let i = 0; i < matchedAdapters.length; i++) {
    const adapter = matchedAdapters[i];
    if (document.documentElement) {
      injectAdapterCss(adapter);
    } else {
      document.addEventListener('readystatechange', () => injectAdapterCss(adapter), { once: true });
    }
    if (typeof adapter.onInit === 'function') {
      try {
        adapter.onInit(report, registerCleanup);
      } catch (e) {}
    }
  }

  window.addEventListener(
    'nabla-context-invalidated',
    () => {
      for (let i = 0; i < cleanups.length; i++) {
        try { cleanups[i](); } catch (e) {}
      }
    },
    { once: true }
  );
})();
