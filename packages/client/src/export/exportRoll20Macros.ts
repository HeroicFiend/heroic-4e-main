/**
 * Roll20 export for FREE games — chat macros + a Bio & Info block.
 *
 * "If it was possible to have a copy paste button for all the features to put
 * into roll 20 that'd be nice… if there was a way to implement it for free
 * that's known on roll 20 that's great" (a user, D&D Discord).
 *
 * A free Roll20 game cannot run API scripts, so ChatSetAttr and every other
 * one-click importer is off the table. What a free game CAN do is hold
 * Abilities (macros) on a character and text in Bio & Info — so that is what
 * this produces: one pasteable macro per power using Roll20's stock
 * `&{template:default}` roll template with inline `[[…]]` rolls, then a plain
 * text block for the rest of the sheet.
 *
 * The numbers are NOT re-derived here. They arrive already computed from the
 * sheet's power cards (the same "Dex (+11) vs. AC" / "1d12 + 3 damage" lines
 * the site and the VTT show); this file only rewrites them into Roll20's
 * syntax, and falls back to the printed book text when a power has no
 * computed line.
 */

import type { useSheetData, SheetPower } from '../composables/useSheetData.js';
import type { PowerCardData } from '../components/cards/PowerCardV3.vue';
import type { ItemCrit } from './critDice.js';
import { siteLabel } from '../site.js';

type SheetData = ReturnType<typeof useSheetData>;

// ── Input shapes (plain data — no Vue, so this is testable on its own) ──

export interface Roll20MacroPower {
  name: string;
  usage?: string | null;
  level?: number | null;
  actionType?: string | null;
  attackType?: string | null;
  keywords?: string[] | null;
  /** "Dex (+11) vs. AC" — the sheet's computed attack line. */
  computedAttack?: string | null;
  /** "1d12 + 3 damage, and the target is slowed." */
  computedHit?: string | null;
  /** Printed book text, used when the computed lines are absent. */
  attack?: string | null;
  hit?: string | null;
  miss?: string | null;
  effect?: string | null;
  trigger?: string | null;
  requirement?: string | null;
  target?: string | null;
  special?: string | null;
  /** 0.8.311: the sheet's resolved critical-hit line ("+2d6 damage"), when the card carries one. */
  crit?: string | null;
  /** 0.8.351 (E-EXPORT2): the item's alternate crit dice with their printed scope ("against a bloodied target") —
   *  each its own Crit row, since Roll20 cannot test the scope. */
  critAlternates?: Array<{ dice: string; scope: string; type?: string[] }>;
  /** 0.8.353 (E-EXPORT3): the base crit dice's damage type when the line names one ("poison"). */
  critType?: string[];
  /** 0.8.351: the item's printed Critical line when it does more than dice ("…, and the target is dazed (save ends)"). */
  critText?: string | null;
}

export interface Roll20MacroDoc {
  characterName: string;
  summary: string;
  powers: Roll20MacroPower[];
  /** Pre-formatted Bio & Info lines. */
  bio: string[];
}

// ── Roll20 syntax helpers ──────────────────────────────────────

/**
 * Make a string safe inside a `{{key=value}}` row.
 *
 * Roll20 parses `{{`/`}}` as template row delimiters and `?{`, `@{`, `%{` as
 * queries / attribute calls / macro calls, so power text containing any of
 * them would break the message or pop a prompt. Newlines end the chat
 * message, so a macro has to be one line.
 */
