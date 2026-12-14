/**
 * Rules primer (4e Discord feature-ideas, 0.8.317): an original
 * plain-language "New to 4e" page, linked from the glossary index.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');
const page = read('pages/RulesPrimerPage.vue');

test('the primer is routed and the glossary index links to it', () => {
  assert.match(read('router/index.ts'), /path: '\/rules-primer',\s*name: 'rules-primer'/);
  assert.match(read('pages/CompendiumPage.vue'), /v-if="category === 'glossary'" to="\/rules-primer"/);
});

test('it stays about 800-1200 words', () => {
  const template = page.slice(page.indexOf('<template>'), page.lastIndexOf('</template>'));
  const words = template.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)).length;
  assert.ok(words >= 800 && words <= 1200, `words = ${words}`);
});

test('every glossary link is an entry id, and it covers the topics asked for', () => {
  const ids = [...page.matchAll(/'([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'/g)].map(m => m[1]);
  assert.ok(ids.length >= 25, `ids = ${ids.length}`);
  for (const topic of ['Standard action', 'Move action', 'Minor action', 'At-will', 'Encounter', 'Daily', 'Fortitude', 'Reflex', 'Will',
    'bloodied', 'healing surges', 'second wind', 'action point', 'save ends', 'short rest', 'extended rest', 'skill check']) {
    assert.ok(page.includes(topic), topic);
  }
});
