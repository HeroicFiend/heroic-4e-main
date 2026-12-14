/**
 * pass69 gap hunt — BUILD 3: the reach Polearm Fighter (paragon).
 *
 * Human Fighter 12, Pit Fighter paragon path, Combat Superiority,
 * Two-handed Weapon Talent, Polearm Gamble, Polearm Momentum,
 * Weapon Focus (Polearm), wielding a Glaive (reach 2, high crit, 2d4).
 *
 * The second suite re-seats the SAME character with a longsword, which is a
 * heavy blade and not a polearm — the control for the feat's weapon scope.
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { build, citeField, gap, mod, powerOf, seat, sheetRow, tier, usePower } from './gap-synergy.js';

const FIGHTER = build('polearm-fighter-12');
const CONTROL = build('polearm-fighter-12-longsword');
const LEVEL = FIGHTER.level;                        // 12
const HALF = Math.floor(LEVEL / 2);                 // 6
const STR = mod(FIGHTER.abilities.Str);             // Str 21 → +5
const WIS = mod(FIGHTER.abilities.Wis);             // Wis 17 → +3
const PROF = Number(citeField('ID_FMP_WEAPON_23', 'Proficiency Bonus'));   // glaive +2
const TALENT = 1;                                   // "+1 on attacks with two-handed weapons"
const FOCUS = 1 * tier(LEVEL);                      // paragon → +2

describe('pass69 build 3 — Polearm Fighter 12 / Pit Fighter (reach, opportunity, forced movement)', () => {
  it('the seat is the build we meant: a reach glaive, the paragon path, the polearm feats', () => {
    assert.equal(FIGHTER.level, 12);
    assert.equal(FIGHTER.setup.weapon?.name, 'Glaive');
    assert.equal(FIGHTER.setup.weapon?.reach, 2, 'the Reach property reaches the engine');
    assert.equal(FIGHTER.setup.weapon?.twoHanded, true);
    assert.equal(FIGHTER.setup.weapon?.highCrit, true);
    assert.deepEqual(FIGHTER.setup.weapon?.groups, ['heavy blade', 'polearm']);
    assert.equal(FIGHTER.setup.weapon?.dieExpr, citeField('ID_FMP_WEAPON_23', 'Damage'));
    const feats = FIGHTER.feats.map(f => f.name);
    for (const name of ['Polearm Gamble', 'Polearm Momentum', 'Weapon Focus (Polearm)']) {
      assert.ok(feats.includes(name), `${name} is on the build (has ${feats.join(', ')})`);
    }
    assert.ok(FIGHTER.setup.powers.some(p => p.name === 'Deadly Payback'), 'a Pit Fighter path power is seated');
  });

  it('Combat Superiority adds the Wisdom modifier to opportunity attacks, and only to those', () => {
    assert.match(citeField('ID_FMP_CLASS_FEATURE_401', 'Short Description'), /Add Wis mod to opportunity attacks/);
    const m = FIGHTER.setup.modifiers?.find(x => x.source === 'Combat Superiority' && x.applies === 'attack');
    assert.ok(m, 'the class feature reaches the seat');
    assert.equal(m.value, WIS, 'the bonus is the live Wisdom modifier, not a constant');
    assert.deepEqual(m.predicate, { kind: 'opportunityAttack' });
  });

  it("Combat Challenge marks what the Fighter attacks and punishes the mark", () => {
    const labels = (FIGHTER.setup.triggers ?? []).map(t => t.label);
    assert.ok(labels.includes('Combat Challenge — mark'));
    assert.ok(labels.includes('Combat Challenge — marked enemy attacks another'));
    const s = seat(FIGHTER).fix(15, 1);
    const t = usePower(s, powerOf(FIGHTER, 'Brash Strike'), ['foe0']);
    assert.ok(t.events.includes('MarkApplied'), `expected a mark; saw ${t.events.join(',')}`);
  });

  it('Rain of Blows swings twice with a two-handed polearm and adds no ability modifier', () => {
    assert.match(citeField('ID_FMP_POWER_268', 'Hit'), /^1\[W\] damage/);
    assert.equal(sheetRow(FIGHTER, 'Rain of Blows').damage, `2d4+${FOCUS}`);   // 2d4+2
    const s = seat(FIGHTER).fix(15, 1);
    const t = usePower(s, powerOf(FIGHTER, 'Rain of Blows'), ['foe0']);
    assert.equal(t.attacks.length, 2, 'two attacks, not the light-blade three');
  });

  // GAP: every stamped DAMAGE rider is folded into the compiled damage expression AND restored as a
  // runtime modifier, so Weapon Focus is paid twice on every power with a literal damage line.
  it('Weapon Focus (Polearm) adds +2 to a glaive hit once, not twice', () => {
    assert.match(citeField('ID_INTERNAL_FEAT_WEAPON_FOCUS_(POLEARM)', 'Short Description'), /\+1 damage per tier/);
    const expected = `2d4+${STR + FOCUS}`;                     // 2d4+7
    assert.equal(sheetRow(FIGHTER, 'Brash Strike').damage, expected, 'the sheet is right');
    const s = seat(FIGHTER).fix(15, 1);
    const t = usePower(s, powerOf(FIGHTER, 'Brash Strike'), ['foe0']);
    assert.equal(t.damageTo.foe0, 2 + STR + FOCUS, 'two minimum dice + Str + one Weapon Focus');
  });

  it('Polearm Gamble opens an opportunity attack when an enemy closes', () => {
    const trigger = (FIGHTER.setup.triggers ?? []).find(t => t.feature === 'polearmGamble');
    assert.ok(trigger, 'the feat reaches the seat');
    assert.equal(trigger.when, 'enemyMovesAdjacent');
    assert.equal(trigger.then.effects?.[0]?.opportunity, true);
  });

  it('Polearm Gamble\'s own cost — granting combat advantage — is declared, not silently dropped', () => {
    // NOTED-HONESTLY: the OA fires automatically, the downside is a written note.
    assert.match(citeField('ID_FMP_FEAT_258', 'Short Description'), /grant CA to that enemy until end of its turn/);
    const noted = FIGHTER.notAutomated.filter(n => n.power === 'Polearm Gamble');
    assert.ok(noted.some(n => /you grant combat advantage to that enemy/.test(n.text)),
      `expected the downside to be declared; saw ${JSON.stringify(noted)}`);
  });

  it('Polearm Momentum is declared unautomated rather than quietly ignored', () => {
    // KNOWN-DEFERRED: "trigger not understood" — the prone rider never fires, but it says so.
    assert.match(citeField('ID_FMP_FEAT_806', 'Short Description'), /Knock prone enemy you push or slide 2\+ squares/);
    const noted = FIGHTER.notAutomated.filter(n => n.power === 'Polearm Momentum');
    assert.ok(noted.some(n => /trigger not understood/.test(n.text)), JSON.stringify(noted));
    assert.equal((FIGHTER.setup.triggers ?? []).some(t => /Momentum/.test(String(t.label))), false);
  });
});

describe('pass69 build 3b — the same Fighter holding a longsword (Weapon Focus scope control)', () => {
  it('the builder correctly withholds Weapon Focus (Polearm) from a heavy-blade swing', () => {
    assert.equal(CONTROL.setup.weapon?.name, 'Longsword');
    assert.deepEqual(CONTROL.setup.weapon?.groups, ['heavy blade']);
    assert.equal(CONTROL.attackRiders.length, 0, 'no polearm feat rider and no two-handed talent rider');
    assert.equal(sheetRow(CONTROL, 'Brash Strike').damage, `1d8+${mod(CONTROL.abilities.Str)}`, 'no +2');
  });

  it('with no rider stamped, the engine damage matches the sheet exactly', () => {
    const s = seat(CONTROL).fix(15, 1);
    const t = usePower(s, powerOf(CONTROL, 'Brash Strike'), ['foe0']);
    assert.equal(t.damageTo.foe0, 1 + mod(CONTROL.abilities.Str), 'die 1 + Str, nothing else');
  });

  // GAP: the restored modifier carries no weapon-group predicate at all — it is
  // `weapon AND weapon`. The number is right only because the stamp is recomputed for the
  // weapon held at save time; a weapon swapped in mid-encounter keeps the wrong bonus.
  it('the restored Weapon Focus modifier names the weapon group it is scoped to', () => {
    const m = FIGHTER.setup.modifiers?.find(x => /Weapon Focus \(Polearm\)/.test(x.source));
    assert.ok(m, 'the rider reaches the seat');
    assert.equal(JSON.stringify(m.predicate).includes('polearm'), true,
      `observed ${JSON.stringify(m.predicate)} — any weapon attack satisfies it`);
  });
});
