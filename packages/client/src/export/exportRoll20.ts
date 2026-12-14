/**
 * Export character as Roll20-compatible JSON.
 *
 * Roll20's D&D 4e character sheet (by Alex L., Ville S., Wes) uses
 * specific attribute names documented at:
 * https://wiki.roll20.net/DnD4e_Character_Sheet
 *
 * This generates a JSON object mapping Roll20 attribute names to values.
 * Users can paste this into a Roll20 API script to populate their character,
 * or manually reference it to fill in their Roll20 sheet.
 *
 * Roll20 has NO native import — this is the closest possible format.
 */

import type { useSheetData, SheetPower, SheetSkill, SheetAbility } from '../composables/useSheetData.js';
import { siteLabel } from '../site.js';

type SheetData = ReturnType<typeof useSheetData>;

// Roll20 skill attribute name mapping (lowercase, hyphenated)
const SKILL_ATTR: Record<string, string> = {
  Acrobatics: 'acrobatics', Arcana: 'arcana', Athletics: 'athletics',
  Bluff: 'bluff', Diplomacy: 'diplomacy', Dungeoneering: 'dungeoneering',
  Endurance: 'endurance', Heal: 'heal', History: 'history',
  Insight: 'insight', Intimidate: 'intimidate', Nature: 'nature',
  Perception: 'perception', Religion: 'religion', Stealth: 'stealth',
  Streetwise: 'streetwise', Thievery: 'thievery',
};

// Roll20 ability score attribute names
const ABILITY_ATTR: Record<string, string> = {
  Str: 'strength', Con: 'constitution', Dex: 'dexterity',
  Int: 'intelligence', Wis: 'wisdom', Cha: 'charisma',
};

function mapPowerUsage(usage: string | null): string {
  if (!usage) return '';
  if (usage.startsWith('At-Will')) return 'At-Will';
  if (usage.startsWith('Encounter')) return 'Encounter';
  if (usage.startsWith('Daily')) return 'Daily';
  return usage;
}

