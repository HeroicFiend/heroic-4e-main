/**
 * Whose address is this request from?
 *
 * The request limits count per address (`request.ip`), so the answer must not be something the caller can make up.
 * A caller can put anything in `X-Forwarded-For`. Each proxy on the way appends the address it saw, so the header
 * reads left to right from "what the caller claims" to "what the last proxy saw", and only the entries added by
 * proxies we know can be believed.
 *
 * How requests reach this server on Cloud Run, as measured on the live service (2026-12-14):
 *
 *   - Straight to the service's own address: Google's front end appends the address it saw, so the header is
 *     `[whatever the caller sent..., the caller's real address]`.
 *   - Through the site (Firebase Hosting rewrites `/api/**` here, and that is how the web app calls the API): Hosting
 *     replaces whatever the caller sent, and the request arrives from one of Google's own service addresses, so the
 *     header is `[the visitor's real address, a Google service address]`.
 *
 * So the rule, walking the header from the right: skip addresses of proxies we trust, and the first address that is
 * not one is the caller. The connection itself is always trusted: on Cloud Run only Google's front end can open it,
 * and a copy hosted elsewhere sits behind its own reverse proxy (if yours does not, set TRUST_PROXY=off).
 *
 * Before this, the server believed the left end outright (`trustProxy: true`). On the service's own address a
 * made-up `X-Forwarded-For` therefore bought a fresh allowance for every request, and could spend someone else's.
 *
 * What is left: a request sent from one of Google's own services (a script running on a Google product that lets
 * its author set headers) looks like a request through the site and can still claim an address. Such services limit
 * their own users, and nothing but the request limits rests on this.
 *
 * When the list of ranges is stale (Google starts sending Hosting's requests from a range that is not on it), nothing
 * fails: visitors who arrive through that range are counted together, per Google address, until the list is
 * refreshed (scripts/update-google-service-ranges.mjs).
 */
import { BlockList, isIP } from 'node:net';
import { GOOGLE_SERVICE_RANGES } from './googleServiceRanges.js';

/** A set of address ranges. Text that is not an address is in no range. */
export interface AddressRanges {
  has(address: string): boolean;
  readonly size: number;
}

/**
 * Builds a set from CIDR text ("203.0.113.0/24", "2001:db8::/32") or single addresses. Entries that are not either
 * are reported through `onBadEntry` and left out, so one typing mistake in a setting cannot stop the server.
 */
export function addressRanges(entries: readonly string[], onBadEntry?: (entry: string) => void): AddressRanges {
  const list = new BlockList();
  let size = 0;
  for (const raw of entries) {
    const entry = raw.trim();
    if (!entry) continue;
    const slash = entry.indexOf('/');
    const address = slash === -1 ? entry : entry.slice(0, slash);
    const family = isIP(address);
    const width = family === 6 ? 128 : 32;
    const prefixText = slash === -1 ? String(width) : entry.slice(slash + 1);
    const prefix = /^\d{1,3}$/.test(prefixText) ? Number(prefixText) : NaN;
    if (!family || !(prefix >= 0 && prefix <= width)) {
      onBadEntry?.(entry);
      continue;
    }
    list.addSubnet(address, prefix, family === 6 ? 'ipv6' : 'ipv4');
    size += 1;
  }
  return {
    size,
    has(address: string): boolean {
      const family = isIP(address);
      if (family === 4) return list.check(address, 'ipv4');
      if (family === 6) return list.check(address, 'ipv6');
      return false;
    },
  };
}

/** The comma-separated TRUSTED_PROXY_RANGES setting as a list of entries. */
export function parseRangeSetting(value: string | undefined): string[] {
  return (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

export interface TrustProxyOptions {
  /** More proxies to believe, besides Google's own services: CIDR text or single addresses (TRUSTED_PROXY_RANGES). */
  extraRanges?: readonly string[];
  /** Called once for each entry of `extraRanges` that is not an address or a range. */
  onBadEntry?: (entry: string) => void;
}

/**
 * The function Fastify asks "may I believe what this address forwarded?" (its `trustProxy` option). `hop` 0 is the
 * connection itself; hop 1 is the right end of `X-Forwarded-For`; and so on leftwards. Fastify stops at the first
 * address this refuses and takes that address as the caller's.
 */
export function createTrustProxy(options: TrustProxyOptions = {}): (address: string, hop: number) => boolean {
  const trusted = addressRanges([...GOOGLE_SERVICE_RANGES, ...(options.extraRanges ?? [])], options.onBadEntry);
  return (address, hop) => hop === 0 || trusted.has(address);
}

/**
 * Fastify's `trustProxy` value for this server. TRUST_PROXY=off is for a copy that faces the internet with no proxy
 * in front of it: then nothing forwarded is believed and the address is the connection's own.
 */
export function trustProxySetting(
  env: { TRUST_PROXY?: string; TRUSTED_PROXY_RANGES?: string },
  onBadEntry?: (entry: string) => void,
): false | ((address: string, hop: number) => boolean) {
  const mode = (env.TRUST_PROXY ?? '').trim().toLowerCase();
  if (mode === 'off' || mode === 'false' || mode === '0' || mode === 'no') return false;
  return createTrustProxy({ extraRanges: parseRangeSetting(env.TRUSTED_PROXY_RANGES), onBadEntry });
}
