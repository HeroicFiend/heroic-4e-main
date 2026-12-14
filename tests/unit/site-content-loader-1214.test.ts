/**
 * The site content loader (packages/client/src/data/siteContent.ts, 0.8.369): one fetch per key per page load, the
 * states a page can show (ready, missing, error with a retry, unreadable for an unknown format, a wrong shape or a
 * failed check), the composable, and the plain lines the pages show. A stand-in fetch serves made-up content.
 *
 * Run: node --import tsx --test tests/unit/site-content-loader-1214.test.ts
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { nextTick } from 'vue';
import {
  loadSiteContent, peekSiteContent, resetSiteContentCache, setSiteContentFetch, siteContentNotice, useSiteContent,
  type SiteContentReader,
} from '../../packages/client/src/data/siteContent.ts';
import { MONSTER_THEMES_READER } from '../../packages/client/src/data/monsterThemes.ts';
import { FUNCTIONAL_TEMPLATES_READER } from '../../packages/client/src/data/monsterFunctionalTemplates.ts';
import { CHARACTER_TEMPLATES_READER } from '../../packages/client/src/data/characterTemplates.ts';

type Answer = { status: number; body?: unknown } | 'network';
let answers: Record<string, Answer> = {};
let calls: string[] = [];
const warnings: string[] = [];
const realWarn = console.warn;

function stubFetch(url: string): Promise<Response> {
  calls.push(url);
  const key = url.split('/').pop()!;
  const a = answers[key] ?? { status: 404, body: { error: 'not installed' } };
  if (a === 'network') return Promise.reject(new TypeError('network down'));
  return Promise.resolve(new Response(JSON.stringify(a.body ?? {}), { status: a.status, headers: { 'content-type': 'application/json' } }));
}

beforeEach(() => {
  resetSiteContentCache();
  setSiteContentFetch({ fetchImpl: stubFetch as typeof fetch, retries: 0, backoffMs: 0 });
  answers = {};
  calls = [];
  warnings.length = 0;
  console.warn = (...args: unknown[]) => { warnings.push(args.join(' ')); };
});

const LIST: SiteContentReader<string[]> = {
  formats: [1],
  accept: (c): c is string[] => Array.isArray(c) && c.every(x => typeof x === 'string'),
  problems: c => ((c as string[]).includes('bad') ? ['one bad entry', 'two', 'three', 'four'] : []),
};

test('ready: the content, fetched once per key however many times it is asked for', async () => {
  answers['made-up'] = { status: 200, body: { key: 'made-up', format: 1, content: ['a', 'b'], updatedAt: 'x' } };
  const [a, b] = await Promise.all([loadSiteContent('made-up', LIST), loadSiteContent('made-up', LIST)]);
  const c = await loadSiteContent('made-up', LIST);
  assert.deepEqual(a, { state: 'ready', content: ['a', 'b'] });
  assert.equal(b, a);
  assert.equal(c, a);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/api\/site-content\/made-up$/);
  assert.deepEqual(peekSiteContent('made-up'), a);
  console.warn = realWarn;
});

test('missing: a 404 says not installed, and is not asked again', async () => {
  assert.deepEqual(await loadSiteContent('absent', LIST), { state: 'missing', content: null });
  await loadSiteContent('absent', LIST);
  assert.equal(calls.length, 1);
  console.warn = realWarn;
});

test('error: a network failure or a server error; a later use tries again', async () => {
  answers['flaky'] = 'network';
  assert.deepEqual(await loadSiteContent('flaky', LIST), { state: 'error', content: null });
  assert.deepEqual(peekSiteContent('flaky'), { state: 'error', content: null }, 'a page mounted now shows the error at once');
  answers['flaky'] = { status: 500, body: { error: 'boom' } };
  assert.equal((await loadSiteContent('flaky', LIST)).state, 'error');
  answers['flaky'] = { status: 200, body: { format: 1, content: ['ok'] } };
  assert.deepEqual(await loadSiteContent('flaky', LIST), { state: 'ready', content: ['ok'] });
  assert.equal(calls.length, 3);
  console.warn = realWarn;
});

test('unreadable: an unknown format, the wrong shape, or a failed check — warned without the content', async () => {
  answers['future'] = { status: 200, body: { format: 2, content: ['a'] } };
  answers['no-format'] = { status: 200, body: { content: ['a'] } };
  answers['wrong-shape'] = { status: 200, body: { format: 1, content: { not: 'a list' } } };
  answers['failed-check'] = { status: 200, body: { format: 1, content: ['marker-zq', 'bad'] } };
  for (const key of ['future', 'no-format', 'wrong-shape', 'failed-check']) {
    assert.deepEqual(await loadSiteContent(key, LIST), { state: 'unreadable', content: null }, key);
  }
  assert.ok(warnings.some(w => /format 2/.test(w)));
  const checkWarning = warnings.find(w => /failed-check/.test(w))!;
  assert.match(checkWarning, /4 problem\(s\), first: one bad entry \| two \| three$/, 'only the first three problems');
  assert.ok(!warnings.some(w => /marker-zq/.test(w)), 'the content itself is never logged');
  console.warn = realWarn;
});

test('a body that is not JSON is an error, not a throw', async () => {
  setSiteContentFetch({ fetchImpl: (async () => new Response('<html>', { status: 200 })) as typeof fetch, retries: 0 });
  assert.deepEqual(await loadSiteContent('html', LIST), { state: 'error', content: null });
  console.warn = realWarn;
});

test('the composable: loading first, then the result; a second use starts ready with no flash', async () => {
  answers['comp'] = { status: 200, body: { format: 1, content: ['x'] } };
  const first = useSiteContent('comp', LIST);
  assert.equal(first.state.value, 'loading');
  assert.equal(first.data.value, null);
  await loadSiteContent('comp', LIST);
  await nextTick();
  assert.equal(first.state.value, 'ready');
  assert.deepEqual(first.data.value, ['x']);
  const second = useSiteContent('comp', LIST);
  assert.equal(second.state.value, 'ready', 'already loaded: no loading state');
  assert.equal(calls.length, 1);

  const gone = useSiteContent('gone', LIST);
  await loadSiteContent('gone', LIST);
  await nextTick();
  assert.equal(gone.state.value, 'missing');
  console.warn = realWarn;
});

test('the three readers take format 1 only and check their content', () => {
  for (const r of [MONSTER_THEMES_READER, FUNCTIONAL_TEMPLATES_READER, CHARACTER_TEMPLATES_READER]) {
    assert.deepEqual(r.formats, [1]);
    assert.equal(r.accept(null), false);
    assert.equal(r.accept('text'), false);
  }
  assert.equal(MONSTER_THEMES_READER.accept([{ id: 'a', name: 'A', options: [] }]), true);
  const theme = (over: Record<string, unknown>, option: Record<string, unknown> = {}) => [{
    id: 'a', name: 'A', source: 'A made-up book', summary: 'One line.', lore: 'A paragraph.',
    options: [{ id: 'o', name: 'O', kind: 'attack', guidance: 'For anyone.', text: 'plain', ops: [], ...option }],
    ...over,
  }];
  assert.deepEqual(MONSTER_THEMES_READER.problems!(theme({})), []);
  assert.deepEqual(MONSTER_THEMES_READER.problems!(theme({}, { text: '{{ x }}' })), ['theme a option o.text: unknown name "x"']);
  // The pages print and search these fields, so a theme or option without one is refused, not shown half-blank.
  assert.deepEqual(MONSTER_THEMES_READER.problems!(theme({ summary: undefined })), ['theme a: needs summary as text']);
  assert.deepEqual(MONSTER_THEMES_READER.problems!(theme({ bestFor: 7 })), ['theme a.bestFor: not text']);
  assert.deepEqual(MONSTER_THEMES_READER.problems!(theme({}, { guidance: undefined, leader: 'yes' })),
    ['theme a option o: needs guidance as text', 'theme a option o.leader: not true or false']);
  const template = (over: Record<string, unknown>) => [{
    id: 't', name: 'T', summary: 'One line.', roleLine: 'Elite Soldier', prerequisite: 'None', defenses: { ac: 2 }, hpPerLevel: 8, ops: [], ...over,
  }];
  assert.deepEqual(FUNCTIONAL_TEMPLATES_READER.problems!(template({})), []);
  assert.deepEqual(FUNCTIONAL_TEMPLATES_READER.problems!(template({ roleLine: undefined, group: 3, noElite: 1 })),
    ['template t: needs roleLine as text', 'template t.group: not text', 'template t.noElite: not true or false']);
  assert.equal(FUNCTIONAL_TEMPLATES_READER.accept([{ id: 'a', name: 'A', defenses: {}, ops: [] }]), true);
  assert.equal(CHARACTER_TEMPLATES_READER.accept({ meta: { name: 'G' }, traits: [], powers: [], causesOfDeath: [] }), true);
  assert.equal(CHARACTER_TEMPLATES_READER.accept({ meta: { name: 'G' }, traits: [] }), false);
});

test('the plain lines each state shows', () => {
  assert.equal(siteContentNotice('ready', 'Monster themes'), '');
  assert.equal(siteContentNotice('loading', 'Monster themes'), 'Loading monster themes…');
  assert.equal(siteContentNotice('missing', 'Monster themes'), 'Monster themes are not installed on this site.');
  assert.equal(siteContentNotice('error', 'Monster themes'), 'Monster themes could not be loaded. Reload the page to try again.');
  assert.equal(siteContentNotice('unreadable', 'Monster themes'), 'Monster themes on this site are in a form this version of the app cannot read.');
  assert.equal(siteContentNotice('missing', "The ghost template's text", false), "The ghost template's text is not installed on this site.");
});
