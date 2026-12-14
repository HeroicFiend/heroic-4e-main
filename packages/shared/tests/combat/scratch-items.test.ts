import { it } from 'node:test';
import { compileItem } from '../../src/combat/compileItemPower.js';
const AB = { str: 16, con: 12, dex: 16, int: 10, wis: 12, cha: 10 } as any;
const items: Record<string, Record<string, string>> = {
  'Boltshard Crossbow +4': { Power: 'Power (Daily): Standard. Make a ranged basic attack using this crossbow against each creature in a close blast 5; a creature hit is also pushed 2 squares.', Weapon: 'Crossbow', Enhancement: '+2 attack rolls and damage rolls', 'Magic Item Type': 'Weapon' },
  'Fey Strike Weapon +1': { Power: 'Power (Encounter): Standard Action. Effect: The weapon discharges a shimmering mirror of itself that flies toward your enemy. You make a melee basic attack as a ranged 20 attack with this weapon. \rPower (Daily • Teleportation): Free Action. Trigger: You hit an enemy with an attack using this weapon. Effect: Teleport the target 10 squares to a space adjacent to you.', Weapon: 'Any melee', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Weapon' },
  'Weapon of Defense +2': { Power: 'Utility Power (Daily): Immediate Interrupt. Trigger: You take damage from a melee attack that hits you. Effect: You take only half of the damage.', Property: 'You gain resist 2 to all damage while you are holding the weapon.', Weapon: 'Any melee', Enhancement: '+2 attack rolls and damage rolls', 'Magic Item Type': 'Weapon' },
};
it('items', () => {
  for (const [name, fields] of Object.entries(items)) {
    const c = compileItem({ id: name, name, fields, level: 5, category: 'item', hasBuilderRules: name.startsWith('Weapon of') }, { level: 5, abilities: AB });
    console.log('=====', name, c.verdict, JSON.stringify(c.notAutomated));
    for (const l of c.lines) console.log('  line', l.verdict, l.text.slice(0, 90), l.note ? '| ' + l.note.slice(0, 120) : '');
    for (const p of c.powers) console.log('  power', JSON.stringify({ name: p.def.name, action: p.def.action, area: p.def.area, targets: p.def.targets, attack: p.def.attack, hit: p.def.hit, effect: p.def.effect, trigger: p.def.trigger, na: p.notAutomated }).slice(0, 1500));
    console.log('  property', JSON.stringify((c as any).property ?? null).slice(0, 600));
  }
});
