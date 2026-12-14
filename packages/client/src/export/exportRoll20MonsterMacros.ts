/**
 * Roll20 export for MONSTERS — chat macros + a stat-block text block.
 *
 * "Is the copy and paste feature also available for monsters? I have a DM that'd love that. They spend so
 * long having to program everything. Even with powerbuilder." (a user, D&D Discord.)
 *
 * The character-side counterpart is exportRoll20Macros.ts and this reuses its helpers — the one-line macro
 * builder, the brace neutralisation, the `&{template:default}` rows — so both documents paste the same way
 * into a free game: each macro becomes one Ability on the character, the text block goes in Bio & Info.
 *
 * Nothing is re-derived. A monster's numbers are the PRINTED ones that parseCompendiumMonster read out of
 * the statblock (or that the homebrew Monster Builder stored): the attack bonus is the printed total, the
 * damage is the printed expression. Where the printed damage is prose rather than dice ("8 damage" on a
 * minion, "half damage"), no inline roll is invented — the text ships as it stands.
 *
 * The one derived number is the ability parenthetical: 4e prints ability modifier + one-half level there
 * (PH p.17 / MM p.7), so "Str 18" on a level 6 monster reads "(+7)". Since 0.8.317 MonsterStatBlock.vue
 * prints the same book form (monsterMath.ts `statblockAbilityMod`), so the pasted block and the on-screen
 * one agree.
 */

import type { Monster, MonsterActionType, MonsterPower, MonsterTrait } from '@heroic4e/shared';
import {
  MONSTER_ROLE_LABELS, MONSTER_GROUP_ROLE_LABELS,
  MONSTER_SIZE_LABELS, MONSTER_ORIGIN_LABELS, MONSTER_TYPE_LABELS,
} from '@heroic4e/shared';
import { abilityMod } from '../engine/monsterMath.js';
import { actionDropdownMacros, powerMacro, RULE, type Roll20MacroPower } from './exportRoll20Macros.js';
import { formatMonsterSpeed, rechargeLabel } from '../utils/monsterBlockText.js';
import { siteLabel } from '../site.js';

// ── Power → macro ───────────────────────────────────────────────

const ACTION_LABELS: Record<MonsterActionType, string> = {
  standard: 'Standard Action',
  move: 'Move Action',
  minor: 'Minor Action',
  free: 'Free Action',
  triggered: 'Triggered Action',
  trait: 'Trait',
  aura: 'Aura',
};

const TRIGGER_LABELS: Record<string, string> = {
  reaction: 'Immediate Reaction',
  interrupt: 'Immediate Interrupt',
  opportunity: 'Opportunity Action',
};

/** "At-Will" / "Encounter" / "Recharge 5+" / "Daily" — the statblock's own wording. */
export function monsterUsageLabel(p: Pick<MonsterPower, 'usage' | 'rechargeValue' | 'rechargeCondition'>): string {
  if (p.usage === 'recharge') return rechargeLabel(p);
  if (p.usage === 'at-will') return 'At-Will';
  if (p.usage === 'encounter') return 'Encounter';
  if (p.usage === 'daily') return 'Daily';
  return '';
}

/** The action line: a triggered power names its response ("Immediate Interrupt") when it has one. */
export function monsterActionLabel(p: Pick<MonsterPower, 'actionType' | 'triggerResponse' | 'triggerAction'>): string {
  if (p.actionType === 'triggered') {
    if (p.triggerResponse) return TRIGGER_LABELS[p.triggerResponse] ?? 'Triggered Action';
    if (p.triggerAction === 'free') return 'Free Action (triggered)';
    if (p.triggerAction === 'none') return 'No Action (triggered)';
    return 'Triggered Action';
  }
  return ACTION_LABELS[p.actionType] ?? '';
}

/**
 * A monster power in the shape the shared macro builder reads.
 *
 * The attack line is synthesised in the form parseAttackTotal already understands — "(+11) vs. AC" —
 * rather than re-parsed out of prose, because a monster carries its bonus and defense as fields. A power
 * with no printed bonus (Battle Fury's "+6 vs —") keeps its raw attack text instead of getting a roll.
 */
