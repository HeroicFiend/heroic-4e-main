/**
 * Class → party role fallback for saves that predate the cachedStats.role
 * stamp (0.8.6). New saves carry the role straight from the class entry's
 * Role field — this map only backfills the classics, so it deliberately
 * lists ONLY unambiguous published classes. Hybrids ("Hybrid X / Y") and
 * homebrew resolve to null and render as their own chip.
 */
export type PartyRole = 'Defender' | 'Leader' | 'Striker' | 'Controller';

const CLASS_ROLES: Record<string, PartyRole> = {
  // Defenders
  Fighter: 'Defender', Paladin: 'Defender', Swordmage: 'Defender',
  Warden: 'Defender', Battlemind: 'Defender', Knight: 'Defender',
  Berserker: 'Defender', Cavalier: 'Defender',
  // Leaders
  Cleric: 'Leader', Warlord: 'Leader', Bard: 'Leader', Shaman: 'Leader',
  Artificer: 'Leader', Ardent: 'Leader', Runepriest: 'Leader',
  Warpriest: 'Leader', Sentinel: 'Leader', Skald: 'Leader',
  // Strikers
  Rogue: 'Striker', Ranger: 'Striker', Warlock: 'Striker',
  Barbarian: 'Striker', Avenger: 'Striker', Sorcerer: 'Striker',
  Monk: 'Striker', Assassin: 'Striker', Vampire: 'Striker',
  Slayer: 'Striker', Thief: 'Striker', Scout: 'Striker',
  Hexblade: 'Striker', Executioner: 'Striker', Blackguard: 'Striker',
  Elementalist: 'Striker',
  // Controllers
  Wizard: 'Controller', Invoker: 'Controller', Druid: 'Controller',
  Psion: 'Controller', Seeker: 'Controller', Mage: 'Controller',
  Hunter: 'Controller', Witch: 'Controller', Binder: 'Controller',
  Protector: 'Controller', Bladesinger: 'Controller',
};

/** Best-effort role for a class display name; null for hybrids/homebrew. */
export function roleForClassName(className: string | null | undefined): PartyRole | null {
  if (!className) return null;
  return CLASS_ROLES[className] ?? null;
}
