/**
 * Update 2 — Track G: WHY a trigger sentence is not read, said in the reader's words.
 *
 * 0.8.354 stopped 238 different trigger heads from being read as "an enemy attacks you"; each has said "trigger not
 * understood" since, which tells a player nothing about what to do. This module sorts an unread head into the family
 * it belongs to and gives the family's reason: what the table does not watch for, or that the sentence is not a
 * trigger at all. It changes no rule and reads no sentence — `parseTriggerText` does that; a head it reads has no
 * reason here.
 *
 * The census the families were cut from is the live compendium's trigger heads (2026-11-11; 222 distinct heads
 * still unread after Track G batch 1). tests/unit/u2-trigger-reasons.test.ts holds every one of them to a family
 * other than the last ("not sorted").
 *
 * Pure. No engine state.
 */

export type UnreadTriggerFamily =
  | 'build'            // a choice made when the character is built or levelled — nothing happens in play
  | 'bookkeeping'      // "when you have expended all …": a state of the sheet, not an event
  | 'scope'            // "when making a melee attack", "while you are hidden": a standing condition on a bonus
  | 'ownDamageDetail'  // the owner's attack dealing a KIND of damage, or damage of a class feature (sneak attack, curse)
  | 'ownMissDetail'    // the owner's miss with a detail the miss does not carry ("and deal no damage", a named bonus)
  | 'ownRollDetail'    // the owner's die: the first roll of several, an even or odd roll, a band that is not "N or higher to 20"
  | 'ownForcedMove'    // the owner pushes, pulls or slides with a NAMED kind of attack, or knocks prone
  | 'ownKill'          // the owner drops a creature with a named kind of attack
  | 'ownAttackOther'   // some other fact of the owner's own attack (a granted attack, an expended power, a power's effect)
  | 'incomingWould'    // "an attack WOULD bloody / daze / knock you prone": before the effect lands
  | 'incomingDetail'   // an attack on the owner with a detail the event does not carry (its damage type, its defense, 20 damage)
  | 'allyAttacked'     // an ally is attacked, hit, bloodied or dropped, with a position or a detail no filter checks
  | 'enemyActs'        // an enemy (the target, the marked one) attacks someone or does something
  | 'companion'        // the owner's companion, familiar, mount or summoned creature
  | 'grantedAttack'    // attacks the owner GRANTS to allies, or makes through another feature
  | 'other';           // not sorted

export interface UnreadTriggerReason {
  family: UnreadTriggerFamily;
  /** One sentence for the player: what is not watched, and what to do. */
  why: string;
}

const WHY: Record<UnreadTriggerFamily, string> = {
  build: 'This is a choice made when the character is built or gains a level, not something that happens in a fight. Nothing to apply.',
  bookkeeping: 'This depends on which powers are spent, which the table does not watch as an event. Apply it by hand when it holds.',
  scope: 'This is a standing condition on a bonus, not an event. Where the bonus could be read it is already applied; otherwise add it by hand when the condition holds.',
  ownDamageDetail: 'The table sees your hit, its damage and the kind of damage, but not this detail of it (ongoing damage it lays, an enemy\'s resistance to it, two weapons on one target). Apply it by hand when it happens.',
  ownMissDetail: 'The table sees your miss and what it dealt, but not this condition on it. Apply it by hand when it happens.',
  ownRollDetail: 'The table sees the die of each attack roll and which roll was first, but not this condition on it (an even or odd result, a damage die, a roll that is not an attack roll). Apply it by hand when it happens.',
  ownForcedMove: 'The table sees who was moved and by whom, but not which kind of attack did it. Apply it by hand when it happens.',
  ownKill: 'The table sees the creature drop and the attack that dropped it, but not this condition on it. Apply it by hand when it happens.',
  ownAttackOther: 'This is about your own attack in a way the table does not watch for yet. Apply it by hand when it happens.',
  incomingWould: 'This answers an attack BEFORE its effect lands; the table does not stop an attack for it yet. Say so at the table and undo the effect by hand.',
  incomingDetail: 'The table sees that you were attacked or damaged, but not this detail of the attack. Apply it by hand when it happens.',
  allyAttacked: 'The table does not watch for this happening to an ally, or done by one, with these conditions yet. Apply it by hand when it happens.',
  enemyActs: 'The table does not watch for an enemy doing this yet. Apply it by hand when it happens.',
  companion: 'The table does not watch your companion, familiar, mount or summoned creature for this yet. Apply it by hand when it happens.',
  grantedAttack: 'This is about attacks you grant or make through another feature, which the table does not link yet. Apply it by hand when it happens.',
  other: 'The table does not watch for this yet. Apply it by hand when it happens.',
};

const lead = String.raw`^(?:once per (?:encounter|round|turn|day),?\s+)?(?:(?:when(?:ever)?|if|each time|every time|any time|the first time|the next time|after|before|while|until [^,]+,)\s+)?`;
const re = (body: string): RegExp => new RegExp(lead + body, 'i');