export function macroPowerFromMonsterPower(p: MonsterPower): Roll20MacroPower {
  const hasAttack = typeof p.attackBonus === 'number' && !!p.defense;
  const effect = [
    p.effect ?? '',
    p.sustainAction ? `Sustain ${ACTION_LABELS[p.sustainAction] ?? p.sustainAction}.` : '',
    p.auraRange ? `Aura ${p.auraRange}.` : '',
    p.auraEffect ?? '',
  ].filter(Boolean).join(' ');

  return {
    name: p.name,
    usage: monsterUsageLabel(p),
    actionType: monsterActionLabel(p),
    // The printed range is more use at the table than the bare attack type ("Close burst 3" vs "close").
    attackType: p.range ?? p.attackType ?? null,
    keywords: p.keywords ?? [],
    computedAttack: hasAttack ? `(${p.attackBonus! >= 0 ? '+' : ''}${p.attackBonus}) vs. ${p.defense}` : null,
    // Joined with a semicolon, not a space: the parser splits "8 damage, and the target is slowed" into
    // damage and effect, and gluing them back with a space loses the connective ("8 damage the target is…").
    computedHit: [p.hitDamage ?? '', p.hitEffect ?? ''].filter(Boolean).join('; ') || null,
    attack: p.attackText ?? null,
    miss: p.missEffect ?? null,
    effect: effect || null,
    trigger: p.triggerCondition ?? null,
    target: p.targetText ?? p.targets ?? null,
    special: p.isBasicAttack ? 'Basic attack' : null,
  };
}

/** One chat macro for one monster power, as a single line. */
export function monsterPowerMacro(p: MonsterPower): string {
  return powerMacro(macroPowerFromMonsterPower(p));
}

/** Traits and auras belong in the text block, not in a macro — they are always-on, never rolled. */
export function isPassivePower(p: MonsterPower): boolean {
  return p.actionType === 'trait' || p.actionType === 'aura';
}

// ── Stat block → Bio & Info text ────────────────────────────────

const ACTION_ORDER: Record<string, number> = {
  standard: 0, move: 1, minor: 2, free: 3, triggered: 4, trait: 8, aura: 9,
};

