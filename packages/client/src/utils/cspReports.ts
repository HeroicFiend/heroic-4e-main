/**
 * Content-Security-Policy violations, as crash reports.
 *
 * The site sends two policies: the one browsers enforce, and a stricter report-only one (the same policy without
 * inline scripts) that is being tried before it replaces it. The browser fires `securitypolicyviolation` for each
 * breach of either; main.ts turns the first few SCRIPT breaches of the strict policy on each page load into
 * error_reports rows through the same path as crashes, so a page that still needs an inline script shows up in
 * triage before the strict policy is enforced. Breaches of the other directives are not reported (cspViolationReport
 * says why).
 *
 * Reports name the directive and where the blocked thing came from — an origin and path, never a query string,
 * which can carry ids or tokens.
 */

/** The fields of a SecurityPolicyViolationEvent this needs (a plain object in tests). */
export interface CspViolationLike {
  blockedURI?: string;
  effectiveDirective?: string;
  violatedDirective?: string;
  disposition?: string;
  sourceFile?: string;
  lineNumber?: number;
  columnNumber?: number;
  sample?: string;
}

export interface CspReport {
  message: string;
  source: string;
  stack: string | null;
  key: string;
}

/** At most this many violation reports per page load. This is their only cap: they take none of the crash
 *  reporter's per-session slots, so a visitor whose browser extension trips the trial still reports real crashes. */
export const MAX_CSP_REPORTS_PER_PAGE = 3;

const EXTENSION_RE = /^(?:chrome|moz|safari-web|ms-browser)-extension:/i;

/** The directives that decide whether a script runs — the only part where the strict policy differs. */
const SCRIPT_DIRECTIVES: ReadonlySet<string> = new Set(['script-src', 'script-src-elem', 'script-src-attr']);

/** "https://host/path" for an address, the keyword for "inline"/"eval"/"data"/…, "" for nothing. */
export function describeBlocked(uri: string | undefined): string {
  const v = String(uri ?? '').trim();
  if (!v) return '';
  if (/^[a-z-]+$/i.test(v)) return v; // inline, eval, wasm-eval, data, blob, self
  try {
    const u = new URL(v);
    if (u.protocol === 'data:' || u.protocol === 'blob:') return u.protocol.slice(0, -1);
    return `${u.origin}${u.pathname}`.slice(0, 200);
  } catch {
    return v.split(/[?#]/)[0].slice(0, 200);
  }
}

/** The report for one violation, or null for one that is not reported: a browser extension's own scripts, a
 *  directive other than the script ones, or the enforced policy's copy of the same event. */
export function cspViolationReport(e: CspViolationLike): CspReport | null {
  const blocked = describeBlocked(e.blockedURI);
  const file = describeBlocked(e.sourceFile);
  if (EXTENSION_RE.test(String(e.blockedURI ?? '')) || EXTENSION_RE.test(String(e.sourceFile ?? ''))) return null;
  const directive = String(e.effectiveDirective || e.violatedDirective || 'unknown').split(' ')[0].slice(0, 40);
  // Only the question the strict policy is here to answer is reported: would a SCRIPT be refused once inline
  // scripts are no longer allowed? The two policies agree on everything else, and what they both already refuse
  // (a picture from another site in a homebrew entry, an analytics request the site has never allowed) happens on
  // ordinary page loads — reporting it would file a row for every visit. The enforced policy's own breaches of a
  // script rule are breaches of the strict one too, so the report-only event alone says it once.
  if (!SCRIPT_DIRECTIVES.has(directive) || e.disposition !== 'report') return null;
  const mode = 'report-only';
  const where = file ? `${file}:${e.lineNumber ?? 0}:${e.columnNumber ?? 0}` : 'unknown';
  return {
    message: `CSP ${mode} ${directive} blocked ${blocked || 'unknown'}`.slice(0, 500),
    source: `csp:${where}`.slice(0, 200),
    // The browser's own excerpt (first 40 characters) of the inline code, when the policy asks for one.
    stack: e.sample ? String(e.sample).slice(0, 200) : null,
    key: `${mode}|${directive}|${blocked}|${where}`,
  };
}
