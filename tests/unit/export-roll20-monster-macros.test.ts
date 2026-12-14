/**
 * Roll20 monster export (a user, D&D Discord): "Is the copy and paste feature also available for monsters?
 * I have a DM that'd love that. They spend so long having to program everything. Even with powerbuilder."
 *
 * Same contract as the character export: one Ability per power, stock `&{template:default}` rows, inline
 * `[[…]]` rolls, and a plain-text statblock for Bio & Info. A free Roll20 game runs no API script, and the
 * chat parser is strict — a stray brace or newline ends the message — so these tests pin the shape.
 *
 * The statblock below is the real prod entry (sheepy_monster_monster5501, "Feasting Zombie", Dark Sun
 * Creature Catalog) taken through the app's own parseCompendiumMonster, so the export is exercised on the
 * shape the monster page actually hands it — minion HP, a prose damage line, an interrupt with a trigger.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Monster } from '@heroic4e/shared';
import { parseCompendiumMonster } from '../../packages/client/src/utils/compendiumMonster.js';
import {
  buildRoll20MonsterText, monsterPowerMacro, monsterStatBlockLines, monsterPowersInOrder,
  monsterUsageLabel, monsterActionLabel, macroPowerFromMonsterPower, monsterRoleLine,
} from '../../packages/client/src/export/exportRoll20MonsterMacros.js';

// These checks pin the live site's own strings: the site's settings as its production build sets them.
process.env.VITE_SITE_ORIGIN = 'https://heroic4e.com';

// ── Prod fixtures ───────────────────────────────────────────────────────────

/** /api/entries/1c57b4db-3145-46fb-a537-057e135ccb34 — description, verbatim (2026-09-18). */
const FEASTING_ZOMBIE_HTML = "<h1 class=monster>Feasting Zombie<br><span class=type>Small natural humanoid (undead), halfling</span><br><span class=level>Level 6 Minion Brute<span class=xp> XP 63</span></span></h1><table class=bodytable><tr><td><b>HP</b> 1; a missed attack never damages a minion.<td class=rightalign><b>Initiative</b> +6<tr><td><b>AC</b> 18, <b>Fortitude</b> 19, <b>Reflex</b> 18, <b>Will</b> 17<td class=rightalign><b>Perception</b>+3<tr><td><b>Speed</b> 5<td class=rightalign>Darkvision<tr><td colspan=2><b>Immune</b> disease, poison; <b>Resist</b> 5 necrotic; <b>Vulnerable</b> 5 radiant<tr><td colspan=2></table><h2>Standard Actions</h2><p class='flavor alt'>(⚔) <b>Bite</b> ✦ <b>At-Will</b></p><p class=flavorIndent><i>Attack:</i> Melee 1 (one creature); +11 vs. AC</p><p class=flavorIndent><i>Hit:</i> 8 damage.</p><h2>Triggered Actions</h2><p class='flavor alt'>⚔ <b>Clamping Bite Death Chomp</b> ✦ <b>Encounter</b></p><p class=flavorIndent><i>Trigger:</i> The zombie drops to 0 hit points.</p><p class=flavorIndent><i>Attack (Immediate Interrupt):</i> Melee 1 (one creature); +11 vs. AC</p><p class=flavorIndent><i>Hit:</i> 8 damage, and the target is slowed (save ends).</p><p class='flavor alt'><b>Str</b> 18 (+7)                <b>Dex</b> 16 (+6)                <b>Wis</b> 10 (+3)<br><b>Con</b> 15 (+5)                <b>Int</b> 2 (-1)                <b>Cha</b> 6 (+1)</p><p class=flavor><b>Alignment</b> Unaligned       <b> Languages</b> -</p><p class=publishedIn>Published in Dark Sun Creature Catalog, page(s) 101, Dungeon Magazine 183, Dungeon Magazine 215.</p>";

