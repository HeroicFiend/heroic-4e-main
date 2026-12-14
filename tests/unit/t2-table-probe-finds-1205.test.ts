/**
 * 0.8.363 (lane T2 item 7): what the two-player table probe (scripts/qa-tmp/r363/t2-table-probe.mjs) found.
 *
 * 1. Rune of Mending (close burst 5; Rune of Protection: "You and each ally in the burst gain a +1 bonus to all defenses
 *    until the end of your next turn"), used through its template with the warden inside the burst and nothing selected
 *    on the map: the bonus landed on the runepriest only. The rider's allies were read from the tokens selected on the
 *    map, never from the creatures the template took. Now a use through the template lays the line on those.
 * 2. Sneak Attack's card in the Features group read "SNEAK ATTACK <table>Level Extra Damage 1–10 2d6 …</table>": the
 *    compendium's table markup shown as text (5 of the 819 PHB1-3 class features carry markup: Sneak Attack, Chaos Action,
 *    Wild Surge, Wild Soul, Psionic Augmentation).
 * 3. The runepriest's Features group held Runic Artistry ("you can choose the following Runic Artistry option instead"),
 *    a builder choice, as a button that only wrote a log line.
 * 4. Second wind's own state ("+2 to all defenses until the start of your next turn") read "secondWind" on the hero's
 *    strip, the token and the initiative row.
 *
 * Run: node --import tsx --test tests/unit/t2-table-probe-finds-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { readableFeatureText, tableFeaturesFrom } from '../../packages/client/src/utils/tableFeatures.ts';
import { customEffectId } from '../../packages/client/src/utils/tableRelay.ts';
import { compileFeature } from '../../packages/shared/src/combat/compileFeature.ts';

const VTT = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const VTT_AST = ts.createSourceFile('VttPage.ts', VTT.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1], ts.ScriptTarget.Latest, true);
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function vttDecl(name: string): string {
  const node = VTT_AST.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert(node, name);
  return node.getText(VTT_AST);
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

function riderHarness(selected: Array<{ id: string }>) {
  const code = transpile(`${vttDecl('layTimedEffect')}\n${vttDecl('landRiderEffect')}`);
  const added: string[] = []; const relayed: string[] = []; const logs: string[] = [];
  const me = { id: 'tRuna', name: 'Runa', characterId: 'c1', ownerId: 'rook', isPlayerControlled: true };
  const deps = {
    riderOptionOf: () => ({ feature: 'Rune of Protection', text: 'x' }),
    riderEffectOf: () => ({ who: 'selfAndAllies', duration: 'untilEndOfNextTurn', bonuses: { all: 1 }, text: 'You and each ally in the burst gain a +1 bonus to all defenses until the end of your next turn.' }),
    selectedCharacterToken: () => me, myToken: { value: me }, effectsTokens: { value: selected },
    isDm: { value: false }, tokenSync: { mayWrite: (_: string, id: string) => id === 'tRuna' },
    tokenEffects: { addCondition: async (t: { id: string }) => { added.push(t.id); } },
    relayEffectTo: async (t: { id: string }) => { relayed.push(t.id); return 'sent'; },
    customEffectId, engine: null, store: { tokensOnActiveFloor: () => [] }, tokenViewAsDm: { value: false },
    logDoorEvent: async (m: string) => { logs.push(m); },
  };
  const fn = new Function(...Object.keys(deps), `${code}; return landRiderEffect;`)(...Object.values(deps));
  return { fn, me, added, relayed, logs };
}

test("a rune used through its template lays the line on the burst's allies, with nothing selected on the map", async () => {
  const h = riderHarness([]);
  const wharton = { id: 'tWharton', name: 'Wharton', characterId: 'c2', ownerId: 'wren', isPlayerControlled: true };
  const kobold = { id: 'tKobold', name: 'Kobold', characterId: null, ownerId: 'dm', isPlayerControlled: false };
  h.fn({ name: 'Rune of Mending' }, null, [h.me, wharton, kobold]);
  await flush();
  assert.deepEqual(h.added, ['tRuna'], 'on the runepriest directly');
  assert.deepEqual(h.relayed, ['tWharton'], "the warden's player lands it; the kobold (an enemy) gets nothing");
  assert.match(h.logs[0], /Runa, Wharton \(sent to their player\)/);
});

test('used without a template, the line still goes to the tokens selected on the map', async () => {
  const wharton = { id: 'tWharton', name: 'Wharton', characterId: 'c2', ownerId: 'wren', isPlayerControlled: true };
  const h = riderHarness([wharton]);
  h.fn({ name: 'Rune of Mending' }, null);
  await flush();
  assert.deepEqual([h.added, h.relayed], [['tRuna'], ['tWharton']]);
});

test("the template's confirm hands its targets to the rune state", () => {
  const confirm = vttDecl('confirmAoeAttack');
  assert.match(confirm, /enterRiderState\(power, targets\)/);
  assert.match(vttDecl('enterRiderState'), /landRiderEffect\(p, null, area\)/);
});

const SNEAK = 'When you make an attack with a light blade, a hand crossbow, a shortbow, or a sling and hit an enemy granting combat advantage to you, that enemy takes extra damage based on your level (see the Sneak Attack table). You can deal this extra damage only once per turn.\r\rSNEAK ATTACK\r<table>Level\tExtra Damage\r1–10\t2d6\r11–20\t3d6\r21–30\t5d6</table>';

test('a compendium table in a feature reads as one line on its card', () => {
  assert.equal(readableFeatureText('SNEAK ATTACK\r<table>Level\tExtra Damage\r1–10\t2d6\r11–20\t3d6\r21–30\t5d6</table>'),
    'SNEAK ATTACK\r(Level / Extra Damage — 1–10: 2d6; 11–20: 3d6; 21–30: 5d6)');
  assert.equal(readableFeatureText('Roll a d6. <b>Bold</b> text.'), 'Roll a d6. Bold text.');
  assert.equal(readableFeatureText('No markup here.'), 'No markup here.');
});

test("Sneak Attack's card text has no markup, and it still rolls its level's dice", () => {
  const src = { id: 'ID_FMP_CLASS_FEATURE_322', name: 'Sneak Attack', kind: 'classFeature' as const, text: SNEAK };
  const c = compileFeature(src, { level: 1, abilities: { str: 10, con: 12, dex: 16, int: 10, wis: 10, cha: 14 }, className: 'Rogue', featureNames: ['sneak attack'], featNames: [] });
  const [f] = tableFeaturesFrom([{ source: src, c }], []);
  assert.ok(f, 'shown');
  assert.doesNotMatch(f.text ?? '', /<\/?table>/);
  assert.match(f.text ?? '', /1–10: 2d6; 11–20: 3d6; 21–30: 5d6/);
  assert.equal(f.dice, '2d6');
});

const RUNIC_ARTISTRY = "Many runepriests follow one of the two major traditions of rune magic: the path of the Wrathful Hammer or the way of the Defiant Word. The two traditions use the same runes but differ in their practices and teachings.\rAlthough most shan zi in Kara-Tur follow the two major traditions of rune magic, Defiant Word and Wrathful Hammer, a sizable minority practices the tradition of the Serene Blade. When creating a runepriest, you can choose the following Runic Artistry option instead of those in Player's Handbook 3.";

test('Runic Artistry ("you can choose the following Runic Artistry option") is a choice, not a button', () => {
  const src = { id: 'ID_FMP_CLASS_FEATURE_2388', name: 'Runic Artistry', kind: 'classFeature' as const, text: RUNIC_ARTISTRY };
  const c = compileFeature(src, { level: 1, abilities: { str: 16, con: 14, dex: 10, int: 10, wis: 16, cha: 10 }, className: 'Runepriest', featureNames: ['runic artistry'], featNames: [] });
  assert.deepEqual(tableFeaturesFrom([{ source: src, c }], []), []);
});

test("second wind's own state reads as words, not its id, on the strip, the token and the initiative row", async () => {
  const { conditionName, conditionTitle } = await import('../../packages/client/src/utils/conditionTiming.ts');
  assert.equal(conditionName('secondWind'), 'Second wind: +2 defenses');
  assert.equal(conditionTitle({ conditionId: 'secondWind', source: 'Second Wind' }), 'Second wind: +2 defenses');
  assert.equal(conditionName('slowed'), 'Slowed');
});
