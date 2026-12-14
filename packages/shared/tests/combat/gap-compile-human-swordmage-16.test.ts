/**
 * GAP HUNT (pass69 — compiler verdict audit): human-swordmage-16.
 *
 * Fixture: `pass67-character-panel-fixtures.json`'s `human-swordmage-16`
 * (Swordmage, level 16, Coronal Guard paragon path) seats Deep Freeze
 * (Daily:1, ID_FMP_POWER_3340) and the Superior Fortitude feat
 * (ID_FMP_FEAT_3152). Full findings: rules-compiler/pass69-compile-audit-panel.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-compile-human-swordmage-16.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileSourcePower, compileSourceFeature, printed } from './gap-compile-source.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { arena, encounter, monster, pc, power, runner } from './harness.js';

/** human-swordmage-16's derived ability spread (the fixture's own stamp: Con/Int raised at 4/8/14). */
const SWORDMAGE_16 = { str: 15, con: 18, dex: 11, int: 22, wis: 13, cha: 12 };
const DEEP_FREEZE = 'ID_FMP_POWER_3340';
const DEEP_FREEZE_HASH = 'a81a94db02a7fbc9f6cd3c748adcbe8052184d6941c3b16848037da25b1083b3';
const SUPERIOR_FORTITUDE = 'ID_FMP_FEAT_3152';
const SUPERIOR_FORTITUDE_HASH = 'b557ae1c69453ce89ba0552fb3ef32dbe12fb033ae60b89be6561dfcd193e751';
/** Two more source-backed multi-tail feats, added by the compiler-fix lane from the same read-only source API.
 *  Rows added after the audit carry `sourceHash` = sha256 of the canonical JSON of the retained `source` object;
 *  the guard is the same — a probe fails loudly if the printed card ever drifts. */
const FROZEN_SOUL = 'ID_FMP_FEAT_3562';
const FROZEN_SOUL_HASH = '8a49fd2f01a4cf9d89cc238e21aa9679a612d23e98be95398a5b1577209fbd0c';
const RESOURCEFUL_LEADER = 'ID_FMP_FEAT_2547';
const RESOURCEFUL_LEADER_HASH = '3163f81221653a0dcf80ff9007bc25ea81656719184029aebf9db7fadb8a2d14';