/** /api/entries/f3e05ef5-f0a0-4517-92c3-738b2146c267 — the MM1 dialect, with dice damage. */
const BERSERKER_HTML = "<h1 class=monster>Advanced Human Berserker<br><span class=type>Medium natural humanoid human, human</span><br><span class=level>Level 5 Brute<span class=xp> XP 200</span></span> </h1> <p class=flavor><b>Initiative</b> +3        <b>Senses</b> Perception +2<br><b>HP</b> 76; <b>Bloodied</b> 38<br><b>AC</b> 16; <b>Fortitude</b> 16, <b>Reflex</b> 15, <b>Will</b> 15<br><b>Speed</b> 7</p><p class='flavor alt'>(⚔) <b>Greataxe</b> (standard, at-will) ✦ <b>Weapon</b></p><p class=flavorIndent>+8 vs AC; 1d12+4 damage (crit 1d12+16).</p><p class='flavor alt'>⚔ <b>Battle Fury</b> (immediate reaction, when first bloodied, encounter) </p><p class=flavorIndent>+6 vs —; 3d8+4 damage. The human berserker makes a melee basic attack with a +5 bonus to attack roll and deals an extra 1d6 damage on a hit.</p><p class='flavor alt'>➶ <b>Handaxe</b> (standard, at-will) ✦ <b>Weapon</b></p><p class=flavorIndent>Ranged 5/10; +6 vs AC; 1d6+3 damage.</p><p class='flavor alt'><b>Alignment</b> Any       <b> Languages</b> Common<br><b>Skills</b> Athletics +10, Endurance +10<br><b>Str</b> 17 (+5)      <b>Dex</b> 12 (+3)      <b>Wis</b> 11 (+2)<br><b>Con</b> 16 (+5)      <b>Int</b> 10 (+2)      <b>Cha</b> 12 (+3)</p><p class='flavor alt'><b>Equipment</b>: cult tunic, Naarash talisman, greataxe, handaxe x2, leather armor .</p><br><p class=publishedIn>Published in Dungeon Magazine 155, page(s) 56.</p>";

function parse(html: string, name: string, level: number, fields: Record<string, string>): Monster {
  const m = parseCompendiumMonster({ id: 'uuid', internalId: 'internal', name, level, fields, description: html });
  assert.ok(m, `${name} must parse`);
  return m as Monster;
}

const zombie = parse(FEASTING_ZOMBIE_HTML, 'Feasting Zombie', 6, {
  ID: 'monster5501', Name: 'Feasting Zombie', Size: 'Small', Level: '6',
  GroupRole: 'Minion', CombatRole: 'Brute', SourceBook: 'DSCC, Dun215',
  CreatureType: 'Halfling, Humanoid, Natural, Undead',
});
const berserker = parse(BERSERKER_HTML, 'Advanced Human Berserker', 5, {
  ID: 'monster917', Name: 'Advanced Human Berserker', Size: 'Medium', Level: '5',
  GroupRole: 'Standard', CombatRole: 'Brute', SourceBook: 'Dun155',
  CreatureType: 'Human, Humanoid, Natural',
});

const braceBalance = (s: string) => (s.match(/\{\{/g) ?? []).length === (s.match(/\}\}/g) ?? []).length;

// ── Macros ──────────────────────────────────────────────────────────────────

test('every monster power is ONE balanced macro line', () => {
  for (const m of [zombie, berserker]) {
    const powers = monsterPowersInOrder(m);
    assert.ok(powers.length > 0, `${m.name} has rolled powers`);
    for (const p of powers) {
      const macro = monsterPowerMacro(p);
      assert.ok(!macro.includes('\n'), `newline in ${p.name}`);
      assert.ok(macro.startsWith('&{template:default} '), macro);
      assert.ok(macro.includes(`{{name=${p.name}}}`), macro);
      assert.ok(braceBalance(macro), macro);
      // Nothing inside a row may carry a loose brace, or the template loses its place.
      const inner = macro.replace(/^&\{template:default\} /, '').replace(/\{\{|\}\}/g, '');
      assert.ok(!/[{}]/.test(inner), inner);
    }
  }
});

