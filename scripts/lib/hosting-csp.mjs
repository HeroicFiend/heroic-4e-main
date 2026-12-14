/**
 * Reads the Content-Security-Policy headers out of a firebase.json, and answers one question about them: may a
 * page of this site open a frame on a given host?
 *
 * Why it matters: signing in with Google opens a hidden frame on the Firebase auth domain. firebase.json lists the
 * hosts a frame may come from. A copy of the site that has its own Firebase project but still carries another
 * project's host in `frame-src` builds and deploys without any error, and then its sign-in does nothing.
 * scripts/check-site-config.mjs asks before a deploy.
 */

/** Every Content-Security-Policy header (enforced or report-only) of the hosting config: its key and directives. */
export function cspHeaders(firebaseConfig) {
  const out = [];
  for (const site of [].concat(firebaseConfig?.hosting ?? [])) {
    for (const rule of site?.headers ?? []) {
      for (const header of rule?.headers ?? []) {
        if (!/^content-security-policy(-report-only)?$/i.test(String(header?.key ?? ''))) continue;
        const directives = new Map();
        for (const part of String(header.value ?? '').split(';')) {
          const [name, ...sources] = part.trim().split(/\s+/);
          if (name) directives.set(name.toLowerCase(), sources);
        }
        out.push({ key: String(header.key), directives });
      }
    }
  }
  return out;
}

/** The sources that govern frames: `frame-src`, else `child-src`, else `default-src`; undefined when none is set. */
export function frameSources(directives) {
  return directives.get('frame-src') ?? directives.get('child-src') ?? directives.get('default-src');
}

/**
 * True when the sources let a page on `siteHost` open an https frame on `host`.
 * Understands a full https origin, a wildcard host (https://*.example.com), 'self', `https:` and `*`.
 */
export function allowsFrame(sources, host, siteHost = '') {
  const want = String(host ?? '').trim().toLowerCase();
  if (!want) return false;
  return (sources ?? []).some((source) => {
    const s = String(source).toLowerCase();
    if (s === '*' || s === 'https:') return true;
    if (s === "'self'") return want === String(siteHost ?? '').trim().toLowerCase();
    if (s === `https://${want}`) return true;
    const wildcard = /^https:\/\/\*\.(.+)$/.exec(s);
    return !!wildcard && want.endsWith(`.${wildcard[1]}`);
  });
}