describe('Deep Freeze (Swordmage Attack 5, FRPG) — a standing until-end-of-encounter hazard, not immediate self-damage', () => {
  it('[printed] "any enemy" that moves adjacent to or starts its turn adjacent to the TARGET takes the cold damage — not the target itself, not now', () => {
    assert.match(
      printed(DEEP_FREEZE, DEEP_FREEZE_HASH, 'Effect'),
      /until the end of the encounter, any enemy takes 1d10 cold damage when it moves adjacent to or starts its turn adjacent to the target/i,
    );
  });

  // GAP-6: the same root cause as GAP-2 (Commanding Confrontation) reached through the bare-damage-
  // expression branch of effectText.ts instead of the ability-modifier one: "any enemy takes 1d10 cold
  // damage" is extracted as an immediate `effect` entry applied to THIS power's own target, while the
  // "when it moves adjacent to or starts its turn adjacent to the target" clause that actually GATES it
  // (a standing hazard against OTHER, later-arriving enemies, lasting until the end of the encounter) is
  // separately dropped into `notAutomated`. Deep Freeze would deal 1d10 bonus cold damage to its own hit
  // target immediately, and set up no lasting hazard at all.
  it('does not deal the 1d10 cold hazard damage to its own target immediately', () => {
    const { def } = compileSourcePower(DEEP_FREEZE, DEEP_FREEZE_HASH, {
      level: 16, className: 'swordmage', abilities: SWORDMAGE_16, attackBonus: 17, weaponDieExpr: '1d8',
    });
    const immediateOnTarget = def.effect.some(e => e.kind === 'damage' && (e as { who?: string }).who === 'target');
    assert.equal(immediateOnTarget, false, 'the cold damage must not land on Deep Freeze\'s own hit target right now');
  });

  it('compiles a standing hazard: a radius-1 zone that FOLLOWS the sealed target, for the encounter', () => {
    const { def, notAutomated } = compileSourcePower(DEEP_FREEZE, DEEP_FREEZE_HASH, {
      level: 16, className: 'swordmage', abilities: SWORDMAGE_16, attackBonus: 17, weaponDieExpr: '1d8',
    });
    assert.deepEqual(notAutomated, [], 'the sentence reads whole');
    assert.equal(def.effect.some(e => e.kind === 'damage'), false, 'nothing lands on the hit target now');
    const zone = def.effect.find(e => e.kind === 'zone') as {
      shape: { kind: string; size?: number }; follows?: string; duration?: string;
      effects: { filter?: string; onEnter?: Array<{ damage: { dice?: string; type?: string[] } }>; onStartTurn?: unknown[]; onEndTurn?: unknown[] };
    } | undefined;
    assert.ok(zone, 'a standing hazard is created');
    assert.deepEqual(zone?.shape, { kind: 'closeBurst', size: 1 }, '"adjacent to the target" is a radius of 1');
    assert.equal(zone?.follows, 'target', 'the neighbourhood is the TARGET\u2019s, and moves with it');
    assert.equal(zone?.duration, 'encounter');
    assert.equal(zone?.effects.filter, 'enemy', '"any enemy" is the CASTER\u2019s enemies — the zone is the caster\u2019s');
    // "moves adjacent to OR starts its turn adjacent to" is two turn-boundary events, and the zone table runs both.
    assert.equal(zone?.effects.onEnter?.[0]?.damage.dice, '1d10');
    assert.deepEqual(zone?.effects.onEnter?.[0]?.damage.type, ['cold']);
    assert.ok(zone?.effects.onStartTurn?.length, 'and the start-of-turn half');
    assert.equal(zone?.effects.onEndTurn, undefined, 'the card names no end-of-turn half');
  });

  it('the hazard stands where the card says: an enemy walking beside the sealed target takes it, the caster does not', () => {
    const { def } = compileSourcePower(DEEP_FREEZE, DEEP_FREEZE_HASH, {
      level: 16, className: 'swordmage', abilities: SWORDMAGE_16, attackBonus: 60, weaponDieExpr: '1d8',
    });
    const card = power({ ...def, id: 'deep-freeze', attack: { ...def.attack!, bonus: 60 } });
    const r = runner(encounter({
      battlefield: arena(16, 10),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 40, powers: [card] }),
        monster('sealed', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, hp: 200 }),
        monster('other', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 200, hp: 200 }),
      ],
    }));
    r.start();
    r.d20(20).die(10, 6);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'deep-freeze', targetIds: ['sealed'] });
    const zone = r.state.zones.find(z => z.label === 'Deep Freeze');
    assert.ok(zone, 'the hazard is standing');
    assert.equal(zone!.follows, 'sealed', 'centred on the creature the card names, not on the caster');
    assert.ok(zone!.cells.includes('4,2'), `the sealed creature's own neighbourhood; observed ${zone!.cells.join(' ')}`);
    assert.equal(zone!.cells.includes('2,2'), true, 'and it reaches the square the caster stands in…');
    const heroBefore = r.at('hero').hp;
    // …but the caster is not its own enemy: standing there costs the hero nothing.
    const otherBefore = r.at('other').hp;
    r.endTurn(); r.untilTurn('other');
    r.do({ type: 'Move', actorId: 'other', mode: 'walk', path: [{ x: 8, y: 2 }, { x: 7, y: 2 }, { x: 6, y: 2 }, { x: 5, y: 2 }, { x: 4, y: 2 }] });
    assert.ok(r.at('other').hp < otherBefore, 'an enemy that moves adjacent to the sealed target takes the cold damage');
    assert.equal(r.at('hero').hp, heroBefore, 'the caster stands inside its own hazard and takes nothing');
  });

  it('the rule is the SENTENCE shape, not the card: a synthetic hazard anchored on the target is the same zone', () => {
    const ctx = { who: 'effect' as const, sourceLabel: 'probe', abilities: SWORDMAGE_16 };
    const synthetic = parseEffectText(
      'Until the end of the encounter, any creature that ends its turn adjacent to the target takes 7 necrotic damage.', ctx);
    assert.deepEqual(synthetic.notAutomated, []);
    const zone = synthetic.effects.find(e => e.kind === 'zone') as
      { shape: { kind: string; size?: number }; follows?: string; duration?: string;
        effects: { filter?: string; onEndTurn?: Array<{ damage: { dice?: string; type?: string[] } }>; onEnter?: unknown[] } } | undefined;
    assert.ok(zone, `expected a following hazard; got ${JSON.stringify(synthetic.effects)}`);
    assert.deepEqual(zone?.shape, { kind: 'closeBurst', size: 1 });
    assert.equal(zone?.follows, 'target');
    assert.equal(zone?.effects.filter, 'creature', '"any creature", not "any enemy"');
    assert.equal(zone?.effects.onEndTurn?.[0]?.damage.dice, '7');
    assert.deepEqual(zone?.effects.onEndTurn?.[0]?.damage.type, ['necrotic']);
    assert.equal(zone?.effects.onEnter, undefined, 'this card names no movement half');
  });

  it('what the rule must NOT take: a qualifier the zone table cannot express still fails loud', () => {
    const ctx = { who: 'effect' as const, sourceLabel: 'probe', abilities: SWORDMAGE_16 };
    const gated = parseEffectText(
      'Until the end of the encounter, any enemy takes 5 fire damage when it starts its turn adjacent to the target if it is bloodied.', ctx);
    assert.equal(gated.effects.some(e => e.kind === 'aura' || e.kind === 'zone'), false,
      `a bloodied gate is not a zone filter; got ${JSON.stringify(gated.effects)}`);
    assert.notDeepEqual(gated.notAutomated, [], 'and it says so');
  });

  it('an anchor of YOU was already automated by the trigger reader, and still is — this rule adds the TARGET anchor', () => {
    // The self-anchored spelling never needed a zone: `triggerSentence`'s turn-boundary rule has read "any enemy
    // that ends its turn adjacent to you" as a granted trigger since S6. The gap was the anchor on a THIRD
    // creature, which no trigger filter can name. Pinned so the two readings stay distinct.
    const ctx = { who: 'effect' as const, sourceLabel: 'probe', abilities: SWORDMAGE_16 };
    const onSelf = parseEffectText('Until the end of the encounter, any enemy that ends its turn adjacent to you takes 5 fire damage.', ctx);
    assert.deepEqual(onSelf.notAutomated, []);
    assert.ok(onSelf.effects.some(e => e.kind === 'grantTrigger'), `got ${JSON.stringify(onSelf.effects.map(e => e.kind))}`);
    assert.equal(onSelf.effects.some(e => e.kind === 'zone'), false, 'the actor\u2019s own neighbourhood needs no zone');
  });
});

