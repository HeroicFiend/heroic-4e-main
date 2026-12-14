/**
 * The admin Overview belongs to the site that runs it. Its request counts already come from the service and project
 * the server itself runs in (request-count-filter-1214.test.ts). Two things on the page were still one site's own:
 * the fixed cost lines (a database size and its price, written in the route) and the Google Analytics property the
 * page asked for when the browser had none saved. Both are settings now, and with neither set the page shows nothing
 * of anyone else's.
 *
 * Run: node --import tsx --test tests/unit/admin-usage-costs-1214.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { costEstimate, fixedCosts, REQUEST_PRICE } from '../../packages/server/src/util/usageCosts.js';
import { siteAnalyticsProperty } from '../../packages/client/src/site.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('fixed costs: none unless the site lists its own', () => {
  assert.deepEqual(fixedCosts({}), { lines: [], skipped: 0 });
  assert.deepEqual(fixedCosts({ USAGE_FIXED_COSTS: '' }), { lines: [], skipped: 0 });
  assert.deepEqual(fixedCosts({ USAGE_FIXED_COSTS: ' ; ;; ' }), { lines: [], skipped: 0 });
});

test('fixed costs: label=amount entries, in the order written', () => {
  assert.deepEqual(
    fixedCosts({ USAGE_FIXED_COSTS: 'Database (small)=9.40; Idle instance=12.00' }),
    { lines: [{ label: 'Database (small)', monthly: 9.4 }, { label: 'Idle instance', monthly: 12 }], skipped: 0 },
  );
  // Spaces around the parts do not matter, a trailing semicolon is no entry, and a whole amount needs no decimals.
  assert.deepEqual(
    fixedCosts({ USAGE_FIXED_COSTS: '  Database = 7 ;Backups=0.5;' }),
    { lines: [{ label: 'Database', monthly: 7 }, { label: 'Backups', monthly: 0.5 }], skipped: 0 },
  );
  // The amount is what follows the LAST equals sign, so a label may hold one.
  assert.deepEqual(
    fixedCosts({ USAGE_FIXED_COSTS: 'Database (tier=small)=9.40' }),
    { lines: [{ label: 'Database (tier=small)', monthly: 9.4 }], skipped: 0 },
  );
});

test('fixed costs: an entry of any other form is left out and counted', () => {
  const notEntries = ['Database', '=9.40', 'Database=', 'Database=nine', 'Database=-3', 'Database=1e3', 'Database=9.405',
    'Database=$9.40', 'Database=9,40', 'Database=12345678', `${'x'.repeat(61)}=1`, 'Database=Infinity', 'Database=0x10'];
  for (const entry of notEntries) {
    assert.deepEqual(fixedCosts({ USAGE_FIXED_COSTS: entry }), { lines: [], skipped: 1 }, entry);
  }
  // A readable entry beside an unreadable one still counts.
  assert.deepEqual(
    fixedCosts({ USAGE_FIXED_COSTS: 'Database=nine; Idle instance=12' }),
    { lines: [{ label: 'Idle instance', monthly: 12 }], skipped: 1 },
  );
  // The card takes twelve lines; the rest are counted as not read.
  const many = Array.from({ length: 15 }, (_, i) => `Line ${i + 1}=1`).join(';');
  const read15 = fixedCosts({ USAGE_FIXED_COSTS: many });
  assert.equal(read15.lines.length, 12);
  assert.equal(read15.skipped, 3);
  assert.equal(read15.lines[11].label, 'Line 12');
});

test('the estimate: the site\'s lines plus requests beyond the free allowance', () => {
  const two = fixedCosts({ USAGE_FIXED_COSTS: 'Database (small)=9.40; Idle instance=12.00' });
  // Inside the allowance: the fixed lines only.
  const quiet = costEstimate(1_500_000, two);
  assert.equal(quiet.marginalMonthly, 0);
  assert.equal(quiet.estimatedMonthly, 21.4);
  assert.deepEqual(quiet.fixed, two.lines);
  assert.equal(quiet.freeRequestsPerMonth, REQUEST_PRICE.freeRequestsPerMonth);
  assert.equal(quiet.perMillionRequests, REQUEST_PRICE.perMillionRequests);
  // Exactly at the allowance, still nothing; one million beyond it, one million's price.
  assert.equal(costEstimate(REQUEST_PRICE.freeRequestsPerMonth, two).marginalMonthly, 0);
  const busy = costEstimate(REQUEST_PRICE.freeRequestsPerMonth + 1_000_000, two);
  assert.equal(busy.marginalMonthly, REQUEST_PRICE.perMillionRequests);
  assert.equal(busy.estimatedMonthly, Number((21.4 + REQUEST_PRICE.perMillionRequests).toFixed(2)));
  assert.match(busy.note, /this site's own fixed lines \(USAGE_FIXED_COSTS\)/);
  assert.doesNotMatch(busy.note, /could not be read/);
});

test('the estimate with nothing set: requests only, and the note says which setting is missing', () => {
  const none = costEstimate(5_000_000, fixedCosts({}));
  assert.deepEqual(none.fixed, []);
  assert.equal(none.marginalMonthly, 1.2);
  assert.equal(none.estimatedMonthly, 1.2);
  assert.match(none.note, /no fixed monthly costs are set for this site \(USAGE_FIXED_COSTS\)/);
  assert.match(none.note, /billing console is authoritative/);
  // An unreadable entry is said, with the right number.
  assert.match(costEstimate(0, fixedCosts({ USAGE_FIXED_COSTS: 'Database=nine' })).note, /1 entry of USAGE_FIXED_COSTS could not be read/);
  assert.match(costEstimate(0, fixedCosts({ USAGE_FIXED_COSTS: 'a;b' })).note, /2 entries of USAGE_FIXED_COSTS could not be read/);
});

test('the usage route writes no cost of its own: it takes the lines from the setting', () => {
  const src = read('packages/server/src/routes/admin.ts');
  assert.match(src, /cost: costEstimate\(projectedMonthly, fixedCosts\(process\.env\)\)/);
  assert.doesNotMatch(src, /monthly:\s*[\d.]/, 'no fixed amount in the route');
  assert.doesNotMatch(src, /cloudSql|db-f1-micro|us-central1/i, 'no site\'s database size or region in the route');
  const util = read('packages/server/src/util/usageCosts.ts');
  assert.doesNotMatch(util.replace(/USAGE_FIXED_COSTS=[^\n]*/g, ''), /monthly:\s*[\d.]|db-f1-micro|us-central1/i,
    'the cost module holds the request price only (its one example line aside)');
});

