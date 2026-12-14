/**
 * 0.8.351 (lane O-FLOW-UX): the delve flow leftovers — OWED-1105 item 20 (U-FLOW 1103 items 3, 5–12 "Gap", P-PRINT
 * item 9) and T-TOUCH 1105's open layout question.
 *
 *  1. a phone's room card folds to one line in a fight; the notes fold; the banner sits above both
 *  2. a partner's rest is one sentence in the log
 *  3. traps and hazards are legend rows (never one the map hides)
 *  4. the target pane opens to LOOK at any creature; temp HP on both sides; item and companion cards itemise their bonus
 *  5. tablet widths scale the initiative column and the power rail; the phone list fits the screen
 *  7. an area attack's rows each carry their own parts (the real engine's events through the real feed arms)
 *  8. the map pick docks at the top edge on a phone, in the corner on a desktop, and the choice is remembered
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  echoOfRest, isRestEcho, legendTrapRows, pickDockPlace, pickDockToggleLabel, readPickDockPref, REST_ECHO_MS,
  rollPartsFor, roomCardFolds, roomFoldLine, squareRows, togglePickDock, trapKnown,
} from '../../packages/client/src/components/proving/flowUx1105.ts';
import {
  creatureNowFromView, damageFate, itemiseAttackTerms, legendInPlay, MAP_LEGEND, newFeedResult, noteDamageRoll, payRow, relineRoll,
  rowForDamage, type DamageRollPart, type FeedResult,
} from '../../packages/client/src/components/proving/engineUi.ts';
import { attackRollBreakdown } from '../../packages/client/src/utils/statBreakdowns.ts';
import { itemAttackParts, levelPlusParts, withAttackParts } from '../../packages/shared/src/combat/attackParts.ts';
import { compileItemPower } from '../../packages/shared/src/combat/compileItemPower.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import type { PowerDef, TriggerDef } from '../../packages/shared/src/combat/types.ts';
import { encounter, monster, pc, power, runner } from '../../packages/shared/tests/combat/harness.ts';

const src = (p: string): string => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');
const vtt = src('pages/VttPage.vue');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

// ── 1. The phone's fight layout ─────────────────────────────────────────────────────────────────────────────────────

test('the room card folds on a phone in a fight only, and its one line says room, round and whose turn', () => {
  assert.equal(roomCardFolds(true, 'combat'), true);
  assert.equal(roomCardFolds(true, 'surprise'), true);
  assert.equal(roomCardFolds(true, 'exploration'), false, 'exploring: the card is the guide, whole');
  assert.equal(roomCardFolds(false, 'combat'), false, 'a desktop keeps the whole card');
  assert.equal(roomFoldLine({ currentRoom: 2, round: 1, phase: 'combat', myTurn: true, actingName: null, foesLeft: 3 }), 'Room 2/3 · Round 1 · Your turn · 3 foes');
  assert.equal(roomFoldLine({ currentRoom: 3, round: 4, phase: 'combat', myTurn: false, actingName: 'Kuo-Toa Mad One', foesLeft: 1 }), 'Room 3/3 · Round 4 · Kuo-Toa Mad One acting · 1 foe');
  assert.equal(roomFoldLine({ currentRoom: 1, round: 0, phase: 'surprise', myTurn: false, actingName: null, turnHeroName: 'Ash' }), "Room 1/3 · Surprise · Ash's turn");
});

test('the folded card keeps Center and End turn one tap away; the notes fold; the banner rides above them', () => {
  const hud = src('components/proving/ProvingRunHud.vue');
  const folded = hud.slice(hud.indexOf("model.state === 'active' && folded"), hud.indexOf('<!-- ── Active ── -->'));
  assert.match(folded, /emit\('center'\)/);
  assert.match(folded, /hudShowsEndTurn\(\{ phone: compact === true, myTurn: model\.myTurn, inCombat \}\)[\s\S]*emit\('end-turn'\)/);
  assert.match(folded, /data-testid="delve-room-fold"/);
  // 0.8.361 (Qbz3Peae): the fold is the player's choice on any screen; a phone's fight still starts folded.
  assert.match(hud, /watch\(autoFold, \(on\) => \{ if \(on\) foldChoice\.value = null; \}\)/, 'every fight starts folded');
  assert.match(hud, /const folded = computed\(\(\) => foldChoice\.value \?\? autoFold\.value\)/, 'the choice wins, the rule is the default');
  assert.equal(roomFoldLine({ currentRoom: 3, round: 2, phase: 'ended', myTurn: false, actingName: null }), 'Room 3/3 · Run over');
  assert.equal(roomFoldLine({ currentRoom: 1, round: 0, phase: 'exploration', myTurn: true, actingName: null, foesLeft: 2 }), 'Room 1/3 · Exploring');
  const notes = src('components/proving/PlayableNotesPanel.vue');
  assert.match(notes, /const folded = computed\(\(\) => props\.compact === true && !open\.value\)/);
  assert.match(vtt, /<PlayableNotesPanel\s+:notes="playableNoteList"\s+:compact="isPhoneViewport"/);
  assert.match(vtt, /'vtt-canvas-wrap--notes': isProving && isPhoneViewport && playableNoteList\.length > 0/);
  assert.match(vtt, /\.vtt-canvas-wrap--notes \{ --delve-notes-h: 42px; \}/);
  const pab = src('components/proving/ProvingActionBanner.vue');
  // 0.8.351 (O-ROUTE-UX): and above the folded Targets line (--delve-targets-h).
  assert.match(pab, /bottom: calc\(56px \+ var\(--delve-notes-h, 0px\) \+ var\(--delve-targets-h, 0px\)\);/);
  assert.match(pab, /\.pab\.pab--flash \.pab-actions \{ flex-basis: auto;/, "a flash's Skip sits beside the text on a phone");
});

test("T-TOUCH's live measurement is untouched: Center still frames inside mapOpenRect's strip", () => {
  assert.match(script, /function mapOpenRect\(\): ScreenRect \| null \{/);
  assert.match(script, /const rect = mapOpenRect\(\);\s*\n\s*const foes = /);
});

// ── 2. A rest is one sentence ───────────────────────────────────────────────────────────────────────────────────────

test("a partner's rest: the host's campaign-log line and the engine's note are echoes of the Rested entry", () => {
  assert.ok(isRestEcho('The party catches its breath — each hero says how many healing surges to spend; encounter powers return.'));
  assert.ok(isRestEcho('The party takes a short rest - each hero says how many healing surges to spend'));
  assert.ok(isRestEcho('The party takes a short rest.'));
  assert.ok(!isRestEcho('Borin takes a short breather.'));
  assert.ok(!isRestEcho(null));
  assert.ok(echoOfRest(1_000_000 + 4_000, [1_000_000]), 'a partner tab a few seconds behind');
  assert.ok(!echoOfRest(1_000_000 + REST_ECHO_MS + 1, [1_000_000]), 'the next break is a different rest');
  const panel = src('components/vtt/SessionLogPanel.vue');
  assert.match(panel, /const restTimes = \(props\.combatEntries \?\? \[\]\)\.filter\(c => c\.kind === 'rest'\)\.map\(c => c\.ts\);/);
  assert.match(panel, /if \(restTimes\.length && isRestEcho\(e\.message\) && echoOfRest\(ts\(e\.timestamp\), restTimes\)\) continue;/);
  assert.match(panel, /if \(e\.kind === 'note' && restTimes\.length && isRestEcho\(e\.note\) && echoOfRest\(e\.ts, restTimes\)\) continue;/);
  // The host still writes the line (a log without the engine's entry keeps it): only the panel folds it.
  assert.match(src('composables/useDelveRun.ts'), /deps\.log\('The party catches its breath/);
});

// ── 3. Traps in the legend ──────────────────────────────────────────────────────────────────────────────────────────

test('traps are legend rows: a hazard always, a trap once spotted, sprung or disarmed — never a hidden one', () => {
  const traps = [
    { id: 'pit', name: 'Pit Trap', kind: 'trap' as const },
    { id: 'spot', name: 'Dart Trap', kind: 'trap' as const, revealed: true },
    { id: 'gone', name: 'Scything Blade', kind: 'trap' as const, sprung: true },
    { id: 'safe', name: 'Glyph', kind: 'trap' as const, revealed: true, proving: { disarmed: true } },
    { id: 'fog', name: 'Doomspore Cloud', kind: 'hazard' as const },
  ];
  assert.equal(trapKnown(traps[0]), false);
  const rows = legendTrapRows(traps);
  assert.deepEqual(rows.map(r => r.id), ['spot', 'gone', 'safe', 'fog'], 'the unspotted pit is not named');
  assert.match(rows[0].meaning, /^Spotted/);
  assert.match(rows[1].meaning, /^Sprung/);
  assert.match(rows[2].meaning, /^Disarmed/);
  assert.match(rows[3].meaning, /hazard/i);
  assert.equal(rows[0].swatch, '#d93a2b');
  assert.equal(rows[3].swatch, '#e67e22');
  const l = legendInPlay(['difficult'], ['trap', 'hazard']);
  assert.deepEqual(l.inPlay.map(x => x.label), ['Difficult', 'Door tag / OPEN pill', 'Ring on a token', 'Trap', 'Hazard']);
  assert.equal(l.inPlay.length + l.elsewhere.length, MAP_LEGEND.length);
  assert.deepEqual(legendInPlay(['difficult']).inPlay.map(x => x.label), ['Difficult', 'Door tag / OPEN pill', 'Ring on a token'], 'no trap known: the kind folds away');
  assert.match(script, /const known = store\.traps\.filter\(trapKnown\);/);
});

// ── 4. The target pane any time; temp HP both sides; item and companion terms ───────────────────────────────────────

test('the target pane opens to look at a creature with nothing primed and nothing marked', () => {
  assert.match(vtt, /v-if="isProving && provingTargetModel && \(provingTargetModel\.power \|\| provingTargetModel\.targets\.length > 0 \|\| provingLookCard\)"/);
  assert.match(vtt, /:lookables="provingLookables"\s+@look="provingLook"/);
  assert.match(script, /const lookItem = provingLookMenuItem\(hitToken\);/, 'a long press / right click on a token: Look at');
  assert.match(script, /targetsOpen: \(\) => !!provingLookCard\.value \|\|/, 'the tablet tabs open the Targets tab for a look');
  const panel = src('components/proving/EngineTargetPanel.vue');
  assert.match(panel, /const lookCard = computed\(\(\) => \(props\.look && !props\.model\.targets\.some\(t => t\.id === props\.look!\.id\) \? props\.look : null\)\);/);
  assert.match(panel, /data-testid="creature-now"/);
  assert.match(panel, /emit\('mark', lookCard\.id\)/);
});

test("temporary hit points reach the other side's view, and the card shows them", () => {
  const r = runner(encounter({ combatants: [pc('hero', {}), monster('ogre', { pos: { x: 3, y: 2, elev: 0 } })] }));
  r.start();
  r.state.combatants.ogre.tempHp = 7;
  const party = view(r.state, 'party');
  const ogre = party.combatants.find(c => c.id === 'ogre')!;
  assert.equal(ogre.tempHp, 7, 'the log already says "gains 7 temporary hit points"');
  assert.equal(ogre.hp, undefined, 'the hit points themselves stay hidden');
  const now = creatureNowFromView(ogre, () => null);
  assert.equal(now.tempHp, 7);
  r.state.combatants.ogre.tempHp = 0;
  assert.equal(view(r.state, 'party').combatants.find(c => c.id === 'ogre')!.tempHp, undefined);
});

test('item powers itemise their bonus: ability, half level, the printed number, an enhancement — only when it adds up', () => {
  const ctx = { level: 12, abilities: { str: 18, con: 10, dex: 14, int: 10, wis: 10, cha: 10 } };
  assert.deepEqual(itemAttackParts('Strength + 2 vs. AC', null, ctx), [
    { label: 'Str modifier', value: 4 }, { label: 'half level', value: 6 }, { label: 'the card’s printed bonus', value: 2 },
  ]);
  assert.deepEqual(itemAttackParts('your level + 4 vs. Will', null, ctx), [{ label: 'your level', value: 12 }, { label: 'the card’s printed bonus', value: 4 }]);
  assert.deepEqual(itemAttackParts("the item's level + 3 vs. Reflex", 10, ctx), [{ label: 'item level 10', value: 10 }, { label: 'the card’s printed bonus', value: 3 }]);
  assert.equal(itemAttackParts('+9 vs. Reflex', null, ctx), null, 'a bare printed number is one term already');
  assert.deepEqual(itemAttackParts('+9 vs. Reflex', null, ctx, 2), [{ label: 'the card’s printed bonus', value: 9 }, { label: 'enhancement', value: 2 }]);
  const def = { attack: { vs: 'ac' as const, bonus: 12, kind: 'melee' as const } } as Pick<PowerDef, 'attack' | 'attackParts'>;
  withAttackParts(def, [{ label: 'a', value: 4 }, { label: 'b', value: 6 }]);
  assert.equal(def.attackParts, undefined, '4 + 6 is not 12: no breakdown that disagrees with the roll');
  withAttackParts(def, [{ label: 'a', value: 6 }, { label: 'b', value: 6 }]);
  assert.equal(def.attackParts?.length, 2);
  // Through the real compiler: a Strength item attack carries its parts, summing to its bonus.
  const storm = compileItemPower('Power (Daily ✦ Lightning): Standard Action. Attack: Dexterity vs. Reflex. Hit: 2d8 lightning damage. Miss: Half damage.', 'Storm Rod', 'Daily', { level: 12, abilities: ctx.abilities } as never, 12);
  assert.equal(storm.def.attack?.bonus, 8, 'Dex 14 (+2) + half of 12 (+6)');
  assert.deepEqual(storm.def.attackParts, [{ label: 'Dex modifier', value: 2 }, { label: 'half level', value: 6 }]);
  assert.equal(storm.def.attack && 'parts' in storm.def.attack, false, 'the attack block itself is unchanged');
  const essence = compileItemPower("Power (Consumable * Varies): Standard Action.\rArea burst 1 within 10 (creatures in the burst)\rThe item's level + 3 vs. Reflex\rHit: The target takes 1d6 damage of the chosen type.\rMiss: Half damage.", "Alchemist's Essence", 'Consumable', { level: 12, abilities: ctx.abilities } as never, 6);
  assert.equal(essence.def.attack?.bonus, 9);
  assert.deepEqual(essence.def.attackParts, [{ label: 'item level 6', value: 6 }, { label: 'the card’s printed bonus', value: 3 }]);
  // The panel reads them for a card that is not on the sheet.
  assert.match(script, /itemiseAttackTerms\(p\.terms, power\?\.attackTerms \?\? vp\.attackParts\)/);
  const terms = itemiseAttackTerms([{ label: 'Wolf bite +14', value: 14, type: 'base' }], levelPlusParts(12, 2, 'your level'));
  assert.deepEqual(terms.map(t => `${t.label} ${t.value}`), ['your level 12 12', 'its printed bonus 2']);
});

test("companion attacks carry their level and printed bonus as parts (heroSetup's three companion seats)", () => {
  const hs = src('proving/heroSetup.ts');
  assert.equal((hs.match(/attackParts: levelPlusParts\(level, /g) ?? []).length, 3);
  assert.match(readFileSync(new URL('../../packages/shared/src/combat/view.ts', import.meta.url), 'utf8'), /attackParts: p\.def\.attackParts/);
});

// ── 5. Tablet widths and the phone list ─────────────────────────────────────────────────────────────────────────────

test('at tablet widths the initiative column and the power rail scale; a phone choice list fits the screen', () => {
  assert.match(vtt, /\.vtt-sidebar \{ width: clamp\(190px, 24vw, 240px\); \}/);
  // 0.8.363 (JJfdA6mY): the power column is the left rail's Powers panel; the panel scales (the bar fills it).
  assert.match(src('components/vtt/CharacterDrawer.vue'), /@media \(max-width: 1100px\) \{\s*\.drawer-panel, \.drawer-panel--powers \{ width: clamp\(220px, 26vw, 268px\); \}/);
  assert.match(src('components/vtt/PowerBar.vue'), /\.power-bar--side \{[^}]*flex: 1 1 auto;[^}]*width: 100%;/);
  const pab = src('components/proving/ProvingActionBanner.vue');
  assert.doesNotMatch(pab, /max-height: min\(26vh, 220px\)/, 'the 220 px scroll is gone');
  // 0.8.351 (O-ROUTE-UX): the folded Targets line is part of the stack too.
  assert.match(pab, /\.pab\.pab--dock \{ top: auto; bottom: calc\(56px \+ var\(--delve-notes-h, 0px\) \+ var\(--delve-targets-h, 0px\)\); max-height: calc\(100% - 64px - var\(--delve-notes-h, 0px\) - var\(--delve-targets-h, 0px\) - var\(--prh-bottom, 48px\)\); \}/);
});

// ── 7. An area attack: each target's row with its own parts (the REAL engine through the REAL feed arms) ───────────

function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  const start = source.indexOf(`case '${kind}': {`, from);
  const rest = source.slice(start + `case '${kind}': {`.length);
  return rest.slice(0, rest.indexOf('\n      }'));
}
const RESOLVED = caseArm(script, 'AttackResolved', 'const provingSeenAttacks');
const DAMAGE = caseArm(script, 'DamageApplied', 'const provingSeenAttacks');
const DEFENCE_WORD: Record<string, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };
const NAMES: Record<string, string> = { ranger: 'Ranger', croc: 'Crocodile', gob: 'Goblin' };
const nameOf = (id: string) => NAMES[id] ?? id;

function fold(bodies: Array<Record<string, unknown>>, powerName: string): Map<string, FeedResult> {
  const resolved = new Function('b', 'results', 'provingSeenAttacks', 'nameOf', 'DEFENCE_WORD', 'attackRollBreakdown',
    'groupFor', 'payRow', 'relineRoll', 'rowForDamage', 'sideOf', `switch (1) { case 1: {${RESOLVED}} }`);
  const damage = new Function('b', 'results', 'nameOf', 'provingSeenAttacks', 'groupFor', 'payRow', 'relineRoll', 'rowForDamage',
    'damageFate', 'sideOf', `switch (1) { case 1: {${DAMAGE}} }`);
  const results = new Map<string, FeedResult>();
  const groupFor = (key: string, title: string): FeedResult => results.get(key) ?? (results.set(key, newFeedResult(title)), results.get(key)!);
  const sideOf = (id: string) => (id === 'ranger' ? 'party' : 'foes');
  const seen = new Map<string, { attacker: string; power: string; targets: string[]; rolls?: DamageRollPart[] }>();
  for (const b of bodies) {
    if (b.type === 'AttackDeclared') seen.set(b.attackId as string, { attacker: b.attackerId as string, power: powerName, targets: b.targetIds as string[] });
    if (b.type === 'RollMade' && b.kind === 'damage' && b.attackId) noteDamageRoll(seen.get(b.attackId as string), b.value as number, (b.label as string) ?? null);
    if (b.type === 'AttackResolved') resolved(b, results, seen, nameOf, DEFENCE_WORD, attackRollBreakdown, groupFor, payRow, relineRoll, rowForDamage, sideOf);
    else if (b.type === 'DamageApplied') damage(b, results, nameOf, seen, groupFor, payRow, relineRoll, rowForDamage, damageFate, sideOf);
  }
  return results;
}

const QUARRY: TriggerDef = { when: 'hit', filter: { oncePerTurn: true }, then: { extraDamage: { dice: '1d6', perTier: true } }, actionCost: 'none', auto: true, label: "Hunter's Quarry damage", feature: 'quarry' };
const burst = (): PowerDef => power({
  id: 'sweep', name: 'Sweeping Cut', usage: { kind: 'atWill' }, keywords: ['martial', 'weapon'],
  area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 20, kind: 'close', weapon: true },
  hit: [{ kind: 'damage', damage: { dice: '5', type: [] } }],
});

test("an area attack with Hunter's Quarry on one target: each row carries its own parts (P-PRINT item 9's gap)", () => {
  const r = runner(encounter({ combatants: [
    pc('ranger', { className: 'ranger', triggers: [QUARRY], powers: [burst()] }),
    monster('gob', { pos: { x: 1, y: 2, elev: 0 }, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    monster('croc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'ranger', targetId: 'croc', effect: { kind: 'designate', which: 'quarry' } });
  r.d20(15, 15);
  r.die(6, 4);
  const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'sweep', targetIds: ['gob', 'croc'] });
  const bodies = events.map(e => e.body as unknown as Record<string, unknown>);
  const lost = { gob: 60 - r.at('gob').hp, croc: 60 - r.at('croc').hp };
  const results = fold(bodies, 'Sweeping Cut');
  const res = [...results.values()][0];
  const row = (id: string) => res.rolls.find(x => x.targetId === id)!;
  assert.equal(row('gob').damage, lost.gob);
  assert.equal(row('croc').damage, lost.croc);
  if (lost.croc > lost.gob) {
    assert.deepEqual(row('croc').damageParts, [lost.gob, lost.croc - lost.gob], `the quarry's row reads base + rider (${JSON.stringify(row('croc'))})`);
    assert.match(res.lines[res.rolls.indexOf(row('croc'))], /Hunter's Quarry/);
  }
  assert.deepEqual(row('gob').damageParts, [lost.gob], 'the other target keeps its own number');
});

test('rollPartsFor: the whole set, or the card roll plus the riders that add up — never a part that did not land', () => {
  const rolls = [{ amount: 5, label: 'Sweeping Cut damage' }, { amount: 4, label: "Hunter's Quarry damage" }];
  assert.deepEqual(rollPartsFor(rolls, 9)?.map(p => p.amount), [5, 4]);
  assert.deepEqual(rollPartsFor(rolls, 5)?.map(p => p.amount), [5]);
  assert.equal(rollPartsFor(rolls, 4), null, 'resisted 9 → 4: the rider alone is not what landed');
  assert.equal(rollPartsFor(rolls, 7), null);
  assert.equal(rollPartsFor([], 3), null);
});

test('a single-target swing still spends its rolls (the next swing gets its own)', () => {
  const atk: { rolls?: DamageRollPart[] } = {};
  const r = newFeedResult('Ranger — Twin Strike');
  const mk = (id: string) => ({ target: id, targetId: id, natural: 15, total: 30, vs: 'AC', defenceValue: 10, outcome: 'hit' as const, damage: null, damageParts: [], damageLabels: [], damageType: null, fate: '', data: { total: 30, terms: [] } as never });
  r.rolls.push(mk('croc'));
  noteDamageRoll(atk, 5, 'Twin Strike damage');
  noteDamageRoll(atk, 4, "Hunter's Quarry damage");
  payRow(r.rolls[0], 9, null, '', 'Twin Strike', atk.rolls);
  assert.deepEqual(r.rolls[0].damageParts, [5, 4]);
  assert.deepEqual(atk.rolls, []);
  r.rolls.push(mk('croc'));
  noteDamageRoll(atk, 6, 'Twin Strike damage');
  payRow(r.rolls[1], 6, null, '', 'Twin Strike', atk.rolls);
  assert.deepEqual(r.rolls[1].damageParts, [6], 'the second swing reads its own roll, not the first swing\'s rolls');
  relineRoll(r, r.rolls[1]);
});

// ── 8. The dock (decision 11) ───────────────────────────────────────────────────────────────────────────────────────

test('the map pick docks at the top edge on a phone and in the corner on a desktop; the toggle is remembered', () => {
  assert.equal(pickDockPlace(true, null), 'top');
  assert.equal(pickDockPlace(false, null), 'corner');
  const p1 = togglePickDock(true, {});
  assert.deepEqual(p1, { phone: 'bottom' });
  assert.equal(pickDockPlace(true, p1), 'bottom');
  assert.equal(pickDockPlace(false, p1), 'corner', 'a phone choice leaves the desktop alone');
  const p2 = togglePickDock(false, p1);
  assert.deepEqual(p2, { phone: 'bottom', desktop: 'top' });
  assert.equal(pickDockToggleLabel(false, p2), 'Move to the corner');
  assert.equal(pickDockToggleLabel(true, {}), 'Move to the bottom');
  assert.deepEqual(readPickDockPref({ phone: 'sideways', desktop: 'top' }), { desktop: 'top' }, 'a stored value it does not know is dropped');
  assert.deepEqual(readPickDockPref(null), {});
  assert.match(script, /const PICK_DOCK_KEY = 'h4e\.delve\.pickDock';/);
  assert.match(script, /try \{ localStorage\.setItem\(PICK_DOCK_KEY, JSON\.stringify\(provingPickDock\.value\)\); \}/);
  assert.match(vtt, /:dock-place="pickDockPlace\(isPhoneViewport, provingPickDock\)"/);
  const pab = src('components/proving/ProvingActionBanner.vue');
  assert.match(pab, /\.pab\.pab--dock\.pab--at-top \{ top: calc\(var\(--prh-bottom, 48px\) \+ 6px\); bottom: auto; \}/, 'phone: under the folded room card');
  assert.match(pab, /data-testid="pab-dock-toggle"/);
});

// ── 9. PLAYABLE-NOTES-PLAN Phase 2 item 2: the aggregate card-id count ─────────────────────────────────────────────

test('the card tally counts element ids per character and keeps nothing else of the document', async () => {
  const lib = await import('../../scripts/pn-card-tally-lib-1105.mjs');
  const doc = {
    name: 'Secret Name', ownerUid: 'uid-1', characterNotes: 'private',
    payload: {
      characterNotes: 'private too', classInternalId: 'ID_FMP_CLASS_53', raceInternalId: 'ID_FMP_RACE_3',
      selectedPowers: [{ internalId: 'ID_FMP_POWER_1', name: 'Booming Blade' }, { internalId: 'ID_FMP_POWER_1', name: 'Booming Blade' }, 'ID_FMP_POWER_2', 'not an id'],
      selectedFeats: { 1: { id: 'ID_FMP_FEAT_9', name: 'Toughness' }, 2: [{ internalId: 'ID_FMP_FEAT_10' }] },
      selectedEquipment: [{ internalId: 'ID_FMP_WEAPON_4', name: 'Longsword', enchantment: { id: 'ID_FMP_MAGIC_ITEM_7', name: 'Flaming Weapon +2' } }, { name: 'My lucky rock' }],
    },
  };
  const tally = lib.addToTally(lib.addToTally({}, doc), { payload: { selectedPowers: ['ID_FMP_POWER_1'] } });
  const ranked = lib.rankTally(tally);
  assert.equal(ranked.characters, 2);
  assert.deepEqual(ranked.kinds.power.map((r: { id: string; characters: number }) => [r.id, r.characters]), [['ID_FMP_POWER_1', 2], ['ID_FMP_POWER_2', 1]], 'counted once per character');
  assert.deepEqual(ranked.kinds.feat.map((r: { id: string }) => r.id), ['ID_FMP_FEAT_10', 'ID_FMP_FEAT_9']);
  assert.deepEqual(ranked.kinds.item.map((r: { id: string }) => r.id).sort(), ['ID_FMP_MAGIC_ITEM_7', 'ID_FMP_WEAPON_4']);
  const text = JSON.stringify(ranked);
  for (const leak of ['Secret Name', 'uid-1', 'private', 'lucky rock']) assert.ok(!text.includes(leak), `${leak} never leaves the reader`);
  const script = readFileSync(new URL('../../scripts/pn-card-tally-1105.mjs', import.meta.url), 'utf8');
  assert.match(script, /if \(!ONLY && !CONFIRM\) \{/, 'a run over the collection needs --confirm (the maintainer\'s OK)');
  assert.doesNotMatch(script, /\.(set|update|add|delete)\(/, 'read-only');
});

test('tablet tabs: a window answered on the map moves the panel aside until a tab is tapped', async () => {
  const { tabPanelShows } = await import('../../packages/client/src/composables/useDelvePanelTabs.ts');
  assert.equal(tabPanelShows(true, 'hero', 'hero', false, false), true);
  assert.equal(tabPanelShows(true, 'hero', 'hero', true, false), false, 'the teleport squares stay in reach');
  assert.equal(tabPanelShows(true, 'hero', 'hero', true, true), true, 'a tapped tab shows its panel anyway');
  assert.equal(tabPanelShows(false, 'hero', 'room', true, false), true, 'outside the tablet band every panel shows');
  assert.match(script, /picking: \(\) => provingBeat\.value\?\.kind === 'decision' && mapPickBanner\(provingBeat\.value\.decision\.kind\),/);
});

// 0.8.361 (Discord): what one square carries, in the Legend's words.
test('a square says its terrain and the trap the party knows of, and nothing of a trap it has not found', () => {
  const terrain = [{ cell: '4,7', type: 'difficult' }, { cell: '4,7', type: 'cover' }, { cell: '5,7', type: 'blocking' }, { cell: '6,7', type: 'difficult', visible: false }];
  const traps = [
    { id: 't1', name: 'Pit Trap', kind: 'trap' as const, revealed: true, x: 4, y: 7, w: 2, h: 1 },
    { id: 't2', name: 'Dart Wall', kind: 'trap' as const, x: 4, y: 7, w: 1, h: 1 },
    { id: 'h1', name: 'Doomspore', kind: 'hazard' as const, x: 9, y: 9, w: 1, h: 1 },
  ];
  const rows = squareRows({ x: 4, y: 7 }, terrain, traps);
  assert.deepEqual(rows.map(r => r.title), ['Difficult terrain', 'Cover', 'Pit Trap (trap)']);
  assert.match(rows[0].detail, /costs 2 squares/);
  assert.deepEqual(squareRows({ x: 6, y: 7 }, terrain, traps), [], 'a marking hidden from players is not named');
  assert.deepEqual(squareRows({ x: 9, y: 9 }, terrain, traps).map(r => r.title), ['Doomspore (hazard)']);
  assert.deepEqual(squareRows({ x: 1, y: 1 }, terrain, traps), []);
});
