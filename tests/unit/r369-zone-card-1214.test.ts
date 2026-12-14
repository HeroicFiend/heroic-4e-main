/**
 * 0.8.369 — ORhjG0BD: a user asked that a zone or a wall a power placed carry the power's name on the map, and that
 * hovering it (a press on a phone) say what it does with the numbers that depend on its maker worked out. Earlier:
 * yZ7aEull (0.8.363) put the name inside the zone and the effect text on the hover card — for the by-hand table's zones
 * only; the card said the text in one block, named the maker by the name stored at placement and said nothing of whose
 * power it was or how long it lasts; the engine's zones kept a full-length name above the zone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zoneCard, zoneClockWords, zoneOwnerView, zoneNameShown, zoneEntryLine, ZONE_CARD_MAX_LINES, UNNAMED_ZONE_TITLE } from '../../packages/client/src/utils/zoneLabel.ts';
import { zoneTextForOwner } from '../../packages/client/src/utils/zoneTiming.ts';
import { mapAreas } from '../../packages/client/src/components/proving/delveFlowUi.ts';

const ABIL = { Strength: 10, Constitution: 12, Dexterity: 14, Intelligence: 18, Wisdom: 12, Charisma: 10 };

test('the card: the power\'s name, whose it is, its lines worked out for the maker, its clock', () => {
  // A stand-in zone power's sentences, worked out the way the table stores them at placement.
  const description = zoneTextForOwner('The burst creates a zone of test haze that lasts until the end of your next turn. Any enemy that enters the zone or starts its turn there takes cold damage equal to your Intelligence modifier.', 5, ABIL);
  assert.match(description, /takes 4 cold damage/);
  const card = zoneCard({ id: 'z', cells: ['1,1'], label: 'Test Haze', powerName: 'Test Haze', ownerName: 'Ilka', description, durationType: 'endOfOwnerNext' });
  assert.equal(card.title, 'Test Haze');
  assert.equal(card.lines[0], "Ilka's power");
  assert.equal(card.lines[1], 'The burst creates a zone of test haze that lasts until the end of your next turn.');
  assert.match(card.lines[2], /takes 4 cold damage\.$/);
  assert.equal(card.lines[3], "Lasts until the end of Ilka's next turn");
});

test('a renamed area keeps its given name and says the power; a hand-drawn one keeps its maker\'s name and adds nothing', () => {
  const renamed = zoneCard({ id: 'z', cells: ['1,1'], label: 'The cold patch', powerName: 'Test Haze', ownerName: 'Ilka' });
  assert.equal(renamed.title, 'The cold patch');
  assert.equal(renamed.lines[0], "Ilka's power (Test Haze)");
  const drawn = zoneCard({ id: 'z', cells: ['1,1'], label: '<b>Slippery</b> ice', description: 'Treat as difficult terrain.' });
  assert.equal(drawn.title, '<b>Slippery</b> ice', 'plain text: the name is kept as typed and shown as text');
  assert.deepEqual(drawn.lines, ['Treat as difficult terrain.']);
});

test('what a viewer is not shown stays off the card: the maker\'s hidden name, a creature\'s unrevealed powers', () => {
  const z = { id: 'z', cells: ['1,1'], label: 'Test Bile Pool', powerName: 'Test Bile Pool', ownerName: 'Grak the True Name', description: 'Any creature that ends its turn in the zone takes 5 acid damage.' };
  const hidden = zoneCard(z, { ownerShown: 'an unseen creature', secret: true });
  assert.equal(hidden.lines[0], "an unseen creature's power");
  assert.ok(!hidden.lines.some(l => /Grak|acid/.test(l)), JSON.stringify(hidden));
  const shown = zoneCard(z, { ownerShown: 'Creature A', secret: false });
  assert.equal(shown.lines[0], "Creature A's power");
  assert.match(shown.lines[1], /5 acid damage/);
});

test('a long text is cut to a few lines; an aura says it moves with its maker', () => {
  const many = Array.from({ length: 10 }, (_, i) => `Sentence ${i + 1}.`).join(' ');
  const c = zoneCard({ id: 'z', cells: ['1,1'], label: 'Long', description: many });
  assert.equal(c.lines.length, ZONE_CARD_MAX_LINES + 1);
  assert.equal(c.lines[c.lines.length - 1], '…');
  assert.equal(zoneClockWords({ anchorTokenId: 't', auraRadius: 2, durationType: 'endOfEncounter' }, 'Ilka'), 'Aura 2 around Ilka, moving with them; lasts until the end of the encounter');
  assert.equal(zoneClockWords({ durationType: 'sustain', sustainAction: 'minor' }, null), 'Lasts while its maker sustains it (a minor action)');
});

test('an engine zone is named for the power that made it', () => {
  const areas = mapAreas({ zones: [{ id: 'zn1', label: 'zone', cells: ['2,2', '3,2'], ownerId: 'h', ownerName: 'Ilka', source: 'Test Haze', duration: 'until the end of Ilka\'s next turn', does: ['damage on entering there'] }], combatants: [] } as never);
  assert.equal(areas[0].title, 'Test Haze');
  const unnamed = mapAreas({ zones: [{ id: 'zn2', label: 'cloud of test', cells: ['2,2'], ownerId: 'h' }], combatants: [] } as never);
  assert.equal(unnamed[0].title, 'Cloud of Test');
});

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('source: the placer owns the zone; the card is the one card; engine zones are named inside their squares; text only', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /const zones = cell \? zonesAtCell\(store\.effects, cell\)\.map\(z => tableZoneCard\(z\)\) : \[\];/);
  assert.match(vtt, /\.\.\.\(placerTok \? \{ ownerTokenId: placerTok\.id, ownerName: placerTok\.name, ownerKind: monsterTokenId \? 'creature' as const : 'hero' as const \} : \{\}\),/);
  // 0.8.370: `dm` is this screen's DM eyes, off for the players' view the DM's screen writes to the log (zoneSightFor).
  assert.match(vtt, /powersShown: !!ownerTok && !!creatureView\(\{ isDm: dm \}, ownerTok, tableNaming\(\)\)\.parts\.powers,/);
  assert.match(vtt, /const dm = isDm\.value && viewer === 'this';/);
  // 0.8.369 review (F1): the map draws a zone whose power's name is kept from this viewer without it.
  assert.equal((vtt.match(/engine\.rebuildZones\(store\.effects\)/g) ?? []).length, 0, 'every zone redraw goes through zonesAsShown');
  assert.match(vtt, /return store\.effects\.map\(z => \(z\.ownerTokenId && zoneSightFor\(z\)\.nameHidden \? \{ \.\.\.z, label: '' \} : z\)\);/);
  assert.match(vtt, /if \(a\.kind === 'zone'\) engine\.renderNamedArea\(`delve-area-\$\{a\.id\}`, a\.cells, a\.color, 0\.22, a\.title\);/);
  // The card is text interpolation only.
  const tip = vtt.slice(vtt.indexOf('data-testid="table-cond-tip"'), vtt.indexOf('<!-- 0.8.330 (rVbW4vGDYo5ojsYDCW32): the zones and auras under the pointer'));
  assert.doesNotMatch(tip, /v-html/);
  assert.match(vtt, /\.delve-area-tip \{[^}]*pointer-events: none;/, 'the card never takes a press or a drag');
  const place = read('packages/client/src/composables/placeTemplateZone.ts');
  assert.match(place, /\.\.\.\(meta\?\.ownerTokenId \? \{ ownerTokenId: meta\.ownerTokenId \} : \{\}\),/);
  assert.match(place, /\.\.\.\(meta\?\.ownerKind \? \{ ownerKind: meta\.ownerKind \} : \{\}\),/);
  const eng = read('packages/client/src/engine/MapEditorEngine.ts');
  assert.match(eng, /renderNamedArea\(name: string, cells: Array<\{ x: number; y: number \}>, color: number, alpha: number, label: string\): void \{\s*const on = this\.cellsOnMap\(cells\);\s*this\.renderOverlay\(name, on, color, alpha\);\s*if \(label && on\.length\) this\.addZoneNameLabel\(name, on, color, label\);/);
});

// ── 0.8.369 review ──────────────────────────────────────────────────────────────────────────────────────────────────
const MONSTER_ZONE = { ownerTokenId: 'tGrak', ownerKind: 'creature' as const, ownerName: 'Grak the True Name' };
const sight = (over: Partial<Parameters<typeof zoneOwnerView>[1]>) => ({ isDm: false, ownerTok: { name: 'Grak the True Name' }, unseen: false, shownName: 'Creature A', powersShown: true, ...over });

test('review F1: a hidden maker — an unseen creature, and neither the power\'s name nor its text', () => {
  const v = zoneOwnerView(MONSTER_ZONE, sight({ unseen: true }));
  assert.deepEqual(v, { ownerShown: 'an unseen creature', secret: true, nameHidden: true });
  const card = zoneCard({ id: 'z', cells: ['1,1'], label: 'Test Bile Pool', powerName: 'Test Bile Pool', ownerName: 'Grak the True Name', description: 'Any creature that ends its turn in the zone takes 5 acid damage.', durationType: 'endOfEncounter' }, v);
  assert.equal(card.title, UNNAMED_ZONE_TITLE);
  assert.ok(!JSON.stringify(card).match(/Grak|Bile|acid/), JSON.stringify(card));
  assert.equal(card.lines[0], "an unseen creature's power");
});

test('review F1: a maker this screen has no token for (a player\'s screen holds no hidden token) is unseen', () => {
  assert.deepEqual(zoneOwnerView(MONSTER_ZONE, sight({ ownerTok: null, shownName: null })), { ownerShown: 'an unseen creature', secret: true, nameHidden: true });
  // A zone placed before the maker kind was kept: the same, never the stored name.
  assert.equal(zoneOwnerView({ ownerTokenId: 'tGrak', ownerName: 'Grak the True Name' }, sight({ ownerTok: null })).ownerShown, 'an unseen creature');
});

test('review F1: a maker in view whose powers the table has not shown — their shown name, no power name or text', () => {
  assert.deepEqual(zoneOwnerView(MONSTER_ZONE, sight({ powersShown: false })), { ownerShown: 'Creature A', secret: true, nameHidden: true });
  assert.deepEqual(zoneOwnerView(MONSTER_ZONE, sight({})), { ownerShown: 'Creature A', secret: false, nameHidden: false });
  // The DM is shown everything.
  assert.deepEqual(zoneOwnerView(MONSTER_ZONE, sight({ isDm: true, unseen: true, powersShown: false })), { ownerShown: 'Grak the True Name', secret: false, nameHidden: false });
});

test('review F1: a hero\'s zone is public — its token gone from the map, the stored name; a hidden hero is unseen, its card shown', () => {
  const hero = { ownerTokenId: 'tIlka', ownerKind: 'hero' as const, ownerName: 'Ilka' };
  assert.deepEqual(zoneOwnerView(hero, sight({ ownerTok: null, shownName: null, powersShown: false })), { ownerShown: 'Ilka', secret: false, nameHidden: false });
  assert.deepEqual(zoneOwnerView(hero, sight({ ownerTok: { name: 'Ilka' }, unseen: true })), { ownerShown: 'an unseen creature', secret: false, nameHidden: false });
  // A zone drawn by hand (no maker token): the DM's own words.
  assert.deepEqual(zoneOwnerView({ ownerName: 'The DM' }, sight({ ownerTok: null })), { ownerShown: 'The DM', secret: false, nameHidden: false });
});

test('review F2 + F5: a hero\'s own card on the Powers bar offers Place zone; an area is drawn only on the map\'s squares', () => {
  const bar = read('packages/client/src/components/vtt/PowerBar.vue');
  assert.match(bar, /v-if="!buttonLabelFor && zoneHintFor\?\.\(p\)"/);
  assert.match(bar, /@click="emit\('place-zone', p\)"/);
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.equal((vtt.match(/:zone-hint-for="isProving \? undefined : barZoneHint"/g) ?? []).length, 2, 'both Powers bar mounts');
  assert.equal((vtt.match(/@place-zone="onBarPlaceZone"/g) ?? []).length, 2);
  const eng = read('packages/client/src/engine/MapEditorEngine.ts');
  assert.match(eng, /return cells\.filter\(c => c\.x >= 0 && c\.y >= 0 && c\.x < this\.gridWidth && c\.y < this\.gridHeight\);/);
  assert.match(eng, /const cells = this\.cellsOnMap\(zone\.cells\.map/);
});

// ── The same rule off the card: a viewer's own screen says no more of a zone when they walk into it, roll in it or
//    look at their bar than its card tells them. ─────────────────────────────────────────────────────────────────────
const BILE = { label: 'Test Bile Pool', powerName: 'Test Bile Pool', description: ' Any creature that ends its turn in the zone takes 5 acid damage. ' };

test('walking into a zone: its name and text where the viewer may read them, "an area" and no text where not', () => {
  assert.equal(zoneEntryLine('Ilka', BILE), 'Ilka enters Test Bile Pool — Any creature that ends its turn in the zone takes 5 acid damage.');
  const kept = zoneOwnerView(MONSTER_ZONE, sight({ powersShown: false }));
  const line = zoneEntryLine('Ilka', BILE, kept);
  assert.equal(line, 'Ilka enters an area');
  assert.ok(!/Bile|acid|Grak/.test(line), line);
  // Shown powers: the whole line again. The DM: always.
  assert.match(zoneEntryLine('Ilka', BILE, zoneOwnerView(MONSTER_ZONE, sight({}))), /enters Test Bile Pool — Any creature/);
  assert.match(zoneEntryLine('Ilka', BILE, zoneOwnerView(MONSTER_ZONE, sight({ isDm: true, unseen: true, powersShown: false }))), /enters Test Bile Pool — Any creature/);
  // A zone with no label is called by its power, then plainly; one with no text says only where the creature went.
  assert.equal(zoneEntryLine('Ilka', { label: '', powerName: 'Test Haze' }), 'Ilka enters Test Haze');
  assert.equal(zoneEntryLine('Ilka', { label: '' }), 'Ilka enters a zone');
});

test('a zone in a line of the viewer\'s own (a roll\'s terms, a bar entry): its power\'s name, or "An area" where the name is kept', () => {
  assert.equal(zoneNameShown({ label: 'The cold patch', powerName: 'Test Haze' }), 'Test Haze');
  assert.equal(zoneNameShown({ label: 'The cold patch' }), 'The cold patch');
  assert.equal(zoneNameShown(BILE, zoneOwnerView(MONSTER_ZONE, sight({ unseen: true }))), UNNAMED_ZONE_TITLE);
  assert.equal(zoneNameShown(BILE, zoneOwnerView(MONSTER_ZONE, sight({ isDm: true, unseen: true }))), 'Test Bile Pool');
});

test('source: the entry line, the zones a roll reads and the bar\'s zone entries all ask what this viewer may read', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /toast\.info\(zoneEntryLine\(token\.name, zone, zoneSightFor\(zone\)\)\);/);
  assert.ok(!/enters \$\{zone\.label\}/.test(vtt), 'no entry line is built from the stored name');
  assert.match(vtt, /label: zoneNameShown\(z, zoneSightFor\(z\)\), ownerTokenId,/);
  assert.match(vtt, /const kept = new Set\(isDm\.value \? \[\] : store\.effects\.filter\(z => zoneSightFor\(z\)\.secret\)\.map\(z => z\.id\)\);/);
  assert.match(vtt, /const zones = zonesOnMap1206\(\)\.filter\(z => !kept\.has\(z\.id\)\);/);
});
