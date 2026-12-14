#!/usr/bin/env node
/**
 * Serve the built client (packages/client/dist) with the response headers firebase.json gives every path —
 * the enforced Content-Security-Policy AND the strict Content-Security-Policy-Report-Only — open the main pages in
 * headless Chromium (never a visible window), and list every policy violation the browser raises.
 *
 *   npm run build:client && node scripts/check-csp-report-only.mjs [--port 5294] [--entry <uuid>]
 *
 * /api/** is forwarded to a compendium API (read-only GETs from the pages), the way Hosting forwards it: the deployed
 * site in the site settings (SITE_ORIGIN, scripts/lib/site-settings.mjs), else the local API (said in one line);
 * every other path without a file answers index.html, like Hosting's catch-all rewrite.
 *
 * Violations are read two ways: the page's securitypolicyviolation events (registered before any page script) and
 * the browser console, which also carries the ones raised in the service worker's own fetches.
 *
 * Exit 0 when no ENFORCED violation is seen. Report-only violations are listed (the goal is none) and counted in
 * the summary line; pass --strict to fail on those too.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compendiumApiBase } from './lib/site-settings.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'packages', 'client', 'dist');
const require = createRequire(join(ROOT, 'package.json'));
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const PORT = Number(opt('--port', '5294'));
const ENTRY = opt('--entry', '35581652-171c-4a2b-bbb6-403218c84978'); // a monster: its description is markup
const API = compendiumApiBase({ label: 'check-csp-report-only' });

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('packages/client/dist/index.html is missing: run npm run build:client first.');
  process.exit(2);
}

// Every header firebase.json sends on "**" — exactly as written there.
const firebase = JSON.parse(readFileSync(join(ROOT, 'firebase.json'), 'utf8'));
const siteHeaders = firebase.hosting.headers.find(h => h.source === '**').headers;
const policyHeaders = siteHeaders.filter(h => /^Content-Security-Policy/i.test(h.key)).map(h => h.key);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.txt': 'text/plain', '.gif': 'image/gif', '.mp3': 'audio/mpeg',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  for (const h of siteHeaders) res.setHeader(h.key, h.value);
  if (url.pathname.startsWith('/api/')) {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const upstream = await fetch(`${API}${url.pathname}${url.search}`, {
        method: req.method,
        headers: { 'content-type': req.headers['content-type'] ?? 'application/json', 'user-agent': 'heroic4e-csp-check' },
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
      });
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/json');
      res.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (err) {
      res.statusCode = 502; res.end(String(err));
    }
    return;
  }
  let file = normalize(join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) { res.statusCode = 403; res.end(); return; }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  res.setHeader('Content-Type', TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
  res.end(readFileSync(file));
});

const PAGES = [
  ['home', '/'],
  ['compendium entry (monster block)', `/entry/${ENTRY}`],
  ['compendium list + search', '/compendium/monster?q=aarakocra'],
  ['builder', '/builder'],
  ['table page (signed out)', '/campaign/csp-check/vtt'],
  ['proving grounds', '/proving-grounds'],
];

async function main() {
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: true, channel: 'chromium' });
  let enforced = 0, reportOnly = 0, inline = 0;
  try {
    // --block-sw: no service worker, to tell its own requests apart from the page's.
    const context = await browser.newContext(args.includes('--block-sw') ? { serviceWorkers: 'block' } : {});
    // Registered before any page script, so violations raised while index.html itself loads are caught too.
    await context.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__csp.push({
          disposition: e.disposition, directive: e.effectiveDirective, blocked: e.blockedURI,
          file: e.sourceFile, line: e.lineNumber, sample: e.sample,
        });
      });
    });
    const page = await context.newPage();
    const consoleCsp = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) consoleCsp.push(m.text().replace(/\?[^' ]*/, '?…').slice(0, 400)); });
    const res = await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });
    const sent = policyHeaders.map(k => `${k}: ${res.headers()[k.toLowerCase()] ? 'sent' : 'MISSING'}`);
    console.log(`Serving packages/client/dist on :${PORT} with ${sent.join(', ')}`);
    for (const [name, path] of PAGES) {
      consoleCsp.length = 0;
      await page.goto(`http://localhost:${PORT}${path}`, { waitUntil: 'load' });
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(2500);
      await page.mouse.wheel(0, 1500).catch(() => {});
      await page.waitForTimeout(800);
      const v = await page.evaluate(() => window.__csp.splice(0));
      const title = await page.title();
      // Violations raised outside this document (the service worker's own fetches) reach only the console.
      // ("Fetch API cannot load …" is the same blocked request said again: printed, not counted.)
      const counted = consoleCsp.filter(c => !/^Fetch API cannot load/.test(c));
      const cRo = counted.filter(c => /report-only/i.test(c));
      const cEn = counted.filter(c => !/report-only/i.test(c));
      const en = v.filter(x => x.disposition === 'enforce');
      const ro = v.filter(x => x.disposition === 'report');
      enforced += en.length + cEn.length; reportOnly += ro.length + cRo.length;
      inline += [...en, ...ro].filter(x => /^(inline|eval)$/.test(String(x.blocked))).length
        + consoleCsp.filter(c => /inline script|inline event handler|unsafe-eval/i.test(c)).length;
      const any = v.length + consoleCsp.length;
      console.log(`\n${any ? 'VIOL' : 'ok  '} ${name} — ${path} ("${title.slice(0, 60)}")`);
      console.log(`     enforced: ${en.length + cEn.length}, report-only: ${ro.length + cRo.length}`);
      for (const x of v) {
        console.log(`     - [${x.disposition}] ${x.directive} blocked ${String(x.blocked).split('?')[0].slice(0, 120)} at ${String(x.file).split('?')[0].slice(0, 120)}:${x.line}${x.sample ? ` sample=${JSON.stringify(x.sample)}` : ''}`);
      }
      for (const c of consoleCsp) console.log(`     - [console] ${c}`);
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\nSUMMARY enforced violations: ${enforced}, report-only violations: ${reportOnly}, of them inline/eval script: ${inline}`);
  const strict = args.includes('--strict');
  process.exit(enforced === 0 && (!strict || reportOnly === 0) ? 0 : 1);
}

main().catch((err) => { console.error(err); server.close(); process.exit(2); });
