/**
 * Nabla Ad Shield — Layer 1B: Popunder, New-Tab Ad Redirect & Anti-Adblock Shield (MAIN World)
 *
 * Runs in MAIN world at document_start on non-YouTube pages.
 * Defeats streaming-site new-tab ad hijacks and common anti-adblock bait checks while
 * strictly preserving legitimate user navigation, OAuth/SSO flows, banking/iDEAL/payment
 * checkouts, same-origin popups, file downloads, and whitelisted/paused sites.
 *
 * Safety Guarantees:
 *  - Completely skips YouTube, auth/SSO, banking/payment, CAPTCHA, and trusted web-app origins.
 *  - Dynamically respects sessionStorage.__nabla_off === '1' and documentElement.dataset.nablaDisabled === 'true'.
 *  - Always allows same-origin opens, trusted OAuth/payment/banking destinations, download links,
 *    and genuine clicks on visible non-ad <a href="..." target="_blank"> elements.
 *  - Returns a harmless mock window stub when blocking popunders so page scripts never crash or retry-loop.
 *  - Never uses detectable throwing getters or breaks existing site globals.
 */

(function initNablaPopupShield() {
  'use strict';

  // Prevent double initialization
  if (window.__nablaPopupShieldActive) return;

  const href = window.location.href || '';
  const rawHost = (window.location.hostname || '').toLowerCase();
  if (!rawHost || href === 'about:blank' || href.startsWith('about:') || href.startsWith('chrome-extension:')) {
    return;
  }

  function isShieldDisabled() {
    try {
      const rootData = document.documentElement && document.documentElement.dataset;
      if (rootData && rootData.nablaDisabled === 'true') {
        return true;
      }
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('__nabla_off') === '1') {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function hostMatchesDomain(hostname, domain) {
    return hostname === domain || hostname.endsWith('.' + domain);
  }

  function hostMatchesSet(hostname, domainSet) {
    if (!hostname) return false;
    if (domainSet.has(hostname)) return true;
    let dotIdx = hostname.indexOf('.');
    while (dotIdx !== -1) {
      const parent = hostname.slice(dotIdx + 1);
      if (domainSet.has(parent)) return true;
      dotIdx = hostname.indexOf('.', dotIdx + 1);
    }
    return false;
  }

  // Origins where Popup Shield stays completely inert (YouTube, Auth/SSO, Payments/Banking, Trusted Web Apps)
  const EXCLUDED_PAGE_DOMAINS = new Set([
    'youtube.com',
    'youtube-nocookie.com',
    'youtu.be',
    'googlevideo.com',
    'accounts.google.com',
    'mail.google.com',
    'docs.google.com',
    'drive.google.com',
    'calendar.google.com',
    'meet.google.com',
    'pay.google.com',
    'login.microsoftonline.com',
    'login.live.com',
    'account.live.com',
    'outlook.live.com',
    'outlook.office.com',
    'teams.microsoft.com',
    'appleid.apple.com',
    'id.apple.com',
    'github.com',
    'discord.com',
    'discordapp.com',
    'slack.com',
    'notion.so',
    'figma.com',
    'auth0.com',
    'okta.com',
    'oktapreview.com',
    'onelogin.com',
    'stripe.com',
    'paypal.com',
    'adyen.com',
    'adyenpayments.com',
    'mollie.com',
    'mollie.nl',
    'klarna.com',
    'ideal.nl',
    'currence.nl',
    'tikkie.me',
    'rabobank.nl',
    'ing.nl',
    'abnamro.nl',
    'snsbank.nl',
    'asnbank.nl',
    'triodos.nl',
    'bunq.com',
    'knab.nl',
    'regiobank.nl',
    'vanlanschot.nl',
    'revolut.com',
    'wise.com',
    'bancontact.com',
    'trustly.com',
    'digid.nl',
    'itsme.be',
    'idin.nl',
    'recaptcha.net',
    'hcaptcha.com',
    'challenges.cloudflare.com'
  ]);

  function isExcludedPageContext() {
    if (hostMatchesSet(rawHost, EXCLUDED_PAGE_DOMAINS)) {
      return true;
    }
    if (/^(accounts|oauth|auth|login|sso|pay|payments|checkout)\./i.test(rawHost)) {
      return true;
    }
    try {
      if (document.referrer && /youtube\.com|youtu\.be/i.test(document.referrer)) {
        return true;
      }
      const ancestors = window.location.ancestorOrigins;
      if (ancestors && ancestors.length > 0) {
        for (let i = 0; i < ancestors.length; i++) {
          if (/youtube\.com|youtu\.be/i.test(ancestors[i])) return true;
        }
      }
    } catch (e) {}
    return false;
  }

  if (isExcludedPageContext() || isShieldDisabled()) {
    return;
  }

  window.__nablaPopupShieldActive = true;

  // Trusted OAuth, SSO, Payment, and Banking destination domains (ALWAYS allowed in window.open / anchor clicks)
  const TRUSTED_DESTINATION_DOMAINS = new Set([
    'accounts.google.com',
    'oauth2.googleapis.com',
    'pay.google.com',
    'login.microsoftonline.com',
    'login.live.com',
    'account.live.com',
    'login.microsoft.com',
    'appleid.apple.com',
    'id.apple.com',
    'github.com',
    'discord.com',
    'discordapp.com',
    'auth0.com',
    'okta.com',
    'oktapreview.com',
    'onelogin.com',
    'auth.atlassian.com',
    'cognito-idp.amazonaws.com',
    'digid.nl',
    'itsme.be',
    'idin.nl',
    'stripe.com',
    'paypal.com',
    'paypalobjects.com',
    'mollie.com',
    'mollie.nl',
    'adyen.com',
    'adyenpayments.com',
    'klarna.com',
    'ideal.nl',
    'currence.nl',
    'tikkie.me',
    'rabobank.nl',
    'ing.nl',
    'abnamro.nl',
    'snsbank.nl',
    'asnbank.nl',
    'triodos.nl',
    'bunq.com',
    'knab.nl',
    'regiobank.nl',
    'vanlanschot.nl',
    'revolut.com',
    'wise.com',
    'bancontact.com',
    'trustly.com',
    'checkout.com',
    'braintreegateway.com',
    'squareup.com',
    'square.site',
    'pay.amazon.com',
    'shop.app',
    'shopify.com'
  ]);

  // Known popunder, click-hijack, and streaming redirect ad network domains
  const KNOWN_POPUNDER_DOMAINS = new Set([
    'popads.net',
    'popads.media',
    'popcash.net',
    'popmyads.com',
    'popunder.net',
    'popundertotal.com',
    'propellerads.com',
    'propellerclick.com',
    'monetag.com',
    'alwingulla.com',
    'glizauvo.net',
    'deloplen.com',
    'onmarshtompor.com',
    'outoctillerytor.com',
    'dolohen.com',
    'notix.io',
    'acscdn.com',
    'acacdn.com',
    'acdcdn.com',
    'achcdn.com',
    'ufpcdn.com',
    'wpadmngr.com',
    'youradexchange.com',
    'adsco.re',
    'onclicka.com',
    'onclickalgo.com',
    'onclickmax.com',
    'onclickperformance.com',
    'onclicksuper.com',
    'onclkds.com',
    'hilltopads.com',
    'hilltopads.net',
    'adsterra.com',
    'highperformanceformat.com',
    'highrevenuegate.com',
    'highcpmrevenuegate.com',
    'highcpmgate.com',
    'effectivegatecpm.com',
    'effectiveperformanceformat.com',
    'profitablegate.com',
    'profitablegatecpm.com',
    'profitabledisplaynetwork.com',
    'profitablecpmrate.com',
    'topcreativeformat.com',
    'clickadu.com',
    'clickadu.net',
    'clickaine.com',
    'clickadilla.com',
    'galaksion.com',
    'richads.com',
    'richpush.co',
    'exoclick.com',
    'exosrv.com',
    'exdynsrv.com',
    'realsrv.com',
    'magsrv.com',
    'tsyndicate.com',
    'twinred.com',
    'twinrdsrv.com',
    'trafficstars.com',
    'trafficjunky.com',
    'trafficjunky.net',
    'trafficfactory.biz',
    'trafficforce.com',
    'traffichaus.com',
    'trafficmoose.com',
    'juicyads.com',
    'juicyads.me',
    'adxpansion.com',
    'adtng.com',
    'plugrush.com',
    'mondiad.com',
    'evoleads.com',
    'admaven.com',
    'ad-maven.com',
    'adcash.com',
    'clksite.com',
    'clkrev.com',
    '4dsply.com',
    'pushground.com',
    'zeropark.com',
    'revenuehits.com',
    'intango.com',
    'ylx-2.com',
    'udbaa.com',
    'bnhtml.com',
    'velocecdn.com',
    'rtmark.net',
    'auxml.com',
    'surfe.pro',
    'anonymousads.com',
    'rollerads.com',
    'evadav.com',
    'mybid.io',
    'bidvertiser.com',
    'clicksor.com',
    'doubleclick.net',
    'googlesyndication.com',
    'googleadservices.com',
    'adnxs.com',
    'mgid.com',
    'revcontent.com',
    'taboola.com',
    'outbrain.com'
  ]);

  // Popunder & affiliate click-hijack query/path signatures (only evaluated on untrusted cross-origin URLs)
  const POPUNDER_QUERY_REGEX =
    /(?:[?&])(zoneid|zone_id|clickid|click_id|subid|sub_id|popunder|pu_id|adzone|ad_zone|aff_sub|bannerid|spot_id|punder|adsterra_clid|b_id|s_id)=/i;
  const POPUNDER_PATH_REGEX =
    /\/(popunder|apu\.php|afu\.php|jump\/next\.php|click\.php|redirect\/ad|adclick|pop\.php|go\/ad|offer\/click)\b/i;

  const SAFE_NON_HTTP_PROTOCOLS = new Set(['mailto:', 'tel:', 'blob:', 'sms:']);

  const currentOrigin = window.location.origin || '';
  const currentBaseDomain = getBaseDomain(rawHost);

  function getBaseDomain(hostname) {
    if (!hostname) return '';
    if (hostname === 'localhost' || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) {
      return hostname;
    }
    const parts = hostname.split('.');
    if (parts.length <= 2) return hostname;
    // Handle common two-part ccTLDs (co.uk, com.au, com.br, com.tr, co.jp, com.be)
    const lastTwo = parts.slice(-2).join('.');
    if (/^(co|com|org|net|gov|ac)\.[a-z]{2}$/.test(lastTwo) && parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return lastTwo;
  }

  function isSameOriginOrSite(parsedUrl) {
    if (!parsedUrl) return false;
    if (currentOrigin && parsedUrl.origin === currentOrigin) return true;
    const targetHost = (parsedUrl.hostname || '').toLowerCase();
    if (!targetHost) return false;
    if (targetHost === rawHost) return true;
    const targetBase = getBaseDomain(targetHost);
    return Boolean(currentBaseDomain && targetBase && targetBase === currentBaseDomain);
  }

  function isTrustedDestinationUrl(parsedUrl) {
    if (!parsedUrl) return false;
    const targetHost = (parsedUrl.hostname || '').toLowerCase();
    if (!targetHost) return false;
    if (hostMatchesSet(targetHost, TRUSTED_DESTINATION_DOMAINS)) {
      return true;
    }
    // Google OAuth on google.com/o/oauth2 or Firebase Auth /__/auth/
    if (
      hostMatchesDomain(targetHost, 'google.com') &&
      /^\/o\/oauth2\b/i.test(parsedUrl.pathname || '')
    ) {
      return true;
    }
    if (
      (hostMatchesDomain(targetHost, 'firebaseapp.com') || hostMatchesDomain(targetHost, 'web.app')) &&
      /^\/__\/auth\//i.test(parsedUrl.pathname || '')
    ) {
      return true;
    }
    return false;
  }

  function isKnownAdOrPopunderUrl(parsedUrl) {
    if (!parsedUrl) return false;
    const targetHost = (parsedUrl.hostname || '').toLowerCase();
    if (hostMatchesSet(targetHost, KNOWN_POPUNDER_DOMAINS)) {
      return true;
    }
    const search = parsedUrl.search || '';
    const pathname = parsedUrl.pathname || '';
    if (POPUNDER_QUERY_REGEX.test(search) || POPUNDER_PATH_REGEX.test(pathname)) {
      return true;
    }
    return false;
  }

  // Throttled event bridge to isolated world (scripts/cosmetic.js -> Diagnostics Console)
  let lastEmitTime = 0;
  function emitPopupBlocked(method, targetUrl, reason) {
    const now = Date.now();
    if (now - lastEmitTime < 350) return;
    lastEmitTime = now;
    try {
      if (typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('nabla-popup-blocked', {
            detail: {
              method,
              url: String(targetUrl || '').slice(0, 200),
              reason
            }
          })
        );
      }
    } catch (e) {}
  }

  // Harmless mock Window stub so blocked popunder scripts never throw or enter retry loops
  function createMockWindow(urlStr) {
    const mockLocation = {
      href: String(urlStr || ''),
      assign() {},
      replace() {},
      reload() {},
      toString() {
        return this.href;
      }
    };
    const noopEl = () => ({
      style: {},
      setAttribute() {},
      appendChild() {},
      remove() {}
    });
    const mockDocument = {
      write() {},
      writeln() {},
      open() {},
      close() {},
      createElement: noopEl,
      body: { appendChild() {}, style: {} },
      head: { appendChild() {}, style: {} },
      title: ''
    };
    const stub = {
      closed: false,
      opener: null,
      name: '',
      focus() {},
      blur() {},
      close() {
        stub.closed = true;
      },
      postMessage() {},
      addEventListener() {},
      removeEventListener() {},
      moveTo() {},
      moveBy() {},
      resizeTo() {},
      resizeBy() {},
      scrollTo() {},
      document: mockDocument,
      location: mockLocation
    };
    try {
      return new Proxy(stub, {
        get(target, prop) {
          if (prop in target) return target[prop];
          if (prop === 'self' || prop === 'window' || prop === 'top' || prop === 'parent') return target;
          return function noop() {};
        },
        set(target, prop, value) {
          if (prop === 'location') {
            target.location.href = String(value || '');
            return true;
          }
          target[prop] = value;
          return true;
        }
      });
    } catch (e) {
      return stub;
    }
  }

  function isNodeConnected(el) {
    if (!el) return false;
    if (typeof el.isConnected === 'boolean') return el.isConnected;
    try {
      if (document && typeof document.contains === 'function') {
        return document.contains(el);
      }
    } catch (e) {}
    return Boolean(el.parentNode);
  }

  function isElementVisible(el) {
    if (!el || !isNodeConnected(el)) return false;
    try {
      if (typeof window.getComputedStyle === 'function') {
        const cs = window.getComputedStyle(el);
        if (cs) {
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          const opacity = parseFloat(cs.opacity);
          if (!Number.isNaN(opacity) && opacity <= 0.05) return false;
        }
      }
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        if (rect) {
          if (rect.width <= 2 || rect.height <= 2) return false;
          // Offscreen hidden trap (e.g. left: -9999px)
          if (rect.right < -50 || rect.bottom < -50) return false;
        }
      }
    } catch (e) {}
    return true;
  }

  function findClosestAnchor(node) {
    let curr = node;
    let depth = 0;
    while (curr && depth < 12) {
      if (curr.nodeType === 1 && curr.tagName === 'A') {
        const hrefAttr = typeof curr.getAttribute === 'function' ? curr.getAttribute('href') : curr.href;
        if (hrefAttr) return curr;
      }
      curr = curr.parentElement || curr.parentNode;
      depth++;
    }
    return null;
  }

  const PLAYER_CLASS_ID_REGEX =
    /(?:^|[-_\s])(video-js|vjs-|jwplayer|jw-|plyr|shaka-video|clappr|flowplayer|dplayer|artplayer|player|video-player|video-container|stream-player)(?:$|[-_\s])/i;

  function classifyInteractionTarget(target) {
    const info = {
      isVisibleLink: false,
      linkHref: '',
      isMediaOrPlayer: false,
      isNonLinkBackground: false,
      isInteractiveButton: false
    };
    if (!target || target.nodeType !== 1) {
      info.isNonLinkBackground = true;
      return info;
    }

    const tag = (target.tagName || '').toUpperCase();

    // Check if inside a visible genuine <a> link
    const anchor = findClosestAnchor(target);
    if (anchor && isElementVisible(anchor)) {
      // Guard against invisible full-player/fullscreen hijack <a> overlays
      let isHijackOverlayAnchor = false;
      try {
        const cs = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(anchor) : null;
        const rect = typeof anchor.getBoundingClientRect === 'function' ? anchor.getBoundingClientRect() : null;
        if (cs && (cs.position === 'fixed' || cs.position === 'absolute')) {
          const z = parseInt(cs.zIndex, 10) || 0;
          const op = parseFloat(cs.opacity);
          const hasText = Boolean((anchor.textContent || '').trim());
          if (z >= 999 && ((!Number.isNaN(op) && op <= 0.05) || (!hasText && rect && rect.width >= 200 && rect.height >= 150))) {
            isHijackOverlayAnchor = true;
          }
        }
      } catch (e) {}

      if (!isHijackOverlayAnchor) {
        info.isVisibleLink = true;
        info.linkHref = anchor.href || (typeof anchor.getAttribute === 'function' ? anchor.getAttribute('href') : '') || '';
      } else {
        info.isMediaOrPlayer = true;
      }
      return info;
    }

    // Walk up ancestors to detect <video>, player controls, or real non-player <button>
    let curr = target;
    let depth = 0;
    while (curr && depth < 10) {
      if (curr.nodeType === 1) {
        const cTag = (curr.tagName || '').toUpperCase();
        if (cTag === 'VIDEO' || cTag === 'AUDIO' || cTag === 'IFRAME' || cTag === 'CANVAS') {
          info.isMediaOrPlayer = true;
          return info;
        }
        const cls = typeof curr.className === 'string' ? curr.className : '';
        const id = typeof curr.id === 'string' ? curr.id : '';
        if (PLAYER_CLASS_ID_REGEX.test(cls) || PLAYER_CLASS_ID_REGEX.test(id)) {
          info.isMediaOrPlayer = true;
          return info;
        }
        if (
          cTag === 'BUTTON' ||
          (cTag === 'INPUT' && /^(button|submit)$/i.test(curr.type || '')) ||
          (typeof curr.getAttribute === 'function' && curr.getAttribute('role') === 'button')
        ) {
          info.isInteractiveButton = true;
          // Continue walking up a few levels in case this button is a video player control
        }
      }
      curr = curr.parentElement || curr.parentNode;
      depth++;
    }

    if (info.isInteractiveButton) {
      return info;
    }

    // Non-link background elements (div, body, html, section, main, span, p, img outside <a>)
    if (
      tag === 'HTML' ||
      tag === 'BODY' ||
      tag === 'DIV' ||
      tag === 'SECTION' ||
      tag === 'MAIN' ||
      tag === 'SPAN' ||
      tag === 'P' ||
      tag === 'IMG' ||
      tag === 'FIGURE' ||
      tag === 'HEADER' ||
      tag === 'FOOTER' ||
      tag === 'ASIDE' ||
      tag === 'ARTICLE'
    ) {
      info.isNonLinkBackground = true;
    }

    return info;
  }

  let lastGesture = {
    time: 0,
    isVisibleLink: false,
    linkHref: '',
    isMediaOrPlayer: false,
    isNonLinkBackground: false,
    isInteractiveButton: false
  };

  function recordGesture(event) {
    try {
      const target =
        typeof event.composedPath === 'function' && event.composedPath().length > 0
          ? event.composedPath()[0]
          : event.target;
      const classified = classifyInteractionTarget(target);
      lastGesture = {
        time: Date.now(),
        ...classified
      };
    } catch (e) {}
  }

  // Capture-phase gesture tracker runs BEFORE page click/mousedown popunder handlers
  const GESTURE_EVENTS = ['pointerdown', 'mousedown', 'click', 'touchstart', 'auxclick'];
  try {
    const eventTarget =
      typeof window.addEventListener === 'function'
        ? window
        : document && typeof document.addEventListener === 'function'
        ? document
        : null;
    if (eventTarget) {
      for (let i = 0; i < GESTURE_EVENTS.length; i++) {
        eventTarget.addEventListener(GESTURE_EVENTS[i], recordGesture, { capture: true, passive: true });
      }
    }
  } catch (e) {}

  function hasRecentGesture() {
    return Date.now() - lastGesture.time <= 1500;
  }

  /**
   * Core decision policy for window.open(url, target, features)
   * Returns { blocked: boolean, reason: string }
   */
  function evaluateWindowOpen(rawUrl) {
    const urlStr = rawUrl == null ? '' : String(rawUrl).trim();
    const recent = hasRecentGesture();

    // Empty or about:blank opens are frequently abused by popunder scripts (open blank -> set location)
    if (!urlStr || urlStr === 'about:blank') {
      if (!recent || lastGesture.isMediaOrPlayer || lastGesture.isNonLinkBackground) {
        return { blocked: true, reason: 'blank-popunder-context' };
      }
      return { blocked: false, reason: 'interactive-blank' };
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(urlStr, window.location.href);
    } catch (e) {
      return { blocked: false, reason: 'unparseable-url' };
    }

    // Allow harmless non-HTTP protocols (mailto, tel, blob)
    if (SAFE_NON_HTTP_PROTOCOLS.has(parsedUrl.protocol)) {
      return { blocked: false, reason: 'safe-protocol' };
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return { blocked: false, reason: 'non-http-protocol' };
    }

    // 1. Always allow trusted OAuth, SSO, banking, and payment destinations
    if (isTrustedDestinationUrl(parsedUrl)) {
      return { blocked: false, reason: 'trusted-destination' };
    }

    const sameSite = isSameOriginOrSite(parsedUrl);

    // 2. Always block cross-origin known popunder/ad-redirect domains or tracking query traps
    if (!sameSite && isKnownAdOrPopunderUrl(parsedUrl)) {
      return { blocked: true, reason: 'known-ad-or-popunder-url' };
    }

    // 3. Always allow legitimate same-origin / same-site opens
    if (sameSite) {
      return { blocked: false, reason: 'same-origin' };
    }

    // 4. Cross-origin non-trusted URL: require a genuine visible link or non-player button gesture
    if (!recent) {
      return { blocked: true, reason: 'unsolicited-cross-origin-open' };
    }

    if (lastGesture.isVisibleLink && lastGesture.linkHref) {
      try {
        const clickedUrl = new URL(lastGesture.linkHref, window.location.href);
        if (clickedUrl.hostname.toLowerCase() === parsedUrl.hostname.toLowerCase()) {
          return { blocked: false, reason: 'visible-link-click' };
        }
      } catch (e) {}
      // User clicked a visible link to Site A, but a popunder script tried to open Site B
      return { blocked: true, reason: 'link-hijack-mismatch' };
    }

    if (lastGesture.isMediaOrPlayer) {
      return { blocked: true, reason: 'video-or-player-click-hijack' };
    }

    if (lastGesture.isNonLinkBackground) {
      return { blocked: true, reason: 'background-click-popunder' };
    }

    if (lastGesture.isInteractiveButton) {
      return { blocked: false, reason: 'interactive-button' };
    }

    return { blocked: true, reason: 'unverified-cross-origin-open' };
  }

  // 1. Proxy window.open
  try {
    if (typeof window.open === 'function') {
      const openHandler = {
        apply(target, thisArg, args) {
          if (isShieldDisabled()) {
            return Reflect.apply(target, thisArg, args);
          }
          const decision = evaluateWindowOpen(args[0]);
          if (decision.blocked) {
            emitPopupBlocked('window.open', args[0], decision.reason);
            return createMockWindow(args[0]);
          }
          return Reflect.apply(target, thisArg, args);
        }
      };
      window.open = new Proxy(window.open, openHandler);
    }
  } catch (e) {}

  /**
   * Core decision policy for programmatic HTMLAnchorElement.prototype.click()
   * Blocks detached, hidden, or freshly synthesized <a target="_blank"> ad/popunder traps
   * while preserving file downloads, same-origin links, trusted OAuth/payment links, and visible links.
   */
  function evaluateAnchorClick(anchor) {
    if (!anchor || anchor.tagName !== 'A') {
      return { blocked: false, reason: 'not-anchor' };
    }

    // Always allow programmatic file downloads (e.g. export buttons with `download` attr)
    if (
      (typeof anchor.hasAttribute === 'function' && anchor.hasAttribute('download')) ||
      anchor.download
    ) {
      return { blocked: false, reason: 'download-link' };
    }

    const rawHref =
      (typeof anchor.getAttribute === 'function' ? anchor.getAttribute('href') : null) ||
      anchor.href ||
      '';
    const trimmedHref = String(rawHref).trim();
    if (!trimmedHref || trimmedHref.startsWith('#') || trimmedHref.startsWith('javascript:')) {
      return { blocked: false, reason: 'non-nav-href' };
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(trimmedHref, window.location.href);
    } catch (e) {
      return { blocked: false, reason: 'unparseable-href' };
    }

    if (SAFE_NON_HTTP_PROTOCOLS.has(parsedUrl.protocol)) {
      return { blocked: false, reason: 'safe-protocol' };
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return { blocked: false, reason: 'non-http-protocol' };
    }

    if (isTrustedDestinationUrl(parsedUrl)) {
      return { blocked: false, reason: 'trusted-destination' };
    }

    const sameSite = isSameOriginOrSite(parsedUrl);
    if (sameSite) {
      return { blocked: false, reason: 'same-origin' };
    }

    // Cross-origin known popunder/ad URL via programmatic .click() -> always block
    if (isKnownAdOrPopunderUrl(parsedUrl)) {
      return { blocked: true, reason: 'known-ad-anchor-click' };
    }

    const targetAttr = (
      (typeof anchor.getAttribute === 'function' ? anchor.getAttribute('target') : null) ||
      anchor.target ||
      ''
    ).toLowerCase();
    const opensNewTab =
      Boolean(targetAttr) && targetAttr !== '_self' && targetAttr !== '_parent' && targetAttr !== '_top';

    if (opensNewTab) {
      const connected = isNodeConnected(anchor);
      if (!connected) {
        return { blocked: true, reason: 'detached-blank-anchor-click' };
      }
      if (!isElementVisible(anchor)) {
        return { blocked: true, reason: 'hidden-blank-anchor-click' };
      }
      // Visible connected anchor, but programmatically clicked right during a video/background hijack
      if (hasRecentGesture() && (lastGesture.isMediaOrPlayer || lastGesture.isNonLinkBackground)) {
        return { blocked: true, reason: 'hijacked-blank-anchor-click' };
      }
    }

    return { blocked: false, reason: 'visible-legit-anchor' };
  }

  // 2. Proxy HTMLAnchorElement.prototype.click & HTMLElement.prototype.click (deduplicated)
  try {
    const anchorProto = typeof HTMLAnchorElement !== 'undefined' ? HTMLAnchorElement.prototype : null;
    const htmlProto = typeof HTMLElement !== 'undefined' ? HTMLElement.prototype : null;

    const clickProxyHandler = {
      apply(target, thisArg, args) {
        if (!isShieldDisabled() && thisArg && thisArg.tagName === 'A') {
          const decision = evaluateAnchorClick(thisArg);
          if (decision.blocked) {
            const blockedHref =
              (typeof thisArg.getAttribute === 'function' ? thisArg.getAttribute('href') : '') ||
              thisArg.href ||
              '';
            emitPopupBlocked('anchor.click', blockedHref, decision.reason);
            return undefined;
          }
        }
        return Reflect.apply(target, thisArg, args);
      }
    };

    const anchorHasOwnClick =
      anchorProto && Object.prototype.hasOwnProperty.call(anchorProto, 'click') && typeof anchorProto.click === 'function';

    if (htmlProto && typeof htmlProto.click === 'function') {
      htmlProto.click = new Proxy(htmlProto.click, clickProxyHandler);
    }

    if (anchorHasOwnClick && (!htmlProto || anchorProto.click !== htmlProto.click)) {
      anchorProto.click = new Proxy(anchorProto.click, clickProxyHandler);
    }
  } catch (e) {}

  // 3. Proxy HTMLFormElement.prototype.submit for hidden target="_blank" popunder form traps
  try {
    if (
      typeof HTMLFormElement !== 'undefined' &&
      HTMLFormElement.prototype &&
      typeof HTMLFormElement.prototype.submit === 'function'
    ) {
      const submitHandler = {
        apply(target, thisArg, args) {
          if (!isShieldDisabled() && thisArg && thisArg.tagName === 'FORM') {
            const targetAttr = (
              (typeof thisArg.getAttribute === 'function' ? thisArg.getAttribute('target') : '') ||
              thisArg.target ||
              ''
            ).toLowerCase();
            if (targetAttr === '_blank') {
              const rawAction =
                (typeof thisArg.getAttribute === 'function' ? thisArg.getAttribute('action') : '') ||
                thisArg.action ||
                '';
              if (rawAction) {
                try {
                  const parsedAction = new URL(rawAction, window.location.href);
                  if (
                    (parsedAction.protocol === 'http:' || parsedAction.protocol === 'https:') &&
                    !isTrustedDestinationUrl(parsedAction) &&
                    !isSameOriginOrSite(parsedAction) &&
                    (isKnownAdOrPopunderUrl(parsedAction) || !isNodeConnected(thisArg) || !isElementVisible(thisArg))
                  ) {
                    emitPopupBlocked('form.submit', rawAction, 'popunder-form-submit');
                    return undefined;
                  }
                } catch (e) {}
              }
            }
          }
          return Reflect.apply(target, thisArg, args);
        }
      };
      HTMLFormElement.prototype.submit = new Proxy(HTMLFormElement.prototype.submit, submitHandler);
    }
  } catch (e) {}

  // 4. Safe Stealth Anti-Adblock Bait Neutralization (excluded from YouTube & whitelisted sites)
  // Plain non-throwing values & no-op BlockAdBlock/FuckAdBlock stubs — only defined if currently absent.
  try {
    if (typeof window.canRunAds === 'undefined') {
      window.canRunAds = true;
    }
    if (typeof window.isAdBlockActive === 'undefined') {
      window.isAdBlockActive = false;
    }
    if (typeof window.adblock === 'undefined') {
      window.adblock = false;
    }
    if (typeof window.adblockDetected === 'undefined') {
      window.adblockDetected = false;
    }
    if (typeof window.google_ad_status === 'undefined') {
      window.google_ad_status = 1;
    }

    const createAdblockDetectorStub = () => {
      const stub = {
        check() {
          return false;
        },
        clearEvent() {
          return stub;
        },
        emitEvent() {
          return stub;
        },
        on(detected, fn) {
          if (detected === false && typeof fn === 'function') {
            try {
              setTimeout(fn, 1);
            } catch (e) {}
          }
          return stub;
        },
        onDetected() {
          return stub;
        },
        onNotDetected(fn) {
          if (typeof fn === 'function') {
            try {
              setTimeout(fn, 1);
            } catch (e) {}
          }
          return stub;
        },
        setOption() {
          return stub;
        }
      };
      return stub;
    };

    if (typeof window.blockAdBlock === 'undefined') {
      window.blockAdBlock = createAdblockDetectorStub();
    }
    if (typeof window.fuckAdBlock === 'undefined') {
      window.fuckAdBlock = createAdblockDetectorStub();
    }
    if (typeof window.sniffAdBlock === 'undefined') {
      window.sniffAdBlock = createAdblockDetectorStub();
    }
    if (typeof window.BlockAdBlock === 'undefined') {
      window.BlockAdBlock = function BlockAdBlock() {
        return createAdblockDetectorStub();
      };
    }
    if (typeof window.FuckAdBlock === 'undefined') {
      window.FuckAdBlock = function FuckAdBlock() {
        return createAdblockDetectorStub();
      };
    }
  } catch (e) {}

  // 5. Invisible Click-Hijack Overlay Neutralizer (streaming player overlays)
  // Neutralizes transparent/empty high z-index overlays covering <video>/players with
  // pointer-events: none !important (NEVER .remove(), NEVER touches dialogs, forms, CMPs, or controls).
  const OVERLAY_PROTECTED_TAGS = new Set([
    'HTML',
    'BODY',
    'MAIN',
    'HEADER',
    'NAV',
    'FOOTER',
    'ARTICLE',
    'FORM',
    'DIALOG',
    'VIDEO',
    'AUDIO',
    'BUTTON',
    'INPUT',
    'SELECT',
    'TEXTAREA',
    'IFRAME',
    'SCRIPT',
    'STYLE',
    'LINK'
  ]);

  const OVERLAY_PROTECTED_ROOT_IDS = new Set([
    'root',
    'app',
    '__next',
    '__nuxt',
    'react-root',
    'gatsby-focus-wrapper',
    'main',
    'page',
    'wrapper',
    'content',
    'container'
  ]);

  const OVERLAY_INTERACTIVE_DESC_TAGS = new Set([
    'BUTTON',
    'INPUT',
    'SELECT',
    'TEXTAREA',
    'FORM',
    'DIALOG',
    'VIDEO',
    'AUDIO',
    'IFRAME',
    'MAIN',
    'NAV',
    'HEADER',
    'FOOTER',
    'ARTICLE'
  ]);

  const OVERLAY_PROTECTED_ROLES = new Set([
    'dialog',
    'alertdialog',
    'button',
    'menu',
    'listbox',
    'slider',
    'tooltip'
  ]);

  const OVERLAY_CMP_ANCESTOR_IDS = new Set([
    'onetrust-consent-sdk',
    'cybotcookiebotdialog',
    'didomi-host',
    'usercentrics-root'
  ]);

  const PLAYER_CONTROL_HINT_REGEX =
    /(?:^|[-_\s])(control|controls|control-bar|vjs-control|plyr__control|jw-control|play-btn|pause-btn|mute-btn|volume|scrubber|seek|timeline|progress|caption|subtitle|fullscreen|settings-menu)(?:$|[-_\s])/i;

  function isTransparentBg(bg) {
    if (!bg) return true;
    const norm = String(bg).replace(/\s+/g, '').toLowerCase();
    return (
      norm === 'transparent' ||
      norm === 'rgba(0,0,0,0)' ||
      /^rgba\(\d+,\d+,\d+,0(?:\.0+)?\)$/.test(norm)
    );
  }

  function rectsOverlap(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function hasProtectedDescendant(root) {
    const stack = Array.from(root.children || []);
    let visited = 0;
    while (stack.length > 0 && visited < 120) {
      const node = stack.pop();
      visited++;
      if (!node || node.nodeType !== 1) continue;
      if (OVERLAY_INTERACTIVE_DESC_TAGS.has(node.tagName)) return true;
      const nid = (node.id || '').toLowerCase();
      if (nid && OVERLAY_PROTECTED_ROOT_IDS.has(nid)) return true;
      if (typeof node.getAttribute === 'function') {
        const role = node.getAttribute('role');
        if (role && OVERLAY_PROTECTED_ROLES.has(role)) return true;
        if (node.getAttribute('aria-modal') === 'true') return true;
      }
      if (node.children && node.children.length > 0) {
        for (let i = 0; i < node.children.length; i++) {
          stack.push(node.children[i]);
        }
      }
    }
    return false;
  }

  function hasVisualMediaDescendant(root) {
    const stack = Array.from(root.children || []);
    let visited = 0;
    while (stack.length > 0 && visited < 60) {
      const node = stack.pop();
      visited++;
      if (!node || node.nodeType !== 1) continue;
      if (
        node.tagName === 'IMG' ||
        node.tagName === 'SVG' ||
        node.tagName === 'CANVAS' ||
        node.tagName === 'VIDEO' ||
        node.tagName === 'IFRAME'
      ) {
        return true;
      }
      if (node.children && node.children.length > 0) {
        for (let i = 0; i < node.children.length; i++) {
          stack.push(node.children[i]);
        }
      }
    }
    return false;
  }

  function isInsideProtectedAncestor(el) {
    let curr = el.parentElement || el.parentNode;
    let depth = 0;
    while (curr && depth < 12) {
      if (curr.nodeType === 1) {
        if (curr.tagName === 'DIALOG' || curr.tagName === 'FORM') return true;
        const cid = (curr.id || '').toLowerCase();
        if (cid && OVERLAY_CMP_ANCESTOR_IDS.has(cid)) return true;
        if (typeof curr.getAttribute === 'function') {
          const role = curr.getAttribute('role');
          if (role === 'dialog' || role === 'alertdialog') return true;
          if (curr.getAttribute('aria-modal') === 'true') return true;
        }
        const ccls = typeof curr.className === 'string' ? curr.className : '';
        if (ccls.includes('fc-consent-root') || ccls.includes('qc-cmp2-container')) return true;
      }
      curr = curr.parentElement || curr.parentNode;
      depth++;
    }
    return false;
  }

  function neutralizeClickHijackOverlays() {
    if (isShieldDisabled() || !document || !document.body) return;

    const mediaRects = [];
    try {
      const videos = document.querySelectorAll('video');
      for (let i = 0; i < videos.length; i++) {
        const r = videos[i].getBoundingClientRect();
        if (r && r.width >= 150 && r.height >= 100) mediaRects.push(r);
      }
      const iframes = document.querySelectorAll('iframe');
      for (let i = 0; i < iframes.length; i++) {
        const r = iframes[i].getBoundingClientRect();
        if (r && r.width >= 150 && r.height >= 100) mediaRects.push(r);
      }
    } catch (e) {}

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;

    const candidateSet = new Set();
    try {
      // Fast targeted scan: body children, media-player siblings/ancestors, and inline-styled overlays
      const bodyKids = document.body.children || [];
      for (let i = 0; i < bodyKids.length; i++) candidateSet.add(bodyKids[i]);

      const mediaNodes = [
        ...Array.from(document.querySelectorAll('video')),
        ...Array.from(document.querySelectorAll('iframe'))
      ];
      for (let i = 0; i < mediaNodes.length; i++) {
        let p = mediaNodes[i].parentElement || mediaNodes[i].parentNode;
        for (let depth = 0; depth < 2 && p && p.children; depth++) {
          for (let j = 0; j < p.children.length; j++) candidateSet.add(p.children[j]);
          p = p.parentElement || p.parentNode;
        }
      }

      const inlineStyled = document.querySelectorAll(
        '[style*="z-index"], [style*="fixed"], [style*="absolute"], [style*="opacity"]'
      );
      for (let i = 0; i < inlineStyled.length; i++) candidateSet.add(inlineStyled[i]);

      // Small pages / minimal test DOM fallback
      if (candidateSet.size < 40) {
        const allSmall = document.querySelectorAll('div, a, span, ins, section');
        if (allSmall.length <= 150) {
          for (let i = 0; i < allSmall.length; i++) candidateSet.add(allSmall[i]);
        }
      }
    } catch (e) {
      return;
    }

    const candidates = Array.from(candidateSet);

    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!el || el.nodeType !== 1) continue;
      if (el.dataset && el.dataset.nablaOverlayNeutralized === 'true') continue;
      if (OVERLAY_PROTECTED_TAGS.has(el.tagName)) continue;

      const idLower = (el.id || '').toLowerCase();
      if (idLower && OVERLAY_PROTECTED_ROOT_IDS.has(idLower)) continue;

      if (typeof el.getAttribute === 'function') {
        const role = el.getAttribute('role');
        if (role && OVERLAY_PROTECTED_ROLES.has(role)) continue;
        if (el.getAttribute('aria-modal') === 'true') continue;
        if (el.getAttribute('aria-label') || el.getAttribute('title')) continue;
      }

      const cls = typeof el.className === 'string' ? el.className : '';
      if (PLAYER_CONTROL_HINT_REGEX.test(cls) || PLAYER_CONTROL_HINT_REGEX.test(idLower)) {
        continue;
      }

      let cs;
      try {
        cs = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(el) : el.style;
      } catch (e) {
        continue;
      }
      if (!cs) continue;
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') {
        continue;
      }
      if (cs.position !== 'fixed' && cs.position !== 'absolute') {
        continue;
      }

      const zIndex = parseInt(cs.zIndex, 10);
      if (Number.isNaN(zIndex) || zIndex < 900) continue;

      const opacity = parseFloat(cs.opacity);
      const isNearZeroOpacity = !Number.isNaN(opacity) && opacity <= 0.05;
      const isTransparentEmpty =
        isTransparentBg(cs.backgroundColor) &&
        !(el.textContent || '').trim() &&
        !hasVisualMediaDescendant(el);

      if (!isNearZeroOpacity && !isTransparentEmpty) continue;
      if (hasProtectedDescendant(el) || isInsideProtectedAncestor(el)) continue;

      let rect;
      try {
        rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      } catch (e) {
        continue;
      }
      if (!rect || rect.width < 150 || rect.height < 100) continue;

      const coversMedia = mediaRects.some((mRect) => rectsOverlap(rect, mRect));
      const coversViewport = rect.width >= vw * 0.5 && rect.height >= vh * 0.5;
      if (!coversMedia && !coversViewport) continue;

      if (el.dataset) {
        el.dataset.nablaOverlayNeutralized = 'true';
      }
      if (el.style && typeof el.style.setProperty === 'function') {
        el.style.setProperty('pointer-events', 'none', 'important');
      } else if (el.style) {
        el.style.pointerEvents = 'none';
      }
      emitPopupBlocked('overlay', el.id || el.tagName, 'invisible-click-hijack-overlay');
    }
  }

  let overlayTimer = null;
  function startOverlayNeutralizer() {
    neutralizeClickHijackOverlays();
    try {
      const root = document.body || document.documentElement;
      if (!root || typeof MutationObserver !== 'function') return;
      const observer = new MutationObserver((mutations) => {
        if (overlayTimer || isShieldDisabled()) return;
        let added = false;
        for (let i = 0; i < mutations.length; i++) {
          const nodes = mutations[i].addedNodes || [];
          for (let j = 0; j < nodes.length; j++) {
            if (nodes[j] && nodes[j].nodeType === 1) {
              added = true;
              break;
            }
          }
          if (added) break;
        }
        if (!added) return;
        overlayTimer = setTimeout(() => {
          overlayTimer = null;
          neutralizeClickHijackOverlays();
        }, 350);
      });
      observer.observe(root, { childList: true, subtree: true });
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startOverlayNeutralizer, { once: true });
  } else {
    startOverlayNeutralizer();
  }
})();
