/**
 * 0.8.353 (B-RULES4 item 4; 2rUtimNyqVmzBRgUIc8G — Templar's Mastery): "Whenever you use <a kind of> power,
 * you have combat advantage against the power's targets." (Level 10 Sun Domain Feature, prod ID_FMP_CLASS_FEATURE_2985.)
 *
 * The power's attacks are made only against the power's targets, so the sentence is a STANDING benefit on the attacks of
 * the powers the head names — a `combatAdvantage` modifier (O-ITEMS, modifiers.ts) whose predicate is the head's filter.
 * The same shape the S1 "when you make an attack roll …, roll twice" reader uses for `rollTwice`. Only a filter made of
 * keywords, usage, attack kind and power names converts; anything else in the head stays a trigger (and the sentence is
 * noted as before).
 */
import type { Modifier, Predicate, TriggerDef } from './types.js';

const CA_VS_TARGETS = /^(?:then\s+)?you\s+(?:have|gain)\s+combat advantage\s+against\s+(?:the power's targets|each target of the power|the targets of the power|its targets)\s*\.?$/i;

type Filter = NonNullable<TriggerDef['filter']>;
const CONVERTIBLE = new Set(['keyword', 'keywordAll', 'usage', 'attackKind', 'powerName']);

/** The predicate a usedPower filter means on an attack, or null when the filter names something else. */
export function predicateFromUseFilter(filter: Filter | undefined): Predicate | null {
  const f = filter ?? {};
  if (Object.keys(f).some(k => !CONVERTIBLE.has(k))) return null;
  const all: Predicate[] = [];
  if (f.keyword?.length) all.push({ kind: 'keyword', any: [...f.keyword] });
  for (const k of f.keywordAll ?? []) all.push({ kind: 'keyword', any: [k] });
  if (f.usage?.length) all.push({ kind: 'usage', any: [...f.usage] });
  if (f.attackKind?.length) all.push({ kind: 'attackType', any: [...f.attackKind] });
  if (f.powerName?.length) all.push({ kind: 'power.name', any: [...f.powerName] });
  if (!all.length) return { kind: 'always' };
  return all.length === 1 ? all[0] : { kind: 'and', all };
}

/** "Whenever you use X power, you have combat advantage against the power's targets" → the standing modifier; null
 *  for any other body or head. */
export function usedPowerCombatAdvantage(
  parsed: Pick<TriggerDef, 'when' | 'who' | 'filter'> | null | undefined,
  body: string,
  source: string,
): Modifier | null {
  if (!parsed || parsed.when !== 'usedPower' || parsed.who !== 'self') return null;
  if (!CA_VS_TARGETS.test(body.replace(/\s+/g, ' ').trim())) return null;
  const predicate = predicateFromUseFilter(parsed.filter);
  if (!predicate) return null;
  return { source, applies: 'combatAdvantage', type: 'untyped', value: 1, predicate } as Modifier;
}
