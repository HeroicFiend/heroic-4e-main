/**
 * 0.8.353 (lane E-EXPORT3): the E-EXPORT2 not-reached / by-hand list and B-HBW2's .part items, held against the
 * Character Builder's own saves in tests/parity/files (the desktop builder itself cannot be launched on this machine).
 *
 *   1. the Weapon block's Conditions, CritDamage / CritComponents / CritRange, the "Unknown" block on a Healing power
 *      with no attack line, every carried implement, and the builder's composite weapon name;
 *   4. the LootTally row order: the rule (the rules-data generation) and both generations against all six real saves;
 *   3. the crit damage type on the card line and the Roll20 row; Foundry's typed crit dice and expanded range as data;
 *   5. a plain .part weapon's official-weapon tie saved and written as its <Category>;
 *   6. StoredMoney through export → import; a file carrying the new elements imports the same as one without.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { exportDnd4eXml, dnd4eWeaponRows, type Dnd4eWeaponNumbers } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { buildDnd4eWeaponNumbers } from '../../packages/client/src/export/dnd4eWeaponNumbers.ts';
import { cbConditionLine, cbCritDamage, cbCritText, cbWeaponBlockName, critRangeFromProperties, isUnknownBlockPower, maxDamageNumber } from '../../packages/client/src/export/dnd4eWeaponExtras.ts';
import { lootSpecificRows } from '../../packages/client/src/export/dnd4eLootText.ts';
import { critCardLine, itemCrit } from '../../packages/client/src/export/critDice.ts';
import { macroPowerFromCard, powerMacro } from '../../packages/client/src/export/exportRoll20Macros.ts';
import { exportFoundryVttJson } from '../../packages/client/src/export/exportFoundryVtt.ts';
import { needsFiles } from './helpers/needs-files.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
const FILES = 'tests/parity/files';
const SAVES = ['CB_Gold_L11_Warpriest', 'CB_Gold_L15_Slayer', 'CB_Gold_L1_Human_Fighter', 'CB_Gold_L1_Hybrid_FC', 'CB_Gold_L1_Multiclass_Ranger',
  'CB_Gold_L21_Hexblade', 'CB_Gold_L25_Witch', 'Dwrf_Axe', 'Fighter_Assassin_21', 'Frakk30', 'Hunter_1', 'ShadarKai_Wizard6', 'kaeltor12'];
/** The six real player saves a public copy does not carry (the CB_Gold_* ones are ours and stay). */
const needs = (...names: string[]) => needsFiles(...names.map(n => `${FILES}/${n}.dnd4e`));
const read = (n: string) => readFileSync(`${FILES}/${n}.dnd4e`, 'utf8');
const unescape = (s: string) => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Every <Weapon> block of a save: name, its RulesElement names, and its child tags' text. */
function weaponBlocks(xml: string) {
  const ps = xml.split('<PowerStats>')[1]?.split('</PowerStats>')[0] ?? '';
  const out: Array<{ power: string; name: string; els: string[]; tag: (t: string) => string | null; tags: string[] }> = [];
  for (const p of ps.matchAll(/<Power name="([^"]*)" >([\s\S]*?)<\/Power>/g)) {
    for (const w of p[2].matchAll(/<Weapon name="([^"]*)" >([\s\S]*?)<\/Weapon>/g)) {
      const body = w[2];
      out.push({
        power: unescape(p[1]), name: unescape(w[1]),
        els: [...body.matchAll(/<RulesElement name="([^"]*)"/g)].map(m => unescape(m[1])),
        tag: (t: string) => { const m = new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(body); return m ? unescape(m[1]).replace(/\s+/g, ' ').trim() : null; },
        tags: [...body.matchAll(/^\s*<([A-Za-z]+)[ >]/gm)].map(m => m[1]),
      });
    }
  }
  return out;
}

