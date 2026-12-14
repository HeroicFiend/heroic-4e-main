/**
 * 0.8.348 — lane D-GRAMMAR items 3, 4 and 6: the drop and kill events.
 *
 * Item 3 — prod ID_FMP_POWER_8278 (Dark Reaping, Revenant Utility, Free Action, Encounter):
 *   Trigger: "A creature within 5 squares of you is reduced to 0 hit points"
 *   Effect: "One creature of your choice that you hit with an attack before the end of your next turn takes extra necrotic
 *   damage equal to 1d8 + your Constitution modifier or your Charisma modifier."
 *   The head reads (`creatureDrops`), the body does not: the card was never a candidate and nothing was said. Now its moment
 *   is said (by hand) and the use is kept.
 *
 * Item 4 — prod ID_WOG_D404_BINDER_POWER_1 (Cloud Sight, Free Action, At-Will, Close burst 5):
 *   Trigger: "You reduce a creature to 0 hit points, or an enemy adjacent to you drops to 0 hit points."
 *   `selfKills` fired only for an ENEMY's death; "a creature" includes an ally the binder drops.
 *
 * Item 6 — prod ID_FMP_POWER_1162 (No Surrender, No Action, Daily): Trigger "You drop to 0 hit points or fewer". A hero's
 *   own drop fired `drops` only when something dropped it (a source); a drop with no source never answered. And a granted
 *   "when the target drops to 0 hit points" head never answered a MONSTER's drop (monsters fire only `creatureDrops`).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-grammar-1103-drops.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, mba, monster, pc, runner, power, type Runner } from './harness.js';
import type { EncounterSetup, PowerDef, TriggerDef } from '../../src/combat/index.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileCard } from './d-grammar-1103-kit.js';

const DARK_REAPING = compileCard({
  id: 'ID_FMP_POWER_8278', name: 'Dark Reaping', usage: 'Encounter', action: 'Free Action', attackType: '', keywords: 'Necrotic', className: 'Revenant',
  Trigger: 'A creature within 5 squares of you is reduced to 0 hit points',
  Effect: 'One creature of your choice that you hit with an attack before the end of your next turn takes extra necrotic damage equal to 1d8 + your Constitution modifier or your Charisma modifier.',
}).def;

const CLOUD_SIGHT = compileCard({
  id: 'ID_WOG_D404_BINDER_POWER_1', name: 'Cloud Sight', usage: 'At-Will', action: 'Free Action', attackType: 'Close burst 5', keywords: 'Arcane, Shadow',
  Target: 'One creature in the burst', Trigger: 'You reduce a creature to 0 hit points, or an enemy adjacent to you drops to 0 hit points.',
  Effect: 'The target takes a -5 penalty to attack rolls made against you until the end of your next turn.', Special: 'You can use this power only once per round.',
}).def;

const NO_SURRENDER = compileCard({
  id: 'ID_FMP_POWER_1162', name: 'No Surrender', usage: 'Daily', action: 'No Action', attackType: 'Personal', keywords: 'Healing, Martial',
  Trigger: 'You drop to 0 hit points or fewer',
  Effect: 'You regain enough hit points to bring you to half your maximum hit points. However, you take a –2 penalty to attack rolls until the end of the encounter.',
}).def;

function board(heroPowers: PowerDef[], heroTriggers: TriggerDef[] = []): { r: Runner; setup: EncounterSetup } {
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(20, 20), objects: [],
    options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false, deathSaves: true } },
    combatants: [
      pc('hero', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 }, maxHp: 40, powers: [mba(3, '1d8', { id: 'mba-h' }), ...heroPowers], triggers: heroTriggers }),
      pc('ally', { initiativeBonus: 25, pos: { x: 4, y: 3, elev: 0 }, maxHp: 30, powers: [mba(3, '1d8', { id: 'mba-a' })] }),
      monster('orc', { initiativeBonus: 20, maxHp: 30, pos: { x: 5, y: 3, elev: 0 } }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
const hit = (r: Runner, by: string | null, target: string, flat: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', ...(by ? { sourceId: by } : {}), targetId: target, effect: { kind: 'damage', damage: { flat, type: [] } } } as never);
const fired = (r: Runner) => r.log.flatMap(e => e.body.type === 'TriggerFired' ? [e.body.label] : []);
const notes = (r: Runner) => r.log.flatMap(e => e.body.type === 'NotAutomated' ? [e.body.text] : []);
const inst = (r: Runner, id: string) => r.at('hero').powers.find(p => p.def.id === id)!;

describe('D-GRAMMAR #3 — a trigger whose body is noted says its moment and keeps its use', () => {
  it('Dark Reaping compiles its head and notes its body', () => {
    assert.equal(DARK_REAPING.trigger?.when, 'creatureDrops');
    assert.deepEqual(DARK_REAPING.trigger?.then.effects ?? [], []);
    assert.ok((DARK_REAPING.notAutomated ?? []).length > 0);
  });

  it('an orc dropping within 5 squares: the log says it happened and that the effect is by hand; the encounter use is still there', () => {
    const { r } = board([DARK_REAPING]);
    hit(r, 'ally', 'orc', 40);
    assert.equal(r.at('orc').status.dead, true);
    const said = notes(r).filter(t => t.startsWith('Dark Reaping: its trigger happened'));
    assert.equal(said.length, 1, 'said once');
    assert.match(said[0], /orc/);
    assert.match(said[0], /the use is not spent/);
    assert.deepEqual(fired(r), [], 'no response was made');
    assert.equal(inst(r, DARK_REAPING.id).expended, false, 'the use is kept');
  });

  it('a creature dropping out of range says nothing', () => {
    const { r } = board([DARK_REAPING]);
    r.state.combatants.orc.pos = { x: 18, y: 18, elev: 0 } as never;
    hit(r, 'ally', 'orc', 40);
    assert.equal(notes(r).filter(t => t.startsWith('Dark Reaping')).length, 0);
  });
});

describe('D-GRAMMAR #4 — "you reduce a creature to 0 hit points" answers an ally the user drops; "an enemy" still does not', () => {
  it('the head reads killAnySide for "a creature", and not for "an enemy"', () => {
    assert.equal(CLOUD_SIGHT.trigger?.when, 'selfKills');
    assert.equal(CLOUD_SIGHT.trigger?.filter?.killAnySide, true);
    assert.equal(parseTriggerText('You reduce an enemy to 0 hit points.')?.filter?.killAnySide, undefined);
    assert.equal(parseTriggerText('You kill a nonminion creature.')?.filter?.killAnySide, true);
  });

  const creatureHead = (label: string): TriggerDef => { const t = parseTriggerText('You reduce a creature to 0 hit points.')!; return { ...t, actionCost: 'none', auto: true, label, then: { effects: [{ kind: 'heal', tempHp: 4, who: 'self' }] } } as TriggerDef; };
  const enemyHead = (label: string): TriggerDef => { const t = parseTriggerText('You reduce an enemy to 0 hit points.')!; return { ...t, actionCost: 'none', auto: true, label, then: { effects: [{ kind: 'heal', tempHp: 2, who: 'self' }] } } as TriggerDef; };

  it('the hero drops its ally (falling dying): the "creature" head answers, the "enemy" head does not', () => {
    const { r } = board([], [creatureHead('Any Kill'), enemyHead('Enemy Kill')]);
    hit(r, 'hero', 'ally', 40);
    assert.equal(r.at('ally').status.dying, true);
    assert.deepEqual(fired(r), ['Any Kill']);
  });

  it('the hero kills the orc: both answer, once each', () => {
    const { r, setup } = board([], [creatureHead('Any Kill'), enemyHead('Enemy Kill')]);
    hit(r, 'hero', 'orc', 40);
    assert.deepEqual(fired(r).sort(), ['Any Kill', 'Enemy Kill']);
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.state, r.state);
  });

  it("a monster's \"reduces an enemy to 0\" answers a hero falling dying (it had waited for the hero's death)", () => {
    const setup: EncounterSetup = {
      seed: 42, battlefield: arena(20, 20), objects: [],
      options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false, deathSaves: true } },
      combatants: [
        pc('hero', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 }, maxHp: 30 }),
        monster('ghoul', { initiativeBonus: 20, maxHp: 30, pos: { x: 4, y: 3, elev: 0 }, passives: { triggers: [{ when: 'selfKills', who: 'self', actionCost: 'none', auto: true, label: 'Feast', then: { effects: [{ kind: 'heal', tempHp: 5, who: 'self' }] } }] } as never }),
      ],
    };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    hit(r, 'ghoul', 'hero', 35);
    assert.equal(r.at('hero').status.dying, true);
    assert.deepEqual(fired(r), ['Feast']);
    assert.equal(r.at('ghoul').tempHp, 5);
  });
});

describe('D-GRAMMAR #6 — drop heads answer the one drop event', () => {
  it('No Surrender answers a drop nobody caused (it answered only a drop with a source)', () => {
    const { r } = board([NO_SURRENDER]);
    hit(r, null, 'hero', 45);
    assert.deepEqual(fired(r), ['No Surrender']);
    // 0.8.351 (O-GRAMMAR-A item 3): its heal is read now (up to the bloodied value); nothing is left by hand.
    assert.ok(!notes(r).some(t => /^No Surrender: by hand/.test(t)), 'nothing by hand');
    assert.equal(r.at('hero').hp, r.at('hero').bloodiedValue, 'healed from 0 to the bloodied value');
  });

  it('No Surrender answers a drop an orc caused exactly once', () => {
    const { r, setup } = board([NO_SURRENDER]);
    hit(r, 'orc', 'hero', 45);
    assert.deepEqual(fired(r), ['No Surrender']);
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.state, r.state);
  });

  it('a granted "when the target drops to 0 hit points" rider answers the MONSTER it was laid on', () => {
    const card = compileCard({
      id: 'TEST_DROP_RIDER', name: 'Test Rider', usage: 'Encounter', action: 'Standard Action', attackType: 'Melee weapon', Target: 'One creature',
      Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage. When the target drops to 0 hit points, you gain 5 temporary hit points.',
    }).def;
    const grant = card.hit.find(e => e.kind === 'grantTrigger') as Extract<typeof card.hit[number], { kind: 'grantTrigger' }> | undefined;
    assert.ok(grant, 'the rider compiles to a granted drop head');
    assert.equal(grant!.trigger.when, 'drops');
    const { r } = board([power({ ...card, id: 'rider', attack: { ...card.attack!, bonus: 30 } } as PowerDef)]);
    r.state.combatants.orc.pos = { x: 3, y: 4, elev: 0 } as never;
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'rider', targetIds: ['orc'] });
    hit(r, 'ally', 'orc', 60);
    assert.equal(r.at('orc').status.dead, true);
    assert.equal(r.at('hero').tempHp, 5, 'the rider answered the orc\'s drop');
  });
});
