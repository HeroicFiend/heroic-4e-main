/**
 * 0.8.365 (t408qZfh — the campaign half): the DM sets the campaign's allowed books and its allow/ban
 * entries (campaigns/{cid}/settings/sources); every linked character's builder reads them, merged with the
 * character's own exceptions (utils/campaignSourceRules.ts), and the sheet flags a taken entry the campaign bans.
 * The rules side is in scripts/check-vtt-rules.mjs (section 0.8.365).
 *
 * Run: node --import tsx --test tests/unit/campaign-source-rules-1206.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  normalizeCampaignSourceRules, mergeCampaignRules, effectiveExceptions, campaignVerdict, takenCampaignBans,
  emptyCampaignSourceRules,
} from '../../packages/client/src/utils/campaignSourceRules.ts';
import { setException, emptySourceExceptions, exceptionIdSets, entryExcluded, appendExceptionTokens } from '../../packages/client/src/utils/sourceExceptions.ts';

const read = (rel: string) => fs.readFileSync(new URL(`../../packages/${rel}`, import.meta.url), 'utf8');
const hellfire = { id: 'u44', internalId: 'ID_FMP_FEAT_44', name: 'Hellfire Blood', category: 'feat', sourceBook: "Player's Handbook" };
const darkPact = { id: 'u9001', internalId: 'ID_FMP_FEAT_9001', name: 'Dark Pact', category: 'feat', sourceBook: 'Dragon Magazine 380' };
const toughness = { id: 'u171', internalId: 'ID_FMP_FEAT_171', name: 'Toughness', category: 'feat', sourceBook: "Player's Handbook" };
const orb = { id: 'u7', internalId: 'ID_FMP_FEAT_7', name: 'Orb Mastery', category: 'feat', sourceBook: 'Dragon Magazine 381' };

test('a stored document is read safely; several campaigns unite and a ban anywhere beats an allow elsewhere', () => {
  assert.deepEqual(normalizeCampaignSourceRules(undefined), emptyCampaignSourceRules());
  const r = normalizeCampaignSourceRules({ excludedBooks: ['Dragon Magazine 380', 'Dragon Magazine 380', '', 7, 'a,b'], ban: [hellfire], allow: [darkPact, { junk: 1 }] });
  assert.deepEqual(r.excludedBooks, ['Dragon Magazine 380']);
  assert.deepEqual(r.ban.map(e => e.name), ['Hellfire Blood']);
  assert.deepEqual(r.allow.map(e => e.name), ['Dark Pact']);
  const m = mergeCampaignRules([r, { excludedBooks: ['Dragon Magazine 381'], allow: [hellfire], ban: [darkPact] }]);
  assert.deepEqual(m.excludedBooks.sort(), ['Dragon Magazine 380', 'Dragon Magazine 381']);
  assert.deepEqual(m.ban.map(e => e.name).sort(), ['Dark Pact', 'Hellfire Blood']);
  assert.deepEqual(m.allow, []);
});

test("merge: the campaign's ban holds, the character's own ban adds, its own allow cannot lift the DM's book", () => {
  const campaign = { excludedBooks: ['Dragon Magazine 381'], allow: [darkPact], ban: [hellfire] };
  let own = setException(emptySourceExceptions(), hellfire, 'allow');      // tries to lift the campaign's ban
  own = setException(own, toughness, 'ban');                               // their own ban
  own = setException(own, orb, 'allow');                                   // from the book the campaign switched off
  const eff = effectiveExceptions(own, campaign);
  assert.deepEqual(eff.ban.map(e => e.name).sort(), ['Hellfire Blood', 'Toughness']);
  assert.deepEqual(eff.allow.map(e => e.name), ['Dark Pact']);

  const books = new Set(['Dragon Magazine 380', ...campaign.excludedBooks]); // the reader had 380 off; the campaign 381
  const sets = exceptionIdSets(eff);
  assert.equal(entryExcluded(hellfire, books, sets), true, 'banned by the campaign: not offered');
  assert.equal(entryExcluded(toughness, books, sets), true, 'banned by the character: not offered');
  assert.equal(entryExcluded(darkPact, books, sets), false, 'allowed by the campaign though the reader has its book off');
  assert.equal(entryExcluded(orb, books, sets), true, "the character's allow does not lift the campaign's book");
  // the server reads the same thing from the tokens
  assert.equal(appendExceptionTokens('Dragon Magazine 380,Dragon Magazine 381', eff),
    'Dragon Magazine 380,Dragon Magazine 381,@allow:ID_FMP_FEAT_9001,@ban:ID_FMP_FEAT_44,@ban:ID_FMP_FEAT_171');

  // with no campaign rules the character's own exceptions are untouched
  assert.equal(effectiveExceptions(own, null), own);
  // the character's own allow still lifts a book only the READER switched off
  const own2 = setException(emptySourceExceptions(), darkPact, 'allow');
  assert.deepEqual(effectiveExceptions(own2, { excludedBooks: ['Dragon Magazine 381'], allow: [], ban: [] }).allow.map(e => e.name), ['Dark Pact']);
});

test('the verdict for the notes, and the sheet flag for a taken entry the campaign bans', () => {
  const campaign = { excludedBooks: ['Dragon Magazine 381'], allow: [darkPact], ban: [hellfire] };
  assert.equal(campaignVerdict(campaign, { internalId: 'ID_FMP_FEAT_44' }), 'ban');
  assert.equal(campaignVerdict(campaign, { id: 'u9001' }), 'allow');
  assert.equal(campaignVerdict(campaign, orb), 'book-off');
  assert.equal(campaignVerdict(campaign, toughness), null);
  assert.equal(campaignVerdict(null, hellfire), null);
  assert.deepEqual(takenCampaignBans(campaign, [
    { internalId: 'ID_FMP_FEAT_44', name: 'Hellfire Blood', category: 'feat' },
    { id: 'u44', name: 'Hellfire Blood', category: 'feat' },
    { internalId: 'ID_FMP_FEAT_171', name: 'Toughness', category: 'feat' },
  ]), [{ name: 'Hellfire Blood', category: 'feat' }]);
});

test('wiring: the builder filter merges the campaign rules; builder and sheet read them; the DM edits them', () => {
  const filter = read('client/src/composables/useBuilderSourceFilter.ts');
  assert.match(filter, /effectiveExceptions\(store\.sourceExceptions, store\.campaignSourceRules\?\.rules \?\? null\)/);
  assert.match(filter, /mergeExcludedSources\(base\.excludeSourcesParam\.value, extraBooks\.value\), exceptions\.value\)/);
  for (const page of ['BuilderPage', 'SheetPage']) assert.match(read(`client/src/pages/${page}.vue`), /useCampaignSourceRules\(\);/, page);
  assert.match(read('client/src/pages/SheetPage.vue'), /data-testid="campaign-ban-flag"/);
  assert.match(read('client/src/components/builder/EntryDetailDrawer.vue'), /Banned by the campaign \(\{\{ campaignRuleNames \}\}\)/);
  assert.match(read('client/src/components/campaign/CampaignSettingsPanel.vue'), /<CampaignSourceRulesPanel/);
  assert.match(read('client/src/firebaseCampaigns.ts'), /doc\(getDb\(\), 'campaigns', campaignId, 'settings', 'sources'\)/);
  const rules = fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /match \/settings\/\{docId\} \{/);
  assert.match(rules, /allow create, update: if isDMorCoDM\(\) && validSourceRules\(\);/);
});
