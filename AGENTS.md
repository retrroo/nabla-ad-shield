# Shield by Nablai — Engineering & Multi-Agent Team Constitution

This repository contains **Shield by Nablai**, a Manifest V3 Chromium ad blocker, stealth YouTube shield, and site-safe cookie consent auto-rejecter.

Every agent working in this repository (standalone, subagent, workflow agent, or `/teamwork` swarm worker) MUST follow these non-negotiable engineering invariants and role boundaries.

---

## 1. Team Roles, Ownership & Gemini 4 Hybrid Model Strategy

This repository uses a **Permanent Standby Swarm Team** (workers are **never retired/killed** after a sprint — they sleep on standby at zero token cost so they preserve context and stay ready to continuously improve Shield by Nablai).

**Model Policy (Strict Gemini 4 Hybrid — NO Gemini 3.8)**:
Use a hybrid mix of **Gemini 4 Carbon**, **Gemini 4 Hydrogen**, and **Gemini 4 Neon** across `low` / `medium` / `high` / `xhigh` tiers, escalating a standby worker via `swarm(action="model", ...)` whenever deeper reasoning is needed:

| Role | Roster Name | Default Model (Gemini 4 Hybrid) | Escalate Model When... | Owns |
| :--- | :--- | :--- | :--- | :--- |
| **Coordinator** | `coordinator` | `gemini-4-neon-xhigh` | Architecture, code reviews, merges, release packaging & model routing | `manifest.json`, `background.js`, final sign-off |
| **Research** | `rd-researcher` | `gemini-4-carbon-medium` | Deep YouTube Botguard/SSAI or obfuscated popunder reverse-engineering -> `gemini-4-neon-high` | Research reports, upstream filter & popunder intelligence |
| **R&D / Core Infra** | `dev-core` | `gemini-4-neon-high` | Extremely complex `MAIN`-world anti-adblock races -> `gemini-4-hydrogen-xhigh` | `scripts/youtube_main_world.js`, `scripts/youtube_shield.js`, `scripts/popup_shield_main.js`, `scripts/site_adapters.js`, `scripts/cosmetic.js`, `rules/*`, `tools/*` |
| **Test Harness / QA** | `qa-harness` | `gemini-4-hydrogen-medium` | Complex real-Chrome CDP / E2E extension test debugging -> `gemini-4-hydrogen-high` | `tests/*`, `tests/fixtures/*`, E2E & DOM regression suites |
| **Live Site QA** | `live-qa` | `gemini-4-carbon-low` | Live site breakage root-cause investigation -> `gemini-4-carbon-high` | Multi-site compatibility audits & real-world irritation hunting |
| **YouTube Video QA** | `yt-video-qa` | `gemini-4-carbon-high` | Multi-profile Chrome video-watching soak tests, SABR/ad-pod & screenshot verification | Real-Chrome YouTube video soak testing & visual ad-leak verification |

**Swarm Standby & Efficiency Rules**:
- Keep all 5 specialist agents as **permanent standby members** (do NOT `kill` them at sprint end; let them sleep in `waiting` state).
- Use `swarm(action="model", name="...", model="...")` to dynamically scale a standby worker up or down between Carbon/Hydrogen/Neon `low`/`medium`/`high`/`xhigh` based on task complexity.
- Avoid noisy `@all` broadcasts; @mention only the exact worker(s) needed.

---

## 2. Non-Negotiable Safety Invariants (Universal Site Compatibility)

1. **Zero Black/White Screens on SPAs (X.com, Next.js, Tailwind, React, Vue)**:
   - NEVER use broad substring selectors like `[class*="cookie-banner"]`, `[class*="consent-banner"]`, or `[class*="ad-banner"]` (Tailwind CSS variables like `pb-[...--x-cookie-banner-clearance...]` and classes like `download-banner`/`head-banner` will match and hide entire pages).
   - NEVER call `.remove()` on third-party SPA DOM nodes (causes React/Vue `NotFoundError: removeChild` crashes).
   - ALWAYS guard container operations against `html`, `body`, `main`, `nav`, `header`, `footer`, `article`, `form`, `dialog`, SPA mount roots (`#root`, `#app`, `#__next`, `#react-root`), and containers wrapping those landmarks.
2. **Site-Safe Cookie Consent Handling**:
   - NEVER hard-block CMP runtime JavaScript (`cdn.cookielaw.org`, `consent.cookiebot.com`, `didomi.io`, `usercentrics.eu`, etc.) in `rules/cookies_ruleset.json` — blocking CMP runtimes breaks site callbacks (`__tcfapi`, `OneTrust`, `Cookiebot`, `UC_UI`) and stalls checkouts, logins, and videos.
   - NEVER click generic `[aria-label*="decline"]` or `[aria-label*="reject"]` buttons globally outside strictly verified cookie dialogs.
   - NEVER hide Accept-only cookie walls or required popups with `display: none` — leave them interactive so the website remains 100% usable.
3. **YouTube Playback Integrity**:
   - Keep general cosmetic/heuristic/adapter scripts excluded from `youtube.com` (`exclude_matches` + `ancestorOrigins` guard).
   - Keep `excludedInitiatorDomains` for YouTube and Rule `9003` (`allow` for YouTube initiators) intact in `rules/ads_ruleset.json` so YouTube never triggers `ERR_BLOCKED_BY_CLIENT` grey screens.
   - NEVER force-mute `<video>` elements (`video.muted = true`), which persists into YouTube's `yt-player-volume` storage.
4. **Chrome Web Store Compliance (`Purple Potassium` Prevention)**:
   - Every permission in `manifest.json` MUST have active runtime `chrome.<api>` usage.
   - NEVER bundle `tools/`, `tests/`, `workflows/`, `.agents/`, `store_assets/`, or `package.json` into `nabla-ad-shield.zip`.
   - ALWAYS run `npm run preflight` (which runs `tools/compile-rules.js --check`, `tests/run-tests.js`, and `tools/package-release.js --check-only`) before any commit or release.

---

## 3. Standard Commands

```bash
npm run compile-rules   # Compile rules/sources.json -> rules/ads_ruleset.json & cookies_ruleset.json
npm test                # Run full automated multi-site regression test suite
npm run preflight       # Syntax + DNR schema + CWS permission audit + test suite
npm run package         # Run full preflight and build clean nabla-ad-shield.zip
```