/** Ordered: the first family whose pattern the head matches. */
const RULES: Array<[UnreadTriggerFamily, RegExp]> = [
  // Not events at all.
  ['build', re(String.raw`you (?:learn|gain|replace|choose|can choose|already have|pick|select)\b[^.]*\b(?:power|attack|strike)\b`)],
  ['build', re(String.raw`(?:that item has|such benefits apply|a power or class feature calls on)\b`)],
  ['bookkeeping', re(String.raw`(?:all your|you have (?:already )?expended|you expend|you have at least \d+ power point)\b`)],
  ['bookkeeping', re(String.raw`you (?:do not make an attack|are conscious and end your turn without)`)],
  // The owner's companions and creatures.
  ['companion', /\b(?:spirit companion|beast companion|familiar|the mount you are riding|a creature you summon|the griffon|bonded charge)\b/i],
  // Attacks the owner grants, or makes through another feature.
  // Allies first where the head names one (an attack ON an ally also begins "an attack …").
  ['allyAttacked', re(String.raw`(?:you or an ally\b|an (?:enemy )?attack (?:reduces|bloodies) an ally|an attack against ac or reflex targets an adjacent ally)`)],
  ['grantedAttack', re(String.raw`(?:you grant an ally|one of your [a-z ]+ powers grants|a power allows you to make|you (?:can|would) make (?:an? |the )?(?:melee basic |basic |opportunity |ranged )?attack\b|you can make an attack because|you modify an ally's)`)],
  ['grantedAttack', /\b(?:combat challenge|ferocity|flurry of blows|blood drinker|fell might|chaos burst|adept's insight|memory of a thousand lifetimes|sorcerous blade channeling|wand of accuracy|dark reaping|darkfire)\b/i],
  // Standing scopes on a bonus.
  ['scope', re(String.raw`(?:making|using|rolling damage|delivering|to attack with)\b`)],
  ['scope', re(String.raw`(?:you are (?:hidden|manifesting|in the (?:area|way))|you wield|you are wielding|an enemy is subject to|you are flanking|it's an? )`)],
  ['scope', /^(?:make an attack with this weapon|if (?:the target makes this attack|both targets attack|the result on the die)|you would use this bow)\b/i],
  // The owner's own attack, by what it is about.
  ['ownRollDetail', re(String.raw`(?:you roll\b|your (?:first )?attack roll\b)`)],
  ['ownMissDetail', re(String.raw`(?:you (?:apply this bonus to an attack and )?miss\b|with an attack you miss)`)],
  ['ownDamageDetail', re(String.raw`(?:you (?:would )?(?:deal|damage)\b|your attack deals|any of your attacks deals|an attack (?:with|made with) (?:this|the augmented) [a-z ]+ (?:deals|causes)|an attack you make would damage|one of your [a-z ]+ (?:attack )?powers causes|an enemy's resistances|any enemy's resistances)`)],
  ['ownForcedMove', re(String.raw`(?:you (?:push|pull|slide|knock)\b|you are wielding a heavy shield and push)`)],
  ['ownKill', re(String.raw`(?:you (?:drop|kill|slay|reduce)\b|your attack causes a target to be reduced|you invoked your shrouds)`)],
  ['ownAttackOther', re(String.raw`(?:you (?:willingly attack|complete your first move or attack|trigger|throw|spend|lose a healing surge|have combat advantage|knock)\b|your (?:attack|opportunity attack|quarry|spirit|flurry|chaos)\b|a target of your attack|resolving a|an attack of yours|you can make multiple attacks)`)],
  // Attacks on the owner.
  ['incomingWould', re(String.raw`(?:an|any) (?:area )?attack would\b`)],
  ['incomingDetail', re(String.raw`(?:an attack|a (?:close|melee|ranged|single) (?:or an area )?attack|an enemy(?:'s)? attack|you (?:are (?:struck|targeted|the target|subjected|grabbing)|take)\b|struck by|a single attack|an enemy reduces you|a creature that has)`)],
  // Allies and enemies.
  ['allyAttacked', re(String.raw`(?:an? (?:adjacent )?enemy (?:within [^.]*?)?(?:bloodies|makes a (?:melee|close) attack|attack reduces|deals damage with an attack to|attacks the will of)|an attack bloodies an ally|the target's attack places|the wearer of|an attack against ac or reflex targets)`)],
  ['enemyActs', re(String.raw`(?:an?|any|that|the) (?:primary )?(?:enemy|target)\b`)],
  ['enemyActs', re(String.raw`(?:the target|the result|one of your [a-z ]+ powers forces a creature)\b`)],
  ['incomingDetail', re(String.raw`your [a-z ]+ (?:racial )?trait reduces the damage you take`)],
  ['scope', /\bwhile you are flanking\b/i],
];

/** The family an unread trigger head belongs to, and what to tell the player. */
export function unreadTriggerReason(head: string | null | undefined): UnreadTriggerReason {
  const h = (head ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  for (const [family, pattern] of RULES) if (pattern.test(h)) return { family, why: WHY[family] };
  return { family: 'other', why: WHY.other };
}

/**
 * A noted line of the form "trigger not understood: <head>" as the player should read it: the sentence, then why.
 * Any other note is returned unchanged (null).
 */
export function explainUnreadTriggerNote(note: string | null | undefined): { head: string; family: UnreadTriggerFamily; why: string } | null {
  const m = /^\s*(?:[^:]{1,60}:\s*)?trigger not understood:\s*(.+?)\s*$/i.exec(note ?? '');
  if (!m) return null;
  const head = m[1].replace(/\s*\([^()]*\)\s*$/, '').trim();
  const r = unreadTriggerReason(head);
  return { head, family: r.family, why: r.why };
}
