/**
 * One line of a power, for the picker's compact list.
 *
 * A user (D&D Discord, 0.8.314 wave): "when making power selection, showing
 * the entire cards should be an option rather than mandatory." A wall of full
 * 4e cards is unreadable when you are comparing twelve at-wills; this is the
 * same power as a row you can scan, with the card still one tap away.
 *
 * Pure and data-in/data-out so it can be tested without a store.
 */
import { actionTypeWord } from './actionType.js';

export interface PowerRowSource {
  name: string;
  level?: number | null;
  powerUsage?: string | null;
  actionType?: string | null;
  attackType?: string | null;
  fullAttackType?: string | null;
  keywords?: string[] | null;
  shortDescription?: string | null;
  fields?: Record<string, string> | null;
}

export interface PowerRowModel {
  name: string;
  /** "Lvl 3", or '' when the power has no level of its own. */
  level: string;
  /** "At-Will" / "Encounter" / "Daily" / "Utility", as printed. */
  usage: string;
  /** "Standard", "Minor", "Immediate Interrupt" — the word without "action". */
  action: string;
  keywords: string;
  /** "Melee weapon", "Ranged 10", "Close burst 3". */
  range: string;
  /** The one line that says what it DOES: Hit, else Effect, else the short
   *  description. Trimmed to a single line — the card carries the rest. */
  line: string;
  /** Which field `line` came from, so the row can label it. */
  lineLabel: 'Hit' | 'Effect' | 'Trigger' | '';
}

/** "Standard action" → "Standard"; "Immediate Interrupt" and "Immediate Reaction" stay whole; "No Action" keeps its
 *  noun; the data's glued "MoveAction" reads "Move". The MM3 block's reading (utils/actionType.ts), so the builder's
 *  row and the printed block say the same word. */
export function shortAction(actionType: string | null | undefined): string {
  return actionTypeWord(actionType);
}

/** Collapse a rules paragraph into one readable line. */
export function oneLine(text: string | null | undefined, max = 160): string {
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  if (raw.length <= max) return raw;
  // Cut on a word boundary so the ellipsis never lands mid-word.
  const cut = raw.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function powerRowModel(power: PowerRowSource): PowerRowModel {
  const f = power.fields ?? {};
  const hit = f['Hit'];
  const effect = f['Effect'];
  const trigger = f['Trigger'];
  const lineLabel: PowerRowModel['lineLabel'] =
    hit && hit.trim() ? 'Hit' : effect && effect.trim() ? 'Effect' : trigger && trigger.trim() ? 'Trigger' : '';
  const body = lineLabel === 'Hit' ? hit : lineLabel === 'Effect' ? effect : lineLabel === 'Trigger' ? trigger : power.shortDescription;
  return {
    name: power.name,
    level: power.level != null ? `Lvl ${power.level}` : '',
    usage: (f['Power Usage'] || power.powerUsage || '').trim(),
    action: shortAction(f['Action Type'] || power.actionType),
    keywords: (power.keywords ?? []).join(', '),
    range: (f['Attack Type'] || power.fullAttackType || power.attackType || '').trim(),
    line: oneLine(body),
    lineLabel,
  };
}

/**
 * Should THIS power render as a full card, given the view setting?
 *
 * A user's second ask — "it should also list an option to just show on
 * utilities usage" — read as: cards for the utility powers, rows for the
 * attacks. The usage word is the power's own, so a Utility slot full of
 * class utilities and a skill power answer alike.
 */
export function showsCard(
  power: Pick<PowerRowSource, 'powerUsage'> & { powerType?: string | null },
  view: 'cards' | 'compact',
  cardsForUtility: boolean,
  /** The slot being filled ('Utility' when the picker is on the utility tab) —
   *  a class utility prints its usage as Encounter or Daily, so the slot is
   *  the honest answer to "is this a utility power". */
  slotUsage?: string | null,
): boolean {
  if (view === 'cards') return true;
  if (!cardsForUtility) return false;
  const usage = String(power.powerUsage ?? '').toLowerCase();
  const type = String(power.powerType ?? '').toLowerCase();
  return String(slotUsage ?? '').toLowerCase() === 'utility'
    || usage.includes('utility') || type === 'utility';
}
