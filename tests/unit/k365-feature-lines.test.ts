/**
 * 0.8.365 (lane K — "class features that only write a log line"). Texts are the compendium's (local entries, 2026-12-06).
 *
 * A held feature's line is read by the table's one reader (utils/riderEffect readLineEffects, through tableFeatures
 * `readFeatureLine`) at its moment or when pressed, and laid by VttPage `layFeatureLine`: counted on the creatures it
 * names, else a named note with its clock, else its words as the hero's note for the turn — never only a log line. New
 * here, one printed example per moment or sentence kind:
 *   moments  — bloodied (Scales of the Dragon), a critical hit (Penance), a hit (Bone Crusher);
 *   use      — "cause a single enemy … to have" (Lay Bare the Mind), "that causes adjacent enemies to take" (Champion's
 *              Action), a trigger's head (Storm Soul);
 *   reader   — "All enemies adjacent to the target take" (Rattling Arrows) and "Any nonconstruct, non-undead enemy" (Memory
 *              of Cyre) are not the hero; "slowed until the end of its turn" (Fervent Pursuit) is that turn;
 *   note     — "…, but only if that enemy is subject to …" (Burning Blood) is not counted;
 *   self     — saving throws (Dwarven Resurgence, Lord of All Runes), ended conditions (Unfettered Action), temporary hit
 *              points (Draconic Resilience Action), hit points (Radiant Fist's Action), a surge's worth, a healing surge
 *              (Bear's Toughness; not Bestow Grace's), second wind (Blood Moon Hunger);
 *   passive  — "as if it were a staff" (Staff), "spend 2 action points during an encounter" (Inspire by Deed);
 *   trigger  — a compiled trigger's 'triggering' creature is not the hero (Fervent Pursuit);
 *   4a       — Fluid Form's opening sentence is flavor (it was listed as "not automated" on the delve's Start screen);
 *   4b       — the server sends a hybrid half's _BaseClass.
 *
 * Run: node --import tsx --test tests/unit/k365-feature-lines.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  featureMomentsOf, readFeatureLine, featureSelfActsOf, hasSelfActs, tableFeaturesFrom, featureCoverageOf, tableEffectsOf, featureActsOf,
} from '../../packages/client/src/utils/tableFeatures.ts';
import { readLineEffects } from '../../packages/client/src/utils/riderEffect.ts';
import { compileFeature } from '../../packages/shared/src/combat/compileFeature.ts';

const ABIL = { Strength: 16, Constitution: 16, Dexterity: 14, Intelligence: 14, Wisdom: 16, Charisma: 14 };
const one = (name: string, text: string) =>
  tableFeaturesFrom([{ source: { id: name, name, kind: 'classFeature', text }, c: { powers: [], triggers: [] } }], [])[0];
const pick = (r: ReturnType<typeof readFeatureLine>) => r.effects.map(e => [e.who, e.duration, e.conditions ?? null, e.bonuses ?? null, e.resist ?? null, e.counted]);

test('moments: bloodied, a critical hit, a hit — read and counted', () => {
  const scales = featureMomentsOf('The first time you become bloodied during an encounter, you gain a +2 bonus to AC until the end of the encounter.');
  assert.deepEqual(scales.map(m => m.moment), ['bloodied']);
  assert.deepEqual(pick(readFeatureLine(scales[0].body, ABIL)), [['self', 'encounter', null, { ac: 2 }, null, true]]);
  const penance = featureMomentsOf('Whenever you score a critical hit with a divine power, the target is dazed until the end of your next turn.');
  assert.deepEqual([penance[0].moment, penance[0].lead], ['crit', 'Whenever you score a critical hit with a divine power,']);
  assert.deepEqual(pick(readFeatureLine(penance[0].body, ABIL)), [['target', 'untilEndOfNextTurn', ['dazed'], null, null, true]]);
  const bone = featureMomentsOf('Once per round, when you hit a creature with a hammer or a mace, that creature takes a -2 penalty to AC until the end of your next turn.');
  assert.equal(bone[0].moment, 'hit');
  assert.deepEqual(pick(readFeatureLine(bone[0].body, ABIL)), [['target', 'untilEndOfNextTurn', null, { ac: -2 }, null, true]]);
  // A hit-led feature joins the group alone only when it lays something counted.
  assert.ok(one('Penance', 'Whenever you score a critical hit with a divine power, the target is dazed until the end of your next turn.'));
  assert.equal(one('Quiet', 'Whenever you hit with a dagger, you deal 1d6 extra damage.'), undefined);
});

test('use: "cause … to have", "that causes adjacent enemies to take", a trigger\'s head', () => {
  assert.deepEqual(pick(readFeatureLine('Once per encounter, you can use a minor action to cause a single enemy you can see to have vulnerable 5 psychic until the end of the encounter.', ABIL)),
    [['target', 'encounter', null, null, { psychic: -5 }, true]]);
  assert.deepEqual(pick(readFeatureLine('You also flash with radiant light that causes adjacent enemies to take a -1 penalty to all defenses until the start of your next turn.', ABIL)),
    [['target', 'untilStartOfNextTurn', null, { all: -1 }, null, true]]);
  assert.deepEqual(pick(readFeatureLine('If you are hit by an attack, you can end this resistance as an immediate interrupt to gain a +4 power bonus to all defenses until the end of your next turn.', ABIL)),
    [['self', 'untilEndOfNextTurn', null, { all: 4 }, null, true]]);
});

test('the shared reader: "All enemies adjacent to the target", "Any nonconstruct, non-undead enemy", "until the end of its turn"', () => {
  const r = readLineEffects('All enemies adjacent to the target take a -2 penalty to attack rolls until the end of your next turn.', { line: 'effect', abilities: ABIL });
  assert.deepEqual(r.effects.map(e => [e.who, e.bonuses]), [['target', { attack: -2 }]]);
  const c = readLineEffects('Any nonconstruct, non-undead enemy adjacent to you takes a -2 penalty to attack rolls and all defenses (save ends).', { line: 'effect', abilities: ABIL });
  assert.equal(c.effects[0].who, 'target');
  const f = readLineEffects('That enemy is slowed until the end of its turn.', { line: 'sustain', abilities: ABIL });
  assert.deepEqual(f.effects.map(e => [e.who, e.duration, e.whoseTarget, e.conditions]), [['target', 'untilEndOfYourTurn', true, ['slowed']]]);
});

test('note: a number that holds "only if" is not counted', () => {
  const r = readFeatureLine('Each enemy within 10 squares of you takes ongoing 10 fire damage (save ends), but only if that enemy is subject to an effect that a save can end.', ABIL);
  assert.equal(r.counted, false);
  assert.equal(r.effects.length, 1);
});

test('the hero\'s own numbers: saves, ended conditions, temporary hit points, hit points, a surge, second wind', () => {
  assert.deepEqual(featureSelfActsOf('You make a saving throw against each effect on you that a save can end.'), { saves: 'each' });
  assert.deepEqual(featureSelfActsOf('Once per round, when you change your rune state on your turn, you or one adjacent ally can make a saving throw.'), { saves: 'one' });
  assert.deepEqual(featureSelfActsOf('Any effects that daze, restrain, slow, or immobilize you end.'), { ends: ['dazed', 'restrained', 'slowed', 'immobilized'] });
  assert.deepEqual(featureSelfActsOf('You also gain a number of temporary hit points equal to one-half your level.', ABIL, 12), { tempHp: 6 });
  assert.deepEqual(featureSelfActsOf('You regain 15 hit points. Until the end of your next turn, your attacks deal extra radiant damage equal to your Wisdom modifier.'), { heal: 15 });
  assert.deepEqual(featureSelfActsOf('You regain hit points as if you had spent a healing surge and gain a +2 bonus to all defenses until the start of your next turn.'), { surgeHeal: true });
  assert.deepEqual(featureSelfActsOf('You can also spend a healing surge.'), { surge: true });
  assert.equal(featureSelfActsOf('When any ally within 20 squares of you drops to 0 hit points or fewer, you can spend a healing surge as an immediate interrupt. You regain no hit points from spending the surge, but the ally regains hit points as if he or she had spent a healing surge.').surge, undefined);
  assert.deepEqual(featureSelfActsOf('When you reduce an enemy to 0 hit points with a melee or a close attack, you can use your second wind as a free action.'), { secondWind: true });
  assert.equal(hasSelfActs({}), false);
});

test('the group: a standing permission is passive; a pressed feature lays its use; coverage', () => {
  assert.equal(one('Staff', 'You can use a longsword as if it were a staff.'), undefined);
  assert.equal(one('Inspire by Deed', 'You can spend 2 action points during an encounter, instead of only 1.'), undefined);
  const lay = one('Lay Bare the Mind', 'Once per encounter, you can use a minor action to cause a single enemy you can see to have vulnerable 5 psychic until the end of the encounter.');
  assert.equal(featureCoverageOf(lay, ABIL), 'lays');
  const seek = one('Seeker of Foes', 'Once per encounter as a move action, you can teleport to a space adjacent to any creature that you can see.');
  assert.equal(seek?.use, 'Once per encounter as a move action, you can teleport to a space adjacent to any creature that you can see.');
  // 0.8.365 (lane K2): pressing it arms the teleport (utils/tableFeatures featureActsOf — a move grant), no longer only a note.
  assert.equal(featureCoverageOf(seek, ABIL), 'lays');
  assert.equal(featureCoverageOf(one('Unfettered Action', 'When you spend an action point to take an extra action, any effects that daze, restrain, slow, or immobilize you end.'), ABIL), 'acts');
});

test('a compiled trigger\'s triggering creature is not the hero (Fervent Pursuit)', () => {
  assert.deepEqual(tableEffectsOf([{ kind: 'condition', condition: 'slowed', duration: 'thisTurn', who: 'triggering' }], 'self'), [{ conditionId: 'slowed', who: 'target', duration: 'untilEndOfNextTurn' }]);
  const f = one('Fervent Pursuit', 'When you hit an enemy with an opportunity attack, that enemy is slowed until the end of its turn.');
  assert.equal(f?.moments?.[0].moment, 'hit');
});

test('4a: Fluid Form\'s opening sentence is flavor, not "not automated"', () => {
  const c = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_3507', name: 'Fluid Form', kind: 'classFeature', text: 'Your ability to switch between chaotic forms allows you a unique balance between beast form and humanoid form. Choose a 1st-level at-will attack power that you know. That power gains the beast form keyword while you are in beast form.' },
    { level: 16, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 18, cha: 10 } });
  assert.deepEqual(c.notAutomated, []);
});

test('4b: the server sends a Hybrid Class half\'s _BaseClass (the client derivation is the fallback)', () => {
  const src = readFileSync('packages/server/src/services/interpreter.ts', 'utf8');
  const body = src.slice(src.indexOf('function mapRow('), src.indexOf('function mapRow(') + 3000);
  assert.match(body, /row\.element_type === 'Hybrid Class' && row\.specifics\?\.\['_BaseClass'\]\) classSpecifics\['_BaseClass'\] = row\.specifics\['_BaseClass'\]/);
});

// ── the table's side (VttPage), run from its own source ─────────────────────────────────────────────────────────────
const VTT = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const AST = ts.createSourceFile('VttPage.ts', VTT.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1], ts.ScriptTarget.Latest, true);
const decl = (name: string) => { const n = AST.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name); assert(n, name); return n.getText(AST); };
const transpile = (src: string) => ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function table(feature: ReturnType<typeof one>, tokens: Array<Record<string, unknown>>) {
  const me = tokens[0];
  const added: unknown[][] = []; const logs: string[] = []; const prompts: Array<Record<string, unknown>> = [];
  const deps = {
    isProving: { value: false }, tableFeatures: { features: { value: [feature] } },
    selectedCharacterToken: () => me, myToken: { value: me }, selectedCharName: { value: me.name },
    normalizeBuild: () => ({ level: 11 }), playerBuild: { value: {} }, applyLevelScaling: (t: string) => t,
    readFeatureLine, featureSelfActsOf, hasSelfActs, featureActsOf, playerAbilities: { value: ABIL },
    effectsTokens: { value: [] }, store: { tokens, tokensOnActiveFloor: () => tokens }, adjacentEnemiesOf: () => tokens.slice(1),
    lineAllies: () => [], isPartyToken: (t: Record<string, unknown>) => !!t.characterId,
    isDm: { value: true }, tokenSync: { mayWrite: () => true }, laidByKey: new Map(),
    tokenEffects: { addCondition: async (...a: unknown[]) => { added.push([(a[0] as { id: string }).id, ...a.slice(1)]); }, addOngoing: async () => {} },
    combatResources: { hasCondition: () => false, activeConditions: { value: [] } }, myOngoingDamage: { value: [] }, persistLiveState: () => {},
    turnPrompts: { value: prompts }, conditionName: (s: string) => s, crypto,
    relayEffectTo: async () => 'sent', customEffectId: (s: string) => `custom:${s.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, engine: null, tokenViewAsDm: { value: false },
    logDoorEvent: async (m: string) => { logs.push(m); },
  };
  const code = transpile(['featureMomentsAt', 'featureTargetsFor', 'featureSavePrompts', 'layFeatureLine', 'offerAttackFeatureMoments',
    'lineEffectWords', 'lineConditionDuration', 'landLineOnToken'].map(decl).join('\n') + '\nconst offeredAttackMoments = new WeakSet();');
  const fns = new Function(...Object.keys(deps), `${code}; return { layFeatureLine, offerAttackFeatureMoments };`)(...Object.values(deps));
  return { ...fns, added, logs, prompts };
}

test('table: a line the reader finds nothing in is the hero\'s named note for this turn, not a log line', async () => {
  const me = { id: 'h', name: 'Hero', characterId: 'c', x: 0, y: 0 };
  // 0.8.365 (lane K2): Seeker of Foes now arms its teleport; a line the reader still finds nothing in stands in.
  const seek = one('Trickster\'s Disposition', 'Once per day, you can tell the DM to treat the result of a d20 roll he just made as a 1. No rerolls are possible.')!;
  const t = table(seek, [me]);
  t.layFeatureLine(seek, seek.use, seek.name, me, null);
  await Promise.resolve();
  assert.equal(t.added.length, 1);
  assert.deepEqual([t.added[0][0], t.added[0][2], (t.added[0][5] as { label: string }).label], ['h', { type: 'untilEndOfNextTurn', whose: 'h', count: 0 }, 'Trickster\'s Disposition']);
  assert.match(t.logs[0], /^Trickster's Disposition: Hero \(a note for this turn\) — /);
});

test('table: a critical hit offers Penance with the creature hit; Apply\'s line dazes it', async () => {
  const me = { id: 'h', name: 'Hero', characterId: 'c', x: 0, y: 0 };
  const orc = { id: 'o', name: 'Orc', x: 1, y: 0 };
  const pen = one('Penance', 'Whenever you score a critical hit with a divine power, the target is dazed until the end of your next turn.')!;
  const t = table(pen, [me, orc]);
  t.offerAttackFeatureMoments({ targets: [{ tokenId: 'o', hit: true, attackRoll: { isCritical: true } }] }, me);
  assert.deepEqual(t.prompts.map(p => [p.kind, (p.feature as { targetIds: string[] }).targetIds]), [['feature', ['o']]]);
  t.layFeatureLine(pen, (t.prompts[0].feature as { body: string }).body, 'Penance (on a critical hit)', me, [orc]);
  await Promise.resolve();
  assert.deepEqual(t.added.map(a => [a[0], a[1], a[2]]), [['o', 'dazed', { type: 'untilEndOfNextTurn', whose: 'h' }]]);
  assert.doesNotMatch(VTT, /noted in the log — apply what it does by hand/);
});
