/**
 * 0.8.363 (ItSEXW7T "Monster Names Remain Hidden", LRvHIAVI "Players can't see names of non-PCs in
 * initiative list", WnFIAblZ "Allow Selectively Revealing Monster Names and Other Info").
 *
 * One function answers "what does this viewer see of this creature" (utils/creatureView `creatureView`); the token's
 * nameplate, the initiative list, the token popup, the session strip, the TV and the log read it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  creatureView, shownName, nameShown, shownInitials, nextCreatureLabel, labelsToGive, creatureKind, creatureFacts,
  shownFacts, knowledgeHint, maskLine, cleanRevealSteps, type CreatureSubject,
} from '../../packages/client/src/utils/creatureView.ts';

const orc = (o: Partial<CreatureSubject> = {}): CreatureSubject => ({ id: 'o1', name: 'Orc Raider', label: 'Creature A', ...o });
const HIDE = { showMonsterNames: false };
const SHOW = { showMonsterNames: true };
const DM = { isDm: true };
const PLAYER = { isDm: false };

test('the campaign setting is the default: names hidden → the label, never "???"; shown → the true name', () => {
  assert.equal(creatureView(PLAYER, orc(), HIDE).name, 'Creature A');
  assert.equal(creatureView(PLAYER, orc(), SHOW).name, 'Orc Raider');
  assert.equal(creatureView(DM, orc(), HIDE).name, 'Orc Raider', 'the DM always reads the true name');
  assert.equal(creatureView(DM, orc(), HIDE).playersSee, 'Creature A', '… and what the players read');
  assert.equal(shownName(orc({ label: null }), HIDE), 'Unknown creature', 'before the DM screen labels it');
});

test('the DM\'s per-creature choice wins over the setting, both ways; the alias replaces the label', () => {
  assert.equal(creatureView(PLAYER, orc({ reveal: { name: true } }), HIDE).name, 'Orc Raider');
  assert.equal(creatureView(PLAYER, orc({ reveal: { name: false } }), SHOW).name, 'Creature A');
  assert.equal(shownName(orc({ alias: 'Hooded figure' }), HIDE), 'Hooded figure');
  assert.equal(shownName(orc({ alias: '  ' }), HIDE), 'Creature A');
});

test('the party\'s side is always named and fully shown; a trap keeps its own path', () => {
  for (const t of [orc({ isPlayerControlled: true }), orc({ characterId: 'c1' }), orc({ alignment: 'ally' }), orc({ trapData: '{}' })]) {
    assert.equal(nameShown(t, HIDE), true);
    assert.equal(creatureView(PLAYER, t, HIDE).name, 'Orc Raider');
  }
  assert.deepEqual(creatureView(PLAYER, orc({ alignment: 'ally' }), HIDE).parts, { origin: true, levelRole: true, defenses: true, powers: true });
});

test('reveal in steps: only the ticked parts reach a player; the DM reads them all', () => {
  const t = orc({ reveal: { origin: true, defenses: true } });
  assert.deepEqual(creatureView(PLAYER, t, HIDE).parts, { origin: true, levelRole: false, defenses: true, powers: false });
  assert.deepEqual(creatureView(DM, t, HIDE).parts, { origin: true, levelRole: true, defenses: true, powers: true });
});

test('initials of an unnamed creature come from its shown name, not its true one', () => {
  assert.equal(shownInitials(orc(), HIDE, 'OR'), 'A');
  assert.equal(shownInitials(orc({ alias: 'Hooded figure' }), HIDE, 'OR'), 'HF');
  assert.equal(shownInitials(orc(), SHOW, 'OR'), 'OR');
});

test('stable labels: A…Z, AA…; given once, in token-id order, never to the party or a trap', () => {
  assert.equal(nextCreatureLabel([]), 'Creature A');
  assert.equal(nextCreatureLabel(['Creature A', 'Creature B']), 'Creature C');
  const used = Array.from({ length: 26 }, (_, i) => `Creature ${String.fromCharCode(65 + i)}`);
  assert.equal(nextCreatureLabel(used), 'Creature AA');
  const give = labelsToGive([
    orc({ id: 'z', label: null }), orc({ id: 'b', label: 'Creature A' }), orc({ id: 'a', label: null }),
    orc({ id: 'pc', label: null, isPlayerControlled: true }), orc({ id: 'trap', label: null, trapData: '{}' }),
  ]);
  assert.deepEqual(give, [{ id: 'a', label: 'Creature B' }, { id: 'z', label: 'Creature C' }]);
});

test('"all of this kind" groups by stat block, else by the name without its placement number', () => {
  assert.equal(creatureKind({ name: 'Orc 3' }), creatureKind({ name: 'Orc' }));
  assert.equal(creatureKind({ name: 'X', monsterData: JSON.stringify({ id: 'm1', name: 'Orc' }) }), 'id:m1');
  assert.notEqual(creatureKind({ name: 'Orc Archer' }), creatureKind({ name: 'Orc' }));
});

test('the steps read the stat block; the DCs are the Rules Compendium\'s for the creature\'s level', () => {
  const f = creatureFacts(JSON.stringify({
    size: 'medium', origin: 'natural', type: 'humanoid', keywords: ['goblinoid'], level: 5, role: 'skirmisher', groupRole: 'minion',
    resistances: [{ type: 'fire', value: 5 }], vulnerabilities: [{ type: 'radiant', value: 5 }], immunities: ['fear'],
    powers: [{ name: 'Spear' }], traits: [{ name: 'Goblin Tactics' }],
  }))!;
  assert.equal(f.originType, 'Medium Natural Humanoid');
  assert.equal(f.role, 'Minion Skirmisher');
  assert.deepEqual(f.defenses, ['Resist 5 fire', 'Vulnerable 5 radiant', 'Immune fear']);
  assert.deepEqual(f.knowledge, { moderate: 15, hard: 22 });
  assert.match(knowledgeHint(f), /DC 15 tells its name, type and keywords; DC 22 its powers, resistances and vulnerabilities/);
  assert.deepEqual(shownFacts(f, { origin: true, levelRole: false, defenses: false, powers: true }).map(x => x.text),
    ['Medium Natural Humanoid (goblinoid)', 'Goblin Tactics, Spear']);
  assert.equal(creatureFacts('not json'), null);
});

test('a log line as players may read it: unnamed creatures by their shown name; a hidden creature makes it the DM\'s', () => {
  const tokens = [
    orc(), { id: 'g', name: 'Goblin', label: 'Creature B' }, { id: 'ga', name: 'Goblin Archer', label: 'Creature C' },
    { id: 'h', name: 'Ogre', label: 'Creature D', hidden: true }, { id: 'k', name: 'Kael', isPlayerControlled: true },
  ];
  assert.deepEqual(maskLine('Orc Raider hits Kael.', tokens, HIDE), { text: 'Creature A hits Kael.', aboutHidden: false, changed: true });
  assert.equal(maskLine('Goblin Archer shoots; Goblin ducks.', tokens, HIDE).text, 'Creature C shoots; Creature B ducks.');
  assert.equal(maskLine('Orc Raider hits Kael.', tokens, SHOW).changed, false);
  assert.equal(maskLine('Ogre added to the map.', tokens, SHOW).aboutHidden, true);
  assert.equal(maskLine('Ogres are big.', tokens, SHOW).aboutHidden, false, 'whole names only');
  const twins = [orc({ id: 'o1', label: 'Creature A' }), orc({ id: 'o2', label: 'Creature B' })];
  assert.equal(maskLine('Orc Raider hits.', twins, HIDE).text, 'Unnamed creature hits.');
  assert.equal(maskLine('Orc Raider hits.', twins, HIDE, ['o2']).text, 'Creature B hits.', 'the writer said which one');
});

test('reveal steps are cleaned to booleans', () => {
  assert.deepEqual(cleanRevealSteps({ name: true, origin: 'yes', powers: false, junk: 1 }), { name: true, powers: false });
  assert.equal(cleanRevealSteps({}), null);
});

test('wiring: a player\'s screen holds the shown name on the token; the list reads it; isHidden no longer names a row', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /viewToken: \(t\) => \{/);
  assert.match(page, /return \{ name: shownName\(t, naming\), initials: shownInitials\(t, naming, t\.initials\) \};/);
  // 0.8.363 (lane T1): a table run with the engine keeps the same model — only a delve (no DM, no secrets) is left out.
  assert.match(page, /watch\(\(\) => \[campaign\.value\?\.settings\?\.showMonsterNames, isDelve\.value, isDm\.value\], \(\) => tokenSync\.reviewNames\(\)\);/);
  assert.match(page, /:shown-names="isDelve \|\| \(isEngineTable && isDm\) \? null : shownNameByToken"/);
  assert.match(page, /@set-all-names-shown="revealEveryCreature"/);
  const tracker = readFileSync(new URL('../../packages/client/src/components/campaign/InitiativeTracker.vue', import.meta.url), 'utf8');
  assert.match(tracker, /const shown = c\.tokenId \? props\.shownNames\?\.\[c\.tokenId\] : undefined;/);
  assert.match(tracker, /data-testid="names-toggle"/);
  const sync = readFileSync(new URL('../../packages/client/src/composables/useTokenSync.ts', import.meta.url), 'utf8');
  assert.match(sync, /store\.upsertToken\(viewed\(token\)\);/);
  assert.match(sync, /reveal: cleanReveal\(token\.reveal\),\s*alias: token\.alias \?\? null,\s*label: token\.label \?\? null,/);
  const strip = readFileSync(new URL('../../packages/client/src/composables/useSessionInitiative.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(strip, /'\?\?\?'/);
});
