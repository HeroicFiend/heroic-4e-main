/**
 * 0.8.363 (lane T2 item 3 — rwRO9d6l, sTxamgem: "features that only log"). Texts are the compendium's
 * (local API entry-details, 2026-12-05).
 *
 * Earthstrength (warden): "… In addition, when you use your second wind, you gain an additional bonus to AC equal to your
 * Constitution modifier. The bonus lasts until the end of your next turn." Font of Life (warden): "At the start of your
 * turn, you can make a saving throw against one effect that a save can end. …" Both were a button that wrote a log line.
 *
 * Now a feature's text is read for the MOMENT it acts at (utils/tableFeatures `featureMomentsOf`) — when the hero uses
 * second wind, spends an action point, or at the start or end of the hero's turn — and the table offers it then:
 *   - second wind / an action point: a timed line with numbers the table counts is laid like a rune's rider
 *     (VttPage actOnFeatureMoments → layTimedEffect), anything else is said in the log;
 *   - the turn's start / end: the seat's own turn prompts (seatTurnBoundary) — a saving throw against ONE save-ends
 *     effect (rolling one removes the rest; a saved ongoing damage takes its damage prompt with it), or the feature's words.
 * Also: "you can choose to mark that target … until the end of your next turn" (Combat Challenge) marks the targets; a
 * feature whose thing to do is a power the bar already has (Wand of Accuracy) is that power's button; "you can use your
 * Constitution modifier in place of …" is passive (the sheet counts it); "Choose one pact" later in the text is a choice.
 *
 * Run: node --import tsx --test tests/unit/t2-feature-moments-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { featureMomentsOf, tableFeaturesFrom, chosenMarkOf, powersNamedBy, readFeatureLine, featureSelfActsOf, hasSelfActs, featureActsOf } from '../../packages/client/src/utils/tableFeatures.ts';
import { readRiderEffect } from '../../packages/client/src/utils/riderEffect.ts';

const EARTHSTRENGTH = 'While you are not wearing heavy armor, you can use your Constitution modifier in place of your Dexterity or Intelligence modifier to determine your AC.\r\rIn addition, when you use your second wind, you gain an additional bonus to AC equal to your Constitution modifier. The bonus lasts until the end of your next turn.';
const FONT_OF_LIFE = 'At the start of your turn, you can make a saving throw against one effect that a save can end. On a save, the effect immediately ends, preventing it from affecting you on your current turn. If you save against being stunned or dazed, you can act normally on your turn. If you save against ongoing damage, you avoid taking the damage.\rIf you fail the saving throw, you still make a saving throw against the effect at the end of your turn.';
const HEROIC_ACTION = 'When you spend an action point to take an extra action, you also gain resist 10 to all damage until the end of your next turn. The resistance increases to 20 at 21st level.';
const KENSEI = 'You can spend an action point to reroll one attack roll, damage roll, skill check, or ability check, instead of taking an extra action.';
const COMBAT_CHALLENGE = "In combat, it's dangerous to ignore a fighter. Every time you attack an enemy, whether the attack hits or misses, you can choose to mark that target. The mark lasts until the end of your next turn. While a target is marked, it takes a -2 penalty to attack rolls if its attack doesn't include you as a target.";
const WAND = 'Once per encounter, you can use your Wand of Accuracy power.';
const PRIMAL_GUARDIAN = 'While you are not wearing heavy armor, you can use your Constitution modifier in place of your Dexterity or Intelligence modifier to determine your AC.';
const ELDRITCH_PACT = "You have forged a pact with mysterious entities that grant you your arcane powers. Choose one pact. The pacts presented in the Player's Handbook are the fey pact, the infernal pact, and the star pact.";
const ABIL = { Strength: 12, Constitution: 18, Dexterity: 10, Intelligence: 10, Wisdom: 14, Charisma: 8 };

const one = (name: string, text: string, bar: string[] = []) =>
  tableFeaturesFrom([{ source: { id: name, name, kind: 'classFeature', text }, c: { powers: [], triggers: [] } }], bar)[0];

test('the moment a feature acts at, and what happens then', () => {
  assert.deepEqual(featureMomentsOf(EARTHSTRENGTH).map(m => [m.moment, m.body]), [[
    'secondWind', 'You gain an additional bonus to AC equal to your Constitution modifier. The bonus lasts until the end of your next turn.',
  ]]);
  const fol = featureMomentsOf(FONT_OF_LIFE);
  assert.deepEqual(fol.map(m => [m.moment, m.save]), [['startOfTurn', true]]);
  assert.match(fol[0].body, /^You can make a saving throw against one effect/);
  assert.deepEqual(featureMomentsOf(HEROIC_ACTION).map(m => m.moment), ['actionPoint']);
  assert.deepEqual(featureMomentsOf(KENSEI).map(m => m.moment), ['actionPoint']);
  // "until the end of your next turn" is a clock, not a moment
  assert.deepEqual(featureMomentsOf('You gain a +2 bonus to AC until the end of your next turn.'), []);
});

test('the lines read into numbers: Earthstrength +Con AC until the end of your next turn; Heroic Action resist 10', () => {
  const es = readRiderEffect(featureMomentsOf(EARTHSTRENGTH)[0].body, ABIL);
  assert.deepEqual([es?.who, es?.duration, es?.bonuses], ['self', 'untilEndOfNextTurn', { ac: 4 }]);
  const ha = readRiderEffect(featureMomentsOf(HEROIC_ACTION)[0].body, ABIL);
  assert.deepEqual([ha?.who, ha?.resist], ['self', { all: 10 }]);
});

test('the Features group: moments shown and offered; Combat Challenge marks; a power on the bar, a passive line and a choice are not repeated', () => {
  const es = one('Earthstrength', EARTHSTRENGTH);
  assert.equal(es?.when, 'when you use your second wind');
  assert.equal(es?.moments?.length, 1);
  assert.equal(one('Font of Life', FONT_OF_LIFE)?.moments?.[0].save, true);
  assert.deepEqual(one('Combat Challenge', COMBAT_CHALLENGE)?.effects, [{ conditionId: 'marked', who: 'target', duration: 'untilEndOfNextTurn' }]);
  assert.deepEqual(chosenMarkOf('When you hit an enemy with an at-will melee attack, you can choose to mark that enemy for the rest of the encounter.'), { conditionId: 'marked', who: 'target', duration: 'encounter' });
  assert.deepEqual(powersNamedBy(WAND), ['wand of accuracy']);
  assert.equal(one('Wand of Accuracy (feature)', WAND, ['wand of accuracy']), undefined, 'the bar has the power');
  assert.ok(one('Wand of Accuracy (feature)', WAND, []), 'without the power on the bar the feature stays');
  assert.equal(one('Primal Guardian', PRIMAL_GUARDIAN), undefined);
  assert.equal(one('Eldritch Pact', ELDRITCH_PACT), undefined);
});

// ── the table's side (VttPage), run from its own source ─────────────────────────────────────────────────────────────
const VTT = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const AST = ts.createSourceFile('VttPage.ts', VTT.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1], ts.ScriptTarget.Latest, true);
const decl = (name: string) => { const n = AST.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name); assert(n, name); return n.getText(AST); };
const transpile = (src: string) => ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

test('second wind with Earthstrength lays +Con AC on the hero until the end of its next turn', async () => {
  // 0.8.365 (lane K): laid through layFeatureLine (the table's one reader, readFeatureLine) and landLineOnToken.
  // 0.8.369: landLineOnToken words a line's end through endsWords.
  const code = transpile(['featureMomentsAt', 'featureTargetsFor', 'featureSavePrompts', 'layFeatureLine', 'optionalMomentLine', 'attackLedMoment',
    'actOnFeatureMoments', 'lineEffectWords', 'lineConditionDuration', 'endsWords', 'landLineOnToken'].map(decl).join('\n'));
  const me = { id: 'tW', name: 'Warden', characterId: 'c1', ownerId: 'p1', x: 0, y: 0 };
  const added: unknown[] = []; const logs: string[] = [];
  const deps = {
    isProving: { value: false },
    tableFeatures: { features: { value: [one('Earthstrength', EARTHSTRENGTH)] } },
    selectedCharacterToken: () => me, myToken: { value: me }, selectedCharName: { value: 'Warden' },
    normalizeBuild: () => ({ level: 1 }), playerBuild: { value: {} }, applyLevelScaling: (t: string) => t,
    readFeatureLine, featureSelfActsOf, hasSelfActs, featureActsOf, playerAbilities: { value: ABIL },
    effectsTokens: { value: [] }, store: { tokens: [me], tokensOnActiveFloor: () => [] }, adjacentEnemiesOf: () => [], lineAllies: () => [], isPartyToken: () => true,
    isDm: { value: false }, tokenSync: { mayWrite: () => true }, laidByKey: new Map(),
    tokenEffects: { addCondition: async (...a: unknown[]) => { added.push([(a[0] as { id: string }).id, ...a.slice(1)]); }, addOngoing: async () => {} },
    combatResources: { hasCondition: () => false }, persistLiveState: () => {}, turnPrompts: { value: [] }, conditionName: (s: string) => s, crypto,
    relayEffectTo: async () => 'sent', customEffectId: (s: string) => `custom:${s.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, engine: null, tokenViewAsDm: { value: false },
    logDoorEvent: async (m: string) => { logs.push(m); },
  };
  const fn = new Function(...Object.keys(deps), `${code}; return actOnFeatureMoments;`)(...Object.values(deps));
  fn('secondWind');
  await flush();
  assert.equal(added.length, 1);
  const [tok, , duration, source, bonuses, custom] = added[0] as [string, string, unknown, string, unknown, { label: string; note: string }];
  assert.deepEqual([tok, duration, source, bonuses, custom.label], ['tW', { type: 'untilEndOfNextTurn', whose: 'tW' }, 'Warden', { ac: 4 }, 'Earthstrength (second wind)']);
  assert.match(custom.note, /bonus to AC equal to your Constitution modifier.*\(\+4 AC\)$/);
  assert.match(logs[0], /^Earthstrength \(second wind\): Warden — /);
  fn('actionPoint'); // nothing rides the action point
  await flush();
  assert.equal(added.length, 1);
});

test('Font of Life: a save prompt per save-ends effect at the start of the turn; rolling one removes the rest', async () => {
  const code = transpile([decl('featureMomentsAt'), decl('featureSavePrompts'), decl('featureTurnPrompts')].join('\n'));
  let n = 0;
  const deps = {
    isProving: { value: false },
    tableFeatures: { features: { value: [one('Font of Life', FONT_OF_LIFE)] } },
    combatResources: { activeConditions: { value: [{ conditionId: 'dazed', duration: { type: 'saveEnds' } }, { conditionId: 'prone', duration: { type: 'none' } }] } },
    myOngoingDamage: { value: [{ amount: 5, type: 'fire' }] },
    conditionName: (id: string) => id,
    crypto: { randomUUID: () => `id${++n}` },
  };
  const fn = new Function(...Object.keys(deps), `${code}; return featureTurnPrompts;`)(...Object.values(deps));
  const ps = fn('startOfTurn') as Array<{ kind: string; label: string; group?: string; conditionId?: string; ongoingIndex?: number }>;
  assert.deepEqual(ps.map(p => [p.kind, p.label, p.conditionId ?? p.ongoingIndex]), [
    ['save', 'Start of turn — Font of Life: save vs dazed (one effect)', 'dazed'],
    ['save', 'Start of turn — Font of Life: save vs ongoing 5 fire damage (one effect)', 0],
  ]);
  assert.equal(new Set(ps.map(p => p.group)).size, 1);
  assert.deepEqual(fn('endOfTurn'), []);
  // the seat's resolver: a grouped roll removes the group; a saved ongoing damage takes its start-of-turn damage prompt.
  // 0.8.365 (lane K2): an applied regain / feature option removes its group too (one pick of a printed choice).
  assert.match(VTT, /turnPrompts\.value\.filter\(x => x\.id !== p\.id && !\(p\.group && \(action === 'roll' \|\| \(action === 'apply' && \(p\.kind === 'regain' \|\| p\.kind === 'feature'\)\)\) && x\.group === p\.group\)\)/);
  assert.match(VTT, /\.filter\(x => x\.tokenId \|\| x\.id === p\.id \|\| x\.ongoingIndex !== gone\)/);
});

test('source: the start and end of the seat\'s own turn offer them; second wind and the action point buttons act', () => {
  assert.match(VTT, /turnPrompts\.value\.push\(\.\.\.featureTurnPrompts\('startOfTurn'\)\);\n\s*myOngoingDamage\.value\.forEach/);
  assert.match(VTT, /turnPrompts\.value\.push\(\.\.\.featureTurnPrompts\('endOfTurn'\)\);/);
  // Every second-wind and action-point button goes through the one handler: directly, or through the Your-turn row's
  // onSeatSecondWind / onSeatActionPoint (the layout lane's row), which call it.
  for (const m of VTT.matchAll(/@second-wind="([^"]*)"/g)) assert.match(m[1], /^(onSecondWind\((?:false)?\)|onSeatSecondWind)$/);
  for (const m of VTT.matchAll(/@(?:spend-)?action-point="([^"]*)"/g)) assert.match(m[1], /^(onSpendActionPoint\((?:false)?\)|onSeatActionPoint)$/);
  assert.match(VTT, /function onSeatSecondWind\(\): void \{ void onSecondWind\(\); \}/);
  assert.match(VTT, /function onSeatActionPoint\(\): void \{ onSpendActionPoint\(\); \}/);
  assert.doesNotMatch(VTT, /@second-wind="\(\) => \{ if \(combatResources\.secondWind\(\)\)/);
});
