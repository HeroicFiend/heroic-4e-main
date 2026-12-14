import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// `@site-art/<name>` → src/data/site-art/<name>.ts when that file exists on
// disk, otherwise the tracked stub src/data/site-art-stub/<name>.ts. site-art/
// names the licensed DnDungeon art and is left out of the public copy of the
// source, so a public checkout builds against the empty stubs (the map editor
// then shows "No art pack is installed" and draws plain shapes). Mirrored for
// type-checking by `paths` in tsconfig.app.json and, for tsx (the unit tests),
// in the root tsconfig.json — keep the three in step.
const SITE_ART_PREFIX = '@site-art/'
const SITE_ART_DIR = fileURLToPath(new URL('./src/data/site-art/', import.meta.url))
const SITE_ART_STUB_DIR = fileURLToPath(new URL('./src/data/site-art-stub/', import.meta.url))
function resolveSiteArt(source: string): string | null {
  if (!source.startsWith(SITE_ART_PREFIX)) return null
  const name = source.slice(SITE_ART_PREFIX.length).replace(/\.(js|ts)$/, '')
  const real = `${SITE_ART_DIR}${name}.ts`
  return existsSync(real) ? real : `${SITE_ART_STUB_DIR}${name}.ts`
}
function siteArt(): Plugin {
  return {
    name: 'heroic4e-site-art',
    enforce: 'pre',
    resolveId: (source) => resolveSiteArt(source),
  }
}

// The site's identity (src/site.ts) in the files a browser or a crawler reads before any script runs: index.html's
// title, link-preview tags and structured data, robots.txt's sitemap line and the installed app's name in
// public/manifest.webmanifest. They carry %VITE_SITE_NAME% and %VITE_SITE_ORIGIN% placeholders, filled from the
// build's environment (served filled in dev, rewritten in dist after a build). With no VITE_SITE_ORIGIN, every line
// that needs an absolute address (og:url, the structured data, the sitemap line) is left out instead of pointing at
// some other site. VITE_SITE_NAME defaults to the software's own name.
const SITE_FILES: Record<string, 'text' | 'json'> = { 'robots.txt': 'text', 'manifest.webmanifest': 'json' }
const ORIGIN_TOKEN = '%VITE_SITE_ORIGIN%'
const NAME_TOKEN = '%VITE_SITE_NAME%'
function siteIdentity(): Plugin {
  let env: Record<string, unknown> = {}
  let command: 'build' | 'serve' = 'serve'
  let outDir = ''
  let publicDir = ''
  const settings = () => {
    const raw = String(env.VITE_SITE_ORIGIN ?? '').trim()
    let origin = ''
    if (raw) {
      let url: URL | null = null
      try { url = new URL(raw) } catch { /* reported just below */ }
      // A wrong address would be written into every page's link-preview tags: stop the build instead.
      if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
        throw new Error('VITE_SITE_ORIGIN is not an http(s) address such as https://tabletop.example')
      }
      origin = url.origin
    }
    return { origin, name: String(env.VITE_SITE_NAME ?? '').trim() || 'Heroic 4e' }
  }
  const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const json = (s: string) => JSON.stringify(s).slice(1, -1).replace(/</g, '\\u003c')
  const put = (text: string, esc: (s: string) => string) => {
    const { origin, name } = settings()
    return text.split(NAME_TOKEN).join(esc(name)).split(ORIGIN_TOKEN).join(esc(origin))
  }
  const fill = (text: string, kind: 'html' | 'text' | 'json') => {
    let out = text
    if (!settings().origin) out = out.split('\n').filter(line => !line.includes(ORIGIN_TOKEN)).join('\n')
    if (kind === 'html') {
      out = out.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/g,
        (_m, open: string, body: string, close: string) => `${open}${put(body, json)}${close}`)
      return put(out, html)
    }
    return put(out, kind === 'json' ? json : (s) => s)
  }
  return {
    name: 'heroic4e-site-identity',
    configResolved(config) {
      env = config.env
      command = config.command
      outDir = resolve(config.root, config.build.outDir)
      publicDir = config.publicDir
    },
    // 'pre' runs before Vite's own %ENV% replacement, which would leave an unset placeholder in the page.
    transformIndexHtml: { order: 'pre', handler: (page) => fill(page, 'html') },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = (req.url ?? '').split('?')[0].replace(/^\//, '')
        const kind = SITE_FILES[file]
        if (!kind || !publicDir) return next()
        res.setHeader('Content-Type', kind === 'json' ? 'application/manifest+json' : 'text/plain; charset=utf-8')
        res.end(fill(readFileSync(join(publicDir, file), 'utf8'), kind))
      })
    },
    closeBundle() {
      if (command !== 'build') return
      for (const [file, kind] of Object.entries(SITE_FILES)) {
        const path = join(outDir, file)
        if (existsSync(path)) writeFileSync(path, fill(readFileSync(path, 'utf8'), kind))
      }
    },
  }
}

// Build timestamp in Eastern Time, formatted as "Apr 10, 2026 6:42 PM ET".
// (Touching this file on main triggers the Discord update-log announce.)
function buildTimestampET(): string {
  // The time of the build. With SOURCE_DATE_EPOCH set (seconds since 1970, the reproducible-builds convention) it is
  // that time instead, so two builds of one commit can be compared file by file.
  const epoch = Number(process.env.SOURCE_DATE_EPOCH);
  const now = Number.isFinite(epoch) && epoch > 0 ? new Date(epoch * 1000) : new Date();
  return now.toLocaleString('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }) + ' ET';
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    // Version bumps here trigger the #update-log announce workflow.
    __APP_VERSION__: JSON.stringify('0.8.371'),
    __BUILD_TIMESTAMP__: JSON.stringify(buildTimestampET()),
  },
  plugins: [siteArt(), siteIdentity(), vue()],
  build: {
    // 0.8.348 (O-OPS): Vite's CSS minifier writes every breakpoint in media-query RANGE syntax ("(width<=767px)"),
    // which Safari before 16.4 and Chrome before 104 drop — about 500 rules, so the phone and tablet layouts never
    // applied there. Pinning the CSS target keeps the classic "(max-width: 767px)" form; the JS target is unchanged.
    // 0.8.351 (O-OPS-B, decision 18): safari15, not safari16, so the CSS is written for the oldest Safari the
    // lookbehind-free chunks now reach (16.0–16.3 and the 15.x the target implies).
    cssTarget: ['chrome103', 'firefox102', 'safari15', 'edge103'],
  },
  server: {
    host: true,  // Expose on local network (0.0.0.0)
    port: 5173,
    proxy: {
      '/api': {
        // DEV_API_TARGET=<the live site's address> to run the dev client against
        // the prod API (the local DB lacks the curation patches).
        target: process.env.DEV_API_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
        // The API refuses a state-changing request whose Origin is not the
        // site's own host (server util/crossOrigin.ts) and lets through a
        // request that carries no Origin — the server-to-server case. Requests
        // through this proxy would arrive with `http://localhost:<port>`,
        // which a production API (DEV_API_TARGET) answers with 403. Drop
        // Origin and Referer on the way out.
        //
        // Dev server only: `server.proxy` has no part in the built client.
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.removeHeader('origin');
            proxyReq.removeHeader('referer');
          });
        },
      },
    },
  },
})
