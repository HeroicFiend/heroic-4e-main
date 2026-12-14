/**
 * Coverage families — the vocabulary every verdict is spoken in.
 *
 * Every line of combat text the delve cannot automate is classified ONCE
 * into a concept family: the coverage audit ranks the families to order the
 * update's phases, the Start summary groups a seat's lines by them, and the
 * telemetry carries them so real sheets and the corpus speak the same key.
 * The table is ordered: the first match wins. A family with
 * `effect: 'none'` is one the residual policy (UPDATE-1-PLAN Part 6)
 * classifies as having no play effect in a delve, under the numbered rule
 * it names; `concept` names the engine concept a family needs beyond a
 * grammar rule. A note no family claims is `unclassified` (the long tail).
 */

export interface CoverageFamily {
  key: string;
  label: string;
  re?: RegExp;
  test?: (s: string) => boolean;
  /** 'none' = no play effect by a residual rule; 'data' = a curation defect. */
  effect?: 'none' | 'data';
  /** The engine concept the family needs beyond a grammar rule. */
  concept?: string;
}

/** Residual policy rules (Part 6): 1 out of play, 2 builder-side, 3 already enforced. */
export type ResidualRule = 1 | 2 | 3;

export const FAMILIES: CoverageFamily[] = [
  // ── fragments and data first ──
  { key: 'grammar.fragment', label: 'residue fragments the clause splitter left (list tails: "Fortitude", "and damage rolls", "Religion checks")', re: /^(?:(?:and |or |the |a |an |to |of |your |its |all |each |per )?(?:AC|Fortitude|Reflex|Will|defense|defenses|value|attack|attacks|damage|rolls?|saving throws?|[A-Z][a-z]+ checks?|speed|initiative|hit points|squares?|utility|action|effect|hit|miss|range|save ends|target|targets|melee|ranged|close|area|weapon|implement|feat|power|item|racial|bonus|penalty|N)\s*)+\.?$/i },
  { key: 'data.artifact', label: 'data artifacts ("Levle 21", HTML tables, bare numbers, rarity lines, augment boilerplate)', re: /\blevle\b|<table>|<\/?[a-z]+>|^\d+$|^rarity:|\bfull text\b|^\+\d+ vs\.?$/i, effect: 'data' },
  { key: 'data.unresolvedAttack', label: 'no computed attack bonus (Primary/Secondary ability, highest ability, key ability)', re: /no computed attack bonus|primary ability|secondary ability|highest (?:mental |physical )?ability/i },
  // ── items: what the engine builds from data ──
  { key: 'item.critDice', label: 'magic weapon / implement critical lines past the dice ("+1d6 damage per plus, and the target is dazed")', re: /^critical(?: dice)?:/i },
  { key: 'item.weaponProperty', label: 'weapon properties the engine does not build from data (versatile, defensive, thrown, load, small, stout)', re: /^weapon property:/i },
  // S8b (the long tail: items): light a creature or an item GIVES OFF — "You emit bright light in a 5-square radius",
  // "As a minor action, you can stop emitting light" (Champion of the Light's Blessing), "the blade sheds dim light"
  // — is light with no mechanical clause (Part 6, rule 1). Read before the action and positional families, which
  // would otherwise claim the action word or the words "bright light"; a line that USES light as a scope ("while in
  // dim light") names no emission verb and stays theirs.
  { key: 'none.light', label: 'light a creature or an item gives off, with no mechanical clause', re: /\b(?:emits?|sheds?|gives? off|radiates?|casts?) (?:bright |dim |bright or dim |dim or bright )?light\b|\bstop (?:emitting|shedding|giving off) light\b|\bthe light (?:goes|winks) out\b|\b(?:brightness|radius|range) (?:and (?:range|radius) )?of the light\b/i, effect: 'none' },
  // S8b (the long tail: items): "As an implement, it grants a +2 enhancement bonus to attack rolls and damage rolls"
  // (the bardic instruments and the holy-symbol weapons, 11 elements) restates the card's own Enhancement line, which
  // the stamp already applies (Part 6, rule 3). Read before the attack-bonus family, which would claim the words.
  // 0.8.330 (Crusader's Weapon — two seatings: "You can use this weapon as a holy symbol. It adds 5 to attack rolls and
  // damage rolls when used in this manner."): the weapon's own enhancement on the implement attacks it is used for — the
  // sheet resolves the weapon as the implement (its `_ImplementEquiv` rule node) with that enhancement, the number the
  // seat plays. The whole sentence only.
  { key: 'none.stampRestated', label: 'restates the enhancement bonus the stamp already applies', re: /\b(?:grants?|adds?|gives?) (?:you )?(?:a|an|its) (?:\+\d+ )?enhancement bonus to (?:attack rolls and damage rolls|attack and damage rolls)\b|^it adds (?:\+?\d+|its enhancement bonus) to (?:its )?attack rolls and damage rolls when used in this (?:manner|way)\.?$/i, effect: 'none' },
  // 0.8.330 (Ioun Stone of Allure — five seatings; the Ioun stones, the Periapt of Wisdom, the Book of Five Truths): a
  // bonus to Constitution, Intelligence, Wisdom or Charisma ABILITY checks, alone or as the residue the standing reader
  // left beside the skills it did read. The delve rolls no ability check — its checks are skill checks (hide, jump,
  // escape, first aid, a card's own check) and initiative — so the words change nothing in play (Part 6, rule 1).
  // Skill checks are NOT this family: the engine rolls them. Strength and Dexterity checks stay out as well: a Strength
  // check breaks a door and an initiative check is a Dexterity check (RC), so those remain the gap they are. Whole
  // shape only, anchored at both ends.
  { key: 'none.abilityCheck', label: 'a bonus to Constitution, Intelligence, Wisdom or Charisma ability checks (the delve rolls no ability check)', re: /^(?:(?:you )?(?:also )?(?:gain|gains|get|gets|have|has) an? [+-]?\d+ (?:[a-z]+ )?(?:bonus|penalty) to )?(?:all |your )?(?:constitution|intelligence|wisdom|charisma)(?:(?:\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+)(?:constitution|intelligence|wisdom|charisma))*\s+ability checks?(?:\s*\(\s*but not [a-z]+(?:-based)? attacks\s*\))?\.?$/i, effect: 'none' },
  // SC1 (the seated ranking: Bonus Feat on nine sheets, Arcanist Cantrips, Half-Elf Power Selection, Vampire At-Will
  // Attack Powers): a builder GRANT stated in prose — "You gain a bonus feat at 1st level", "You must meet the feat's
  // prerequisites", "You can select four cantrips to use as at-will powers", "Knack for Success: Gain the knack for
  // success power", "Your Dragon Breath power deals fire damage" (the breath's own card carries the type). Part 6,
  // rule 2: the builder resolved it at save. Read before the scaling family, which claims "at 1st level".
  // 0.8.330 (Crusader's Weapon — two seatings): "You can use this weapon as a holy symbol." — the weapon is the implement
  // the sheet resolves (the item's `_ImplementEquiv` rule node; the deity weapons' "Holy Symbol(Moradin)" carries their
  // "If you worship Moradin, …" the same way).
  { key: 'none.builderGrant', label: 'a builder grant or pick stated in prose (a bonus feat, its prerequisites, cantrips to select, "Gain the X power")', re: /\byou gain (?:a|an|one|two) (?:bonus|additional|extra) feats?\b|\bbonus feat\b|\bmust meet (?:the|its|that|a) (?:feat's |power's |its )?prerequisites?\b|\bcantrips? (?:are|is) minor spells?\b|\byou can select (?:one|two|three|four|five|\d+) (?:[a-z]+ )?(?:cantrips?|powers?|feats?|rituals?)\b|^[a-z' -]+: gain the [a-z' -]+ powers?\b|\byour [a-z' -]+ power deals [a-z]+ damage\b|\byour [a-z' -]+ character gains that power\b|^(?:you gain|you have) the [a-z' -]+(?:, [a-z' -]+)*(?: powers?)?$|^[a-z' -]+ powers?$|^you can use this weapon as (?:a|an) (?:holy symbol|ki focus|totem|rod|staff|wand|orb)\.?$/i, effect: 'none' },
  // SC1: a utility cantrip's effect list (Prestidigitation — two wizard sheets, nine lines each) is out-of-combat
  // text, bullet by bullet (Part 6, rule 1). Read first: "make a small, handheld item invisible" would otherwise be
  // claimed by the invisibility family, "make a small mark" by the mark family.
  { key: 'none.cantrip', label: 'a utility cantrip\'s list of minor effects (color, sparks, a candle, a campfire)', re: /^•\s|\buse this cantrip\b|\bcubic foot\b|\bcandle\b|\bcampfire\b|\bstrong odor\b|\bshower of sparks\b|\bpuff of wind\b|\bfaint music\b|\bharmless sensory effect\b|^chill, warm\b|^or flavor\b|\bcolor of items\b|\bhandheld item\b|\bout of nothingness\b/i, effect: 'none' },
  // ── usage ──
  { key: 'item.consumableUsage', label: 'consumable / poison / "varies" usage on item powers (PowerUsage.consumable exists; the compiler does not read it)', re: /usage "consumable|\bconsumable\b|\byou drink the\b|\bafter you(?:r)? drink\b|\bapply (?:the|this) (?:poison|oil)\b|\bthe potion\b|\bthe elixir\b/i },
  { key: 'resource.usage', label: 'usage rules (not expended, use twice per encounter, recharge, regain a power, one more use)', re: /usage "[^"]*" not understood|\bnot expended\b|\bisn't expended\b|\bregain the use of\b|\btwice per encounter\b|\bonce per (?:round|turn|encounter|day)\b|\brecharge\b|\bexpend\b|\bthis power is (?:not )?used\b|\buse this power again\b|\bone more use\b|\badditional use\b|\bregain (?:the use of )?(?:a|one|your) (?:encounter|daily|utility) (?:attack )?power\b/i },
  // ── the two-stage roll reveal ──
  // Rerolls of a saving throw, a damage die or a skill check are their own families (S1): the S0 key
  // filed every "reroll" under the roll reveal, which only owns attack rolls.
  { key: 'reroll.save', label: 'reroll a saving throw', re: /\breroll(?:s|ed)?\b[^.]{0,30}\bsaving throw\b|\bsaving throw\b[^.]{0,30}\breroll|\bsaving throws?\b[^.]{0,40}\b(?:roll twice|either result|second result)\b|\broll twice\b[^.]{0,40}\bsaving throw\b/i },
  { key: 'reroll.damage', label: 'reroll damage dice', re: /\breroll(?:s|ed)?\b[^.]{0,30}\bdamage (?:die|dice|roll)s?\b|\bdamage (?:die|dice|roll)s?\b[^.]{0,30}\breroll|\breroll(?:s)? (?:the|any|one) (?:die|dice) roll of\b|\breroll the damage\b/i },
  { key: 'reroll.check', label: 'reroll a skill or ability check', re: /\breroll(?:s|ed)?\b[^.]{0,30}\b(?:skill |ability )?checks?\b|\bchecks?\b[^.]{0,30}\breroll|\b(?:skill |ability )?checks?\b[^.]{0,40}\b(?:roll twice|either result|second result)\b|\broll twice\b[^.]{0,40}\b(?:skill |ability )?checks?\b|\breroll(?:s)? (?:the|that|an?) (?:initiative|death saving throw)\b/i },
  { key: 'reaction.reroll', label: 'reroll an attack roll / roll twice and keep / use the second result', re: /\breroll\b|\broll twice\b|\bsecond roll\b|\bsecond result\b|\broll (?:the attack roll |it )?again\b|\breroll(?:s|ed)?\b|\broll two d20s?\b/i, concept: 'two-stage roll reveal' },
  { key: 'reaction.hitToMiss', label: 'declare a bonus after the roll / turn a hit into a miss', re: /after (?:the dungeon master|the dm|you know|the attack roll)|declare the bonus|turns? the hit into a miss|treat the attack as a miss|the attack misses instead|\bthe attack (?:automatically )?misses\b/i, concept: 'two-stage roll reveal' },
  { key: 'reaction.implicitTrigger', label: 'interrupt whose trigger sits in the Effect line (no Trigger line: "Use this power when…")', re: /\buse this power (?:when|whenever|if|after|before)\b|\bwhen you (?:are|would be) hit\b|\bwhen an attack hits you\b|\buse it when\b/i, concept: 'implicit triggers' },
  { key: 'reaction.reduceDamage', label: 'reduce the damage you take / damage to an ally / halve damage', re: /\breduce(?:s)? (?:the |that |any |this )?damage\b|\bdamage (?:you|the ally|it|that ally) takes? (?:is|by)|\btakes? half damage from|\bhalve the damage|\bdamage is reduced\b|\breduce the (?:damage|amount)\b/i },
  // ── attacks ──
  { key: 'attack.secondaryProse', label: '"Make a secondary attack" prose (nested lines / same-target form)', re: /\bsecondary attack\b|\btertiary attack\b|\bsecondary target\b/i },
  { key: 'attack.multiHit', label: 'both/if N attacks hit, number of attacks, per-attack riders', re: /\bboth attacks\b|\bif (?:one|two|both|at least one|all) attack(?:s)? (?:hit|roll)|\bnumber of attacks?\b|\bthe first attack\b|\bthe second attack\b|\beach attack\b|\bafter each attack\b/i },
  { key: 'attack.basicAttackWrap', label: 'attack in place of / as a basic attack, charge-family prose', re: /\bin place of (?:a|an|your) (?:melee|ranged)? ?basic attack\b|\bas (?:a|an) (?:melee|ranged) basic attack\b|\bwhen (?:you |the target )?charg(?:e|es|ing)\b|\bcharge attack\b|\bpart of a charge\b|\bbull rush\b/i },
  { key: 'attack.freeAttackOn', label: 'a free/extra attack when something happens', re: /\bmake (?:a|an|another|one) (?:[a-z]+ )?attack\b|\bmake (?:a|an) (?:melee|ranged|close|area) (?:basic )?attack\b|\byou can attack\b|\battack again\b|\bmake the attack\b/i },
  { key: 'attack.rollBonusOnThis', label: 'attack roll bonus/penalty on this attack, ignore cover/concealment', re: /\bpenalty to (?:the |this |your )?attack rolls?\b|\bbonus to (?:the |this |your )?attack rolls?\b|\bignor(?:e|es|ing) (?:the penalty|cover|concealment|partial cover)|\bno worse than\b/i },
  { key: 'attack.targetingRule', label: 'targeting restrictions and choices (other than, one or two, nearest, choose two)', re: /\bother than the (?:primary )?target\b|\bcan(?:'t|not) target\b|\bmust be (?:adjacent|within|the same|different)|\bthe nearest\b|\bchoose (?:one|two|three|a|an|which) (?:target|creature|enemy|ally|square)s?\b|\bone or two\b|\bdifferent target/i },
  // ── structural concepts ──
  { key: 'stance.entry', label: 'you assume/enter a stance, rage, aspect or form (persistent self-buff with scoped riders)', re: /\bassume the .* stance\b|\benter the rage\b|\brage of the\b|\buntil the (?:stance|rage|aspect|form) ends\b|\bstance ends\b|\byou (?:assume|enter|take) (?:a|the) .*(?:stance|form|rage|aspect)\b|\bwild shape\b|\bguardian form\b|\bbeast form\b|\bassume the aspect\b|\byou are raging\b|\bwhile raging\b/i, concept: 'stance/rage with scoped riders and triggers' },
  { key: 'stance.aura', label: 'auras you grant (fear aura, defender aura, aura N)', re: /\baura \d\b|\ban aura\b|\bthe aura\b|\bfear aura\b|\bactivate an aura\b/i },
  { key: 'stance.regeneration', label: 'regeneration riders', re: /\bregenerat(?:ion|e)\b/i },
  { key: 'summon.spiritCompanion', label: 'spirit companion / beast companion / familiar / animal companion / mount', re: /\bspirit companion\b|\bbeast companion\b|\bfamiliar\b|\banimal companion\b|\byour companion\b|\bmount\b|\bclockwork companion\b/i, concept: 'companion creature owned by the hero' },
  { key: 'summon.summon', label: 'summoned creatures (you summon, special commands, the creature has speed N)', re: /\bsummon(?:s|ed)?\b|\bspecial commands?\b|\bthe creature you summoned\b|\b(?:the|your) [a-z]+ has (?:a )?(?:speed|fly speed|resist)\b|\bhas speed \d\b/i, concept: 'summons with shared actions' },
  { key: 'summon.conjuration', label: 'conjurations that act (the conjuration attacks / moves / grants)', re: /\bconjur(?:e|es|ed|ation)\b|\bthe duplicate\b|\bthe illusion\b/i, concept: 'acting conjurations' },
  { key: 'zone.special', label: 'zones and walls with prose the zone grammar lacks (move the zone, per-filter riders, sustain riders)', re: /\bzone\b|\bwall\b/i },
  // ── damage ──
  { key: 'damage.levelScalingForm', label: 'level-scaling spellings the scaling pass misses ("At 15th level, increase to 3[W]", "increases to +2 at 11th level")', test: (s: string) => (/\bat \d+(?:st|nd|rd|th) level\b|\bincreases? to \+?\d+(?:\[w\])? at \d+/i.test(s) && !/\bpower replaces\b|\breplaces the [a-z ]+power\b/i.test(s)) },
  { key: 'damage.halfAbility', label: 'half ability modifier / twice ability / another ability', re: /\bhalf (?:your |its )?(?:strength|constitution|dexterity|intelligence|wisdom|charisma) modifier\b|\btwice your\b|\bone-?half\b/i },
  { key: 'damage.eitherAbility', label: 'either-of-two ability modifiers (higher applies)', re: /\b(?:strength|constitution|dexterity|intelligence|wisdom|charisma) modifier or (?:your )?(?:strength|constitution|dexterity|intelligence|wisdom|charisma) modifier\b|\bor (?:your )?[a-z]+ modifier\b/i },
  { key: 'damage.extraDice', label: 'extra damage dice / extra damage riders (deals 1d6 extra, +1[W] extra)', re: /\bextra damage\b|\bextra \d+\[w\]|\bextra \d+d\d+\b|\badditional (?:\d+d\d+|\d+\[w\]|damage)\b|\bdeals? \d+\[w\] (?:extra|more)\b|\b\d+\[w\] extra\b|\b\d+d\d+ extra\b/i },
  { key: 'damage.perTargetScaling', label: 'damage scaled by count (targets in the burst, allies, squares moved)', re: /\bnumber of (?:targets|enemies|creatures|allies|squares)\b|\bper (?:square|target|enemy|creature) (?:moved|in|adjacent)|\bfor each (?:square|target|enemy|creature)\b/i },
  { key: 'damage.type', label: 'damage type substitution / choice / all damage dealt is X', re: /\bdamage (?:type|becomes|is instead|dealt .* is)\b|\bconsidered (?:to be )?(?:fire|cold|radiant|necrotic|lightning|thunder|force|psychic|poison|acid)\b|\bchange the damage type\b|\bchoose (?:acid|cold|fire|lightning|necrotic|poison|psychic|radiant|thunder|force)\b|\bof the chosen type\b|\breturns the damage to normal\b|\bdamage of that type\b/i },
  { key: 'damage.weaponDieOrCrit', label: 'weapon die substitution, dice results treated as, crit range', re: /\bdamage dice\b|\bresult of 1\b|\bmaximum damage\b|\bmaximum result\b|\bcritical hit on (?:a )?(?:roll of )?\d+|\bscores? a critical hit\b|\bcrit(?:ical)? range\b|\bhigh crit\b|\bbrutal\b|\bcritical hit\b/i },
  { key: 'damage.ongoingSpecial', label: 'ongoing damage with a twist (equals X, increases, stacks, cannot save yet)', re: /\bongoing damage equal to\b|\bongoing damage increases\b|\bcannot save against\b|\bcan(?:'t|not) save\b|\bthe ongoing damage\b/i },
  { key: 'damage.unreducible', label: 'damage that cannot be reduced / ignores resistance / insubstantial', re: /\bcannot be reduced\b|\bcan't be reduced\b|\bignores? (?:all )?resist(?:ance)?\b|\bignor(?:e|es|ing) insubstantial\b/i },
  { key: 'damage.vulnerableResist', label: 'resist / vulnerable / immune riders and resist-all', re: /\bresist(?:ance)?\b|\bvulnerab(?:le|ility)\b|\bimmun(?:e|ity)\b/i },
  // ── healing ──
  { key: 'heal.secondWind', label: 'second wind as a minor / use or regain your second wind', re: /\bsecond wind\b/i },
  { key: 'heal.surgeValue', label: 'healing surge value / surge-less healing / regain or lose a surge', re: /\bhealing surge value\b|\bsurge value\b|\bregain(?:s)? (?:a|one|the use of a) healing surge\b|\bwithout spending a (?:healing )?surge\b|\bas if (?:you|the target|it) had spent a healing surge\b|\blose(?:s)? a healing surge\b/i },
  { key: 'heal.special', label: 'healing with a twist (equal to X, additional dice, temp hp equal to damage, transfer, regain no hp)', re: /\bregain(?:s)? (?:no )?hit points\b|\bhit points equal to\b|\btemporary hit points\b|\badditional hit points\b|\bheal(?:s|ing|ed)?\b/i },
  // ── movement ──
  { key: 'move.vacated', label: 'into the space the target left / vacated', re: /\bspace (?:that )?(?:the target|it) (?:left|vacated|occupied)\b|\bsquare (?:that )?(?:the target|it) (?:left|vacated|occupied)\b/i },
  { key: 'move.shiftBeforeAfter', label: 'shift/move before or after the attack, as part of the attack', re: /\b(?:before|after) (?:you make )?(?:the|this) attack\b|\bbefore or after\b|\bbefore (?:the|this) attack\b/i },
  { key: 'move.destinationChoice', label: 'destination phrases the mover chooses (to a square adjacent, closer, away, of your choice, swap places)', re: /\bto a (?:space|square) (?:adjacent|of your choice|within)\b|\bcloser to\b|\baway from\b|\bswap places?\b|\bswitch places?\b|\bexchange places?\b/i },
  { key: 'move.forcedSpecial', label: 'forced movement with a twist (into a square adjacent to you, up to, through, ally moves)', re: /\bpush(?:es|ed)?\b|\bpull(?:s|ed)?\b|\bslid(?:e|es|ed)\b/i },
  { key: 'move.speedAndModes', label: 'speed changes, fly/climb/swim/teleport speed, ignore difficult terrain, phasing', re: /\bfly speed\b|\bclimb speed\b|\bswim speed\b|\bspeed (?:equal|of|increases|is)\b|\byour speed\b|\bignore difficult terrain\b|\bphasing\b|\bhover\b|\bfly \d+|\bcan fly\b|\bteleport(?:s|ed)?\b|\bburrow\b/i },
  { key: 'move.noProvoke', label: 'does not provoke / opportunity attack rules', re: /\bopportunity attack\b|\bprovoke\b|\bopportunity action\b/i },
  { key: 'move.moveOthers', label: 'move an ally / the ally shifts / allies move as a free action', re: /\bally (?:can )?(?:shifts?|moves?|teleports?)\b|\ballies? (?:can )?(?:shift|move|teleport)\b|\bthe target (?:can )?(?:shifts?|moves?)\b/i },
  // ── conditions ──
  { key: 'condition.custom', label: 'named non-standard conditions ("affected by the flames", cannot see allies, cannot stand)', re: /\bis affected by\b|\bcan(?:'t|not) (?:see|stand|speak|use|take|make|gain|regain|spend|charge|run|fly|teleport|shift|benefit)\b|\bcannot see\b|\bcan't see\b|\bmust (?:move|attack|end)\b|\bdoesn't benefit\b/i, concept: 'custom conditions with enforced restrictions' },
  { key: 'condition.durationSpecial', label: 'non-standard durations (until you use again, until the target moves, "the bonus lasts until")', re: /\buntil (?:you|the target|it|an ally) (?:use|uses|attack|attacks|move|moves|end|ends|leave|leaves|is|takes)\b|\bor until\b|\buntil the (?:effect|flames|illusion|grab) ends?\b|\bautomatically at the end\b|\bends automatically\b|^the (?:bonus|effect|penalty) lasts until\b/i },
  { key: 'condition.endOrTransfer', label: 'end an effect early / transfer an effect / save with a bonus', re: /\bthe effect ends\b|\bends? (?:the|any|one) effect\b|\bsaving throw against\b|\bmake a saving throw\b|\bsave against\b|\bends? (?:on you|on the target)\b|\bthis effect ends if\b/i },
  { key: 'condition.grantCAAll', label: 'combat advantage to all / your allies / against all attacks', re: /\bcombat advantage\b/i },
  { key: 'condition.defenseVsType', label: 'defense bonus against a type of attack / creature / keyword', re: /\bbonus to (?:all )?defenses? against\b|\bdefense against\b|\bto AC against\b|\bagainst (?:melee|ranged|close|area|opportunity) attacks\b|\bagainst (?:fire|cold|radiant|necrotic|lightning|thunder|force|psychic|poison|acid|fear|charm|illusion) (?:attacks?|effects?|powers?)\b/i },
  { key: 'condition.markMulti', label: 'mark one or two / each enemy, mark rules restated, mark transfer', re: /\bmark(?:s|ed)?\b/i },
  { key: 'condition.invisibleHidden', label: 'invisible / hidden / concealment / cover you gain or deny', re: /\binvisible\b|\bhidden\b|\bconcealment\b|\binsubstantial\b|\bcover\b/i },
  // ── modifiers (feature-level bonuses) ──
  { key: 'modifier.permanentScoped', label: 'a bonus or penalty with a scope but no clock (the feature-level modifier grammar: "+2 to damage rolls with melee attacks", "+1 to AC while…")', test: (s: string) => /\b(?:bonus|penalty)\b/i.test(s) && !/\buntil\b|\bfor the rest\b|\bsave ends\b|\bthis turn\b|\bnext turn\b|\bpower points?\b|\baction points?\b|\bbonus feat\b/i.test(s) },
  { key: 'modifier.timedMissed', label: 'a timed bonus/penalty the modifier grammar missed (odd object: "to the extra action", "to melee attacks")', test: (s: string) => /\bbonus\b|\bpenalty\b/i.test(s) && !/\bpower points?\b|\baction points?\b|\bbonus feat\b/i.test(s) },
  { key: 'misc.equalTo', label: '"equal to" counts the substitution pass missed', re: /\bequal to\b/i },
  // ── resources ──
  { key: 'resource.actionEconomy', label: 'extra actions, free/minor action grants, action costs', re: /\bextra (?:standard|move|minor) action\b|\bas a (?:free|minor|move|standard) action\b|\bgain (?:a|an) (?:standard|move|minor) action\b|\bimmediate (?:interrupt|reaction)\b|\bfree action\b|\bminor action\b/i },
  { key: 'resource.powerPoints', label: 'psionic power points and augments', re: /\bpower points?\b|\baugment(?!ation (?:is in addition|doesn't supersede))/i, concept: 'power-point pool' },
  { key: 'resource.pactBoon', label: 'pact boons, curse / quarry / oath / shroud designation prose', re: /\bpact boon\b|\bwarlock's curse\b|\bcursed enemy\b|\bhunter's quarry\b|\byour quarry\b|\boath of enmity\b|\bsneak attack\b|\bshroud\b|\bpact\b/i },
  // ── triggers, by kind ──
  { key: 'trigger.actionPoint', label: 'when you spend an action point (the paragon-path Action feature family)', re: /\bspend(?:s)? an action point\b|\baction point to\b|\baction point\b/i },
  { key: 'trigger.allyEvent', label: 'an ally hits / misses / is hit / is bloodied / drops / spends / uses', re: /\b(?:an|any|the|that|each|one) ally\b[^.]{0,60}\b(?:hits?|misses?|is hit|is missed|is bloodied|drops?|falls?|spends?|uses?|makes?|regains?|dies|would)\b|\bwhen(?:ever)? an ally\b|\bthe first time any ally\b|\ban ally you can see\b/i },
  { key: 'trigger.powerUse', label: 'when you use a (keyword / at-will / encounter) power', re: /\bwhen(?:ever)? you use (?:a|an|the|your|this)\b|\bafter you use\b|\bwhen you (?:cast|invoke)\b|\bwith this power\b|\bwith (?:a|an|any) [a-z]+ (?:attack )?power\b/i },
  { key: 'trigger.selfAttack', label: 'when you hit / miss / crit / kill / bloody with an attack (on-hit riders on features)', re: /\bwhen(?:ever)? you (?:hit|miss|score|crit|attack|damage|reduce|kill|bloody|make an?)\b|\bthe first time you (?:hit|miss)\b|\bif you hit\b|\bon a hit\b|\bwhen your attack\b|\bif (?:the|your) attack (?:hits|misses)\b/i },
  // "When you are attacking with a bastard sword…" is a wield predicate, not a self-hit trigger (S1 split).
  { key: 'predicate.attackWith', label: 'when you are attacking with / wielding a named weapon or group (the feat weapon-scope predicates)', re: /\bwhen(?:ever)? you (?:are )?(?:attack(?:ing)?|wield(?:ing)?|us(?:e|ing)|fight(?:ing)?) with (?:a|an|any|your|the|two)\b|\bwhen you are (?:wielding|using) (?:a|an|any|your|two)\b/i },
  { key: 'trigger.selfHit', label: 'when you are hit / missed / damaged / attacked / bloodied / dropped', re: /\bwhen(?:ever)? you (?:are|would be|become|get) (?:hit|missed|damaged|attacked|targeted|bloodied|reduced|knocked|dropped|subjected|pushed|pulled|slid|grabbed|marked|dominated|dazed|stunned|slowed|immobilized|restrained|weakened|blinded)\b|\bwhen(?:ever)? you (?:take damage|drop to 0|drop to 0 hit points|fall to 0|are reduced to 0)\b|\bwhen an? (?:attack|enemy|creature) (?:hits|misses|targets|damages|attacks) you\b|\bif you take damage\b|\bthat (?:hits|misses|targets) you\b/i },
  { key: 'trigger.enemyAction', label: 'when an enemy moves / shifts / ends or starts its turn / attacks / hits / misses', re: /\bwhen(?:ever)? an enemy\b|\benemy (?:that )?(?:moves?|shifts?|enters?|leaves?|ends? its turn|starts? its turn|attacks?|hits?|misses?|stands?)\b|\bthe (?:triggering |marked )?enemy\b|\bwhen(?:ever)? (?:a|an|the) (?:creature|target)\b/i },
  { key: 'trigger.turnBoundary', label: 'at the start / end of a turn', re: /\bat the (?:start|end) of (?:your|its|each|the|his|her)\b|\bstart of your turn\b|\bend of your turn\b|\bstarts? (?:its|his|her) turn\b|\bends? (?:its|his|her) turn\b/i },
  { key: 'misc.trigger', label: 'other trigger sentences the trigger grammar could not read', re: /^(?:whenever|when|once per|if an? |after|before|at the (?:start|end) of|each time|the first time|the next time|until)\b|\btrigger not understood\b/i },
  // ── predicates ──
  { key: 'predicate.size', label: 'target size relative to you (bull-rush family)', re: /\bsize categor(?:y|ies)\b|\bno larger than\b|\blarger than you\b|\bsmaller than you\b|\bsize or smaller\b|\bmedium or smaller\b|\blarge or larger\b/i },
  { key: 'predicate.wielding', label: 'wielding / armed / holding predicates (two-handed, off-hand, shield, weapon group, hand free)', re: /\bwielding\b|\btwo-handed\b|\boff-hand\b|\bin (?:one|two|each|either) hands?\b|\busing a shield\b|\bwith a shield\b|\bhand free\b|\bfree hand\b|\barmed with\b|\bmain weapon\b|\bunarmed\b/i },
  { key: 'predicate.armorWorn', label: 'armor category / no armor / heavy armor predicates', re: /\bwearing (?:light|heavy|no|cloth|leather|hide|chain|scale|plate)\b|\bin light armor\b|\bchainmail\b|\barmor (?:category|type)\b|\bwear(?:ing)? armor\b/i, concept: 'armor category on the combatant' },
  { key: 'predicate.bloodiedEither', label: 'if you or the target is bloodied / while bloodied riders', re: /\bbloodied\b/i },
  { key: 'predicate.conditionOnTarget', label: 'if the target is/has a condition, marked, grabbed, prone, quarry/cursed', re: /\bif (?:the |that |it |a )?(?:target|creature|enemy|it) (?:is|has|was|can)\b|\bagainst (?:a|an) (?:prone|dazed|stunned|slowed|immobilized|weakened|marked|grabbed|restrained|blinded|helpless|bloodied) (?:target|enemy|creature)\b|\bwhile (?:the target|it) is\b|\bagainst (?:your|the) (?:quarry|cursed|oath|marked)|\bthat is (?:prone|dazed|stunned|slowed|immobilized|weakened|marked|grabbed|restrained|blinded|helpless)\b/i },
  { key: 'predicate.selfState', label: 'if you are / while you have (temp hp, raging, in a stance, hidden, flying)', re: /\bwhile you (?:are|have)\b|\bif you (?:are|have|were|used|spent|didn|did not|haven)\b|\bwhenever you have\b|\bwhen you are\b|\bif you're\b|\bhave temporary hit points\b/i },
  { key: 'predicate.allyCount', label: 'allies adjacent to / within N of the target', re: /\ball(?:y|ies) (?:is |are )?(?:adjacent to|within)\b|\bnumber of allies\b|\bfor each ally\b|\bper ally\b/i },
  { key: 'rider.subjectPhrase', label: 'riders whose subject the who-grammar could not resolve (each enemy adjacent to…, one ally within 5 of…, the triggering enemy)', re: /\beach (?:enemy|ally|creature|target)\b|\ban ally\b|\bone ally\b|\bthe triggering\b|\ball(?:y|ies) within\b|\benem(?:y|ies) within\b|\bcreatures? within\b/i },
  { key: 'predicate.positional', label: 'adjacency, flanking, distance, line-of-sight and terrain predicates', re: /\badjacent to\b|\bflank(?:ing|ed)?\b|\bwithin \d+ squares? of\b|\bcan see\b|\bline of sight\b|\bin (?:a|the) square (?:of|that)\b|\bdifficult terrain\b|\bhigher ground\b|\bdim(?:ly)? (?:lit|light)|\bdarkness\b|\bbright light\b|\bsquares? away\b/i },
  // ── skills and tables ──
  { key: 'skill.check', label: 'skill checks and DCs in combat (Athletics, Stealth, Perception, Insight)', re: /\b(?:acrobatics|arcana|athletics|bluff|diplomacy|dungeoneering|endurance|heal|history|insight|intimidate|nature|perception|religion|stealth|streetwise|thievery) check\b|\bskill check\b|\bDC \d+\b/i },
  { key: 'misc.rollTable', label: 'random roll tables (roll a d20 / d10 and consult)', re: /\broll a d\d+\b|\broll (?:a )?\d*d\d+ (?:to|and consult)|\bon a roll of\b/i },
  // ── no play effect (the residual policy, Part 6) ──
  // S8b (the long tail: feats, items): "languages" as the plural (Linguist's "write those languages fluently"); a
  // poison put "into a drink or onto a plate of food" (Bloodroot Poison — the ingested poisons take effect in
  // minutes, outside any encounter).
  { key: 'none.outOfCombat', label: 'out-of-combat text (rests, rituals, travel, speech, languages, crafting)', re: /\bin a (?:village|town|city|settlement)\b|\bextended rest\b|\bshort rest\b|\britual\b|\bper day\b|\bcan speak\b|\blanguages?\b|\bcraft\b|\btravel\b|\bskill challenge\b|\bcarry\b|\bcamp\b|\bsleep\b|\bmiles?\b|\bhours?\b|\bcomponent cost\b|\bdisguise\b|\bcreate (?:a|an|some|one) (?:nonmagical )?object\b|\binto a drink\b|\bplate of food\b|\bingest(?:ed|s)?\b|\bcommunicate (?:simple|with)\b|\bin human form\b|\bwhile in a trance\b|\bunder no compulsion\b|\btheir knowledge is restricted\b|\bcannot directly communicate\b/i, effect: 'none' },
  // S8b (the long tail: features, feats): the power-list intros and grants the builder's select and grant nodes resolve
  // at save — "You gain one of the following (utility) powers of your choice" (the level-N utility/daily power
  // features, 60 elements), "you gain a new paladin utility power of your level or lower", "you gain one additional
  // fighter stance / rogue trick / wilderness knack / aspect of the wild", "you gain three cantrips of your choice",
  // "you gain a feature associated with your domain", "you gain a hybrid talent option"; "Your Assassin's Strike
  // improves" (the upgrade features' one sentence — the rule nodes carry the new dice); "Select a new genasi
  // elemental manifestation", "Choose any skill", "add the selected Channel Divinity power to your list", "you can
  // exchange any 6th-level or higher utility power you know for …"; the key-ability substitution "use Dexterity in
  // place of Strength for the attack roll" (Melee Training, Weapon Finesse — the builder's ability choice); "this
  // class feature replaces the combat superiority class feature", "this benefit replaces the normal eladrin skill
  // bonuses". Every one is Part 6's rule 2: resolved before the delve begins, by the builder.
  // W8 (the residual's honesty, again): the bare "can choose" claimed a rule it had no business claiming — "you can
  // choose an enemy within 2 squares of you and slide that enemy 1 square" (Level 16 Improved Star Pact Boon) is a
  // pick made in a delve, and rule 2 was hiding it as builder-side text. The builder's own picks name a weapon, a
  // skill, an ability, a power; a creature or a square is the encounter's.
  { key: 'none.builderSide', label: 'builder-side text (swap/retrain powers, prerequisites, training, proficiency, key ability, implements, counts as, list intros)', re: /\bwhen you (?:take|select|choose|gain) this feat\b|\bwhen you select this option\b|\beach time you gain a level\b|\bwhen you gain a level\b|\bimplement is also a weapon\b|\bswap\b|\breplace(?:s)? (?:a|one|the) power\b|\bprerequisite\b|\btrained in\b|\bproficien(?:cy|t)\b|\bcounts? as (?:a|an) (?:[a-z]+ )?(?:power|feat|class feature|weapon|implement)\b|\bfor the purpose of\b|\bqualif(?:y|ies)\b|\bspellbook\b|\bprepare\b|\bat-will attack power\b|\bkey ability\b|\bretrain(?:ing)?\b|\bas one of your\b|\bshadow-wrought\b|\bas an implement\b|\binvoke the power of your deity\b|\bsuperior implement\b|\byou gain (?:the following|a benefit with any of the following)\b|\bthe following (?:two |three )?benefits?\b|\bcan choose\b(?!\s+(?:an?|one|another|two|three|the)\s+(?:enem(?:y|ies)|all(?:y|ies)|creature|target|squares?|spaces?)\b)|\bwhen choosing\b|\bclass power\b|\bparagon path\b|\bepic destiny\b|\bthis new power replaces\b|^choose (?:a|an|one|two|three) [a-z]|\byou gain (?:the |a |an )?[a-z' ,-]+ (?:class feature|feat power|racial (?:feature|power|trait)|paragon path feature|as a bonus feat)\b|\bas a bonus feat\b|\bcan (?:now |also )?wield [a-z]+ implements\b|\btraining in\b|\byou gain the [a-z' ,]+ as (?:an? )?(?:at-will|encounter|daily) powers?\b|\b(?:ability|strength|constitution|dexterity|intelligence|wisdom|charisma) scores? (?:both )?increases? by \d\b|\bincrease your (?:strength|constitution|dexterity|intelligence|wisdom|charisma)\b|^add \+?\d+ to your (?:strength|constitution|consitution|dexterity|intelligence|wisdom|charisma)\b|\byou use [a-z]+ as your key ability\b|\byou gain the (?:powers?|[a-z' ]+ power) [a-z' ,]+\b|\byou (?:gain|know) the (?:wizard |cleric |warlock )?cantrips?\b|^(?:you )?(?:can )?choose (?:a|an|one|two) (?:weapon|skill|ability|defense|damage type|group)\b|\byou gain (?:one|two|three|four|a|an|\d+) (?:of the following |additional |new |extra )?(?:\d+(?:st|nd|rd|th)-level )?(?:[a-z']+ )?(?:(?:utility|daily|encounter|at-will|attack) )*(?:powers?|cantrips?|stances?|tricks?|knacks?|aspects? of the wild|features?|benefits?|talent options?)\b|^your [a-z' ]+ (?:improves|is upgraded)\b|\bselect a new\b|^(?:you )?(?:can )?choose (?:any|one|two|three) (?:skill|language|divine class|feat|power)s?\b|\badds? the selected [a-z' ]+ to your list\b|\byou can exchange\b|\b(?:in place of|instead of) (?:your |the )?(?:strength|constitution|dexterity|intelligence|wisdom|charisma)(?: modifier)?\b|\bthis (?:class feature|feature|benefit) replaces\b|\breplaces the normal\b|^your (?:animal companion|beast companion|familiar|animal form|mount|origin|totem) (?:is|becomes) (?:a |an |the )?[a-z]|\blearn other uses for this feature\b|\bdivinity feats grant\b|\bweapon of your size\b|\b(?:two|three|four) (?:\d+(?:st|nd|rd|th)-level )?(?:daily|utility|encounter) spells?\b|\byour book (?:contains|of strategy)\b|\byou own a book\b|\bbegin knowing\b|\b(?:takes? up|number of) (?:\d+ )?pages?\b|\bpractices? of your choice\b|\byou can replace one of your (?:at-will|encounter|daily|utility) (?:attack )?powers?\b|\byou gain new (?:at-will|encounter|daily) attack powers\b|\bpower points? at \d+(?:st|nd|rd|th)\b|\bat \d+(?:st|nd|rd|th), \d+(?:st|nd|rd|th)\b|^\d+(?:st|nd|rd|th) level$|^again at \d+(?:st|nd|rd|th)\b|^at \d+(?:st|nd|rd|th) level$|\bselect them from\b|^select your [a-z ]+\b|\bthroughout your career\b|^no more than (?:one|two|three|four),? must have the [a-z ]+ keyword\b/i, effect: 'none' },
  // S8b (the residual's honesty): "half damage" is rule 3 only as the Miss line's own restatement ("Half damage",
  // "half damage on a miss"); "the target's attacks deal half damage (save ends)" (Enervating Slash), "you take only
  // half damage from melee attacks" (Form of the Raven Flock) are effects the engine does not apply and stay gaps.
  // Coverage batch 2: "supersedes" restates the one-mark rule only when the note marks nobody itself — "If the attack
  // reduced the target to 0 hit points, those enemies are instead MARKED until …, or until another mark supersedes this
  // one" (Ruthless Slaughter) is an effect, now that a clock list stays one clause.
  // Update 2 (Track G, G-d — Hammer Rhythm, Scimitar Dance): "This damage receives no modifiers or other benefits you
  // normally gain to weapon damage." A trigger's damage is its own amount; a damage-roll modifier rides an attack's roll.
  { key: 'none.restatedRule', label: 'restates a rule the engine already enforces (one mark at a time, stacking, half damage on miss, minions)', re: /\bonly one mark at a time\b|^(?![^.]*\bmarked\b)[^.]*\bsupersedes\b|\bdo(?:es)? not stack\b|\bdon't stack\b|^(?:miss:\s*)?half damage\.?$|\bhalf damage on a miss\b|\bminions? (?:die|dies|drop|drops|is destroyed|are destroyed|takes? no damage)\b|\bautomatically hits? (?:a|an) helpless\b|\bthis augmentation (?:is in addition|doesn't supersede)\b|^this means\b|\baffects? you normally\b|\bunaffected by anything that affects only living\b|\bsubject to effects (?:and conditions )?that affect\b|\bhave a reach of 1\b|\bonly one such (?:ability|power|use)\b|\bworks just like your other powers\b|\binvoke divine power\b|\bwield special powers\b|\bnone of your game statistics change\b|\botherwise retain your game statistics\b|\bnormally doesn't change your game statistics\b|\bcan't use weapon or implement attack powers that lack\b|^this damage receives no modifiers or other benefits you normally gain (?:to|on) weapon damage\b/i, effect: 'none' },
  // S8a: a dimension the delve's flat map does not model — a wall's height, an altitude limit, a weight — changes
  // nothing the engine models and offers no action (Part 6, rule 1). "The wall can be up to 8 squares high" (Force
  // Barricade, Wall of Stone), "altitude limit 2" (Ancestral Wings), "if more than 300 pounds are placed on it".
  // GRIND w12: "maximum altitude 2 squares" (Haunting Form) is the same limit said the other way round.
  { key: 'none.unmodeled', label: 'a dimension the flat map does not model (height, altitude, weight)', re: /\b(?:can be |is |are |stands? |rises? )?(?:up to )?\d+ squares? (?:high|tall)\b|\bsquares? (?:high|tall) and\b|\baltitude limit\b|\bmaximum altitude\b|\b\d+ (?:feet|foot) (?:high|tall|long|wide|deep)\b|\bpounds\b|\bdirect sunlight\b|\bfrom the sunlight\b|\bbonded (?:weapon|blade)\b|\bforge a bond\b|\bthe old bond\b|\bfragments? of the weapon\b|\bshrunk(?:en)?\b|\bshrinks? to a size\b|\bbreak or force open\b|\bimprovised one-handed weapon\b|\byou are instantly destroyed\b|\b(?:athletics|acrobatics) checks? to (?:jump|climb|swim|balance|escape)\b/i, effect: 'none' },
  // S8b: "You emit bright light in a 5-square radius" / "As a minor action, you can stop emitting light" (Champion of
  // the Light's Blessing, 12 elements) — light with no mechanical clause (Part 6, rule 1).
  // SC2 (the seated ranking: Nature's Mask on three sheets, Form of the Bat): a change of form the delve does not model —
  // the seat fights in the form the sheet carries; an animal form that cannot attack, equipment folded into the form,
  // an Insight-vs-Bluff read of the true nature.
  // Playable notes, Phase 2 (played cards first): Wild Shape's descriptive sentences were half of every noted line hit
  // in current play (30 days of not_automated telemetry, 0.8.305+). "Can't use weapon or implement attack powers that
  // lack the beast form keyword" is ENFORCED (attack.ts, the beast-form keyword gate) and "normally doesn't change your
  // game statistics" is how the engine already plays the form: both restate a rule (restatedRule, rule 3). The form's
  // size, look, the choice of form and what becomes of the equipment are a change of form the delve does not model
  // (below, rule 1). "Not the properties or the powers of weapons or the powers of wondrous items" stays noted: a magic
  // weapon's or a wondrous item's power is still usable in beast form, and that is not enforced.
  { key: 'none.polymorphForm', label: 'a change of form the delve does not model (the seat fights in the form the sheet carries)', re: /\bchange into your\b|\bchange forms\b|\b(?:animal|hybrid|human|bat|wolf|mist|gaseous) form\b|\bpart of (?:the|this) form\b|\bbased on your form\b|\bdiscern your true nature\b|\bopposed by your bluff check\b|\byou assume the form of\b|\breturn to your normal form\b|\bbenefits of the equipment you wear\b|\byou choose a specific form\b|\bbeast form is your size\b|\byour equipment becomes part of your (?:beast )?form\b|\bpart of your beast form\b|\byou drop anything you are holding\b|\buse the properties and the powers of implements as well as magic items that you wear\b/i, effect: 'none' },
  // 0.8.366 (Discord: the artificer felt unautomated): "You infuse the target's armor with an elemental fire
  // spirit." opens nine armor-infusion cards (Flameburst Armor, Static Shell, Armor of Force …) and says nothing the next
  // sentences don't — the resist, the aura, the attack the infusion lends. A whole sentence of its own, nothing else.
  { key: 'none.flavor', label: 'flavor and roleplaying text', re: /^you infuse (?:the (?:primary )?target(?:'s armor)?|your (?:armor|weapon)) with (?![^.]*\b(?:until|and|gains?|takes?|deals?|can|while|whenever|if)\b)[a-z ,'-]+\.?$|\bdungeon master\b|\bDM\b|\byou look\b|\bappear(?:s|ance)?\b|\bglow(?:s|ing)?\b|\bsheds? (?:bright |dim )?light\b|\bemits? (?:bright |dim )?light\b|\bstop emitting light\b|\bvisible\b|\bsound\b|\bsmell\b|\bspirit form\b|\bdon't age\b|\bdo not age\b|\bneed to breathe\b|\bsuffocation\b|\bimmune to suffocation\b|^some [a-z]+ (?:favor|prefer)\b|\bjust as [a-z]+ seek\b|^by this means\b|^your [a-z' -]{3,60} (?:allows|gives|grants|lets) you an? (?:unique|special|rare|unusual|certain|natural|uncanny) [a-z]+ (?:between|of|over|with)\b/i, effect: 'none' },
];

/** A changed critical threshold is an encounter rule, even when its scope
 * mentions a paragon path, class power, or builder choice. This only prevents
 * residual suppression; it does not certify a compiled modifier or binding.
 */
export function hasCombatCriticalRange(text: string): boolean {
  return /\bcritical hits? on (?:a |an attack )?roll (?:of )?\d+\s*[-\u2013]\s*20\b/i.test(text);
}

export const FAMILY_BY_KEY: Record<string, CoverageFamily> = Object.fromEntries(FAMILIES.map(f => [f.key, f]));

/** The residual rule a no-play-effect family is classified under. */
export const RESIDUAL_RULE: Record<string, ResidualRule> = {
  'none.outOfCombat': 1,
  'none.cantrip': 1,
  'none.builderGrant': 2,
  'none.flavor': 1,
  'none.light': 1,
  'none.stampRestated': 3,
  'none.abilityCheck': 1,
  'none.unmodeled': 1,
  'none.polymorphForm': 1,
  'none.builderSide': 2,
  'none.restatedRule': 3,
};

/** Classify one unautomated note into its concept family ('unclassified' when none claims it). */
export function familyOf(text: string): string {
  const s = String(text ?? '');
  for (const f of FAMILIES) {
    if (f.effect === 'none' && hasCombatCriticalRange(s)) continue;
    if (f.re ? f.re.test(s) : f.test ? f.test(s) : false) return f.key;
  }
  return 'unclassified';
}

/**
 * SC1: the residual policy's own read of a line the grammar could not compile — the first no-play-effect family
 * whose spelling the text carries, whatever concept family claimed it first ("Once during a short rest … regain
 * hit points equal to your bloodied value" is a heal by its words and a REST by its rule). Only for text the
 * grammar has already failed to read: `notedLine` asks after the grammar, never before it.
 */
export function residualFamilyOf(text: string | null | undefined): string | null {
  const s = String(text ?? '');
  if (!s || hasCombatCriticalRange(s)) return null;
  // Coverage batch 3: a trigger head about the user's own attack that the grammar refused ("trigger not understood: When
  // you miss a creature that isn't bloodied with an at-will attack power") is an in-combat event, which no residual rule
  // covers: the builder-side family's power words ("at-will attack power") are about picking powers, not using them.
  if (/^trigger not understood:\s*(?:(?:when(?:ever)?|if|each time|the first time|after)\s+)?you (?:hit|miss|reduce|bloody|drop|score)\b/i.test(s)) return null;
  for (const f of FAMILIES) if (f.effect === 'none' && (f.re ? f.re.test(s) : f.test ? f.test(s) : false)) return f.key;
  return null;
}

/** SC2: the family a NOTE reads as — the residual policy's second read first (the grammar has already failed the
 *  line), then the concept family. For a power's notes, which have no sentence of their own. */
export function noteFamilyOf(note: string): string {
  return residualFamilyOf(note) ?? familyOf(note);
}

/** True when the family is one the residual policy classifies as no play effect. */
export function isNoPlayEffect(key: string): boolean {
  return FAMILY_BY_KEY[key]?.effect === 'none';
}

/** Roll a list of notes into an element verdict: no notes = automated; every note a
 *  no-play-effect family = noPlayEffect; otherwise noted (fail loud). */
export function verdictOfNotes(notes: readonly string[]): 'automated' | 'noPlayEffect' | 'noted' {
  if (notes.length === 0) return 'automated';
  return notes.every(n => isNoPlayEffect(noteFamilyOf(n))) ? 'noPlayEffect' : 'noted';
}
