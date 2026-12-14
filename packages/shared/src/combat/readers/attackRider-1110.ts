/**
 * 0.8.354 (tracker riuKjlpJEecMynGdq2rK): "Resplendent Gloves is reporting
 * something blank on a missed attack vs Sorin, but not adding its 2 damage to Dark Beckoning."
 *
 * PROD (ID_FMP_MAGIC_ITEM_7294, Adventurer's Vault 2, Hands slot, level 5), Property: "When you hit an enemy with an
 * attack power that targets Will, the attack deals 2 extra damage. If it's an illusion attack, one target you hit
 * (your choice) also grants combat advantage to you until the end of your next turn."
 *
 * RECORD: the hero's compiled gloves were ONE trigger — { when: 'afterAttack', who: 'enemy', then: grantCA } — fired
 * at #177 when a bandit's club MISSED Sorin: the bandit was made to grant combat advantage (the "something blank" in
 * the log). The first sentence ("… that targets Will") was not understood at all, so the 2 extra damage never landed
 * (#181: Dark Beckoning, vs Will, 1d6+5 with no gloves term).
 *
 * WHY: the second sentence is about the attack the FIRST sentence names ("If it's an illusion attack, …"). Read on
 * its own, its head went to the grammar's last rule for the word "attack" — "an enemy attacks you" — and its body
 * compiled. That rule no longer takes such a head (triggerText.ts `attackOnOwnerHead`); this reader gives the sentence
 * its real meaning: a rider on the hit before it, held to attacks with the keyword(s) it names.
 */

/** Keywords an attack can be named by in such a sentence (power sources, damage types, effect types). */
const RIDER_KEYWORDS = new Set(['arcane', 'divine', 'martial', 'primal', 'psionic', 'shadow', 'elemental', 'weapon', 'implement',
  'fire', 'cold', 'lightning', 'thunder', 'acid', 'necrotic', 'radiant', 'psychic', 'force', 'poison',
  'fear', 'charm', 'illusion', 'healing', 'teleportation', 'polymorph', 'conjuration', 'zone', 'summoning', 'sleep', 'rattling', 'invigorating']);

/**
 * "If it's an illusion attack, <body>" / "If the attack is a fire or cold attack, <body>" / "If that power has the
 * charm keyword, <body>" → the keywords and the body. Null when the sentence is not this shape, or names a word that
 * is not a keyword (the caller then reads the sentence as it always did).
 */
export function keywordAttackRider(sentence: string): { keywords: string[]; body: string } | null {
  const s = sentence.replace(/\s+/g, ' ').trim();
  const m = /^if (?:it(?:'s| is)|the attack is|that attack is|the power is|that power is) an? ([a-z-]+(?:(?:,? or|,) (?:an? )?[a-z-]+)*) (?:attack|power)(?: power)?,\s*(.+)$/i.exec(s)
    ?? /^if (?:it|the attack|that attack|the power|that power) has the ([a-z-]+(?:(?:,? or|,) (?:the )?[a-z-]+)*) keywords?,\s*(.+)$/i.exec(s);
  if (!m) return null;
  const keywords = m[1].toLowerCase().split(/,\s*|\s+or\s+/).map(w => w.replace(/^(?:an?|the)\s+/, '').trim()).filter(Boolean);
  if (!keywords.length || !keywords.every(k => RIDER_KEYWORDS.has(k))) return null;
  return { keywords, body: m[2].trim() };
}
