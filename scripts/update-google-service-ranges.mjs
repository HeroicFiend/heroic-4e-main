#!/usr/bin/env node
/**
 * Writes packages/server/src/util/googleServiceRanges.ts: the address ranges of Google's own services.
 *
 * Google publishes every range it announces (goog.json) and the ranges it hands to Google Cloud customers
 * (cloud.json). This script keeps each published range that has no customer range inside it. A range that is partly
 * handed to customers is left out whole: what is left of it today may be a customer's tomorrow.
 *
 * The API server reads the list to decide which forwarded addresses it may believe (util/clientAddress.ts). A request
 * that came through Firebase Hosting reaches Cloud Run from one of these addresses; a request from a rented cloud
 * machine does not. That is why the customer ranges must stay out.
 *
 *   node scripts/update-google-service-ranges.mjs            fetch both lists and rewrite the file
 *   node scripts/update-google-service-ranges.mjs --check    exit 1 when the file would change
 *   node scripts/update-google-service-ranges.mjs --from <goog.json> <cloud.json>   use saved copies
 *
 * Run it when Google's lists have moved (a few times a year is plenty). util/clientAddress.ts says what a stale list
 * costs: nothing breaks; some people who come through the site share a request allowance.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'packages', 'server', 'src', 'util', 'googleServiceRanges.ts');
const GOOG = 'https://www.gstatic.com/ipranges/goog.json';
const CLOUD = 'https://www.gstatic.com/ipranges/cloud.json';

async function load(url, file) {
  if (file) return JSON.parse(readFileSync(file, 'utf8'));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/** An IPv4 or IPv6 address as a number, with the width of its family in bits. */
function parseAddress(text) {
  if (text.includes(':')) {
    const compressed = text.includes('::');
    const [head, tail = ''] = compressed ? text.split('::') : [text];
    const h = head ? head.split(':') : [];
    const t = tail ? tail.split(':') : [];
    const groups = compressed ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
    if (groups.length !== 8) throw new Error(`not an IPv6 address: ${text}`);
    return { bits: 128, value: groups.reduce((n, g) => (n << 16n) | BigInt(parseInt(g || '0', 16)), 0n) };
  }
  const parts = text.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) throw new Error(`not an IPv4 address: ${text}`);
  return { bits: 32, value: parts.reduce((n, p) => (n << 8n) | BigInt(p), 0n) };
}

/** A CIDR block as an inclusive [start, end] range. */
function parseBlock(cidr) {
  const [addr, lenText] = cidr.split('/');
  const { bits, value } = parseAddress(addr);
  const len = Number(lenText);
  if (!Number.isInteger(len) || len < 0 || len > bits) throw new Error(`not a CIDR block: ${cidr}`);
  const size = 1n << BigInt(bits - len);
  const start = (value / size) * size;
  return { cidr, start, end: start + size - 1n };
}

/** The blocks of `all` that no block of `customers` overlaps, in the order Google lists them. */
export function blocksWithoutCustomers(all, customers) {
  const cut = customers.map(parseBlock);
  return all.filter((cidr) => {
    const block = parseBlock(cidr);
    return !cut.some((c) => c.start <= block.end && c.end >= block.start);
  });
}

function render(goog, cloud) {
  const pick = (doc, key) => doc.prefixes.filter((p) => p[key]).map((p) => p[key]);
  const v4 = blocksWithoutCustomers(pick(goog, 'ipv4Prefix'), pick(cloud, 'ipv4Prefix'));
  const v6 = blocksWithoutCustomers(pick(goog, 'ipv6Prefix'), pick(cloud, 'ipv6Prefix'));
  const lines = (list) => list.map((c) => `  '${c}',`).join('\n');
  const date = (doc) => String(doc.creationTime).slice(0, 10);
  return {
    v4: v4.length,
    v6: v6.length,
    text: `// Written by scripts/update-google-service-ranges.mjs. Do not edit by hand: run the script.
//
// The address ranges of Google's own services: each range in ${GOOG}
// that has no range of ${CLOUD} (Google Cloud customers) inside it.
// Lists dated ${date(goog)} (all ranges) and ${date(cloud)} (customers' ranges).
// util/clientAddress.ts says what the server uses them for.

export const GOOGLE_SERVICE_RANGES_DATE = '${date(goog)}';

export const GOOGLE_SERVICE_RANGES: readonly string[] = [
${lines(v4)}
${lines(v6)}
];
`,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const fromAt = args.indexOf('--from');
  const goog = await load(GOOG, fromAt >= 0 ? args[fromAt + 1] : null);
  const cloud = await load(CLOUD, fromAt >= 0 ? args[fromAt + 2] : null);
  const { text, v4, v6 } = render(goog, cloud);
  const before = existsSync(OUT) ? readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
  if (before === text) {
    console.log(`[google-service-ranges] current: ${v4} IPv4 and ${v6} IPv6 ranges`);
  } else if (check) {
    console.log('[google-service-ranges] the file would change; run the script without --check');
    process.exit(1);
  } else {
    writeFileSync(OUT, text);
    console.log(`[google-service-ranges] wrote ${v4} IPv4 and ${v6} IPv6 ranges to ${OUT.slice(ROOT.length + 1)}`);
  }
}
