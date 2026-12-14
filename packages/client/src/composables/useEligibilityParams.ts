/**
 * Builds the character-context query params the server needs to check
 * paragon-path / epic-destiny prerequisites (power source, abilities,
 * class features, deity, etc.). Without these, prereqs like "any arcane
 * class" go unchecked and race/class-locked options leak into the list.
 *
 * Mirrors the richer context the feats step already sends.
 */
import type { useBuilderV3Store } from '../stores/builder-v3.js';
import { countsAsDisplayName } from '../utils/countsAs.js';

const POWER_SOURCES = ['Arcane', 'Divine', 'Martial', 'Primal', 'Psionic', 'Shadow'];
const ROLES = ['Defender', 'Striker', 'Leader', 'Controller'];

type Store = ReturnType<typeof useBuilderV3Store>;

/**
 * The character's proficiencies split the way the server's prerequisite checker reads them: armor AND SHIELD
 * proficiencies in `armor` ("proficiency with light shields" is checked against that list), weapon ones in `weapon`,
 * implement ones in `implement`. 0.8.349 (gPTwE3LqaW1sVqM0PUaw): the armor filter kept names holding
 * "armor", so "Shield Proficiency (Light)" — from the Shield Proficiency: Light feat or from a class — never reached
 * the check, and Shield Proficiency: Heavy ("Str 15, proficiency with light shields") was refused; it landed in the
 * weapon list instead. Every proficiency the character holds counts: class grants, feat grants, homebrew grants and
 * the ones added by hand (store.proficiencies is all four).
 */
export function splitProficiencies(profs: readonly string[]): { armor: string[]; weapon: string[]; implement: string[] } {
  const armor: string[] = [];
  const weapon: string[] = [];
  const implement: string[] = [];
  for (const p of profs) {
    const l = p.toLowerCase();
    if (l.includes('armor') || l.includes('armour') || /\b(?:shield|sheild) proficiency\b/.test(l)) armor.push(p);
    else if (l.includes('implement')) implement.push(p);
    else if (l.includes('weapon') || l.includes('proficiency')) weapon.push(p);
  }
  return { armor, weapon, implement };
}

/** Essentials counts-as classes (a Protector counts as a Druid) plus the
 *  classes multiclass feats grant — every ID_INTERNAL_COUNTSASCLASS_ grant.
 *  0.8.347: a homebrew class's "Counts As" mints the same grant; its name is not in the official map and is read
 *  from the id (utils/countsAs). */
function countsAsClassNames(store: Store): string[] {
  return [...store.grantedIds]
    .filter(id => id.startsWith('ID_INTERNAL_COUNTSASCLASS_'))
    .map(id => countsAsDisplayName(id, store.nameMap))
    .filter((n): n is string => !!n);
}

/** 0.8.362 (zkYg1hhH): the usages the build's multiclass power-swap feats swap (lowercase, sorted) —
 *  "encounter" for Novice Power, "utility" for Acolyte Power, "daily" for Adept Power — read off the feats' own
 *  `replace … multiclass="Encounter"` rows (store.multiclassSwapUsages). */
export function multiclassSwapUsageList(store: { multiclassSwapUsages?: Iterable<string> | null }): string[] {
  return [...new Set([...(store.multiclassSwapUsages ?? [])].map(u => String(u).trim().toLowerCase()).filter(Boolean))].sort();
}

/** Every ID_INTERNAL_COUNTSASRACE_ grant as a race name (Revenant past life, Mul heritage, a homebrew race's Counts As). */
export function countsAsRaceNames(store: Store): string[] {
  return [...(store.grantedIds ?? [])]
    .filter((id: string) => id.startsWith('ID_INTERNAL_COUNTSASRACE_'))
    .map((id: string) => countsAsDisplayName(id, store.nameMap))
    .filter((n): n is string => !!n);
}

/** TRUE multiclass targets: CountsAsClass grants inside SELECTED FEAT
 *  bundles only (see the comment in buildCharacterCtxParams). `excludeFeatId` leaves one feat's bundle out — the
 *  retrain dialog asks with the feat being replaced gone. */