// ── 1. the builder's composite weapon name ────────────────────────────────────────────────────────────────────────
test('the block name: every two-element Weapon block in the 13 saves is named as the builder names it', needs('Dwrf_Axe', 'Fighter_Assassin_21', 'Frakk30', 'Hunter_1', 'ShadarKai_Wizard6', 'kaeltor12'), () => {
  let n = 0;
  for (const s of SAVES) {
    for (const b of weaponBlocks(read(s)).filter(b => b.els.length >= 2)) {
      n++;
      assert.equal(cbWeaponBlockName(b.els[0], b.els[1]), b.name, `${s} ${b.power}`);
    }
  }
  // 52 blocks (8 distinct pairs: Spiderkissed / Rhythm Blade / Tenacious / Master's Blade / Duelist's Bow / Supreme
  // Skirmisher's Bow / Staff of Missile Mastery / a Hexblade's Blade of Annihilation).
  assert.ok(n >= 50, `${n} blocks`);
  assert.equal(cbWeaponBlockName('Longsword', null), 'Longsword');
});

// ── 1. CritDamage / CritComponents / CritRange, read off the three saves that carry them ───────────────────────────
test('CritDamage and CritComponents: the damage at its top face plus the item\'s dice, as the builder prints them', needs('Fighter_Assassin_21', 'ShadarKai_Wizard6', 'kaeltor12'), () => {
  assert.equal(maxDamageNumber('2d6+21'), 33);
  assert.equal(maxDamageNumber('3d12+12'), 48);
  assert.equal(maxDamageNumber(''), 0);
  assert.equal(maxDamageNumber('1d4-1'), 3);
  assert.equal(cbCritText('+1d6 damage per plus', 4), '4d6', 'Rhythm Blade +4');
  assert.equal(cbCritText('+2d6 damage', 2), '2d6', 'Staff of Missile Mastery +2');
  assert.equal(cbCritText('+1d6 poison damage per plus', 5), '1d6 poison damage per plus', 'Spiderkissed: the line as printed');
  assert.equal(cbCritText(null, 2), '2d6', 'a magic item that prints no line: +1d6 per plus');
  assert.equal(cbCritText(null, 0), null);
  assert.equal(cbCritText('None', 3), null);
  // Every block of the three saves whose crit the rule can say from its own Damage and its item's crit dice.
  const known: Record<string, string | null> = {
    'Spiderkissed Short sword +5': '1d6 poison damage per plus', 'Rhythm Blade Parrying dagger +4': '4d6',
    'Guardian staff of Missile Mastery +2': '2d6', "Supreme Skirmisher's Bow Greatbow +2": '2d6', "Duelist's Bow Greatbow +1": '1d6',
  };
  let same = 0, total = 0;
  const differ: string[] = [];
  for (const s of ['Fighter_Assassin_21', 'ShadarKai_Wizard6', 'kaeltor12']) {
    for (const b of weaponBlocks(read(s))) {
      const critText = b.name in known ? known[b.name] : null;
      const ours = cbCritDamage(b.tag('Damage'), critText);
      total++;
      if (ours.critDamage === b.tag('CritDamage') && (ours.critComponents[0] ?? null) === b.tag('CritComponents')) same++;
      else differ.push(`${s} ${b.power} ${b.name}: CB ${b.tag('CritDamage')} / ours ${ours.critDamage}`);
      assert.equal(b.tag('CritRange'), '20');
    }
  }
  // 84 blocks; the one left is ShadarKai's unarmed Melee Basic Attack, 1d4-1 where the builder prints 5 (its own
  // arithmetic: the Ranged Basic Attack's 1d4+1 is 5 too) — ours prints 3.
  assert.deepEqual(differ, ['ShadarKai_Wizard6 Melee Basic Attack Unarmed: CB 5 / ours 3']);
  assert.equal(total - same, 1);
  assert.equal(critRangeFromProperties('This weapon scores critical hits on a 19 or 20.'), 19);
  assert.equal(critRangeFromProperties('Attacks with this rod score critical hits on a natural roll of 19 or 20.', null), 19);
  assert.equal(critRangeFromProperties('Whenever you make a weapon attack with this staff, you can score a critical hit on a roll of 19–20.'), 19);
  assert.equal(critRangeFromProperties('You gain a +1 bonus to AC.'), 20);
});

