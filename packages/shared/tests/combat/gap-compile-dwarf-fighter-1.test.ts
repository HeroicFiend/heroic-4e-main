/**
 * GAP HUNT (pass69 — compiler verdict audit): dwarf-fighter-1.
 *
 * Fixture: `pass67-character-panel-fixtures.json`'s `dwarf-fighter-1` (Dwarf
 * Fighter, level 1) seats Covering Attack (Encounter:0, ID_FMP_POWER_1427)
 * and Cleave (At-Will:0, ID_FMP_POWER_992). Full findings and per-element
 * tables: rules-compiler/pass69-compile-audit-panel.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-compile-dwarf-fighter-1.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileSourcePower, printed } from './gap-compile-source.js';
import { parseEffectText, whoFrom } from '../../src/combat/effectText.js';
import { arena, encounter, monster, pc, power, runner } from './harness.js';

/** dwarf-fighter-1's derived ability spread (Str 16 base + the race's chosen +2 -> 18; pass67-character-panel-fixtures.json). */
const DWARF_FIGHTER = { str: 18, con: 16, dex: 12, int: 10, wis: 13, cha: 8 };
const COVERING_ATTACK = 'ID_FMP_POWER_1427';
const COVERING_ATTACK_HASH = '1aa534e5e5bd00cd8481c39024c1a1c6eb4b617448a960b7a4e50c9120c6366f';
const CLEAVE = 'ID_FMP_POWER_992';
// pass69 review follow-up 2: the compound-anchor rows, from the same retained snapshot. Both are Warlord cards
// rather than this fixture's own, but they are the corpus's canonical spelling of the ally subject this file's
// who-grammar table governs, so the probes sit beside the table that decides them.
const GUARDING_ATTACK = 'ID_FMP_POWER_1064';
const GUARDING_ATTACK_HASH = 'dc2aeb86ab5e824fa860f2f746183f1a4f05af7108f0152aad8e69ce7e8f0830';
const COORDINATED_OFFENSIVE = 'ID_FMP_POWER_10119';
const COORDINATED_OFFENSIVE_HASH = '0464adcd820a047a1764ad41def50b6ed3f5962d88c8af98202b91a34fc1f1c6';
const WARLORD = { str: 18, con: 14, dex: 12, int: 13, wis: 10, cha: 16 };
// pass69 (report wYR8UhPOKysFkfPyoTG5): the ticket's own card, from the same retained snapshot.
const BONE_CRUSHER = 'ID_FMP_POWER_10507';
const BONE_CRUSHER_HASH = '3b1f5bb328b93f1c1dfc6e5ab6d7fa722bfc6764ff54dd31366f88fce0f6cb33';
const CLEAVE_HASH = '3c8d37a0638515298b5f891a8ca0686aa510e34c9bccf477e674c1c2a66fa99e';

describe('Covering Attack (Fighter Attack 1, PHB) — "an ally of yours adjacent to the TARGET can shift up to 2 squares"', () => {
  it('[printed] the shift is ONE ally, adjacent to the TARGET, not every ally adjacent to the attacker', () => {
    assert.match(
      printed(COVERING_ATTACK, COVERING_ATTACK_HASH, 'Hit'),
      /an ally of yours adjacent to the target can shift up to 2 squares/i,
    );
  });

  // GAP-1: `whoFrom()` (packages/shared/src/combat/effectText.ts, the ally+adjacent branch around
  // line 266-273) only special-cases "one ally .../a single ally ... adjacent" (the literal words "one"
  // or "a single"); Covering Attack's card uses the equally common "AN ally ... adjacent to the target"
  // phrasing, which falls through to the generic bucket and — because the possessive test at line 272
  // ("target's"/"targets'") does not match a bare "adjacent to the target" — returns 'eachAdjacentAlly'.
  // `eachAdjacentAlly` resolves at runtime (effects.ts:183) to EVERY ally adjacent to the ACTOR, not one
  // ally adjacent to the TARGET: wrong cardinality (each vs. one) and wrong anchor (attacker vs. target).
  it('compiles the shift as one ally adjacent to the target, not every ally adjacent to the attacker', () => {
    const { def, notAutomated } = compileSourcePower(COVERING_ATTACK, COVERING_ATTACK_HASH, {
      level: 1, className: 'fighter', abilities: DWARF_FIGHTER, attackBonus: 7, weaponDieExpr: '1d8',
    });
    assert.deepEqual(notAutomated, []);
    const shift = def.hit.find(e => e.kind === 'shift');
    assert.ok(shift, 'no shift rider compiled at all');
    // RAW: exactly one ally, chosen because it is adjacent to the TARGET (not the attacker's own neighbours).
    assert.notEqual((shift as { who?: string }).who, 'eachAdjacentAlly', 'must not be every ally adjacent to the attacker');
  });

  it('the compiled shift names ONE ally, measured to the TARGET', () => {
    const { def } = compileSourcePower(COVERING_ATTACK, COVERING_ATTACK_HASH, {
      level: 1, className: 'fighter', abilities: DWARF_FIGHTER, attackBonus: 7, weaponDieExpr: '1d8',
    });
    const shift = def.hit.find(e => e.kind === 'shift') as { who?: string; squares?: number } | undefined;
    // "adjacent to the target" is "within 1 square of the target" — the within-N subject the engine already
    // resolves (`withinCandidates` anchors on `env.targetId`, filters to the actor's side and excludes the
    // actor); "an" makes it one, chosen (a `chooseTarget` decision at the table, the engine's pick in a delve).
    assert.equal(shift?.who, 'oneAllyWithin1OfTarget');
    assert.equal(shift?.squares, 2);
  });
});