export function exportRoll20Json(
  sheet: SheetData,
): string {
  const identity = sheet.identity.value;
  const combat = sheet.combat.value;
  const abilities: SheetAbility[] = sheet.abilities.value;
  const skills: SheetSkill[] = sheet.skills.value;
  const powers: Record<string, SheetPower[]> = sheet.powersByUsage.value;
  const feats = sheet.feats.value;

  const attrs: Record<string, string | number> = {};

  // ── Header ──
  attrs['level'] = identity.level;
  attrs['class'] = identity.class ?? '';
  attrs['race'] = identity.race ?? '';
  attrs['paragon'] = identity.paragonPath ?? '';
  attrs['epic'] = identity.epicDestiny ?? '';
  attrs['size'] = identity.size ?? 'Medium';
  attrs['alignment'] = identity.alignment ?? '';
  attrs['deity'] = identity.deity ?? '';
  attrs['xp'] = 0;

  // ── Ability Scores ──
  for (const a of abilities) {
    const key = ABILITY_ATTR[a.key];
    if (key) {
      attrs[key] = a.total;
      // Modifiers are auto-calculated by the Roll20 sheet, but we include them
      // as reference values
    }
  }

  // ── Hit Points ──
  attrs['hp'] = combat.hp ?? 0;
  attrs['hp|max'] = combat.hp ?? 0;
  attrs['tmp-hp'] = 0;
  attrs['surges'] = combat.surges ?? 0;
  attrs['surges-max'] = combat.surges ?? 0;
  attrs['surge-value-bonus'] = 0;

  // ── Defenses (total values — Roll20 auto-calculates from components) ──
  // We set the component fields so the sheet calculates correctly
  attrs['ac-armor'] = combat.armorBonus ?? 0;
  attrs['fort-class'] = 0;
  attrs['ref-class'] = 0;
  attrs['will-class'] = 0;

  // ── Initiative ──
  // Roll20 auto-calculates from Dex + half level; we add misc bonuses
  attrs['init-misc'] = 0;

  // ── Speed ──
  attrs['speed-base'] = combat.speed ?? 6;

  // ── Skills ──
  for (const s of skills) {
    const key = SKILL_ATTR[s.name];
    if (!key) continue;
    // Set trained checkbox (Roll20 uses "on" for checked)
    attrs[`${key}-trained`] = s.trained ? 'on' : 0;
    // Set misc bonus (racial + background bonuses go here)
    const miscBonus = s.racialBonus + s.bgBonus;
    if (miscBonus) {
      attrs[`${key}-misc`] = miscBonus;
    }
  }

  // ── Senses ──
  attrs['passive-perception'] = sheet.passivePerception.value;
  attrs['passive-insight'] = sheet.passiveInsight.value;

  // ── Action Points ──
  attrs['action-points'] = 1;

  // ── Languages ──
  // Roll20 uses a single text field
  attrs['lang'] = '';  // We don't track languages yet

  // ── Feats (repeating fieldset) ──
  feats.items.forEach((f, i) => {
    attrs[`repeating_feats_$${i}_feat`] = f.name + (f.detail ? ` (${f.detail})` : '');
  });

  // ── Race Features (repeating fieldset) ──
  sheet.racialTraits.value.items.forEach((t, i) => {
    attrs[`repeating_race-feats_${i}_race-feat`] = t.name;
  });

  // ── Class Features (repeating fieldset) ──
  const classFeatures = [
    ...sheet.classFeatures.value.items,
    ...(sheet.paragonPath.value?.items ?? []),
    ...(sheet.epicDestiny.value?.items ?? []),
  ];
  classFeatures.forEach((f, i) => {
    attrs[`repeating_class-feats_${i}_class-feat`] = f.name + (f.detail ? ` (${f.detail})` : '');
  });

  // ── Powers (up to 100 power slots) ──
  const allPowers: SheetPower[] = [];
  for (const group of Object.values(powers)) {
    allPowers.push(...group);
  }

  allPowers.forEach((p, i) => {
    const n = i + 1;  // Roll20 powers are 1-indexed
    attrs[`power-${n}-name`] = p.name;
    attrs[`power-${n}-useage`] = mapPowerUsage(p.usage);
    attrs[`power-${n}-used`] = 0;
    if (p.level != null) attrs[`power-${n}-level`] = p.level;
    if (p.attackType) attrs[`power-${n}-range`] = p.attackType;
    if (p.keywords?.length) {
      attrs[`power-${n}-macro`] = p.keywords.join(', ');
    }
    if (p.displayText) {
      // Power macro gets the display text for reference
      attrs[`power-${n}-macro`] = (attrs[`power-${n}-macro`] ? attrs[`power-${n}-macro`] + '\n' : '') + p.displayText;
    }
  });

  // ── Weapons (up to 6 weapon slots) ──
  const loadout = sheet.loadout.value;
  if (loadout.weapon) {
    attrs['weapon-1-name'] = loadout.weapon.name;
    attrs['weapon-1-wielded'] = 'on';
  }

  if (loadout.offhand && loadout.offhand.id !== loadout.weapon?.id) {
    attrs['weapon-2-name'] = loadout.offhand.name;
    attrs['weapon-2-wielded'] = 'on';
    attrs['weapon-2-hand'] = 'Off-hand';
  }

  // ── Inventory (repeating fieldset) ──
  const equipment = sheet.equipment.value;
  equipment.forEach((e, i) => {
    // Enhancement + properties ride in the name — Roll20's 4e sheet has no
    // dedicated fields, and a "+3 Flaming Longsword" exporting as a bare
    // name lost its identity.
    const bits = [e.name];
    if (e.enhancement && !/\+\d/.test(e.name)) bits.push(`+${e.enhancement}`);
    if (e.weaponProperties) bits.push(`(${e.weaponProperties})`);
    attrs[`repeating_inventory_${i}_inventory-name`] = bits.join(' ');
    attrs[`repeating_inventory_${i}_inventory-count`] = e.quantity ?? 1;
  });

  // ── Build the output ──
  const output = {
    _format: 'roll20-dnd4e',
    _version: 1,
    _source: `Heroic4e (${siteLabel()})`,
    _instructions: [
      'This file contains Roll20 D&D 4e character sheet attribute values.',
      'To use: Create a character in Roll20 with the "D&D 4e" sheet,',
      'then manually enter these values, OR use a Roll20 API script',
      'to set attributes programmatically (requires Pro subscription).',
      'See: https://wiki.roll20.net/DnD4e_Character_Sheet',
    ],
    character: {
      name: identity.name,
      summary: `${identity.race} ${identity.class} Level ${identity.level}`,
    },
    attributes: attrs,
  };

  return JSON.stringify(output, null, 2);
}

/**
 * ChatSetAttr command flavor (8 Bit DM's Roll20 question): one paste
 * into Roll20 chat applies the scalar attributes to the selected/named
 * character — needs the free ChatSetAttr API script (Pro game).
 * Repeating sections (powers/feats/inventory) stay in the JSON export;
 * ChatSetAttr's repeating syntax is a different beast and hand-entry
 * is fine for those.
 */
export function exportRoll20ChatSetAttr(sheet: SheetData): string {
  const json = JSON.parse(exportRoll20Json(sheet)) as {
    character: { name: string; summary: string };
    attributes: Record<string, string | number>;
  };
  const parts: string[] = [];
  for (const [key, value] of Object.entries(json.attributes)) {
    if (key.startsWith('repeating_') || /^power-\d+/.test(key) || /^weapon-\d+/.test(key)) continue;
    const v = String(value);
    if (v.includes('\n') || v.includes('|') || v === '') continue;
    parts.push(`--${key}|${v}`);
  }
  const cmd = `!setattr --name "${json.character.name}" ${parts.join(' ')}`;
  return [
    `ChatSetAttr import for ${json.character.name} (${json.character.summary})`,
    `Exported from ${siteLabel()}`,
    '',
    'Requires: a Roll20 Pro game with the ChatSetAttr API script installed,',
    'and a character named exactly as below using the D&D 4e sheet.',
    'Paste the single line below into Roll20 chat:',
    '',
    cmd,
    '',
    'Powers, feats, and inventory are in the JSON export — enter those on',
    'the sheet directly (repeating sections).',
  ].join('\n');
}