test('Conditions: one line per situational bonus, in the builder\'s words', needs('Fighter_Assassin_21', 'Dwrf_Axe'), () => {
  // Fighter_Assassin_21.dnd4e and CB_Gold_L21_Hexblade.dnd4e print exactly these.
  assert.equal(cbConditionLine({ source: 'Light Blade Expertise (Feat)', condition: 'against a creature granting combat advantage to you', target: 'damage', value: 3, type: 'feat' }),
    '+3 Feat bonus to damage rolls against a creature granting combat advantage to you - Light Blade Expertise.');
  assert.equal(cbConditionLine({ source: 'Bloodhunt', condition: 'against bloodied foes', target: 'attack', value: 1, type: 'racial' }),
    '+1 Racial bonus to attack rolls against bloodied foes - Bloodhunt.');
  assert.equal(cbConditionLine({ source: 'Nimble Blade', condition: 'when you have combat advantage', target: 'attack', value: 1 }),
    '+1 to attack rolls when you have combat advantage - Nimble Blade.');
  assert.match(read('Fighter_Assassin_21'), /\+1 to attack rolls when you have combat advantage - Nimble Blade\./);
  assert.match(read('CB_Gold_L21_Hexblade'), /\+1 Racial bonus to attack rolls against bloodied foes - Bloodhunt\./);
  // Our rule's own gate and a source repeated in brackets are not the builder's words (Dwrf_Axe's Battlerager Vigor).
  assert.equal(cbConditionLine({ source: 'Battlerager Vigor (Battlerager Vigor)', condition: 'wearing:armor:chain; whenever you have temporary hit points', target: 'damage', value: 2 }),
    '+2 to damage rolls whenever you have temporary hit points - Battlerager Vigor.');
  // …and a bonus type of the rule's own is named, as the builder names it (our data holds it lower-case).
  assert.equal(cbConditionLine({ source: 'Battlerager Vigor (Battlerager Vigor)', condition: 'wearing:armor:chain; whenever you have temporary hit points', target: 'damage', value: 2, type: 'battlerager vigor' }),
    '+2 Battlerager Vigor bonus to damage rolls whenever you have temporary hit points - Battlerager Vigor.');
  assert.match(read('Dwrf_Axe'), /\+2 Battlerager Vigor bonus to damage rolls whenever you have temporary hit points - Battlerager Vigor\./);
  // A prose reminder (value 0) is its own sentence.
  assert.equal(cbConditionLine({ source: 'Feat', condition: 'If you take a -2 penalty to the attack roll, the burst grows by 1', target: 'damage', value: 0 }),
    'If you take a -2 penalty to the attack roll, the burst grows by 1.');
});

