/**
 * Crash-telemetry clustering, shared by scripts/triage-error-reports.mjs (the by-hand triage loop) and
 * scripts/alert-new-error-clusters.mjs (the daily Discord alert). One definition of "the same error", so the
 * alert and the triage printout always agree on what a cluster is.
 *
 * Inputs are plain report objects — the error_reports document data with `timestamp` already turned into a
 * Date (or null) — so this file needs no Firebase and the unit tests can feed it fixtures.
 */

/** URLs, email addresses and id-shaped runs (uids, document ids, hashed chunk names) out of a string — the
 *  cluster key uses it, and so does everything the alert posts ("No document to update: …/users/<uid>" went out
 *  with the uid). Emails go before ids, so a long local part is not half-replaced. */
export function scrub(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '<email>')
    .replace(/[A-Za-z0-9_-]{16,}/g, '<id>');
}

/** Normalize an error message into a cluster signature: strip ids/numbers/urls
 *  so "Cannot read 'x' of undefined at Foo:123" groups across occurrences. */
export function signature(message, source) {
  const norm = scrub(message)
    .replace(/\d+/g, '<n>')
    .slice(0, 160);
  const src = String(source ?? '').split(':')[0];
  return `${src} | ${norm}`;
}

/** Dev-session noise (the maintainer's own localhost/Vite HMR runs, lane probes on dev ports). */
export function isDevReport(d) {
  return /localhost|127\.0\.0\.1|@vite/.test(`${d?.url ?? ''} ${d?.stack ?? ''}`);
}

/**
 * Group reports into clusters by signature. Each cluster keeps its count, versions, route prefixes, one
 * sample, and its oldest and newest timestamps (the alert's "is it new" test reads `oldest`).
 */
export function clusterReports(reports, { includeDev = false } = {}) {
  const clusters = new Map();
  let devSkipped = 0;
  for (const d of reports) {
    if (!includeDev && isDevReport(d)) { devSkipped++; continue; }
    const sig = signature(d.message, d.source);
    const c = clusters.get(sig) ?? {
      count: 0, versions: new Set(), routes: new Set(),
      sample: { message: d.message, source: d.source, stack: d.stack, url: d.url, route: d.route ?? null, component: d.component ?? null },
      newest: null, oldest: null,
    };
    c.count++;
    if (d.appVersion) c.versions.add(d.appVersion);
    try { c.routes.add(new URL(d.url ?? '').pathname.split('/').slice(0, 3).join('/')); } catch { /* bad url */ }
    const ts = d.timestamp instanceof Date ? d.timestamp : null;
    if (ts && (!c.newest || ts > c.newest)) c.newest = ts;
    if (ts && (!c.oldest || ts < c.oldest)) c.oldest = ts;
    clusters.set(sig, c);
  }
  return { clusters, devSkipped };
}

/** Clusters seen for the FIRST time at or after `since` (nothing older inside the lookback), most reports first. */
export function newClustersSince(clusters, since) {
  return [...clusters.entries()]
    .filter(([, c]) => c.oldest && c.oldest >= since)
    .sort((a, b) => b[1].count - a[1].count);
}

const DISCORD_LIMIT = 1900; // Discord caps a message at 2000 characters; leave room for the footer.

/**
 * The Discord message for a set of new clusters. Short on purpose — what broke, how often, where, on which
 * version — and it points at the triage script for the rest.
 */
export function formatAlert(newOnes, { hours = 24, site = 'Heroic 4e', totalReports = null } = {}) {
  const reports = newOnes.reduce((s, [, c]) => s + c.count, 0);
  const head = `**${site} — ${newOnes.length} new error cluster${newOnes.length === 1 ? '' : 's'} in the last ${hours} h** `
    + `(${reports} report${reports === 1 ? '' : 's'}${totalReports != null ? ` of ${totalReports} in the window` : ''})`;
  const lines = [head];
  const footer = '`node scripts/triage-error-reports.mjs --days 1` for the stacks.';
  let shown = 0;
  for (const [, c] of newOnes) {
    // The route PATTERN when the report has one (/user/:username); older reports only carry the URL's first
    // path segments, which can hold ids — scrubbed like the message.
    const where = c.sample.route || scrub([...c.routes].filter(Boolean)[0] || '?');
    const versions = [...c.versions].sort();
    const v = versions.length ? ` · v${versions[versions.length - 1]}${versions.length > 1 ? ` (+${versions.length - 1})` : ''}` : '';
    const comp = c.sample.component ? ` · ${c.sample.component}` : '';
    const msg = scrub(c.sample.message).replace(/\s+/g, ' ').slice(0, 140);
    const line = `• ×${c.count} \`${msg}\` — ${String(c.sample.source ?? '').split(':')[0] || '?'} · ${where}${comp}${v}`;
    if (lines.join('\n').length + line.length + footer.length + 40 > DISCORD_LIMIT) break;
    lines.push(line);
    shown++;
  }
  if (shown < newOnes.length) lines.push(`…and ${newOnes.length - shown} more.`);
  lines.push(footer);
  return lines.join('\n');
}
