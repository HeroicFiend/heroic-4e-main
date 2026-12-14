/** Selected companion source transport. This is not an action/death/aura engine. */
export type CompanionAbility = 'Str' | 'Con' | 'Dex' | 'Int' | 'Wis' | 'Cha';
interface CompanionSelection {
  selectionKey: string;
  companionId: string;
  providerFeatureId: string;
  /** Increases attributable to this creature, never the combined Companion.* pool. */
  abilityIncreases?: Partial<Record<CompanionAbility, number>>;
}
export type SelectedCompanionProvider = CompanionSelection & (
  | { family: 'ranger-beast'; hpDependency?: never }
  | { family: 'sentinel-animal'; hpDependency?: { sourceId: string; stat: 'Pet Hit Points'; value: number } }
);
export interface CompanionSourceFields {
  internalId: string;
  name: string;
  fields: Readonly<Record<string, string>>;
}
export interface ResolvedCompanionProvider {
  selectionKey: string;
  companionId: string;
  providerFeatureId: string;
  family: SelectedCompanionProvider['family'];
  name: string;
  level: number;
  maxHp: number;
  abilities: Record<CompanionAbility, number>;
}
export type CompanionProviderResult =
  | { status: 'resolved'; value: ResolvedCompanionProvider }
  | { status: 'unresolved'; reasons: string[] };

/** The levels at which a beast companion earns two discretionary +1s
 *  (Martial Power p.39; the same ladder the builder offers as
 *  "Companion Ability Increase (Level N)" selections). */
export const COMPANION_ABILITY_INCREASE_LEVELS = [4, 8, 14, 18, 24, 28] as const;

/** How many of those increase levels this character has passed. */
export function companionAbilityIncreaseLevels(level: number): number[] {
  return COMPANION_ABILITY_INCREASE_LEVELS.filter(l => l <= level);
}

const ABILITY_WORDS: Record<string, CompanionAbility> = {
  str: 'Str', strength: 'Str', con: 'Con', constitution: 'Con', dex: 'Dex', dexterity: 'Dex',
  int: 'Int', intelligence: 'Int', wis: 'Wis', wisdom: 'Wis', cha: 'Cha', charisma: 'Cha',
};

/**
 * The discretionary increases THIS provider actually earned, read from the
 * build's own `Companion Ability Increase (Level N):<sourceId>:<i>` choices.
 *
 * The save-time stamp deliberately omits `abilityIncreases` (it cannot
 * attribute a pooled gain to one creature), which left every beast companion
 * above level 3 unattributed — and therefore unseated. The choices are in the
 * payload, keyed by the provider's own source id, so attribute them here
 * rather than guessing or dropping the creature.
 */
export function companionAbilityIncreasesFrom(
  resolvedChoices: Readonly<Record<string, unknown>> | undefined,
  provider: Pick<SelectedCompanionProvider, 'selectionKey' | 'providerFeatureId'>,
  level: number,
): { increases: Partial<Record<CompanionAbility, number>>; attributed: number[]; missing: number[] } {
  const earned = companionAbilityIncreaseLevels(level);
  const increases: Partial<Record<CompanionAbility, number>> = {};
  const attributed: number[] = [];
  // The choice keys name the SELECTION's source (the class feature that grants
  // the companion), which is not always the provider feature a hybrid resolves
  // to — accept either.
  const owners = new Set([provider.providerFeatureId, provider.selectionKey.split(':')[1] ?? ''].filter(Boolean));
  for (const earnedLevel of earned) {
    const prefix = `Companion Ability Increase (Level ${earnedLevel}):`;
    let picked = 0;
    for (const [key, value] of Object.entries(resolvedChoices ?? {})) {
      if (!key.startsWith(prefix)) continue;
      const owner = key.slice(prefix.length).split(':')[0] ?? '';
      if (owners.size && !owners.has(owner)) continue;
      const ability = ABILITY_WORDS[String(value ?? '').trim().toLowerCase()];
      if (!ability) continue;
      increases[ability] = (increases[ability] ?? 0) + 1;
      picked += 1;
    }
    if (picked > 0) attributed.push(earnedLevel);
  }
  return { increases, attributed, missing: earned.filter(l => !attributed.includes(l)) };
}