// ── 1. the "Unknown" block ─────────────────────────────────────────────────────────────────────────────────────────
test('the Unknown block: every no-attack Healing power in the 13 saves has one, and no other no-attack power the rule names', () => {
  // The builder's lists (merged-rules keywords): Healing Word, Battle Surge, Resurrection, Soul Harvest — "Unknown".
  for (const [s, power] of [['CB_Gold_L11_Warpriest', 'Healing Word'], ['CB_Gold_L11_Warpriest', 'Battle Surge'], ['CB_Gold_L11_Warpriest', 'Resurrection'],
    ['CB_Gold_L1_Hybrid_FC', 'Healing Word'], ['CB_Gold_L25_Witch', 'Soul Harvest']] as const) {
    const b = weaponBlocks(read(s)).filter(x => x.power === power);
    assert.equal(b.length, 1, `${s} ${power}`);
    assert.equal(b[0].name, 'Unarmed');
    assert.equal(b[0].tag('AttackStat'), 'Unknown');
    assert.equal(b[0].tag('Defense'), 'Unknown');
    assert.equal(b[0].tag('Damage'), '');
  }
  assert.equal(isUnknownBlockPower(['Divine', 'Healing'], false, 'Healing Word'), true);
  assert.equal(isUnknownBlockPower(['Healing'], false, 'Second Wind'), false, 'the builder\'s Second Wind has no keywords and no block');
  assert.equal(isUnknownBlockPower(['Divine', 'Healing', 'Implement'], true, 'Astral Seal'), false, 'an attack power is worked out');
  assert.deepEqual(dnd4eWeaponRows({ name: 'Healing Word', keywords: ['Divine', 'Healing'], attackType: 'Close burst 5' }, [], null), { rows: [], unarmed: true });

  const level11 = buildDnd4eWeaponNumbers([{ id: 'p-hw', name: 'Healing Word', keywords: ['Divine', 'Healing'] }, { id: 'p-sw', name: 'Second Wind', keywords: ['Healing'] }],
    new Map([['p-hw', { fields: { Effect: 'The target can spend a healing surge.' } }], ['p-sw', { fields: { Effect: 'You spend a healing surge.' } }]]),
    { weapon: { value: null }, implement: { value: null }, mbaVariants: { value: [] }, rbaVariants: { value: [] } },
    (() => ({ attack: null, damage: null })) as never, { level: 11 });
  // CB_Gold_L11_Warpriest.dnd4e: AttackBonus 5, "+5 half your level.", Unknown / Unknown.
  assert.deepEqual(level11.get('p-hw'), [{ weapon: 'Unarmed', attackBonus: 5, damage: null, attackStat: 'Unknown', defense: 'Unknown',
    hitComponents: ['+5 half your level.'], damageComponents: [] }]);
  assert.equal(level11.has('p-sw'), false);
});

// ── 1. every carried implement ─────────────────────────────────────────────────────────────────────────────────────
test('an implement power lists every implement carried, in inventory order, then Unarmed (ShadarKai_Wizard6)', needs('ShadarKai_Wizard6'), () => {
  const wand = { name: 'Wand Implement', baseName: 'Wand Implement', groups: [] };
  const staff = { name: 'Guardian staff of Missile Mastery +2', baseName: 'Guardian staff', groups: ['staff'] };
  const math = { weapon: { value: null }, implement: { value: { ...staff, flatDamageBonus: 0 } }, mbaVariants: { value: [] }, rbaVariants: { value: [] },
    carriedImplements: { value: [wand, staff] } };
  const workup = (_p: unknown, _w?: unknown, imp?: { baseName?: string } | null) => ({
    attack: { total: imp?.baseName === 'Guardian staff' ? 10 : 8, defense: 'Will', ability: 'Int', terms: [] },
    damage: { expression: imp?.baseName === 'Guardian staff' ? '1d8+7' : '1d8+5', terms: [] } });
  const out = buildDnd4eWeaponNumbers([{ id: 'p-ne', name: 'Nightmare Eruption', keywords: ['Arcane', 'Implement', 'Psychic'] }],
    new Map([['p-ne', { fields: { Attack: 'Intelligence vs. Will', Hit: '1d8 + Intelligence modifier psychic damage.' } }]]),
    math as never, workup as never, { unarmed: { name: 'Unarmed attack', baseName: 'Unarmed attack', groups: ['unarmed'], unarmed: true },
      critFor: label => label === 'Guardian staff' ? { critical: '+2d6 damage', enhancement: 2 } : { critical: null, enhancement: 0 } });
  const lines = out.get('p-ne')!;
  // The save: Wand Implement (1d8+5, CritDamage 13), Guardian staff of Missile Mastery +2 (1d8+7, 15+2d6), Unarmed.
  assert.deepEqual(lines.map(l => [l.weapon, l.damage, l.critDamage, l.critComponents ?? [], l.critRange]), [
    ['Wand Implement', '1d8+5', '13', [], 20],
    ['Guardian staff', '1d8+7', '15+2d6', ['+2d6 weapon critical bonus.'], 20],
    ['Unarmed', '1d8+5', '13', [], 20],
  ]);
  const save = weaponBlocks(read('ShadarKai_Wizard6')).filter(b => b.power === 'Nightmare Eruption');
  assert.deepEqual(save.map(b => [b.tag('Damage'), b.tag('CritDamage'), b.tag('CritComponents')]),
    [['1d8+5', '13', null], ['1d8+7', '15+2d6', '+2d6 weapon critical bonus.'], ['1d8+5', '13', null]]);
});