test('the analytics property is the site\'s own setting, digits only, and unset means none', () => {
  delete process.env.VITE_SITE_GA_PROPERTY;
  assert.equal(siteAnalyticsProperty(), '');
  try {
    process.env.VITE_SITE_GA_PROPERTY = ' 123456789 ';
    assert.equal(siteAnalyticsProperty(), '123456789');
    for (const notAnId of ['G-ABC1234567', 'properties/123456789', '1234', '1234567890123456', '12345 6789', 'abc', '12345;x']) {
      process.env.VITE_SITE_GA_PROPERTY = notAnId;
      assert.equal(siteAnalyticsProperty(), '', notAnId);
    }
  } finally {
    delete process.env.VITE_SITE_GA_PROPERTY;
  }
});

test('the admin page names no analytics property of its own, and the property can be entered whenever there are no numbers', () => {
  const page = read('packages/client/src/pages/AdminBugReportsPage.vue');
  assert.match(page, /const gaPropertyId = ref\(localStorage\.getItem\('h4e-ga-property'\) \|\| siteAnalyticsProperty\(\)\);/);
  // No run of digits long enough to be a property id stands as a text value anywhere in the page.
  assert.deepEqual(page.match(/['"`]\d{5,15}['"`]/g) ?? [], []);
  // One block holds the input, and it is the fall-through of the visitor numbers (not shown only after a refusal).
  const block = page.match(/<div v-else class="ov-grant">[\s\S]*?<\/div>\s*<\/div>/);
  assert.ok(block, 'the entry block is the v-else of the visitor numbers');
  assert.match(block![0], /<input v-model="gaPropertyId"/);
  assert.match(block![0], /v-if="gaError"/);
  assert.equal(page.split('v-model="gaPropertyId"').length - 1, 1, 'one input for the property');
});
