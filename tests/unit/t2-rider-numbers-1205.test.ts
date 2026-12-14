/**
 * 0.8.363 (lane T2 item 6 — hjjxujOo): a runic rider's attack-roll numbers and resistances now count.
 *
 * 0.8.363's rune riders laid their line as a timed effect with its DEFENSE numbers only; "The target takes a -2 penalty
 * to attack rolls until the end of your next turn" (Executioner's Call) and "Each target gains resist 5 to all damage
 * until the end of your next turn" (Word of Healing Assault) rode the note. Now:
 *   - `bonuses.attack` is read (utils/riderEffect) and added to the holder's attack rolls — a hero's roll and a monster's
 *     (VttPage conditionAttackBonus, both resolveMultiTargetAttack callers), named on the roll's line;
 *   - `resist` (vulnerability negative) is read and carried on the token's effect (useTokenEffects.addCondition), and the
 *     damage pipeline reads it while the effect lasts (applyDamage → conditionResistances), for a hero and a monster;
 *   - a number that holds only sometimes ("against the target", "while adjacent to you", "equal to the number of …"),
 *     or that belongs to another subject in the line ("You push the target …, and it takes a -2 penalty"), is not
 *     counted: it stays the note.
 * Runic lines (local compendium, 2026-12-05): 6 name an attack number, 2 hold always (now counted), 4 only sometimes;
 * 3 name a resistance or vulnerability, 2 now counted, 1 only while adjacent.
 *
 * Run: node --import tsx --test tests/unit/t2-rider-numbers-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { readRiderEffect } from '../../packages/client/src/utils/riderEffect.ts';

const ABIL = { Strength: 16, Constitution: 14, Dexterity: 12, Intelligence: 10, Wisdom: 18, Charisma: 13 };

test('attack-roll numbers that always hold are counted; the defenses beside them too', () => {
  assert.deepEqual(readRiderEffect('The target takes a -2 penalty to attack rolls until the end of your next turn.')?.bonuses, { attack: -2 });
  assert.deepEqual(readRiderEffect('You and each ally in the burst gain a +1 power bonus to attack rolls until the end of your next turn.')?.bonuses, { attack: 1 });
  assert.deepEqual(readRiderEffect('Until the end of your next turn, the target takes a penalty to attack rolls equal to your Constitution modifier.', ABIL)?.bonuses, { attack: -2 });
  assert.deepEqual(readRiderEffect('Until the end of your next turn, you gain a +2 power bonus to attack rolls and all defenses.')?.bonuses, { attack: 2, all: 2 });
  assert.deepEqual(readRiderEffect('Each target gains a +2 bonus to attack rolls and a -2 penalty to all defenses until the end of your next turn.')?.bonuses, { attack: 2, all: -2 });
});

test('a number that holds only sometimes stays the note', () => {
  for (const line of [
    'Until the end of your next turn, the target takes a -5 penalty to attack rolls against your allies who aren\'t adjacent to it.',
    'Until the end of your next turn, your allies gain a +4 power bonus to attack rolls against the target.',
    'Until the end of your next turn, the target takes a penalty to attack rolls equal to the number of your allies adjacent to it when it attacks.',
    'Until the end of your next turn, the target takes a penalty to attack rolls equal to your Wisdom modifier + the number of your allies adjacent to it.',
    'Until the end of your next turn, the target has vulnerability to all damage while adjacent to you. The vulnerability equals your Wisdom modifier',
    'Until the end of your next turn, you and your allies gain resistance to all damage equal to your Constitution modifier while adjacent to your spirit companion.',
  ]) {
    const e = readRiderEffect(line, ABIL);
    assert.equal(e?.bonuses?.attack, undefined, line);
    assert.equal(e?.resist, undefined, line);
  }
});

test('a number said of another subject in the line is not laid on the line\'s recipients', () => {
  const push = readRiderEffect('You push the target up to 5 squares, and it takes a -2 penalty to attack rolls until the end of your next turn.');
  assert.equal(push?.who, 'self');
  assert.equal(push?.bonuses, undefined);
  const betray = readRiderEffect('Until the end of your next turn, the target gains vulnerable 2 all, and you gain a +2 power bonus to attack rolls.');
  assert.equal(betray?.who, 'target');
  assert.deepEqual(betray?.resist, { all: -2 });
  assert.equal(betray?.bonuses, undefined);
});

test('resistances and vulnerabilities: printed numbers, a modifier, "N + your modifier"; never a guessed multiple', () => {
  assert.deepEqual(readRiderEffect('Each target gains resist 5 to all damage until the end of your next turn.')?.resist, { all: 5 });
  assert.deepEqual(readRiderEffect('Until the end of your next turn, the target has vulnerable 2 to all damage, but vulnerable 5 against opportunity attacks.')?.resist, { all: -2 });
  assert.deepEqual(readRiderEffect('Each target gains vulnerable 5 fire until the start of your next turn.')?.resist, { fire: -5 });
  assert.deepEqual(readRiderEffect('Until the end of your next turn, you gain resistance to all damage equal to your Wisdom modifier.', ABIL)?.resist, { all: 4 });
  assert.deepEqual(readRiderEffect('Until the end of your next turn, you gain resistance to all damage equal to 3 + your Wisdom modifier.', ABIL)?.resist, { all: 7 });
  assert.equal(readRiderEffect('Until the end of your next turn, you gain resistance to all damage equal to twice your Constitution modifier.', ABIL)?.resist, undefined);
  assert.equal(readRiderEffect('Until the end of your next turn, you gain resistance to all damage equal to one-half your level + your Constitution modifier.', ABIL)?.resist, undefined);
});

test('source: the attack roll reads the attacker\'s effect numbers on a hero\'s and a monster\'s roll', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /function conditionAttackBonus\(/);
  assert.match(src, /const fxAtk = conditionAttackBonus\(attackerTok\);[\s\S]{0,200}atkPen \+ fxAtk/);
  assert.match(src, /const fxAtk = conditionAttackBonus\(attacker\);[\s\S]{0,200}\+ fxAtk;/);
  // the rider's resistance rides the effect, on this screen and through the relay
  assert.match(src, /addCondition\(t, id, duration, actor\.name, eff\.bonuses, \{ label, note: eff\.text \}, eff\.resist\)/);
  assert.match(src, /bonuses: eff\.bonuses \?\? null, resist: eff\.resist \?\? null/);
  // 0.8.365 (lane R2): and what else the relay carries (regeneration, a next-attack rider)
  assert.match(src, /a\.custom \?\? undefined, a\.resist \?\? undefined, Object\.keys\(extra\)\.length \? extra : undefined\)/);
});

test('a monster under "vulnerable 2 to all damage" takes 2 more; under "resist 5 to all damage" 5 less; the log says why', async () => {
  // The composable itself needs the browser's Firebase config; its pure reader and the shared intake it feeds are run here
  // in the same steps applyDamage takes (useTokenEffects.ts, monster branch).
  const { conditionResistances } = await import('../../packages/client/src/composables/useTokenEffects.ts');
  const { resolveDamageIntake, matchingResistances, matchingVulnerabilities } = await import('../../packages/shared/src/rules/damageIntake.ts');
  const intake = (tok: unknown, amount: number, type: string) => {
    const fx = conditionResistances(tok as never);
    return resolveDamageIntake(amount, {
      resistances: matchingResistances(fx.filter(x => x.kind === 'resist').map(x => ({ type: x.type, value: x.value, label: `Resist ${x.value} ${x.type || 'all'} (${x.source})` })), type, false),
      vulnerabilities: matchingVulnerabilities(fx.filter(x => x.kind === 'vulnerable').map(x => ({ type: x.type, value: x.value, label: `Vulnerable ${x.value} ${x.type || 'all'} (${x.source})` })), type),
      halvings: [], tempHp: 0, houseRules: {},
    } as never);
  };
  const orc = { activeConditions: [{ conditionId: 'custom:wod', duration: { type: 'encounter' }, source: 'Artur', label: 'Word of Diminishment', resist: { all: -2 } }] };
  const hit = intake(orc, 10, 'fire');
  assert.equal(hit.final, 12);
  assert.ok(hit.steps.some(s => /Vulnerable 2 all \(Word of Diminishment\)/.test(s.label)));
  const ogre = { activeConditions: [{ conditionId: 'custom:woha', duration: { type: 'encounter' }, source: 'Artur', label: 'Word of Healing Assault', resist: { all: 5 } }] };
  assert.equal(intake(ogre, 10, 'untyped').final, 5);
  assert.deepEqual(conditionResistances(ogre as never), [{ type: '', value: 5, kind: 'resist', source: 'Word of Healing Assault' }]);
  const firey = { activeConditions: [{ conditionId: 'custom:v', duration: { type: 'encounter' }, source: 'A', resist: { fire: -5 } }] };
  assert.equal(intake(firey, 10, 'cold').final, 10, 'a fire vulnerability does not touch cold');
});

test('source: the damage pipeline reads a timed effect\'s resistance and vulnerability, for a hero and a monster', () => {
  const src = readFileSync(new URL('../../packages/client/src/composables/useTokenEffects.ts', import.meta.url), 'utf8');
  assert.match(src, /export function conditionResistances\(/);
  assert.match(src, /\.\.\.conditionResistances\(token\),/);
  assert.match(src, /const fx = conditionResistances\(token\);/);
  assert.match(src, /\.\.\.\(hasResist \? \{ resist \} : \{\}\)/);
  assert.match(src, /!bonuses && !hasResist && !isCustom/);
});