export function multiclassTargetNames(store: Store, excludeFeatId?: string): string[] {
  const mcTargets: string[] = [];
  for (const fb of store.featBundles) {
    if (excludeFeatId && fb.internalId === excludeFeatId) continue;
    for (const node of fb.rules ?? []) {
      if (node.tag === 'grant' && node.attrs?.type === 'CountsAsClass') {
        const nm = store.nameMap[node.attrs.name] ?? null;
        if (nm && !mcTargets.includes(nm)) mcTargets.push(nm);
      }
    }
  }
  return mcTargets;
}

/** 0.8.365: the class this character paragon multiclasses as — its paragon path makes picks from the multiclass class
 *  ("$$MULTICLASS,..." power slots, the data's own mark of Paragon Multiclassing) — or '' when it does not. Feats and
 *  destinies that print "paragon multiclassing as a <class>" / "in a <source> class" are judged against it. */
export function paragonMulticlassAs(store: { powerSlots?: readonly unknown[] | null; paragonMulticlassClassName?: string | null }): string {
  const pmc = (store.powerSlots ?? []).some(s => !!(s && (s as { multiclassPick?: unknown }).multiclassPick));
  return pmc ? (store.paragonMulticlassClassName ?? '') : '';
}

export function buildEligibilityParams(store: Store, params: URLSearchParams): void {
  const grantedNames = [...store.grantedNames];

  // All granted sources (hybrids have two), as the feats ctx sends them.
  const powerSources = POWER_SOURCES.filter(n => grantedNames.includes(n));
  if (powerSources.length > 0) params.set('classPowerSource', powerSources.join(','));

  // Multiclass + counts-as classes: a class-specific multiclass feat makes
  // you a member of that class for paragon path prerequisites (Pact
  // Initiate → Entrancing Mystic "Warlock"; the server also folds that
  // class's power source in for "any arcane class" — 
  // ACel0FZi). This lighter ctx never carried them, so every such path
  // read as class-locked.
  const mcTargets = multiclassTargetNames(store);
  if (mcTargets.length > 0) params.set('multiclassTargets', mcTargets.join(','));
  // 0.8.362 (zkYg1hhH): the usages the build's power-swap feats swap — Paragon Multiclassing asks for "Any
  // multiclass encounter feat, Any multiclass daily feat, Any multiclass utility feat" (Novice / Adept / Acolyte Power).
  // Always sent (empty = none), so the server judges the clause instead of leaving it unchecked.
  params.set('multiclassSwapUsages', multiclassSwapUsageList(store).join(','));
  params.set('paragonMulticlass', paragonMulticlassAs(store));
  const countsAs = countsAsClassNames(store);
  if (countsAs.length > 0) params.set('countsAsClasses', countsAs.join(','));
  if (store.hybridClassNames?.length) params.set('hybridClassNames', store.hybridClassNames.join(','));
  // 0.8.353 (B-RULES4): the class id and the hybrid halves' ids — five paragon paths (Master Skald, Legendary Witch…)
  // and one theme print their class as a raw id, which read as unchecked for everyone.
  if (store.classInternalId) params.set('classId', store.classInternalId);
  const hybridIds = Object.entries(store.resolvedChoices ?? {})
    .filter(([k, v]) => k.startsWith('Hybrid Class:') && typeof v === 'string' && v.startsWith('ID_'))
    .map(([, v]) => v as string);
  if (hybridIds.length > 0) params.set('hybridClassIds', hybridIds.join(','));

  // 0.8.345: every role granted (a hybrid has two), comma-joined — the server meets a "leader role" clause on any.
  const roles = ROLES.filter(n => grantedNames.includes(n));
  if (roles.length > 0) params.set('classRole', roles.join(','));

  // 0.8.342 (PAvgJySC4y6gJGlCremY): the race and feat facts the Feats step already sends. Without them a
  // Revenant's chosen race in life never met a "Requires <race>" path, and a Vampiric Heritage feat never met
  // Bloodknight's or Deadstalker's "Vampiric Heritage feat" — the feats opened, the paths did not.
  const countsAsRaces = countsAsRaceNames(store);
  if (countsAsRaces.length > 0) params.set('countsAsRaces', countsAsRaces.join(','));
  if (store.selectedFeatList.length > 0) {
    params.set('selectedFeatNames', store.selectedFeatList.map(f => f.name).join(','));
  }
  const grantedFeatNames = [
    ...[...store.grantedIds].filter(id => id.startsWith('ID_FMP_FEAT_')).map(id => store.nameMap[id]).filter(Boolean),
    ...(store.context?.grantedFeatNames ?? []),
  ];
  if (grantedFeatNames.length > 0) params.set('grantedFeatNames', grantedFeatNames.join(','));

  const abilities = store.totalAbilities;
  if (abilities) params.set('abilities', JSON.stringify(abilities));

  // 0.8.363 (H7cvmyZ4): every trained skill (stores/builder-v3 trainedSkillSet), not only the Skills step's picks — a
  // class's own training and a feat's chosen one (Binding Initiate's Religion) meet "Trained in <skill>" too.
  const trainedForPrereqs = [...new Set([...store.trainedSkillNames, ...(store.trainedSkillSet as Set<string>)])];
  if (trainedForPrereqs.length > 0) {
    params.set('trainedSkills', trainedForPrereqs.join(','));
  }

  // Class features (Channel Divinity, power-source features, etc.) — cap to
  // keep the URL under the CDN's ~8KB limit; high-level builds have many.
  // Special conditions from the Customize panel (Spellscarred, Harper…)
  // ride along as feature names, same as the feats ctx builder below —
  // without them the paragon/epic prereq checks never saw the Spellscarred
  // toggle (a user's spellscar thread).
  const conditionNames = store.bonusEntries
    .filter(e => e.id.startsWith('condition:'))
    .map(e => e.name);
  const classFeatures = [...grantedNames.filter(n => n && n.length > 2), ...conditionNames];
  if (classFeatures.length > 0) {
    params.set('classFeatureNames', classFeatures.slice(0, 200).join(','));
  }

  // 0.8.351 (B-RULES2): primary + "also worships", as the feats context sends — a path's worship clause is judged now.
  const pathDeities = [store.deityDisplayName, ...(store.additionalDeityNames ?? [])].filter((n): n is string => !!n);
  if (pathDeities.length) params.set('deityName', pathDeities.join(','));

  const { armor: armorProfs } = splitProficiencies(store.proficiencies || []);
  if (armorProfs.length > 0) params.set('armorProficiencies', armorProfs.join(','));
}

