/**
 * Shield by Nablai — Functional Popunder, Click-Hijack & Anti-Adblock Test Suite
 *
 * Pure Node.js (Zero external npm dependencies) vm + Mock DOM sandbox.
 * Evaluates scripts/popup_shield_main.js (when present) and verifies fixture contracts:
 *  1. Streaming ad-tab window.open hijacks on <video> / background clicks -> BLOCKED (stub returned, zero errors)
 *  2. Synthetic detached/hidden <a target="_blank">.click() -> BLOCKED
 *  3. Transparent click-hijack overlay over <video> -> neutralized (pointer-events: none), Play button usable
 *  4. Legitimate OAuth (accounts.google.com), iDEAL/Mollie/Stripe/PayPal checkout popups, same-origin popups,
 *     and normal visible <a target="_blank"> links -> 100% ALLOWED
 *  5. Anti-adblock bait variables (canRunAds === true, isAdBlockActive === false) -> satisfied
 *  6. Whitelisted/paused site (__nabla_off = '1') -> 100% bypassed
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const POPUP_SHIELD_PATH = path.join(ROOT, 'scripts/popup_shield_main.js');
const FIXTURES_DIR = path.join(ROOT, 'tests/fixtures');

function createPopupSandbox({
  hostname = 'streamhub.example',
  origin = 'https://streamhub.example',
  href = 'https://streamhub.example/live/match-1',
  nablaOff = false
} = {}) {
  const nativeOpens = [];
  const nativeAnchorClicks = [];

  class MockStyle {
    constructor(init = {}) {
      this.display = init.display || 'block';
      this.visibility = init.visibility || 'visible';
      this.opacity = init.opacity !== undefined ? String(init.opacity) : '1';
      this.position = init.position || 'static';
      this.zIndex = init.zIndex !== undefined ? String(init.zIndex) : 'auto';
      this.pointerEvents = init.pointerEvents || 'auto';
    }
    setProperty(k, v) {
      const camel = k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this[camel] = v;
      this[k] = v;
    }
    getPropertyValue(k) {
      const camel = k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      return this[camel] || this[k] || '';
    }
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
      this._listeners = {};
      this._rect = { top: 0, left: 0, width: 120, height: 36, right: 120, bottom: 36 };
      this.id = '';
      this.className = '';
      this.target = '';
      this.href = '';
      this.textContent = '';
    }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === this.ownerDocument.documentElement || cur === this.ownerDocument.body) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }

    get offsetWidth() { return this._rect.width; }
    get offsetHeight() { return this._rect.height; }
    getBoundingClientRect() { return { ...this._rect }; }

    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
      if (k === 'target') this.target = String(v);
      if (k === 'href') this.href = String(v);
      if (k.startsWith('data-')) {
        const key = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[key] = String(v);
      }
    }

    getAttribute(k) {
      if (k === 'id' && this.id) return this.id;
      if (k === 'target' && this.target) return this.target;
      if (k === 'href' && this.href) return this.href;
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    }

    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      this.childNodes.push(child);
      return child;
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
      ev.target = ev.target || this;
      ev.currentTarget = this;
      const list = this._listeners[ev.type] || [];
      for (const fn of list) {
        fn.call(this, ev);
      }
      if (ev.bubbles !== false && this.parentNode && typeof this.parentNode.dispatchEvent === 'function') {
        this.parentNode.dispatchEvent(ev);
      }
      return !ev.defaultPrevented;
    }

    matches(selector) {
      if (selector === 'video') return this.tagName === 'VIDEO';
      if (selector === 'a') return this.tagName === 'A';
      if (selector.startsWith('#')) return this.id === selector.slice(1);
      return false;
    }

    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }

    querySelectorAll(selector) {
      const results = [];
      const walk = (node) => {
        for (const c of node.children || []) {
          if (
            (selector === 'div, a, span, ins, section' && ['DIV', 'A', 'SPAN', 'INS', 'SECTION'].includes(c.tagName)) ||
            c.matches(selector)
          ) {
            results.push(c);
          }
          walk(c);
        }
      };
      walk(this);
      return results;
    }
  }

  class MockHTMLAnchorElement extends MockElement {
    constructor(doc) {
      super('a', doc);
    }
    click() {
      nativeAnchorClicks.push({
        href: this.href,
        target: this.target,
        isConnected: this.isConnected
      });
    }
  }

  const doc = {
    nodeType: 9,
    readyState: 'complete',
    _listeners: {},
    documentElement: null,
    head: null,
    body: null,
    createElement(tag) {
      if (String(tag).toLowerCase() === 'a') {
        return new MockHTMLAnchorElement(doc);
      }
      return new MockElement(tag, doc);
    },
    addEventListener(type, fn) {
      if (!this._listeners[type]) this._listeners[type] = [];
      this._listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!this._listeners[type]) return;
      this._listeners[type] = this._listeners[type].filter((f) => f !== fn);
    },
    dispatchEvent(ev) {
      ev.target = ev.target || this.body;
      ev.currentTarget = this;
      const list = this._listeners[ev.type] || [];
      for (const fn of list) {
        fn.call(this, ev);
      }
      return !ev.defaultPrevented;
    },
    querySelectorAll(selector) {
      return this.documentElement ? this.documentElement.querySelectorAll(selector) : [];
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    getElementById(id) {
      const walk = (node) => {
        if (node.id === id) return node;
        for (const c of node.children || []) {
          const found = walk(c);
          if (found) return found;
        }
        return null;
      };
      return this.documentElement ? walk(this.documentElement) : null;
    }
  };

  doc.documentElement = new MockElement('html', doc);
  doc.head = new MockElement('head', doc);
  doc.body = new MockElement('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.body.parentNode = doc;

  if (nablaOff) {
    doc.documentElement.dataset.nablaOff = '1';
  }

  const storageMap = new Map();
  if (nablaOff) {
    storageMap.set('__nabla_off', '1');
  }

  const nativeWindowOpen = (url, target, features) => {
    const winObj = { closed: false, location: { href: url }, focus() {}, close() { this.closed = true; } };
    nativeOpens.push({ url, target, features, winObj });
    return winObj;
  };

  const sandbox = {
    window: null,
    self: null,
    top: null,
    document: doc,
    location: { hostname, origin, href },
    HTMLElement: MockElement,
    HTMLAnchorElement: MockHTMLAnchorElement,
    EventTarget: function EventTarget() {},
    Node: MockElement,
    URL,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v))
    },
    sessionStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v))
    },
    getComputedStyle: (el) => el.style,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    console,
    open: nativeWindowOpen
  };

  if (nablaOff) {
    sandbox.__nabla_off = '1';
  }

  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.top = sandbox;
  sandbox.EventTarget.prototype = {
    addEventListener: MockElement.prototype.addEventListener,
    removeEventListener: MockElement.prototype.removeEventListener
  };

  return { sandbox, doc, nativeOpens, nativeAnchorClicks, MockElement, MockHTMLAnchorElement };
}

async function runPopupShieldTests() {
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

  console.log('\n--- Running Popunder, Click-Hijack & Fixture Contract Tests (tests/popup-shield.test.js) ---\n');

  // Always verify all 3 multi-site HTML fixtures exist and contain expected test scenarios
  await test('F.1 Multi-site HTML fixtures exist and include required hostile/webshop/SPA vectors', () => {
    const hostile = fs.readFileSync(path.join(FIXTURES_DIR, 'hostile-stream.html'), 'utf8');
    assert(hostile.includes('z-index: 2147483647') && hostile.includes('opacity: 0'), 'hostile-stream missing invisible overlay');
    assert(hostile.includes('popads.net/click?zoneid=999'), 'hostile-stream missing popunder trap');
    assert(hostile.includes('highperformanceformat.com/ad?subid=123'), 'hostile-stream missing synthetic anchor trap');
    assert(hostile.includes('canRunAds') && hostile.includes('blockAdBlock'), 'hostile-stream missing anti-adblock probe');
    assert(hostile.includes('id="play-btn"'), 'hostile-stream missing Play button');

    const webshop = fs.readFileSync(path.join(FIXTURES_DIR, 'webshop-checkout.html'), 'utf8');
    assert(webshop.includes('data-component-type="sp-sponsored-result"'), 'webshop missing Amazon sponsored card');
    assert(webshop.includes('data-test="sponsored-product"'), 'webshop missing Bol sponsored card');
    assert(webshop.includes('ideal.rabobank.nl/pay/123'), 'webshop missing iDEAL popup');
    assert(webshop.includes('accounts.google.com/o/oauth2/auth'), 'webshop missing Google OAuth popup');
    assert(webshop.includes('https://www.bol.com/nl/order/receipt'), 'webshop missing receipt target=_blank link');
    assert(webshop.includes('role="dialog"') && webshop.includes('aria-label="Decline"'), 'webshop missing checkout Decline modal');

    const newsSpa = fs.readFileSync(path.join(FIXTURES_DIR, 'news-and-spa.html'), 'utf8');
    assert(newsSpa.includes('--x-cookie-banner-clearance'), 'news-and-spa missing X.com Tailwind clearance wrapper');
    assert(newsSpa.includes('Alles weigeren'), 'news-and-spa missing Dutch CMP Alles weigeren');
    assert(newsSpa.includes('Akkoord') && newsSpa.includes('accept-only-wall'), 'news-and-spa missing Accept-only wall');
    assert(newsSpa.includes('doubleclick.net') && newsSpa.includes('width="300"'), 'news-and-spa missing 300x250 DoubleClick iframe');
    assert(newsSpa.includes('download-banner'), 'news-and-spa missing download-banner non-ad element');
  });

  if (!fs.existsSync(POPUP_SHIELD_PATH)) {
    console.log('  ℹ scripts/popup_shield_main.js not yet present on this branch — skipping live VM execution checks until @dev-core merges.');
    console.log(`\nPopup Shield Test Result: ${passed} passed, ${failed} failed.\n`);
    if (failed > 0) throw new Error(`${failed} popup-shield test(s) failed`);
    return;
  }

  const popupShieldCode = fs.readFileSync(POPUP_SHIELD_PATH, 'utf8');

  await test('P.1 Streaming ad-tab window.open hijacks are blocked with safe stub (zero thrown errors)', () => {
    const { sandbox, nativeOpens } = createPopupSandbox({
      hostname: 'streamhub.example',
      origin: 'https://streamhub.example'
    });
    vm.runInNewContext(popupShieldCode, sandbox, { filename: 'popup_shield_main.js' });

    const res = sandbox.window.open('https://popads.net/click?zoneid=999', '_blank');
    assert.strictEqual(nativeOpens.length, 0, 'PopAds window.open must be blocked');
    // Should return either null or a safe closed stub without throwing when accessed
    if (res !== null && res !== undefined) {
      assert.strictEqual(typeof res.focus, 'function', 'Stub should provide safe .focus()');
    }
  });

  await test('P.2 Synthetic detached/hidden <a target="_blank">.click() is blocked', () => {
    const { sandbox, doc, nativeAnchorClicks } = createPopupSandbox();
    vm.runInNewContext(popupShieldCode, sandbox, { filename: 'popup_shield_main.js' });

    const detachedA = doc.createElement('a');
    detachedA.target = '_blank';
    detachedA.href = 'https://highperformanceformat.com/ad?subid=123';
    detachedA.click();

    assert.strictEqual(nativeAnchorClicks.length, 0, 'Detached synthetic <a target="_blank">.click() must be blocked');
  });

  await test('P.3 Transparent click-hijack overlay over <video> is neutralized while Play button stays usable', () => {
    const { sandbox, doc } = createPopupSandbox();
    const video = doc.createElement('video');
    video._rect = { top: 0, left: 0, width: 640, height: 360, right: 640, bottom: 360 };
    const overlay = doc.createElement('div');
    overlay.id = 'click-hijack-overlay';
    overlay.style.position = 'fixed';
    overlay.style.zIndex = '2147483647';
    overlay.style.opacity = '0';
    overlay._rect = { top: 0, left: 0, width: 640, height: 360, right: 640, bottom: 360 };

    const playBtn = doc.createElement('button');
    playBtn.id = 'play-btn';
    let playClicked = false;
    playBtn.addEventListener('click', () => { playClicked = true; });

    doc.body.appendChild(video);
    doc.body.appendChild(overlay);
    doc.body.appendChild(playBtn);

    vm.runInNewContext(popupShieldCode, sandbox, { filename: 'popup_shield_main.js' });
    playBtn.dispatchEvent({ type: 'click', bubbles: true });

    assert.strictEqual(overlay.style.pointerEvents, 'none', 'Transparent overlay should have pointer-events: none');
    assert.strictEqual(playClicked, true, 'Play button must remain clickable');
  });

  await test('P.4 Legitimate OAuth, iDEAL/Stripe/PayPal, same-origin popups, and visible <a target="_blank"> are ALLOWED', () => {
    const { sandbox, doc, nativeOpens, nativeAnchorClicks } = createPopupSandbox({
      hostname: 'www.bol.com',
      origin: 'https://www.bol.com',
      href: 'https://www.bol.com/nl/checkout'
    });
    vm.runInNewContext(popupShieldCode, sandbox, { filename: 'popup_shield_main.js' });

    const idealWin = sandbox.window.open('https://ideal.rabobank.nl/pay/123', '_blank');
    const oauthWin = sandbox.window.open('https://accounts.google.com/o/oauth2/auth', '_blank');
    const stripeWin = sandbox.window.open('https://checkout.stripe.com/pay/cs_123', '_blank');
    const sameOriginWin = sandbox.window.open('https://www.bol.com/nl/order/123', '_blank');

    assert.ok(idealWin && oauthWin && stripeWin && sameOriginWin, 'All legitimate checkout/OAuth/same-origin popups must return window handles');
    assert.strictEqual(nativeOpens.length, 4, 'All 4 legitimate window.open calls must reach native window.open');

    const visibleLink = doc.createElement('a');
    visibleLink.target = '_blank';
    visibleLink.href = 'https://www.bol.com/nl/order/receipt';
    visibleLink._rect = { top: 100, left: 20, width: 140, height: 32, right: 160, bottom: 132 };
    doc.body.appendChild(visibleLink);
    visibleLink.click();

    assert.strictEqual(nativeAnchorClicks.length, 1, 'Visible attached <a target="_blank"> link must be allowed');
  });

  await test('P.5 Anti-adblock bait variables are safely satisfied', () => {
    const { sandbox } = createPopupSandbox();
    vm.runInNewContext(popupShieldCode, sandbox, { filename: 'popup_shield_main.js' });

    assert.strictEqual(sandbox.window.canRunAds, true, 'window.canRunAds must be true');
    assert.strictEqual(sandbox.window.isAdBlockActive, false, 'window.isAdBlockActive must be false');
  });

  await test('P.6 Whitelisted/paused site (__nabla_off = 1) bypasses popup shield 100%', () => {
    const { sandbox, nativeOpens } = createPopupSandbox({ nablaOff: true });
    vm.runInNewContext(popupShieldCode, sandbox, { filename: 'popup_shield_main.js' });

    sandbox.window.open('https://popads.net/click?zoneid=999', '_blank');
    assert.strictEqual(nativeOpens.length, 1, 'When __nabla_off=1, window.open must not be intercepted');
  });

  console.log(`\nPopup Shield Test Result: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) {
    throw new Error(`${failed} popup-shield test(s) failed`);
  }
}

if (require.main === module) {
  runPopupShieldTests().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { runPopupShieldTests };