export function roll20Safe(text: string): string {
  return text
    // Every kind of whitespace collapses: the corpus writes bare carriage
    // returns inside power text as well as newlines, and either one ends the
    // chat message early.
    .replace(/\s+/g, ' ')
    .replace(/\{\{/g, '(')
    .replace(/\}\}/g, ')')
    // Any brace left over would still unbalance the row or open a query —
    // "?{one}" loses its '{' above and keeps its '}' otherwise.
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** "Dex (+11) vs. AC" → { mod: 11, defense: 'AC' }. */
export function parseAttackTotal(line: string | null | undefined): { mod: number; defense: string } | null {
  if (!line) return null;
  // Defenses are single words (AC / Fortitude / Reflex / Will), so the match
  // stops there — a basic attack's line can carry a second weapon's numbers
  // after the first ("Str (+9) vs. AC → Dex (+7) vs. AC") and only the
  // primary belongs in the macro.
  const m = line.match(/\(\s*([+-]?\d+)\s*\)\s*vs\.?\s*([A-Za-z]+)/i);
  if (!m) return null;
  return { mod: parseInt(m[1], 10), defense: m[2].trim() };
}

/** "1d12 + 3 damage, and…" → "1d12+3". Returns null when the line opens with
 *  book notation ("1[W] + Strength modifier") that Roll20 cannot roll. */
export function parseDamageExpression(line: string | null | undefined): string | null {
  if (!line) return null;
  const m = line.match(/^\s*((?:\d+d\d+|\d+)(?:\s*[+-]\s*(?:\d+d\d+|\d+))*)/);
  if (!m) return null;
  const expr = m[1].replace(/\s+/g, '');
  // A bare number with no dice is not worth an inline roll.
  return /d\d/.test(expr) ? expr : null;
}

function row(label: string, value: string | null | undefined): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  return `{{${roll20Safe(label)}=${roll20Safe(v)}}}`;
}

/** 0.8.311 (D&D 4e Discord): a critical hit deals MAXIMUM damage (PHB p.278) — every die at its top
 *  face, the flat modifiers as printed. "2d8+5" → "16+5". */
export function maximizeDamageExpression(expr: string): string {
  return expr.replace(/(\d+)d(\d+)/gi, (_m, n: string, d: string) => String(parseInt(n, 10) * parseInt(d, 10)));
}

/** An attack that rolls against several creatures — a burst, a blast, "each enemy", "one or two creatures". One
 *  damage roll serves every target (RC p.??: roll damage once for an area or close attack), so the macro rolls
 *  the attack die per target and the damage once. */
export function isMultiTargetAttack(p: Pick<Roll20MacroPower, 'attackType' | 'target'>): boolean {
  // Bursts and blasts only: a "one or two creatures" melee card (Twin Strike) is two swings the sheet already
  // prints as two rolls, and its macro stays one attack row.
  const at = (p.attackType ?? '').toLowerCase();
  return /\b(?:burst|blast)\b/.test(at);
}

/** How many attack rolls a multi-target macro prints: the query asks at the table ("Targets?"), defaulting to 1;
 *  Roll20 cannot loop, so the macro prints up to this many rows and the query only labels them. */
const AREA_ATTACK_ROWS = 5;