test('two carried weapons on one base (kaeltor12: two magic Greatbows) each get their own line and their own crit dice', () => {
  const supreme = { name: "Supreme Skirmisher's Greatbow +2", baseName: 'Greatbow', groups: ['bow'] };
  const duelist = { name: "Duelist's Greatbow +1", baseName: 'Greatbow', groups: ['bow'] };
  const math = { weapon: { value: supreme }, implement: { value: null }, mbaVariants: { value: [] }, rbaVariants: { value: [] }, carried: { value: [supreme, duelist] } };
  const workup = (_p: unknown, w?: { name?: string }) => ({ attack: { total: 15, defense: 'AC', ability: 'Dex', terms: [] },
    damage: { expression: w?.name === duelist.name ? '1d12+11' : '1d12+12', terms: [] } });
  const out = buildDnd4eWeaponNumbers([], new Map(), math as never, workup as never, {
    critFor: l => ({ critical: '+1d6 damage per plus', enhancement: l === duelist.name ? 1 : 2 }) });
  // kaeltor12.dnd4e: Supreme +2 1d12+12 / 24+2d6, Duelist's +1 1d12+11 / 23+1d6.
  assert.deepEqual(out.get('Ranged Basic Attack')?.map(l => [l.weapon, l.damage, l.critDamage]), [
    [supreme.name, '1d12+12', '24+2d6'], [duelist.name, '1d12+11', '23+1d6']]);
  const rows = [{ name: supreme.name, baseName: 'Greatbow', equippedAsWeapon: true, isWeapon: true }, { name: duelist.name, baseName: 'Greatbow', isWeapon: true }];
  assert.deepEqual(dnd4eWeaponRows({ name: 'Ranged Basic Attack', keywords: ['Weapon'] }, rows, [supreme.name, duelist.name]).rows, [0, 1]);
});