describe('Superior Fortitude (feat, Heroes of the Fallen Lands) — two independent level tiers, +Fortitude and resist:ongoing', () => {
  it('[printed] +3 Fortitude and resist 6 at Paragon tier (11th-20th level) — level 16 is Paragon', () => {
    assert.match(
      printed(SUPERIOR_FORTITUDE, SUPERIOR_FORTITUDE_HASH, 'Short Description'),
      /\+2\/\+3\/\+4 \(by tier\) to Fortitude; resist 3\/6\/9 \(by tier\) to ongoing damage/,
    );
  });

  // GAP-7: `applyScalingSentences()` (packages/shared/src/combat/effectText.ts:4547-4586, via
  // `applyScaledValue` at line 4478) processes "This bonus increases to +3 at 11th level and +4 at 21st
  // level." and "This resistance increases to 6 at 11th level and 9 at 21st level." as two SEPARATE
  // scaling tails in the same feature text, each resolved by rewriting the NEAREST signed number in the
  // preceding text. Because the Fortitude sentence's OWN number ("+2") has already been correctly
  // rewritten to "+3" by the FIRST tail before the loop reaches the SECOND ("resist 3", a bare unsigned
  // number) tail, the second substitution reaches back across the sentence boundary and overwrites the
  // Fortitude sentence's "+3" a second time (with the resist tail's OWN reached value, "6"), producing
  // "+6" feat bonus to Fortitude — while the resist sentence, whose own unsigned "3" was never a match
  // for the signed-number pattern the substitution looks for, is left un-scaled at "resist 3". This is
  // not cosmetic: `built.setup.defenses.fort` for this exact seat is 29, three points higher than the
  // independently-computed correct 26 (10 + half-level 8 + Con mod 4 + Human Defense Bonus 1 + Superior
  // Fortitude's correct paragon-tier +3).
  it('the level 16 (Paragon) Fortitude bonus reads +3, and the ongoing resist reads 6', () => {
    const c = compileSourceFeature(SUPERIOR_FORTITUDE, SUPERIOR_FORTITUDE_HASH, 'feat', { level: 16, abilities: SWORDMAGE_16 });
    const fortLine = c.lines.find(l => /feat bonus to Fortitude/i.test(l.text));
    const resistLine = c.lines.find(l => /resist \d+ to ongoing damage/i.test(l.text));
    assert.match(fortLine?.text ?? '', /\+3 feat bonus to Fortitude/);
    assert.match(resistLine?.text ?? '', /resist 6 to ongoing damage/);
  });

  it('each tier is read at its own level: heroic +2 / resist 3, paragon +3 / resist 6, epic +4 / resist 9', () => {
    for (const [level, bonus, resist] of [[1, 2, 3], [11, 3, 6], [16, 3, 6], [21, 4, 9]] as const) {
      const c = compileSourceFeature(SUPERIOR_FORTITUDE, SUPERIOR_FORTITUDE_HASH, 'feat', { level, abilities: SWORDMAGE_16 });
      assert.match(c.lines.find(l => /feat bonus to Fortitude/i.test(l.text))?.text ?? '', new RegExp(`[+]${bonus} feat bonus to Fortitude`), `level ${level} Fortitude`);
      assert.match(c.lines.find(l => /resist \d+ to ongoing damage/i.test(l.text))?.text ?? '', new RegExp(`resist ${resist} to ongoing damage`), `level ${level} resist`);
    }
  });
});

