/**
 * Shield by Nablai — YouTube Watch-Page Visible Unplaying Ad & Honeypot Regression Suite
 *
 * Pure Node.js (Zero external npm dependencies) vm + Mock DOM sandbox.
 * Tests empirically reproduced YouTube Watch-page ad leak & stall vectors:
 *  W.1 Cold /watch window.ytInitialPlayerResponse trap (SABR + ad arrays pruned)
 *  W.2 SABR (serverAbrStreamingUrl) & /youtubei/v1/player/ad_break pruning
 *  W.3 YouTube 5.00s 328-byte boolean honeypot canary protection (zero mutation, zero logs)
 *  W.4 Watch sidebar secondaryResults.results array filtering (preserves organic videos)
 *  W.5 Stalled SABR readyState === 1 guard + Visual Mode B interstitial skip click
 *  W.6 YT_SHIELD_CSS visual cloak (Modes A & B) + safety guards (no ytw-* wildcard, no video.muted = true)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const YT_SHIELD_PATH = path.join(ROOT, 'scripts/youtube_shield.js');
const YT_MAIN_WORLD_PATH = path.join(ROOT, 'scripts/youtube_main_world.js');

const ytShieldCode = fs.readFileSync(YT_SHIELD_PATH, 'utf8');
const ytMainWorldCode = fs.readFileSync(YT_MAIN_WORLD_PATH, 'utf8');

const HOST_JSON_PARSE = JSON.parse;
const HOST_JSON_STRINGIFY = JSON.stringify;
const HOST_PROMISE_THEN = Promise.prototype.then;
const HOST_ARRAY_PUSH = Array.prototype.push;
const HOST_TEXT_ENCODE = TextEncoder.prototype.encode;

const BOOLEAN_HONEYPOT_CANARY =
  '{"adPlacements":true,"playerAds":true,"playerResponse":{"adPlacements":true,"playerAds":true,"playerConfig": {"audioConfig": {}, "streamSelectionConfig": {}, "webPlayerConfig": {"webPlayerActionsPorting": {}}}},"playerConfig": {"audioConfig": {}, "streamSelectionConfig": {}, "webPlayerConfig": {"webPlayerActionsPorting": {}}}}';

const FUZZED_ARRAY_CANARY_JYO = JSON.stringify({
  responseContext: { serviceTrackingParams: [] },
  playabilityStatus: { status: 'by' },
  streamingData: {
    formats: [
      { url: 'https://rr3---sn-n4v7sns7.googlevideo.com/videoplayback?expire=1697267654&source=youtube&requiressl=yes' }
    ]
  },
  playerAds: [{ ad: 'ab' }],
  videoDetails: { videoId: 'ux' },
  adPlacements: [{ adPlacementRenderer: { config: 'cd' } }],
  adSlots: [{ adSlotRenderer: { slot: 'ef' } }],
  adBreakHeartbeatParams: { hb: 'gh' }
});

function createWatchSandbox({
  href = 'https://www.youtube.com/watch?v=GOSO604Hhgg',
  pathname = '/watch',
  search = '?v=GOSO604Hhgg'
} = {}) {
  const timers = new Set();
  const intervals = new Set();
  const docListeners = {};
  const winListeners = {};
  const mainLogs = [];

  class MockClassList {
    constructor(el, initial = []) {
      this._el = el;
      this._set = new Set(initial);
    }
    add(...cls) { cls.forEach((c) => this._set.add(c)); }
    remove(...cls) { cls.forEach((c) => this._set.delete(c)); }
    contains(c) { return this._set.has(c); }
    toString() { return Array.from(this._set).join(' '); }
  }

  class MockStyle {
    constructor(init = {}) {
      this._map = { display: 'block', visibility: 'visible', opacity: '1', ...init };
    }
    get display() { return this._map.display; }
    set display(v) { this._map.display = v; }
    get visibility() { return this._map.visibility; }
    set visibility(v) { this._map.visibility = v; }
    get opacity() { return this._map.opacity; }
    set opacity(v) { this._map.opacity = v; }
    get length() { return Object.keys(this._map).length; }
    setProperty(k, v) { this._map[k] = String(v); }
    getPropertyValue(k) { return this._map[k] || ''; }
    getPropertyPriority() { return ''; }
    removeProperty(k) { delete this._map[k]; }
  }

  function matchSingleSelector(el, sel) {
    const s = sel.trim();
    if (!s) return false;

    let base = s;
    const notMatches = [];
    base = base.replace(/:not\(([^)]+)\)/g, (_, inner) => {
      notMatches.push(inner.trim());
      return '';
    });

    for (const neg of notMatches) {
      if (neg === '[data-nabla-handled]' && el.getAttribute('data-nabla-handled') !== null) return false;
      if (neg === '[data-nabla-hidden="true"]' && el.getAttribute('data-nabla-hidden') === 'true') return false;
      if (neg.startsWith(':has(')) continue;
    }

    const parts = base.trim().split(/\s+/);
    if (parts.length > 1) {
      const last = parts[parts.length - 1];
      if (!matchSingleSelector(el, last)) return false;
      let cur = el.parentElement;
      let idx = parts.length - 2;
      while (cur && idx >= 0) {
        if (matchSingleSelector(cur, parts[idx])) idx--;
        cur = cur.parentElement;
      }
      return idx < 0;
    }

    const token = parts[0];
    if (!token) return false;
    if (token === '*') return true;
    if (token.startsWith('#')) return el.id === token.slice(1);
    if (token.startsWith('.')) return el.classList.contains(token.slice(1));

    if (token.includes('.')) {
      const [tag, ...classes] = token.split('.');
      if (tag && el.tagName !== tag.toUpperCase()) return false;
      return classes.every((c) => el.classList.contains(c));
    }

    const attrMatch = token.match(/^([a-z0-9_-]+)?(?:\[([^\]]+)\])?$/i);
    if (attrMatch) {
      const tag = attrMatch[1];
      const attr = attrMatch[2];
      if (tag && el.tagName !== tag.toUpperCase()) return false;
      if (attr) {
        const [k, v] = attr.split('=');
        const actual = el.getAttribute(k.trim());
        if (v === undefined) return actual !== null;
        return actual === v.replace(/^["']|["']$/g, '');
      }
      return true;
    }

    return el.tagName === token.toUpperCase();
  }

  class MockElement {
    constructor(tagName, doc) {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.nodeName = this.tagName;
      this.ownerDocument = doc;
      this.children = [];
      this.childNodes = [];
      this.parentNode = null;
      this.attributes = {};
      this.dataset = {};
      this.style = new MockStyle();
      this.classList = new MockClassList(this);
      this._listeners = {};
      this._rect = { top: 0, left: 0, width: 120, height: 36, right: 120, bottom: 36 };
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this.textContent = '';

      // Video properties
      this.muted = false;
      this.paused = true;
      this.playbackRate = 1.0;
      this.duration = 20.04;
      this.currentTime = 0;
      this.readyState = 4;
      this._playCount = 0;
      this._clicked = false;
    }

    get className() { return this.classList.toString(); }
    set className(v) {
      this.classList = new MockClassList(this, String(v).split(/\s+/).filter(Boolean));
    }

    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }

    get nextElementSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 ? (this.parentNode.children[idx + 1] || null) : null;
    }

    play() {
      this.paused = false;
      this._playCount++;
      return Promise.resolve();
    }

    pause() {
      this.paused = true;
    }

    load() {}

    click() {
      this._clicked = true;
      this.dispatchEvent({ type: 'click' });
    }

    getBoundingClientRect() {
      if (this.hidden || this.style.display === 'none') {
        return { top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 };
      }
      return { ...this._rect };
    }

    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
      if (k === 'hidden') this.hidden = true;
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }

    getAttribute(k) {
      if (k === 'id' && this.id) return this.id;
      if (k === 'hidden') return this.hidden ? '' : null;
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        if (this.dataset[camel] !== undefined) return this.dataset[camel];
      }
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    }

    removeAttribute(k) {
      delete this.attributes[k];
      if (k === 'hidden') this.hidden = false;
    }

    appendChild(child) {
      if (child.parentNode && child.parentNode.children) {
        const idx = child.parentNode.children.indexOf(child);
        if (idx !== -1) child.parentNode.children.splice(idx, 1);
      }
      child.parentNode = this;
      this.children.push(child);
      this.childNodes.push(child);
      return child;
    }

    remove() {
      if (this.parentNode && this.parentNode.children) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx !== -1) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
      }
    }

    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    matches(selector) {
      return selector.split(',').some((part) => matchSingleSelector(this, part));
    }

    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    querySelectorAll(selector) {
      const results = [];
      const walk = (node) => {
        for (const c of node.children || []) {
          if (c.matches(selector)) results.push(c);
          walk(c);
        }
      };
      walk(this);
      return results;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }

    addEventListener(type, fn) {
      if (!this._listeners[type]) this._listeners[type] = [];
      this._listeners[type].push(fn);
    }

    removeEventListener(type, fn) {
      if (!this._listeners[type]) return;
      this._listeners[type] = this._listeners[type].filter((f) => f !== fn);
    }

    dispatchEvent(ev) {
      for (const fn of this._listeners[ev.type] || []) {
        fn.call(this, ev);
      }
    }
  }

  const doc = {
    nodeType: 9,
    readyState: 'complete',
    documentElement: null,
    head: null,
    body: null,
    createElement(tag) {
      return new MockElement(tag, doc);
    },
    getElementById(id) {
      return doc.documentElement ? doc.documentElement.querySelector(`#${id}`) : null;
    },
    querySelector(sel) {
      return doc.documentElement ? doc.documentElement.querySelector(sel) : null;
    },
    querySelectorAll(sel) {
      return doc.documentElement ? doc.documentElement.querySelectorAll(sel) : [];
    },
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners[type]) return;
      docListeners[type] = docListeners[type].filter((f) => f !== fn);
    },
    dispatchEvent(ev) {
      for (const fn of docListeners[ev.type] || []) {
        fn.call(doc, ev);
      }
    }
  };

  doc.documentElement = new MockElement('html', doc);
  doc.head = new MockElement('head', doc);
  doc.body = new MockElement('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const localStore = new Map();
  const sessionStore = new Map();

  class MockResponse {
    constructor(bodyText, url = '') {
      this._body = String(bodyText);
      this.url = url;
    }
    text() {
      return Promise.resolve(this._body);
    }
    json() {
      return Promise.resolve(HOST_JSON_PARSE(this._body));
    }
  }

  class MockXHR {
    constructor() {
      this._url = '';
      this._rawText = '';
      this._rawResp = null;
    }
    setMockPayload(url, rawText, rawResp) {
      this._url = url;
      this._rawText = rawText;
      this._rawResp = rawResp !== undefined ? rawResp : rawText;
    }
  }
  MockXHR.prototype.open = function open(method, url) {
    this._url = url;
  };
  MockXHR.prototype.send = function send() {};
  Object.defineProperty(MockXHR.prototype, 'responseText', {
    configurable: true,
    get() { return this._rawText; }
  });
  Object.defineProperty(MockXHR.prototype, 'response', {
    configurable: true,
    get() { return this._rawResp; }
  });

  function DocumentCtor() {}
  DocumentCtor.prototype = { visibilityState: 'visible' };
  function NodeCtor() {}
  NodeCtor.prototype = { appendChild: MockElement.prototype.appendChild };
  function HTMLIFrameElementCtor() {}

  const sandbox = {
    window: null,
    self: null,
    top: null,
    document: doc,
    Document: DocumentCtor,
    Node: NodeCtor,
    HTMLIFrameElement: HTMLIFrameElementCtor,
    Response: MockResponse,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    location: {
      href,
      pathname,
      search,
      hostname: 'www.youtube.com',
      origin: 'https://www.youtube.com'
    },
    URLSearchParams,
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k)
    },
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k)
    },
    getComputedStyle(el) {
      return { display: el.style.display || 'block', visibility: el.style.visibility || 'visible' };
    },
    MutationObserver: class {
      constructor() {}
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    setTimeout(fn, ms) {
      const id = setTimeout(fn, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
      clearTimeout(id);
    },
    setInterval(fn, ms) {
      const id = setInterval(fn, ms);
      intervals.add(id);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
      clearInterval(id);
    },
    performance: { now: () => Date.now() },
    Promise,
    JSON: { parse: HOST_JSON_PARSE, stringify: HOST_JSON_STRINGIFY },
    Array,
    TextEncoder,
    Request: function MockRequest(u, init) { this.url = u; this.init = init; },
    XMLHttpRequest: MockXHR,
    console,
    addEventListener(type, fn) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!winListeners[type]) return;
      winListeners[type] = winListeners[type].filter((f) => f !== fn);
    },
    dispatchEvent(ev) {
      if (ev && ev.type === 'nabla-yt-main-log') {
        mainLogs.push(ev.detail || {});
      }
      for (const fn of winListeners[ev.type] || []) {
        fn.call(sandbox, ev);
      }
      for (const fn of docListeners[ev.type] || []) {
        fn.call(doc, ev);
      }
    },
    __nablaIsOptimisticallyDisabled: () => false,
    __nablaGetState: async () => ({ enabled: true, isWhitelisted: false }),
    __nablaReport: () => {}
  };

  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.top = sandbox;

  function cleanup() {
    sandbox.dispatchEvent(new sandbox.CustomEvent('nabla-context-invalidated'));
    for (const id of timers) clearTimeout(id);
    for (const id of intervals) clearInterval(id);
    timers.clear();
    intervals.clear();
    Promise.prototype.then = HOST_PROMISE_THEN;
    Array.prototype.push = HOST_ARRAY_PUSH;
    TextEncoder.prototype.encode = HOST_TEXT_ENCODE;
  }

  return { sandbox, doc, mainLogs, cleanup };
}

async function runYouTubeWatchAdLeakTests() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ ${name}\n    -> ${err.message}`);
    }
  }

  console.log('\n--- Running YouTube Watch Ad Leak & Honeypot Regression Suite (tests/youtube-watch-ad-leak.test.js) ---\n');

  // W.1 Cold /watch window.ytInitialPlayerResponse Trap
  await test('W.1 Cold /watch window.ytInitialPlayerResponse trap prunes SABR adPlacements/adSlots/playerAds', () => {
    const { sandbox, cleanup } = createWatchSandbox();
    try {
      vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

      sandbox.window.ytInitialPlayerResponse = {
        responseContext: { serviceTrackingParams: [] },
        streamingData: { serverAbrStreamingUrl: 'https://rr1---sn.googlevideo.com/videoplayback?sabr=1' },
        adPlacements: [{ adPlacementRenderer: { config: {} } }],
        adSlots: [{ adSlotRenderer: { adSlotMetadata: {} } }],
        playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
        videoDetails: { videoId: 'GOSO604Hhgg' }
      };

      const res = sandbox.window.ytInitialPlayerResponse;
      assert.strictEqual(res.adPlacements, undefined, 'ytInitialPlayerResponse.adPlacements was NOT pruned');
      assert.strictEqual(res.adSlots, undefined, 'ytInitialPlayerResponse.adSlots was NOT pruned');
      assert.strictEqual(res.playerAds, undefined, 'ytInitialPlayerResponse.playerAds was NOT pruned');
      assert.strictEqual(res.videoDetails.videoId, 'GOSO604Hhgg', 'Organic videoDetails must remain intact');
    } finally {
      cleanup();
    }
  });

  // W.2 SABR (serverAbrStreamingUrl), inbound XHR & /youtubei/v1/player/ad_break Pruning (with get_drm_license skip)
  await test('W.2 SABR, Response & inbound XHR prune adPlacements/adSlots/playerAds while skipping get_drm_license', async () => {
    const { sandbox, cleanup } = createWatchSandbox();
    try {
      vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

      const sabrPlayerPayload = {
        responseContext: { serviceTrackingParams: [] },
        streamingData: { serverAbrStreamingUrl: 'https://rr1---sn.googlevideo.com/videoplayback?sabr=1' },
        adPlacements: [{ adPlacementRenderer: {} }],
        adSlots: [{ adSlotRenderer: {} }],
        playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
        videoDetails: { videoId: 'GOSO604Hhgg' }
      };

      const viaJson = await new sandbox.Response(
        JSON.stringify(sabrPlayerPayload),
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false'
      ).json();
      assert.strictEqual(viaJson.adPlacements, undefined, 'SABR Response.json() did NOT prune adPlacements');
      assert.strictEqual(viaJson.adSlots, undefined, 'SABR Response.json() did NOT prune adSlots');
      assert.strictEqual(viaJson.playerAds, undefined, 'SABR Response.json() did NOT prune playerAds');

      const adBreakPayload = {
        responseContext: { serviceTrackingParams: [] },
        playerAds: [{ playerBytesAdLayoutRenderer: {} }],
        adSlots: [{ adSlotRenderer: {} }]
      };
      const adBreakJson = await new sandbox.Response(
        JSON.stringify(adBreakPayload),
        'https://www.youtube.com/youtubei/v1/player/ad_break?prettyPrint=false'
      ).json();
      const adBreakText = await new sandbox.Response(
        JSON.stringify(adBreakPayload),
        'https://www.youtube.com/youtubei/v1/player/ad_break?prettyPrint=false'
      ).text();
      assert.strictEqual(adBreakJson.playerAds, undefined, 'ad_break Response.json() must prune playerAds');
      assert.strictEqual(adBreakJson.adSlots, undefined, 'ad_break Response.json() must prune adSlots');
      assert.strictEqual(adBreakText.includes('"playerAds"'), false, 'ad_break Response.text() must strip playerAds');

      // Inbound XMLHttpRequest responseText (string) & response (object) pruning
      const xhr = new sandbox.XMLHttpRequest();
      const playerUrl = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
      xhr.open('POST', playerUrl);
      xhr.setMockPayload(playerUrl, JSON.stringify(sabrPlayerPayload), JSON.parse(JSON.stringify(sabrPlayerPayload)));
      xhr.send('{}');

      const xhrText = xhr.responseText;
      assert.strictEqual(xhrText.includes('"adPlacements"'), false, 'Inbound XHR responseText did NOT strip adPlacements');
      assert.strictEqual(xhrText.includes('"adSlots"'), false, 'Inbound XHR responseText did NOT strip adSlots');
      assert.strictEqual(xhrText.includes('"playerAds"'), false, 'Inbound XHR responseText did NOT strip playerAds');

      const xhrObj = xhr.response;
      assert.strictEqual(xhrObj.adPlacements, undefined, 'Inbound XHR response object did NOT prune adPlacements');
      assert.strictEqual(xhrObj.adSlots, undefined, 'Inbound XHR response object did NOT prune adSlots');
      assert.strictEqual(xhrObj.playerAds, undefined, 'Inbound XHR response object did NOT prune playerAds');

      // get_drm_license MUST be skipped by both Response and XMLHttpRequest
      const drmUrl = 'https://www.youtube.com/youtubei/v1/player/get_drm_license';
      const drmResp = await new sandbox.Response(JSON.stringify(sabrPlayerPayload), drmUrl).json();
      assert.strictEqual(Array.isArray(drmResp.adPlacements), true, 'get_drm_license Response must NOT be pruned');

      const drmXhr = new sandbox.XMLHttpRequest();
      drmXhr.open('POST', drmUrl);
      drmXhr.setMockPayload(drmUrl, JSON.stringify(sabrPlayerPayload), JSON.parse(JSON.stringify(sabrPlayerPayload)));
      assert.strictEqual(drmXhr.responseText.includes('"adPlacements"'), true, 'get_drm_license XHR responseText must NOT be modified');
      assert.strictEqual(Array.isArray(drmXhr.response.adPlacements), true, 'get_drm_license XHR response must NOT be modified');
    } finally {
      cleanup();
    }
  });

  // W.3 YouTube 5.00s Boolean + 61KB _.JYo Array Honeypot Canary Protection (#41, #57)
  await test('W.3 Both boolean canary and _.JYo fuzzed Array canary pass JSON.parse 100% UNMUTATED with ZERO logs', async () => {
    const { sandbox, mainLogs, cleanup } = createWatchSandbox();
    try {
      vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });
      mainLogs.length = 0;

      // 1) 328B boolean canary
      const parsed = sandbox.JSON.parse(BOOLEAN_HONEYPOT_CANARY);
      assert.strictEqual(parsed.adPlacements, true, 'JSON.parse mutated boolean canary adPlacements');
      assert.strictEqual(parsed.playerAds, true, 'JSON.parse mutated boolean canary playerAds');
      assert.strictEqual(parsed.playerResponse.adPlacements, true, 'JSON.parse mutated nested canary adPlacements');
      assert.strictEqual(parsed.playerResponse.playerAds, true, 'JSON.parse mutated nested canary playerAds');

      const respJson = await new sandbox.Response(BOOLEAN_HONEYPOT_CANARY).json();
      assert.strictEqual(respJson.adPlacements, true, 'Response.json mutated boolean canary adPlacements');
      assert.strictEqual(respJson.playerAds, true, 'Response.json mutated boolean canary playerAds');

      const respText = await new sandbox.Response(BOOLEAN_HONEYPOT_CANARY).text();
      assert.strictEqual(respText.includes('"adPlacements":true'), true, 'Response.text rewrote boolean canary adPlacements');
      assert.strictEqual(respText.includes('"playerAds":true'), true, 'Response.text rewrote boolean canary playerAds');

      // 2) _.JYo procedural fuzzed Array canary (videoId:"ux", playabilityStatus:"by", Array adPlacements/adSlots/playerAds)
      const fuzzed = sandbox.JSON.parse(FUZZED_ARRAY_CANARY_JYO);
      assert.strictEqual(Array.isArray(fuzzed.adPlacements) && fuzzed.adPlacements.length === 1, true, 'JSON.parse mutated _.JYo Array canary adPlacements!');
      assert.strictEqual(Array.isArray(fuzzed.adSlots) && fuzzed.adSlots.length === 1, true, 'JSON.parse mutated _.JYo Array canary adSlots!');
      assert.strictEqual(Array.isArray(fuzzed.playerAds) && fuzzed.playerAds.length === 1, true, 'JSON.parse mutated _.JYo Array canary playerAds!');
      assert.strictEqual(fuzzed.videoDetails.videoId, 'ux', '_.JYo videoDetails.videoId altered');
      assert.strictEqual(fuzzed.playabilityStatus.status, 'by', '_.JYo playabilityStatus.status altered');

      assert.strictEqual(
        mainLogs.length,
        0,
        `Honeypot canaries triggered ${mainLogs.length} fake nabla-yt-main-log event(s)!`
      );
    } finally {
      cleanup();
    }
  });

  // W.4 Watch Sidebar secondaryResults.results Array Filtering
  await test('W.4 Watch sidebar secondaryResults.results filters adSlotRenderer/compactPromotedVideoRenderer while keeping organic videos', async () => {
    const { sandbox, cleanup } = createWatchSandbox();
    try {
      vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

      const nextPayload = {
        responseContext: { serviceTrackingParams: [] },
        contents: {
          twoColumnWatchNextResults: {
            secondaryResults: {
              secondaryResults: {
                results: [
                  { adSlotRenderer: { adSlotMetadata: { slotId: 'watch_sidebar_ad' } } },
                  { compactPromotedVideoRenderer: { videoId: 'promoted_ad_1' } },
                  { compactVideoRenderer: { videoId: 'organic_vid_1' } },
                  { lockupViewModel: { contentId: 'organic_vid_2' } }
                ]
              }
            }
          }
        }
      };

      const viaJson = await new sandbox.Response(JSON.stringify(nextPayload)).json();
      const resultsArr = viaJson.contents.twoColumnWatchNextResults.secondaryResults.secondaryResults.results;
      const serialized = JSON.stringify(resultsArr);

      assert.strictEqual(serialized.includes('adSlotRenderer'), false, 'secondaryResults.results still contains adSlotRenderer');
      assert.strictEqual(
        serialized.includes('compactPromotedVideoRenderer'),
        false,
        'secondaryResults.results still contains compactPromotedVideoRenderer'
      );
      assert.strictEqual(serialized.includes('organic_vid_1'), true, 'Organic compactVideoRenderer must be preserved');
      assert.strictEqual(serialized.includes('organic_vid_2'), true, 'Organic lockupViewModel must be preserved');
    } finally {
      cleanup();
    }
  });

  // W.5 Stalled SABR readyState === 1 Guard + Visual Mode B Interstitial Skip Click (#41/#42)
  await test('W.5 Stalled SABR readyState===1 buffers without premature seek, and Visual Mode B clicks Overslaan skip button', async () => {
    // Subtest A: readyState === 1 guard
    {
      const { sandbox, doc, cleanup } = createWatchSandbox();
      try {
        const watchFlexy = doc.createElement('ytd-watch-flexy');
        const player = doc.createElement('div');
        player.setAttribute('id', 'movie_player');
        player.className = 'html5-video-player ad-showing ad-interrupting';

        const video = doc.createElement('video');
        video.className = 'html5-main-video';
        video.readyState = 1; // HAVE_METADATA — seeking here stalls Chromium SABR!
        video.duration = 20.04;
        video.currentTime = 0;
        video.paused = true;

        player.appendChild(video);
        watchFlexy.appendChild(player);
        doc.body.appendChild(watchFlexy);

        vm.runInNewContext(ytShieldCode, sandbox, { filename: 'youtube_shield.js' });
        await new Promise((r) => setTimeout(r, 20));

        assert.strictEqual(
          video.currentTime,
          0,
          `handleVideoAds() prematurely jumped currentTime=${video.currentTime} while readyState===1!`
        );
        assert.strictEqual(
          video._playCount >= 1,
          true,
          'handleVideoAds() must call video.play() when paused && readyState >= 1 so buffering reaches readyState >= 2'
        );

        // Now simulate Chromium advancing to HAVE_CURRENT_DATA (readyState=4)
        video.readyState = 4;
        video.dispatchEvent({ type: 'loadedmetadata' });
        await new Promise((r) => setTimeout(r, 20));

        assert.strictEqual(video.currentTime, 20.04, 'Once readyState >= 2, handleVideoAds() must jump to video.duration');
      } finally {
        cleanup();
      }
    }

    // Subtest B: Visual Mode B Interstitial (.ytp-video-interstitial-buttoned-centered-layout + NaN duration)
    {
      const { sandbox, doc, cleanup } = createWatchSandbox({
        href: 'https://www.youtube.com/watch?v=zajUgQLviwk',
        pathname: '/watch',
        search: '?v=zajUgQLviwk'
      });
      try {
        const watchFlexy = doc.createElement('ytd-watch-flexy');
        const player = doc.createElement('div');
        player.setAttribute('id', 'movie_player');
        player.className = 'html5-video-player ad-showing';

        const video = doc.createElement('video');
        video.className = 'html5-main-video';
        video.readyState = 0;
        video.duration = NaN;
        video.paused = true;

        const adModule = doc.createElement('div');
        adModule.className = 'ytp-ad-module';
        const interstitial = doc.createElement('div');
        interstitial.className = 'ytp-video-interstitial-buttoned-centered-layout';
        const skipBtn = doc.createElement('button');
        skipBtn.className = 'ytp-skip-ad-button';
        skipBtn.textContent = 'Overslaan';
        skipBtn._rect = { top: 600, left: 1100, width: 110, height: 38, right: 1210, bottom: 638 };

        interstitial.appendChild(skipBtn);
        adModule.appendChild(interstitial);
        player.appendChild(video);
        player.appendChild(adModule);
        watchFlexy.appendChild(player);
        doc.body.appendChild(watchFlexy);

        vm.runInNewContext(ytShieldCode, sandbox, { filename: 'youtube_shield.js' });
        await new Promise((r) => setTimeout(r, 20));

        assert.strictEqual(
          skipBtn._clicked,
          true,
          'tryClickVisibleSkip() was NOT invoked to click button.ytp-skip-ad-button inside Mode B interstitial!'
        );
      } finally {
        cleanup();
      }
    }
  });

  // W.6 YT_SHIELD_CSS Visual Cloak (Modes A & B) + Safety Guards (#42)
  await test('W.6 YT_SHIELD_CSS cloaks Modes A/B + Pause Ads without wildcard ytw-* or video.muted = true', async () => {
    const { sandbox, doc, cleanup } = createWatchSandbox();
    try {
      vm.runInNewContext(ytShieldCode, sandbox, { filename: 'youtube_shield.js' });
      await new Promise((r) => setTimeout(r, 20));

      const styleEl = doc.getElementById('nabla-yt-shield-styles');
      assert(styleEl && styleEl.textContent, 'nabla-yt-shield-styles must be injected');
      const css = styleEl.textContent;

      // Mode A & Mode B cloaking inside .ad-showing / .ad-interrupting
      assert(css.includes('.ytp-cued-thumbnail-overlay'), 'CSS must cloak Mode A .ytp-cued-thumbnail-overlay during .ad-showing');
      assert(css.includes('.ytp-ad-module'), 'CSS must cloak .ytp-ad-module during .ad-showing');
      assert(
        css.includes('.ytp-video-interstitial-buttoned-centered-layout'),
        'CSS must cloak Mode B .ytp-video-interstitial-buttoned-centered-layout during .ad-showing'
      );

      // Pause-Ad & Watch companion/ViewModel ad containers
      assert(css.includes('ytd-in-player-ad-layout-renderer'), 'CSS must hide Pause-Ad ytd-in-player-ad-layout-renderer');
      assert(css.includes('#player-ads'), 'CSS must hide watch sidebar #player-ads');
      assert(css.includes('ytd-action-companion-ad-renderer'), 'CSS must hide ytd-action-companion-ad-renderer tag');

      // Critical safety invariants:
      // 1) Never use display: none on .ytp-ad-module or Mode B interstitial (keeps skip button rect > 4 so click() works)
      const hiddenBlockMatch = css.match(/\/\* 1\. Feed & Sidebar[\s\S]*?display:\s*none\s*!important/);
      if (hiddenBlockMatch) {
        assert.strictEqual(
          hiddenBlockMatch[0].includes('.ytp-ad-module'),
          false,
          '.ytp-ad-module must NOT be display:none (use opacity:0 during .ad-showing so skip button stays clickable)'
        );
        assert.strictEqual(
          hiddenBlockMatch[0].includes('.ytp-video-interstitial-buttoned-centered-layout'),
          false,
          'Mode B interstitial must NOT be display:none (use opacity:0 during .ad-showing so Overslaan stays clickable)'
        );
      }

      // 2) Never use unsafe wildcard ytw-* selector (protects ytw-pinned-comment-badge-renderer)
      assert.strictEqual(/ytw-\*|class\*=["']ytw-/.test(ytShieldCode), false, 'Unsafe ytw-* wildcard selector found!');

      // 3) Never force video.muted = true
      const stripped = ytShieldCode.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      assert.strictEqual(/video\.muted\s*=\s*true/.test(stripped), false, 'Forbidden video.muted = true found!');
    } finally {
      cleanup();
    }
  });

  // W.7 Cold SABR VariantA 1-Shot loadVideoById Reload (with &t=1m30s & negative guards)
  await test('W.7 Cold SABR ytInitialPlayerResponse triggers 1-shot loadVideoById(vid, 90) on /watch and NEVER on / or [hidden]', async () => {
    // Case A: Cold /watch?v=GOSO604Hhgg&t=1m30s -> triggers loadVideoById('GOSO604Hhgg', 90) exactly once
    {
      const { sandbox, doc, cleanup } = createWatchSandbox({
        href: 'https://www.youtube.com/watch?v=GOSO604Hhgg&t=1m30s',
        pathname: '/watch',
        search: '?v=GOSO604Hhgg&t=1m30s'
      });
      try {
        const loadCalls = [];
        const watchFlexy = doc.createElement('ytd-watch-flexy');
        const player = doc.createElement('div');
        player.setAttribute('id', 'movie_player');
        player.className = 'html5-video-player';
        player.loadVideoById = (vidId, startSeconds) => {
          loadCalls.push({ vidId, startSeconds });
        };
        player.getPlayerResponse = () => sandbox.window.ytInitialPlayerResponse;
        player.getVideoData = () => ({ video_id: 'GOSO604Hhgg' });
        player.getCurrentTime = () => 0;

        watchFlexy.appendChild(player);
        doc.body.appendChild(watchFlexy);

        vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

        sandbox.window.ytInitialPlayerResponse = {
          responseContext: { serviceTrackingParams: [] },
          streamingData: { serverAbrStreamingUrl: 'https://rr1---sn.googlevideo.com/videoplayback?sabr=1' },
          adPlacements: [{ adPlacementRenderer: {} }],
          videoDetails: { videoId: 'GOSO604Hhgg' }
        };

        assert.strictEqual(sandbox.window.ytInitialPlayerResponse.adPlacements, undefined, 'Cold SABR adPlacements must be pruned');

        sandbox.dispatchEvent(new sandbox.CustomEvent('yt-player-updated'));
        doc.dispatchEvent({ type: 'DOMContentLoaded' });
        await new Promise((r) => setTimeout(r, 550));
        sandbox.dispatchEvent(new sandbox.CustomEvent('yt-player-updated'));

        assert.strictEqual(loadCalls.length, 1, `Expected exactly 1 loadVideoById call, got ${loadCalls.length}`);
        assert.strictEqual(loadCalls[0].vidId, 'GOSO604Hhgg', 'loadVideoById received wrong videoId');
        assert.strictEqual(loadCalls[0].startSeconds, 90, 'loadVideoById must parse &t=1m30s as 90 seconds');
      } finally {
        cleanup();
      }
    }

    // Case B: Negative guard — homepage / with ytd-watch-flexy[hidden] must NEVER call loadVideoById
    {
      const { sandbox, doc, cleanup } = createWatchSandbox({
        href: 'https://www.youtube.com/',
        pathname: '/',
        search: ''
      });
      try {
        const loadCalls = [];
        const hiddenWatch = doc.createElement('ytd-watch-flexy');
        hiddenWatch.setAttribute('hidden', '');
        const player = doc.createElement('div');
        player.setAttribute('id', 'movie_player');
        player.className = 'html5-video-player';
        player.loadVideoById = (vidId, startSeconds) => {
          loadCalls.push({ vidId, startSeconds });
        };
        hiddenWatch.appendChild(player);
        doc.body.appendChild(hiddenWatch);

        vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

        sandbox.window.ytInitialPlayerResponse = {
          responseContext: { serviceTrackingParams: [] },
          streamingData: { serverAbrStreamingUrl: 'https://rr1---sn.googlevideo.com/videoplayback?sabr=1' },
          adPlacements: [{ adPlacementRenderer: {} }],
          videoDetails: { videoId: 'GOSO604Hhgg' }
        };

        sandbox.dispatchEvent(new sandbox.CustomEvent('yt-player-updated'));
        doc.dispatchEvent({ type: 'DOMContentLoaded' });
        await new Promise((r) => setTimeout(r, 550));

        assert.strictEqual(loadCalls.length, 0, 'Cold SABR reload must NEVER run on homepage / or hidden ytd-watch-flexy[hidden]');
      } finally {
        cleanup();
      }
    }
  });

  // W.8 SPA /youtubei/v1/get_watch Nested playerResponse muteOnStart Stripping (#65/#67)
  await test('W.8 SPA /youtubei/v1/get_watch nested playerResponse strips muteOnStart on watch/SPA nav while preserving homepage & fuzzed canary', () => {
    const getWatchChunk = JSON.stringify({
      responseContext: { serviceTrackingParams: [] },
      playerResponse: {
        videoDetails: { videoId: 'GOSO604Hhgg' },
        playerConfig: { audioConfig: { muteOnStart: true } },
        audioConfig: { muteOnStart: true }
      },
      responseType: 'SUB_STREAM_RESPONSE_TYPE_PLAYER'
    });

    // 1) SPA navigation from homepage / (yt-navigate-start with endpoint.watchEndpoint before pathname flips)
    {
      const { sandbox, cleanup } = createWatchSandbox({
        href: 'https://www.youtube.com/',
        pathname: '/',
        search: ''
      });
      try {
        vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

        sandbox.dispatchEvent(
          new sandbox.CustomEvent('yt-navigate-start', {
            detail: {
              endpoint: {
                watchEndpoint: { videoId: 'GOSO604Hhgg' },
                commandMetadata: { webCommandMetadata: { url: '/watch?v=GOSO604Hhgg' } }
              }
            }
          })
        );

        const parsed = sandbox.JSON.parse(getWatchChunk);
        assert.strictEqual(
          parsed.playerResponse.playerConfig?.audioConfig?.muteOnStart,
          undefined,
          'SPA get_watch nested playerResponse.playerConfig.audioConfig.muteOnStart must be stripped after endpoint watchEndpoint nav'
        );
        assert.strictEqual(
          parsed.playerResponse.audioConfig?.muteOnStart,
          undefined,
          'SPA get_watch nested playerResponse.audioConfig.muteOnStart must be stripped after endpoint watchEndpoint nav'
        );
      } finally {
        cleanup();
      }
    }

    // 2) Already on /watch?v=GOSO604Hhgg
    {
      const { sandbox, cleanup } = createWatchSandbox({
        href: 'https://www.youtube.com/watch?v=GOSO604Hhgg',
        pathname: '/watch',
        search: '?v=GOSO604Hhgg'
      });
      try {
        vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

        const parsed = sandbox.JSON.parse(getWatchChunk);
        assert.strictEqual(
          parsed.playerResponse.playerConfig?.audioConfig?.muteOnStart,
          undefined,
          '/watch get_watch nested playerConfig.audioConfig.muteOnStart must be stripped'
        );
        assert.strictEqual(
          parsed.playerResponse.audioConfig?.muteOnStart,
          undefined,
          '/watch get_watch nested audioConfig.muteOnStart must be stripped'
        );
      } finally {
        cleanup();
      }
    }

    // 3) Homepage / without watch navigation -> MUST PRESERVE muteOnStart: true
    {
      const { sandbox, cleanup } = createWatchSandbox({
        href: 'https://www.youtube.com/',
        pathname: '/',
        search: ''
      });
      try {
        vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

        const parsed = sandbox.JSON.parse(getWatchChunk);
        assert.strictEqual(
          parsed.playerResponse.playerConfig?.audioConfig?.muteOnStart,
          true,
          'Homepage / without watch nav must PRESERVE nested playerConfig.audioConfig.muteOnStart: true'
        );
        assert.strictEqual(
          parsed.playerResponse.audioConfig?.muteOnStart,
          true,
          'Homepage / without watch nav must PRESERVE nested audioConfig.muteOnStart: true'
        );
      } finally {
        cleanup();
      }
    }

    // 4) Nested playerResponse with 2-char fuzzed canary videoId: "ux" on /watch -> MUST NOT mutate
    {
      const { sandbox, cleanup } = createWatchSandbox({
        href: 'https://www.youtube.com/watch?v=GOSO604Hhgg',
        pathname: '/watch',
        search: '?v=GOSO604Hhgg'
      });
      try {
        vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

        const canaryChunk = JSON.stringify({
          responseContext: { serviceTrackingParams: [] },
          playerResponse: {
            videoDetails: { videoId: 'ux' },
            playerConfig: { audioConfig: { muteOnStart: true } },
            audioConfig: { muteOnStart: true }
          },
          responseType: 'SUB_STREAM_RESPONSE_TYPE_PLAYER'
        });
        const parsed = sandbox.JSON.parse(canaryChunk);
        assert.strictEqual(
          parsed.playerResponse.playerConfig?.audioConfig?.muteOnStart,
          true,
          '2-char fuzzed canary videoId:"ux" nested playerResponse must NOT be mutated!'
        );
        assert.strictEqual(
          parsed.playerResponse.audioConfig?.muteOnStart,
          true,
          '2-char fuzzed canary videoId:"ux" nested audioConfig must NOT be mutated!'
        );
      } finally {
        cleanup();
      }
    }
  });

  console.log(`\nYouTube Watch Ad Leak Test Result: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) {
    throw new Error(`${failed} YouTube watch ad leak test(s) failed`);
  }
}

if (require.main === module) {
  runYouTubeWatchAdLeakTests().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { runYouTubeWatchAdLeakTests };
