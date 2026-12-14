/**
 * 0.8.318 engine lane — three live reports (the fourth, Combat Agility, is `fix-0.8.318-combat-agility.test.ts`).
 *
 *  1. zzHnKIXHDUoC6OVLSFlw: "Shout of Triumph did not allow me to move Rahk,
 *     which was in the blast. It correctly allowed me to push Allan." Rahk stood in a one-square corridor with the bard
 *     in its mouth; a slide could only leave through the bard's square, and the forced-move walk refused to cross ANY
 *     occupied square, so the slide had no square at all and was skipped without a word.
 *  2. husVt8HhM8opz9xFBh6W (same run): Wall of Smoke + Clever Control. The Effect line's "any creature that
 *     ends its turn in the wall takes poison damage equal to your Constitution or Dexterity modifier" dealt its 4 at once
 *     to every target (the card has no Zone keyword, so the wall was never made); Clever Control ("Whenever you target two
 *     or more creatures with a close or area attack power and you hit only one of those creatures, the attack deals 1d6
 *     extra damage") fired on every hit, twice each.
 *  3. tJ5w8K3pmwH4uXucoe3B: Specter of Doubt — "Whenever the primary target makes an attack, it takes 10 psychic
 *     damage (save ends)" landed its 10 at once; "Each Failed Saving Throw: You can make the following secondary attack as
 *     a free action" was dropped, and the secondary was swung straight after the hit.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.318-engine-tickets.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, longsword, mba, monster, monsterAttack, pc, runner } from './harness.js';
import type { Command, Decision, EncounterEvent, PowerDef, TriggerDef } from '../../src/combat/index.js';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { combatLogFromEvents } from '../../src/combat/logEntries.js';

function compile(name: string, fields: Record<string, string>, level: number, className: string, abilities: Record<string, number>): { def: PowerDef; notAutomated: string[] } {
  const input = {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className, level, target: fields.Target ?? fields['Primary Target'] ?? null,
    attackLine: fields.Attack ?? fields['Primary Attack'] ?? null, hitLine: fields.Hit ?? null, missLine: fields.Miss ?? null,
    effectLine: fields.Effect ?? null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: 6, computedDamageExpression: null, targetDefense: null, type: fields['Power Type'],
    ...stageLinesFrom(fields),
  } as unknown as PcPowerInput;
  return compilePcPower(input, { level, abilities, className, weaponDieExpr: '1d8' } as never) as never;
}

const opened = (events: EncounterEvent[]): Decision => ev(events, 'DecisionOpened').decision;

// ── 1. Shout of Triumph: the slide crosses an ally's square ──────────────────────────────────────────────

/** Prod card 5f9ebd59-c2b5-41dd-afaa-695b16ff9097, with its " Virtue of Valor" field folded onto the Effect line. */
const SHOUT: Record<string, string> = {
  Hit: '1d6 + Charisma modifier thunder damage, and you push the target 1 square.', Attack: 'Charisma vs. Fortitude',
  Effect: 'You slide each ally in the blast 1 square. The number of squares you push the target and slide the allies equals your Constitution modifier.',
  Target: 'Each enemy in blast', Keywords: 'Arcane, Implement, Thunder', 'Power Type': 'Attack',
  'Action Type': 'Standard action', 'Attack Type': 'Close blast 3', 'Power Usage': 'Encounter',
};
const BARD = { str: 10, con: 18, dex: 8, int: 13, wis: 11, cha: 18 };

/** The run's geometry, mirrored: Rahk at (6,5) in a corridor walled above and below, the bard at (7,5) in its mouth,
 *  the Blood Scarab at (5,5) closing the west end, Allan at (5,4). Walls (6,4) (7,4) (6,6) (7,6). */