describe('two and three scaling tails in one feature text — each value binds to the tail that names it', () => {
  // pass69 finding 2, generalised. `applyScaledValue` chose its substitution by a FIXED order that tried a signed
  // bonus first, so a tail whose own kind was neither "damage" nor "penalty" could reach back across a sentence
  // boundary and rewrite a neighbouring sentence's bonus. Three source-backed shapes:
  //   Superior Fortitude   bonus tail FIRST,      resistance tail second   (the audit's own finding)
  //   Frozen Soul          resistance tail FIRST, bonus tail second        (the reverse order)
  //   Resourceful Leader   ONE sentence carrying a bonus AND temporary hit points, with a tail for each
  // Frozen Soul also carries a QUALIFIED subject ("The bonus TO WILL increases…") that matched no tail pattern
  // at all before this, so its Will bonus never scaled and an epic seat read the printed heroic +1.
  it('Frozen Soul: the cold resistance and the Will bonus scale independently, in either printed order', () => {
    for (const [level, resist, will] of [[1, 5, 1], [11, 10, 2], [21, 15, 3]] as const) {
      const c = compileSourceFeature(FROZEN_SOUL, FROZEN_SOUL_HASH, 'feat', { level, abilities: SWORDMAGE_16 });
      const text = c.lines.map(l => l.text).join(' ');
      assert.match(text, new RegExp(`resist ${resist} cold`), `level ${level} cold resistance`);
      assert.match(text, new RegExp(`[+]${will} feat bonus to Will`), `level ${level} Will bonus`);
    }
  });

  it('Resourceful Leader: the damage bonus and the temporary hit points in ONE sentence take their own tails', () => {
    for (const [level, bonus, temp] of [[1, 3, 3], [11, 5, 5], [21, 7, 7]] as const) {
      const c = compileSourceFeature(RESOURCEFUL_LEADER, RESOURCEFUL_LEADER_HASH, 'feat', { level, abilities: SWORDMAGE_16 });
      const text = c.lines.map(l => l.text).join(' ');
      assert.match(text, new RegExp(`[+]${bonus} bonus to damage rolls`), `level ${level} damage bonus`);
      assert.match(text, new RegExp(`${temp} temporary hit points`), `level ${level} temporary hit points`);
    }
  });
});
