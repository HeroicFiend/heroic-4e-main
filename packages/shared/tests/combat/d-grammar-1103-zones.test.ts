/**
 * 0.8.348 — lane D-GRAMMAR items 2 and 5: zone clocks and zone sizes.
 *
 * Item 2 — prod ID_FMP_POWER_13020 (Mind's Bitter Betrayal, Phrenic Invader Utility 12, Minor Action, Daily, Close burst 3):
 *   Effect: "The burst creates a zone that lasts until the end of the encounter or until you end the effect as a free action
 *   during your turn. The zone moves with you, remaining centered on you. While within the zone, enemies grant combat
 *   advantage to you, and allies gain a +2 power bonus to all defenses. Until the zone ends, you are slowed."
 *   Read before: `endAs 'free'` let the zone end on ANY turn (a monster's included); "Until the zone ends, you are slowed"
 *   was noted and the user never slowed.
 *
 * Item 5 — prod ID_FMP_POWER_10104 (World in Winter, Paladin Attack 25, Standard, Daily, Close burst 1):
 *   Effect: "… The zone moves with you. … At the end of your turn, if you hit at least one enemy with a divine attack power
 *   that turn, the zone's size increases by 1 square (to a maximum of a close burst 5 zone)."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-grammar-1103-zones.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, type Runner } from './harness.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { readZoneSentences, zoneGrowFrom, zoneOwnerConditionsFrom } from '../../src/combat/dGrammar.js';

const MBB = compileCard({
  id: 'ID_FMP_POWER_13020', name: "Mind's Bitter Betrayal", usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 3', keywords: 'Psionic, Zone', className: 'Phrenic Invader',
  Effect: "The burst creates a zone that lasts until the end of the encounter or until you end the effect as a free action during your turn. The zone moves with you, remaining centered on you. While within the zone, enemies grant combat advantage to you, and allies gain a +2 power bonus to all defenses. Until the zone ends, you are slowed.",
}, 12);

const WIW = compileCard({
  id: 'ID_FMP_POWER_10104', name: 'World in Winter', usage: 'Daily', action: 'Standard action', attackType: 'Close burst 1', keywords: 'Cold, Divine, Necrotic, Weapon, Zone', className: 'Paladin',
  Target: 'Each enemy in burst', Attack: 'Strength or Charisma vs. AC', Hit: '4[W] + Strength or Charisma modifier cold and necrotic damage.',
  Effect: "The burst creates a zone of freezing cold and blowing snow that lasts until the end of the encounter. The zone moves with you. Squares inside the zone are difficult terrain and lightly obscured. When an enemy ends its turn within the zone, it takes 10 cold and necrotic damage. At the end of your turn, if you hit at least one enemy with a divine attack power that turn, the zone's size increases by 1 square (to a maximum of a close burst 5 zone).",
}, 25);

function fight(powers: ReturnType<typeof compileCard>['def'][], orcAt = { x: 6, y: 5 }): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers, maxHp: 200, level: 25 }),
    monster('orc', { pos: { ...orcAt, elev: 0 }, initiativeBonus: 0, maxHp: 900, level: 25, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  return r;
}

describe('D-GRAMMAR #2 — Mind\'s Bitter Betrayal: ended during your turn; slowed until the zone ends', () => {
  it('compiles the own-turn dismissal and the owner\'s slow; the bonus for the allies is read (0.8.351)', () => {
    const z = MBB.def.effect.find(e => e.kind === 'zone') as Extract<typeof MBB.def.effect[number], { kind: 'zone' }>;
    assert.equal(z.endAs, 'free');
    assert.equal(z.endOwnTurn, true);
    assert.deepEqual(z.ownerConditions, ['slowed']);
    // 0.8.351 (O-GRAMMAR-A item 2): the allies' +2 is read now (the zone's whileInside, under its own filter).
    assert.deepEqual(MBB.notAutomated, []);
  });

  it('the user is slowed while the zone lasts; it cannot be ended on the orc\'s turn; ended on its own turn, the slow goes with it', () => {
    const r = fight([MBB.def]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: MBB.def.id });
    const zone = r.state.zones.find(z => z.ownerId === 'hero')!;
    assert.ok(zone, 'the zone is up');
    assert.ok(r.at('hero').conditions.some(x => x.kind === 'slowed'), 'the user is slowed');
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    const offTurn = r.check({ type: 'EndEffect', actorId: 'hero', effectId: zone.id });
    assert.equal(offTurn.legal, false, 'not during the orc\'s turn');
    assert.match(offTurn.reasons.join(' '), /own turn/);
    r.untilTurn('hero');
    assert.ok(r.at('hero').conditions.some(x => x.kind === 'slowed'), 'still slowed on the next turn');
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: zone.id });
    assert.equal(r.state.zones.some(z => z.id === zone.id), false, 'the zone ended');
    assert.equal(r.at('hero').conditions.some(x => x.kind === 'slowed'), false, 'and the slow with it');
  });

  it('the reader takes only whole owner sentences', () => {
    assert.deepEqual(zoneOwnerConditionsFrom('Until the zone ends, you are slowed.'), ['slowed']);
    assert.deepEqual(zoneOwnerConditionsFrom('Until the zone ends, you are dazed and weakened.'), ['dazed', 'weakened']);
    assert.equal(zoneOwnerConditionsFrom('Until the zone ends, you are invisible.'), null);
    assert.equal(zoneOwnerConditionsFrom('Until the zone ends, each enemy is slowed.'), null);
  });
});

describe('D-GRAMMAR #5 — World in Winter grows at the end of a turn with a divine hit', () => {
  it('compiles the growth rule; nothing noted', () => {
    const z = WIW.def.effect.find(e => e.kind === 'zone') as Extract<typeof WIW.def.effect[number], { kind: 'zone' }>;
    assert.deepEqual(z.grow, { at: 'ownerTurnEnd', by: 1, max: 5, hitKeyword: 'divine' });
    assert.deepEqual(WIW.notAutomated, []);
  });

  it('a divine hit grows the zone to burst 2 at the end of the turn; a turn without one leaves it', () => {
    const r = fight([WIW.def]);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: WIW.def.id, targetIds: ['orc'] });
    const zone = () => r.state.zones.find(z => z.ownerId === 'hero')!;
    assert.equal((zone().shape as { size: number }).size, 1);
    const before = zone().cells.length;
    r.endTurn();
    assert.equal((zone().shape as { size: number }).size, 2, 'grew by 1');
    assert.ok(zone().cells.length > before, 'its squares grew with it');
    r.untilTurn('hero');
    r.endTurn();
    assert.equal((zone().shape as { size: number }).size, 2, 'no divine hit this turn: no growth');
  });

  it('the reader: keyword, cap, and the keyword-less spelling', () => {
    assert.deepEqual(zoneGrowFrom("At the end of your turn, if you hit at least one enemy with an attack that turn, the zone's size increases by 1 square."), { at: 'ownerTurnEnd', by: 1 });
    assert.equal(zoneGrowFrom("The zone's size increases by 1, and the zone persists until the end of your next turn."), null);
    const s = readZoneSentences('The zone lasts until the end of the encounter or until you end it as a free action during your turn. Squares in the zone are difficult terrain.');
    assert.equal(s.endOwnTurn, true);
  });
});