/**
 * The FULL character context for /api/builder/feats prerequisite checking —
 * extracted from FeatsStep so the compendium's character lens evaluates
 * eligibility with EXACTLY the machinery the builder uses (the builder is
 * the tested ground truth; do not fork it). List-shaping params (level,
 * tier, slotLevel, search, paging, source exclusions, homebrew) stay with
 * the callers; everything here describes the CHARACTER.
 *
 * `buildEligibilityParams` above is the deliberately-lighter subset the
 * paragon/epic steps send over GET; this one is the feats superset and
 * callers should POST when the query string would exceed ~7KB.
 *
 * The non-obvious lines below carry builder bug history — keep the comments
 * with the code if this moves again.
 */
export function buildCharacterCtxParams(store: Store): Record<string, string> {
  const out: Record<string, string> = {};
  const set = (k: string, v: string) => { if (v) out[k] = v; };

  // ctxClassName, NOT className: the powers picker merges this ctx into a
  // query that already carries className as the LIST filter (parent class
  // for Essentials subclasses — a Hexblade queries Warlock's list). Using
  // the same key let the ctx overwrite the filter with the subclass name,
  // which matches zero rows: every Essentials subclass got a blank picker
  // (trackers YKg2U5I4 + TxvVTevV). The ctx must still carry the TRUE class
  // name — "!Sentinel"-style negations block by it — so it rides its own key.
  set('ctxClassName', store.className ?? '');
  // Class ids for the data's negated-id exclusions ("!ID_FMP_CLASS_3" on
  // every fighter multiclass feat = not-for-fighters). The
  // base class id and hybrid half ids — counts-as ids deliberately NOT
  // sent here (an MC feat's counts-as must not block the rest of that
  // class's MC chain, per the multiclass rules).
  set('classId', store.classInternalId ?? '');
  const hybridIds = Object.entries(store.resolvedChoices)
    .filter(([k, v]) => k.startsWith('Hybrid Class:') && typeof v === 'string' && v.startsWith('ID_'))
    .map(([, v]) => v as string);
  if (hybridIds.length > 0) set('hybridClassIds', hybridIds.join(','));
  // Hybrid builds: className is just 'Hybrid' — without the component class
  // names every 'Requires <class>' prereq hard-fails and whole families of
  // feats (all Shaman feats, all Warlord feats, …) show as invalid.
  if (store.hybridClassNames) set('hybridClassNames', store.hybridClassNames.join(','));
  set('raceName', store.raceName ?? '');
  // CountsAsRace grants (Revenant past life, Mul heritage picks) — the
  // engine grants ID_INTERNAL_COUNTSASRACE_<RACE>; send the resolved names
  // so "Requires <race>" feats open up (tracker ghE3kByV).
  const countsAsRaces = countsAsRaceNames(store);
  if (countsAsRaces.length > 0) set('countsAsRaces', countsAsRaces.join(','));
  if (store.selectedFeatList.length > 0) {
    set('selectedFeatNames', store.selectedFeatList.map(f => f.name).join(','));
  }
  // Granted feat names — exclude feats already granted by class features,
  // race, etc. Two sources: id-based grants (ID_FMP_FEAT_*) and defaulted
  // feature-bound feat selects tracked by name (Ritual Casting → "Ritual
  // Caster"); the latter also unlocks "X feat" prereqs server-side.
  const grantedFeatNames = [
    ...[...store.grantedIds]
      .filter(id => id.startsWith('ID_FMP_FEAT_'))
      .map(id => store.nameMap[id])
      .filter(Boolean),
    ...(store.context?.grantedFeatNames ?? []),
  ];
  if (grantedFeatNames.length > 0) {
    set('grantedFeatNames', grantedFeatNames.join(','));
  }
  // Abilities for stat prereqs
  const abilities = store.totalAbilities;
  if (abilities) set('abilities', JSON.stringify(abilities));
  // Trained skills for skill prereqs — INCLUDING auto-trained grants
  // (Elementalist auto-trains Arcana; "training in Arcana" prereqs failed
  // because only user-chosen skills were sent).
  const autoTrained = [...store.grantedIds]
    .filter(id => id.startsWith('ID_INTERNAL_SKILL_TRAINING_'))
    .map(id => store.nameMap[id])
    .filter((n): n is string => !!n);
  // Essentials counts-as: a Protector IS a Druid for "Requires Druid"
  // prereqs (tracker eHcNkPx — Beastwalker Circle).
  const countsAs = countsAsClassNames(store);
  if (countsAs.length > 0) set('countsAsClasses', countsAs.join(','));
  // TRUE multiclass targets: CountsAsClass grants originating from SELECTED
  // FEATS (Arcane Prodigy → Sorcerer, Vampirism → Vampire). Never derived
  // from countsAsClasses — Essentials subclasses grant the same ids from
  // class features without multiclassing, and using them here would trip
  // the one-multiclass conflict rule for every Essentials character.
  // The client never sent this before, so the server coerced it to [] and
  // every multiclass-chain feat was hard-ineligible for everyone
  // (after v0.6.141).
  const mcTargets = multiclassTargetNames(store);
  if (mcTargets.length > 0) set('multiclassTargets', mcTargets.join(','));
  // 0.8.365: "paragon multiclassing as a <class>" (Sorcerous Power and ten more) — always sent, '' = none.
  out.paragonMulticlass = paragonMulticlassAs(store);
  const allTrained = [...new Set([...store.trainedSkillNames, ...autoTrained, ...(store.trainedSkillSet as Set<string>)])];
  if (allTrained.length > 0) {
    set('trainedSkills', allTrained.join(','));
  }
  // Class features for Channel Divinity, power source, etc.
  // 0.8.351 (B-RULES3, 2rUtimNyqVmzBRgUIc8G): a feature a taken feat drops ("You lose Healer's Lore" —
  // Templar's Domain; Born of Shadow's Fey Origin) is gone from grantedNames now, and it is NOT sent: a cleric who
  // gave up Healer's Lore does not qualify for what needs it, and an elf born of shadow is no longer fey. The taken
  // feat itself greys in the list with its own note (FeatsStep, rules/elementDrops.takenFeatDropNote) and stays taken.
  const classFeatures = [...new Set([...store.grantedNames])].filter(n => n && n.length > 2);
  // Add special conditions (Spellscarred, Harper, etc.) as feature names
  const conditions = store.bonusEntries
    .filter(e => e.id.startsWith('condition:'))
    .map(e => e.name);
  const allFeatures = [...classFeatures, ...conditions];
  // Cap at 200 (was 60) — high-tier multiclass builds easily exceed 60
  // granted names and silently lost prereq matches (e.g., Swordmage at L11+
  // with two paragon paths). 200 keeps the URL under ~10KB headroom for the
  // remaining query string. If we hit URLs too long, switch to POST (the
  // server already supports it).
  const NAME_CAP = 200;
  if (allFeatures.length > 0) {
    set('classFeatureNames', allFeatures.slice(0, NAME_CAP).join(','));
    // Also send as grantedPowerNames so feats whose prereq is
    // "<name> power" (e.g., Grasping Ensnarement requires "aegis of
    // ensnarement power") can satisfy via class-feature-granted powers
    // like Aegis of Ensnarement. These live in grantedNames, not
    // selectedPowerMap, so the existing selectedPowerNames param misses
    // them. Server concats granted+selected+racial power lists; sending
    // class-feature names here is a safe superset.
    set('grantedPowerNames', allFeatures.slice(0, NAME_CAP).join(','));
  }
  // Proficiencies for weapon/armor feat prereqs
  const { armor: armorProfsFull, weapon: weaponProfs } = splitProficiencies(store.proficiencies || []);
  if (armorProfsFull.length > 0) set('armorProficiencies', armorProfsFull.join(','));
  if (weaponProfs.length > 0) set('weaponProficiencies', weaponProfs.join(','));
  // Deity for worship prereqs — use display name, not internal ID.
  // Send PRIMARY + any "also worships" deities comma-joined. Server splits
  // and matches "Worshipper of X" feat prereqs against each name (Bug 3).
  const allDeityNames = [store.deityDisplayName, ...store.additionalDeityNames].filter((n): n is string => !!n);
  if (allDeityNames.length > 0) set('deityName', allDeityNames.join(','));
  // Alignment
  set('alignment', store.alignment ?? '');
  // Power source and role (derived from granted entries)
  const grantedNames = [...store.grantedNames];
  // Hybrids have TWO power sources — send all granted ones (server splits
  // comma-separated) so 'any primal class' style prereqs pass.
  const grantedSources = POWER_SOURCES.filter(n => grantedNames.includes(n));
  // 0.8.345 (PgKT7q2vypFXucd6Ufid): every role granted — a hybrid's second class counts as much as its first.
  const classRoles = ROLES.filter(n => grantedNames.includes(n));
  if (grantedSources.length > 0) set('classPowerSource', grantedSources.join(','));
  if (classRoles.length > 0) set('classRole', classRoles.join(','));
  // Background for background prereqs
  set('backgroundName', store.backgroundName ?? '');
  set('themeName', store.themeName ?? '');
  // Racial traits for origin/trait prereqs (fey origin, telepathy, etc.)
  const racialTraits = grantedNames.filter(n =>
    n.toLowerCase().includes('origin') || n.toLowerCase().includes('heritage') ||
    n.toLowerCase().includes('telepathy') || n.toLowerCase().includes('resistance')
  );
  if (racialTraits.length > 0) set('racialTraitNames', racialTraits.join(','));
  // Selected power names for power prereqs
  const powerNames = Object.values(store.selectedPowerMap).map(p => p.name);
  if (powerNames.length > 0) set('selectedPowerNames', powerNames.join(','));
  // …and their internal ids — the data writes some power prereqs as id
  // lists ("ID_FMP_POWER_917 or …" = Archery Mastery's ranger at-wills).
  const powerIds = Object.values(store.selectedPowerMap).map(p => p.internalId).filter(Boolean);
  if (powerIds.length > 0) set('selectedPowerIds', powerIds.join(','));
  // Implement proficiencies
  const implProfs = (store.proficiencies || []).filter(p => p.toLowerCase().includes('implement'));
  if (implProfs.length > 0) set('implementProficiencies', implProfs.join(','));

  return out;
}
