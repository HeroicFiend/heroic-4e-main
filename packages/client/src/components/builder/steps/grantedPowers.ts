/**
 * The Powers step's granted-power coverage read (hybrids): which usage buckets each granted power
 * of a hybrid's two classes fills, so the slot routing can subtract them.
 *
 * Pulled out of PowersStep.vue so the rule can be tested on its own after sg9oZb3twOkvEFXxqbmQ:
 * every Hybrid Ranger saw "Could not load granted powers" on every retry, because a
 * granted power printed without a Class line (Hunter's Quarry, a class-feature power) was treated as
 * an unknown when its loaded source carried no `specifics` — bundle rows carry rules, not specifics.
 *
 * CoUM7T0o6oIeuEwXKWn0: a Hybrid Warlord|Shaman with the Ghost of the Past theme was blocked
 * the same way on every tab. The theme's power (Guidance of the Past, ID_TIV_POWER_DRAGON_430-1-1-1)
 * prints `Class: ID_TIV_THEME_DRAGON_MAGAZINE_430-1`, an id no compendium entry carries (the theme is
 * ID_DRAG430_THEME_1), so the name map could not name it and the read threw. Every such throw is fixed by
 * the data, so a retry can never clear it; the read now fails only when the response is partial.
 */

export interface GrantedPowerEntry { internalId?: string; fields?: Record<string, string> }
export interface GrantedPowerSource { internalId: string; specifics?: Record<string, string> | null }
export interface GrantedPowerMeta { category: string; className: string }

/**
 * The granted ids the coverage read asks entry-details about: powers only, and only ids that endpoint can
 * serve (it reads internal ids shaped `ID_…`). `CLASS_FEATURE_ASSIGNMENT_ID_FMP_POWER_14099` (the Animal
 * Master theme's starting attack) has no such row, so asking for it would read as a partial response on
 * every retry.
 */
export function grantedCoverageIds(grantedIds: Iterable<string>): string[] {
  return [...grantedIds].filter(id => /_POWER_/.test(id) && !id.includes('POWER_SOURCE')
    && /^ID_[A-Z0-9_]/.test(id) && !id.startsWith('ID_INTERNAL_') && !id.startsWith('ID_KDM_')).sort();
}

/** The usage bucket a granted power fills, read off its printed fields.
 *
 *  PHB3 p.135 pairs "at-will attack, encounter attack, daily attack, or utility" powers. 0.8.330 (
 *  0Ru6bJMHrWT2V6kXvZvi): a class-feature power that makes no attack — the Hybrid Bard's Majestic Word ("Bard
 *  Feature", Encounter (Special), a heal) — was read as a Bard ENCOUNTER power, so it covered the Bard half and
 *  Berith's level-3 encounter slot let a second Barbarian power through. An attack bucket now needs an attack
 *  power: Power Type "Attack", or a feature card that prints an attack roll (Spirit's Wrath). Granted attack
 *  powers (an Executioner's or a Vampire's at-wills) count as before. */
export function grantedCategory(fields: Record<string, string>): string {
  const type = fields['Power Type']?.trim().toLowerCase() ?? '';
  if (type === 'utility') return 'Utility';
  const attacks = type === 'attack' || !!(fields['Attack'] || fields['Primary Attack']);
  if (!attacks) return '';
  const usage = fields['Power Usage']?.toLowerCase() ?? '';
  return usage.startsWith('at-will') ? 'At-Will'
    : usage.startsWith('encounter') ? 'Encounter'
      : usage.startsWith('daily') ? 'Daily' : '';
}

/**
 * Read the coverage rows out of an entry-details response. Throws only when the response is partial (a
 * requested id missing, a row without fields) or the name map was never loaded; the caller shows the
 * retry banner on a throw, so a throw must be something a retry can clear.
 *
 * Shapes the data legitimately holds are read, not thrown:
 * - a row with NO Class line (a class-feature power, a racial one) takes its loaded source's Class when
 *   the source names one, else it is classless and fills neither hybrid half;
 * - a Class id the compendium-wide name map lacks names no entry at all (a dangling id, like the Dragon 430
 *   theme powers' `ID_TIV_THEME_DRAGON_MAGAZINE_430-1`), so it cannot be either half — both halves are
 *   classes the map names;
 * - a row with no readable Power Usage (Exemplar of Avandra's `…_CLASS_FEATURE` rows) is in no usage
 *   category, so it fills none.
 */
export function readGrantedPowerMeta(
  ids: readonly string[],
  entries: readonly GrantedPowerEntry[],
  sources: readonly GrantedPowerSource[],
  nameMap: Record<string, string>,
): GrantedPowerMeta[] {
  if (ids.some(id => !entries.some(e => e.internalId === id))) throw new Error('Incomplete granted powers');
  let nameMapLoaded: boolean | undefined;
  const out: GrantedPowerMeta[] = [];
  for (const e of entries) {
    if (!e.fields) throw new Error('Missing granted power fields');
    const f = e.fields;
    const source = sources.find(entry => entry.internalId === e.internalId);
    const classField = f['Class']?.trim() || source?.specifics?.['Class']?.trim() || '';
    if (!classField) continue;
    const resolved = nameMap[classField] ?? (classField.startsWith('ID_') ? '' : classField);
    if (!resolved) {
      nameMapLoaded ??= Object.keys(nameMap).length > 0;
      if (!nameMapLoaded) throw new Error('Unresolved granted power class');
      continue;
    }
    const category = grantedCategory(f);
    if (!category) continue;
    out.push({ category, className: resolved.toLowerCase() });
  }
  return out;
}

/** POST the ids to entry-details and read the coverage rows (readGrantedPowerMeta). Throws on a failed request or
 *  a partial response — the caller's retry can clear either. 0.8.331: shared by the Powers step and the Retrain
 *  wizard, which both need the granted powers for the PHB3 p.135 pairing rule. */
export async function fetchGrantedPowerMeta(
  url: string,
  ids: readonly string[],
  sources: readonly GrantedPowerSource[],
  nameMap: Record<string, string>,
): Promise<GrantedPowerMeta[]> {
  if (!ids.length) return [];
  const res = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  if (!res.ok) throw new Error('Could not load granted powers');
  const data = await res.json();
  return readGrantedPowerMeta(ids, (data.entries ?? []) as GrantedPowerEntry[], sources, nameMap);
}