const ABILITIES = { Str: 'Strength', Con: 'Constitution', Dex: 'Dexterity', Int: 'Intelligence', Wis: 'Wisdom', Cha: 'Charisma' } as const;

/** The engine's own size words; the compendium prints them capitalised. */
export type CompanionSize = 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan';
const SIZE_WORDS: readonly CompanionSize[] = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];

/**
 * The printed Size field.
 *
 * Three shapes are printed: one word ("Medium"), a word the engine also knows
 * but this resolver used to refuse ("Large" — the Vadalis-bred Griffon), and a
 * CHOICE the build does not record ("Medium or Large, choose at creation." —
 * the Horse and the Simian). Refusing the last two cost the player the whole
 * creature over a word; the creature is seated at the FIRST printed option and
 * the choice is stated beside it.
 */
export function companionSize(printed: string | undefined): { size: CompanionSize; note?: string } | null {
  const found = (printed ?? '').toLowerCase().match(/\b(tiny|small|medium|large|huge|gargantuan)\b/g);
  if (!found?.length) return null;
  const size = found[0] as CompanionSize;
  if (!SIZE_WORDS.includes(size)) return null;
  if (found.length === 1) return { size };
  return { size, note: `Size is printed as a choice ("${(printed ?? '').trim()}"); seated at ${size}. Set the token's size at the table if the build chose otherwise.` };
}

/**
 * The printed Speed field. Usually a bare number; the Simian prints its second
 * movement mode on the same line ("6, climb 6"), which `integer()` refused —
 * and with it the whole creature.
 */
export function companionSpeed(printed: string | undefined): { speed: number; extra: string } | null {
  const text = (printed ?? '').trim();
  const lead = /^(\d+)\b/.exec(text);
  if (!lead) return null;
  const speed = Number(lead[1]);
  if (!Number.isSafeInteger(speed) || speed <= 0) return null;
  return { speed, extra: text.slice(lead[0].length).replace(/^[\s,;]+/, '').trim() };
}

function integer(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const result = Number(value.trim());
  return Number.isSafeInteger(result) ? result : null;
}

/** Stable per-selection identity; display-name changes cannot merge two providers. */
export function companionInstanceId(ownerId: string, provider: Pick<SelectedCompanionProvider, 'selectionKey' | 'companionId'>): string {
  return `${ownerId}:companion:${encodeURIComponent(JSON.stringify([provider.selectionKey, provider.companionId]))}`;
}

/**
 * Resolve only HP and creature ability scores from one provider's sources.
 * MP39-41 species HP is fixed base + growth * level, including level1.
 * The imported 'Hit Points at 1st Level' field contains that fixed base.
 * Sentinel HP is a separate class-feature dependency, not Ranger species HP.
 */
