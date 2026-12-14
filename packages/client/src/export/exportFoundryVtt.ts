/**
 * Export character to Foundry VTT JSON format.
 *
 * Targets the EndlesNights dnd4e system for Foundry VTT.
 * GitHub: https://github.com/EndlesNights/dnd4eBeta
 *
 * The exported JSON can be imported as an Actor in Foundry
 * via the "Import Data" button on a world's Actors directory.
 *
 * Schema target: dnd4e v0.9.x (Foundry v14). Verified against the system's
 * own packs/_source/example_character/steve-the-example-character.json —
 * the ONLY ground truth that matters, since Foundry aborts the whole actor
 * import when any embedded item carries an unknown type. The system's
 * v0.6.0 consolidated feat/classFeats/raceFeats/pathFeats/destinyFeats
 * into ONE item type 'feature' with system.featureType, which is exactly
 * what our old per-type export tripped over (RPG.net, "would
 * not load into the Foundry VTT module... maybe it is not ready for
 * Build 14"). Unknown system FIELDS are stripped gracefully by Foundry's
 * data models; unknown item TYPES are fatal. Field names below follow the
 * v0.9 data models (keyWords not keywords, details.paragon/epic, surges
 * under details, skill training as a number).
 */

import type { useSheetData, SheetPower, SheetSkill, SheetAbility } from '../composables/useSheetData.js';
import { ZERO_COINS } from '../utils/coinLedger.js';
import type { ItemCrit } from './critDice.js';
import { siteOrigin } from '../site.js';

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** 0.8.353 (E-EXPORT3): the damage types a damage part may carry — CONFIG.DND4E.damageTypes (module/config.mjs) less
 *  "damage" and "ongoing", which fields/damage-parts-field.mjs filters out of its choices. */
