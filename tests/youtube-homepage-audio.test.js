/**
 * Shield by Nablai — YouTube Main Page Hidden Loud Ad Audio Reproduction & Regression Suite
 *
 * Pure Node.js (Zero external npm dependencies) vm + Mock DOM sandbox.
 * Executes scripts/youtube_shield.js and scripts/youtube_main_world.js against:
 *  Y.1 Hidden Masthead Video Ad (#masthead-ad / ytd-video-masthead-ad-v3-renderer)
 *  Y.2 Hidden In-Feed Video Ad (ytd-ad-slot-renderer / ytd-in-feed-ad-layout-renderer)
 *  Y.3 Homepage Inline Hover Preview (#inline-preview-player / ytd-video-preview) & muteOnStart
 *  Y.4 SPA Navigation to Homepage (yt-navigate-start on /)
 *  Y.5 Watch Page Regression Guard (/watch?v=..., #movie_player)
 *  Y.6 Homepage ytInitialData / /youtubei/v1/browse Ad Slot Pruning
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const YT_SHIELD_PATH = path.join(ROOT, 'scripts/youtube_shield.js');
const YT_MAIN_WORLD_PATH = path.join(ROOT, 'scripts/youtube_main_world.js');
const FIXTURE_PATH = path.join(ROOT, 'tests/fixtures/youtube-homepage-ad.html');

const ytShieldCode = fs.readFileSync(YT_SHIELD_PATH, 'utf8');
const ytMainWorldCode = fs.readFileSync(YT_MAIN_WORLD_PATH, 'utf8');

const HOST_JSON_PARSE = JSON.parse;
const HOST_JSON_STRINGIFY = JSON.stringify;
const HOST_PROMISE_THEN = Promise.prototype.then;
const HOST_ARRAY_PUSH = Array.prototype.push;
const HOST_TEXT_ENCODE = TextEncoder.prototype.encode;

function createYouTubeSandbox({
  href = 'https://www.youtube.com/',
  pathname = '/',
  search = '',
  initialData = null,
  localVol = null
} = {}) {
  const timers = new Set();
  const intervals = new Set();
  const docListeners = {};
  const winListeners = {};
  const observers = [];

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

    // Strip :not(...) simple predicates used in AD_GRID_SELECTOR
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

    // Simple descendant selector support: "A B"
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

    // Tag + optional .class / [attr]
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

    if (token.includes('.')) {
      const [tag, ...classes] = token.split('.');
      if (tag && el.tagName !== tag.toUpperCase()) return false;
      return classes.every((c) => el.classList.contains(c));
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
      this._rect = { top: 0, left: 0, width: 320, height: 180, right: 320, bottom: 180 };
      this.id = '';
      this.hidden = false;
      this.textContent = '';

      // Video properties when tagName === 'VIDEO'
      this.muted = false;
      this.paused = true;
      this.autoplay = false;
      this.loop = false;
      this.playbackRate = 1.0;
      this.duration = 30;
      this.currentTime = 0;
      this.readyState = 4;
      this._playCount = 0;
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

    getBoundingClientRect() {
      if (this.hidden || this.style.display === 'none' || this.getAttribute('data-nabla-hidden') === 'true') {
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
  if (localVol !== null) {
    localStore.set('yt-player-volume', localVol);
  }
  const sessionStore = new Map();

  class MockResponse {
    constructor(bodyText) {
      this._body = String(bodyText);
    }
    text() {
      return Promise.resolve(this._body);
    }
    json() {
      return Promise.resolve(HOST_JSON_PARSE(this._body));
    }
  }

  function DocumentCtor() {}
  DocumentCtor.prototype = { visibilityState: 'visible' };

  function NodeCtor() {}
  NodeCtor.prototype = {
    appendChild: MockElement.prototype.appendChild
  };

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
      // Simulate YT_SHIELD_CSS hiding ad containers when style tag is injected
      const hasStyle = Boolean(doc.getElementById('nabla-yt-shield-styles'));
      if (hasStyle && el.closest('#masthead-ad, ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-video-masthead-ad-v3-renderer')) {
        return { display: 'none', visibility: 'hidden' };
      }
      return { display: el.style.display || 'block', visibility: el.style.visibility || 'visible' };
    },
    MutationObserver: class {
      constructor(cb) {
        this._cb = cb;
        observers.push(this);
      }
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
    XMLHttpRequest: function MockXHR() {},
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

  sandbox.XMLHttpRequest.prototype = { send() {} };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.top = sandbox;
  if (initialData !== null) {
    sandbox.ytInitialData = initialData;
  }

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

  function createPlayerWithVideo({ id = '', videoId = '', muted = true, paused = false, adShowing = false } = {}) {
    const player = doc.createElement('div');
    if (id) player.setAttribute('id', id);
    player.className = adShowing ? 'html5-video-player ad-showing' : 'html5-video-player';
    player.skipAd = () => { player._skipped = true; };
    player.finishAd = () => { player._finished = true; };
    const video = doc.createElement('video');
    if (videoId) video.setAttribute('id', videoId);
    video.className = 'html5-main-video';
    video.muted = muted;
    video.paused = paused;
    video.autoplay = true;
    player.appendChild(video);
    return { player, video };
  }

  return { sandbox, doc, cleanup, createPlayerWithVideo, localStore };
}

async function runYouTubeHomepageAudioTests() {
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

  console.log('\n--- Running YouTube Homepage Hidden Ad Audio Reproduction Suite (tests/youtube-homepage-audio.test.js) ---\n');

  await test('F.Y1 Fixture tests/fixtures/youtube-homepage-ad.html contains all homepage ad audio vectors', () => {
    const html = fs.readFileSync(FIXTURE_PATH, 'utf8');
    assert(html.includes('id="masthead-ad"') && html.includes('ytd-video-masthead-ad-v3-renderer'), 'Missing masthead video ad');
    assert(html.includes('ytd-ad-slot-renderer') && html.includes('ytd-in-feed-ad-layout-renderer'), 'Missing in-feed video ad');
    assert(html.includes('id="inline-preview-player"') && html.includes('ytd-video-preview'), 'Missing inline hover preview');
    assert(html.includes('ytd-watch-flexy') && html.includes('id="movie_player"'), 'Missing retained hidden watch-flexy');
  });

  // Y.1 Hidden Masthead Video Ad (#masthead-ad / ytd-video-masthead-ad-v3-renderer)
  await test('Y.1 Hidden masthead ad video (#masthead-ad) MUST NOT be unmuted or left playing audio', async () => {
    const { sandbox, doc, cleanup, createPlayerWithVideo } = createYouTubeSandbox({
      href: 'https://www.youtube.com/',
      pathname: '/'
    });
    try {
      const section = doc.createElement('ytd-rich-section-renderer');
      const mastheadAd = doc.createElement('div');
      mastheadAd.setAttribute('id', 'masthead-ad');
      const mastheadRenderer = doc.createElement('ytd-video-masthead-ad-v3-renderer');
      const { player, video } = createPlayerWithVideo({
        id: 'masthead-player',
        videoId: 'masthead-ad-video',
        muted: true,
        paused: false,
        adShowing: false
      });

      mastheadRenderer.appendChild(player);
      mastheadAd.appendChild(mastheadRenderer);
      section.appendChild(mastheadAd);
      doc.body.appendChild(section);

      vm.runInNewContext(ytShieldCode, sandbox, { filename: 'youtube_shield.js' });
      await new Promise((r) => setTimeout(r, 20));

      const audibleHiddenAd = !video.paused && !video.muted;
      assert.strictEqual(
        audibleHiddenAd,
        false,
        `Hidden masthead ad leaked loud audio! (video.muted=${video.muted}, video.paused=${video.paused})`
      );
      assert.strictEqual(video.muted, true, 'Masthead ad video was unmuted by youtube_shield.js');
    } finally {
      cleanup();
    }
  });

  // Y.2 Hidden In-Feed Video Ad (ytd-ad-slot-renderer / ytd-in-feed-ad-layout-renderer)
  await test('Y.2 Hidden in-feed ad video (ytd-ad-slot-renderer) MUST NOT be unmuted or left playing audio', async () => {
    const { sandbox, doc, cleanup, createPlayerWithVideo } = createYouTubeSandbox({
      href: 'https://www.youtube.com/',
      pathname: '/'
    });
    try {
      const item = doc.createElement('ytd-rich-item-renderer');
      const adSlot = doc.createElement('ytd-ad-slot-renderer');
      const inFeed = doc.createElement('ytd-in-feed-ad-layout-renderer');
      const { player, video } = createPlayerWithVideo({
        id: 'infeed-ad-player',
        videoId: 'infeed-ad-video',
        muted: true,
        paused: false,
        adShowing: false
      });

      inFeed.appendChild(player);
      adSlot.appendChild(inFeed);
      item.appendChild(adSlot);
      doc.body.appendChild(item);

      vm.runInNewContext(ytShieldCode, sandbox, { filename: 'youtube_shield.js' });
      await new Promise((r) => setTimeout(r, 20));

      const audibleHiddenAd = !video.paused && !video.muted;
      assert.strictEqual(
        audibleHiddenAd,
        false,
        `Hidden in-feed ad leaked loud audio! (video.muted=${video.muted}, video.paused=${video.paused})`
      );
      assert.strictEqual(video.muted, true, 'In-feed ad video was unmuted by youtube_shield.js');
    } finally {
      cleanup();
    }
  });

  // Y.3 Homepage Inline Hover Preview (#inline-preview-player / ytd-video-preview) & muteOnStart preservation
  await test('Y.3 Homepage inline preview (#inline-preview-player) stays muted & muteOnStart:true is preserved on homepage', async () => {
    const { sandbox, doc, cleanup, createPlayerWithVideo } = createYouTubeSandbox({
      href: 'https://www.youtube.com/',
      pathname: '/'
    });
    try {
      const previewHost = doc.createElement('ytd-video-preview');
      const { player, video } = createPlayerWithVideo({
        id: 'inline-preview-player',
        videoId: 'inline-preview-video',
        muted: true,
        paused: false,
        adShowing: false
      });
      previewHost.appendChild(player);
      doc.body.appendChild(previewHost);

      vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });
      vm.runInNewContext(ytShieldCode, sandbox, { filename: 'youtube_shield.js' });
      await new Promise((r) => setTimeout(r, 20));

      assert.strictEqual(video.muted, true, 'Inline preview video on homepage must stay muted (was unmuted!)');

      const previewPayload = JSON.stringify({
        responseContext: { serviceTrackingParams: [] },
        playerConfig: { audioConfig: { muteOnStart: true } },
        videoDetails: { videoId: 'preview123' }
      });

      const parsedJson = await new sandbox.Response(previewPayload).json();
      const parsedText = JSON.parse(await new sandbox.Response(previewPayload).text());

      assert.strictEqual(
        parsedJson?.playerConfig?.audioConfig?.muteOnStart,
        true,
        'youtube_main_world.js stripped muteOnStart:true in Response.json() on homepage!'
      );
      assert.strictEqual(
        parsedText?.playerConfig?.audioConfig?.muteOnStart,
        true,
        'youtube_main_world.js stripped muteOnStart:true in Response.text() on homepage!'
      );
    } finally {
      cleanup();
    }
  });

  // Y.4 SPA Navigation to Homepage (yt-navigate-start on /)
  await test('Y.4 SPA navigation (yt-navigate-start) to homepage MUST NOT unmute hidden/homepage videos', async () => {
    const { sandbox, doc, cleanup, createPlayerWithVideo } = createYouTubeSandbox({
      href: 'https://www.youtube.com/',
      pathname: '/'
    });
    try {
      const mastheadAd = doc.createElement('div');
      mastheadAd.setAttribute('id', 'masthead-ad');
      const { player: mastheadPlayer, video: mastheadVideo } = createPlayerWithVideo({
        id: 'masthead-player',
        muted: true,
        paused: false
      });
      mastheadAd.appendChild(mastheadPlayer);
      doc.body.appendChild(mastheadAd);

      const hiddenWatch = doc.createElement('ytd-watch-flexy');
      hiddenWatch.setAttribute('hidden', '');
      const { player: watchPlayer, video: watchVideo } = createPlayerWithVideo({
        id: 'movie_player',
        muted: true,
        paused: true
      });
      hiddenWatch.appendChild(watchPlayer);
      doc.body.appendChild(hiddenWatch);

      vm.runInNewContext(ytShieldCode, sandbox, { filename: 'youtube_shield.js' });
      await new Promise((r) => setTimeout(r, 20));

      sandbox.dispatchEvent(new sandbox.CustomEvent('yt-navigate-start'));

      assert.strictEqual(mastheadVideo.muted, true, 'yt-navigate-start unmuted #masthead-ad video on homepage');
      assert.strictEqual(watchVideo.muted, true, 'yt-navigate-start unmuted hidden ytd-watch-flexy video');
    } finally {
      cleanup();
    }
  });

  // Y.5 Watch Page Regression Guard (/watch?v=dQw4w9WgXcQ, #movie_player)
  await test('Y.5 Watch page (#movie_player) still plays with sound, repairs stale mute, and skips ads', async () => {
    const { sandbox, doc, cleanup, createPlayerWithVideo, localStore } = createYouTubeSandbox({
      href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      pathname: '/watch',
      search: '?v=dQw4w9WgXcQ',
      localVol: '{"data":{"volume":100,"muted":true},"expiration":9999999999999}'
    });
    try {
      const watchFlexy = doc.createElement('ytd-watch-flexy');
      const { player, video } = createPlayerWithVideo({
        id: 'movie_player',
        videoId: 'main-watch-video',
        muted: false,
        paused: false,
        adShowing: true
      });
      watchFlexy.appendChild(player);
      doc.body.appendChild(watchFlexy);

      vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });
      vm.runInNewContext(ytShieldCode, sandbox, { filename: 'youtube_shield.js' });
      await new Promise((r) => setTimeout(r, 20));

      assert.strictEqual(video.muted, false, 'Watch page #movie_player video must NOT be force-muted');
      assert.strictEqual(player._skipped, true, 'Watch page ad should trigger native skipAd()');
      assert.strictEqual(
        localStore.get('yt-player-volume').includes('"muted":false'),
        true,
        'Stale yt-player-volume muted:true should still be repaired'
      );
    } finally {
      cleanup();
    }
  });

  // Y.6 Homepage ytInitialData / /youtubei/v1/browse Ad Slot Pruning
  await test('Y.6 Homepage /youtubei/v1/browse & ytInitialData prunes masthead/in-feed ad renderers while preserving organic videos', async () => {
    const browsePayload = {
      responseContext: { serviceTrackingParams: [] },
      header: {
        feedTabbedHeaderRenderer: { title: { runs: [{ text: 'Home' }] } }
      },
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  richGridRenderer: {
                    header: {
                      feedFilterChipBarRenderer: {}
                    },
                    masthead: {
                      videoMastheadAdV3Renderer: { videoId: 'ad_vid_1' }
                    },
                    contents: [
                      {
                        richSectionRenderer: {
                          content: {
                            webMastheadAdRenderer: { trackingParams: 'ad_masthead' }
                          }
                        }
                      },
                      {
                        richItemRenderer: {
                          content: {
                            adSlotRenderer: {
                              adSlotMetadata: { slotId: 'slot_1' },
                              fulfillmentContent: {
                                fulfilledLayout: {
                                  inFeedAdLayoutRenderer: { adLayoutMetadata: {} }
                                }
                              }
                            }
                          }
                        }
                      },
                      {
                        richItemRenderer: {
                          content: {
                            videoRenderer: {
                              videoId: 'dQw4w9WgXcQ',
                              title: { runs: [{ text: 'Organic Video' }] }
                            }
                          }
                        }
                      }
                    ]
                  }
                }
              }
            }
          ]
        }
      }
    };

    const { sandbox, cleanup } = createYouTubeSandbox({
      href: 'https://www.youtube.com/',
      pathname: '/',
      initialData: JSON.parse(JSON.stringify(browsePayload))
    });
    try {
      vm.runInNewContext(ytMainWorldCode, sandbox, { filename: 'youtube_main_world.js' });

      const prunedBrowse = await new sandbox.Response(JSON.stringify(browsePayload)).json();
      const serialized = JSON.stringify(prunedBrowse);

      assert.strictEqual(serialized.includes('videoMastheadAdV3Renderer'), false, 'videoMastheadAdV3Renderer was NOT pruned from /browse payload');
      assert.strictEqual(serialized.includes('webMastheadAdRenderer'), false, 'webMastheadAdRenderer was NOT pruned from /browse payload');
      assert.strictEqual(serialized.includes('adSlotRenderer'), false, 'adSlotRenderer was NOT pruned from /browse payload');
      assert.strictEqual(serialized.includes('inFeedAdLayoutRenderer'), false, 'inFeedAdLayoutRenderer was NOT pruned from /browse payload');
      assert.strictEqual(serialized.includes('dQw4w9WgXcQ'), true, 'Organic videoRenderer must remain intact after ad pruning');
    } finally {
      cleanup();
    }
  });

  console.log(`\nYouTube Homepage Audio Test Result: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) {
    throw new Error(`${failed} YouTube homepage audio test(s) failed`);
  }
}

if (require.main === module) {
  runYouTubeHomepageAudioTests().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { runYouTubeHomepageAudioTests };