/** One chat macro for one power, as a single line. */
export function powerMacro(p: Roll20MacroPower): string {
  const header = [
    p.usage ?? null,
    p.actionType ?? null,
    p.attackType ?? null,
  ].filter(Boolean).join(' · ');

  const atk = parseAttackTotal(p.computedAttack);
  const multi = !!atk && isMultiTargetAttack(p);
  const attackRoll = atk ? `[[1d20${atk.mod >= 0 ? '+' : '-'}${Math.abs(atk.mod)}]] vs. ${roll20Safe(atk.defense)}` : null;
  // 0.8.311: an area or close attack rolls once per creature — a query names how many targets the
  // table has (the rows beyond that number are simply ignored), and every row rolls its own d20.
  const attackRows = !attackRoll ? [row('Attack', p.computedAttack ?? p.attack)]
    : multi ? [`{{Targets=?{Number of targets|1}}}`, ...Array.from({ length: AREA_ATTACK_ROWS }, (_, i) => `{{Attack ${i + 1}=${attackRoll}}}`)]
    : [`{{Attack=${attackRoll}}}`];

  const dmg = parseDamageExpression(p.computedHit);
  const damageRow = dmg ? `{{Damage=[[${dmg}]]}}` : '';
  // 0.8.311: the critical hit's number, maximized dice plus the printed extra dice when the card
  // names them ("+1d6 per plus" is already resolved on the sheet's crit line).
  const critDice = parseDamageExpression(p.crit ?? null);
  // 0.8.353 (E-EXPORT3): a typed die names its type after the roll ("[[12+3+2d6]] (2d6 poison)") — Roll20's inline roll
  // cannot carry a damage type, so the row says which dice are which.
  const critRow = dmg ? `{{Crit=[[${maximizeDamageExpression(dmg)}${critDice ? `+${critDice}` : ''}]]${critDice && p.critType?.length ? ` (${roll20Safe(`${critDice} ${p.critType.join(' and ')}`)})` : ''}}}` : '';
  // 0.8.351 (E-EXPORT2): an alternate die ("+1d10 per plus against a bloodied target") is its own row, labelled with its
  // scope — the table picks the row that applies; a Critical line that does more than dice is printed as written.
  const altRows = dmg ? (p.critAlternates ?? []).map(a => {
    const dice = parseDamageExpression(a.dice);
    return dice ? `{{Crit (${roll20Safe(a.scope)})=[[${maximizeDamageExpression(dmg)}+${dice}]]${a.type?.length ? ` (${roll20Safe(`${dice} ${a.type.join(' and ')}`)})` : ''}}}` : '';
  }) : [];
  const critTextRow = dmg ? row('Critical', p.critText) : '';

  return [
    '&{template:default}',
    `{{name=${roll20Safe(p.name)}}}`,
    row('Power', header),
    row('Trigger', p.trigger),
    row('Requirement', p.requirement),
    row('Target', p.target),
    ...attackRows,
    damageRow,
    critRow,
    ...altRows,
    critTextRow,
    row('Hit', p.computedHit ?? p.hit),
    row('Miss', p.miss),
    row('Effect', p.effect),
    row('Special', p.special),
    row('Keywords', (p.keywords ?? []).join(', ')),
  ].filter(Boolean).join(' ');
}

// ── 0.8.311 (D&D 4e Discord): one dropdown macro per action ────────

/** Escape a whole macro so it survives inside a `?{…}` roll query: Roll20 reads `|` and `,` as the query's own
 *  separators and `}` as its end, so each becomes its HTML entity (the chat parser decodes them after the
 *  query is answered). The order matters — `}}` rows must be escaped before the query's own braces are read. */
export function escapeForQuery(macro: string): string {
  // Both braces go, not just the closing one: Roll20 decodes either, and a pasted document whose `{`s outnumber
  // its `}`s reads as broken to a person checking it (and to the balance test).
  return macro.replace(/\|/g, '&#124;').replace(/,/g, '&#44;').replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
}

/** Which dropdown a power belongs in, by its action. */
export function actionGroupOf(p: Pick<Roll20MacroPower, 'actionType' | 'trigger'>): string {
  const a = (p.actionType ?? '').toLowerCase();
  if (p.trigger || /\b(?:immediate|opportunity|reaction|interrupt)\b/.test(a)) return 'Triggered actions';
  if (/\bminor\b/.test(a)) return 'Minor actions';
  if (/\bmove\b/.test(a)) return 'Move actions';
  if (/\bfree\b/.test(a)) return 'Free actions';
  if (/\bno action\b/.test(a)) return 'No-action';
  return 'Standard actions';
}

/** The dropdown macros: one `?{…}` query per action group listing that group's powers, each choice pasting the
 *  power's whole template macro. The token bar then holds five buttons instead of thirty (a user's layout). The
 *  choice label is "usage: name" so at-wills, encounters and dailies read apart in the list. */
export function actionDropdownMacros(powers: Roll20MacroPower[]): Array<{ group: string; macro: string }> {
  const groups = new Map<string, Roll20MacroPower[]>();
  for (const p of powers) {
    const g = actionGroupOf(p);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(p);
  }
  const order = ['Standard actions', 'Move actions', 'Minor actions', 'Free actions', 'Triggered actions', 'No-action'];
  const out: Array<{ group: string; macro: string }> = [];
  for (const g of order) {
    const list = groups.get(g);
    if (!list?.length) continue;
    const choices = list.map(p => {
      const label = [p.usage ? `${p.usage}:` : '', p.name].filter(Boolean).join(' ').replace(/[|,}]/g, ' ');
      return `${label},${escapeForQuery(powerMacro(p))}`;
    });
    out.push({ group: g, macro: `?{${g}|${choices.join('|')}}` });
  }
  return out;
}

