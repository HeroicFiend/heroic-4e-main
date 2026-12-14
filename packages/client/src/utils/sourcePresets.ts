/**
 * 0.8.369 (WHpMxJ74 — "Quick-apply campaign source settings"): named presets of a person's own Sources choices, and
 * the plan that turns one set of choices into another (a preset, or what a campaign allows).
 *
 * A person's Sources choices are the names they switched off (preferences store `disabledSources`, kept in this
 * browser). A preset is a name plus that list, kept beside it in the same store, so it follows the person the same way.
 *
 * "Match a campaign" reads the campaign's rule through the campaign's own check (utils/campaignSourceRules.ts
 * `campaignVerdict`): a book is off exactly when that check says its book is off for the campaign. The campaign's
 * panel never rules on homebrew (packs or curated homebrew), so those rows keep the person's own choice.
 * A name a preset or a campaign lists that is no longer a source (a removed homebrew pack, a renamed book) is skipped
 * and counted. Pure: no Vue, no storage.
 */
import { campaignVerdict, type CampaignSourceRules } from './campaignSourceRules.js';

export const MAX_SOURCE_PRESETS = 12;
export const MAX_PRESET_NAME = 40;
/** The most names one preset keeps (the source list has a few hundred rows with homebrew). */
export const MAX_PRESET_SOURCES = 1000;

export interface SourcePreset {
  name: string;
  /** The sources switched off under this preset. */
  disabled: string[];
}

/** A preset's name as typed: control characters and runs of spaces become one space, trimmed, at most 40 characters. */
export function cleanPresetName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const flat = raw.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return flat.slice(0, MAX_PRESET_NAME).trim();
}

const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

function cleanNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of raw) {
    if (typeof n !== 'string' || !n.trim() || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= MAX_PRESET_SOURCES) break;
  }
  return out;
}

/** Read stored presets (anything: none, an older shape, junk) into a clean list: named, no repeats, at most 12. */
export function normalizeSourcePresets(raw: unknown): SourcePreset[] {
  if (!Array.isArray(raw)) return [];
  const out: SourcePreset[] = [];
  for (const p of raw) {
    if (!p || typeof p !== 'object') continue;
    const name = cleanPresetName((p as { name?: unknown }).name);
    if (!name || out.some(o => sameName(o.name, name))) continue;
    out.push({ name, disabled: cleanNames((p as { disabled?: unknown }).disabled) });
    if (out.length >= MAX_SOURCE_PRESETS) break;
  }
  return out;
}

export type PresetResult = { ok: true; presets: SourcePreset[] } | { ok: false; error: string };

/** Save `disabled` under `name`: a preset of the same name (any case) is replaced in place; otherwise it is added. */
export function savePreset(list: readonly SourcePreset[], name: string, disabled: readonly string[]): PresetResult {
  const clean = cleanPresetName(name);
  if (!clean) return { ok: false, error: 'Give the preset a name.' };
  const entry: SourcePreset = { name: clean, disabled: cleanNames([...disabled]) };
  const at = list.findIndex(p => sameName(p.name, clean));
  if (at >= 0) return { ok: true, presets: list.map((p, i) => (i === at ? entry : p)) };
  if (list.length >= MAX_SOURCE_PRESETS) return { ok: false, error: `You have ${MAX_SOURCE_PRESETS} presets, the most there can be. Delete one first.` };
  return { ok: true, presets: [...list, entry] };
}

export function renamePreset(list: readonly SourcePreset[], from: string, to: string): PresetResult {
  const clean = cleanPresetName(to);
  if (!clean) return { ok: false, error: 'Give the preset a name.' };
  const at = list.findIndex(p => p.name === from);
  if (at < 0) return { ok: false, error: 'That preset is gone.' };
  if (list.some((p, i) => i !== at && sameName(p.name, clean))) return { ok: false, error: 'Another preset has that name.' };
  return { ok: true, presets: list.map((p, i) => (i === at ? { ...p, name: clean } : p)) };
}

export function deletePreset(list: readonly SourcePreset[], name: string): SourcePreset[] {
  return list.filter(p => p.name !== name);
}

/** One switchable row of the person's Sources list (a book, or a homebrew pack). */
export interface SourceRow { name: string; isHomebrew?: boolean }