export function deriveCompanionProvider(
  provider: SelectedCompanionProvider,
  source: CompanionSourceFields,
  level: number,
): CompanionProviderResult {
  const reasons: string[] = [];
  if (!Number.isSafeInteger(level) || level < 1 || level > 30) reasons.push('Companion level must be an integer from 1 to 30.');
  if (!provider.selectionKey || !provider.companionId || !provider.providerFeatureId) reasons.push('Selected provider identity is incomplete.');
  if (source.internalId !== provider.companionId) reasons.push('Companion source does not match the selected provider.');
  if (!source.name.trim()) reasons.push('Companion source name is missing.');
  let maxHp: number | null = null;
  if (provider.family === 'ranger-beast') {
    if (!['ID_FMP_CLASS_FEATURE_1030', 'ID_FMP_CLASS_FEATURE_2448'].includes(provider.providerFeatureId)) reasons.push('Ranger beast provider feature is unresolved.');
    if (provider.hpDependency !== undefined) reasons.push('Ranger beast cannot use Sentinel HP.');
    const base = integer(source.fields['Hit Points at 1st Level']);
    const perLevel = integer(source.fields['Hit Points per Level Gained']);
    if (base === null || perLevel === null || perLevel <= 0) reasons.push('Ranger species HP base or growth is missing or malformed.');
    else maxHp = base + perLevel * level;
  } else if (provider.family === 'sentinel-animal') {
    const hp = provider.hpDependency;
    if (provider.providerFeatureId !== 'ID_WOG_SENTINEL_CLASS_FEATURE_2') reasons.push('Sentinel animal provider feature is unresolved.');
    if (!hp || hp.sourceId !== 'ID_WOG_SENTINEL_CLASS_FEATURE_2' || hp.stat !== 'Pet Hit Points'
      || !Number.isSafeInteger(hp.value) || hp.value <= 0) reasons.push('Sentinel Pet Hit Points source dependency is missing or invalid.');
    else maxHp = hp.value;
  } else reasons.push('Unknown companion provider family.');
  const abilities = {} as Record<CompanionAbility, number>;
  for (const [key, field] of Object.entries(ABILITIES) as Array<[CompanionAbility, string]>) {
    const base = integer(source.fields[field]);
    const increase = provider.abilityIncreases?.[key] ?? 0;
    if (base === null || base < 1 || !Number.isSafeInteger(increase) || increase < 0) reasons.push(`Companion ${field} source or attributed increase is invalid.`);
    else abilities[key] = base + increase;
  }
  if (maxHp !== null && (!Number.isSafeInteger(maxHp) || maxHp <= 0)) reasons.push('Companion HP is invalid.');
  if (reasons.length || maxHp === null) return { status: 'unresolved', reasons };
  return { status: 'resolved', value: { selectionKey: provider.selectionKey, companionId: provider.companionId,
    providerFeatureId: provider.providerFeatureId, family: provider.family, name: source.name, level, maxHp, abilities } };
}
/**
 * 0.8.317 (E1 fix round): a RANGER beast companion's basic attack, read off its compendium row the way the companion
 * block prints it (Martial Power; `EntryDetailDrawer` shows "+<Attack Bonus> + level vs. AC"): the row's Attack Bonus
 * plus the owner's level (one less for a hybrid ranger's beast), the row's damage die, and the modifier of the ability
 * the row names ("Ability Score": Strength / Dexterity) as its damage bonus. This is also what the beast's powers mean
 * by "Beast's attack bonus" and by [B]. Null when the row does not print them.
 */
export function rangerBeastBasicAttack(fields: Readonly<Record<string, string>>, level: number, abilities: Record<CompanionAbility, number>, hybrid = 0):
  { name: string; attackBonus: number; damage: { count: number; sides: number; bonus: number } } | null {
  const attack = integer(fields['Attack Bonus']);
  const dice = /^(\d+)d(\d+)$/.exec((fields.Damage ?? '').trim());
  const ability = Object.entries(ABILITIES).find(([, v]) => v === fields['Ability Score'])?.[0] as CompanionAbility | undefined;
  if (attack === null || !dice || !ability || !fields.Attack?.trim()) return null;
  const score = abilities[ability];
  if (!Number.isFinite(score)) return null;
  return { name: fields.Attack.trim(), attackBonus: attack + level - hybrid, damage: { count: Number(dice[1]), sides: Number(dice[2]), bonus: Math.floor((score - 10) / 2) } };
}

