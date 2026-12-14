import { defineConfig } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * The site driven: E2E_URL, else SITE_ORIGIN from the site settings. Read through the settings script in a child
 * process because Playwright compiles this file (and what it imports) to CommonJS. When nothing supplies it, the
 * child prints how to set it and the run stops.
 */
function siteUnderTest(): string {
  if (process.env.E2E_URL) return process.env.E2E_URL;
  return execFileSync(process.execPath,
    [join(__dirname, 'scripts', 'lib', 'site-settings.mjs'), 'SITE_ORIGIN', 'test:e2e:prod (it drives the deployed site)'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

/**
 * Post-deploy smoke tests against the LIVE site (or a preview channel).
 *
 *   npm run test:e2e:prod                       # against SITE_ORIGIN (scripts/lib/site-settings.mjs)
 *   E2E_URL=https://preview-url npm run test:e2e:prod
 * With neither E2E_URL nor SITE_ORIGIN it stops and says how to set them: it never picks a site itself.
 *
 * These drive the real deployed app — run after every hosting deploy.
 * Not part of push CI (they depend on the live site, not the commit).
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL: siteUnderTest(),
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