// ── 1. end to end: the block carries both elements under their tally charelems, and the new tags in the builder's order
test('the export: the composite name, both elements at their LootTally charelems, then Conditions / CritDamage / CritComponents / CritRange', needs('Fighter_Assassin_21'), () => {
  const r = <T>(v: T) => ({ value: v });
  const sheet = {
    identity: r({ name: 'Crit', level: 21, race: 'Human', class: 'Fighter', classInternalId: 'ID_FMP_CLASS_3', languages: [] }),
    combat: r({ hp: 140, bloodied: 70, surgeValue: 35, surges: 12, ac: 36, fort: 33, ref: 32, will: 30, initiative: 12, speed: 6 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }),
    equipment: r([{ name: 'Spiderkissed Short Sword +5', baseName: 'Short sword', internalId: 'ID_FMP_WEAPON_20', quantity: 1, equippedAsWeapon: true, isWeapon: true,
      enhancement: 5, enchantment: { name: 'Spiderkissed Weapon +5', id: 'ID_FMP_MAGIC_ITEM_4269' } }]),
    passivePerception: r(10), passiveInsight: r(10),
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
  const numbers: Dnd4eWeaponNumbers = new Map([['Melee Basic Attack', [{
    weapon: 'Short sword', attackBonus: 33, damage: '2d6+21', attackStat: 'Strength', defense: 'AC', hitComponents: ['+8 Strength modifier.'], damageComponents: ['+8 Strength modifier.'],
    conditions: ['+3 Feat bonus to damage rolls against a creature granting combat advantage to you - Light Blade Expertise.', '+1 to attack rolls when you have combat advantage - Nimble Blade.'],
    critDamage: '33+1d6 poison damage per plus', critComponents: ['+1d6 poison damage per plus weapon critical bonus.'], critRange: 20 }]]]);
  const xml = exportDnd4eXml(sheet, undefined, numbers);
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  assert.equal(doc.getElementsByTagName('parsererror').length, 0);
  const mba = weaponBlocks(xml).find(b => b.power === 'Melee Basic Attack' && b.name !== 'Unarmed')!;
  assert.equal(mba.name, 'Spiderkissed Short sword +5');
  assert.deepEqual(mba.els, ['Short sword', 'Spiderkissed Weapon +5']);
  // Fighter_Assassin_21.dnd4e's own block, tag for tag.
  const cb = weaponBlocks(read('Fighter_Assassin_21')).find(b => b.power === 'Melee Basic Attack' && b.name === 'Spiderkissed Short sword +5')!;
  assert.deepEqual(mba.tags, cb.tags);
  assert.equal(mba.tag('CritDamage'), cb.tag('CritDamage'));
  assert.equal(mba.tag('CritComponents'), cb.tag('CritComponents'));
  assert.equal(mba.tag('CritRange'), '20');
  // The charelems: the tally's, again inside the power (the builder references, never re-issues).
  const tally = xml.split('<LootTally>')[1].split('</LootTally>')[0];
  const ce = (name: string, text: string) => new RegExp(`name="${name}"[^>]*charelem="(\\d+)"`).exec(text)?.[1];
  const block = xml.split('<PowerStats>')[1];
  assert.equal(ce('Short sword', block), ce('Short sword', tally));
  assert.equal(ce('Spiderkissed Weapon \\+5', block), ce('Spiderkissed Weapon \\+5', tally));
  assert.ok(ce('Spiderkissed Weapon \\+5', tally));
  // A block with no crit numbers handed over writes none of the new tags (a headless caller, as before).
  const plain = exportDnd4eXml(sheet, undefined, new Map([['Melee Basic Attack', [{ weapon: 'Short sword', attackBonus: 1, damage: '1d6', attackStat: 'Strength', defense: 'AC', hitComponents: [], damageComponents: [] }]]]));
  assert.doesNotMatch(plain, /<CritDamage>|<Conditions>/);
});

// ── 4. the LootTally order: the rule, both generations, the six real saves ─────────────────────────────────────────
const LOOT = JSON.parse(readFileSync('tests/data/cb/loot-order-1106.json', 'utf8')) as { files: Record<string, string[]>; fields: Record<string, Record<string, string>> };
/** Each save's rules-data generation: the 2010–11 DDI data (Flavor … _Bonus|_Enhancement|_AssociatedMonsters …) or the
 *  final data CBLoader merges today. Hunter_1 and Dwrf_Axe carry no magic item, so either reads them. */
const GEN: Record<string, 'final' | '2010'> = { 'ShadarKai_Wizard6.dnd4e': '2010', 'Fighter_Assassin_21.dnd4e': '2010', 'kaeltor12.dnd4e': '2010' };
function lootOrder(gen: (file: string) => 'final' | '2010') {
  let items = 0, same = 0;
  const bad: string[] = [];
  for (const file of Object.keys(LOOT.files)) {
    const lt = readFileSync(`${FILES}/${file}`, 'utf8').split('<LootTally>')[1].split('</LootTally>')[0];
    const seen = new Set<string>();
    for (const m of lt.matchAll(/<RulesElement name="([^"]*)" type="([^"]*)" internal-id="([^"]*)"[^>]*?>([\s\S]*?)<\/RulesElement>/g)) {
      if (seen.has(m[3]) || !LOOT.fields[m[3]]) continue;
      seen.add(m[3]);
      const cb = [...m[4].matchAll(/<specific name="([^"]*)" > ([\s\S]*?) <\/specific>/g)].filter(a => a[2].trim()).map(a => a[1]);
      const ours = lootSpecificRows(m[2], LOOT.fields[m[3]], gen(file)).map(r => r[0]);
      // Each name once: the builder writes a repeated Power as two rows our compendium joins (Poison Gloves).
      const once = (l: string[]) => l.filter((n, i) => l.indexOf(n) === i);
      const a = once(cb.filter(n => ours.includes(n)));
      const b = once(ours.filter(n => cb.includes(n)));
      items++;
      if (a.join('|') === b.join('|')) same++; else bad.push(`${file} ${unescape(m[1])}`);
    }
  }
  return { items, same, bad };
}