export interface CompanionOwnerStats { bloodiedValue: number; Wis: number; Con: number }
export interface CompanionSetupFields extends ResolvedCompanionProvider {
  defenses: { ac: number; fort: number; ref: number; will: number };
  speed: number;
  /** The printed size, lowercased to the engine's own word. */
  size: CompanionSize;
  basicAttack: { name: string; attackBonus: number; defense: 'ac'; reach: 1; damage: { count: number; sides: number; bonus: number } };
  /** These source obligations are not executable effects or a readiness certificate. */
  sourceObligations: { secondarySpeed: string; charge: string; opportunityAttacks: string; power: string };
  /**
   * pass69: EVERY printed benefit line on the creature's own row, keyed by the
   * printed field name ("Power", "Charge", "Opportunity Attacks", "Combat
   * Advantage", "Secondary Speed", "Mount Companion", "Manipulate Items",
   * "Senses"). `sourceObligations` names four fields by hand and so could
   * never carry a fifth — the Wolf's printed Combat Advantage line and the
   * Horse's Mount Companion line were dropped on the floor with no note.
   * This is the whole set, taken as everything on the row that is NOT one of
   * the statistical fields the setup already reads, so a benefit the
   * compendium prints under a name nobody anticipated is still stated.
   * Transport only: nothing here is an executable effect.
   */
  printedBenefits: Readonly<Record<string, string>>;
}
/**
 * Full base setup fields. No feats/items, command, aura, healing or death implementation implied.
 *
 * Two kinds of shortfall are distinguished on purpose (GAP-2, tracker
 * zV0zQJ0kRwL2Y9BovH42): MALFORMED source data still refuses the creature,
 * while an INCOMPLETE derivation seats it and states what is missing. Refusing
 * the whole creature for an unattributed +1, or for a level band whose two
 * printings disagree, is what silently emptied a hybrid's companion roster as
 * it levelled — the powers on that sheet are written around the creature.
 */