describe('the who grammar for an ally subject — the count and the anchor are read separately', () => {
  // pass69 finding 5, generalised. Before this, the singular branch recognised only the literal words
  // "one"/"a single" and the plural branch's possessive test ("the TARGET'S allies") did not match a bare
  // "adjacent to the target", so every other spelling collapsed to `eachAdjacentAlly` — every ally adjacent to
  // the ATTACKER. Corpus: 141 elements anchor an ally subject on the target with "adjacent to the target".
  const cases: Array<[string, string]> = [
    ['an ally of yours adjacent to the target', 'oneAllyWithin1OfTarget'],
    ['one ally adjacent to the target', 'oneAllyWithin1OfTarget'],
    ['each ally adjacent to the target', 'eachAllyWithin1OfTarget'],
    ['an ally within 5 squares of the target', 'oneAllyWithin5OfTarget'],
    // The anchor stays the ATTACKER when the card says so: "each ally adjacent to you" is the actor's own
    // neighbours. pass69 residual 3: the SINGULAR forms anchored on the attacker are one ally who is actually
    // there ("within 1 square of you"), not the generic single-ally selector that enforced no adjacency — and
    // "AN ally … adjacent" was read as a plural before that, moving every neighbour at once.
    ['each ally adjacent to you', 'eachAdjacentAlly'],
    ['one ally adjacent to you', 'oneAllyWithin1'],
    ['an ally adjacent to you', 'oneAllyWithin1'],
    // pass69 review follow-up 2: a COMPOUND anchor names two places and either will do. Reading only the first
    // half anchored the rider on the attacker, so on the common board — the ally beside the enemy, not beside
    // the caster — it found nobody and did nothing while the audit counted the line automated.
    ['one ally adjacent to you or the target', 'oneAllyWithin1OfSelfOrTarget'],
    ['an ally adjacent to you or the target', 'oneAllyWithin1OfSelfOrTarget'],
    ['one ally adjacent to you or to the target', 'oneAllyWithin1OfSelfOrTarget'],
    ['an ally adjacent to you or the target enemy', 'oneAllyWithin1OfSelfOrTarget'],
    ['one ally adjacent to you or to a target of that power', 'oneAllyWithin1OfSelfOrTarget'],
    ['one ally adjacent to you or adjacent to any target of the attack', 'oneAllyWithin1OfSelfOrTarget'],
    // Printed the other way round, which two corpus rows are (Offensive Spin Slash, Leaf on the Wind).
    ['an ally adjacent to the target or you', 'oneAllyWithin1OfSelfOrTarget'],
    // The ARTICLE decides the count at a compound anchor exactly as it does at a single one: Sacred Shielding
    // and Surging Assault print "EACH ally adjacent to you or the target", and used to reach only the allies
    // beside the ATTACKER — the same defect in plural form.
    ['each ally adjacent to you or to the target', 'eachAllyWithin1OfSelfOrTarget'],
    ['each ally adjacent to you or the target', 'eachAllyWithin1OfSelfOrTarget'],
    ['every ally adjacent to the target or you', 'eachAllyWithin1OfSelfOrTarget'],
    // "the target's ATTACKS" is not "the target's allies": a card may name both and still mean the actor's ally.
    ["one ally adjacent to you or the target gains a +2 power bonus to AC against the target's attacks", 'oneAllyWithin1OfSelfOrTarget'],
    // A second anchor that is a COMPANION or a familiar is somebody else's rule, and untouched by this one.
    ['one ally adjacent to you or to the djinnling', 'oneAllyWithin1'],
    // An "or" that is not a second anchor at all leaves the single anchor alone.
    ['one ally adjacent to you before or after you take the action', 'oneAllyWithin1'],
    ['an ally adjacent to you uses his or her second wind', 'oneAllyWithin1'],
    // A phrase naming no adjacency at all still falls to the generic selector (Appendix D #29).
    ['an ally', 'ally'],
    // A POSSESSIVE names the target's own allies, not the actor's — unchanged.
    ["each of the target's allies adjacent to the target", 'targetAlliesAdjacent'],
  ];
  for (const [phrase, want] of cases) {
    it(`"${phrase}" -> ${want}`, () => {
      assert.equal(whoFrom(phrase, { who: 'hit' }), want);
    });
  }
});