test('LootTally order: each save in its own data generation\'s order — 130 of 131 items; the final data is the default', needs('Dwrf_Axe', 'Fighter_Assassin_21', 'Frakk30', 'Hunter_1', 'ShadarKai_Wizard6', 'kaeltor12'), () => {
  const own = lootOrder(f => GEN[f] ?? 'final');
  assert.equal(own.items, 131);
  // The one left: kaeltor12's Tattoo of the Wolverine, whose 2010 element lists its Item Slot last.
  assert.deepEqual(own.bad, ['kaeltor12.dnd4e Tattoo of the Wolverine (heroic tier)']);
  // One order for the whole file (what an export has to pick — the compendium holds one copy of each item):
  const final = lootOrder(() => 'final');
  const old = lootOrder(() => '2010');
  // The final data (default): Frakk30's 26 all right; the 2010-data saves' magic items not. Recorded 2026-11-06.
  assert.deepEqual([final.same, old.same], [88, 114]);
  assert.ok(!final.bad.some(b => b.startsWith('Frakk30')));
  assert.equal(old.bad.filter(b => b.startsWith('Frakk30')).length, 16);
  // A Property of several lines is one row per line (Jarlaxle's Eye Patch: four rows in Frakk30.dnd4e).
  const jarl = Object.entries(LOOT.fields).find(([, f]) => (f.Property ?? '').split('\n').length === 4)!;
  assert.equal(lootSpecificRows('Magic Item', jarl[1]).filter(r => r[0] === 'Property').length, 4);
});

// ── 3. the crit damage type: the card line, the Roll20 row, Foundry's typed crit parts and range ────────────────────
test('the crit damage type is printed on the card line and the Roll20 row; alternates stay their own rows', () => {
  const poison = itemCrit('+1d6 poison damage per plus', 3);
  assert.deepEqual(poison.type, ['poison']);
  assert.equal(critCardLine('12+5', poison), '12+5 damage + 3d6 poison damage');
  assert.equal(critCardLine('12+5', itemCrit('+1d6 damage per plus', 3)), '12+5 + 3d6 damage', 'an untyped die reads as before');
  const card = { name: 'Cleave', keywords: ['Weapon'], computedAttack: 'Str (+9) vs. AC', computedHit: '1d8+7 damage' };
  const m = powerMacro(macroPowerFromCard(card as never, poison));
  assert.match(m, /\{\{Crit=\[\[8\+7\+3d6\]\] \(3d6 poison\)\}\}/);
  const alt = powerMacro(macroPowerFromCard(card as never, itemCrit('+1d6 damage per plus, or +1d10 damage per plus against a bloodied target', 2)));
  assert.match(alt, /\{\{Crit=\[\[8\+7\+2d6\]\]\}\}/);
  assert.match(alt, /\{\{Crit \(against a bloodied target\)=\[\[8\+7\+2d10\]\]\}\}/);
});

test('Foundry: typed crit dice go into damageCrit / damageCritImp parts with their type; an expanded range into critRange', () => {
  const r = <T>(v: T) => ({ value: v });
  const s = {
    identity: r({ name: 'Crit', level: 5, race: 'Human', class: 'Fighter', languages: [] }),
    combat: r({ hp: 40, bloodied: 20, surgeValue: 10, surges: 10, ac: 18, fort: 16, ref: 13, will: 12, initiative: 2, speed: 5 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }),
    racialTraits: r({ items: [] }), classFeatures: r({ items: [] }), paragonPath: r({ items: [] }), epicDestiny: r({ items: [] }),
    equipment: r([
      { name: 'Spiderkissed Short Sword +3', baseName: 'Short sword', quantity: 1, equippedAsWeapon: true, isWeapon: true, enhancement: 3 },
      { name: 'Keen Rapier +2', baseName: 'Rapier', quantity: 1, isWeapon: true, enhancement: 2 },
    ]),
    rituals: r([]), passivePerception: r(10), passiveInsight: r(10), proficiencies: r({ weapons: [], implements: [], armor: [] }),
  } as never;
  const json = JSON.parse(exportFoundryVttJson(s, row => row.name.startsWith('Spiderkissed') ? itemCrit('+1d6 poison damage per plus', 3)
    : { ...itemCrit('+1d6 damage per plus', 2), range: 19 }));
  const sword = json.items.find((i: { name: string }) => i.name.startsWith('Spiderkissed')).system;
  assert.equal(sword.critDamageForm, '0', 'the untyped formula stands down, or the dice would roll twice');
  assert.deepEqual(sword.damageCrit, { parts: [{ formula: '3d6', type: ['poison'] }] });
  assert.deepEqual(sword.damageCritImp, { parts: [{ formula: '3d6', type: ['poison'] }] });
  const rapier = json.items.find((i: { name: string }) => i.name === 'Keen Rapier +2').system;
  assert.equal(rapier.critDamageForm, '2d6');
  assert.equal(rapier.critRange, 19);
  assert.equal(rapier.critRangeImp, 19);
  assert.equal(rapier.damageCrit, undefined);
});

