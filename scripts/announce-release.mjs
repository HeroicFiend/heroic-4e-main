#!/usr/bin/env node
/**
 * Post the newest changelog patch release to the Discord #update-log channel.
 *
 * Reads the top entry of `patches` in packages/client/src/data/changelog.ts
 * and sends it as an embed via the channel webhook.
 *
 * Env:  DISCORD_UPDATE_WEBHOOK  (required — the channel webhook URL)
 *       SITE_ORIGIN             (required — the site the embed links to; from the environment or the site settings,
 *                                scripts/lib/site-settings.mjs; without it the script stops, even with --dry-run)
 * Args: --version X.Y.Z   announce that specific version instead of the newest
 *       --dry-run         print the embed instead of posting
 *
 * Used by .github/workflows/announce.yml on version bumps; safe to run
 * manually after a deploy.
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireSiteOrigin } from './lib/site-settings.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CHANGELOG = resolve(__dirname, '../packages/client/src/data/changelog.ts');

const WEBHOOK = process.env.DISCORD_UPDATE_WEBHOOK;
const DRY = process.argv.includes('--dry-run');
const wantedIdx = process.argv.indexOf('--version');
const wanted = wantedIdx >= 0 ? process.argv[wantedIdx + 1] : null;
const SITE = requireSiteOrigin('announce-release (its post links to the site\'s changelog)');

const src = readFileSync(CHANGELOG, 'utf8');

// Parse patch release blocks: version, timestamp, summary, items[{kind,text}]
// Strings may be single- OR double-quoted — entries with apostrophes are
// written double-quoted in changelog.ts, and the single-quote-only parser
// silently skipped 0.8.169–171 (the count guard refused, correctly, but
// nobody saw the red workflow).
const STR = `(?:'(?:[^'\\\\]|\\\\.)*'|"(?:[^"\\\\]|\\\\.)*")`;
const blockRe = new RegExp(
  `\\{\\s*version:\\s*'([^']+)',\\s*timestamp:\\s*'([^']+)',(?:\\s*summary:\\s*(${STR}),)?\\s*items:\\s*\\[([\\s\\S]*?)\\],\\s*\\}`, 'g');
const itemRe = new RegExp(`\\{\\s*kind:\\s*'(\\w+)',\\s*text:\\s*(${STR})\\s*\\}`, 'g');

/** Strip the surrounding quotes and unescape whichever style was used. */
function unquote(lit) {
  if (!lit) return '';
  const q = lit[0];
  return lit.slice(1, -1).replace(q === "'" ? /\\'/g : /\\"/g, q).replace(/\\\\/g, '\\');
}

const releases = [];
let bm;
while ((bm = blockRe.exec(src)) !== null) {
  const items = [];
  let im;
  while ((im = itemRe.exec(bm[4])) !== null) {
    items.push({ kind: im[1], text: unquote(im[2]) });
  }
  // Track how many `kind:` markers the block ACTUALLY contains — malformed
  // entries (unescaped quotes) silently vanished from the embed (v0.8.100
  // announced 2 of 5 items). Checked below for the release being announced;
  // historical entries are display-only and don't gate.
  const expected = (bm[4].match(/kind:\s*'/g) ?? []).length;
  releases.push({ version: bm[1], timestamp: bm[2], summary: unquote(bm[3]), items, expected });
}

if (releases.length === 0) {
  console.error('[announce] no patch releases parsed from changelog.ts');
  process.exit(1);
}

const release = wanted ? releases.find(r => r.version === wanted) : releases[0];
if (!release) {
  console.error(`[announce] version ${wanted} not found in changelog`);
  process.exit(1);
}
if (release.items.length !== release.expected) {
  console.error(`[announce] v${release.version}: parsed ${release.items.length}/${release.expected} items — entry malformed, refusing partial announce`);
  process.exit(1);
}

const KIND_ICON = { add: '✦', fix: '🔧', change: '↻', data: '📖' };
const lines = release.items.map(i => `${KIND_ICON[i.kind] ?? '•'} ${i.text}`);

// Keep complete update text. Each webhook message carries one bounded embed.
const fullText = (release.summary ? `**${release.summary}**\n\n` : '') + lines.join('\n\n');
const descriptions = [];
let remaining = fullText;
while (remaining.length > 3600) {
  const paragraph = remaining.lastIndexOf('\n\n', 3600);
  const space = remaining.lastIndexOf(' ', 3600);
  const end = paragraph > 0 ? paragraph : space > 0 ? space : 3600;
  descriptions.push(remaining.slice(0, end));
  remaining = remaining.slice(end).trimStart();
}
if (remaining) descriptions.push(remaining);
const embeds = descriptions.map((description, i) => ({
  title: `Heroic 4e v${release.version}${descriptions.length > 1 ? ` (${i + 1}/${descriptions.length})` : ''}`,
  url: `${SITE}/changelog`,
  description,
  color: 0xc9a227,
  footer: { text: release.timestamp },
}));

if (DRY) {
  console.log(JSON.stringify(embeds, null, 2));
  process.exit(0);
}

if (!WEBHOOK) {
  console.error('[announce] DISCORD_UPDATE_WEBHOOK not set');
  process.exit(1);
}

for (const embed of embeds) {
const res = await fetch(WEBHOOK, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'Heroic 4e Updates', embeds: [embed] }),
});
if (!res.ok) {
  console.error(`[announce] webhook failed: ${res.status} ${await res.text()}`);
  process.exit(1);
}
}
console.log(`[announce] posted v${release.version} to #update-log`);