describe('guard — Cleave (Fighter Attack 1, PHB): "an enemy adjacent to you OTHER THAN THE TARGET"', () => {
  it('[source] the auto-damage rider is scoped to one adjacent enemy, excluding the target the who-grammar and the runtime both honour', () => {
    assert.match(printed(CLEAVE, CLEAVE_HASH, 'Hit'), /an enemy adjacent to you other than the target takes damage/i);
    const { def, notAutomated } = compileSourcePower(CLEAVE, CLEAVE_HASH, {
      level: 1, className: 'fighter', abilities: DWARF_FIGHTER, attackBonus: 7, weaponDieExpr: '1d8',
    });
    assert.deepEqual(notAutomated, []);
    const rider = def.hit.find(e => e.kind === 'damage' && (e as { who?: string }).who);
    assert.equal((rider as { who?: string } | undefined)?.who, 'oneAdjacentEnemy', 'compiled shape names the correct who-selector');
    // The selector's own runtime semantics (effects.ts adjacentEnemyCandidates) filter `c.id !== exceptId`
    // where `exceptId` is the primary target — the "other than the target" clause is not lost, only implicit
    // in the selector's own definition, unlike Covering Attack's ally rider above.
  });
});

describe('pass69 residual 3 — one ally at the anchor, chosen by the seat when more than one qualifies', () => {
  // Covering Attack's rider moves ONE ally, chosen because it stands beside the target. With two such allies
  // the seat is asked which; the answer moves that one and nobody else. Automated play takes the engine's pick
  // (`withinCandidates` orders conscious-first, then nearest, then by id) without opening a window.
  const board = (opts: { table: boolean }) => {
    const { def } = compileSourcePower(COVERING_ATTACK, COVERING_ATTACK_HASH, {
      level: 1, className: 'fighter', abilities: DWARF_FIGHTER, attackBonus: 60, weaponDieExpr: '1d8',
    });
    const card = power({ ...def, id: 'cover', attack: { ...def.attack!, bonus: 60 } });
    const r = runner(encounter({
      ...(opts.table ? { options: { mode: 'table' as const, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: false } } : {}),
      battlefield: arena(14, 10),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 40, controller: 'player:a', powers: [card] }),
        monster('foe', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
        pc('allyA', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 3, controller: 'player:b' }),
        pc('allyB', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 2, controller: 'player:c' }),
        pc('allyFar', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 1, controller: 'player:d' }),
      ],
    }));
    r.start();
    r.d20(20).die(8, 5);
    return r;
  };
  const posOf = (r: ReturnType<typeof board>, id: string) => `${r.at(id).pos.x},${r.at(id).pos.y}`;

  it('two allies beside the target: the seat is asked which one, and only that one moves', () => {
    const r = board({ table: true });
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'cover', targetIds: ['foe'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget');
    assert.ok(d, 'the seat is asked');
    assert.equal(d!.forId, 'hero', 'the attacker chooses — it is their rider');
    assert.deepEqual([...(d as { candidates: string[] }).candidates].sort(), ['allyA', 'allyB'],
      'only the allies standing beside the TARGET are candidates');
    assert.match((d as { reason: string }).reason, /choose the ally adjacent to the target/,
      `the row says which creature and where; observed "${(d as { reason: string }).reason}"`);
    const before = { allyA: posOf(r, 'allyA'), allyB: posOf(r, 'allyB'), allyFar: posOf(r, 'allyFar') };
    r.do({ type: 'ChooseTarget', actorId: 'hero', decisionId: d!.id, targetId: 'allyB' });
    // 0.8.351 (T-WARLORD-A, plan decision 1): the chosen ally's OWN seat (player:c) now aims its shift — S5 had walked it
    // to the engine's square. Its own square is among the lit ones; a real square is taken here.
    const move = r.state.pendingDecisions.find((x): x is Extract<typeof x, { kind: 'moveDestination' }> => x.kind === 'moveDestination');
    assert.ok(move, 'the chosen ally is asked where it shifts');
    assert.equal(move!.forId, 'allyB');
    assert.ok(move!.candidates.some(c => `${c.x},${c.y}` === before.allyB), 'staying put is offered');
    const cell = move!.candidates.find(c => `${c.x},${c.y}` !== before.allyB)!;
    r.do({ type: 'ChooseMoveDestination', actorId: 'allyB', decisionId: move!.id, cell });
    assert.notEqual(posOf(r, 'allyB'), before.allyB, 'the chosen ally shifts');
    assert.equal(posOf(r, 'allyA'), before.allyA, 'the other adjacent ally does not — "an ally" is one');
    assert.equal(posOf(r, 'allyFar'), before.allyFar, 'and an ally elsewhere was never in it');
  });

  it('automated play takes the engine\u2019s pick without a window, and still moves exactly one', () => {
    const r = board({ table: false });
    const before = { allyA: posOf(r, 'allyA'), allyB: posOf(r, 'allyB'), allyFar: posOf(r, 'allyFar') };
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'cover', targetIds: ['foe'] });
    assert.equal(r.state.pendingDecisions.some(x => x.kind === 'chooseTarget'), false, 'nothing is asked');
    const moved = (['allyA', 'allyB', 'allyFar'] as const).filter(id => posOf(r, id) !== before[id]);
    assert.equal(moved.length, 1, `exactly one ally shifts; observed ${moved.join(', ') || 'none'}`);
    assert.notEqual(moved[0], 'allyFar', 'and it is one of the two beside the target');
  });
});