// ── 6. StoredMoney and the new elements on the way back in ─────────────────────────────────────────────────────────
import { parseDnd4eFile } from '../../packages/client/src/utils/importDnd4e.ts';
import { importedCoinLedger } from '../../packages/client/src/utils/importedCoins.ts';

test('StoredMoney round-trips: the stash goes out as StoredMoney and comes back as the stash', () => {
  const r = <T>(v: T) => ({ value: v });
  const sheet = {
    identity: r({ name: 'Purse', level: 3, race: 'Human', class: 'Fighter', languages: [] }),
    combat: r({ hp: 30, bloodied: 15, surgeValue: 7, surges: 9, ac: 17, fort: 15, ref: 13, will: 12, initiative: 1, speed: 6 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }), equipment: r([]),
    purse: r({ pp: 0, gp: 37, sp: 4, cp: 0, ad: 0, stash: { pp: 0, gp: 120, sp: 5, cp: 0, ad: 0 } }),
    passivePerception: r(10), passiveInsight: r(10),
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
  const xml = exportDnd4eXml(sheet);
  assert.match(xml, /<StoredMoney>/);
  const parsed = parseDnd4eFile(xml);
  assert.equal(parsed.storedMoney?.gp, 120);
  assert.equal(parsed.storedMoney?.sp, 5);
  assert.equal(parsed.carriedMoney?.gp, 37);
  const rows = importedCoinLedger(parsed.carriedMoney, parsed.storedMoney ?? null, 0);
  const stash = rows.filter(t => t.stash);
  assert.equal(stash.length, 1);
  assert.deepEqual({ gp: stash[0].delta.gp, sp: stash[0].delta.sp }, { gp: 120, sp: 5 });
  // No stash: an empty StoredMoney, nothing back.
  const none = parseDnd4eFile(exportDnd4eXml({ ...sheet, purse: r({ pp: 0, gp: 37, sp: 4, cp: 0, ad: 0 }) } as never));
  assert.ok(!none.storedMoney || (none.storedMoney.gp ?? 0) === 0);
});

test('a file with Conditions / CritDamage / CritComponents / CritRange imports exactly as the same file without them', needs('Fighter_Assassin_21', 'kaeltor12', 'ShadarKai_Wizard6'), () => {
  const strip = (x: string) => x.replace(/\s*<Conditions>[\s\S]*?<\/Conditions>/g, '').replace(/\s*<CritDamage>[\s\S]*?<\/CritDamage>/g, '')
    .replace(/\s*<CritComponents>[\s\S]*?<\/CritComponents>/g, '').replace(/\s*<CritRange>[\s\S]*?<\/CritRange>/g, '');
  for (const s of ['Fighter_Assassin_21', 'kaeltor12', 'ShadarKai_Wizard6']) {
    const x = read(s);
    assert.match(x, /<CritDamage>/);
    const a = parseDnd4eFile(x);
    const b = parseDnd4eFile(strip(x));
    assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), s);
  }
});