/** Section rule — shared with the monster export so both documents read alike. */
export const RULE = '========================================';

/** The whole pasteable document. */
export function buildRoll20MacroText(doc: Roll20MacroDoc): string {
  const out: string[] = [];
  out.push(`${doc.characterName} — ${doc.summary}`);
  out.push('Roll20 (free games): on the character sheet open Attributes & Abilities → + Add Ability, paste ONE macro line below, and tick "Show as Token Action" if you want it on the token bar.');
  out.push('No API script or Pro game needed. The Bio & Info block at the bottom is plain text — paste it into the Bio & Info tab.');
  out.push('');
  out.push(RULE);
  out.push('POWER MACROS — one Ability each');
  out.push(RULE);

  if (doc.powers.length === 0) {
    out.push('', '(no powers on this character yet)');
  }
  for (const p of doc.powers) {
    const label = [p.name, p.usage ? `(${p.usage})` : ''].filter(Boolean).join(' ');
    out.push('', `-- ${label} --`, powerMacro(p));
  }

  // 0.8.311: the same powers as one dropdown per action — five token-bar buttons instead of one per power.
  const dropdowns = actionDropdownMacros(doc.powers);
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
  out.push('BIO & INFO — paste into the Bio & Info tab');
  out.push(RULE);
  out.push('');
  out.push(...doc.bio);
  out.push('');
  out.push(`Exported from ${siteLabel()}`);
  return out.join('\n');
}

// ── Sheet adapter ──────────────────────────────────────────────

/** A built sheet power card, narrowed to what the macro needs. `crit` (0.8.349): the extra dice the wielded weapon's
 *  or implement's Critical line adds (export/critDice.ts) — the card itself has no crit field, so before this the Crit
 *  row was maximized dice only. */
export function macroPowerFromCard(card: PowerCardData, crit?: string | ItemCrit | null): Roll20MacroPower {
  // 0.8.351 (E-EXPORT2): the whole Critical line — alternates and riders as well as the base dice.
  const c = crit && typeof crit === 'object' ? crit : null;
  return {
    crit: c ? c.dice : (crit as string | null | undefined) ?? null,
    ...(c?.alternates.length ? { critAlternates: c.alternates } : {}),
    ...(c?.type?.length ? { critType: c.type } : {}),
    ...(c?.riders && c.line ? { critText: c.line } : {}),
    name: card.name,
    usage: card.usage ?? null,
    level: card.level ?? null,
    actionType: card.actionType ?? null,
    attackType: card.attackType ?? null,
    keywords: card.keywords ?? [],
    computedAttack: card.computedAttack ?? null,
    computedHit: card.computedHit ?? null,
    attack: card.attack ?? null,
    hit: card.hit ?? null,
    miss: card.miss ?? null,
    effect: card.effect ?? null,
    trigger: card.trigger ?? null,
    requirement: card.requirement ?? null,
    target: card.target ?? null,
    special: card.special ?? null,
  };
}

function featureLines(
  label: string,
  items: Array<{ name: string; id?: string }>,
  detail?: (id?: string) => string | null,
): string[] {
  if (items.length === 0) return [];
  const out = [`${label}:`];
  for (const f of items) {
    const d = detail?.(f.id);
    out.push(d ? `  • ${f.name} — ${d}` : `  • ${f.name}`);
  }
  return out;
}

/**
 * Assemble the free-Roll20 text for the live sheet.
 *
 * @param cards    power cards already built by useSheetPowerCards (they carry
 *                 the computed attack/damage lines; nothing is recomputed)
 * @param detail   optional one-line feature text (featureSnippet)
 */
