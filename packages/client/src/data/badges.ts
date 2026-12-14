/**
 * Contributor badge registry. Cosmetic thank-yous for community members,
 * granted by hand via scripts/grant-badge.mjs (which parses this file for
 * valid ids — keep the `id: '...'` literals on their own lines).
 *
 * Grants live in Firestore `userBadges/{uid}` = { badges: string[] } —
 * world-readable, written only by the admin script. Unknown ids in a user
 * doc are silently skipped, so retiring a badge here is safe.
 */

export interface BadgeDef {
  id: string;
  label: string;
  emoji: string;
  /** Chip accent color (border/text tint on the dark theme). */
  color: string;
  /** One-liner shown on hover / tap. */
  flavor: string;
}

export const BADGES: BadgeDef[] = [
  {
    id: 'session-zero',
    label: 'Session Zero',
    emoji: '🌅',
    color: '#e8c04a',
    flavor: 'Was at the table before the campaign even began. A founder.',
  },
  {
    id: 'passive-perception-20',
    label: 'Passive Perception 20',
    emoji: '👁️',
    color: '#e85d75',
    flavor: 'Notices everything. Nothing broken escapes their gaze.',
  },
  {
    id: 'trap-spotter',
    label: 'Trap Spotter',
    emoji: '🪤',
    color: '#e07b53',
    flavor: 'Found the bugs before they found you.',
  },
  {
    id: 'min-maxer',
    label: 'Min-Maxer',
    emoji: '📐',
    color: '#5b9bd5',
    flavor: 'Stress-tested the character builder past its breaking point.',
  },
  {
    id: 'rules-lawyer',
    label: 'Rules Lawyer',
    emoji: '⚖️',
    color: '#7d6fe0',
    flavor: 'Cites page and paragraph. The math is right because they checked.',
  },
  {
    id: 'battlemat-veteran',
    label: 'Battlemat Veteran',
    emoji: '♟️',
    color: '#9b59d0',
    flavor: 'Has pushed more tokens than a casino.',
  },
  {
    id: 'tactician',
    label: 'Tactician',
    emoji: '🎯',
    color: '#d05b9e',
    flavor: 'Sees the whole battlefield, and flanks accordingly.',
  },
  {
    id: 'sage-of-ages',
    label: 'Sage of Ages',
    emoji: '📜',
    color: '#2e9e5b',
    flavor: 'Keeper of the lore. If the compendium is right, thank them.',
  },
  {
    id: 'loremaster',
    label: 'Loremaster',
    emoji: '📚',
    color: '#6fcf97',
    flavor: 'Read the books so you don’t have to.',
  },
  {
    id: 'cartographer',
    label: 'Cartographer',
    emoji: '🗺️',
    color: '#45c4c9',
    flavor: 'Every dungeon needs a map. They drew it.',
  },
  {
    id: 'dungeon-architect',
    label: 'Dungeon Architect',
    emoji: '🏰',
    color: '#a8927a',
    flavor: 'Builds the rooms your party will absolutely not check for traps.',
  },
  {
    id: 'artificer',
    label: 'Artificer',
    emoji: '⚗️',
    color: '#d98ec4',
    flavor: 'Brews homebrew that actually works.',
  },
  {
    id: 'warlord',
    label: 'Warlord',
    emoji: '🎺',
    color: '#d04a4a',
    flavor: 'Makes everyone at the table better. Inspiring word included.',
  },
  {
    id: 'quest-giver',
    label: 'Quest Giver',
    emoji: '❗',
    color: '#f5e04e',
    flavor: 'Their ideas become the party’s next adventure.',
  },
  {
    id: 'heroic-tier',
    label: 'Heroic Tier',
    emoji: '🛡️',
    color: '#8a9ba8',
    flavor: 'Levels 1–10: the journey begins.',
  },
  {
    id: 'paragon-tier',
    label: 'Paragon Tier',
    emoji: '⚔️',
    color: '#b0a2e8',
    flavor: 'Levels 11–20: known across the land.',
  },
  {
    id: 'epic-tier',
    label: 'Epic Tier',
    emoji: '👑',
    color: '#e8963c',
    flavor: 'Levels 21–30: legends are written about them.',
  },
];

export const BADGE_MAP: Map<string, BadgeDef> = new Map(BADGES.map(b => [b.id, b]));