export interface SourceChangePlan {
  /** The Sources choices after the change. */
  next: string[];
  /** Sources that turn on, and that turn off. */
  turnOn: string[];
  turnOff: string[];
  /** Names the preset or campaign lists that are no longer sources: skipped. */
  missing: string[];
}

export interface PlanOptions {
  /** Shorthand rows that follow their book (utils/sourceAliases.ts): neither switched nor counted missing. */
  followers?: ReadonlySet<string>;
  /** Rows whose current choice is kept whatever the target says. */
  keep?: ReadonlySet<string>;
  /** The names the preset or campaign itself lists (for the missing count). Default: `targetOff`. */
  named?: readonly string[];
}

/**
 * The change from `current` (names switched off now) to a target (names to have off), over the rows the person can
 * switch. A row turns off when the target lists it and on when it does not; a name in `current` that is not a row
 * (an older name, a shorthand row) is left as it is.
 */
export function planSourceChange(
  current: readonly string[],
  targetOff: readonly string[],
  rows: readonly SourceRow[],
  opts: PlanOptions = {},
): SourceChangePlan {
  const rowNames = new Set(rows.map(r => r.name));
  const target = new Set(targetOff);
  const now = new Set(current);
  const turnOn: string[] = [];
  const turnOff: string[] = [];
  for (const r of rows) {
    if (opts.keep?.has(r.name)) continue;
    const wantOff = target.has(r.name);
    if (wantOff && !now.has(r.name)) turnOff.push(r.name);
    else if (!wantOff && now.has(r.name)) turnOn.push(r.name);
  }
  const on = new Set(turnOn);
  const next = [...current.filter(n => !on.has(n)), ...turnOff];
  const missing = [...new Set(opts.named ?? targetOff)].filter(n => !rowNames.has(n) && !opts.followers?.has(n));
  return { next, turnOn, turnOff, missing };
}

/** The plan that makes `current` match what a campaign allows (its own check decides; homebrew rows keep their choice). */
export function planCampaignMatch(
  current: readonly string[],
  rules: CampaignSourceRules,
  rows: readonly SourceRow[],
  followers?: ReadonlySet<string>,
): SourceChangePlan {
  const off = rows.filter(r => !r.isHomebrew && campaignVerdict(rules, { sourceBook: r.name }) === 'book-off').map(r => r.name);
  const keep = new Set(rows.filter(r => r.isHomebrew).map(r => r.name));
  return planSourceChange(current, off, rows, { followers, keep, named: rules.excludedBooks });
}

/** The plan that applies a preset. */
export function planPreset(
  current: readonly string[],
  preset: SourcePreset,
  rows: readonly SourceRow[],
  followers?: ReadonlySet<string>,
): SourceChangePlan {
  return planSourceChange(current, preset.disabled, rows, { followers });
}

/** What a campaign switches off, as a list to save as a preset (only names that are sources now; homebrew as it is). */
export function campaignAsDisabled(current: readonly string[], rules: CampaignSourceRules, rows: readonly SourceRow[], followers?: ReadonlySet<string>): string[] {
  return planCampaignMatch(current, rules, rows, followers).next;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "3 sources turn on and 5 turn off." / "Your sources already match." — plus the skipped names, counted. */
export function describeSourceChange(plan: Pick<SourceChangePlan, 'turnOn' | 'turnOff' | 'missing'>, tense: 'will' | 'did' = 'will'): string {
  const on = plan.turnOn.length;
  const off = plan.turnOff.length;
  const verb = (n: number, way: 'on' | 'off') => (tense === 'did' ? `turned ${way}` : n === 1 ? `turns ${way}` : `turn ${way}`);
  let text: string;
  if (!on && !off) text = tense === 'will' ? 'Your sources already match.' : 'Nothing changed: your sources already matched.';
  else if (on && off) text = `${plural(on, 'source', 'sources')} ${verb(on, 'on')} and ${off} ${verb(off, 'off')}.`;
  else if (on) text = `${plural(on, 'source', 'sources')} ${verb(on, 'on')}.`;
  else text = `${plural(off, 'source', 'sources')} ${verb(off, 'off')}.`;
  const miss = plan.missing.length;
  if (miss) text += ` ${plural(miss, 'source it names is', 'sources it names are')} no longer in the list and ${miss === 1 ? 'is' : 'are'} skipped.`;
  return text;
}