/** Macro order: the statblock's own — standard first, triggered last. */
export function monsterPowersInOrder(m: Monster): MonsterPower[] {
  return (m.powers ?? [])
    .filter(p => !isPassivePower(p))
    .slice()
    .sort((a, b) => (ACTION_ORDER[a.actionType] ?? 5) - (ACTION_ORDER[b.actionType] ?? 5)
      || (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

/** "Str 18 (+7)" — modifier plus one-half level, as the books print it. */
function abilityCell(key: string, score: number, level: number): string {
  const total = abilityMod(score) + Math.floor(level / 2);
  return `${key} ${score} (${total >= 0 ? '+' : ''}${total})`;
}

function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

/** The header line under the name: "Medium natural humanoid (undead)" — size capitalised, origin and type
 *  lower case, as the books print it (the on-screen block title-cases all three). */
export function monsterTypeLine(m: Monster): string {
  const base = [
    MONSTER_SIZE_LABELS[m.size] ?? m.size,
    (MONSTER_ORIGIN_LABELS[m.origin] ?? m.origin).toLowerCase(),
    (MONSTER_TYPE_LABELS[m.type] ?? m.type).toLowerCase(),
  ].filter(Boolean).join(' ');
  return (m.keywords ?? []).length ? `${base} (${m.keywords.join(', ')})` : base;
}

/** "Level 6 Minion Brute" — a companion character says so instead of a group role. */
export function monsterRoleLine(m: Monster): string {
  const group = m.isCompanion
    ? 'Companion Character'
    : (MONSTER_GROUP_ROLE_LABELS[m.groupRole] ?? m.groupRole);
  return `Level ${m.level} ${group} ${MONSTER_ROLE_LABELS[m.role] ?? m.role}`.replace(/\s+/g, ' ').trim();
}

function traitLines(traits: MonsterTrait[], auras: MonsterPower[]): string[] {
  if (!traits.length && !auras.length) return [];
  const out = ['Traits:'];
  for (const t of traits) out.push(`  • ${t.name}${t.description ? ` — ${t.description}` : ''}`);
  for (const a of auras) {
    const head = a.auraRange ? `${a.name} (Aura ${a.auraRange})` : a.name;
    const body = [a.auraEffect ?? '', a.effect ?? ''].filter(Boolean).join(' ');
    out.push(`  • ${head}${body ? ` — ${body}` : ''}`);
  }
  return out;
}

/**
 * The printed statblock as plain text, for Roll20's Bio & Info tab.
 *
 * Every line is one the statblock itself carries; a line whose data is absent is left out rather than
 * printed empty (a standard monster has no saving-throw bonus or action points to show, and a minion's
 * "Bloodied 0" reads as broken data — the same calls MonsterStatBlock.vue makes).
 */
export function monsterStatBlockLines(m: Monster): string[] {
  const out: string[] = [];
  out.push(`${m.name} — ${monsterRoleLine(m)}`);
  out.push(`${monsterTypeLine(m)} · XP ${m.xp ?? 0}`);
  out.push('');

  const hpLine = m.bloodiedValue > 0
    ? `HP ${m.hp}; Bloodied ${m.bloodiedValue}`
    : m.groupRole === 'minion'
      ? `HP ${m.hp}; a missed attack never damages a minion`
      : `HP ${m.hp}`;
  out.push(m.isCompanion
    ? `${hpLine}; Healing Surges ${m.healingSurges ?? 0} (value ${m.surgeValue ?? Math.floor(m.hp / 4)})`
    : hpLine);
  out.push(`AC ${m.ac}, Fortitude ${m.fortitude}, Reflex ${m.reflex}, Will ${m.will}`);
  out.push(`Speed ${formatMonsterSpeed(m.speed, m.speedModifiers)}`);
  out.push(`Initiative ${signed(m.initiative)} · Perception ${signed(m.perception)}`);
  if ((m.senses ?? []).length) out.push(`Senses ${m.senses.join(', ')}`);
  if ((m.resistances ?? []).length) out.push(`Resist ${m.resistances.map(r => `${r.value} ${r.type}`).join(', ')}`);
  if ((m.immunities ?? []).length) out.push(`Immune ${m.immunities.join(', ')}`);
  if ((m.vulnerabilities ?? []).length) out.push(`Vulnerable ${m.vulnerabilities.map(v => `${v.value} ${v.type}`).join(', ')}`);
  if (m.regeneration) out.push(`Regeneration ${m.regeneration}`);
  if ((m.savingThrows ?? 0) > 0 || (m.actionPoints ?? 0) > 0) {
    out.push(`Saving Throws ${signed(m.savingThrows ?? 0)}; Action Points ${m.actionPoints ?? 0}`);
  }

  const passives = traitLines(m.traits ?? [], (m.powers ?? []).filter(isPassivePower));
  if (passives.length) { out.push(''); out.push(...passives); }

  out.push('');
  out.push([
    abilityCell('Str', m.abilities.str, m.level), abilityCell('Dex', m.abilities.dex, m.level),
    abilityCell('Wis', m.abilities.wis, m.level), abilityCell('Con', m.abilities.con, m.level),
    abilityCell('Int', m.abilities.int, m.level), abilityCell('Cha', m.abilities.cha, m.level),
  ].join(' · '));
  out.push('(the parenthetical is the modifier plus one-half level, as the books print it)');

  const skills = Object.entries(m.skills ?? {});
  out.push(`Skills Perception ${signed(m.perception)}${skills.length ? ', ' + skills.map(([k, v]) => `${k} ${signed(v)}`).join(', ') : ''}`);
  out.push(`Alignment ${m.alignment || 'Unaligned'}${(m.languages ?? []).length ? ` · Languages ${m.languages.join(', ')}` : ''}`);
  if ((m.equipment ?? []).length) out.push(`Equipment ${m.equipment.join(', ')}`);
  if (m.flavor) { out.push(''); out.push(m.flavor); }
  return out;
}

// ── The whole document ──────────────────────────────────────────

/** The pasteable Roll20 document for ONE monster. */
export function buildRoll20MonsterText(m: Monster): string {
  const powers = monsterPowersInOrder(m);
  const out: string[] = [];
  out.push(`${m.name} — ${monsterRoleLine(m)}`);
  out.push('Roll20 (free games): on the monster\'s character sheet open Attributes & Abilities → + Add Ability, paste ONE macro line below, and tick "Show as Token Action" to put it on the token bar.');
  out.push('No API script or Pro game needed. The stat block at the bottom is plain text — paste it into the Bio & Info tab.');
  out.push('');
  out.push(RULE);
  out.push('POWER MACROS — one Ability each');
  out.push(RULE);

  if (powers.length === 0) {
    out.push('', '(this statblock has no rolled powers — traits and auras are in the stat block below)');
  }
  for (const p of powers) {
    const usage = monsterUsageLabel(p);
    out.push('', `-- ${[p.name, usage ? `(${usage})` : ''].filter(Boolean).join(' ')} --`, monsterPowerMacro(p));
  }

  // 0.8.311 (D&D 4e Discord): the same powers as one dropdown per action type — the token bar holds a
  // handful of buttons and each opens a menu of that action's powers.
  const dropdowns = actionDropdownMacros(powers.map(macroPowerFromMonsterPower));
  if (dropdowns.length) {
    out.push('');
    out.push(RULE);
    out.push('DROPDOWN MACROS — one Ability per action type (a menu lists that action\'s powers)');
    out.push(RULE);
    out.push('Paste each line as its own Ability and tick "Show as Token Action"; picking a power from the menu posts its full card. The macros above are the same powers one per button.');
    for (const d of dropdowns) out.push('', `-- ${d.group} --`, d.macro);
  }

  out.push('');
  out.push(RULE);
  out.push('STAT BLOCK — paste into the Bio & Info tab');
  out.push(RULE);
  out.push('');
  out.push(...monsterStatBlockLines(m));
  out.push('');
  out.push(`Exported from ${siteLabel()}`);
  return out.join('\n');
}

/** Filename stem for the download fallback. */
export function monsterExportFilename(m: Monster): string {
  const safe = (m.name || 'monster').replace(/[^a-zA-Z0-9_\- ]/g, '').trim() || 'monster';
  return `${safe}.roll20-macros.txt`;
}
