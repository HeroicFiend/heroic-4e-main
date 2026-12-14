/*
 * Browser floor (0.8.317 round 2; O-OPS Nov 2026 made it dismissible;
 * 0.8.351 O-OPS-B moved it to Safari 16.0). Until 0.8.350 the build
 * needed Safari 16.4: regex lookbehind in the rules grammar (no chunk
 * parses one on older Safari — gone now, scripts/check-no-lookbehind.mjs
 * keeps it gone) and media-query range syntax (the CSS target writes
 * max-width again). What is left:
 * 1. module scripts — without them the app never starts;
 * 2. container queries (Safari 16.0, iOS 16.0) — the table and sheet
 * layouts are built on them, so without them pages may not fit.
 * This classic script (ES5 on purpose, so the oldest browser still reads
 * it) feature-tests both — never the user agent — and says so once; the
 * person can dismiss it and it stays dismissed on that browser. Keep it
 * free of regex literals.
 *
 * Loaded from index.html as a blocking classic script in the head (not inline), so the site needs no inline
 * script and the notice still shows before the app starts.
 */
(function () {
  var parses = true, lays = true;
  if (!('noModule' in document.createElement('script'))) parses = false;
  try {
    if (window.CSS && window.CSS.supports && !window.CSS.supports('container-type', 'inline-size')) lays = false;
  } catch (e) { /* no CSS.supports to ask */ }
  if (parses && lays) return;
  // Only a browser that cannot PARSE the chunks is "unsupported" to main.ts (it mutes those parse and
  // chunk failures); one that only misses the layouts still reports everything.
  if (!parses) window.__h4eUnsupportedBrowser = true;
  var KEY = 'h4e-old-browser-dismissed';
  try { if (window.localStorage && window.localStorage.getItem(KEY) === '1') return; } catch (e) { /* storage off: show it */ }
  function show() {
    if (document.getElementById('h4e-old-browser')) return;
    var bar = document.createElement('div');
    bar.id = 'h4e-old-browser';
    bar.setAttribute('role', 'alert');
    bar.style.cssText = 'position:relative;z-index:2147483000;padding:14px 48px 14px 16px;background:#1e2228;color:#e8e8e8;border-bottom:2px solid #d4a850;font:15px/1.45 -apple-system,system-ui,sans-serif;text-align:center';
    bar.innerHTML = parses
      ? '<strong>This browser is out of date for Heroic 4e.</strong> '
        + 'The page layouts need Safari 16 or newer (on iPhone and iPad: iOS 16 or newer), or a current '
        + 'Chrome, Firefox or Edge; here the pages may not fit the screen.'
      : '<strong>This browser is too old for Heroic 4e.</strong> '
        + 'The site needs Safari 16 or newer (on iPhone and iPad: iOS 16 or newer), or a current '
        + 'Chrome, Firefox or Edge. Until then its pages stay blank here.';
    var close = document.createElement('button');
    close.setAttribute('type', 'button');
    close.setAttribute('aria-label', 'Dismiss this notice');
    close.style.cssText = 'position:absolute;top:8px;right:8px;width:32px;height:32px;border:0;border-radius:6px;background:transparent;color:#e8e8e8;font:20px/32px -apple-system,system-ui,sans-serif;cursor:pointer';
    close.innerHTML = '&times;';
    close.addEventListener('click', function () {
      try { window.localStorage.setItem(KEY, '1'); } catch (e) { /* this visit only */ }
      if (bar.parentNode) bar.parentNode.removeChild(bar);
    });
    bar.appendChild(close);
    document.body.insertBefore(bar, document.body.firstChild);
  }
  if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
})();