describe('pass69 review follow-up 2 — "one ally adjacent to you OR THE TARGET" is one ally at EITHER place', () => {
  // 47 rows in the retained 2026-09-08 snapshot print this compound anchor. Only the first half was read, so
  // the rider anchored on the attacker alone: with the ally beside the enemy — the board these cards are
  // written for — it found nobody and did nothing, while the coverage gate counted the line automated. Two of
  // those rows, compiled from the retained text and then fired.

  /** The ally stands beside the TARGET and nowhere near the attacker: the half that used to be dropped. */
  const board = (def: ReturnType<typeof compileSourcePower>['def'], opts: { table: boolean; second?: boolean }) => {
    const card = power({ ...def, id: 'card', attack: { ...def.attack!, bonus: 60 } });
    const r = runner(encounter({
      ...(opts.table ? { options: { mode: 'table' as const, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: false } } : {}),
      battlefield: arena(14, 10),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 40, controller: 'player:a', powers: [card] }),
        monster('foe', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
        // beside the TARGET, four squares from the attacker
        pc('nearFoe', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 3, controller: 'player:b' }),
        // beside the ATTACKER, only in the board that needs a second candidate
        ...(opts.second ? [pc('nearHero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 2, controller: 'player:c' })] : []),
        // nowhere near either anchor
        pc('far', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 1, controller: 'player:d' }),
      ],
    }));
    r.start();
    r.d20(20).die(8, 5);
    return r;
  };

  it('[printed] both rows name two anchors, and the compiled subject carries both', () => {
    assert.match(printed(GUARDING_ATTACK, GUARDING_ATTACK_HASH, 'Hit'), /one ally adjacent to you or the target gains a \+2 power bonus to AC/i);
    assert.match(printed(COORDINATED_OFFENSIVE, COORDINATED_OFFENSIVE_HASH, 'Hit'), /one ally adjacent to you or to the target can shift 1 square/i);
    for (const [id, hash] of [[GUARDING_ATTACK, GUARDING_ATTACK_HASH], [COORDINATED_OFFENSIVE, COORDINATED_OFFENSIVE_HASH]] as const) {
      const { def } = compileSourcePower(id, hash, { level: 1, className: 'warlord', abilities: WARLORD, attackBonus: 7, weaponDieExpr: '1d8' });
      const rider = def.hit.find(e => (e as { who?: string }).who === 'oneAllyWithin1OfSelfOrTarget');
      assert.ok(rider, `${id}: the compiled rider names BOTH anchors; got ${JSON.stringify(def.hit.map(e => [e.kind, (e as { who?: string }).who]))}`);
    }
  });

  it('Coordinated Offensive: the ally beside the TARGET shifts — the half that used to be dropped', () => {
    const { def } = compileSourcePower(COORDINATED_OFFENSIVE, COORDINATED_OFFENSIVE_HASH, {
      level: 1, className: 'warlord', abilities: WARLORD, attackBonus: 60, weaponDieExpr: '1d8',
    });
    const r = board(def, { table: false });
    const before = { nearFoe: `${r.at('nearFoe').pos.x},${r.at('nearFoe').pos.y}`, far: `${r.at('far').pos.x},${r.at('far').pos.y}` };
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'card', targetIds: ['foe'] });
    assert.notEqual(`${r.at('nearFoe').pos.x},${r.at('nearFoe').pos.y}`, before.nearFoe,
      'the only ally at either anchor is the one beside the target, and it shifts');
    assert.equal(`${r.at('far').pos.x},${r.at('far').pos.y}`, before.far, 'an ally at neither anchor was never in it');
  });

  it('Guarding Attack: with an ally at EACH anchor the seat is asked which, and the row names both places', () => {
    const { def } = compileSourcePower(GUARDING_ATTACK, GUARDING_ATTACK_HASH, {
      level: 1, className: 'warlord', abilities: WARLORD, attackBonus: 60, weaponDieExpr: '1d8',
    });
    const r = board(def, { table: true, second: true });
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'card', targetIds: ['foe'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget');
    assert.ok(d, 'the seat is asked which ally takes the bonus');
    assert.deepEqual([...(d as { candidates: string[] }).candidates].sort(), ['nearFoe', 'nearHero'],
      'both anchors are offered, and an ally at neither is not');
    assert.match((d as { reason: string }).reason, /choose the ally adjacent to you or the target/,
      `the row says where, in the card's own words; observed "${(d as { reason: string }).reason}"`);
    r.do({ type: 'ChooseTarget', actorId: 'hero', decisionId: d!.id, targetId: 'nearFoe' });
    assert.ok(r.at('nearFoe').conditions.some(c => c.kind === 'defenseBonus'), 'the chosen ally holds the +2 to AC');
    assert.equal(r.at('nearHero').conditions.some(c => c.kind === 'defenseBonus'), false, '"one ally" is one — the other does not');
  });

  it('nobody at either anchor is simply nobody: no window, no refusal, the attack still resolves', () => {
    const { def } = compileSourcePower(COORDINATED_OFFENSIVE, COORDINATED_OFFENSIVE_HASH, {
      level: 1, className: 'warlord', abilities: WARLORD, attackBonus: 60, weaponDieExpr: '1d8',
    });
    const card = power({ ...def, id: 'card', attack: { ...def.attack!, bonus: 60 } });
    const r = runner(encounter({
      options: { mode: 'table', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: false },
      battlefield: arena(14, 10),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 40, controller: 'player:a', powers: [card] }),
        monster('foe', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
        pc('far', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 1, controller: 'player:d' }),
      ],
    }));
    r.start();
    r.d20(20).die(8, 5);
    const before = `${r.at('far').pos.x},${r.at('far').pos.y}`;
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'card', targetIds: ['foe'] }).legal, true,
      'the attack is legal with nobody to pick');
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'card', targetIds: ['foe'] });
    assert.equal(r.state.pendingDecisions.some(x => x.kind === 'chooseTarget'), false, 'and nothing is asked');
    assert.equal(`${r.at('far').pos.x},${r.at('far').pos.y}`, before, 'the distant ally does not move');
    assert.ok(r.at('foe').hp < 200, 'the swing itself still landed');
  });
});

