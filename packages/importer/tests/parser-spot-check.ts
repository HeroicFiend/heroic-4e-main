/**
 * Spot-check: parse the actual XML and verify known elements come through correctly.
 * Run with: node --import tsx packages/importer/tests/parser-spot-check.ts
 */

import { parseXmlFile } from '../src/parsers/xml-parser.js';
import { normalize, shouldCreateEntry } from '../src/normalizer.js';
import type { RulesElementRaw } from '@heroic4e/shared';
import { resolve } from 'node:path';

const xmlPath = resolve('combined.dnd40.xml');

const collected = new Map<string, RulesElementRaw>();
const checks: Array<{ name: string; pass: boolean; detail: string }> = [];

function check(name: string, condition: boolean, detail: string = '') {
  checks.push({ name, pass: condition, detail });
  if (!condition) {
    console.error(`  FAIL: ${name} — ${detail}`);
  }
}

async function main() {
  console.log('Parsing XML for spot checks...\n');

  await parseXmlFile(xmlPath, {
    onElement(el) {
      // Collect specific elements we want to verify
      if (el.internalId === 'ID_FMP_RACE_1') collected.set('dragonborn', el);
      if (el.internalId === 'ID_FMP_CLASS_2') collected.set('cleric', el);
      if (el.internalId === 'ID_FMP_FEAT_1') collected.set('back_to_wall', el);
      if (el.internalId === 'ID_FMP_POWER_27') collected.set('infernal_quills', el);
      if (el.internalId === 'ID_FMP_MAGIC_ITEM_32') collected.set('black_iron_armor', el);
      if (el.internalId === 'ID_FMP_RITUAL_1') collected.set('brew_potion', el);
      if (el.internalId === 'ID_FMP_DEITY_1') collected.set('avandra', el);
      if (el.internalId === 'ID_FMP_BACKGROUND_1') collected.set('waterdeep', el);
    },
  });

  // ── Dragonborn Race ────────────────────────────────────
  const db = collected.get('dragonborn');
  check('Dragonborn found', !!db);
  if (db) {
    check('Dragonborn name', db.name === 'Dragonborn', db.name);
    check('Dragonborn type', db.type === 'Race', db.type);
    check('Dragonborn category', db.category === 'race', db.category);
    check('Dragonborn source', db.source === "Player's Handbook", db.source);
    check('Dragonborn has Size specific', db.specifics.Size?.trim() === 'Medium', db.specifics.Size);
    check('Dragonborn has Speed', !!db.specifics.Speed, db.specifics.Speed);
    check('Dragonborn has prereqs', db.prereqs?.includes('DRAGONBORN') ?? false, db.prereqs ?? '');
    check('Dragonborn has rules', db.rules.length > 0, `${db.rules.length} rules`);
    check('Dragonborn has narrative', !!db.narrativeText, `${db.narrativeText?.substring(0, 50)}...`);

    const entry = normalize(db);
    check('Dragonborn entry category', entry.category === 'race');
    check('Dragonborn entry tier', entry.tier === null); // Races don't have tiers
    check('Dragonborn shouldCreateEntry', shouldCreateEntry(db) === true);
  }

  // ── Cleric Class ───────────────────────────────────────
  const cl = collected.get('cleric');
  check('Cleric found', !!cl);
  if (cl) {
    check('Cleric type', cl.type === 'Class', cl.type);
    check('Cleric category', cl.category === 'class', cl.category);
    check('Cleric Key Abilities', cl.specifics['Key Abilities']?.includes('Wisdom') ?? false);
    check('Cleric Power Source', cl.specifics['Power Source']?.includes('Divine') ?? false);
    check('Cleric has _PARSED_CLASS_FEATURE', !!cl.specifics['_PARSED_CLASS_FEATURE']);
  }

  // ── Back to the Wall Feat ──────────────────────────────
  const feat = collected.get('back_to_wall');
  check('Feat found', !!feat);
  if (feat) {
    check('Feat type', feat.type === 'Feat', feat.type);
    check('Feat category', feat.category === 'feat', feat.category);
    check('Feat tier', feat.specifics.Tier?.trim() === 'Paragon', feat.specifics.Tier);
    check('Feat prereqs', feat.prereqs?.includes('11th level') ?? false, feat.prereqs ?? '');
    check('Feat has rules', feat.rules.length > 0);

    const entry = normalize(feat);
    check('Feat entry tier', entry.tier === 'paragon', entry.tier ?? '');
  }

  // ── Infernal Quills Power ──────────────────────────────
  const power = collected.get('infernal_quills');
  check('Power found', !!power);
  if (power) {
    check('Power type', power.type === 'Power', power.type);
    check('Power category', power.category === 'power', power.category);
    check('Power keywords', power.specifics.Keywords?.includes('Poison') ?? false);
    check('Power usage', power.specifics['Power Usage']?.trim() === 'Encounter');
    check('Power action', power.specifics['Action Type']?.includes('Minor') ?? false);
    check('Power attack type', power.specifics['Attack Type']?.includes('Ranged') ?? false);
    check('Power has Hit', !!power.specifics.Hit);
    check('Power has Attack', !!power.specifics.Attack);

    const entry = normalize(power);
    check('Power entry keywords', entry.keywords.includes('Poison'), entry.keywords.join(', '));
    check('Power entry powerUsage', entry.powerUsage === 'Encounter', entry.powerUsage ?? '');
    check('Power entry actionType', entry.actionType?.includes('Minor') ?? false);
    // Promoted columns
    check('Power entry attackType', entry.attackType?.includes('Ranged') ?? false, entry.attackType ?? 'null');
    check('Power entry displayText', entry.displayText === 'Duergar Racial Power', entry.displayText ?? 'null');
  }

  // ── Black Iron Armor Magic Item ────────────────────────
  const item = collected.get('black_iron_armor');
  check('Magic Item found', !!item);
  if (item) {
    check('Item type', item.type === 'Magic Item', item.type);
    check('Item category', item.category === 'item', item.category);
    check('Item level', item.specifics.Level?.trim() === '9', item.specifics.Level);
    check('Item gold', item.specifics.Gold?.trim() === '4200', item.specifics.Gold);
    check('Item rarity', item.specifics.Rarity?.trim() === 'Common', item.specifics.Rarity);
    check('Item Magic Item Type', item.specifics['Magic Item Type']?.trim() === 'Armor');
    check('Item has rules', item.rules.length > 0, `${item.rules.length} rules`);

    const entry = normalize(item);
    check('Item entry level', entry.level === 9, String(entry.level));
    // Promoted item columns
    check('Item entry magicItemType', entry.magicItemType === 'Armor', entry.magicItemType ?? 'null');
    check('Item entry rarity', entry.rarity === 'Common', entry.rarity ?? 'null');
    check('Item entry goldCost', entry.goldCost === 4200, String(entry.goldCost));
  }

  // ── Brew Potion Ritual ─────────────────────────────────
  const ritual = collected.get('brew_potion');
  check('Ritual found', !!ritual);
  if (ritual) {
    check('Ritual type', ritual.type === 'Ritual', ritual.type);
    check('Ritual category', ritual.category === 'ritual', ritual.category);
    check('Ritual level', ritual.specifics.Level?.trim() === '1');
    check('Ritual key skill', ritual.specifics['Key Skill']?.includes('Arcana') ?? false);
    check('Ritual category field', ritual.specifics.Category?.includes('Creation') ?? false);
  }

  // ── Avandra Deity ──────────────────────────────────────
  const deity = collected.get('avandra');
  check('Deity found', !!deity);
  if (deity) {
    check('Deity type', deity.type === 'Deity', deity.type);
    check('Deity category', deity.category === 'deity', deity.category);
    check('Deity alignment', deity.specifics.Alignment?.trim() === 'Good', deity.specifics.Alignment);
    check('Deity domains', !!deity.specifics.Domains);
  }

  // ── Waterdeep Background ───────────────────────────────
  const bg = collected.get('waterdeep');
  check('Background found', !!bg);
  if (bg) {
    check('Background type', bg.type === 'Background', bg.type);
    check('Background category', bg.category === 'background', bg.category);
    check('Background campaign', bg.specifics.Campaign?.includes('Forgotten Realms') ?? false);
    check('Background benefit', !!bg.specifics.Benefit);
  }

  // ── Summary ────────────────────────────────────────────
  console.log('\n=== SPOT CHECK RESULTS ===\n');
  const passed = checks.filter(c => c.pass).length;
  const failed = checks.filter(c => !c.pass).length;
  for (const c of checks) {
    console.log(`  ${c.pass ? '✓' : '✗'} ${c.name}${c.detail && !c.pass ? ` — ${c.detail}` : ''}`);
  }
  console.log(`\n${passed} passed, ${failed} failed out of ${checks.length} checks`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(2);
});