const FOUNDRY_DAMAGE_TYPES = new Set(['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'physical', 'poison', 'psychic', 'radiant', 'thunder']);

type SheetData = ReturnType<typeof useSheetData>;

// Foundry VTT dnd4e system uses abbreviated skill keys
const SKILL_MAP: Record<string, string> = {
  Acrobatics: 'acr', Arcana: 'arc', Athletics: 'ath', Bluff: 'blu',
  Diplomacy: 'dip', Dungeoneering: 'dun', Endurance: 'end', Heal: 'hea',
  History: 'his', Insight: 'ins', Intimidate: 'itm', Nature: 'nat',
  Perception: 'prc', Religion: 'rel', Stealth: 'stl', Streetwise: 'stw',
  Thievery: 'thi',
};

// Map ability short keys to Foundry format
const ABILITY_MAP: Record<string, string> = {
  Str: 'str', Con: 'con', Dex: 'dex', Int: 'int', Wis: 'wis', Cha: 'cha',
};

function mapPowerUseType(usage: string | null): string {
  if (!usage) return 'other';
  if (usage.startsWith('At-Will')) return 'atwill';
  if (usage.startsWith('Encounter')) return 'encounter';
  if (usage.startsWith('Daily')) return 'daily';
  return 'other';
}

/** dnd4eBeta's Actor details model declares `tier` as a NumberField (1 heroic, 2 paragon, 3 epic —
 *  module/data/actor/templates/details.mjs); the word form failed its import validation
 *  ("tier: must be a number", a user's kNAltEkUv7WVBVCSPT1V). */
function mapTier(level: number): 1 | 2 | 3 {
  if (level >= 21) return 3;
  if (level >= 11) return 2;
  return 1;
}

/** dnd4e item type 'feature' + system.featureType per config.DND4E.featureTypes
 *  (race | class | feat | path | destiny | theme | background | trait | other). */
function featureItem(
  name: string,
  featureType: string,
  featureSource: string,
  level?: number | null,
): Record<string, unknown> {
  return {
    name,
    type: 'feature',
    system: {
      featureType,
      featureSource,
      ...(level ? { level } : {}),
    },
  };
}

export function exportFoundryVttJson(
  sheet: SheetData,
  /** 0.8.349: the crit dice an equipment row's Critical line gives (export/critDice.ts critDiceForRow), when the
   *  caller loaded the cards. The weapon then carries them as its crit damage formula instead of the system's
   *  "(@enhance)d6" default. */
  critDiceFor?: (row: SheetData['equipment']['value'][number]) => string | ItemCrit | null,
): string {
  const identity = sheet.identity.value;
  const combat = sheet.combat.value;
  const abilities: SheetAbility[] = sheet.abilities.value;
  const skills: SheetSkill[] = sheet.skills.value;
  const powers: Record<string, SheetPower[]> = sheet.powersByUsage.value;
  const feats = sheet.feats.value;
  const equipment = sheet.equipment.value;
  const purse = sheet.purse?.value ?? ZERO_COINS;

  // Abilities: { value } only — every modifier slot is recomputed by the
  // system's data model, so exporting our totals as `value` is correct and
  // anything else would be stripped.
  const abilityData: Record<string, { value: number }> = {};
  for (const a of abilities) {
    const key = ABILITY_MAP[a.key];
    if (key) {
      abilityData[key] = { value: a.total };
    }
  }

  // Skills: `training` is a NUMBER in the v0.9 model (the trained rank's
  // bonus, +5), not a boolean flag.
  const skillData: Record<string, { ability: string; training: number }> = {};
  for (const s of skills) {
    const key = SKILL_MAP[s.name];
    if (key) {
      skillData[key] = {
        ability: s.ability.toLowerCase().slice(0, 3),
        training: s.trained ? 5 : 0,
      };
    }
  }

  // Build items array (powers, features, equipment)
  const items: Record<string, unknown>[] = [];

  // Powers — field names per the v0.9 power data model: keyWords (SetField),
  // powerType, useType, description.value.
  for (const [_usage, group] of Object.entries(powers)) {
    for (const p of group) {
      items.push({
        name: p.name,
        type: 'power',
        system: {
          useType: mapPowerUseType(p.usage),
          powerType: p.type === 'Utility' ? 'utility' : 'class',
          level: p.level ?? null,
          keyWords: p.keywords ?? [],
          description: {
            value: p.displayText ?? '',
          },
          source: p.className ?? '',
        },
      });
    }
  }

  // Feats + racial traits + class/path/destiny features: all ONE item type
  // ('feature') since dnd4e v0.6.0, distinguished by system.featureType.
  for (const f of feats.items) {
    items.push(featureItem(f.name, 'feat', f.detail ?? ''));
  }
  for (const t of sheet.racialTraits.value.items) {
    items.push(featureItem(t.name, 'race', identity.race ?? ''));
  }
  for (const f of sheet.classFeatures.value.items) {
    const level = f.detail ? parseInt(f.detail.replace(/\D/g, '')) || null : null;
    items.push(featureItem(f.name, 'class', identity.class ?? '', level));
  }
  if (sheet.paragonPath.value) {
    for (const f of sheet.paragonPath.value.items) {
      items.push(featureItem(f.name, 'path', identity.paragonPath ?? ''));
    }
  }
  if (sheet.epicDestiny.value) {
    for (const f of sheet.epicDestiny.value.items) {
      items.push(featureItem(f.name, 'destiny', identity.epicDestiny ?? ''));
    }
  }

  // Equipment: weapons are their own item type in v0.9; armor stays
  // 'equipment'; everything else rides as 'loot' (gear/wondrous/etc. have
  // richer types we can't infer reliably — loot always imports).
  for (const e of equipment) {
    const equipped = e.equipped || e.equippedAsWeapon || e.equippedAsOffhand || e.equippedAsAmmo;
    const common = {
      quantity: e.quantity ?? 1,
      price: e.goldCost ?? 0,
      equipped,
    };
    if (e.isWeapon) {
      items.push({
        name: e.name,
        type: 'weapon',
        system: {
          ...common,
          ...(e.enhancement ? { enhance: e.enhancement } : {}),
          ...(e.weaponProperties ? { properties: e.weaponProperties } : {}),
          // The dnd4e system's weapon model: critDamageForm / critDamageFormImp (FormulaField, default "(@enhance)d6",
          // module/data/item/weapon.mjs). Written only when the item's cards were loaded and give dice.
          // 0.8.351 (E-EXPORT2): an explicit "None" line writes "0" — the system rolls `critDamageForm || 0`
          // (module/documents/item.mjs), so an empty field would leave the (@enhance)d6 default standing. Alternates and
          // riders, which a formula cannot test, go into the weapon's description as the printed line.
          ...((): Record<string, unknown> => {
            const got = critDiceFor?.(e);
            const c = got && typeof got === 'object' ? got : null;
            const dice = c ? (c.none ? '0' : c.dice) : (got as string | null | undefined) ?? null;
            const out: Record<string, unknown> = dice ? { critDamageForm: dice, critDamageFormImp: dice } : {};
            // 0.8.353 (E-EXPORT3): a typed die is structured where the system's schema has room for it — the weapon's
            // damageCrit / damageCritImp parts are {formula, type: Set of damage types} (module/data/item/weapon.mjs,
            // fields/damage-parts-field.mjs), added to a crit when the power's crit formula reads @wepCritBonus /
            // @impCritBonus (module/documents/item.mjs) — so the dice go there with their type and the untyped crit
            // formula says 0 (else the same dice would be rolled twice, the second time untyped). An expanded range
            // goes into critRange / critRangeImp (NumberField, 20 by default). Alternates stay text: a damage part has no
            // field for the scope that picks it.
            const types = (c?.type ?? []).map(t => t.toLowerCase()).filter(t => FOUNDRY_DAMAGE_TYPES.has(t));
            if (c && c.dice && !c.none && types.length) {
              const parts = { parts: [{ formula: c.dice, type: types }] };
              Object.assign(out, { critDamageForm: '0', critDamageFormImp: '0', damageCrit: parts, damageCritImp: parts });
            }
            if (c?.range != null && c.range < 20) Object.assign(out, { critRange: c.range, critRangeImp: c.range });
            if (c?.line && (c.alternates.length || c.riders)) {
              out.description = { value: `<p><strong>Critical:</strong> ${escapeHtml(c.line)}</p>` };
            }
            return out;
          })(),
        },
      });
    } else if (e.isArmor) {
      items.push({
        name: e.name,
        type: 'equipment',
        system: {
          ...common,
          ...(e.enhancement ? { armour: { type: 'armour', enhance: e.enhancement } } : {}),
        },
      });
    } else {
      items.push({
        name: e.name,
        type: 'loot',
        system: common,
      });
    }
  }

  // Build the actor document — field placement per the v0.9 character
  // model: surges + proficiencies live under details; movement.base.base
  // is the walking speed; defences/hp totals recompute from parts, so we
  // seed value/max and let the sheet settle.
  const actor = {
    name: identity.name,
    type: 'Player Character',
    system: {
      details: {
        level: identity.level,
        tier: mapTier(identity.level),
        exp: 0,
        race: identity.race ?? '',
        class: identity.class ?? '',
        paragon: identity.paragonPath ?? '',
        epic: identity.epicDestiny ?? '',
        theme: identity.theme ?? '',
        background: identity.background ?? '',
        deity: identity.deity ?? '',
        alignment: identity.alignment ?? '',
        surges: { value: combat.surges, max: combat.surges },
        surgeValue: combat.surgeValue,
        weaponProf: { value: [], custom: sheet.proficiencies.value.weapons },
        implementProf: { value: [], custom: sheet.proficiencies.value.implements },
        armourProf: { value: [], custom: sheet.proficiencies.value.armor },
      },
      abilities: abilityData,
      defences: {
        ac: { value: combat.ac },
        fort: { value: combat.fort },
        ref: { value: combat.ref },
        will: { value: combat.will },
      },
      attributes: {
        hp: { value: combat.hp, max: combat.hp },
        temphp: { value: 0 },
        init: { value: combat.initiative },
      },
      movement: {
        base: { base: combat.speed },
      },
      actionpoints: { value: 1 },
      // The purse. dnd4e's character model keeps five denominations
      // (ad/pp/gp/sp/cp) as plain numbers. 0.8.325: the platinum and
      // diamonds the purse really holds go out as themselves (none is ever
      // made out of gold). A partial harness sheet has no purse.
      currency: {
        ad: purse.ad ?? 0, pp: purse.pp ?? 0,
        gp: purse.gp, sp: purse.sp, cp: purse.cp,
      },
      skills: skillData,
    },
    items,
    flags: {
      heroic4e: {
        exportVersion: 2,
        sourceUrl: siteOrigin(),
      },
    },
  };

  return JSON.stringify(actor, null, 2);
}
