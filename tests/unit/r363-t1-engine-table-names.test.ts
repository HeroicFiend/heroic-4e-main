/**
 * 0.8.363 (lane T1, the gap lane D left): a campaign table run with the engine named every creature to the players by
 * its true name — the token nameplates (the masking was off whenever the engine ran), the initiative list ("???" or the
 * true name), the engine's log lines, and the banners, decision prompts and power cards read from the view the host
 * publishes. Now the same model (utils/creatureView) reaches them: a player's screen holds tokens under their shown
 * names, the list reads them, the combat log is routed by the DM's screen as at a table run by hand, and the host
 * masks the party view, the acting name and the feed it WRITES (utils/engineViewMask). A delve keeps every name.
 *
 * Run: node --import tsx --test tests/unit/r363-t1-engine-table-names.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { partyMasker, UNSEEN_NAME } from '../../packages/client/src/utils/engineViewMask.ts';

const tok = (o: Record<string, unknown>) => ({ id: 'x', name: 'X', ...o }) as any;
const tokens = [
  tok({ id: 'tOrc1', name: 'Orc Raider', label: 'Creature A' }),
  tok({ id: 'tOrc2', name: 'Orc Raider', label: 'Creature B' }),
  tok({ id: 'tShaman', name: 'Orc Shaman', alias: 'Hooded figure' }),
  tok({ id: 'tBoss', name: 'Grukk the Cruel', reveal: { name: true } }),
  tok({ id: 'tLurker', name: 'Lurking Horror', hidden: true }),
  tok({ id: 'tHero', name: 'Artur', isPlayerControlled: true, characterId: 'c1' }),
];
const hiddenNames = { showMonsterNames: false };

test('a combatant takes its token\'s shown name; prose loses every unnamed creature\'s true name', () => {
  const mask = partyMasker(tokens, hiddenNames)!;
  const view = {
    turnId: 'tOrc2', phase: 'combat',
    combatants: [
      { id: 'tOrc1', name: 'Orc Raider', side: 'enemy', kind: 'monster', conditions: [{ label: 'marked', clock: "until the end of Artur's next turn" }] },
      { id: 'tOrc2', name: 'Orc Raider', side: 'enemy', kind: 'monster' },
      { id: 'tShaman', name: 'Orc Shaman', side: 'enemy' },
      { id: 'tBoss', name: 'Grukk the Cruel', side: 'enemy' },
      { id: 'tHero', name: 'Artur', side: 'party', powers: [{ id: 'p1', name: 'Cleave', whyNot: "not Orc Shaman's turn" }] },
    ],
    zones: [{ id: 'z1', label: "Orc Shaman's Cloud of Daggers", ownerId: 'tShaman' }],
  };
  const out = mask(view);
  assert.deepEqual(out.combatants.map(c => c.name), ['Creature A', 'Creature B', 'Hooded figure', 'Grukk the Cruel', 'Artur']);
  assert.equal(out.combatants[4].powers[0].whyNot, "not Hooded figure's turn");
  assert.equal(out.zones[0].label, "Hooded figure's Cloud of Daggers");
  assert.equal(out.zones[0].ownerId, 'tShaman', 'ids are never touched');
  assert.equal(out.combatants[0].conditions[0].clock, "until the end of Artur's next turn", 'a hero keeps its name');
  assert.equal(view.combatants[0].name, 'Orc Raider', 'the host\'s own view is not changed');
});

test('two unnamed creatures sharing a true name read as "Unnamed creature" in prose; a hidden one as unseen', () => {
  const mask = partyMasker(tokens, hiddenNames)!;
  assert.equal(mask('Orc Raider hits Artur.'), 'Unnamed creature hits Artur.');
  assert.equal(mask('Lurking Horror slams Artur.'), `${UNSEEN_NAME} slams Artur.`);
  assert.equal(mask({ id: 'tLurker', name: 'Lurking Horror' }).name, 'Unseen creature');
  assert.equal(mask({ id: 'tOrc2', name: 'Orc Raider' }).name, 'Creature B', 'the acting name is masked by the creature, not its words');
});

test('nothing to hide: no masker (the host writes the view as it is)', () => {
  assert.equal(partyMasker(tokens.filter(t => !t.hidden), { showMonsterNames: true }), null);
  assert.equal(partyMasker([], hiddenNames), null);
});

test('wiring: the host masks what it writes; the table turns the model on whenever it is not a delve', () => {
  const host = readFileSync(new URL('../../packages/client/src/composables/useEncounterHost.ts', import.meta.url), 'utf8');
  assert.match(host, /json: JSON\.stringify\(mask \? mask\(partyView\) : partyView\),/);
  assert.match(host, /acting: mask && actingName\.value \? mask\(\{ id: actingId, name: actingName\.value \}\)\.name : actingName\.value,/);
  assert.match(host, /json: JSON\.stringify\(mask \? mask\(feedAll\) : feedAll\)/);
  assert.match(host, /for \(const cb of feedListeners\) \{ try \{ cb\(feed, partyView\);/, 'the host\'s own screen keeps the true view');
  const client = readFileSync(new URL('../../packages/client/src/composables/useEncounterClient.ts', import.meta.url), 'utf8');
  assert.match(client, /const names = deps\.trueNames\?\.\(\) \?\? null;/);
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /partyMask: \(\) => \(isDelve\.value \? null : partyMasker\(store\.tokens, tableNaming\(\)\)\),/);
  assert.match(page, /trueNames: \(\) => \(isDm\.value && !isDelve\.value \?/);
  assert.match(page, /route: \(entry\) => \(isDm\.value && !isDelve\.value \? routeCombatEntry\(/);
  assert.match(page, /if \(isDelve\.value \|\| runsTable\(campaign\.value, authStore\.currentUser\?\.uid, vttSession\.memberRole\.value\)\) return null;/);
  assert.match(page, /:shown-names="isDelve \|\| \(isEngineTable && isDm\) \? null : shownNameByToken"/);
  assert.match(page, /:naming="isDelve \? null : tableNaming\(\)"/);
  const tracker = readFileSync(new URL('../../packages/client/src/components/campaign/InitiativeTracker.vue', import.meta.url), 'utf8');
  assert.match(tracker, /if \(shown !== undefined\) masked\.name = shown;\s*else if \(props\.maskMonsterNames\) masked\.name = '\?\?\?';/);
});