export function exportRoll20MacrosText(
  sheet: SheetData,
  cards: PowerCardData[],
  detail?: (id?: string) => string | null,
  /** 0.8.349: the crit dice for a card (the weapon or implement it is used with), when the caller knows them. */
  critFor?: (card: PowerCardData) => string | ItemCrit | null,
): string {
  const identity = sheet.identity.value;
  const combat = sheet.combat.value;
  const profs = sheet.proficiencies.value;

  const bio: string[] = [];
  bio.push(`${identity.name} — Level ${identity.level} ${[identity.race, identity.class].filter(Boolean).join(' ')}`);
  const sub = [
    identity.paragonPath ? `Paragon Path: ${identity.paragonPath}` : '',
    identity.epicDestiny ? `Epic Destiny: ${identity.epicDestiny}` : '',
    identity.theme ? `Theme: ${identity.theme}` : '',
    identity.background ? `Background: ${identity.background}` : '',
    identity.deity ? `Deity: ${identity.deity}` : '',
    identity.alignment ? `Alignment: ${identity.alignment}` : '',
  ].filter(Boolean);
  if (sub.length) bio.push(sub.join(' · '));
  bio.push('');
  bio.push(`Defenses: AC ${combat.ac} · Fortitude ${combat.fort} · Reflex ${combat.ref} · Will ${combat.will}`);
  bio.push(`HP ${combat.hp} (bloodied ${combat.bloodied}) · Healing Surges ${combat.surges} (value ${combat.surgeValue})`);
  bio.push(`Initiative ${combat.initiativeStr} · Speed ${combat.speed} · Passive Perception ${sheet.passivePerception.value} · Passive Insight ${sheet.passiveInsight.value}`);
  if (combat.powerPoints) bio.push(`Power Points: ${combat.powerPoints}`);
  bio.push('');
  bio.push(`Ability Scores: ${sheet.abilities.value.map(a => `${a.key} ${a.total} (${a.modStr})`).join(' · ')}`);
  bio.push('');
  bio.push('Skills: ' + sheet.skills.value
    .map(s => `${s.name} ${s.totalStr}${s.trained ? '*' : ''}`).join(', '));
  bio.push('(* = trained)');

  const profParts = [
    profs.armor.length ? `Armor: ${profs.armor.join(', ')}` : '',
    profs.weapons.length ? `Weapons: ${profs.weapons.join(', ')}` : '',
    profs.implements.length ? `Implements: ${profs.implements.join(', ')}` : '',
  ].filter(Boolean);
  if (profParts.length) { bio.push(''); bio.push('Proficiencies — ' + profParts.join(' | ')); }

  const push = (lines: string[]) => { if (lines.length) { bio.push(''); bio.push(...lines); } };
  push(featureLines('Feats', sheet.feats.value.items, detail));
  push(featureLines('Racial Traits', sheet.racialTraits.value.items, detail));
  push(featureLines('Class Features', sheet.classFeatures.value.items, detail));
  const path = sheet.paragonPath.value;
  if (path) push(featureLines(path.label, path.items, detail));
  const destiny = sheet.epicDestiny.value;
  if (destiny) push(featureLines(destiny.label, destiny.items, detail));

  const equipment = sheet.equipment.value;
  if (equipment.length) {
    bio.push('');
    bio.push('Equipment:');
    for (const e of equipment) {
      const qty = (e.quantity ?? 1) > 1 ? ` x${e.quantity}` : '';
      bio.push(`  • ${e.name}${qty}`);
    }
  }
  if (sheet.rituals.value.length) {
    bio.push('');
    bio.push('Rituals: ' + sheet.rituals.value.map(r => r.name).join(', '));
  }

  return buildRoll20MacroText({
    characterName: identity.name,
    summary: `Level ${identity.level} ${[identity.race, identity.class].filter(Boolean).join(' ')}`.trim(),
    powers: cards.map(c => macroPowerFromCard(c, critFor?.(c) ?? null)),
    bio,
  });
}

/** Power order for the export: the sheet's own grouping. */
export function sheetPowersInOrder(sheet: SheetData): SheetPower[] {
  return Object.values(sheet.powersByUsage.value).flat();
}