function corridor(extraBlocked: string[] = []) {
  const r = runner(encounter({
    battlefield: arena(14, 12, { blocked: ['6,4', '7,4', '6,6', '7,6', ...extraBlocked] }),
    combatants: [
      pc('bard', { name: 'Rest', pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', abilities: BARD, powers: [{ ...compile('Shout of Triumph', SHOUT, 3, 'bard', BARD).def, id: 'pw-shout' }], weapon: longsword }),
      pc('rahk', { name: 'Rahk', pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, controller: 'player:u1' }),
      monster('scarab', { name: 'Blood Scarab', pos: { x: 5, y: 5, elev: 0 }, maxHp: 60, defenses: { ac: 12, fort: 30, ref: 12, will: 12 } }),
      monster('allan', { name: 'Allan', pos: { x: 5, y: 4, elev: 0 }, maxHp: 60, defenses: { ac: 12, fort: 30, ref: 12, will: 12 } }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  assert.equal(r.turn(), 'bard');
  return r;
}
const BLAST: Command = { type: 'Attack', actorId: 'bard', powerId: 'pw-shout', origin: { x: 4, y: 4 },
  cells: [{ x: 4, y: 4 }, { x: 5, y: 4 }, { x: 4, y: 5 }, { x: 5, y: 5 }, { x: 6, y: 5 }, { x: 4, y: 6 }, { x: 5, y: 6 }] } as unknown as Command;

describe('0.8.318 #1 — Shout of Triumph slides an ally out through the bard\'s square', () => {
  it('the ally\'s slide window opens, and every square it offers lies past the bard (never on him, never past the scarab)', () => {
    const r = corridor();
    r.d20(1, 1); // both enemies missed: no push window first
    const d = opened(r.do(BLAST)) as Extract<Decision, { kind: 'forcedMoveDestination' }>;
    assert.equal(d.kind, 'forcedMoveDestination');
    assert.equal(d.moverId, 'rahk');
    assert.equal(d.move, 'slide');
    assert.equal(d.squares, 4, 'Constitution 18: four squares');
    assert.ok(d.candidates.some(c => c.x === 8 && c.y === 5), JSON.stringify(d.candidates));
    assert.ok(!d.candidates.some(c => c.x === 7 && c.y === 5), 'never onto the bard');
    assert.ok(!d.candidates.some(c => c.x < 6), 'never through the enemy that closes the west end');
    const moved = r.do({ type: 'ChooseForcedMoveDestination', actorId: 'bard', decisionId: d.id, cell: cell(9, 5) } as Command);
    const fm = ev(moved, 'ForcedMoved');
    assert.deepEqual(fm.path.map(c => `${c.x},${c.y}`), ['7,5', '8,5', '9,5'], 'through the bard\'s square');
    assert.deepEqual({ x: r.at('rahk').pos.x, y: r.at('rahk').pos.y }, { x: 9, y: 5 });
    assert.deepEqual({ x: r.at('bard').pos.x, y: r.at('bard').pos.y }, { x: 7, y: 5 }, 'the bard stays put');
  });

  it('with no square to go to at all, the log says so instead of skipping the ally in silence', () => {
    const r = corridor(['8,5']);
    r.d20(1, 1);
    const events = r.do(BLAST);
    assert.equal(evs(events, 'DecisionOpened').length, 0);
    assert.ok(evs(events, 'Note').some(n => /Rahk has no square it can be slid to/.test(n.text)), JSON.stringify(evs(events, 'Note').map(n => n.text)));
  });
});

// ── 2. Wall of Smoke is a wall; Clever Control fires once, on a use that hit only one of its targets ─────────

/** Prod card f3b16030-d57e-40d6-a2f4-8011b99a6111, verbatim. */
const WALL_OF_SMOKE: Record<string, string> = {
  Hit: '1d10 + Wisdom modifier poison damage, and you can slide the target 1 square.', Attack: 'Wisdom vs. Fortitude',
  Effect: 'The wall of smoke lasts until the end of your next turn. The squares of the wall are lightly obscured, and any creature that ends its turn in the wall takes poison damage equal to your Constitution or Dexterity modifier.',
  Target: 'Each creature in the wall', Keywords: 'Implement, Poison, Primal', 'Power Type': 'Attack',
  'Action Type': 'Standard Action', 'Attack Type': 'Area wall 5 within 10 squares', 'Power Usage': 'Encounter',
};
const DRUID = { str: 10, con: 18, dex: 8, int: 12, wis: 18, cha: 12 };
/** Prod feat 22049722-078b-4a15-b180-6787e0286302 (Dragon 382), its description. */
const CLEVER_CONTROL = 'Whenever you target two or more creatures with a close or area attack power and you hit only one of those creatures, the attack deals 1d6 extra damage. The extra damage increases to 2d6 at 11th level and 3d6 at 21st level.';

describe('0.8.318 #2 — Wall of Smoke and Clever Control', () => {
  it('the wall is a zone of its own squares until the end of the druid\'s next turn; nothing of it is reported unread', () => {
    const { def, notAutomated } = compile('Wall of Smoke', WALL_OF_SMOKE, 1, 'druid', DRUID);
    assert.deepEqual(notAutomated, []);
    assert.equal(def.effect.length, 1);
    const z = def.effect[0];
    assert.ok(z.kind === 'zone');
    assert.equal(z.shape.kind, 'wall');
    assert.equal(z.duration, 'eont');
    assert.equal(z.effects.concealment, true, 'lightly obscured');
    assert.deepEqual(z.effects.onEndTurn, [{ kind: 'damage', damage: { dice: '4', type: ['poison'], auto: true } }], 'the higher of Con (+4) and Dex (-1)');
    assert.ok(!def.effect.some(e => e.kind === 'damage'), 'no damage lands at once');
  });

  it('Clever Control reads as the use hitting only one of two or more targets', () => {
    assert.deepEqual(parseTriggerText('Whenever you target two or more creatures with a close or area attack power and you hit only one of those creatures', 'you'),
      { when: 'hitOnlyOne', who: 'self', filter: { minTargets: 2, attackKind: ['close', 'area'] } });
    // Sibling: Rising Spellfury.
    assert.deepEqual(parseTriggerText('When you use a sorcerer at-will attack power and hit only one enemy', 'you'),
      { when: 'hitOnlyOne', who: 'self', filter: { usage: ['atWill'], powerClass: ['sorcerer'] } });
  });

  function druidTable() {
    const cc = compileFeature({ name: 'Clever Control', text: CLEVER_CONTROL } as never, { level: 3, abilities: DRUID } as never) as { triggers: TriggerDef[] };
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        pc('druid', { name: 'Locust', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', abilities: DRUID, powers: [{ ...compile('Wall of Smoke', WALL_OF_SMOKE, 1, 'druid', DRUID).def, id: 'pw-wos' }], weapon: longsword }),
        monster('bairwin', { name: 'Bairwin', pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 80, defenses: { ac: 12, fort: 12, ref: 12, will: 12 } }),
        monster('scarab', { name: 'Blood Scarab', pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 80, defenses: { ac: 12, fort: 12, ref: 12, will: 12 } }),
      ],
      options: { autoPlayerReactions: true },
    }));
    r.at('druid').passives.triggers.push(...cc.triggers);
    r.start();
    assert.equal(r.turn(), 'druid');
    return r;
  }
  const WALL: Command = { type: 'Attack', actorId: 'druid', powerId: 'pw-wos', origin: { x: 6, y: 3 },
    cells: [{ x: 6, y: 3 }, { x: 6, y: 4 }, { x: 6, y: 5 }, { x: 6, y: 6 }, { x: 6, y: 7 }] } as unknown as Command;

  it('both hit: one damage roll for both, no Clever Control, no flat damage at once, and the wall stands on its five squares', () => {
    const r = druidTable();
    r.d20(15, 15);
    const events = r.do(WALL);
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Clever Control').length, 0);
    const hits = evs(events, 'DamageApplied').filter(d => d.label === 'Wall of Smoke');
    assert.deepEqual(hits.map(d => d.targetId).sort(), ['bairwin', 'scarab']);
    assert.equal(hits[0].amount, hits[1].amount, 'one roll, dealt to each');
    const zone = r.state.zones.find(z => z.label === 'Wall of Smoke');
    assert.ok(zone, 'the wall is made');
    assert.deepEqual([...zone!.cells].sort(), ['6,3', '6,4', '6,5', '6,6', '6,7']);
    // The log shows the attack's one roll on BOTH rows (the second row used to take the Effect's flat "4 = 4").
    const entries = combatLogFromEvents(r.state, events);
    const power = entries.map(x => x.entry).find(x => x.kind === 'power');
    const rolls = (power?.targets ?? []).map(t => t.roll);
    assert.equal(rolls.length, 2);
    assert.ok(rolls[0] && rolls[0] === rolls[1] && /^1d10\+4 → \[\d+\] = \d+$/.test(rolls[0]), JSON.stringify(rolls));
  });

  it('one hit, one miss: Clever Control deals its 1d6 once, to the creature hit, after the attack', () => {
    const r = druidTable();
    r.d20(15, 2);
    r.die(6, 5);
    const events = r.do(WALL);
    const fired = evs(events, 'TriggerFired').filter(t => t.label === 'Clever Control');
    assert.equal(fired.length, 1);
    assert.equal(fired[0].againstId, 'bairwin');
    const cc = evs(events, 'DamageApplied').filter(d => d.label === 'Clever Control');
    assert.deepEqual(cc.map(d => [d.targetId, d.amount]), [['bairwin', 5]]);
    const at = (t: string) => events.findIndex(e => e.body.type === t);
    assert.ok(events.findIndex(e => e.body.type === 'DamageApplied' && (e.body as { label?: string }).label === 'Clever Control') > events.map(e => e.body.type).lastIndexOf('AttackResolved'), 'after every target has resolved');
    assert.ok(at('AttackDeclared') >= 0);
  });

  it('a creature that ends its turn in the wall takes the poison; one outside it does not', () => {
    const r = druidTable();
    r.d20(2, 2); // both miss: no slides
    r.do(WALL);
    r.endTurn(); // the druid's turn ends
    assert.equal(r.turn(), 'bairwin');
    const hp0 = r.at('bairwin').hp;
    const end = r.endTurn(); // Bairwin ends its turn standing in the wall
    assert.equal(r.at('bairwin').hp, hp0 - 4, JSON.stringify(evs(end, 'DamageApplied')));
    // The scarab steps out of the wall before its turn ends.
    assert.equal(r.turn(), 'scarab');
    r.do({ type: 'Move', actorId: 'scarab', path: [cell(7, 6)], mode: 'walk' } as Command);
    const hp1 = r.at('scarab').hp;
    r.endTurn();
    assert.equal(r.at('scarab').hp, hp1);
  });
});

// ── 3. Specter of Doubt ────────────────────────────────────────────────────────────────────────────────

/** Prod card 63187595-90ce-4032-aa9b-498aabb6cf1c (Ardent Attack 5), verbatim. */
const SPECTER: Record<string, string> = {
  'Hit': '1[W] + Charisma modifier psychic damage. Whenever the primary target makes an attack, it takes 10 psychic damage (save ends).',
  ' Hit': 'The secondary target is dazed (save ends).',
  'Miss': 'Whenever the primary target makes an attack, it takes 5 psychic damage (save ends).',
  'Keywords': 'Fear, Psionic, Psychic, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard action',
  'Attack Type': 'Melee weapon', 'Power Usage': 'Daily',
  'Primary Attack': 'Charisma vs. Will', 'Primary Target': 'One creature',
  ' Secondary Attack': 'Charisma vs. Will', ' Secondary Target': 'One creature within 3 squares of the primary target',
  'Each Failed Saving Throw': 'You can make the following secondary attack as a free action.',
};
const ARDENT = { str: 10, con: 16, dex: 13, int: 8, wis: 10, cha: 18 };

describe('0.8.318 #3 — Specter of Doubt: the save-ends punishment and the secondary attack on each failed save', () => {
  it('reads as printed: a save-ends effect on the target (10 on a hit, 5 on a miss), and the stage offered on each failed save', () => {
    const { def, notAutomated } = compile('Specter of Doubt', SPECTER, 5, 'ardent', ARDENT);
    assert.deepEqual(notAutomated, []);
    for (const [line, amount] of [[def.hit, '10'], [def.miss, '5']] as const) {
      const g = line.find(e => e.kind === 'grantTrigger');
      assert.ok(g && g.kind === 'grantTrigger', JSON.stringify(line));
      assert.equal(g.who, 'target');
      assert.equal(g.trigger.when, 'attackMade');
      assert.equal(g.trigger.who, 'self');
      assert.deepEqual(g.trigger.then.effects, [{ kind: 'damage', damage: { dice: amount, type: ['psychic'], auto: true }, who: 'self' }]);
      assert.ok(typeof g.duration === 'object' && g.duration.kind === 'saveEnds' && g.duration.eachFailedSave?.length === 1);
      assert.ok(!line.some(e => e.kind === 'damage' && e.damage.dice === amount), 'no damage at once');
    }
    assert.equal(def.secondaryOn, 'eachFailedSave');
    assert.deepEqual(def.secondary?.area, { kind: 'melee', reach: 3, weapon: true, origin: 'primaryTarget' }, 'measured from the primary target');
  });

  function ardentTable() {
    const card = { ...compile('Specter of Doubt', SPECTER, 5, 'ardent', ARDENT).def, id: 'pw-sod' };
    card.secondary = { ...card.secondary!, id: 'pw-sod-secondary' };
    card.hit = JSON.parse(JSON.stringify(card.hit).replace(/pw-specter-of-doubt-secondary/g, 'pw-sod-secondary'));
    card.miss = JSON.parse(JSON.stringify(card.miss).replace(/pw-specter-of-doubt-secondary/g, 'pw-sod-secondary'));
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        pc('ardent', { name: 'Ardent', pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', abilities: ARDENT, powers: [card], weapon: longsword }),
        monster('orc', { name: 'Orc', pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 90, defenses: { ac: 12, fort: 12, ref: 12, will: 12 }, powers: [monsterAttack('Axe', 6, 'ac', '1d8+3', { basic: 'melee' })] }),
        // Three squares from the orc, far from the ardent.
        monster('goblin', { name: 'Goblin', pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 40, defenses: { ac: 12, fort: 12, ref: 12, will: 12 } }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    assert.equal(r.turn(), 'ardent');
    return r;
  }

  it('the hit puts the effect on the orc and makes no secondary attack', () => {
    const r = ardentTable();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ardent', powerId: 'pw-sod', targetIds: ['orc'] } as Command);
    assert.deepEqual(evs(events, 'AttackDeclared').map(a => a.powerName), ['Specter of Doubt']);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'custom' && c.duration.kind === 'saveEnds'));
    const psychic = evs(events, 'DamageApplied').filter(d => d.targetId === 'orc');
    assert.equal(psychic.length, 1, 'only the weapon damage: the 10 waits for the orc to attack');
  });

  it('each attack the orc makes costs it 10 psychic damage; a failed save offers the ardent the secondary against the goblin', () => {
    const r = ardentTable();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ardent', powerId: 'pw-sod', targetIds: ['orc'] } as Command);
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    const hp0 = r.at('orc').hp;
    r.d20(2); // the axe misses
    const swing = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ardent'] } as Command);
    assert.equal(r.at('orc').hp, hp0 - 10, JSON.stringify(evs(swing, 'DamageApplied')));
    // The save fails (a 3) — the ardent's free secondary attack: the goblin is the one enemy within 3 of the orc.
    r.d20(3, 15);
    const end = r.endTurn();
    assert.ok(evs(end, 'SaveRolled').some(s => s.combatantId === 'orc' && !s.success));
    // 0.8.318 (owed round): the card says the ardent CAN make it — the seat is asked even with one enemy in reach, and
    // may decline; the engine's own answer (the default a lapsed window sends) is the attack, as before.
    const offer = evs(end, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'chooseTarget') as Extract<Decision, { kind: 'chooseTarget' }> | undefined;
    assert.ok(offer?.canDecline, 'a declinable pick');
    const made = r.do({ type: 'ResolveDecision', actorId: 'ardent', decisionId: offer!.id, choice: 'default' } as Command);
    const secondary = evs(made, 'AttackDeclared').find(a => a.attackerId === 'ardent');
    assert.ok(secondary, JSON.stringify(evs(made, 'Note').map(n => n.text)));
    assert.equal(secondary!.powerName, 'Specter of Doubt (secondary)');
    assert.deepEqual(secondary!.targetIds, ['goblin']);
    assert.ok(r.at('goblin').conditions.some(c => c.kind === 'dazed'), 'the goblin is dazed');
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'custom'), 'the effect stays on after a failed save');
  });

  it('with two enemies near the orc the ardent\'s seat picks; a successful save ends the punishment', () => {
    const r = ardentTable();
    r.state.combatants['kobold'] = { ...r.at('goblin'), id: 'kobold', name: 'Kobold', pos: { x: 4, y: 7, elev: 0 }, conditions: [] };
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ardent', powerId: 'pw-sod', targetIds: ['orc'] } as Command);
    r.endTurn();
    r.d20(3);
    const end = r.endTurn();
    const pick = evs(end, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'chooseTarget') as Extract<Decision, { kind: 'chooseTarget' }> | undefined;
    assert.ok(pick, 'the seat is asked which creature');
    assert.equal(pick!.forId, 'ardent');
    assert.deepEqual([...pick!.candidates].sort(), ['goblin', 'kobold']);
    r.d20(15);
    const made = r.do({ type: 'ChooseTarget', actorId: 'ardent', decisionId: pick!.id, targetId: 'kobold' } as Command);
    assert.deepEqual(evs(made, 'AttackDeclared').map(a => a.targetIds), [['kobold']]);
    // Next time round the orc saves: the effect ends and its attacks cost it nothing.
    r.untilTurn('orc');
    r.d20(15);
    r.endTurn();
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'custom'));
  });
});