export function deriveCompanionSetupFields(provider: SelectedCompanionProvider, source: CompanionSourceFields, level: number, owner?: CompanionOwnerStats):
  { status: 'resolved'; value: CompanionSetupFields; notes: string[] } | { status: 'unresolved'; reasons: string[] } {
  const reasons: string[] = [];
  const notes: string[] = [];
  const earned = companionAbilityIncreaseLevels(level);
  const choices = earned.length;
  if (provider.family === 'ranger-beast') {
    const increments = Object.values(provider.abilityIncreases ?? {});
    const attributed = increments.reduce((a,b) => a+b,0);
    if (increments.some(n => !Number.isSafeInteger(n) || n < 0 || n > choices) || attributed > choices*2) {
      reasons.push('Ranger discretionary increases must account for two distinct scores at each earned increase level.');
    } else if (attributed < choices*2) {
      notes.push(`Discretionary ability increases: ${attributed} of ${choices*2} earned points attributed (levels ${earned.join(', ')}); the rest are not applied to this creature's ability scores.`);
    }
  } else {
    if (Object.values(provider.abilityIncreases ?? {}).some(n => n !== 0)) reasons.push('Sentinel ability increases lack a source rule.');
    if (!owner || ![owner.bloodiedValue,owner.Wis,owner.Con].every(n => Number.isSafeInteger(n) && n > 0)) reasons.push('Sentinel owner bloodied value and ability scores are required.');
    else if (provider.hpDependency?.value !== owner.bloodiedValue) reasons.push('Sentinel Pet Hit Points do not match owner bloodied value.');
    // pass69 adjudication: the "+3/+5 versus +2/+4" conflict this line used to
    // warn about has no second printing behind it. The Bear's own power card,
    // ID_WOG_ANIMAL_ATTACK_2 (Animal Attack (Bear), HotFK), prints
    //   "1d12 + your Wisdom modifier + your Constitution modifier damage.
    //    Increase damage to 1d12 + 2 + … at 13th level.
    //    Increase damage to 2d12 + 4 + … at 23rd level."
    // and that is exactly the ladder applied below. The class feature's own
    // `modify` rewrites the same Hit line WITHOUT the two scaling sentences;
    // the fuller printing is the one that governs, so nothing is 1 low and
    // there is nothing to warn about.
  }
  const base = deriveCompanionProvider(provider,source,level);
  if (base.status === 'unresolved') reasons.push(...base.reasons);
  const fields = source.fields;
  const defenseFields = ['Armor Class','Fortitude Defense','Reflex Defense','Will Defense'] as const;
  const defenseValues = defenseFields.map(f => integer(fields[f]));
  const walk = companionSpeed(fields.Speed), attack = integer(fields['Attack Bonus']);
  const speed = walk?.speed ?? null;
  const dice = /^(\d+)d(\d+)$/.exec(fields.Damage ?? '');
  if (defenseValues.some(v => v === null) || speed === null || attack === null || !dice || !fields.Attack?.trim()) reasons.push('Companion defense, speed or basic attack source is missing/malformed.');
  const sized = companionSize(fields.Size);
  if (!sized) reasons.push('Companion size source is unresolved.');
  else if (sized.note) notes.push(sized.note);
  const ability = Object.entries(ABILITIES).find(([,v]) => v === fields['Ability Score'])?.[0] as CompanionAbility | undefined;
  if (provider.family === 'ranger-beast' && !ability) reasons.push('Ranger basic attack damage ability is unresolved.');
  if (provider.family === 'sentinel-animal' && fields['Ability Score'] !== 'your Wisdom + your Constitution') reasons.push('Sentinel basic attack owner ability source is unresolved.');
  if (reasons.length || base.status !== 'resolved' || speed === null || attack === null || !dice || !sized) return {status:'unresolved',reasons};
  const abilities = {...base.value.abilities};
  if (provider.family === 'ranger-beast') for (const key of Object.keys(ABILITIES) as CompanionAbility[]) abilities[key] += Number(level >= 11)+Number(level >= 21);
  const hybrid = provider.family === 'ranger-beast' && provider.providerFeatureId === 'ID_FMP_CLASS_FEATURE_2448' ? 1 : 0;
  const [ac,fort,ref,will] = defenseValues.map(n => n!+level-hybrid);
  const mod = (n:number) => Math.floor((n-10)/2);
  const bonus = provider.family === 'ranger-beast' ? mod(abilities[ability!]) : mod(owner!.Wis)+mod(owner!.Con)+(level >= 23 ? 4 : level >= 13 ? 2 : 0);
  // 0.8.317 (E1 fix round): the ranger beast's numbers come from the one reader the legacy card seat uses too.
  const ranger = provider.family === 'ranger-beast' ? rangerBeastBasicAttack(fields, level, abilities, hybrid) : null;
  return {status:'resolved',notes,value:{...base.value,abilities,defenses:{ac:ac!,fort:fort!,ref:ref!,will:will!},speed,size:sized.size,
    basicAttack:ranger
      ? {name:fields.Attack,attackBonus:ranger.attackBonus,defense:'ac',reach:1,damage:ranger.damage}
      : {name:fields.Attack,attackBonus:attack+level-hybrid,defense:'ac',reach:1,damage:{count:Number(dice[1])*(provider.family==='sentinel-animal' && level>=23?2:1),sides:Number(dice[2]),bonus}},
    sourceObligations:{secondarySpeed:fields['Secondary Speed']??'',charge:fields.Charge??'',opportunityAttacks:fields['Opportunity Attacks']??'',power:fields.Power??''},
    printedBenefits:{...printedBenefitsOf(fields),...(walk?.extra?{'Secondary Speed':[fields['Secondary Speed']?.trim(),walk.extra].filter(Boolean).join('; ')}:{})}}};
}

/** The statistical fields `deriveCompanionSetupFields` already reads off the row.
 *  Everything else the row prints is a BENEFIT line (a power, a charge clause,
 *  an opportunity-attack clause, a second movement mode), whatever it is named. */
const STAT_FIELDS: ReadonlySet<string> = new Set([
  'Size','Tier','Speed','Attack','Damage','Ability Score','Attack Bonus','Trained Skills',
  'Armor Class','Fortitude Defense','Reflex Defense','Will Defense',
  'Strength','Constitution','Dexterity','Intelligence','Wisdom','Charisma',
  'Hit Points at 1st Level','Hit Points per Level Gained','Pet Hit Points',
]);

/** Every printed benefit line on the row, in the compendium's own field names. */
export function printedBenefitsOf(fields: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (STAT_FIELDS.has(key) || key.startsWith('_') || typeof value !== 'string' || !value.trim()) continue;
    out[key] = value.trim();
  }
  return out;
}