test('the printed attack total becomes the inline roll, the printed defense the target', () => {
  const bite = monsterPowersInOrder(zombie).find(p => p.name === 'Bite');
  assert.ok(bite);
  const macro = monsterPowerMacro(bite!);
  assert.ok(macro.includes('{{Attack=[[1d20+11]] vs. AC}}'), macro);
  assert.ok(macro.includes('{{Power=At-Will · Standard Action · Melee 1}}'), macro);
  assert.ok(macro.includes('{{Target=one creature}}'), macro);

  const axe = monsterPowersInOrder(berserker).find(p => p.name === 'Greataxe');
  assert.ok(axe);
  const axeMacro = monsterPowerMacro(axe!);
  assert.ok(axeMacro.includes('{{Attack=[[1d20+8]] vs. AC}}'), axeMacro);
  assert.ok(axeMacro.includes('{{Damage=[[1d12+4]]}}'), axeMacro);
  assert.ok(axeMacro.includes('{{Hit=1d12+4 damage; (crit 1d12+16).}}'), axeMacro);
});

test('prose damage ships as text — no invented roll', () => {
  // A minion's printed damage is a flat "8 damage": there is nothing to roll.
  const bite = monsterPowersInOrder(zombie).find(p => p.name === 'Bite')!;
  const macro = monsterPowerMacro(bite);
  assert.ok(macro.includes('{{Hit=8 damage}}'), macro);
  assert.ok(!macro.includes('{{Damage='), 'a flat number must not be dressed up as an inline roll');
  // The one inline roll it does carry is the attack.
  assert.equal((macro.match(/\[\[/g) ?? []).length, 1, macro);

  // The rider keeps its own clause: the parser split "8 damage, and the target is slowed" in two.
  const chomp = monsterPowersInOrder(zombie).find(p => p.name === 'Clamping Bite Death Chomp')!;
  assert.ok(monsterPowerMacro(chomp).includes('{{Hit=8 damage; the target is slowed (save ends).}}'),
    monsterPowerMacro(chomp));
});

test('a power with no printed attack total keeps its text instead of a roll', () => {
  // "Battle Fury: +6 vs —" has no defense, so there is no attack row to build.
  const fury = monsterPowersInOrder(berserker).find(p => p.name === 'Battle Fury');
  assert.ok(fury, 'Battle Fury is a rolled power on this block');
  const macro = monsterPowerMacro(fury!);
  assert.ok(!macro.includes('[[1d20'), macro);
  assert.ok(macro.includes('makes a melee basic attack'), macro);
  assert.ok(macro.includes('{{Trigger=when first bloodied}}'), macro);
  assert.ok(macro.includes('{{Power=Encounter · Immediate Reaction · Melee 1}}'), macro);
});

test('usage and action labels read as the statblock prints them', () => {
  assert.equal(monsterUsageLabel({ usage: 'at-will' }), 'At-Will');
  assert.equal(monsterUsageLabel({ usage: 'recharge', rechargeValue: 5 }), 'Recharge 5+');
  // 0.8.318: a recharge with no die is the kit's recharge-when-bloodied (compileMonster usageFrom); it no longer reads 6+.
  assert.equal(monsterUsageLabel({ usage: 'recharge' }), 'Recharge when first bloodied');
  assert.equal(monsterUsageLabel({ usage: 'recharge', rechargeCondition: 'when first bloodied' }), 'Recharge when first bloodied');
  assert.equal(monsterUsageLabel({ usage: 'daily' }), 'Daily');
  assert.equal(monsterActionLabel({ actionType: 'minor' }), 'Minor Action');
  assert.equal(monsterActionLabel({ actionType: 'triggered', triggerResponse: 'interrupt' }), 'Immediate Interrupt');
  assert.equal(monsterActionLabel({ actionType: 'triggered', triggerAction: 'free' }), 'Free Action (triggered)');
  assert.equal(monsterActionLabel({ actionType: 'triggered' }), 'Triggered Action');
});

test('a basic attack says so; an aura carries its range into the effect', () => {
  const bite = monsterPowersInOrder(zombie).find(p => p.name === 'Bite')!;
  assert.equal(macroPowerFromMonsterPower(bite).special, 'Basic attack');
  const aura = macroPowerFromMonsterPower({
    id: 'a', name: 'Aura of Decay', actionType: 'aura', usage: 'at-will', keywords: [],
    auraRange: 2, auraEffect: 'Any enemy that starts its turn in the aura takes 5 necrotic damage.',
    sortOrder: 0,
  });
  assert.ok(aura.effect?.includes('Aura 2.'), aura.effect ?? '');
  assert.ok(aura.effect?.includes('necrotic damage'), aura.effect ?? '');
});

// ── The stat block text ─────────────────────────────────────────────────────

test('the stat block text carries the printed lines, and leaves out what is absent', () => {
  const lines = monsterStatBlockLines(zombie);
  const text = lines.join('\n');
  assert.ok(text.includes('Feasting Zombie — Level 6 Minion Brute'), text);
  assert.ok(text.includes('XP 63'), text);
  assert.ok(text.includes('Small natural humanoid (undead)'), text);
  assert.ok(text.includes('HP 1; a missed attack never damages a minion'), text);
  assert.ok(!text.includes('Bloodied 0'), 'a minion has no meaningful bloodied value');
  assert.ok(text.includes('AC 18, Fortitude 19, Reflex 18, Will 17'), text);
  assert.ok(text.includes('Speed 5'), text);
  assert.ok(text.includes('Senses darkvision'), text);
  assert.ok(text.includes('Resist 5 necrotic'), text);
  assert.ok(text.includes('Immune disease, poison'), text);
  assert.ok(text.includes('Vulnerable 5 radiant'), text);
  assert.ok(text.includes('Initiative +6'), text);
  assert.ok(text.includes('Perception +3'), text);
  assert.ok(text.includes('Alignment Unaligned'), text);
  // Str 18 on a level 6 monster: +4 modifier + 3 (half level) = +7, exactly as the book prints it.
  assert.ok(text.includes('Str 18 (+7)'), text);
  // A standard monster has neither, so neither line is printed.
  assert.ok(!text.includes('Saving Throws'), text);
  assert.ok(!text.includes('Action Points'), text);
});

// The Equipment line is NOT asserted here: parseCompendiumMonster does not read the MM1 dialect's
// "<b>Equipment</b>: …" paragraph, so this block arrives with equipment: []. The export prints the line
// when the parser supplies one — a gap in the parser, not in the export.
test('skills ride the block when the print has them', () => {
  const text = monsterStatBlockLines(berserker).join('\n');
  assert.ok(text.includes('Athletics +10'), text);
  assert.ok(text.includes('Endurance +10'), text);
  assert.ok(text.includes('HP 76; Bloodied 38'), text);
  assert.equal(monsterRoleLine(berserker), 'Level 5 Standard Brute');
});

// ── The whole document ──────────────────────────────────────────────────────

test('the document is one macro line per rolled power plus the how-to and the block', () => {
  const text = buildRoll20MonsterText(zombie);
  const lines = text.split('\n');
  assert.ok(lines[0].startsWith('Feasting Zombie — Level 6 Minion Brute'), lines[0]);
  assert.ok(lines.slice(0, 3).join(' ').includes('Attributes & Abilities'), 'says where the macro goes');
  assert.ok(lines.slice(0, 3).join(' ').toLowerCase().includes('free'), 'says it works in a free game');
  assert.equal(
    lines.filter(l => l.startsWith('&{template:default}')).length,
    monsterPowersInOrder(zombie).length,
  );
  assert.ok(text.includes('-- Bite (At-Will) --'), text);
  assert.ok(text.includes('STAT BLOCK — paste into the Bio & Info tab'), text);
  assert.ok(text.includes('Exported from heroic4e.com'));
  assert.ok(braceBalance(text), 'the document as a whole stays balanced');
});

test('a block with nothing to roll still produces a usable document', () => {
  const inert: Monster = { ...zombie, powers: [], traits: [{ id: 't', name: 'Zombie Weakness', description: 'A critical hit against the zombie reduces it to 0 hit points.' }] };
  const text = buildRoll20MonsterText(inert);
  assert.ok(text.includes('no rolled powers'), text);
  assert.ok(text.includes('Zombie Weakness'), text);
});
