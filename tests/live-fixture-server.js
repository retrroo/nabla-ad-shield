#!/usr/bin/env node
/**
 * Shield by Nablai — Lightweight Local HTTP Fixture Server & Chrome Verifier
 *
 * Zero external npm dependencies (uses Node built-in http, fs, path, child_process).
 * Serves tests/fixtures/ on http://127.0.0.1:<port>
 *
 * Usage:
 *   node tests/live-fixture-server.js                # Self-check all fixtures via local HTTP + close
 *   node tests/live-fixture-server.js --serve        # Keep serving on 127.0.0.1:4173 (or --port=NNNN)
 *   node tests/live-fixture-server.js --chrome       # Also run headless Google Chrome --dump-dom verification
 */

'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const DEFAULT_CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

function createFixtureServer() {
  return http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/') {
      const files = fs.readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<!DOCTYPE html><html><head><title>Shield Fixtures</title></head><body><h1>Shield by Nablai Fixtures</h1><ul>` +
          files.map((f) => `<li><a href="/${f}">${f}</a></li>`).join('') +
          `</ul></body></html>`
      );
      return;
    }

    const safeName = path.basename(reqPath);
    const fullPath = path.join(FIXTURES_DIR, safeName);
    if (!fullPath.startsWith(FIXTURES_DIR) || !fs.existsSync(fullPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(fullPath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(fullPath).pipe(res);
  });
}

async function runCheck({ useChrome = false } = {}) {
  const server = createFixtureServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const fixtures = [
      'hostile-stream.html',
      'webshop-checkout.html',
      'news-and-spa.html',
      'youtube-homepage-ad.html'
    ];
    for (const file of fixtures) {
      const resp = await fetch(`${baseUrl}/${file}`);
      if (resp.status !== 200) {
        throw new Error(`Expected 200 for ${file}, got ${resp.status}`);
      }
      const html = await resp.text();
      if (!html.includes('<!DOCTYPE html>')) {
        throw new Error(`Invalid HTML response for ${file}`);
      }
      console.log(`[live-fixture-server] ✓ HTTP 200 ${baseUrl}/${file} (${html.length} bytes)`);

      if (useChrome) {
        if (!fs.existsSync(DEFAULT_CHROME_PATH)) {
          throw new Error(`Chrome not found at ${DEFAULT_CHROME_PATH}`);
        }
        const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'nabla-chrome-'));
        try {
          const dumpedDom = execFileSync(
            DEFAULT_CHROME_PATH,
            [
              '--headless=new',
              '--disable-gpu',
              '--no-sandbox',
              '--no-first-run',
              '--no-default-browser-check',
              `--user-data-dir=${tmpProfile}`,
              '--virtual-time-budget=2000',
              '--dump-dom',
              `${baseUrl}/${file}`
            ],
            { encoding: 'utf8', timeout: 30000 }
          );
          if (!dumpedDom.includes('<body')) {
            throw new Error(`Chrome --dump-dom failed for ${file}`);
          }
          console.log(`[live-fixture-server] ✓ Chrome headless --dump-dom OK for ${file}`);
        } finally {
          fs.rmSync(tmpProfile, { recursive: true, force: true });
        }
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function main() {
  const args = process.argv.slice(2);
  const serveMode = args.includes('--serve');
  const useChrome = args.includes('--chrome');
  const portArg = args.find((a) => a.startsWith('--port='));
  const port = portArg ? Number(portArg.split('=')[1]) : 4173;

  if (serveMode) {
    const server = createFixtureServer();
    server.listen(port, '127.0.0.1', () => {
      console.log(`[live-fixture-server] Serving ${FIXTURES_DIR} at http://127.0.0.1:${port}`);
    });
    return;
  }

  await runCheck({ useChrome });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[live-fixture-server] Error: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { createFixtureServer, runCheck };
