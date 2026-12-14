/**
 * 4e Encounter Engine — the vocabulary the grammar and the trigger reader share (S6: split out of
 * effectText.ts so triggerText.ts needs nothing from the grammar).
 */

export const DAMAGE_TYPE_WORDS = [
  'acid', 'cold', 'fire', 'force', 'lightning', 'necrotic',
  'poison', 'psychic', 'radiant', 'thunder',
] as const;

/** The creature types, origins and keywords a card names a creature by ("against undead", "an aberrant creature", "a
 *  devil") — `Predicate 'target.creatureType'` matches them against a monster's origin, type and keywords. Coverage
 *  batch 3: moved here from effectText.ts so the trigger reader reads the same words in a head's victim. */
export const CREATURE_TYPES = ['undead', 'dragon', 'demon', 'devil', 'elemental', 'fey', 'aberrant', 'aberration', 'humanoid', 'plant', 'beast', 'construct', 'giant', 'immortal', 'shadow', 'living', 'natural', 'magical beast', 'animate', 'reptile', 'spider', 'goblin', 'orc', 'drow', 'kobold', 'gnoll', 'lycanthrope', 'ooze', 'swarm', 'homunculus', 'angel', 'archon', 'mount'] as const;

/** Weapon names the compendium's feats scope by ("with a bastard sword", "a melee attack with a scimitar"). Lowercase,
 *  singular. (Kept by effectText.ts until Update 2's Track G, when the trigger reader needed the same words.) */
export const NAMED_WEAPONS = [
  'club', 'dagger', 'javelin', 'sickle', 'greatclub', 'morningstar', 'quarterstaff', 'scythe', 'battleaxe', 'handaxe',
  'longsword', 'scimitar', 'short sword', 'throwing hammer', 'warhammer', 'war pick', 'heavy war pick', 'light war pick',
  'falchion', 'glaive', 'greataxe', 'greatsword', 'halberd', 'heavy flail', 'longspear', 'maul', 'bastard sword', 'katar',
  'rapier', 'craghammer', 'kukri', 'parrying dagger', 'tratnyr', 'triple-headed flail', 'waraxe', 'double axe',
  'double flail', 'double sword', 'double scimitar', 'execution axe', 'fullblade', 'greatspear', 'gouge', 'mordenkrad',
  'spiked chain', 'urgrosh', 'whip', 'hand crossbow', 'shortbow', 'longbow', 'greatbow', 'superior crossbow',
  'repeating crossbow', 'shuriken', 'dart', 'blowgun', 'khopesh', 'spiked gauntlet', 'spiked shield', 'broadsword',
  'scourge', 'net', 'garrote', 'bola', 'trikal', 'chatkcha', 'dejada', 'gythka', 'talid', 'singing stick', 'dragonchain',
  "widow's knife", 'wrist razor', 'lotulis', 'quadrens', 'tangat', 'tortoise blade', 'zulaat', 'cutting wheel',
  'drow long knife', 'monk unarmed strike', 'unarmed attack', 'improvised weapon', 'flail', 'mace', 'spear', 'staff',
  'trident', 'pike', 'greatclub', 'war hammer', 'battle axe', 'great axe', 'great sword', 'long sword', 'short bow', 'long bow',
];
