/**
 * 0.8.369 — o7TiR8HM: a user's warden daily form at a campaign table gives a bonus to AC for as long as the form lasts
 * (one more with Mark of Warding), and nothing reached their token. Earlier: UtnQLLbf (0.8.362) taught the ENGINE the
 * feat's +1; the table by hand never read the compiled card, never laid an effect-only card's own side, and its line
 * reader skips a sentence whose clock is the form's.
 *
 * The table now reads the card with the engine's compiler (utils/powerOwnEffects) and lays the user's and allies' side
 * from it. Stand-in cards below use invented names in the printed shape; the feat sentence is the one line the flag reads.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileOwnCard, ownSideEffects, notYetRead, boostLineDefenses, powerDefenseBonusBoost, type OwnCard } from '../../packages/client/src/utils/powerOwnEffects.ts';
import { readLineEffects } from '../../packages/client/src/utils/riderEffect.ts';
import { compileFeature } from '../../packages/shared/src/combat/compileFeature.ts';
import { encounter, monster, pc, runner } from '../../packages/shared/tests/combat/harness.ts';
import type { AbilityKey, PowerDef } from '../../packages/shared/src/combat/types.ts';

const ABIL = { Strength: 18, Constitution: 16, Dexterity: 10, Intelligence: 10, Wisdom: 14, Charisma: 10 };
const AB = { str: 18, con: 16, dex: 10, int: 10, wis: 14, cha: 10 } as Record<AbilityKey, number>;
// The feat sentence the engine's flag reads (shared defenseBoostFlags1129), on an invented feat.
const WARD_FEAT = compileFeature({ id: 'feat-test-ward', name: 'Test Warding Sigil', kind: 'feat', hasBuilderRules: false, level: null,
  text: 'Whenever one of your powers grants a bonus to a defense, increase that bonus by 1.' } as never,
{ level: 5, abilities: AB, className: 'warden' } as never);
const FLAGS = WARD_FEAT.features ?? [];

const card = (over: Partial<OwnCard>): OwnCard => ({ id: 'pw-test', name: 'Form of the Frost Test', usage: 'Daily', actionType: 'Minor Action',
  attackType: 'Personal', rangeLine: 'Personal', keywords: ['Polymorph', 'Primal'], className: 'Warden', ...over });
const FORM = card({ effectLine: 'You assume the guardian form of the frost test until the end of the encounter. While you are in this form, you gain a +1 bonus to AC and resist 5 cold. In addition, each square within 2 squares of you, wherever you move, is difficult terrain for your enemies.' });
const read = (c: OwnCard, flags: string[] = []) => ownSideEffects(compileOwnCard(c, { level: 5, abilities: ABIL }), { abilities: ABIL, ownerFlags: flags });

test('the feat sentence compiles to the engine\'s standing flag', () => {
  assert.deepEqual(FLAGS, ['powerDefenseBonusUp:1']);
  assert.equal(powerDefenseBonusBoost(2, FLAGS), 1);
  assert.equal(powerDefenseBonusBoost(-2, FLAGS), 0, 'a penalty is never raised');
  assert.equal(powerDefenseBonusBoost(2, []), 0);
});

test('o7TiR8HM: a form\'s "+1 bonus to AC and resist 5" lands on the user for as long as the form lasts', () => {
  const r = read(FORM);
  assert.equal(r.effects.length, 1, JSON.stringify(r));
  const e = r.effects[0];
  assert.equal(e.who, 'self');
  assert.equal(e.duration, 'encounter');
  assert.equal(e.until, 'until the form ends');
  assert.deepEqual(e.bonuses, { ac: 1 });
  assert.deepEqual(e.resist, { cold: 5 });
  assert.equal(r.auras.length, 0, 'the "wherever you move" squares are not compiled (a grammar gap, reported) — no aura is guessed');
});

test('o7TiR8HM: with the feat the AC bonus is one higher — the same number the engine lays', () => {
  const e = read(FORM, FLAGS).effects[0];
  assert.deepEqual(e.bonuses, { ac: 2 });
  assert.equal(e.boosted, 1);
  assert.match(e.text, /\+1 to the defence bonus/);
  // The engine, given the same compiled card and the same flag: its defence bonus condition on the hero.
  const def = compileOwnCard(FORM, { level: 5, abilities: ABIL }) as unknown as PowerDef;
  for (const [features, want] of [[FLAGS, 2], [[], 1]] as const) {
    const run = runner(encounter({ combatants: [
      pc('hero', { name: 'Hero', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 60, abilities: AB, features: [...features], powers: [def] }),
      monster('foe', { name: 'Foe', pos: { x: 9, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
    ] }));
    run.start();
    run.do({ type: 'UsePower', actorId: 'hero', powerId: def.id, targetIds: [] });
    const engineAc = run.at('hero').conditions.filter(c => c.kind === 'defenseBonus').map(c => c.data?.value);
    assert.deepEqual(engineAc, [want], `engine with ${features.length ? 'the feat' : 'no feat'}`);
    const table = read(FORM, [...features]).effects[0].bonuses?.ac;
    assert.equal(table, want, 'the table lays what the engine lays');
  }
});

test('a stance: the user\'s attack bonus, and "you and each ally within 5 squares" on all defences (raised by the feat)', () => {
  const r = read(card({ name: 'Test Banner Stance', keywords: ['Martial', 'Stance'], className: 'Warlord',
    effectLine: 'You assume the test banner stance. Until the stance ends, you gain a +2 power bonus to attack rolls and you and each ally within 5 squares of you gain a +1 power bonus to all defenses.' }), FLAGS);
  const self = r.effects.find(e => e.who === 'self');
  const both = r.effects.find(e => e.who === 'selfAndAllies');
  assert.deepEqual(self?.bonuses, { attack: 2 });
  assert.equal(self?.until, 'until the stance ends');
  assert.deepEqual(both?.bonuses, { all: 2 });
  assert.equal(both?.reach, 5);
});

test('a utility\'s clock and allies; a penalty and a bonus that holds only sometimes are not counted', () => {
  const r = read(card({ name: 'Test Rally', usage: 'Encounter', keywords: ['Martial'], className: 'Warlord',
    effectLine: 'Until the end of your next turn, you and each ally within 5 squares of you gain a +2 power bonus to Will.' }), FLAGS);
  assert.equal(r.effects[0].duration, 'untilEndOfNextTurn');
  assert.deepEqual(r.effects[0].bonuses, { will: 3 });
  const against = read(card({ name: 'Test Guard', usage: 'Encounter', effectLine: 'You gain a +2 bonus to AC against opportunity attacks until the end of your next turn.' }), FLAGS);
  assert.equal(against.effects.length, 0, JSON.stringify(against));
});

test('one ally is the ally the user picks — never a guess', () => {
  const r = read(card({ name: 'Test Shield Word', usage: 'Encounter', attackType: 'Ranged', rangeLine: 'Ranged 5', target: 'One ally',
    effectLine: 'The target gains a +2 power bonus to AC until the end of your next turn.' }));
  assert.equal(r.effects.length, 1, JSON.stringify(r));
  assert.equal(r.effects[0].who, 'allies');
  assert.equal(r.effects[0].pick, true);
  assert.deepEqual(r.effects[0].bonuses, { ac: 2 });
});

test('a stance\'s aura is offered as an area that follows its user', () => {
  const r = read(card({ name: 'Test Cinder Stance', keywords: ['Primal', 'Stance'], effectLine: 'You assume the test cinder stance. Until the stance ends, you gain an aura 1. Any enemy that ends its turn within the aura takes 3 damage.' }));
  assert.deepEqual(r.auras.map(a => a.radius), [1]);
});

test('the compiled reading adds only what the line reader did not lay; the line reader\'s own defence bonus is raised by the feat', () => {
  const text = 'You gain a +2 power bonus to AC and resist 5 fire until the end of your next turn.';
  const line = readLineEffects(text, { line: 'effect', abilities: ABIL }).effects;
  const compiled = read(card({ name: 'Test Ember Guard', usage: 'Encounter', effectLine: text })).effects;
  assert.ok(line.some(e => e.who === 'self' && e.bonuses?.ac === 2), JSON.stringify(line));
  const extra = notYetRead(compiled, line);
  assert.ok(!extra.some(e => e.bonuses?.ac), 'the AC the line reader laid is not laid twice');
  const boosted = boostLineDefenses(line.find(e => e.who === 'self')!, FLAGS);
  assert.equal(boosted.bonuses?.ac, 3);
  const target = readLineEffects('The target takes a -2 penalty to AC until the end of your next turn.', { line: 'hit', abilities: ABIL }).effects[0];
  assert.deepEqual(boostLineDefenses(target, FLAGS), target, "the target's side is never raised");
});

// ── 0.8.369 review ──────────────────────────────────────────────────────────────────────────────────────────────────
test('review Q3: a bonus limited to the next roll, a kind of target or a state is never laid as a counted number', () => {
  // "your next attack roll" compiles to a one-use modifier: not laid (the roll that spends it is the engine's to judge).
  assert.equal(read(card({ name: 'Test Keen Eye', usage: 'Encounter', effectLine: 'You gain a +2 power bonus to your next attack roll before the end of your next turn.' })).effects.length, 0);
  // "while you are bloodied" compiles to a predicate: not laid.
  assert.equal(read(card({ name: 'Test Blood Surge', effectLine: 'Until the end of the encounter, you gain a +3 power bonus to damage rolls while you are bloodied.' })).effects.length, 0);
  // "until you move" compiles to an event clock: a note that names the number, counted by hand.
  const ev = read(card({ name: 'Test Ember Mark', usage: 'Encounter', effectLine: 'You gain a +2 power bonus to attack rolls until you move.' })).effects;
  assert.equal(ev.length, 1, JSON.stringify(ev));
  assert.equal(ev[0].counted, false);
  assert.equal(ev[0].bonuses, undefined, 'nothing the table adds to a roll');
  assert.deepEqual(ev[0].byHand, { attack: 2 });
  assert.match(ev[0].text, /\+2 attack .*count it by hand/);
  // The note goes through notYetRead (an attack's result), unless the line reader already laid that number.
  assert.equal(notYetRead(ev, []).length, 1);
  assert.equal(notYetRead(ev, [{ line: 'effect', who: 'self', duration: 'encounter', counted: true, text: 'x', bonuses: { attack: 2 } }]).length, 0);
});

test('review Q4: two entries of one card on the same creature get different condition ids (one never replaces the other)', async () => {
  const { customEffectId } = await import('../../packages/client/src/utils/tableRelay.ts');
  const name = 'Form of the Twin Ward Test Long Name';
  const r = read(card({ name, effectLine: 'You assume the twin ward form until the end of the encounter. While you are in this form, you gain a +1 bonus to all defenses, and you and each ally within 2 squares of you gain resist 5 fire.' }));
  assert.equal(r.effects.length, 2, JSON.stringify(r));
  // VttPage landLineOnToken's id: the label and the note's first 40 characters.
  const ids = r.effects.map(e => customEffectId(`${name} ${e.text.slice(0, 40)}`));
  assert.notEqual(ids[0], ids[1]);
  // The same card used again makes the same ids: the second use replaces the first (useTokenEffects addCondition).
  const again = read(card({ name, effectLine: 'You assume the twin ward form until the end of the encounter. While you are in this form, you gain a +1 bonus to all defenses, and you and each ally within 2 squares of you gain resist 5 fire.' }));
  assert.deepEqual(again.effects.map(e => customEffectId(`${name} ${e.text.slice(0, 40)}`)), ids);
});

test('review Q2: the attack result\'s older self-defence parser stands down when the result\'s own lines carry that number', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /if \(carried && Object\.keys\(bonuses\)\.some\(k => carried\(k\)\)\) return;/);
  assert.match(vtt, /applySelfDefenseBuff\(attackerTok, fields\['Hit'\] \?\? power\.hitLine, power\.name, ownLinesCarry\(res, 'hit'\)\)/);
  assert.match(vtt, /applySelfDefenseBuff\(attackerTok, fields\['Effect'\] \?\? power\.effectLine, power\.name, ownLinesCarry\(res, 'effect'\)\)/);
});

test('no power, feat or id is named in the reader', () => {
  const src = readFileSync(new URL('../../packages/client/src/utils/powerOwnEffects.ts', import.meta.url), 'utf8')
    .split('\n').filter(l => !/^\s*(\*|\/\/|\/\*\*)/.test(l)).join('\n');
  assert.doesNotMatch(src, /Warding|Herald|ID_FMP|Form of/);
});

test('page wiring: an effect-only card, a template-placed card and an attack all lay the user\'s side from the compiled card', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /ownLanded = landCardOwnSide\(power, powerDetailMap\.value\.get\(power\.id\)\?\.fields \?\? \{\}, selectedCharacterToken\(\) \?\? myToken\.value \?\? null, null\);/);
  assert.match(vtt, /landCardOwnSide\(power, powerDetailMap\.value\.get\(power\.id\)\?\.fields \?\? \{\},\s*store\.tokens\.find\(t => t\.id === s\.attackerId\)/);
  assert.match(vtt, /if \(own\) addCompiledOwnSide\(res, power\.name, own\.byLine, tableFeatures\.standingFlags\.value\);/);
  assert.match(vtt, /const extra: LineHitEffect\[\] = notYetRead\(byLine\[line\], read\)/);
  assert.match(vtt, /const r = list\.length \? landOwnLines\(null, actor, \{ list, picked \}\) : \{ received: 0, missed: \[\] as string\[\] \};/);
  assert.match(vtt, /anchorTokenId: actor\.id, auraRadius: a\.radius,/);
  const feats = readFileSync(new URL('../../packages/client/src/composables/useTableFeatures.ts', import.meta.url), 'utf8');
  assert.match(feats, /const standingFlags = computed\(\(\): string\[\] => \[\.\.\.new Set\(compiled\.value\.flatMap\(x => x\.c\.features \?\? \[\]\)\)\]\);/);
});

test('review F4: a line nobody was picked for is said on screen; "on the token" is said only when something landed', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /out\.missed\.push\(h\.text\); continue; \}/);
  assert.match(vtt, /out\.received \+= recipients\.length;/);
  assert.match(vtt, /toast\.warn\(`\$\{power\.name\}: \$\{r\.missed\.join\('; '\)\} — not laid: no ally was picked\./);
  assert.match(vtt, /return r\.received > 0 \|\| auras > 0 \? 'landed' : 'none';/);
  assert.match(vtt, /: ownLanded === 'landed'\s*\? `\$\{power\.name\} used — what it gives is on the token \(see the log\)\.`/);
});

test('review F6: the note says its end once; the log says "gains"; the token tip shows the numbers', async () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  const src = vtt.slice(vtt.indexOf('function endsWords('), vtt.indexOf('function lineConditionDuration('));
  const endsWords = new Function(`${src.replace(/\(text: string, until: string \| null \| undefined\): string/, '(text, until)')}; return endsWords;`)() as (t: string, u?: string | null) => string;
  assert.equal(endsWords('You, until the form ends (+1 AC)', 'until the form ends'), '');
  assert.equal(endsWords('The target is slowed', 'until you move'), ' — ends when you move');
  const fx = readFileSync(new URL('../../packages/client/src/composables/useTokenEffects.ts', import.meta.url), 'utf8');
  // 0.8.371: the line is built once for the DM and once for the players (a kept zone name: `publicLabel`).
  assert.match(fx, /\? `\$\{token\.name\} gains \$\{n\}/);
  assert.match(fx, /const line = say\(name, source\);/);
  const { conditionNumbers } = await import('../../packages/client/src/utils/conditionTiming.ts');
  assert.equal(conditionNumbers({ bonuses: { ac: 2 }, resist: { cold: 5 } }), '+2 AC, resist 5 cold');
  assert.equal(conditionNumbers({ bonuses: { all: -2, attack: 1 }, regeneration: 3 }), '-2 defenses, +1 attack, regeneration 3');
  assert.equal(conditionNumbers({}), '');
  assert.match(vtt, /const nums = conditionNumbers\(c as Parameters<typeof conditionNumbers>\[0\]\);/);
});

test('review F7: a hero card\'s Sustain line is worked out on the DM\'s screen too', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /return \(heroCard \? zoneTextForOwner\(text, level, playerAbilities\.value\) : text\)\.slice\(0, 600\);/);
  assert.match(vtt, /sustainLineOf\(payload\.fields, zoneLevel, heroCard\)/);
});