describe('pass69 (report wYR8UhPOKysFkfPyoTG5) — a vulnerability with no damage TYPE', () => {
  // "The target gains vulnerable 10 to weapon attacks (save ends)" compiled to effect: [] with the whole
  // sentence in notAutomated, because every vulnerable rule required a damage type. It is the most visible
  // line on the card and it was silently absent at the table. Two shapes carry no type and still say exactly
  // what they mean: a BARE "vulnerable N" (all damage), and one SCOPED to a class of attack or to the
  // attacks of the creature that applied it.

  /** A swing that always hits for a known, flat amount, so the +N is read off the hit points directly. */
  const swing = (id: string, keywords: string[]) => power({
    id, name: id, keywords,
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 90, kind: 'melee' },
    hit: [{ kind: 'damage', damage: { flat: 6, type: [] } }],
  });

  /** Bone Crusher lands, the hero's turn ends, and the STRIKER — a different creature — swings once. One
   *  fresh encounter per measurement, so each swing is the first action of a clean turn. */
  const costOfSwing = (id: string, keywords: string[]) => {
    const { def } = compileSourcePower(BONE_CRUSHER, BONE_CRUSHER_HASH, {
      level: 9, className: 'fighter', abilities: DWARF_FIGHTER, attackBonus: 90, weaponDieExpr: '1d8',
    });
    const card = power({ ...def, id: 'bone', attack: { ...def.attack!, bonus: 90 } });
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 90, level: 9, powers: [card] }),
        monster('foe', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 900, hp: 900 }),
        pc('striker', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 80, level: 9, powers: [swing('sw', keywords)] }),
      ],
    }));
    r.start();
    r.d20(20).die(8, 5);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'bone', targetIds: ['foe'] });
    assert.ok(r.at('foe').conditions.some(c => c.kind === 'vulnerable'), 'the target carries the vulnerability');
    r.do({ type: 'EndTurn', actorId: 'hero' });
    const before = r.at('foe').hp;
    r.d20(20);
    r.do({ type: 'Attack', actorId: 'striker', powerId: 'sw', targetIds: ['foe'] });
    return before - r.at('foe').hp;
  };

  it('[printed] Bone Crusher says it, and the sentence now compiles instead of being reported', () => {
    assert.match(printed(BONE_CRUSHER, BONE_CRUSHER_HASH, 'Effect'), /vulnerable 10 to weapon attacks \(save ends\)/i);
    const { def, notAutomated } = compileSourcePower(BONE_CRUSHER, BONE_CRUSHER_HASH, {
      level: 9, className: 'fighter', abilities: DWARF_FIGHTER, attackBonus: 14, weaponDieExpr: '1d8',
    });
    assert.equal(notAutomated.filter(n => /vulnerab/i.test(n)).length, 0,
      `the vulnerability is no longer reported; got ${JSON.stringify(notAutomated)}`);
    const v = def.effect.find(e => e.kind === 'vulnerable') as { value: number; type: string; scope?: { attackClass?: string }; duration: string } | undefined;
    assert.ok(v, `the Effect line compiles a vulnerability; got ${JSON.stringify(def.effect.map(e => e.kind))}`);
    assert.equal(v!.value, 10);
    assert.equal(v!.type, 'all', 'no type named is ALL damage — what the engine has always read a missing type as');
    assert.equal(v!.scope?.attackClass, 'weapon', 'and the scope the card printed rides with it');
    assert.equal(v!.duration, 'saveEnds');
  });

  it('through the engine: a WEAPON attack by anyone takes the +10, an implement attack and an untyped swing do not', () => {
    // The striker never touched Bone Crusher: "to weapon attacks" is about the ATTACK, not the attacker.
    assert.equal(costOfSwing('wpn', ['weapon']), 16, 'a weapon attack pays 6 + 10');
    assert.equal(costOfSwing('imp', ['implement']), 6, 'an implement attack pays 6');
    assert.equal(costOfSwing('plain', []), 6, 'an attack of no class pays 6');
  });

  it('"vulnerable 5 to your attacks" reaches the attacks of the creature that applied it, and nobody else\'s', () => {
    const card = power({
      id: 'mine', name: 'Mine', keywords: ['implement'],
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 90, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { flat: 6, type: [] } }],
      effect: parseEffectText('The target gains vulnerable 5 to your attacks until the end of your next turn.',
        { actorName: 'marker', keywords: [], who: 'effect' } as never).effects,
    });
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('marker', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 90, powers: [card, swing('markerSwing', ['weapon'])] }),
        monster('foe', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 900, hp: 900 }),
        pc('other', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 80, powers: [swing('otherSwing', ['weapon'])] }),
      ],
    }));
    r.start();
    r.d20(20);
    r.do({ type: 'Attack', actorId: 'marker', powerId: 'mine', targetIds: ['foe'] });
    assert.ok(r.at('foe').conditions.some(c => c.kind === 'vulnerable'), 'the target carries it');
    const pay = (actor: string, id: string) => {
      const before = r.at('foe').hp;
      r.d20(20);
      r.do({ type: 'Attack', actorId: actor, powerId: id, targetIds: ['foe'] });
      return before - r.at('foe').hp;
    };
    // The marker's own second swing is bought with an action point, so both swings land inside the window
    // the card printed and nothing else changes between them.
    r.do({ type: 'SpendActionPoint', actorId: 'marker' });
    assert.equal(pay('marker', 'markerSwing'), 11, 'the marker\'s own attack pays 6 + 5');
    r.do({ type: 'EndTurn', actorId: 'marker' });
    assert.equal(pay('other', 'otherSwing'), 6, 'another creature\'s identical attack pays 6');
  });

  it('a scoped vulnerability reaches ATTACKS only — ongoing damage from the same creature ticks unchanged', () => {
    // Review of 5be9b23d..9cda2aec. The attacker branch compared `sourceId` alone, and ONGOING damage carries
    // the id of whoever inflicted it (turns.ts, the OngoingTicked packet), so "vulnerable 10 to your attacks"
    // plus an "ongoing 5" from the same creature ticked for 15. Every scope here is about attacks, so the
    // first question is whether this damage is one at all.
    const card = power({
      id: 'both', name: 'Both', keywords: ['weapon'],
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 90, kind: 'melee' },
      hit: [
        ...parseEffectText('The target gains vulnerable 10 to your attacks (save ends).',
          { actorName: 'marker', keywords: [], who: 'hit' } as never).effects,
        { kind: 'condition', condition: 'ongoing', duration: 'saveEnds', who: 'target', data: { amount: 5, damageType: 'untyped' } },
      ],
    });
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('marker', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 90, powers: [card, swing('markerSwing', ['weapon'])] }),
        monster('foe', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 900, hp: 900 }),
      ],
    }));
    r.start();
    r.d20(20);
    r.do({ type: 'Attack', actorId: 'marker', powerId: 'both', targetIds: ['foe'] });
    assert.ok(r.at('foe').conditions.some(c => c.kind === 'vulnerable'), 'the vulnerability landed');
    assert.ok(r.at('foe').conditions.some(c => c.kind === 'ongoing'), 'and so did the ongoing damage');
    // The marker's own attack still pays the extra: the scope is narrowed, not switched off.
    r.do({ type: 'SpendActionPoint', actorId: 'marker' });
    const beforeSwing = r.at('foe').hp;
    r.d20(20);
    r.do({ type: 'Attack', actorId: 'marker', powerId: 'markerSwing', targetIds: ['foe'] });
    assert.equal(beforeSwing - r.at('foe').hp, 16, "the marker's own attack pays 6 + 10");
    // The tick is the ongoing damage and nothing else. Ongoing damage ticks at the START of the sufferer's
    // turn, so the drop lands as the marker's turn ends and the foe's begins.
    const beforeTick = r.at('foe').hp;
    r.do({ type: 'EndTurn', actorId: 'marker' });
    assert.equal(beforeTick - r.at('foe').hp, 5, 'the ongoing tick is 5, not 15 — ongoing damage is not an attack');
  });

  it('an EFFECT line\'s automatic damage on a weapon power is not a weapon ATTACK either', () => {
    // The same defect from the other side, found while fixing the reviewer's: a rider's packet took its class
    // from the power's keywords wherever it ran, so an Effect line's automatic damage on a weapon-keyword
    // power answered "to weapon attacks". A HIT or MISS rider is the attack's damage; an Effect line is not.
    const marker = power({
      id: 'mark', name: 'Mark', keywords: ['weapon'],
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 90, kind: 'melee' },
      hit: parseEffectText('The target gains vulnerable 10 to weapon attacks (save ends).',
        { actorName: 'hero', keywords: [], who: 'hit' } as never).effects,
    });
    // A second weapon-keyworded card whose damage is on its EFFECT line: it rolls against nobody's defences.
    const effectOnly = power({
      id: 'auto', name: 'Auto', keywords: ['weapon'],
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      effect: [{ kind: 'damage', damage: { flat: 6, type: [] }, who: 'target' }],
    });
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 90, powers: [marker, effectOnly] }),
        monster('foe', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 900, hp: 900 }),
      ],
    }));
    r.start();
    r.d20(20);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'mark', targetIds: ['foe'] });
    assert.ok(r.at('foe').conditions.some(c => c.kind === 'vulnerable'), 'the vulnerability landed');
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    const before = r.at('foe').hp;
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'auto', targetIds: ['foe'] });
    assert.equal(before - r.at('foe').hp, 6, 'the Effect line pays 6 — it is not a weapon attack, whatever the keywords say');
  });

  it('a BARE "vulnerable 10" is vulnerability to all damage, whatever the attack was', () => {
    const bareCost = (keywords: string[]) => {
      const card = power({
        id: 'bare', name: 'Bare', keywords: ['implement'],
        area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
        attack: { vs: 'ac', bonus: 90, kind: 'melee' },
        hit: [{ kind: 'damage', damage: { flat: 6, type: [] } }],
        effect: parseEffectText('The target gains vulnerable 10 until the end of your next turn.',
          { actorName: 'hero', keywords: [], who: 'effect' } as never).effects,
      });
      const r = runner(encounter({
        battlefield: arena(14, 10),
        combatants: [
          pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 90, powers: [card] }),
          monster('foe', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 900, hp: 900 }),
          pc('striker', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 80, powers: [swing('sw', keywords)] }),
        ],
      }));
      r.start();
      r.d20(20);
      r.do({ type: 'Attack', actorId: 'hero', powerId: 'bare', targetIds: ['foe'] });
      assert.ok(r.at('foe').conditions.some(c => c.kind === 'vulnerable'), 'the target carries it');
      r.do({ type: 'EndTurn', actorId: 'hero' });
      const before = r.at('foe').hp;
      r.d20(20);
      r.do({ type: 'Attack', actorId: 'striker', powerId: 'sw', targetIds: ['foe'] });
      return before - r.at('foe').hp;
    };
    assert.equal(bareCost(['weapon']), 16, 'a weapon attack pays 6 + 10');
    assert.equal(bareCost(['implement']), 16, 'so does an implement attack');
    assert.equal(bareCost([]), 16, 'and so does an attack of no class — "vulnerable 10" names nothing to exclude');
  });

  it('a TYPED vulnerability is untouched: three printed rows compile exactly as they did', () => {
    // The new rule must not reach a sentence that already worked. 293 corpus mentions name a type.
    const rows = [
      'The target gains vulnerable 5 fire until the end of your next turn.',
      'The target gains vulnerability 5 to radiant damage until the end of your next turn.',
      'The target gains vulnerable 5 + your Intelligence modifier to all damage (save ends).',
    ];
    const want = [
      '[{"kind":"vulnerable","value":5,"type":"fire","duration":"eont","who":"target"}]',
      '[{"kind":"vulnerable","value":5,"type":"radiant","duration":"eont","who":"target"}]',
      '[{"kind":"vulnerable","value":5,"type":"all","ability":"int","duration":"saveEnds","who":"target"}]',
    ];
    rows.forEach((row, i) => {
      const out = parseEffectText(row, { actorName: 'hero', keywords: [], who: 'hit' } as never);
      assert.equal(JSON.stringify(out.effects), want[i], `typed row ${i + 1} is byte-identical: ${row}`);
      assert.deepEqual(out.notAutomated, [], `typed row ${i + 1} reports nothing`);
    });
  });
});
