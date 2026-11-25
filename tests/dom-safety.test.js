/**
 * Shield by Nablai — Lightweight Functional DOM Safety & Behavior Test Suite
 *
 * Pure Node.js (Zero external npm dependencies) DOM simulation harness.
 * Evaluates scripts/cosmetic.js and scripts/heuristic_ai.js behavior against:
 *  1. X.com Tailwind root wrapper safety + BottomBar cookie reject
 *  2. Non-cookie button click safety (Sugargoo, Gmail, Discord, etc.)
 *  3. Accept-only cookie walls (zero display:none hiding)
 *  4. Multi-language (EN/NL/DE/FR) + Usercentrics Shadow DOM + OneTrust + 2-step Funding Choices
 *  5. Heuristic AI protection of dialogs, forms, SPA roots, non-ad containers vs 300x250 ad iframes
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const cosmeticCode = fs.readFileSync(path.join(ROOT, 'scripts/cosmetic.js'), 'utf8');
const heuristicCode = fs.readFileSync(path.join(ROOT, 'scripts/heuristic_ai.js'), 'utf8');

// --- Minimalist Mock DOM Implementation ---

class MockCSSStyleDeclaration {
  constructor(initial = {}) {
    this._styles = {
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      position: 'static',
      pointerEvents: 'auto',
      ...initial
    };
  }
  get display() { return this._styles.display; }
  set display(v) { this._styles.display = v; }
  get visibility() { return this._styles.visibility; }
  set visibility(v) { this._styles.visibility = v; }
  get opacity() { return this._styles.opacity; }
  set opacity(v) { this._styles.opacity = v; }
  get position() { return this._styles.position; }
  set position(v) { this._styles.position = v; }
  get pointerEvents() { return this._styles.pointerEvents; }
  set pointerEvents(v) { this._styles.pointerEvents = v; }
  getPropertyValue(prop) { return this._styles[prop] || ''; }
  setProperty(prop, val) { this._styles[prop] = val; }
}

class MockDOMRect {
  constructor({ top = 0, left = 0, width = 100, height = 50 } = {}) {
    this.top = top;
    this.left = left;
    this.width = width;
    this.height = height;
    this.right = left + width;
    this.bottom = top + height;
  }
}

class MockNode {
  constructor(nodeType, nodeName) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.childNodes = [];
    this.parentNode = null;
  }

  get parentElement() {
    return (this.parentNode && this.parentNode.nodeType === 1) ? this.parentNode : null;
  }

  appendChild(child) {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    throw new Error('NotFoundError: Node not found in parent');
  }

  contains(child) {
    let curr = child;
    while (curr) {
      if (curr === this) return true;
      curr = curr.parentNode;
    }
    return false;
  }
}

class MockTextNode extends MockNode {
  constructor(text) {
    super(3, '#text');
    this.textContent = text;
  }
}

class MockElement extends MockNode {
  constructor(tagName, ownerDocument) {
    super(1, tagName.toUpperCase());
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.attributes = {};
    this.style = new MockCSSStyleDeclaration();
    this.computedStyle = new MockCSSStyleDeclaration();
    this.dataset = {};
    this.shadowRoot = null;
    this._rect = new MockDOMRect();
    this.disabled = false;
    this.clicked = false;
    this.clickCount = 0;
    this.collapsed = false; // tracked if hidden by heuristic or style
  }

  closest(selector) {
    let curr = this;
    while (curr && curr.nodeType === 1) {
      if (matchesSingleSimpleSelector(curr, selector)) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return null;
  }

  get id() { return this.attributes['id'] || ''; }
  set id(v) { this.attributes['id'] = v; }

  get className() { return this.attributes['class'] || ''; }
  set className(v) { this.attributes['class'] = v; }

  get classList() {
    return {
      contains: (tok) => (this.className || '').split(/\s+/).includes(tok),
      add: (tok) => {
        const tokens = (this.className || '').split(/\s+/).filter(Boolean);
        if (!tokens.includes(tok)) {
          tokens.push(tok);
          this.className = tokens.join(' ');
        }
      },
      remove: (tok) => {
        const tokens = (this.className || '').split(/\s+/).filter(Boolean);
        this.className = tokens.filter(t => t !== tok).join(' ');
      }
    };
  }

  get children() {
    return this.childNodes.filter(n => n.nodeType === 1);
  }

  getAttribute(name) {
    const val = this.attributes[name.toLowerCase()];
    return val !== undefined ? val : null;
  }

  setAttribute(name, val) {
    this.attributes[name.toLowerCase()] = String(val);
  }

  hasAttribute(name) {
    return this.attributes[name.toLowerCase()] !== undefined;
  }

  removeAttribute(name) {
    delete this.attributes[name.toLowerCase()];
  }

  getBoundingClientRect() {
    return this._rect;
  }

  setRect(w, h, top = 0, left = 0) {
    this._rect = new MockDOMRect({ width: w, height: h, top, left });
  }

  click() {
    if (this.disabled || this.getAttribute('aria-disabled') === 'true') return;
    this.clicked = true;
    this.clickCount++;
    if (typeof this.onclick === 'function') {
      this.onclick();
    }
  }

  attachShadow({ mode }) {
    this.shadowRoot = new MockShadowRoot(this.ownerDocument, this);
    return this.shadowRoot;
  }

  get textContent() {
    let txt = '';
    for (const child of this.childNodes) {
      txt += child.textContent || '';
    }
    return txt;
  }

  set textContent(v) {
    this.childNodes = [new MockTextNode(v)];
  }

  getElementsByTagName(tag) {
    const out = [];
    const t = tag.toUpperCase();
    function walk(node) {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (t === '*' || child.tagName === t) {
            out.push(child);
          }
          walk(child);
        }
      }
    }
    walk(this);
    return out;
  }

  querySelector(selector) {
    return querySelectorAllMock(this, selector)[0] || null;
  }

  querySelectorAll(selector) {
    return querySelectorAllMock(this, selector);
  }
}

class MockShadowRoot extends MockNode {
  constructor(ownerDocument, host) {
    super(11, '#document-fragment');
    this.ownerDocument = ownerDocument;
    this.host = host;
  }

  get children() {
    return this.childNodes.filter(n => n.nodeType === 1);
  }

  get textContent() {
    let txt = '';
    for (const child of this.childNodes) {
      txt += child.textContent || '';
    }
    return txt;
  }

  querySelector(selector) {
    return querySelectorAllMock(this, selector)[0] || null;
  }

  querySelectorAll(selector) {
    return querySelectorAllMock(this, selector);
  }
}

// Selector matcher supporting:
// Tag names: button, dialog, main, etc.
// IDs: #id, [id^="..."], [id*="..."]
// Classes: .class
// Attributes: [attr="val"], [attr*="val"], [attr$="val"], [attr^="val"], [attr*="val" i], [attr]
// Grouping: comma-separated selectors
// Combinators: descendant (" "), child (">")
function matchesSingleSimpleSelector(el, sel) {
  sel = sel.trim();
  if (!sel || el.nodeType !== 1) return false;

  // Split selector into parts (tag, class, id, attrs)
  const regex = /^([a-zA-Z0-9_-]+|\*)?((?:#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\])+)?$/;
  const match = sel.match(regex);
  if (!match) {
    // Basic fallback parsing
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
    return el.tagName === sel.toUpperCase();
  }

  const [_, tagPart, rest] = match;
  if (tagPart && tagPart !== '*') {
    if (el.tagName !== tagPart.toUpperCase()) return false;
  }

  if (rest) {
    const parts = rest.match(/(#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\])/g) || [];
    for (const part of parts) {
      if (part.startsWith('#')) {
        if (el.id !== part.slice(1)) return false;
      } else if (part.startsWith('.')) {
        if (!el.classList.contains(part.slice(1))) return false;
      } else if (part.startsWith('[')) {
        const attrContent = part.slice(1, -1);
        const eqMatch = attrContent.match(/^([a-zA-Z0-9_-]+)\s*([*^$]?=)\s*["']?([^"']*)["']?\s*(i)?$/i);
        if (eqMatch) {
          const [__, attrName, op, expectedVal, caseInsensitive] = eqMatch;
          const actualVal = el.getAttribute(attrName);
          if (actualVal === null) return false;
          let a = actualVal;
          let e = expectedVal;
          if (caseInsensitive) {
            a = a.toLowerCase();
            e = e.toLowerCase();
          }
          if (op === '=') {
            if (a !== e) return false;
          } else if (op === '*=') {
            if (!a.includes(e)) return false;
          } else if (op === '^=') {
            if (!a.startsWith(e)) return false;
          } else if (op === '$=') {
            if (!a.endsWith(e)) return false;
          }
        } else {
          // boolean attribute check [disabled]
          if (!el.hasAttribute(attrContent.trim())) return false;
        }
      }
    }
  }

  return true;
}

function querySelectorAllMock(root, fullSelector) {
  const groups = fullSelector.split(',').map(s => s.trim()).filter(Boolean);
  const matchedSet = new Set();

  for (const group of groups) {
    // Handle space/combinator tokens
    const tokens = group.split(/\s+/).filter(Boolean);
    if (tokens.length === 1) {
      // Single selector
      const sel = tokens[0];
      function walk(node) {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            if (matchesSingleSimpleSelector(child, sel)) {
              matchedSet.add(child);
            }
            walk(child);
          }
        }
      }
      walk(root);
    } else {
      // Multi-token descendant selector: e.g. ".klaro .cookie-notice"
      let currentMatches = [];
      // Initial level
      function walkFirst(node) {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            if (matchesSingleSimpleSelector(child, tokens[0])) {
              currentMatches.push(child);
            }
            walkFirst(child);
          }
        }
      }
      walkFirst(root);

      for (let t = 1; t < tokens.length; t++) {
        const tok = tokens[t];
        const nextMatches = [];
        for (const parent of currentMatches) {
          function walkDescendants(node) {
            for (const child of node.childNodes) {
              if (child.nodeType === 1) {
                if (matchesSingleSimpleSelector(child, tok)) {
                  nextMatches.push(child);
                }
                walkDescendants(child);
              }
            }
          }
          walkDescendants(parent);
        }
        currentMatches = nextMatches;
      }
      for (const m of currentMatches) {
        matchedSet.add(m);
      }
    }
  }

  return Array.from(matchedSet);
}

class MockDocument extends MockNode {
  constructor() {
    super(9, '#document');
    this.documentElement = new MockElement('html', this);
    this.appendChild(this.documentElement);
    this.head = new MockElement('head', this);
    this.body = new MockElement('body', this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.readyState = 'complete';
  }

  createElement(tag) {
    return new MockElement(tag, this);
  }

  createTextNode(txt) {
    return new MockTextNode(txt);
  }

  getElementById(id) {
    return this.querySelector(`#${id}`);
  }

  querySelector(sel) {
    return querySelectorAllMock(this, sel)[0] || null;
  }

  querySelectorAll(sel) {
    return querySelectorAllMock(this, sel);
  }

  addEventListener(ev, cb) {
    // No-op for immediate mock tests
  }

  removeEventListener(ev, cb) {}
}

function createDOMEnvironment({ url = 'https://example.com/', state = { enabled: true, cookieAutoReject: true } } = {}) {
  const doc = new MockDocument();
  const win = {
    location: {
      href: url,
      hostname: new URL(url).hostname,
      ancestorOrigins: []
    },
    document: doc,
    window: null,
    self: null,
    top: null,
    innerWidth: 1280,
    innerHeight: 800,
    sessionStorage: {
      _data: {},
      getItem(k) { return this._data[k] || null; },
      setItem(k, v) { this._data[k] = String(v); },
      removeItem(k) { delete this._data[k]; }
    },
    getComputedStyle(el) {
      return el ? (el.computedStyle || el.style) : new MockCSSStyleDeclaration();
    },
    requestAnimationFrame(cb) {
      cb();
    },
    setTimeout(cb) {
      return 1;
    },
    clearTimeout() {},
    addEventListener(ev, cb) {},
    removeEventListener() {},
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe() {}
      disconnect() {}
    },
    WeakSet: WeakSet,
    Set: Set,
    Map: Map,
    URL: URL,
    console: console,
    __nablaGetState: async () => state,
    __nablaReport: () => {},
    __nablaIsOptimisticallyDisabled: () => false
  };
  win.window = win;
  win.self = win;
  win.top = win;
  return { doc, win };
}

// --- Test Suite Execution ---

async function runDOMSafetyTests() {
  console.log('\n--- Running Functional DOM Safety & Behavior Tests (tests/dom-safety.test.js) ---\n');

  let passed = 0;
  let failed = 0;

  async function testCase(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ ${name}\n    -> ${err.stack || err.message}`);
    }
  }

  // 1. X.com Tailwind root wrapper safety & BottomBar cookie reject
  await testCase('1.1 X.com Tailwind root wrapper with clearance variable is never hidden or modified', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://x.com/home' });

    // Build X.com structure: root wrapper containing <main>
    const rootWrapper = doc.createElement('div');
    rootWrapper.className =
      'mx-auto flex min-h-(--x-page-height) w-full max-w-[1024px] flex-col overflow-x-clip pr-(--safe-area-right) pb-[max(0px,calc(var(--x-cookie-banner-clearance)-var(--safe-area-bottom)))] pl-(--safe-area-left)';
    rootWrapper.setRect(1024, 768);
    const mainEl = doc.createElement('main');
    mainEl.textContent = 'X feed content';
    rootWrapper.appendChild(mainEl);
    doc.body.appendChild(rootWrapper);

    // Run cosmetic script
    vm.runInNewContext(cosmeticCode, win);
    // Give async state promise a tick
    await new Promise(r => setImmediate(r));

    assert.strictEqual(rootWrapper.style.display, 'block', 'Root wrapper display should not be modified');
    assert.strictEqual(rootWrapper.collapsed, false);
  });

  await testCase('1.2 X.com BottomBar with "Refuse non-essential cookies" is detected and clicked', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://x.com/home' });

    const bottomBar = doc.createElement('div');
    bottomBar.setAttribute('data-testid', 'BottomBar');
    bottomBar.setRect(800, 80);
    const textNode = doc.createElement('span');
    textNode.textContent = 'We use cookies. You can customize your preferences or refuse non-essential cookies.';
    bottomBar.appendChild(textNode);

    const refuseBtn = doc.createElement('button');
    refuseBtn.textContent = 'Refuse non-essential cookies';
    refuseBtn.setRect(150, 36);
    bottomBar.appendChild(refuseBtn);

    doc.body.appendChild(bottomBar);

    vm.runInNewContext(cosmeticCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(refuseBtn.clicked, true, 'X.com refuse button should be clicked');
  });

  // 2. Non-cookie page buttons (Sugargoo / Gmail / Discord / calendar invites)
  await testCase('2.1 Non-cookie page buttons like <button aria-label="Decline"> are NEVER clicked', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://www.sugargoo.com/#/order' });

    // Page-level Decline button (e.g. order decline, calendar invite decline, friend request decline)
    const orderSection = doc.createElement('div');
    orderSection.className = 'order-actions';
    const declineBtn = doc.createElement('button');
    declineBtn.setAttribute('aria-label', 'Decline');
    declineBtn.textContent = 'Decline';
    declineBtn.setRect(100, 30);
    orderSection.appendChild(declineBtn);
    doc.body.appendChild(orderSection);

    vm.runInNewContext(cosmeticCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(declineBtn.clicked, false, 'Non-cookie Decline button must NEVER be clicked');
  });

  // 3. Accept-only cookie walls
  await testCase('3.1 Accept-only cookie walls (only "Accept all" / "Akkoord") are NEVER hidden via display: none', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://example-news.nl/article/1' });

    const wall = doc.createElement('div');
    wall.id = 'cookie-wall';
    wall.setAttribute('role', 'dialog');
    wall.setRect(600, 400);
    wall.style.position = 'fixed';
    wall.computedStyle.position = 'fixed';
    wall.textContent = 'U moet akkoord gaan met onze cookies om verder te lezen.';

    const acceptBtn = doc.createElement('button');
    acceptBtn.textContent = 'Alles accepteren';
    acceptBtn.setRect(120, 40);
    wall.appendChild(acceptBtn);
    doc.body.appendChild(wall);

    vm.runInNewContext(cosmeticCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(acceptBtn.clicked, false, 'Accept all button must not be clicked');
    assert.notStrictEqual(wall.style.display, 'none', 'Accept-only cookie wall must NOT be hidden via display: none');
  });

  // 4. Multi-language (EN/NL/DE/FR) + Usercentrics Shadow DOM + OneTrust + 2-step Funding Choices
  await testCase('4.1 Multi-language cookie reject buttons (NL, DE, FR) are clicked inside verified CMP dialogs', async () => {
    // Dutch test
    {
      const { doc, win } = createDOMEnvironment({ url: 'https://dutch-site.nl' });
      const dialog = doc.createElement('div');
      dialog.className = 'cookie-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.style.position = 'fixed';
      dialog.computedStyle.position = 'fixed';
      dialog.textContent = 'Wij gebruiken cookies en vergelijkbare technieken voor privacy en analytics.';
      dialog.setRect(500, 200);

      const rejectBtn = doc.createElement('button');
      rejectBtn.textContent = 'Alles weigeren';
      rejectBtn.setRect(120, 36);
      dialog.appendChild(rejectBtn);
      doc.body.appendChild(dialog);

      vm.runInNewContext(cosmeticCode, win);
      await new Promise(r => setImmediate(r));

      assert.strictEqual(rejectBtn.clicked, true, 'Dutch "Alles weigeren" button should be clicked');
    }

    // German test
    {
      const { doc, win } = createDOMEnvironment({ url: 'https://german-site.de' });
      const dialog = doc.createElement('div');
      dialog.className = 'consent-modal';
      dialog.setAttribute('role', 'dialog');
      dialog.style.position = 'fixed';
      dialog.computedStyle.position = 'fixed';
      dialog.textContent = 'Datenschutz-Einstellungen: Wir respektieren Ihre Privatsphäre.';
      dialog.setRect(500, 200);

      const rejectBtn = doc.createElement('button');
      rejectBtn.textContent = 'Alle ablehnen';
      rejectBtn.setRect(120, 36);
      dialog.appendChild(rejectBtn);
      doc.body.appendChild(dialog);

      vm.runInNewContext(cosmeticCode, win);
      await new Promise(r => setImmediate(r));

      assert.strictEqual(rejectBtn.clicked, true, 'German "Alle ablehnen" button should be clicked');
    }

    // French test
    {
      const { doc, win } = createDOMEnvironment({ url: 'https://french-site.fr' });
      const dialog = doc.createElement('div');
      dialog.className = 'cookie-bar';
      dialog.setAttribute('role', 'dialog');
      dialog.style.position = 'fixed';
      dialog.computedStyle.position = 'fixed';
      dialog.textContent = 'Gestion des cookies: Nous utilisons des traceurs et cookies pour mesurer l audience.';
      dialog.setRect(500, 200);

      const rejectBtn = doc.createElement('button');
      rejectBtn.textContent = 'Continuer sans accepter';
      rejectBtn.setRect(160, 36);
      dialog.appendChild(rejectBtn);
      doc.body.appendChild(dialog);

      vm.runInNewContext(cosmeticCode, win);
      await new Promise(r => setImmediate(r));

      assert.strictEqual(rejectBtn.clicked, true, 'French "Continuer sans accepter" button should be clicked');
    }
  });

  await testCase('4.2 Usercentrics Shadow DOM (#usercentrics-root) reject button is detected and clicked', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://eu-brand.de' });

    const ucRoot = doc.createElement('div');
    ucRoot.id = 'usercentrics-root';
    const shadow = ucRoot.attachShadow({ mode: 'open' });

    const ucDenyBtn = doc.createElement('button');
    ucDenyBtn.setAttribute('data-testid', 'uc-deny-all-button');
    ucDenyBtn.textContent = 'Deny All';
    ucDenyBtn.setRect(120, 36);
    shadow.appendChild(ucDenyBtn);

    doc.body.appendChild(ucRoot);

    vm.runInNewContext(cosmeticCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(ucDenyBtn.clicked, true, 'Usercentrics Shadow DOM deny button should be clicked');
  });

  await testCase('4.3 OneTrust (#onetrust-reject-all-handler) reject button is detected and clicked', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://onetrust-protected.com' });

    const otSdk = doc.createElement('div');
    otSdk.id = 'onetrust-consent-sdk';
    const otBtn = doc.createElement('button');
    otBtn.id = 'onetrust-reject-all-handler';
    otBtn.textContent = 'Reject All';
    otBtn.setRect(110, 35);
    otSdk.appendChild(otBtn);
    doc.body.appendChild(otSdk);

    vm.runInNewContext(cosmeticCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(otBtn.clicked, true, 'OneTrust reject all button should be clicked');
  });

  await testCase('4.4 Google Funding Choices 2-step reject flow clicks manage options then confirm choices', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://funding-choices-site.com' });

    const fcRoot = doc.createElement('div');
    fcRoot.className = 'fc-consent-root';
    fcRoot.setAttribute('role', 'dialog');
    fcRoot.style.position = 'fixed';
    fcRoot.computedStyle.position = 'fixed';
    fcRoot.textContent = 'This site uses cookies to personalize content and ads.';
    fcRoot.setRect(500, 300);

    const manageBtn = doc.createElement('button');
    manageBtn.className = 'fc-cta-manage-options';
    manageBtn.textContent = 'Manage options';
    manageBtn.setRect(140, 36);
    fcRoot.appendChild(manageBtn);
    doc.body.appendChild(fcRoot);

    vm.runInNewContext(cosmeticCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(manageBtn.clicked, true, 'Step 1: Funding Choices Manage options should be clicked');

    // Step 2: Now simulate confirm choices appearing
    const confirmBtn = doc.createElement('button');
    confirmBtn.className = 'fc-confirm-choices';
    confirmBtn.textContent = 'Confirm choices';
    confirmBtn.setRect(140, 36);
    fcRoot.appendChild(confirmBtn);

    // Call attemptCookieDismissal again
    // In real browser, MutationObserver calls it. Here we can trigger cosmetic evaluation:
    vm.runInNewContext(cosmeticCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(confirmBtn.clicked, true, 'Step 2: Funding Choices Confirm choices should be clicked');
  });

  await testCase('4.5 DPG PrivacyGate 2.0 Shadow DOM clicks #pg-reject-btn and NEVER clicks paid upsell button', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://www.nu.nl/' });

    const pgHost = doc.createElement('div');
    pgHost.id = 'pg-dom-shadow-host';
    const shadow = pgHost.attachShadow({ mode: 'open' });

    // Paid upsell decoy placed BEFORE genuine reject button
    const upsellBtn = doc.createElement('button');
    upsellBtn.className = 'pg-reject-btn';
    upsellBtn.textContent = 'Weigeren en advertentievrij abonnement afsluiten';
    upsellBtn.setRect(220, 40);
    shadow.appendChild(upsellBtn);

    const freeRejectBtn = doc.createElement('button');
    freeRejectBtn.id = 'pg-reject-btn';
    freeRejectBtn.textContent = 'Alles weigeren';
    freeRejectBtn.setRect(140, 40);
    shadow.appendChild(freeRejectBtn);

    doc.body.appendChild(pgHost);

    vm.runInNewContext(cosmeticCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(upsellBtn.clicked, false, 'Paid upsell button must NEVER be clicked');
    assert.strictEqual(freeRejectBtn.clicked, true, 'Genuine DPG Shadow DOM #pg-reject-btn should be clicked');
  });

  await testCase('4.6 Same-origin FastCMP about:blank iframe (#fast-cmp-iframe) clicks reject inside contentDocument', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://www.w3schools.com/' });

    const cmpIframe = doc.createElement('iframe');
    cmpIframe.id = 'fast-cmp-iframe';
    cmpIframe.setAttribute('src', 'about:blank');
    cmpIframe.setRect(600, 400);

    const innerDoc = new MockDocument();
    const refuseBtn = innerDoc.createElement('button');
    refuseBtn.className = 'fast-cmp-home-refuse';
    refuseBtn.textContent = 'Reject all';
    refuseBtn.setRect(120, 36);
    innerDoc.body.appendChild(refuseBtn);
    cmpIframe.contentDocument = innerDoc;

    doc.body.appendChild(cmpIframe);

    vm.runInNewContext(cosmeticCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(refuseBtn.clicked, true, 'FastCMP reject button inside same-origin iframe should be clicked');
  });

  await testCase('4.7 Sourcepoint .message-container is ignored on non-Sourcepoint chat apps but works in Sourcepoint subframe', async () => {
    // Non-Sourcepoint chat/webmail iframe must NEVER be touched
    {
      const { doc, win } = createDOMEnvironment({ url: 'https://app.slack.com/client' });
      win.top = {}; // simulate iframe

      const chatContainer = doc.createElement('div');
      chatContainer.className = 'message-container';
      chatContainer.setRect(600, 400);
      chatContainer.textContent = 'Message thread about cookie policy discussion.';

      const declineCallBtn = doc.createElement('button');
      declineCallBtn.textContent = 'Decline';
      declineCallBtn.setRect(100, 36);
      chatContainer.appendChild(declineCallBtn);
      doc.body.appendChild(chatContainer);

      vm.runInNewContext(cosmeticCode, win);
      await new Promise(r => setImmediate(r));

      assert.strictEqual(declineCallBtn.clicked, false, 'Non-Sourcepoint .message-container must NEVER be clicked');
    }

    // Verified Sourcepoint subframe IS handled
    {
      const { doc, win } = createDOMEnvironment({ url: 'https://cdn.privacy-mgmt.com/index.html?message_id=123' });
      win.top = {}; // simulate cross-origin CMP iframe

      const spContainer = doc.createElement('div');
      spContainer.className = 'message-container';
      spContainer.setRect(500, 320);
      spContainer.textContent = 'We value your privacy and use cookies to enhance your experience.';

      const spRejectBtn = doc.createElement('button');
      spRejectBtn.className = 'sp_choice_type_13';
      spRejectBtn.textContent = 'Reject all';
      spRejectBtn.setRect(130, 38);
      spContainer.appendChild(spRejectBtn);
      doc.body.appendChild(spContainer);

      vm.runInNewContext(cosmeticCode, win);
      await new Promise(r => setImmediate(r));

      assert.strictEqual(spRejectBtn.clicked, true, 'Sourcepoint subframe reject button should be clicked');
    }
  });

  // 5. Heuristic AI Protection of modals, forms, SPA roots, head/download containers vs genuine 300x250 ad iframes
  await testCase('5.1 Heuristic AI NEVER collapses dialogs, forms, SPA roots, or head/download containers', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://app-service.com/dashboard' });

    // Legitimate checkout/login form modal
    const dialogModal = doc.createElement('div');
    dialogModal.setAttribute('role', 'dialog');
    dialogModal.setAttribute('aria-modal', 'true');
    dialogModal.id = 'login-modal';
    dialogModal.setRect(400, 350);

    const loginForm = doc.createElement('form');
    loginForm.id = 'login-form';
    const emailInput = doc.createElement('input');
    emailInput.setAttribute('type', 'email');
    loginForm.appendChild(emailInput);
    dialogModal.appendChild(loginForm);
    doc.body.appendChild(dialogModal);

    // Non-ad containers: download-container and head-container
    const downloadContainer = doc.createElement('div');
    downloadContainer.id = 'download-container';
    downloadContainer.setRect(600, 100);
    doc.body.appendChild(downloadContainer);

    const headContainer = doc.createElement('div');
    headContainer.id = 'head-container';
    headContainer.setRect(1000, 80);
    doc.body.appendChild(headContainer);

    // SPA Mount point
    const reactRoot = doc.createElement('div');
    reactRoot.id = 'react-root';
    reactRoot.setRect(1280, 800);
    doc.body.appendChild(reactRoot);

    // Run heuristic AI script
    vm.runInNewContext(heuristicCode, win);
    await new Promise(r => setImmediate(r));

    assert.strictEqual(dialogModal.style.display, 'block', 'Dialog modal must not be hidden');
    assert.strictEqual(downloadContainer.style.display, 'block', 'download-container must not be hidden');
    assert.strictEqual(headContainer.style.display, 'block', 'head-container must not be hidden');
    assert.strictEqual(reactRoot.style.display, 'block', 'react-root must not be hidden');
  });

  await testCase('5.2 Heuristic AI collapses genuine 300x250 ad iframe', async () => {
    const { doc, win } = createDOMEnvironment({ url: 'https://news-portal.com/article' });

    // Genuine ad container wrapping an ad iframe with 300x250 IAB dimensions
    const adWrapper = doc.createElement('div');
    adWrapper.id = 'dfp-ad-top';
    adWrapper.className = 'ad-container';
    adWrapper.setRect(300, 250);

    const adIframe = doc.createElement('iframe');
    adIframe.setAttribute('src', 'https://securepubads.g.doubleclick.net/gampad/ads?id=123');
    adIframe.setRect(300, 250);
    adWrapper.appendChild(adIframe);
    doc.body.appendChild(adWrapper);

    vm.runInNewContext(heuristicCode, win);
    await new Promise(r => setImmediate(r));

    // The script applies display:none !important on collapsed ad units
    const isHidden = adWrapper.style.display === 'none' || adIframe.style.display === 'none';
    assert.strictEqual(isHidden, true, 'Genuine 300x250 ad iframe or wrapper should be collapsed');
  });

  console.log(`\nDOM Safety Test Result: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) {
    throw new Error(`${failed} DOM safety tests failed.`);
  }
}

if (require.main === module) {
  runDOMSafetyTests().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { runDOMSafetyTests };
